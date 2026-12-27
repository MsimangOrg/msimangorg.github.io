-- Stronger protection.
--
--  * Signed out means out, at once. Whoever turned on the sign-in code must have used it.
--  * Nobody can make a login without a family code.
--  * Every change is kept, with who made it, and can be undone.
--  * What is saved together is saved completely or not at all.
--  * Everyone sees where they are signed in, and can sign those devices out.
--  * Making a family code takes your password, and protecting your login takes that code back.
--  * An impossible date or amount is refused, because it would close the app for both.

/* ---------- who is let in ---------- */

create or replace function private.my_household() returns uuid
language sql stable security definer set search_path = ''
as $$
  select m.household_id from public.members m
  where m.user_id = (select auth.uid())
    -- A pass stays valid for an hour, so also look whether this device is still signed in.
    and exists (select 1 from auth.sessions s
      where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = m.user_id and (s.not_after is null or s.not_after > now()))
    and (auth.jwt() ->> 'aal' = 'aal2' or not exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified'))
$$;

drop policy "hear your own line" on realtime.messages;
create policy "hear your own line" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and realtime.topic() = 'person:' || (select auth.uid()) and (select private.my_household()) is not null);

/* ---------- no login without a family code ---------- */

-- The login that a code is being used for right now.
alter table private.family_codes add column expects uuid;

create function public.expect_login(p_hash text, p_email text) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare login uuid;
begin
  update private.family_codes set expects = gen_random_uuid()
    where code_hash = p_hash and uses_left > 0 and expires_at > now() returning expects into login;
  -- A login that was made but never joined, because something stopped halfway, would be in the way for good.
  if login is not null then
    delete from auth.users u where u.email = p_email and not exists (select 1 from public.members m where m.user_id = u.id);
  end if;
  return login;
end $$;
revoke all on function public.expect_login(text, text) from public, anon, authenticated;
grant execute on function public.expect_login(text, text) to service_role;

create function private.only_expected_logins() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update private.family_codes set expects = null where expects = new.id and uses_left > 0 and expires_at > now();
  if not found then raise exception 'A login needs a family code'; end if;
  return new;
end $$;
revoke all on function private.only_expected_logins() from public;
create trigger only_expected_logins before insert on auth.users for each row execute function private.only_expected_logins();

/* ---------- history ---------- */

create table public.history (
  id bigint generated always as identity primary key,
  household_id uuid not null references public.households (id) on delete cascade,
  -- Rows that were saved together have the same time.
  at timestamptz not null default now(),
  -- Empty when something was changed outside the app.
  who uuid,
  tbl text not null check (tbl in ('txns', 'balances', 'lines', 'month_lines', 'debts', 'rules', 'households', 'members', 'safety')),
  was jsonb,
  now jsonb,
  undo boolean not null default false
);
create index history_household on public.history (household_id, id desc);

alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
revoke all on public.history from anon, authenticated, service_role;
-- Reading only. Nobody can change or remove what happened.
grant select on public.history to authenticated;
alter table public.history enable row level security;
create policy "own family" on public.history for select to authenticated
  using (household_id = (select private.my_household()));

create function private.keep_history() returns trigger
language plpgsql security definer set search_path = '' set timezone = 'UTC'
as $$
declare
  old_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  new_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  home uuid := (coalesce(new_row, old_row) ->> case tg_table_name when 'households' then 'id' else 'household_id' end)::uuid;
begin
  if old_row is not distinct from new_row or not exists (select 1 from public.households where id = home) then return null; end if;
  insert into public.history (household_id, who, tbl, was, now, undo) values (
    home,
    -- Someone who is only just joining is not signed in yet.
    coalesce((select auth.uid()), (new_row ->> 'user_id')::uuid),
    tg_table_name, old_row - 'household_id', new_row - 'household_id',
    coalesce(current_setting('budget.undo', true) = 'yes', false));
  return null;
end $$;
revoke all on function private.keep_history() from public;

