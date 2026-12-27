import { useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import type { Change } from '../data/changes.ts';
import { fullDate, goalDates, longDate, shortDate, parts } from '../lib/dates.ts';
import { goalsOf, isDebtGoal, shareOf, type DebtGoal, type Goal } from '../lib/goals.ts';
import { goesIn } from '../lib/invest.ts';
import { oldWords, plural } from '../lib/labels.ts';
import { rand } from '../lib/money.ts';
import { extraToMakeIt, firstExtra, freeFrom, outlook, type Outlook } from '../lib/outlook.ts';
import { limitSteps } from '../lib/plan.ts';
import type { Data } from '../lib/types.ts';
import { Effect } from '../ui/effect.tsx';
import { GoalState } from '../ui/goal.tsx';
import { InvestmentSheet } from '../ui/invest.tsx';
import { Field, Icon, Sheet } from '../ui/kit.tsx';
import { submit, useSave } from '../ui/saving.tsx';

/** Everything the family works towards, and whether it is going to get there. */
export function Goals() {
  const { data, today } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  const goals = useMemo(() => goalsOf(data, view), [data, view]);
  const [open, setOpen] = useState<Goal | 'new' | null>(null);
  const known = goals.filter((g) => !g.unknown);
  const good = known.filter((g) => g.done || (!g.late && g.on !== null));

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Goals</h1></div>
          {!known.length ? (
            <p className="hero-more">{view.plan ? 'Add your first goal below.' : 'Add both bank balances on the Now tab, and the app works out whether you make your goals.'}</p>
          ) : (
            <>
              <p className="hero-label">With the budget as it is now</p>
              <strong className="hero date">{good.length === known.length ? 'All on track' : `${good.length} of ${known.length} on track`}</strong>
              <p className="hero-more">
                {good.length === known.length ? 'You make every goal on its date, as long as you spend what the budget says.' : `${plural(known.length - good.length, 'goal')} ${known.length - good.length === 1 ? 'needs' : 'need'} a change below.`}
              </p>
            </>
          )}
        </div>
      </header>
      <main className="page two">
        <div>
          {view.plan && view.old.length > 0 && (
            <div className="notice warn-box">
              <Icon name="warn" />
              <p className="grow">These dates are worked out with {oldWords(view.old)}. <a href="#/now">Check {view.old.length === 1 ? 'it' : 'them'} first</a>.</p>
            </div>
          )}
          {goals.map((goal) => <Card key={goal.key} goal={goal} view={view} onChange={() => setOpen(goal)} />)}
          <div className="actions" style={{ marginBottom: 24 }}><button className="button quiet" onClick={() => setOpen('new')}>Add a savings goal</button></div>
        </div>
        <div>{view.plan && goals.some((g) => isDebtGoal(g) && !g.done && !g.unknown) && <WhatIf view={view} goals={goals} />}</div>
      </main>
      {open === 'new' ? <InvestmentSheet onClose={() => setOpen(null)} />
        : open && (isDebtGoal(open) ? <DateSheet goal={open} onClose={() => setOpen(null)} /> : <InvestmentSheet investment={open.investment} onClose={() => setOpen(null)} />)}
    </>
  );
}

/** "Limit R39,000 now, R52,000 at first" */
function progress({ kind, began, now, end, done }: Goal): string {
  if (kind === 'saving') return `${rand(now)} of ${rand(end)}`;
  if (done) return `${rand(began)} paid off`;
  const start = began > now ? `, down from ${rand(began)}` : '';
  return kind === 'overdraft' ? `The limit is ${rand(now)}${start}` : `${rand(now)} still owed${start}`;
}

/** What has to happen next to get there. */
function nextStep(goal: Goal, data: Data, view: Outlook): string {
  const { plan, from } = view;
  if (goal.done || goal.unknown || !plan) return '';
  if (!isDebtGoal(goal)) {
    const more = goesIn(data, view, goal.investment, from);
    return more > 0 ? `${rand(more)} goes in every payday.` : 'Nothing goes in yet. You can change that on the Invest tab.';
  }
  const [first] = goal.debts;
  if (goal.kind === 'overdraft') {
    const step = limitSteps(plan, first.credit_limit).find((s) => s.less);
    return step ? `Next: ask ${first.account} to ${step.limit ? `lower the limit to ${rand(step.limit)}` : 'close it'} on ${longDate(step.on)}.` : '';
  }
  const steps = goal.debts.map((d) => plan.months[0].debts[d.id]);
  const paid = steps.reduce((sum, s) => sum + (s?.paid ?? 0), 0);
  const extra = steps.reduce((sum, s) => sum + (s?.extra ?? 0), 0);
  const later = extra || goal.debts.length > 1 ? null : firstExtra(plan, first.id);
  const then = later && later.month !== goal.on ? ` From ${longDate(later.month)} it is ${rand(plan.months.find((m) => m.month === later.month)!.debts[first.id].paid)} every payday.` : '';
  return `Next: ${rand(paid)} on ${longDate(from)}${extra ? `, and ${rand(extra)} of that is extra` : ''}.${then}`;
}

