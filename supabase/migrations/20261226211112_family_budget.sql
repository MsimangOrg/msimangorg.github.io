-- Family budget: tables, who may see them, and family codes.
--
-- Every row belongs to one household. A signed-in person can only reach rows of the
-- household they are a member of, and nobody else can reach anything.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

/* ---------- households and members ---------- */

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  loans_by date not null,
  car_by date not null,
  plan_from date not null,
  created_at timestamptz not null default now()
);

create table public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  household_id uuid not null references public.households (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  account text not null check (char_length(account) between 1 and 40),
  created_at timestamptz not null default now()
);
create index members_household on public.members (household_id);

create function private.my_household() returns uuid
language sql stable security definer set search_path = ''
as $$ select household_id from public.members where user_id = (select auth.uid()) $$;
revoke all on function private.my_household() from public;
grant execute on function private.my_household() to authenticated;

/* ---------- the budget ---------- */

create table public.debts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  kind text not null check (kind in ('overdraft', 'loan', 'car')),
  name text not null check (char_length(name) between 1 and 60),
  balance numeric(12, 2) check (balance >= 0),
  balance_on date,
  rate numeric(6, 4) not null default 0 check (rate between 0 and 1),
  fee numeric(10, 2) not null default 0 check (fee >= 0),
  account text not null check (char_length(account) between 1 and 40),
  credit_limit numeric(12, 2) check (credit_limit >= 0),
  note text not null default '' check (char_length(note) <= 300),
  sort integer not null default 0,
  unique (household_id, id)
);
create unique index debts_one_overdraft on public.debts (household_id) where kind = 'overdraft';

create table public.lines (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  grp text not null check (grp in ('income', 'home', 'transport', 'daily', 'giving', 'saving', 'wants', 'loans', 'passthrough')),
  slot text not null default 'other' check (char_length(slot) between 1 and 30),
  name text not null check (char_length(name) between 1 and 60),
  amount numeric(12, 2) not null default 0 check (amount >= 0),
  account text not null check (char_length(account) between 1 and 40),
  track text not null default 'spend' check (track in ('bill', 'spend')),
  due_day smallint check (due_day between 1 and 31),
  note text not null default '' check (char_length(note) <= 300),
  last_actual numeric(12, 2),
  debt_id uuid,
  sort integer not null default 0,
  archived boolean not null default false,
  unique (household_id, id),
  foreign key (household_id, debt_id) references public.debts (household_id, id) on delete set null (debt_id)
);
create index lines_debt on public.lines (household_id, debt_id);

create table public.month_lines (
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  line_id uuid not null,
  month date not null check (extract(day from month) = 25),
  amount numeric(12, 2) not null check (amount >= 0),
  primary key (line_id, month),
  foreign key (household_id, line_id) references public.lines (household_id, id) on delete cascade
);
create index month_lines_line on public.month_lines (household_id, line_id);

/* ---------- what really happened ---------- */

create table public.txns (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  account text not null check (char_length(account) between 1 and 40),
  on_date date not null,
  amount numeric(12, 2) not null,
  what text not null default '' check (char_length(what) <= 200),
  line_id uuid,
  source text not null default 'typed' check (source in ('typed', 'screenshot', 'statement')),
  confirmed boolean not null default false,
  ext_key text check (char_length(ext_key) <= 120),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (household_id, ext_key),
  foreign key (household_id, line_id) references public.lines (household_id, id) on delete set null (line_id)
);
create index txns_date on public.txns (household_id, on_date desc, id);
create index txns_line on public.txns (household_id, line_id);
create index txns_created_by on public.txns (created_by);

create table public.balances (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  account text not null check (char_length(account) between 1 and 40),
  on_date date not null,
  amount numeric(12, 2) not null,
  source text not null default 'typed' check (source in ('typed', 'screenshot', 'statement')),
  created_at timestamptz not null default now()
);
create index balances_date on public.balances (household_id, account, on_date desc);

create table public.rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null default private.my_household() references public.households (id) on delete cascade,
  pattern text not null check (char_length(pattern) between 2 and 80),
  line_id uuid not null,
  unique (household_id, pattern),
  foreign key (household_id, line_id) references public.lines (household_id, id) on delete cascade
);
create index rules_line on public.rules (household_id, line_id);

/* ---------- who may see what ---------- */

revoke all on public.households, public.members, public.debts, public.lines, public.month_lines,
  public.txns, public.balances, public.rules from anon, authenticated;

grant select on public.households, public.members to authenticated;
grant update (name, loans_by, car_by) on public.households to authenticated;
grant update (name) on public.members to authenticated;
grant select, insert, update, delete on public.debts, public.lines, public.month_lines,
  public.txns, public.balances, public.rules to authenticated;

alter table public.households enable row level security;
alter table public.members enable row level security;
alter table public.debts enable row level security;
alter table public.lines enable row level security;
alter table public.month_lines enable row level security;
alter table public.txns enable row level security;
alter table public.balances enable row level security;
alter table public.rules enable row level security;

