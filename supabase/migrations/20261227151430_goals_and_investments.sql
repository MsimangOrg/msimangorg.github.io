-- Goals and investments.
--
--  * The overdraft gets its own date, next to the loans and the car.
--  * A loan can have a fixed amount on top of its instalment, and remembers what was owed at the start.
--  * Savings and investments get a place of their own, with a goal and what they were worth on a day.
--
-- A phone that still has the app of before this keeps working: what it does not know stays as it is.

/* ---------- goals and loans ---------- */

-- For a family that is here already: the payday half a year from now. A new one has to say it.
alter table public.households add column overdraft_by date not null
  default (date_trunc('month', now()) + interval '6 months 24 days')::date
  constraint households_overdraft_by_possible check (overdraft_by between '2000-01-01' and '2100-01-01');
alter table public.households alter column overdraft_by drop default;
grant update (overdraft_by) on public.households to authenticated;

alter table public.debts
  add column extra numeric(12, 2) check (extra >= 0 and extra < 100000000),
  add column began numeric(12, 2) check (began >= 0 and began < 100000000);

/* ---------- savings and investments ---------- */

create table public.investments (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  place text not null default '' check (char_length(place) <= 60),
  goal numeric(12, 2) check (goal > 0 and goal < 100000000),
  goal_by date check (goal_by between '2000-01-01' and '2100-01-01'),
  -- Yearly, as a fraction. It is what the family expects, not what anybody promised.
  growth numeric(6, 4) not null default 0 check (growth between 0 and 1),
  -- What goes in on top every payday once all debts are gone.
  later numeric(12, 2) not null default 0 check (later >= 0 and later < 100000000),
  sort integer not null default 0,
  archived boolean not null default false,
  unique (household_id, id)
);

-- What it was worth on a day, as its own app or statement says.
create table public.investment_values (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  investment_id uuid not null,
  on_date date not null check (on_date between '2000-01-01' and '2100-01-01'),
  amount numeric(12, 2) not null check (amount >= 0 and amount < 100000000),
  created_at timestamptz not null default now() check (created_at between '2000-01-01' and '2100-01-01'),
  foreign key (household_id, investment_id) references public.investments (household_id, id) on delete cascade
);
create index investment_values_date on public.investment_values (household_id, investment_id, on_date desc);

-- The budget line that puts money in it every month.
alter table public.lines
  add column investment_id uuid,
  add constraint lines_investment foreign key (household_id, investment_id)
    references public.investments (household_id, id) on delete set null (investment_id);
create index lines_investment on public.lines (household_id, investment_id);

/* ---------- who may see and change them ---------- */

revoke all on public.investments, public.investment_values from public, anon, authenticated, service_role;
grant select, insert, update on public.investments to authenticated;
grant select, insert on public.investment_values to authenticated;
alter table public.investments enable row level security;
alter table public.investment_values enable row level security;
create policy "own family" on public.investments for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));
create policy "own family" on public.investment_values for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));

/* ---------- history, and both phones up to date ---------- */

alter table public.history drop constraint history_tbl_check;
alter table public.history add constraint history_tbl_check check (tbl in
  ('txns', 'balances', 'lines', 'month_lines', 'debts', 'rules', 'households', 'members', 'safety', 'investments', 'investment_values'));

create trigger keep_history after insert or update or delete on public.investments for each row execute function private.keep_history();
create trigger keep_history after insert or update or delete on public.investment_values for each row execute function private.keep_history();
create trigger tell_family after insert or update or delete on public.investments for each statement execute function private.tell_family();
create trigger tell_family after insert or update or delete on public.investment_values for each statement execute function private.tell_family();

/* ---------- opening the budget ---------- */

create or replace function public.budget(since date default null) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'household', to_jsonb(h) - 'created_at',
    'members', (select coalesce(jsonb_agg(to_jsonb(m) - 'household_id' - 'created_at' order by m.created_at), '[]'::jsonb) from public.members m),
    'lines', (select coalesce(jsonb_agg(to_jsonb(l) - 'household_id' order by l.sort, l.name), '[]'::jsonb) from public.lines l),
    'monthLines', (select coalesce(jsonb_agg(to_jsonb(a) - 'household_id' order by a.month), '[]'::jsonb) from public.month_lines a),
    'debts', (select coalesce(jsonb_agg(to_jsonb(d) - 'household_id' order by d.sort), '[]'::jsonb) from public.debts d),
    'investments', (select coalesce(jsonb_agg(to_jsonb(i) - 'household_id' order by i.sort, i.name), '[]'::jsonb) from public.investments i),
    'investmentValues', (select coalesce(jsonb_agg(to_jsonb(v) - 'household_id' order by v.on_date desc, v.created_at desc), '[]'::jsonb) from public.investment_values v),
    'rules', (select coalesce(jsonb_agg(to_jsonb(r) - 'household_id' order by r.pattern), '[]'::jsonb) from public.rules r),
    'balances', (select coalesce(jsonb_agg(to_jsonb(b) - 'household_id' order by b.on_date desc, b.created_at desc), '[]'::jsonb)
      from (select * from public.balances order by on_date desc, created_at desc limit 500) b),
    'txns', (select coalesce(jsonb_agg(to_jsonb(t) - 'household_id' order by t.on_date desc, t.id), '[]'::jsonb)
      from public.txns t where since is null or t.on_date >= since),
    'safety', private.my_safety())
  from public.households h