create trigger keep_history after update on public.households for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.members for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.debts for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.lines for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.month_lines for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.txns for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.balances for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.rules for each row execute function private.keep_history();

create function private.note_safety(person uuid, event text, device text default null) returns void
language sql volatile security definer set search_path = ''
as $$
  insert into public.history (household_id, who, tbl, now)
  select m.household_id, person, 'safety', jsonb_strip_nulls(jsonb_build_object('event', event, 'device', left(device, 300)))
  from public.members m where m.user_id = person;
  -- Every phone in the family looks at once. A device that was just signed out finds that it is out.
  select realtime.send('{}'::jsonb, 'changed', 'person:' || f.user_id, true)
  from public.members m join public.members f on f.household_id = m.household_id where m.user_id = person;
$$;
revoke all on function private.note_safety(uuid, text, text) from public;

-- Sign-ins, new passwords, and the sign-in code going on or off.
create function private.note_login() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    if tg_table_name = 'users' then
      delete from private.family_codes where made_by = new.id;
      perform private.note_safety(new.id, 'password');
    elsif tg_table_name = 'mfa_factors' and tg_op = 'DELETE' then
      perform private.note_safety(old.user_id, 'code-off');
    elsif tg_table_name = 'mfa_factors' then
      perform private.note_safety(new.user_id, 'code-on');
    elsif tg_op = 'UPDATE' then
      -- The sign-in code came after the password. Turning the code on looks the same, but that device was in already,
      -- and all others are signed out.
      if exists (select 1 from public.history h where h.who = new.user_id and h.at = now() and h.now ->> 'event' = 'code-on') then
        delete from private.family_codes where made_by = new.user_id and made_in <> new.id;
      else
        perform private.note_safety(new.user_id, 'signed-in', new.user_agent);
      end if;
    else
      perform private.note_safety(new.user_id, case
        when exists (select 1 from auth.mfa_factors f where f.user_id = new.user_id and f.status = 'verified') then 'password-right'
        else 'signed-in' end, new.user_agent);
    end if;
  exception when others then
    -- Keeping a record must never stop anyone from signing in.
    raise warning 'Not kept in the history: %', sqlerrm;
  end;
  return null;
end $$;
revoke all on function private.note_login() from public;

create trigger note_login after insert on auth.sessions for each row execute function private.note_login();
create trigger note_login_code after update of aal on auth.sessions for each row
  when (new.aal::text = 'aal2' and old.aal is distinct from new.aal) execute function private.note_login();
create trigger note_login after update of encrypted_password on auth.users for each row
  when (old.encrypted_password is distinct from new.encrypted_password) execute function private.note_login();
create trigger note_login after update of status on auth.mfa_factors for each row
  when (new.status = 'verified' and old.status <> 'verified') execute function private.note_login();
create trigger note_login_off after delete on auth.mfa_factors for each row
  when (old.status = 'verified') execute function private.note_login();

/* ---------- is it really you ---------- */

-- The wrong passwords of the last hour. Whoever holds your phone could otherwise keep guessing.
create table private.wrong_passwords (
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now()
);
create index wrong_passwords_user on private.wrong_passwords (user_id);
alter table private.wrong_passwords enable row level security;
revoke all on private.wrong_passwords from public, anon, authenticated;

-- Whether this is the password of whoever is signed in.
create function private.right_password(password text) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare me uuid := auth.uid();
begin
  if private.my_household() is null then raise exception 'signed_out' using errcode = '42501'; end if;
  -- One at a time, so that many tries at once do not slip past the count.
  perform pg_advisory_xact_lock(hashtextextended(me::text, 0));
  delete from private.wrong_passwords where at < now() - interval '1 hour';
  if (select count(*) from private.wrong_passwords where user_id = me) >= 10 then raise exception 'too_many_tries'; end if;
  if (select u.encrypted_password = extensions.crypt(password, u.encrypted_password) from auth.users u where u.id = me) then return true; end if;
  insert into private.wrong_passwords (user_id) values (me);
  return false;
