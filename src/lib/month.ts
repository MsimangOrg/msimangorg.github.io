import { PAYDAY, addDays, dayOf, daysBetween, iso, nextMonth, parts, payMonthOf } from './dates.ts';
import { r2 } from './money.ts';
import { OVERDRAFT_INTEREST, makePlan, monthTotals, plannedFor, rollForward, type Plan, type PlanInput, type PlanMonth } from './plan.ts';
import type { Balance, Data, Debt, Line, Txn } from './types.ts';

/* ---------- when a pay month really starts ---------- */

/** account -> pay month -> the date the salary actually landed, when it was early. */
export type Starts = Record<string, Record<string, string>>;

/**
 * Salaries sometimes land before the 25th: on the 24th, on the Friday before a weekend, or
 * in mid December. From that day on, money in that account belongs to the new pay month.
 */
export function earlyStarts(data: Pick<Data, 'lines' | 'txns' | 'household'>): Starts {
  const salary = salaryLines(data);
  const starts: Starts = {};
  for (const t of data.txns) {
    if (!t.line_id || !salary.has(t.line_id) || t.amount <= 0) continue;
    const { y, m, d } = parts(t.on_date);
    if (d < 13 || d >= PAYDAY) continue;
    const month = iso(y, m, PAYDAY);
    if (month <= data.household.plan_from) continue;
    const forAccount = (starts[t.account] ??= {});
    if (!forAccount[month] || t.on_date < forAccount[month]) forAccount[month] = t.on_date;
  }
  return starts;
}

export function monthFor(date: string, account: string, starts: Starts): string {
  const month = payMonthOf(date);
  const next = nextMonth(month);
  const early = starts[account]?.[next];
  return early && date >= early ? next : month;
}

export const startOf = (month: string, account: string, starts: Starts): string => starts[account]?.[month] ?? month;

export function currentMonth(today: string, accounts: string[], starts: Starts): string {
  return accounts.reduce((latest, a) => {
    const m = monthFor(today, a, starts);
    return m > latest ? m : latest;
  }, payMonthOf(today));
}

/* ---------- balances ---------- */

const newer = (a: Balance, b: Balance) =>
  a.on_date === b.on_date ? a.created_at > b.created_at : a.on_date > b.on_date;

export function latestBalance(balances: Balance[], account: string, before?: string): Balance | null {
  let best: Balance | null = null;
  for (const b of balances) {
    if (b.account !== account || (before && b.on_date >= before)) continue;
    if (!best || newer(b, best)) best = b;
  }
  return best;
}

const recordedAfter = (t: Txn, b: Balance) => t.on_date > b.on_date || (t.on_date === b.on_date && t.created_at > b.created_at);

/** The last balance someone gave the app, plus everything recorded since. */
export function balanceNow(data: Pick<Data, 'balances' | 'txns'>, account: string, before?: string): { amount: number; from: Balance } | null {
  const from = latestBalance(data.balances, account, before);
  if (!from) return null;
  let amount = from.amount;
  for (const t of data.txns) {
    if (t.account !== account || (before && t.on_date >= before)) continue;
    if (recordedAfter(t, from)) amount += t.amount;
  }
  return { amount: r2(amount), from };
}

const salaryLines = (data: Pick<Data, 'lines'>) => new Set(data.lines.filter((l) => l.slot === 'salary').map((l) => l.id));

/** For so many days a balance is good enough to plan with. */
const GOOD_FOR = 4;

/**
 * What an account held when a pay month started. The last balance before it tells. When that one is
 * old, money may be gone that belongs to the month before, so the first balance after it tells more.
 */
function balanceAtStart(data: Pick<Data, 'balances' | 'txns' | 'lines'>, account: string, start: string): number | null {
  const before = balanceNow(data, account, start);
  if (!before) return null;
  const age = daysBetween(before.from.on_date, start);
  const first = data.balances.filter((b) => b.account === account && b.on_date >= start).reduce<Balance | null>((a, b) => (a && newer(b, a) ? a : b), null);
  if (age <= GOOD_FOR || !first || daysBetween(start, first.on_date) >= age) return before.amount;
  const recorded = data.txns.filter((t) => t.account === account && t.on_date >= start && !recordedAfter(t, first));
  // Until someone has typed in the salary, nobody can tell whether it is in that balance.
  const salary = salaryLines(data);
  if (!recorded.some((t) => t.line_id && salary.has(t.line_id))) return before.amount;
  return r2(first.amount - recorded.reduce((sum, t) => sum + t.amount, 0));
}

