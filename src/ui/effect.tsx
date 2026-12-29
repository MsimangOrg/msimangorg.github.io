import { useMemo } from 'react';
import { applyChange, type Change } from '../data/changes.ts';
import { useStore } from '../data/store.tsx';
import { fullDate, longDate, monthName, parts, shortDate } from '../lib/dates.ts';
import { goalsOf, isDebtGoal, newlyLate, type Goal } from '../lib/goals.ts';
import { listOf } from '../lib/labels.ts';
import { mask, rand, unhidden } from '../lib/money.ts';
import { isDaily, leftIn, withEarlySalaries } from '../lib/month.ts';
import { firstExtra, freeFrom, outlook, roomFor, type Outlook } from '../lib/outlook.ts';
import { limitSteps, plannedFor } from '../lib/plan.ts';
import type { Data, Line } from '../lib/types.ts';
import { Icon } from './kit.tsx';

/* What a change does to everything else, shown before it is saved. */

export interface State {
  data: Data;
  view: Outlook;
}
export function stateAfter(data: Data, changes: Change[], today: string): State {
  // Read like everything that is saved, so that this is what the screens show afterwards.
  const next = withEarlySalaries(changes.reduce(applyChange, data));
  return { data: next, view: outlook(next, today) };
}

/** Rounded down, because it is an estimate and must never promise too much. */
export const aboutRoom = (room: number): string => `about ${rand(Math.floor(room / 50) * 50)}`;

const dated = (date: string | null) => (date ? `${shortDate(date)} ${parts(date).y}` : 'Not in sight');

interface Row {
  label: string;
  from: string;
  to: string;
  bad: boolean;
}

/** `once` is for a cost that comes once. Then the main figures are there too when they stay the same. */
function rowsFor(before: State, after: State, month: string | null, once: boolean): Row[] {
  const rows: Row[] = [];
  const add = (label: string, read: (s: State) => string | null, { always = false, bad = false } = {}) => {
    const [from, to] = [read(before), read(after)];
    if ((from === null && to === null) || (from === to && !always)) return;
    rows.push({ label, from: from ?? '\u2013', to: to ?? '\u2013', bad });
  };
  const inMonth = month && `in ${monthName(month, month)}`;
  const planned = (test: (l: Line) => boolean) => ({ data }: State) =>
    rand(data.lines.filter(test).reduce((sum, l) => sum + plannedFor(l, month!, data.monthLines), 0));

  if (month === before.view.month) {
    add('Left for food, transport and daily costs', ({ view }) => rand(view.status.daily.safe));
    add(`Left to use on ${longDate(before.view.status.end)}`, ({ view }) => (view.status.sum ? rand(view.status.sum.end) : null), { always: once });
  } else if (month) {
    add(`Left for the debts ${inMonth}`, ({ data }) => rand(leftIn(data, month)), { always: once });
    if (once) add('Food, transport and daily costs', planned(isDaily));
  }
  if (once) {
    add(`Miscellaneous ${inMonth}`, planned((l) => l.grp === 'wants'));
    add(`Saved ${inMonth}`, planned((l) => l.grp === 'saving'), { always: true });
  }

  const limits = ({ data, view }: State) => limitSteps(view.plan ?? { months: [] }, data.debts.find((d) => d.kind === 'overdraft')?.credit_limit ?? null);
  // The next limit to ask for, or the one of the month that the cost falls in.
  const next = limits(before).find((s) => (once && month ? s.month >= month : s.less !== 0));
  if (next) {
    add(`Overdraft limit from ${longDate(next.on)}`, (s) => {
      const limit = limits(s).find((l) => l.month === next.month)?.limit ?? 0;
      return limit > 0 ? rand(limit) : 'Closed';
    }, { always: once });
  }
  for (const loan of after.data.debts.filter((d) => d.kind === 'loan')) {
    add(`Extra on the ${loan.name}`, ({ view }) => (view.plan ? `${rand(firstExtra(view.plan, loan.id)?.amount ?? 0)} a month` : null));
  }

  const was = new Map(goalsOf(before.data, before.view).map((g) => [g.key, g]));
  for (const goal of goalsOf(after.data, after.view)) {
    const old = was.get(goal.key);
    // The same date can be late now, when it is the goal that moved.
    const row = { label: goal.name, from: old ? dated(old.on) : 'New', to: dated(goal.on), bad: goal.late };
    if (row.from !== row.to || (once && isDebtGoal(goal)) || (old && old.late !== goal.late)) rows.push(row);
  }
  add('Free every month after the debts', ({ data, view }) => {
    const free = freeFrom(data, view);
    return free && rand(free.amount);
  });
  if (once) {
    add('Room for other surprises', ({ view }) => {
      const room = roomFor(view, month!);
      return room === null ? null : room >= 50 ? aboutRoom(room) : 'None';
    }, { always: true });
  }
  return rows;
}

/** The same figures without and with the change, side by side. */
export function Changes({ before, after, month, once = false }: { before: State; after: State; month: string | null; once?: boolean }) {
  // Hidden amounts all look the same, so the real ones are compared.
  const rows = unhidden(() => rowsFor(before, after, month, once));
  if (!rows.length) return <p className="state soft" style={{ marginTop: 16 }} role="status"><Icon name="check" size={20} />Your goals and dates stay the same.</p>;
  return (
    <table className="effect">
      <thead><tr><th scope="col">What it changes</th><th scope="col">Now</th><th scope="col">With this</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <th scope="row">{r.label}</th>
            <td>{mask(r.from)}</td>
            <td>{r.from === r.to && !r.bad ? <span className="soft">same</span> : <strong className={r.bad ? 'bad' : undefined}>{mask(r.to)}</strong>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** "Car paid off by 25 August 2027" */
const goalWords = (goals: Goal[]) => listOf(goals.map((g) => `${g.name}${g.by ? ` by ${fullDate(g.by)}` : ''}`));
export const missedWords = (goals: Goal[]): string => `Then you miss ${goals.length === 1 ? 'a goal' : `${goals.length} goals`}: ${goalWords(goals)}.`;

/** Shows, before anything is saved, what a change does to the limits, the loans and every goal. */
export function Effect({ changes, month = null }: { changes: Change[]; month?: string | null }) {
  const { data, today } = useStore();
  const before = useMemo(() => ({ data, view: outlook(data, today) }), [data, today]);
  const after = stateAfter(data, changes, today);
  if (!before.view.plan || !after.view.plan) return null;
  const missed = newlyLate(goalsOf(before.data, before.view), goalsOf(after.data, after.view));
  return (
    <>
      {missed.length > 0 && (
        <div className="notice warn-box" role="status">
          <Icon name="warn" />
          <p className="grow"><b>{missedWords(missed)}</b></p>
        </div>
      )}
      <Changes before={before} after={after} month={month} />
    </>
  );
}