end $$;
revoke all on function private.right_password(text) from public;
grant execute on function private.right_password(text) to authenticated;

create function public.right_password(password text) returns boolean
language sql volatile security invoker set search_path = ''
as $$ select private.right_password(password) $$;
revoke all on function public.right_password(text) from public, anon, service_role;
grant execute on function public.right_password(text) to authenticated;

/* ---------- family codes ---------- */

-- Who made a code, and on which device. Empty when it was made outside the app.
alter table private.family_codes
  add column made_by uuid references auth.users (id) on delete cascade,
  add column made_in uuid;
create index family_codes_made_by on private.family_codes (made_by);

drop function public.make_family_code();
drop function private.make_family_code();

-- A family code can give someone a new password, so having your phone in hand is not enough to make one.
-- Answers nothing when the password is wrong.
create function private.make_family_code(password text) returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  home uuid := private.my_household();
  code text;
begin
  -- This also refuses whoever is not in the family.
  if not private.right_password(password) then return null; end if;
  code := private.new_family_code(home, 1, interval '24 hours');
  update private.family_codes set made_by = auth.uid(), made_in = (auth.jwt() ->> 'session_id')::uuid where household_id = home;
  perform private.note_safety(auth.uid(), 'family-code');
  return code;
end $$;
revoke all on function private.make_family_code(text) from public;
grant execute on function private.make_family_code(text) to authenticated;

create function public.make_family_code(password text) returns text
language sql volatile security invoker set search_path = ''
as $$ select private.make_family_code(password) $$;
revoke all on function public.make_family_code(text) from public, anon, service_role;
grant execute on function public.make_family_code(text) to authenticated;

-- Either of you can take a code back that was not used yet.
create function private.cancel_family_code() returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if private.my_household() is null then raise exception 'signed_out' using errcode = '42501'; end if;
  delete from private.family_codes where household_id = private.my_household();
  if found then perform private.note_safety(auth.uid(), 'family-code-back'); end if;
end $$;
revoke all on function private.cancel_family_code() from public;
grant execute on function private.cancel_family_code() to authenticated;

create function public.cancel_family_code() returns void
language sql volatile security invoker set search_path = ''
as $$ select private.cancel_family_code() $$;
revoke all on function public.cancel_family_code() from public, anon, service_role;
grant execute on function public.cancel_family_code() to authenticated;

-- Uses the code up and signs the person out everywhere, so an old phone stops working too.
-- The sign-in code goes off as well: whoever lost their phone could not get in otherwise.
create or replace function public.finish_reset(p_hash text, p_user uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  update private.family_codes set uses_left = uses_left - 1 where code_hash = p_hash and uses_left > 0;
  delete from auth.mfa_factors where user_id = p_user;
  delete from auth.sessions where user_id = p_user;
end $$;

/* ---------- where you are signed in ---------- */

create function private.my_safety() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'devices', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', s.id,
        'device', coalesce(s.user_agent, ''),
        'since', s.created_at,
        'used', greatest(s.created_at, s.refreshed_at at time zone 'UTC'),
        'here', s.id = (auth.jwt() ->> 'session_id')::uuid,
        -- The password was right, but the sign-in code was never typed.
        'stopped', s.aal::text = 'aal1' and exists (select 1 from auth.mfa_factors f where f.user_id = s.user_id and f.status = 'verified')
      ) order by greatest(s.created_at, s.refreshed_at at time zone 'UTC') desc), '[]'::jsonb)
      from auth.sessions s where s.user_id = (select auth.uid())),
    'codes', (select coalesce(jsonb_agg(m.user_id), '[]'::jsonb) from public.members m
      where m.household_id = mine.home and exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified')),
    -- A family code that nobody used yet.
    'familyCode', (select jsonb_build_object('by', c.made_by, 'until', c.expires_at) from private.family_codes c
      where c.household_id = mine.home and c.uses_left > 0 and c.expires_at > now() order by c.created_at desc limit 1))
  from (select private.my_household() as home) mine where mine.home is not null