$$;

/* ---------- saving ---------- */

create or replace function public.save_changes(changes jsonb) returns void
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
        insert into public.lines (id, grp, slot, name, amount, account, track, due_day, note, last_actual, debt_id, investment_id, sort, archived)
          select l.id, l.grp, l.slot, l.name, l.amount, l.account, l.track, l.due_day, l.note, l.last_actual, l.debt_id, l.investment_id, l.sort, l.archived
          from jsonb_populate_record(null::public.lines, c -> 'line') l
          on conflict (id) do update set grp = excluded.grp, slot = excluded.slot, name = excluded.name, amount = excluded.amount, account = excluded.account,
            track = excluded.track, due_day = excluded.due_day, note = excluded.note, last_actual = excluded.last_actual, debt_id = excluded.debt_id,
            investment_id = case when (c -> 'line') ? 'investment_id' then excluded.investment_id else lines.investment_id end,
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
        insert into public.debts (id, kind, name, balance, balance_on, rate, fee, extra, account, credit_limit, began, note, sort)
          select d.id, d.kind, d.name, d.balance, d.balance_on, d.rate, d.fee, d.extra, d.account, d.credit_limit, d.began, d.note, d.sort
          from jsonb_populate_record(null::public.debts, c -> 'debt') d
          on conflict (id) do update set kind = excluded.kind, name = excluded.name, balance = excluded.balance, balance_on = excluded.balance_on,
            rate = excluded.rate, fee = excluded.fee, account = excluded.account, credit_limit = excluded.credit_limit, note = excluded.note, sort = excluded.sort,
            extra = case when (c -> 'debt') ? 'extra' then excluded.extra else debts.extra end,
            began = coalesce(excluded.began, debts.began);
      when 'save-investment' then
        insert into public.investments (id, name, place, goal, goal_by, growth, later, sort, archived)
          select i.id, i.name, i.place, i.goal, i.goal_by, i.growth, i.later, i.sort, i.archived
          from jsonb_populate_record(null::public.investments, c -> 'investment') i
          on conflict (id) do update set name = excluded.name, place = excluded.place, goal = excluded.goal, goal_by = excluded.goal_by,
            growth = excluded.growth, later = excluded.later, sort = excluded.sort, archived = excluded.archived;
      when 'add-values' then
        insert into public.investment_values (id, investment_id, on_date, amount, created_at)
          select v.id, v.investment_id, v.on_date, v.amount, v.created_at from jsonb_populate_recordset(null::public.investment_values, c -> 'rows') v
          on conflict (id) do nothing;
      when 'add-rules' then
        insert into public.rules (pattern, line_id)
          select r.pattern, r.line_id from jsonb_populate_recordset(null::public.rules, c -> 'rules') r
          on conflict (household_id, pattern) do update set line_id = excluded.line_id;
      when 'remove-rule' then
        delete from public.rules where id = (c ->> 'id')::uuid;
      when 'save-household' then
        update public.households set
          name = coalesce(c #>> '{patch,name}', name),
          overdraft_by = coalesce((c #>> '{patch,overdraft_by}')::date, overdraft_by),
          loans_by = coalesce((c #>> '{patch,loans_by}')::date, loans_by),
          car_by = coalesce((c #>> '{patch,car_by}')::date, car_by)
          where id = (select private.my_household());
    end case;
  end loop;
end $$;

/* ---------- undoing ---------- */

create or replace function private.undo_changes(ids bigint[]) returns void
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
    -- What was kept before a column was added does not know that column. Only the ones it knows count.
    if found_now is not null and h.now is not null then
      select jsonb_object_agg(e.key, e.value) into found_now from jsonb_each(found_now) e where h.now ? e.key;
    end if;
    if found_now is distinct from h.now
      or (h.was is null and h.tbl = 'lines' and exists (select 1 from public.txns where household_id = home and line_id = (h.now ->> 'id')::uuid))
      or (h.was is null and h.tbl = 'investments' and (
        exists (select 1 from public.investment_values where household_id = home and investment_id = (h.now ->> 'id')::uuid)
        or exists (select 1 from public.lines where household_id = home and investment_id = (h.now ->> 'id')::uuid)))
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