create policy "own household" on public.households for select to authenticated
  using (id = (select private.my_household()));
create policy "change own household" on public.households for update to authenticated
  using (id = (select private.my_household())) with check (id = (select private.my_household()));
create policy "own family" on public.members for select to authenticated
  using (household_id = (select private.my_household()));
create policy "change own name" on public.members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "own family" on public.debts for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));
create policy "own family" on public.lines for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));
create policy "own family" on public.month_lines for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));
create policy "own family" on public.txns for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));
create policy "own family" on public.balances for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));
create policy "own family" on public.rules for all to authenticated
  using (household_id = (select private.my_household())) with check (household_id = (select private.my_household()));

/* ---------- family codes ---------- */

-- A code lets a family member make a login, or choose a new password. Only a hash of it is
-- kept, it works a set number of times, and it expires.
create table private.family_codes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  code_hash text not null unique,
  uses_left smallint not null check (uses_left >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index family_codes_household on private.family_codes (household_id);
alter table private.family_codes enable row level security;
revoke all on private.family_codes from public, anon, authenticated;

create function private.new_family_code(home uuid, uses integer, valid_for interval) returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  -- 32 letters and digits that are hard to mix up: no I, O, 0 or 1.
  letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea := extensions.gen_random_bytes(12);
  code text := '';
begin
  for i in 0..11 loop
    code := code || substr(letters, (get_byte(bytes, i) & 31) + 1, 1);
  end loop;
  -- A new code replaces any older one.
  delete from private.family_codes where household_id = home;
  insert into private.family_codes (household_id, code_hash, uses_left, expires_at)
  values (home, encode(sha256(convert_to(code, 'UTF8')), 'hex'), uses, now() + valid_for);
  return substr(code, 1, 4) || '-' || substr(code, 5, 4) || '-' || substr(code, 9, 4);
end $$;
revoke all on function private.new_family_code(uuid, integer, interval) from public;

create function private.make_family_code() returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare home uuid := private.my_household();
begin
  if home is null then
    raise exception 'Only a family member can make a code' using errcode = '42501';
  end if;
  return private.new_family_code(home, 1, interval '24 hours');
end $$;
revoke all on function private.make_family_code() from public;
grant execute on function private.make_family_code() to authenticated;

create function public.make_family_code() returns text
language sql volatile security invoker set search_path = ''
as $$ select private.make_family_code() $$;
revoke all on function public.make_family_code() from public, anon;
grant execute on function public.make_family_code() to authenticated;

-- The functions below are for the "family" server function only.

create function public.family_for_code(p_hash text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', h.id,
    'name', h.name,
    'accounts', coalesce((select jsonb_agg(distinct l.account) from public.lines l
      where l.household_id = h.id and l.slot = 'salary' and not l.archived), '[]'::jsonb),
    'taken', coalesce((select jsonb_agg(m.account) from public.members m where m.household_id = h.id), '[]'::jsonb))
  from private.family_codes c join public.households h on h.id = c.household_id
  where c.code_hash = p_hash and c.uses_left > 0 and c.expires_at > now()
$$;

create function public.join_family(p_hash text, p_user uuid, p_name text, p_account text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare home uuid;
begin
  select household_id into home from private.family_codes
    where code_hash = p_hash and uses_left > 0 and expires_at > now() for update;
  if home is null then raise exception 'code_not_valid'; end if;
  if (select count(*) from public.members where household_id = home) >= 2 then raise exception 'family_full'; end if;
  if not exists (select 1 from public.lines where household_id = home and slot = 'salary' and account = p_account) then
    raise exception 'account_not_known';
  end if;
  insert into public.members (user_id, household_id, name, account) values (p_user, home, p_name, p_account);
  update private.family_codes set uses_left = uses_left - 1 where code_hash = p_hash;
end $$;

create function public.member_for_code(p_hash text, p_email text) returns uuid
language sql stable security definer set search_path = ''
as $$
  select m.user_id from private.family_codes c
  join public.members m on m.household_id = c.household_id
  join auth.users u on u.id = m.user_id
  where c.code_hash = p_hash and c.uses_left > 0 and c.expires_at > now() and lower(u.email) = lower(p_email)
$$;

-- Uses the code up and signs the person out everywhere, so an old phone stops working too.
create function public.finish_reset(p_hash text, p_user uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  update private.family_codes set uses_left = uses_left - 1 where code_hash = p_hash and uses_left > 0;
  delete from auth.sessions where user_id = p_user;
end $$;

revoke all on function public.family_for_code(text), public.join_family(text, uuid, text, text),
  public.member_for_code(text, text), public.finish_reset(text, uuid) from public, anon, authenticated;
grant execute on function public.family_for_code(text), public.join_family(text, uuid, text, text),
  public.member_for_code(text, text), public.finish_reset(text, uuid) to service_role;

/* ---------- both phones update by themselves ---------- */

alter publication supabase_realtime add table public.households, public.members, public.debts, public.lines,
  public.month_lines, public.txns, public.balances, public.rules;