$$;
revoke all on function private.my_safety() from public;
grant execute on function private.my_safety() to authenticated;

-- Signs out one other device of your own, or all of them. Family codes that were not made here stop working:
-- someone who had to be signed out may have made one, also just before leaving by themselves.
create function private.sign_out_devices(device uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  here uuid := (auth.jwt() ->> 'session_id')::uuid;
begin
  if private.my_household() is null then raise exception 'signed_out' using errcode = '42501'; end if;
  delete from private.family_codes where made_by = me and made_in <> here;
  delete from auth.sessions where user_id = me and id <> here and (device is null or id = device);
  perform private.note_safety(me, 'signed-out');
end $$;
revoke all on function private.sign_out_devices(uuid) from public;
grant execute on function private.sign_out_devices(uuid) to authenticated;

create function public.sign_out_devices(device uuid default null) returns void
language sql volatile security invoker set search_path = ''
as $$ select private.sign_out_devices(device) $$;
revoke all on function public.sign_out_devices(uuid) from public, anon, service_role;
grant execute on function public.sign_out_devices(uuid) to authenticated;

/* ---------- opening the budget ---------- */

-- Everything in one answer, so the screen never mixes old and new.
create function public.budget(since date default null) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'household', to_jsonb(h) - 'created_at',
    'members', (select coalesce(jsonb_agg(to_jsonb(m) - 'household_id' - 'created_at' order by m.created_at), '[]'::jsonb) from public.members m),
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) - 'household_id' order by l.sort, l.name), '[]'::jsonb) from public.lines l),
    'monthLines', (select coalesce(jsonb_agg(to_jsonb(a) - 'household_id' order by a.month), '[]'::jsonb) from public.month_lines a),
    'debts', (select coalesce(jsonb_agg(to_jsonb(d) - 'household_id' order by d.sort), '[]'::jsonb) from public.debts d),
    'rules', (select coalesce(jsonb_agg(to_jsonb(r) - 'household_id' order by r.pattern), '[]'::jsonb) from public.rules r),
    'balances', (select coalesce(jsonb_agg(to_jsonb(b) - 'household_id' order by b.on_date desc, b.created_at desc), '[]'::jsonb)
      from (select * from public.balances order by on_date desc, created_at desc limit 500) b),
    'txns', (select coalesce(jsonb_agg(to_jsonb(t) - 'household_id' order by t.on_date desc, t.id), '[]'::jsonb)
      from public.txns t where since is null or t.on_date >= since),
    'safety', private.my_safety())
  from public.households h
$$;
revoke all on function public.budget(date) from public, anon, service_role;
grant execute on function public.budget(date) to authenticated;

/* ---------- saving ---------- */

