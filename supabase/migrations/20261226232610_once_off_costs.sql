-- Once-off costs: a car service, a licence, a burst tyre. They sit next to the normal budget.
alter table public.lines drop constraint lines_grp_check;
alter table public.lines add constraint lines_grp_check
  check (grp in ('income', 'once', 'home', 'transport', 'daily', 'giving', 'saving', 'wants', 'loans', 'passthrough'));

-- What other lines gave up in that month to pay for it, so it can be put back.
alter table public.month_lines add column taken jsonb not null default '{}'::jsonb
  check (jsonb_typeof(taken) = 'object' and pg_column_size(taken) <= 2000);
