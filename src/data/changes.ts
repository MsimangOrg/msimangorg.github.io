import { nextMonth } from '../lib/dates.ts';
import { earlyPay } from '../lib/month.ts';
import { normalAmount, overrideFor, plannedFor } from '../lib/plan.ts';
import type { Balance, Data, Debt, Group, Household, Investment, InvestmentValue, Line, MonthLine, Rule, Txn } from '../lib/types.ts';

/** An amount for one pay month. Null takes the line back to its normal amount. */
export type MonthAmount = Omit<MonthLine, 'amount'> & { amount: number | null };

/** Everything a person can change. The app shows a change at once and saves it straight after. */
export type Change =
  | { do: 'add-txns'; rows: Txn[] }
  | { do: 'save-txns'; rows: Txn[] }
  | { do: 'remove-txns'; ids: string[] }
  | { do: 'add-balances'; rows: Balance[] }
  | { do: 'save-line'; line: Line }
  | { do: 'set-months'; rows: MonthAmount[] }
  | { do: 'save-debt'; debt: Debt }
  | { do: 'save-investment'; investment: Investment }
  | { do: 'add-values'; rows: InvestmentValue[] }
  | { do: 'add-rules'; rules: Rule[] }
  | { do: 'remove-rule'; id: string }
  | { do: 'save-household'; patch: Partial<Pick<Household, 'name' | 'overdraft_by' | 'loans_by' | 'car_by'>> };

export const placeOf = (m: Pick<MonthLine, 'line_id' | 'month'>): string => `${m.line_id} ${m.month}`;

const swap = <T extends { id: string }>(list: T[], item: T): T[] =>
  list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];

export function applyChange(data: Data, c: Change): Data {
  switch (c.do) {
    case 'add-txns': {
      const added = new Set(c.rows.map((t) => t.id));
      return { ...data, txns: [...data.txns.filter((t) => !added.has(t.id)), ...c.rows] };
    }
    case 'save-txns': {
      const next = new Map(c.rows.map((t) => [t.id, t]));
      return { ...data, txns: data.txns.map((t) => next.get(t.id) ?? t) };
    }
    case 'remove-txns':
      return { ...data, txns: data.txns.filter((t) => !c.ids.includes(t.id)) };
    case 'add-balances':
      return { ...data, balances: [...data.balances, ...c.rows] };
    case 'save-line':
      return { ...data, lines: swap(data.lines, c.line).sort((a, b) => a.sort - b.sort) };
    case 'set-months': {
      const changed = new Set(c.rows.map(placeOf));
      const set = c.rows.filter((m): m is MonthLine => m.amount !== null);
      return { ...data, monthLines: [...data.monthLines.filter((m) => !changed.has(placeOf(m))), ...set] };
    }
    case 'save-debt':
      return { ...data, debts: swap(data.debts, c.debt).sort((a, b) => a.sort - b.sort) };
    case 'save-investment':
      return { ...data, investments: swap(data.investments, c.investment).sort((a, b) => a.sort - b.sort) };
    case 'add-values':
      return { ...data, investmentValues: [...data.investmentValues, ...c.rows] };
    case 'add-rules':
      return { ...data, rules: [...data.rules.filter((r) => !c.rules.some((n) => n.pattern === r.pattern)), ...c.rules] };
    case 'remove-rule':
      return { ...data, rules: data.rules.filter((r) => r.id !== c.id) };
    case 'save-household':
      return { ...data, household: { ...data.household, ...c.patch } };
  }
}

export const newId = (): string => crypto.randomUUID();
/** A moment `after` milliseconds from now, for keeping things saved together in order. */
export const moment = (after = 0): string => new Date(Date.now() + after).toISOString();

