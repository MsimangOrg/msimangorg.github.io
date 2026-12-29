import { PAYDAY, addDays, dayOf, daysBetween, iso, nextMonth, parts, payMonthOf } from './dates.ts';
import { r2 } from './money.ts';
import { OVERDRAFT_INTEREST, inBudget, makePlan, monthTotals, plannedFor, rollForward, type Plan, type PlanInput, type PlanMonth } from './plan.ts';
import type { Balance, Data, Debt, Line, Txn } from './types.ts';

/* ---------- when a pay month really starts ---------- */

/** So many days before payday a salary can come in early. */
const EARLIEST = PAYDAY - 13;
/** Payments from this day on tell everything about a pay month. */
export const neededFor = (month: string): string => addDays(month, -EARLIEST);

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
    if (d < PAYDAY - EARLIEST || d >= PAYDAY) continue;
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

/* ---------- salaries that came in before the plan began ---------- */

/** A salary that pays for the first pay month of the plan, and came in before that month began. */
export interface EarlyPay {
  line: Line;
  account: string;
  /** The first day it came in. */
  on: string;
  amount: number;
  /** The part of it that the month's budget counts on. The rest is not in its budget. */
  counted: number;
}

/** The salary payments that came in early for the first pay month of the plan, added up for each budget line. */
function paidEarly(data: Pick<Data, 'lines' | 'txns' | 'household'>): Map<string, { account: string; on: string; amount: number }> {
  const first = data.household.plan_from;
  const lines = salaryLines(data);
  const found = new Map<string, { account: string; on: string; amount: number }>();
  for (const t of data.txns) {
    if (!t.line_id || !lines.has(t.line_id) || t.amount <= 0) continue;
    const { y, m, d } = parts(t.on_date);
    if (d < PAYDAY - EARLIEST || d >= PAYDAY || iso(y, m, PAYDAY) !== first) continue;
    const pay = found.get(t.line_id);
    found.set(t.line_id, pay ? { ...pay, on: t.on_date < pay.on ? t.on_date : pay.on, amount: r2(pay.amount + t.amount) } : { account: t.account, on: t.on_date, amount: t.amount });
  }
  return found;
}

/**
 * The plan starts on a payday, with what the accounts held on that day. A salary that came in early for that
 * first month is in those balances already: it is that month's income, and it comes in no second time.
 * Later months need none of this, because they start on the day their salary lands. A salary that the
 * month's budget leaves out, with nothing planned for it, is not this month's.
 */
export function earlyPay(data: Pick<Data, 'lines' | 'txns' | 'household' | 'monthLines'>, month: string): EarlyPay[] {
  const first = data.household.plan_from;
  if (month !== first) return [];
  const found = paidEarly(data);
  // In the order of the budget.
  return data.lines.flatMap((line): EarlyPay[] => {
    const pay = found.get(line.id);
    const counted = pay ? r2(Math.min(pay.amount, plannedFor(line, first, data.monthLines))) : 0;
    return pay && counted > 0 ? [{ line, ...pay, counted }] : [];
  });
}

/**
 * Before this app could tell that a salary came in early, a first month kept such a salary at R0, so that it was
 * not expected a second time. Read through this, that month has an amount of its own for that salary: exactly
 * what came in early, and `earlyPay` sees that it is there already. So nothing is expected that was not expected
 * before, and no figure on Now or in the plan moves, whatever the normal amount is or becomes later. What is
 * saved stays as it was, because a phone that still has an older version of the app open reads the same budget.
 */
export function withEarlySalaries<T extends Pick<Data, 'lines' | 'txns' | 'household' | 'monthLines'>>(data: T): T {
  const paid = paidEarly(data);
  if (!paid.size) return data;
  const first = data.household.plan_from;
  const inBudgetNow = new Set(data.lines.filter((l) => !l.archived).map((l) => l.id));
  const monthLines = data.monthLines.flatMap((m) => {
    const pay = paid.get(m.line_id);
    if (!pay || !inBudgetNow.has(m.line_id) || m.month !== first || m.amount !== 0 || Object.keys(m.taken ?? {}).length) return [m];
    return [{ ...m, amount: pay.amount }];
  });
  return monthLines.some((m, i) => m !== data.monthLines[i]) ? { ...data, monthLines } : data;
}

