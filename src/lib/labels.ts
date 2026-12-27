import { PAYDAY, daysBetween, fullDate, isRealDate, iso, longDate, nextMonth, parts, shortDate, timeOf } from './dates.ts';
import type { Step } from './invest.ts';
import { rand } from './money.ts';
import type { OldBalance, Updated } from './month.ts';
import type { Share } from './plan.ts';
import type { Data, Group, Line } from './types.ts';

export const GROUPS: { id: Group; name: string }[] = [
  { id: 'income', name: 'Money in' },
  { id: 'once', name: 'Once-off costs' },
  { id: 'home', name: 'Home' },
  { id: 'transport', name: 'Transport' },
  { id: 'daily', name: 'Food and daily costs' },
  { id: 'giving', name: 'Giving' },
  { id: 'saving', name: 'Saving and investing' },
  { id: 'wants', name: 'Miscellaneous' },
  { id: 'loans', name: 'Loans' },
  { id: 'passthrough', name: 'Outside the budget' },
];

/** What the budget calls an account. The names people sign in with stay at the sign-in screen, so nothing here says whose account it is. */
export const accountName = (account: string): string => `${account} account`;

/** Two lines can share a name, one for each account. Those get the account behind them. */
export function lineName(line: Line, data: Pick<Data, 'lines'>): string {
  const twin = data.lines.some((l) => l.id !== line.id && !l.archived && l.name === line.name);
  return twin ? `${line.name} (${line.account})` : line.name;
}

/** "23% of the money in", or "29% of everything planned" in a month in which more goes out than comes in. */
export const shareWords = ({ part, of }: Share): string =>
  `${part > 0 && part < 0.005 ? 'less than 1' : Math.round(part * 100)}% of ${of === 'income' ? 'the money in' : 'everything planned'}`;

/** "a", "a and b", "a, b and c". */
export const listOf = (parts: string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

/** "R2,000 goes in every payday, starting on 25 January 2027." The first step is this month's. */
export function inWords(steps: Step[], nextPayday: string): string {
  const next = steps.filter((s) => s.from <= nextPayday).pop();
  if (next?.amount) return `${rand(next.amount)} goes in every payday${steps[0].amount ? '' : `, starting on ${fullDate(next.from)}`}.`;
  const first = steps.find((s) => s.from > nextPayday && s.amount);
  return first ? `${rand(first.amount)} goes in every payday, starting on ${fullDate(first.from)}.` : 'Nothing goes in yet.';
}

/** The day in a pay month on which a line is normally paid. */
export function dueDate(line: Line, month: string): string | null {
  if (!line.due_day) return null;
  const { y, m } = parts(line.due_day >= PAYDAY ? month : nextMonth(month));
  let d = line.due_day;
  while (!isRealDate(y, m, d)) d--;
  return iso(y, m, d);
}

export function daysAgo(date: string, today: string): string {
  const days = daysBetween(date, today);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : shortDate(date);
}

/** "updated today at 14:05", "updated 24 Dec" */
export function updatedWords(last: Updated | null, today: string): string {
  if (!last) return 'not updated yet';
  const time = last.at && daysBetween(last.on, today) <= 1 ? ` at ${timeOf(last.at)}` : '';
  return `updated ${daysAgo(last.on, today)}${time}${last.checked ? `, balance from ${daysAgo(last.checked, today)}` : ''}`;
}

/** "the FNB balance of 27 December", "balances of 27 December and 3 January" */
export function oldWords(old: OldBalance[]): string {
  const days = [...new Set(old.flatMap((o) => (o.on ? [longDate(o.on)] : [])))];
  return old.length === 1 ? `the ${old[0].account} balance of ${days[0]}` : `balances of ${listOf(days)}`;
}

/** "one month before", "3 months after", "on time" */
export function compareMonths(date: string, goal: string): string {
  const [a, b] = [parts(date), parts(goal)];
  const months = (a.y - b.y) * 12 + (a.m - b.m);
  if (months === 0) return 'right on your goal';
  const count = Math.abs(months) === 1 ? 'one month' : `${Math.abs(months)} months`;
  return `${count} ${months < 0 ? 'before' : 'after'} your goal`;
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