export interface OldBalance {
  account: string;
  /** The day it is from. Null when there is none at all. */
  on: string | null;
  /** It is only a few days old, but the salary came in after it. */
  salary: boolean;
}

/** Accounts whose last balance is too old to say what to do with the money. */
export function oldBalances(data: Data, today: string): OldBalance[] {
  const starts = earlyStarts(data);
  const month = currentMonth(today, accountsOf(data), starts);
  const salary = salaryLines(data);
  return accountsOf(data).flatMap((account): OldBalance[] => {
    const on = latestBalance(data.balances, account)?.on_date ?? null;
    if (on === null || daysBetween(on, today) > GOOD_FOR) return [{ account, on, salary: false }];
    const paid = data.txns.some((t) => t.account === account && t.line_id && salary.has(t.line_id) && t.amount > 0 && monthFor(t.on_date, account, starts) === month);
    return paid && on < startOf(month, account, starts) ? [{ account, on, salary: true }] : [];
  });
}

/** Accounts without a bank statement up to the last payday. The bank has it ready from the day after. */
export function statementsDue(data: Pick<Data, 'balances' | 'lines'>, today: string): { accounts: string[]; upto: string } | null {
  const payday = payMonthOf(today);
  if (today === payday) return null;
  // Around a weekend it can end a few days early.
  const has = (account: string) => data.balances.some((b) => b.account === account && b.source === 'statement' && b.on_date >= addDays(payday, -GOOD_FOR));
  const accounts = accountsOf(data).filter((a) => !has(a));
  return accounts.length ? { accounts, upto: addDays(payday, -1) } : null;
}

export interface Updated {
  /** The day the figures are good for. */
  on: string;
  /** When someone typed them in. Null for a statement, which says nothing about the time of day. */
  at: string | null;
  /** The day of the newest balance, when only payments came after it. */
  checked: string | null;
}

/** When someone last told the app something about an account. */
export function lastUpdate(data: Pick<Data, 'balances' | 'txns'>, account: string): Updated | null {
  const balance = latestBalance(data.balances, account);
  const from: Updated | null = balance && { on: balance.on_date, at: dayOf(balance.created_at) === balance.on_date ? balance.created_at : null, checked: null };
  const typed = data.txns.filter((t) => t.account === account && t.source !== 'statement').map((t) => t.created_at).sort().pop();
  if (!typed) return from;
  const on = dayOf(typed);
  if (from && (on < from.on || (on === from.on && from.at !== null && typed <= from.at))) return from;
  return { on, at: typed, checked: from && from.on < on ? from.on : null };
}

/* ---------- one pay month ---------- */

export interface LineStatus {
  line: Line;
  planned: number;
  /** Spent so far, or received so far for income. */
  used: number;
  /** Still expected to go out, or to come in for income. */
  left: number;
  done: boolean;
}

export interface MonthStatus {
  month: string;
  /** Last day of the pay month. */
  end: string;
  daysLeft: number;
  lines: LineStatus[];
  /** Both accounts added together, now. Null until the app knows both balances. */
  position: number | null;
  /** Overdrawn amount expected on the last day. Positive means overdrawn. */
  landing: number | null;
  /** The same, if everything goes to plan. */
  target: number | null;
  /** How much worse than plan. Negative means better. */
  behind: number;
  /** Interest still to be charged this month, an estimate. */
  interestToCome: number;
  daily: { planned: number; used: number; left: number; safe: number; perDay: number };
  /** Laid out for others and not paid back yet. */
  owedBack: number;
  /** Money that left the accounts and that no recorded transaction explains, all together and for each account. */
  unexplained: number;
  gaps: Record<string, number>;
  /** This month's payments that nobody has given a place yet. */
  unsorted: Txn[];
  /** What the payoff plan does this month. Null until the balances are known. */
  step: PlanMonth | null;
  /** What each account would hold on the last day if everything is paid from its own account. */
  ends: { account: string; amount: number }[];
}

export const isDaily = (line: Line) => line.track === 'spend' && (line.grp === 'daily' || line.grp === 'transport');