/** How much of what a pay month plans to come in was there before it began. */
export const cameBefore = (data: Pick<Data, 'lines' | 'txns' | 'household' | 'monthLines'>, month: string): number =>
  r2(earlyPay(data, month).reduce((sum, p) => sum + p.counted, 0));

/**
 * What the budget of a pay month adds to the accounts from its first day on: what still comes in, less everything
 * planned. This is what the debts come down by, or the overdraft grows by when it is negative.
 */
export const leftIn = (data: Pick<Data, 'lines' | 'txns' | 'household' | 'monthLines'>, month: string): number =>
  r2(monthTotals(data.lines, month, data.monthLines).left - cameBefore(data, month));

/**
 * What went out of the accounts between the day a salary came in early and the first payday of the plan, less
 * anything else that came in: the part of those salaries that was used before the month began. The payments of
 * those days say it. So does a bank balance of those days that holds less, or more, than the payments explain:
 * the month starts from that balance, so nothing else would ever show the difference. What is missing after the
 * last balance before that payday has its own place on Now. Money that went to the other account was not used.
 * Null when an account has no bank balance from before that payday, because then nothing says what the month
 * started with.
 */
function usedBefore(data: Pick<Data, 'balances' | 'txns' | 'lines' | 'household'>, pays: EarlyPay[]): number | null {
  const first = data.household.plan_from;
  const salaries = new Set(pays.map((p) => p.line.id));
  const moves = new Set(data.lines.filter((l) => l.slot === 'transfer').map((l) => l.id));
  let used = 0;
  for (const account of new Set(pays.map((p) => p.account))) {
    const start = balanceNow(data, account, first);
    if (!start) return null;
    // One stretch of days for an account, also when two salaries land in it.
    const from = pays.filter((p) => p.account === account).reduce((day, p) => (p.on < day ? p.on : day), first);
    let moved = 0;
    for (const t of data.txns) {
      if (t.account !== account || t.on_date < from || t.on_date >= first) continue;
      moved += t.amount;
      // The salary itself is what came in, not something that was used. Nor is money that went to the other account.
      if (t.line_id && ((salaries.has(t.line_id) && t.amount > 0) || moves.has(t.line_id))) continue;
      used -= t.amount;
    }
    // What the last bank balance of those days holds less than everything recorded explains.
    const then = balanceNow(data, account, from);
    if (then) used += then.amount + moved - start.amount;
  }
  return r2(used);
}

/** A pay month whose salaries came in before it began, added up from the day they came in. */
export interface EarlyMonth {
  pays: EarlyPay[];
  /** The days they came in, the first one first. */
  days: string[];
  /** What really came in early. */
  cameIn: number;
  /** What the budget counts on besides: money in that is planned for the month and did not come in early. */
  toCome: number;
  /** What was used of it before the month began. Null when no bank balance can tell. */
  usedBefore: number | null;
  /** Everything the budget plans from the first day of the month on. */
  planned: number;
  /** What is left of all of it. Negative when more goes out than came in. Null with `usedBefore`. */
  left: number | null;
}

