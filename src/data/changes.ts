import { nextMonth } from '../lib/dates.ts';
import { overrideFor } from '../lib/plan.ts';
import type { Balance, Data, Debt, Household, Investment, InvestmentValue, Line, MonthLine, Rule, Txn } from '../lib/types.ts';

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

/** What is still owed on a loan, when someone has just read it off the bank's screen. */
export const loanNow = (debt: Debt, owed: number, today: string): Change => ({ do: 'save-debt', debt: { ...debt, balance: Math.abs(owed), balance_on: today } });

/**
 * A new normal amount from one pay month on. Months before it keep the amount they had,
 * so looking back still shows the budget as it was. A new line starts in that month.
 */
export function everyMonthFrom(data: Data, line: Line, month: string): Change[] {
  const before = data.lines.find((l) => l.id === line.id)?.amount ?? 0;
  const rows: MonthAmount[] = [];
  if (before !== line.amount) {
    for (let m = data.household.plan_from; m < month; m = nextMonth(m)) {
      if (!overrideFor(line, m, data.monthLines)) rows.push({ line_id: line.id, month: m, amount: before });
    }
  }
  if (overrideFor(line, month, data.monthLines)) rows.push({ line_id: line.id, month, amount: null });
  return [{ do: 'save-line', line }, ...(rows.length ? [{ do: 'set-months' as const, rows }] : [])];
}