const overdraftOf = (debts: Debt[]) => debts.find((d) => d.kind === 'overdraft');
const interestFor = (data: Data, overdrawn: number) => (overdrawn > 0 ? r2((overdrawn * (overdraftOf(data.debts)?.rate ?? 0)) / 12) : 0);

export const accountsOf = (data: Pick<Data, 'lines'>): string[] => {
  const seen: string[] = [];
  for (const l of data.lines) if (l.slot === 'salary' && !l.archived && !seen.includes(l.account)) seen.push(l.account);
  return seen;
};

/** The accounts whose owner still has to join. */
export const notJoined = (data: Pick<Data, 'lines' | 'members'>): string[] => accountsOf(data).filter((a) => !data.members.some((m) => m.account === a));

export function txnsIn(data: Data, month: string, starts: Starts): Txn[] {
  return data.txns.filter((t) => monthFor(t.on_date, t.account, starts) === month);
}

/** Where most of an account's payments went in the last two months. The bank takes its fees by itself, so nobody looks for those. */
export function usedMost(data: Pick<Data, 'lines' | 'txns'>, account: string, moneyIn: boolean, today: string): Line[] {
  const since = addDays(today, -60);
  const times = new Map<string, number>();
  for (const t of data.txns) {
    if (t.line_id && t.account === account && t.amount > 0 === moneyIn && t.on_date >= since) times.set(t.line_id, (times.get(t.line_id) ?? 0) + 1);
  }
  return data.lines
    .filter((l) => !l.archived && l.grp !== 'once' && l.slot !== 'fees' && (times.get(l.id) ?? 0) > 2)
    .sort((a, b) => times.get(b.id)! - times.get(a.id)!)
    .slice(0, 6);
}

export function monthStatus(data: Data, month: string, today: string): MonthStatus {
  const starts = earlyStarts(data);
  const accounts = accountsOf(data);
  const txns = txnsIn(data, month, starts);
  const used = new Map<string, number>();
  for (const t of txns) if (t.line_id) used.set(t.line_id, (used.get(t.line_id) ?? 0) + t.amount);

  // The plan as it stood on payday sets this month's target.
  const startBalances = accounts.map((a) => balanceAtStart(data, a, startOf(month, a, starts)));
  const startPosition = startBalances.every((b) => b !== null) ? r2(startBalances.reduce<number>((sum, b) => sum + b!, 0)) : null;
  const opening = startPosition === null ? null : planFrom(data, month, -startPosition);
  const first = opening?.months[0];

  const lines: LineStatus[] = data.lines
    .filter((l) => !l.archived)
    .map((line) => {
      const sign = line.grp === 'income' ? 1 : -1;
      const spent = r2(sign * (used.get(line.id) ?? 0));
      let planned = plannedFor(line, month, data.monthLines);
      // Extra money the plan sends to a loan this month belongs on that loan's line.
      if (line.debt_id && first?.debts[line.debt_id]) planned = Math.max(planned > 0 ? first.debts[line.debt_id].paid : 0, 0);
      if (line.slot === OVERDRAFT_INTEREST) planned = 0;
      const done = line.track === 'bill' && planned > 0 && spent >= planned * 0.97;
      return { line, planned, used: spent, left: done ? 0 : r2(Math.max(0, planned - spent)), done };
    });

  const nowBalances = accounts.map((a) => balanceNow(data, a));
  const isNow = month === currentMonth(today, accounts, starts);
  const position = isNow && nowBalances.every((b) => b !== null) ? r2(nowBalances.reduce((sum, b) => sum + b!.amount, 0)) : null;

  const toCome = lines.filter((s) => s.line.grp === 'income').reduce((sum, s) => sum + s.left, 0);
  const toGo = lines.filter((s) => s.line.grp !== 'income').reduce((sum, s) => sum + s.left, 0);
  const interestLine = lines.find((s) => s.line.slot === OVERDRAFT_INTEREST);
  const interestCharged = (interestLine?.used ?? 0) > 0;

  let landing: number | null = null;
  let interestToCome = 0;
  if (position !== null) {
    const beforeInterest = r2(-(position + toCome - toGo));
    interestToCome = interestCharged ? 0 : interestFor(data, beforeInterest);
    landing = r2(beforeInterest + interestToCome);
  }
  const target = first ? first.overdraft.after - (first.overdraft.after <= 0 ? first.spare : 0) : null;
  const behind = landing !== null && target !== null ? r2(landing - target) : 0;

  const overdraftAccount = overdraftOf(data.debts)?.account;
  const ends = position === null ? [] : accounts.map((account, i) => {
    const change = lines
      .filter((s) => s.line.account === account)
      .reduce((sum, s) => sum + (s.line.grp === 'income' ? s.left : -s.left), 0);
    return { account, amount: r2(nowBalances[i]!.amount + change - (account === overdraftAccount ? interestToCome : 0)) };
  });

  const dailyLines = lines.filter((s) => isDaily(s.line));
  const dailyLeft = r2(dailyLines.reduce((sum, s) => sum + s.left, 0));
  const end = addDays(nextMonth(month), -1);
  const daysLeft = Math.max(0, daysBetween(today, end) + 1);
  // Money already overspent, or gone without a record, has to come out of what is left.
  const safe = r2(Math.max(0, dailyLeft - Math.max(0, behind)));

  const passthrough = new Set(data.lines.filter((l) => l.slot === 'passthrough').map((l) => l.id));
  const gaps = Object.fromEntries(accounts.map((a, i) => {
    const [start, now] = [startBalances[i], isNow ? nowBalances[i] : null];
    const recorded = txns.filter((t) => t.account === a).reduce((sum, t) => sum + t.amount, 0);
    return [a, start !== null && now ? r2(start + recorded - now.amount) : 0];
  }));
  return {
    month,
    end,
    daysLeft,
    lines,
    position,
    landing,
    target,
    behind,
    interestToCome,
    daily: {
      planned: r2(dailyLines.reduce((sum, s) => sum + s.planned, 0)),
      used: r2(dailyLines.reduce((sum, s) => sum + s.used, 0)),
      left: dailyLeft,
      safe,
      perDay: daysLeft > 0 ? Math.floor(safe / daysLeft) : 0,
    },
    owedBack: r2(-txns.filter((t) => t.line_id && passthrough.has(t.line_id)).reduce((sum, t) => sum + t.amount, 0)),
    unexplained: position !== null && startPosition !== null ? r2(Object.values(gaps).reduce((sum, g) => sum + g, 0)) : 0,
    gaps,
    unsorted: txns.filter((t) => !t.line_id),
    step: first ?? null,
    ends,
  };
}