export function earlyMonth(data: Pick<Data, 'lines' | 'txns' | 'household' | 'monthLines' | 'balances'>, month: string): EarlyMonth | null {
  const pays = earlyPay(data, month);
  if (!pays.length) return null;
  const totals = monthTotals(data.lines, month, data.monthLines);
  const cameIn = r2(pays.reduce((sum, p) => sum + p.amount, 0));
  const toCome = r2(totals.income - cameBefore(data, month));
  const used = usedBefore(data, pays);
  return {
    pays,
    days: [...new Set(pays.map((p) => p.on))].sort(),
    cameIn,
    toCome,
    usedBefore: used,
    planned: totals.out,
    left: used === null ? null : r2(cameIn + toCome - used - totals.out),
  };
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
  /** How far this month's budget would go past the overdraft limit. The bank does not pay that part. */
  over: number;
  /** Interest still to be charged this month, an estimate. */
  interestToCome: number;
  /** `held` is the part of what is left that had better not be spent, because the month is behind plan or the bank would not pay it. */
  daily: { planned: number; used: number; left: number; held: number; safe: number; perDay: number };
  /**
   * From what can be spent now to what can still be spent on the last day. `bills` is what "Still to pay" adds up to,
   * and `interest` the overdraft interest that is still to be charged. Null until the balances are known.
   */
  sum: { now: number; toCome: number; bills: number; interest: number; daily: number; other: number; end: number } | null;
  /** Laid out for others and not paid back yet. */
  owedBack: number;
  /** Money that left the accounts and that no recorded transaction explains, all together and for each account. */
  unexplained: number;
  gaps: Record<string, number>;
  /** This month's payments that nobody has given a place yet. */
  unsorted: Txn[];
  /** What the payoff plan does this month. Null until the balances are known. */
  step: PlanMonth | null;
  /** What each account would hold on the last day if everything is paid from its own account and nothing of what is held back is spent. */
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

/**
 * The budget lines that a payment of some day can belong to. What was taken out of the budget is
 * still there for the pay months before it went.
 */
export function linesOn(data: Data): (on_date: string, account: string) => Line[] {
  const starts = earlyStarts(data);
  return (on_date, account) => {
    const month = monthFor(on_date, account, starts);
    return data.lines.filter((l) => inBudget(l, month, data.monthLines));
  };
}

/** What went out on each budget line, or came in on it, by its id. */
export function usedOn(txns: Txn[]): Map<string, number> {
  const used = new Map<string, number>();
  for (const t of txns) if (t.line_id) used.set(t.line_id, (used.get(t.line_id) ?? 0) + t.amount);
  return used;
}

/** The first and the last day with payments that belong to a pay month, up to today. An early salary starts it a little sooner. */
export function daysOf(month: string, accounts: string[], starts: Starts, today: string): { from: string; to: string } {
  const from = accounts.map((a) => startOf(month, a, starts)).reduce((a, b) => (b < a ? b : a), month);
  const end = accounts.map((a) => startOf(nextMonth(month), a, starts)).reduce((a, b) => (b > a ? b : a), '');
  const last = addDays(end || nextMonth(month), -1);
  return { from, to: last < today ? last : today };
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

/** What can really be spent from an account: the money in it, and what is left of an overdraft. */
export interface LeftToUse {
  amount: number;
  /** How much of the overdraft is in use, and its limit. Null for an account without one. */
  overdraft: { used: number; limit: number } | null;
  from: Balance;
}
export function leftToUse(data: Pick<Data, 'balances' | 'txns' | 'debts'>, account: string): LeftToUse | null {
  const now = balanceNow(data, account);
  if (!now) return null;
  const limit = limitOf(data, account);
  return { amount: r2(now.amount + limit), overdraft: limit > 0 ? { used: Math.max(0, -now.amount), limit } : null, from: now.from };
}

/** The overdraft limit of an account, zero when it has none. */
export function limitOf(data: Pick<Data, 'debts'>, account: string): number {
  const od = overdraftOf(data.debts);
  return od?.account === account ? (od.credit_limit ?? 0) : 0;
}

export function monthStatus(data: Data, month: string, today: string): MonthStatus {
  const starts = earlyStarts(data);
  const accounts = accountsOf(data);
  const txns = txnsIn(data, month, starts);
  const used = usedOn(txns);
  // A salary that came in before the month began is received, though no payment in this month shows it.
  const early = new Map(earlyPay(data, month).map((p) => [p.line.id, p.counted]));

  // The plan as it stood on payday sets this month's target.
  const startBalances = accounts.map((a) => balanceAtStart(data, a, startOf(month, a, starts)));
  const startPosition = startBalances.every((b) => b !== null) ? r2(startBalances.reduce<number>((sum, b) => sum + b!, 0)) : null;
  const opening = startPosition === null ? null : planFrom(data, month, -startPosition);
  const first = opening?.months[0];

  const lines: LineStatus[] = data.lines
    .filter((l) => inBudget(l, month, data.monthLines))
    .map((line) => {
      const sign = line.grp === 'income' ? 1 : -1;
      const spent = r2(sign * (used.get(line.id) ?? 0) + (early.get(line.id) ?? 0));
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
  // Paying more off a loan than planned leaves less in the bank, but it is not overspending.
  const ahead = lines.filter((s) => s.line.debt_id && s.planned > 0).reduce((sum, s) => sum + Math.max(0, s.used - s.planned), 0);
  const behind = landing !== null && target !== null ? r2(landing - target - ahead - (interestCharged ? 0 : interestFor(data, ahead))) : 0;
  // Without a limit filled in, nobody can tell how far the bank goes.
  const limit = overdraftOf(data.debts)?.credit_limit;
  const over = landing !== null && limit != null ? r2(Math.max(0, landing - limit)) : 0;

  const dailyLines = lines.filter((s) => isDaily(s.line));
  const leftOn = (some: LineStatus[]) => r2(some.reduce((sum, s) => sum + s.left, 0));
  const dailyLeft = leftOn(dailyLines);
  const end = addDays(nextMonth(month), -1);
  const daysLeft = Math.max(0, daysBetween(today, end) + 1);
  // Money already overspent, or gone without a record, has to come out of what is left. So does what the bank will not pay.
  const held = r2(Math.min(dailyLeft, Math.max(0, behind, over)));
  const safe = r2(dailyLeft - held);

  const overdraftAccount = overdraftOf(data.debts)?.account;
  const ends = position === null ? [] : accounts.map((account, i) => {
    const own = lines.filter((s) => s.line.account === account);
    const change = own.reduce((sum, s) => sum + (s.line.grp === 'income' ? s.left : -s.left), 0);
    const kept = dailyLeft > 0 ? (held * leftOn(own.filter((s) => isDaily(s.line)))) / dailyLeft : 0;
    return { account, amount: r2(nowBalances[i]!.amount + change + kept - (account === overdraftAccount ? interestToCome : 0)) };
  });

  let sum: MonthStatus['sum'] = null;
  if (position !== null) {
    const now = r2(position + (limit ?? 0));
    const bills = leftOn(lines.filter((s) => s.line.grp !== 'income' && s.line.track === 'bill'));
    const other = r2(toGo - bills - dailyLeft);
    sum = { now, toCome: r2(toCome), bills, interest: interestToCome, daily: safe, other, end: r2(now + toCome - bills - interestToCome - safe - other) };
  }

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
    over,
    interestToCome,
    daily: {
      planned: r2(dailyLines.reduce((sum, s) => sum + s.planned, 0)),
      used: r2(dailyLines.reduce((sum, s) => sum + s.used, 0)),
      left: dailyLeft,
      held,
      safe,
      perDay: daysLeft > 0 ? Math.floor(safe / daysLeft) : 0,
    },
    owedBack: r2(-txns.filter((t) => t.line_id && passthrough.has(t.line_id)).reduce((sum, t) => sum + t.amount, 0)),
    unexplained: position !== null && startPosition !== null ? r2(Object.values(gaps).reduce((sum, g) => sum + g, 0)) : 0,
    gaps,
    unsorted: txns.filter((t) => !t.line_id),
    step: first ?? null,
    sum,
    ends,
  };
}

/* ---------- the payoff plan from the household's data ---------- */

/** The pay month that is going on, as far as the plan from the next payday on has to know it. */
export interface Meanwhile {
  month: string;
  /** What still goes to a loan before the next payday, with the interest that saves. */
  toPay: (debt: Debt) => number;
}

/** What this month still has to do for each loan. */
export function meanwhile({ month, end, daysLeft, lines }: MonthStatus): Meanwhile {
  const share = Math.min(1, daysLeft / (daysBetween(month, end) + 1));
  return { month, toPay: (debt) => lines.filter((s) => s.line.debt_id === debt.id).reduce((sum, s) => sum + s.left, 0) * (1 + (debt.rate / 12) * share) };
}

/** What is owed on a loan just before a payday. Without a record of a payment, a payday in between counts as one with its instalment. */
function owedBefore(data: Data, debt: Debt, payday: string, instalmentFor: (month: string) => number, now: Meanwhile | null): number {
  const lines = new Set(data.lines.filter((l) => l.debt_id === debt.id).map((l) => l.id));
  const starts = earlyStarts(data);
  const payments = data.txns
    .filter((t) => t.line_id && lines.has(t.line_id) && t.amount < 0)
    .map((t) => ({ on_date: t.on_date, amount: -t.amount, month: monthFor(t.on_date, t.account, starts) }));
  const owed = rollForward(debt, payday, (m) => (m === now?.month ? 0 : instalmentFor(m)), payments.filter((p) => p.month < payday));
  // Someone read the amount off after that payday, when this part of it had already been paid.
  const paidSince = payments.filter((p) => p.month >= payday && p.on_date <= (debt.balance_on ?? '')).reduce((sum, p) => sum + p.amount, 0);
  return r2(Math.max(0, owed + paidSince - (now?.toPay(debt) ?? 0)));
}

/**
 * A loan nobody has filled in yet stays out of the plan. Its instalment still counts as spent,
 * so the plan never pretends that money is free.
 */
export function planInput(data: Data, from: string, overdraft: number, now: Meanwhile | null = null, extra = 0): PlanInput {
  const od = overdraftOf(data.debts);
  const instalmentFor = (debtId: string, month: string) =>
    data.lines
      .filter((l) => l.debt_id === debtId)
      .reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
  return {
    from,
    overdraft,
    overdraftRate: od?.rate ?? 0,
    debts: data.debts
      .filter((d) => d.kind !== 'overdraft' && d.balance !== null)
      .sort((a, b) => a.sort - b.sort)
      .map((d) => ({
        id: d.id,
        kind: d.kind as 'loan' | 'car',
        balance: owedBefore(data, d, from, (m) => instalmentFor(d.id, m), now),
        rate: d.rate,
        fee: d.fee,
        extra: d.extra,
      })),
    // What came in before the first month began is in the overdraft it starts with, so `leftIn` does not count it again.
    leftFor: (month) => leftIn(data, month) + (month >= from ? extra : 0),
    instalmentFor,
    goals: { overdraft: data.household.overdraft_by, loan: data.household.loans_by, car: data.household.car_by },
  };
}

function planFrom(data: Data, from: string, overdraft: number): Plan {
  return makePlan(planInput(data, from, overdraft));
}

/** Loans whose balance nobody has filled in yet. */
export const unknownLoans = (data: Data): Debt[] => data.debts.filter((d) => d.kind === 'loan' && d.balance === null);

/** What is still owed on a loan today: the last amount someone read off, less what was paid since. The interest comes with the next one. */
export function owedNow(data: Pick<Data, 'lines' | 'txns'>, debt: Debt): number | null {
  if (debt.balance === null) return null;
  const lines = new Set(data.lines.filter((l) => l.debt_id === debt.id).map((l) => l.id));
  const paid = data.txns.filter((t) => t.line_id && lines.has(t.line_id) && t.on_date > (debt.balance_on ?? '')).reduce((sum, t) => sum - t.amount, 0);
  return r2(Math.max(0, debt.balance - paid));
}

/** The loan a bank's home screen shows next to the account. With more than one, nobody can tell which. */
export function loanAt(account: string, data: Pick<Data, 'debts'>): Debt | null {
  const loans = data.debts.filter((d) => d.kind === 'loan' && d.account === account);
  return loans.length === 1 ? loans[0] : null;
}
