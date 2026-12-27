-- Each of the two bank accounts belongs to one person, also when both join at the same moment.
alter table public.members add constraint members_one_per_account unique (household_id, account);

create or replace function public.join_family(p_hash text, p_user uuid, p_name text, p_account text) returns void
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
  if exists (select 1 from public.members where household_id = home and account = p_account) then
    raise exception 'account_taken';
  end if;
  insert into public.members (user_id, household_id, name, account) values (p_user, home, p_name, p_account);
  update private.family_codes set uses_left = uses_left - 1 where code_hash = p_hash;
end $$;