/* ---------- the payoff plan from the household's data ---------- */

/**
 * A loan nobody has filled in yet stays out of the plan. Its instalment still counts as spent,
 * so the plan never pretends that money is free. `everyLoan` puts it in, with nothing owed.
 */
export function planInput(data: Data, from: string, overdraft: number, extra = 0, everyLoan = false): PlanInput {
  const od = overdraftOf(data.debts);
  const instalmentFor = (debtId: string, month: string) =>
    data.lines
      .filter((l) => l.debt_id === debtId && !l.archived)
      .reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
  return {
    from,
    overdraft,
    overdraftRate: od?.rate ?? 0,
    debts: data.debts
      .filter((d) => d.kind !== 'overdraft' && (everyLoan || d.balance !== null))
      .sort((a, b) => a.sort - b.sort)
      .map((d) => {
        const lineIds = new Set(data.lines.filter((l) => l.debt_id === d.id).map((l) => l.id));
        const payments = data.txns
          .filter((t) => t.line_id && lineIds.has(t.line_id) && t.amount < 0)
          .map((t) => ({ on_date: t.on_date, amount: -t.amount }));
        return {
          id: d.id,
          kind: d.kind as 'loan' | 'car',
          balance: rollForward(d, from, (m) => instalmentFor(d.id, m), payments),
          rate: d.rate,
          fee: d.fee,
        };
      }),
    leftFor: (month) => monthTotals(data.lines, month, data.monthLines).left + (month >= from ? extra : 0),
    instalmentFor,
    loansBy: data.household.loans_by,
  };
}

function planFrom(data: Data, from: string, overdraft: number): Plan {
  return makePlan(planInput(data, from, overdraft));
}

/** Loans whose balance nobody has filled in yet. */
export const unknownLoans = (data: Data): Debt[] => data.debts.filter((d) => d.kind === 'loan' && d.balance === null);

/** The loan a bank's home screen shows next to the account. With more than one, nobody can tell which. */
export function loanAt(account: string, data: Pick<Data, 'debts'>): Debt | null {
  const loans = data.debts.filter((d) => d.kind === 'loan' && d.account === account);
  return loans.length === 1 ? loans[0] : null;
}