-- Takes the app's list of changes. One of them going wrong means none of them is saved.
-- It runs with the rights of the person who calls it, so the rules above decide what is allowed.
create function public.save_changes(changes jsonb) returns void
language plpgsql volatile security invoker set search_path = ''
as $$
declare c jsonb;
begin
  if (select private.my_household()) is null then raise exception 'signed_out' using errcode = '42501'; end if;
  for c in select value from jsonb_array_elements(changes) with ordinality order by ordinality loop
    case c ->> 'do'
      when 'add-txns', 'save-txns' then
        -- A statement line that is already there is skipped, so reading one twice is harmless.
        insert into public.txns (id, account, on_date, amount, what, line_id, source, confirmed, ext_key, created_at)
          select t.id, t.account, t.on_date, t.amount, t.what, t.line_id, t.source, t.confirmed, t.ext_key, t.created_at
          from jsonb_populate_recordset(null::public.txns, c -> 'rows') t
          where c ->> 'do' = 'add-txns' and t.ext_key is not null
          on conflict do nothing;
        -- Any other payment is known by its id, so trying again after a dropped signal adds nothing twice.
        insert into public.txns (id, account, on_date, amount, what, line_id, source, confirmed, ext_key, created_at)
          select t.id, t.account, t.on_date, t.amount, t.what, t.line_id, t.source, t.confirmed, t.ext_key, t.created_at
          from jsonb_populate_recordset(null::public.txns, c -> 'rows') t
          where c ->> 'do' = 'save-txns' or t.ext_key is null
          on conflict (id) do update set account = excluded.account, on_date = excluded.on_date, amount = excluded.amount, what = excluded.what,
            line_id = excluded.line_id, source = excluded.source, confirmed = excluded.confirmed, ext_key = excluded.ext_key, created_at = excluded.created_at;
      when 'remove-txns' then
        delete from public.txns where id in (select value::uuid from jsonb_array_elements_text(c -> 'ids'));
      when 'add-balances' then
        insert into public.balances (id, account, on_date, amount, source, created_at)
          select b.id, b.account, b.on_date, b.amount, b.source, b.created_at from jsonb_populate_recordset(null::public.balances, c -> 'rows') b
          on conflict (id) do nothing;
      when 'save-line' then
        insert into public.lines (id, grp, slot, name, amount, account, track, due_day, note, last_actual, debt_id, sort, archived)
          select l.id, l.grp, l.slot, l.name, l.amount, l.account, l.track, l.due_day, l.note, l.last_actual, l.debt_id, l.sort, l.archived
          from jsonb_populate_record(null::public.lines, c -> 'line') l
          on conflict (id) do update set grp = excluded.grp, slot = excluded.slot, name = excluded.name, amount = excluded.amount, account = excluded.account,
            track = excluded.track, due_day = excluded.due_day, note = excluded.note, last_actual = excluded.last_actual, debt_id = excluded.debt_id,
            sort = excluded.sort, archived = excluded.archived;
      when 'set-months' then
        insert into public.month_lines (line_id, month, amount, taken)
          select a.line_id, a.month, a.amount, coalesce(a.taken, '{}'::jsonb) from jsonb_populate_recordset(null::public.month_lines, c -> 'rows') a
          where a.amount is not null
          on conflict (line_id, month) do update set amount = excluded.amount, taken = excluded.taken;
        -- No amount means back to the normal one.
        delete from public.month_lines m using jsonb_populate_recordset(null::public.month_lines, c -> 'rows') a
          where a.amount is null and m.line_id = a.line_id and m.month = a.month;
      when 'save-debt' then
        insert into public.debts (id, kind, name, balance, balance_on, rate, fee, account, credit_limit, note, sort)
          select d.id, d.kind, d.name, d.balance, d.balance_on, d.rate, d.fee, d.account, d.credit_limit, d.note, d.sort
          from jsonb_populate_record(null::public.debts, c -> 'debt') d
          on conflict (id) do update set kind = excluded.kind, name = excluded.name, balance = excluded.balance, balance_on = excluded.balance_on,
            rate = excluded.rate, fee = excluded.fee, account = excluded.account, credit_limit = excluded.credit_limit, note = excluded.note, sort = excluded.sort;
      when 'add-rules' then
        insert into public.rules (pattern, line_id)
          select r.pattern, r.line_id from jsonb_populate_recordset(null::public.rules, c -> 'rules') r
          on conflict (household_id, pattern) do update set line_id = excluded.line_id;
      when 'remove-rule' then
        delete from public.rules where id = (c ->> 'id')::uuid;
      when 'save-household' then
        update public.households set
          name = coalesce(c #>> '{patch,name}', name),
          loans_by = coalesce((c #>> '{patch,loans_by}')::date, loans_by),
          car_by = coalesce((c #>> '{patch,car_by}')::date, car_by)
          where id = (select private.my_household());
    end case;
  end loop;
end $$;
revoke all on function public.save_changes(jsonb) from public, anon, service_role;
grant execute on function public.save_changes(jsonb) to authenticated;

/* ---------- undoing ---------- */

-- Puts rows back as they were, the last change first. If one of them was changed again later,
-- nothing happens at all: that later change would be lost without anybody noticing.
create function private.undo_changes(ids bigint[]) returns void
language plpgsql volatile security definer set search_path = '' set timezone = 'UTC'
as $$
declare
  home uuid := private.my_household();
  h public.history;
  place text;
  found_now jsonb;
  cols text;
begin
  if home is null then raise exception 'signed_out' using errcode = '42501'; end if;
  perform set_config('budget.undo', 'yes', true);
  for h in select * from public.history
    where id = any (ids) and household_id = home and tbl not in ('members', 'safety') order by id desc
  loop
    place := case h.tbl
      when 'month_lines' then 'line_id = ($1 ->> ''line_id'')::uuid and month = ($1 ->> ''month'')::date and household_id = $2'
      when 'households' then 'id = ($1 ->> ''id'')::uuid and id = $2'
      else 'id = ($1 ->> ''id'')::uuid and household_id = $2' end;
    execute format('select to_jsonb(t) - ''household_id'' from public.%I t where %s for update', h.tbl, place)
      into found_now using coalesce(h.now, h.was), home;
    if found_now is distinct from h.now
      or (h.was is null and h.tbl = 'lines' and exists (select 1 from public.txns where household_id = home and line_id = (h.now ->> 'id')::uuid))
    then raise exception 'changed_since'; end if;

    if h.was is null then
      execute format('delete from public.%I where %s', h.tbl, place) using h.now, home;
    elsif h.now is null then
      execute format('insert into public.%1$I select * from jsonb_populate_record(null::public.%1$I, $1 || jsonb_build_object(''household_id'', $2))', h.tbl) using h.was, home;
    else
      select string_agg(quote_ident(key), ', ') into cols from jsonb_object_keys(h.was) key;
      execute format('update public.%1$I set (%2$s) = (select %2$s from jsonb_populate_record(null::public.%1$I, $1)) where %3$s', h.tbl, cols, place) using h.was, home;
    end if;
  end loop;
  perform set_config('budget.undo', '', true);
end $$;
revoke all on function private.undo_changes(bigint[]) from public;
grant execute on function private.undo_changes(bigint[]) to authenticated;

create function public.undo_changes(ids bigint[]) returns void
language sql volatile security invoker set search_path = ''
as $$ select private.undo_changes(ids) $$;
revoke all on function public.undo_changes(bigint[]) from public, anon, service_role;
grant execute on function public.undo_changes(bigint[]) to authenticated;

/* ---------- nobody may do more than the app needs ---------- */

revoke all on public.households, public.members, public.debts, public.lines, public.month_lines,
  public.txns, public.balances, public.rules from service_role;
revoke delete on public.lines, public.debts, public.balances from authenticated;
revoke update on public.balances from authenticated;
revoke update (name) on public.members from authenticated;
drop policy "change own name" on public.members;

/* ---------- nothing impossible ---------- */

-- A date without an end, or an amount that is not a number, would keep the app from opening on both phones.
alter table public.households add constraint households_possible check (
  loans_by between '2000-01-01' and '2100-01-01' and car_by between '2000-01-01' and '2100-01-01');
alter table public.debts add constraint debts_possible check (
  balance < 100000000 and credit_limit < 100000000 and fee < 100000000 and balance_on between '2000-01-01' and '2100-01-01');
alter table public.lines add constraint lines_possible check (amount < 100000000 and abs(last_actual) < 100000000);
alter table public.month_lines add constraint month_lines_possible check (
  amount < 100000000 and month between '2000-01-01' and '2100-01-01'
  and not jsonb_path_exists(taken, 'strict $.* ? (@.type() != "number" || @ < 0 || @ >= 100000000)'));
alter table public.txns add constraint txns_possible check (
  abs(amount) < 100000000 and on_date between '2000-01-01' and '2100-01-01' and created_at between '2000-01-01' and '2100-01-01');
alter table public.balances add constraint balances_possible check (
  abs(amount) < 100000000 and on_date between '2000-01-01' and '2100-01-01' and created_at between '2000-01-01' and '2100-01-01');
