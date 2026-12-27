-- Both phones update by themselves, on a line only their owner can listen to.
--
-- Before this, anyone with the public key could hear that some table had changed (never what).
-- Now each member has a line of their own, and all it ever says is "changed".

alter publication supabase_realtime drop table public.households, public.members, public.debts, public.lines,
  public.month_lines, public.txns, public.balances, public.rules;

create function private.tell_family() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare home uuid := private.my_household();
begin
  -- Someone who is only just joining is not signed in yet.
  if tg_table_name = 'members' then home := new.household_id; end if;
  perform realtime.send('{}'::jsonb, 'changed', 'person:' || m.user_id, true)
    from public.members m where m.household_id = home;
  return null;
end $$;
revoke all on function private.tell_family() from public;

create trigger tell_family after insert or update on public.members for each row execute function private.tell_family();
create trigger tell_family after update on public.households for each statement execute function private.tell_family();
create trigger tell_family after insert or update or delete on public.debts for each statement execute function private.tell_family();
create trigger tell_family after insert or update or delete on public.lines for each statement execute function private.tell_family();
create trigger tell_family after insert or update or delete on public.month_lines for each statement execute function private.tell_family();
create trigger tell_family after insert or update or delete on public.txns for each statement execute function private.tell_family();
create trigger tell_family after insert or update or delete on public.balances for each statement execute function private.tell_family();
create trigger tell_family after insert or update or delete on public.rules for each statement execute function private.tell_family();

-- Listening only. Nobody can send on these lines.
create policy "hear your own line" on realtime.messages for select to authenticated
  using (extension = 'broadcast' and realtime.topic() = 'person:' || (select auth.uid()));
