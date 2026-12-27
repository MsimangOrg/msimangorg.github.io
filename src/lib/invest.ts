import { addMonths, nextMonth } from './dates.ts';
import { r2 } from './money.ts';
import { freeFrom, type Outlook } from './outlook.ts';
import { plannedFor } from './plan.ts';
import type { Data, Investment, InvestmentValue, Line, Txn } from './types.ts';

/* Savings and investments: what is in them, and what they come to. Only arithmetic, never advice. */

/** The budget lines that put money in it, also the ones that did so before they were taken out of the budget. */
export const linesInto = (data: Pick<Data, 'lines'>, id: string): Line[] => data.lines.filter((l) => l.investment_id === id);

const newer = (a: InvestmentValue, b: InvestmentValue) => (a.on_date === b.on_date ? a.created_at > b.created_at : a.on_date > b.on_date);
const after = (t: Txn, v: InvestmentValue) => t.on_date > v.on_date || (t.on_date === v.on_date && t.created_at > v.created_at);

export interface Worth {
  amount: number;
  /** The last value someone typed in. */
  from: InvestmentValue | null;
  /** What went in after that, without what came out. */
  since: number;
}

/** What it is worth now: the last value someone read off its app, and the payments into it since. */
export function worthOf(data: Pick<Data, 'lines' | 'txns' | 'investmentValues'>, id: string): Worth {
  const from = data.investmentValues.filter((v) => v.investment_id === id).reduce<InvestmentValue | null>((best, v) => (best && newer(best, v) ? best : v), null);
  const lines = new Set(linesInto(data, id).map((l) => l.id));
  const since = r2(-data.txns.filter((t) => t.line_id && lines.has(t.line_id) && (!from || after(t, from))).reduce((sum, t) => sum + t.amount, 0));
  return { amount: r2(Math.max(0, (from?.amount ?? 0) + since)), from, since };
}

/** What goes in on a payday. The amount for later starts once nothing is owed any more. */
export function goesIn(data: Data, view: Outlook, investment: Investment, month: string): number {
  const end = view.unknown.length ? null : view.plan?.allClosed;
  const now = linesInto(data, investment.id).reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
  return r2(now + (end && month > end ? investment.later : 0));
}

export interface Step {
  /** The payday from which on it is this amount. */
  from: string;
  amount: number;
}

/** What goes into all of them from this pay month on, and when that changes, up to the payday on which nothing is owed any more. */
export function stepsIn(data: Data, view: Outlook, list: Investment[]): Step[] {
  const last = freeFrom(data, view)?.month ?? addMonths(view.month, 12);
  const steps: Step[] = [];
  for (let from = view.month; from <= last; from = nextMonth(from)) {
    const amount = r2(list.reduce((sum, i) => sum + goesIn(data, view, i, from), 0));
    if (steps[steps.length - 1]?.amount !== amount) steps.push({ from, amount });
  }
  return steps;
}

export interface Value {
  month: string;
  amount: number;
  /** The part of it that is not growth. */
  own: number;
}

/** What it comes to after each of the next paydays, if everything goes in as planned. */
export function valuesOf(data: Data, view: Outlook, investment: Investment, paydays: number): Value[] {
  const lines = new Set(linesInto(data, investment.id).map((l) => l.id));
  const stillThisMonth = view.status.lines.filter((s) => lines.has(s.line.id)).reduce((sum, s) => sum + s.left, 0);
  let amount = worthOf(data, investment.id).amount + stillThisMonth;
  let own = amount;
  let month = view.from;
  return Array.from({ length: paydays }, () => {
    const more = goesIn(data, view, investment, month);
    amount = amount * (1 + investment.growth / 12) + more;
    own += more;
    const value = { month, amount: r2(amount), own: r2(own) };
    month = nextMonth(month);
    return value;
  });
}

/** Further than this nobody can say anything sensible. */
const LOOK_AHEAD = 480;

export interface GoalCheck {
  /** What it comes to on the date of the goal. Null without a date. */
  expected: number | null;
  /** The payday on which it gets there. Null when it does not within forty years. */
  reached: string | null;
  done: boolean;
  late: boolean;
  /** How much more every payday would make the date. Null when it is on time, or too late for that. */
  short: number | null;
}

/** How a savings goal is going. Null without one. */
export function checkGoal(data: Data, view: Outlook, investment: Investment): GoalCheck | null {
  const { goal, goal_by: by } = investment;
  if (goal === null) return null;
  const now = worthOf(data, investment.id).amount;
  const done = now >= goal;
  const values = valuesOf(data, view, investment, LOOK_AHEAD);
  const enough = (amount: number) => amount > goal - 0.5;
  const reached = done ? view.month : (values.find((v) => enough(v.amount))?.month ?? null);
  if (by === null) return { expected: null, reached, done, late: false, short: null };
  const inTime = values.filter((v) => v.month <= by);
  const expected = inTime[inTime.length - 1]?.amount ?? now;
  const late = !done && !enough(expected);
  // One rand more on each of those paydays comes to this much.
  const worth = inTime.reduce((sum) => sum * (1 + investment.growth / 12) + 1, 0);
  return { expected, reached, done, late, short: late && worth > 0 ? Math.ceil((goal - expected) / worth) : null };
}