/** Where money mostly goes out bit by bit, and not as one bill a month. */
const BIT_BY_BIT = new Set<Group>(['transport', 'daily', 'wants']);
/** A new budget line that nobody has filled in yet, at the end of its part of the budget. */
export const blankLine = (data: Data, id: string, grp: Group, account: string): Line => ({
  id, grp, slot: 'other', name: '', amount: 0, account, track: BIT_BY_BIT.has(grp) ? 'spend' : 'bill', due_day: null, note: '',
  last_actual: null, debt_id: null, investment_id: null, sort: Math.max(0, ...data.lines.filter((l) => l.grp === grp).map((l) => l.sort)) + 1, archived: false,
});

/** What is still owed on a loan, when someone has just read it off the bank's screen. */
export const loanNow = (debt: Debt, owed: number, today: string): Change => ({ do: 'save-debt', debt: { ...debt, balance: Math.abs(owed), balance_on: today } });

/**
 * A new normal amount from one pay month on, or none any more. Months before it keep the amount they had,
 * so looking back still shows the budget as it was. A new line starts in that month.
 */
export function everyMonthFrom(data: Data, line: Line, month: string): Change[] {
  // A salary that came in early for that month is there already: nothing more of it comes. So that month keeps
  // the amount it has for it, like the months before it, and the new one counts from the next salary on.
  const cameIn = !line.archived && earlyPay(data, month).some((p) => p.line.id === line.id);
  const rows = keptBefore(data, line, cameIn ? nextMonth(month) : month);
  // Another month keeps its own amount, unless the whole line goes.
  for (const own of data.monthLines) {
    if (own.line_id === line.id && (line.archived ? own.month >= month : own.month === month && !cameIn)) rows.push({ line_id: line.id, month: own.month, amount: null });
  }
  return [{ do: 'save-line', line }, ...(rows.length ? [{ do: 'set-months' as const, rows }] : [])];
}

/** The pay months before `month` that would follow a new normal amount, each with the amount it had until now. */
function keptBefore(data: Data, line: Line, month: string): MonthAmount[] {
  const known = data.lines.find((l) => l.id === line.id);
  const before = known ? normalAmount(known) : 0;
  const rows: MonthAmount[] = [];
  if (before !== normalAmount(line)) {
    for (let m = data.household.plan_from; m < month; m = nextMonth(m)) {
      if (!overrideFor(line, m, data.monthLines)) rows.push({ line_id: line.id, month: m, amount: before });
    }
  }
  return rows;
}

/**
 * A new normal amount for a line that is not changed from the budget of one month, like the instalment of a loan.
 * The pay months behind `month` keep what they had, and every month with its own amount keeps that one.
 */
export function normalFrom(data: Data, line: Line, month: string): Change[] {
  const rows = keptBefore(data, line, month);
  return [{ do: 'save-line', line }, ...(rows.length ? [{ do: 'set-months' as const, rows }] : [])];
}

/** Whether a change to the budget is for one pay month only, or from that month on. */
export type Span = 'month' | 'every';

/** Saves a budget line, a new one too, with what it costs in one pay month only or from that month on. */
export function saveLine(data: Data, line: Line, amount: number, month: string, span: Span): Change[] {
  if (span === 'every') return everyMonthFrom(data, { ...line, amount, archived: false }, month);
  const known = data.lines.some((l) => l.id === line.id);
  // A new line for one month has no normal amount, so it is in no other month.
  const saved: Line = known ? line : { ...line, amount, archived: true };
  // The amount that the month has already: nothing to write for the month, and nothing of it is lost.
  if (known && amount === plannedFor(data.lines.find((l) => l.id === line.id)!, month, data.monthLines)) return [{ do: 'save-line', line: saved }];
  return [{ do: 'save-line', line: saved }, { do: 'set-months', rows: [{ line_id: line.id, month, amount: amount === normalAmount(saved) ? null : amount }] }];
}

/** Takes a budget line out of one pay month only, or out of the budget from that month on. */
export const dropLine = (data: Data, line: Line, month: string, span: Span): Change[] =>
  span === 'every'
    ? everyMonthFrom(data, { ...line, archived: true }, month)
    : [{ do: 'set-months', rows: [{ line_id: line.id, month, amount: normalAmount(line) === 0 ? null : 0 }] }];