function Card({ goal, view, onChange }: { goal: Goal; view: Outlook; onChange: () => void }) {
  const { data } = useStore();
  const more = useMemo(() => (!goal.late ? null : isDebtGoal(goal) ? extraToMakeIt(view, goal.kind) : goal.short), [goal, view]);
  const share = Math.round(shareOf(goal) * 100);
  return (
    <section className="section">
      <header><h2>{goal.name}</h2><button className="link" aria-label={`Change the goal: ${goal.name}`} onClick={onChange}>Change</button></header>
      <div className="meter goal" role="img" aria-label={`${share}% of the way`}><i style={{ width: `${share}%` }} /></div>
      <p className="between small soft"><span>{progress(goal)}</span><span>{share}%</span></p>
      <GoalState goal={goal} more={more ? (isDebtGoal(goal) ? `${rand(more)} a month more for the debts would make it.` : `${rand(more)} more every payday would make it.`) : undefined} />
      <p className="soft">{nextStep(goal, data, view)}</p>
    </section>
  );
}

const KEY = { overdraft: 'overdraft_by', loan: 'loans_by', car: 'car_by' } as const;

/** The date by which a debt has to be gone. The plan shares the money out so that it fits. */
function DateSheet({ goal, onClose }: { goal: DebtGoal; onClose: () => void }) {
  const { today } = useStore();
  const { busy, save } = useSave(onClose);
  const [by, setBy] = useState(goal.by!);
  const changes: Change[] = [{ do: 'save-household', patch: { [KEY[goal.kind]]: by } }];
  return (
    <Sheet title={goal.name} onClose={onClose}>
      <form onSubmit={submit(() => void save(changes, 'Goal changed. The plan has moved with it.'))}>
        <Field label="Which payday should be the last?" hint="Every payday before it, the app shares the money that is left so that each debt is gone by its own date.">
          <select value={by} onChange={(e) => setBy(e.target.value)}>
            {goalDates(today, by).map((d) => <option key={d} value={d}>{fullDate(d)}</option>)}
          </select>
        </Field>
        {by !== goal.by && <Effect changes={changes} />}
        <div className="actions"><button className="button" disabled={busy || by === goal.by}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Sheet>
  );
}

const dated = (date: string | null) => (date ? `${shortDate(date)} ${parts(date).y}` : 'Not in sight');

/** What more or less money every month would do. Nothing here is saved. */
function WhatIf({ view, goals }: { view: Outlook; goals: Goal[] }) {
  const { data, today } = useStore();
  const [extra, setExtra] = useState(1000);
  const then = useMemo(() => outlook(data, today, extra), [data, today, extra]);
  const after = useMemo(() => new Map(goalsOf(data, then).map((g) => [g.key, g])), [data, then]);
  const free = freeFrom(data, then);
  const words = extra === 0 ? 'Just what the budget says' : `${rand(Math.abs(extra))} ${extra > 0 ? 'more' : 'less'} for the debts every month`;
  return (
    <section className="section">
      <header><h2>What if it is more, or less?</h2></header>
      <p className="soft">Slide to the left to see what overspending does, and to the right for what more saving does. Nothing changes in your budget.</p>
      <label className="field">
        <span>{words}</span>
        <input type="range" min={-3000} max={5000} step={250} value={extra} aria-valuetext={words} onChange={(e) => setExtra(Number(e.target.value))} />
      </label>
      <ul className="rows">
        {goals.filter((g) => isDebtGoal(g) && !g.done && !g.unknown).map((g) => {
          const now = after.get(g.key)!;
          return (
            <li key={g.key} className="row">
              <Icon name={now.late ? 'warn' : 'check'} size={20} className={now.late ? 'warn' : 'good'} />
              <span className="grow name">{g.name}</span>
              <span className="amount">
                <span className={now.late ? 'warn' : undefined}>{dated(now.on)}</span>
                {now.on !== g.on && <span className="sub">instead of {dated(g.on)}</span>}
              </span>
            </li>
          );
        })}
      </ul>
      {free && <p className="soft" style={{ marginTop: 10 }}>After that, {rand(free.amount + extra)} is free every month from {fullDate(free.month)}. <a href="#/invest">See what it can grow to</a>.</p>}
      {!free && view.plan && <p className="soft" style={{ marginTop: 10 }}>Like this the debts are never all gone.</p>}
    </section>
  );
}
