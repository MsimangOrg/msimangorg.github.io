import { addDays, daysBetween, nextMonth } from './dates.ts';
import { r2 } from './money.ts';
import type { Debt, Line, MonthLine } from './types.ts';

/* ---------- the monthly budget ---------- */

export const OVERDRAFT_INTEREST = 'interest';

export function overrideFor(line: Line, month: string, monthLines: MonthLine[]): MonthLine | undefined {
  return monthLines.find((m) => m.line_id === line.id && m.month === month);
}

export function plannedFor(line: Line, month: string, monthLines: MonthLine[]): number {
  return overrideFor(line, month, monthLines)?.amount ?? line.amount;
}

export interface MonthTotals {
  income: number;
  /** Everything that goes out, loan instalments included, overdraft interest excluded. */
  out: number;
  /** What is left to bring debts down. */
  left: number;
}

/**
 * Overdraft interest is left out here because it depends on the overdraft itself.
 * The payoff plan works it out month by month.
 */
export function monthTotals(lines: Line[], month: string, monthLines: MonthLine[]): MonthTotals {
  let income = 0;
  let out = 0;
  for (const line of lines) {
    if (line.archived || line.slot === OVERDRAFT_INTEREST) continue;
    const amount = plannedFor(line, month, monthLines);
    if (line.grp === 'income') income += amount;
    else out += amount;
  }
  return { income: r2(income), out: r2(out), left: r2(income - out) };
}

/* ---------- paying the debts off ---------- */

export interface PlanInput {
  /** The first payday the plan covers. */
  from: string;
  /** Overdrawn amount the day before that payday, as a positive number. */
  overdraft: number;
  overdraftRate: number;
  /** Loans and car, with what is owed just before the first payday. */
  debts: { id: string; kind: 'loan' | 'car'; balance: number; rate: number; fee: number }[];
  /** Money left after the budget for a pay month, instalments already counted as spent. */
  leftFor: (month: string) => number;
  /** The instalment the budget sets aside for a debt in a pay month. */
  instalmentFor: (debtId: string, month: string) => number;
  /** The payday by which the overdraft and every loan should be gone. */
  loansBy: string;
  months?: number;
}

export interface DebtStep {
  /** Owed just before payday. */
  before: number;
  paid: number;
  interest: number;
  /** Owed the day before the next payday. */
  after: number;
}

export interface PlanMonth {
  month: string;
  /** Money the budget leaves for debts. Negative means the overdraft grows. */
  left: number;
  overdraft: DebtStep;
  debts: Record<string, DebtStep>;
  /** Everything owed the day before the next payday. */
  owed: number;
  /** Money nobody needs any more because the debts are gone. */
  spare: number;
}

export interface Plan {
  months: PlanMonth[];
  /** The payday that clears the overdraft, or null if it never happens. */
  overdraftClosed: string | null;
  /** The payday that clears each loan. */
  closed: Record<string, string | null>;
  /** The payday after which nothing is owed at all. */
  allClosed: string | null;
  /** True when the overdraft and every loan are gone by the target payday. */
  onTime: boolean;
  /** True when at least the loans are, even if the overdraft takes longer. */
  loansOnTime: boolean;
}

/** `loanExtra` is money that goes to the loans every payday before the overdraft gets any. */
function run(input: PlanInput, loanExtra: number): Plan {
  const { overdraftRate, loansBy } = input;
  const horizon = input.months ?? 48;
  let od = Math.max(0, input.overdraft);
  /** Money in the bank rather than an overdraft at the start still counts. */
  let cushion = Math.max(0, -input.overdraft);
  const owed = new Map(input.debts.map((d) => [d.id, d.balance]));
  const closed: Record<string, string | null> = Object.fromEntries(
    input.debts.map((d) => [d.id, d.balance <= 0 ? input.from : null]),
  );
  let overdraftClosed: string | null = od <= 0 ? input.from : null;
  const months: PlanMonth[] = [];

  let month = input.from;
  for (let i = 0; i < horizon; i++) {
    const left = input.leftFor(month);
    let free = left + cushion;
    cushion = 0;
    const steps: Record<string, DebtStep> = {};

    // 1. The normal instalments. When a loan is gone, its instalment is free to use.
    for (const d of input.debts) {
      const before = owed.get(d.id)!;
      const set = input.instalmentFor(d.id, month);
      const paid = r2(Math.min(set, before));
      free += set - paid;
      owed.set(d.id, r2(before - paid));
      steps[d.id] = { before, paid, interest: 0, after: 0 };
    }

    // 2. What is left goes to one debt at a time.
    const odBefore = od;
    if (free < 0) {
      od = r2(od - free);
      free = 0;
    }
    const loans = input.debts.filter((d) => d.kind === 'loan').map((d) => d.id);
    const cars = input.debts.filter((d) => d.kind === 'car').map((d) => d.id);
    /** Pays up to `most` off one debt and returns what was paid. */
    const payOff = (id: string, most: number): number => {
      if (most <= 0) return 0;
      if (id === 'overdraft') {
        const pay = r2(Math.min(most, od));
        od = r2(od - pay);
        free = r2(free - pay);
        return pay;
      }
      const pay = r2(Math.min(most, owed.get(id)!));
      owed.set(id, r2(owed.get(id)! - pay));
      steps[id].paid = r2(steps[id].paid + pay);
      free = r2(free - pay);
      return pay;
    };
    if (month <= loansBy) {
      let share = Math.min(loanExtra, free);
      for (const id of loans) share -= payOff(id, share);
    }
    for (const id of ['overdraft', ...loans, ...cars]) payOff(id, free);
    if (od <= 0.005 && !overdraftClosed) overdraftClosed = month;
    if (od > 0.005) overdraftClosed = null;

    // 3. Interest until the next payday. The overdraft climbs back to its lowest point
    //    within days of payday, so charging interest on that point is slightly cautious.
    const odInterest = r2((od * overdraftRate) / 12);
    const overdraft: DebtStep = {
      before: odBefore,
      paid: r2(odBefore - od),
      interest: odInterest,
      after: r2(od + odInterest),
    };
    od = overdraft.after;
    for (const d of input.debts) {
      const step = steps[d.id];
      const bal = owed.get(d.id)!;
      if (bal <= 0.005) {
        owed.set(d.id, 0);
        closed[d.id] ??= month;
      } else {
        step.interest = r2((bal * d.rate) / 12 + d.fee);
        step.after = r2(bal + step.interest);
        owed.set(d.id, step.after);
      }
    }

    const total = r2(od + input.debts.reduce((sum, d) => sum + owed.get(d.id)!, 0));
    months.push({ month, left, overdraft, debts: steps, owed: total, spare: r2(Math.max(0, free)) });
    if (total <= 0) break;
    month = nextMonth(month);
  }

  const last = months[months.length - 1];
  const loansOnTime = input.debts.every((d) => d.kind !== 'loan' || (closed[d.id] !== null && closed[d.id]! <= loansBy));
  return {
    months,
    overdraftClosed,
    closed,
    allClosed: last && last.owed <= 0 ? last.month : null,
    loansOnTime,
    onTime: loansOnTime && overdraftClosed !== null && overdraftClosed <= loansBy,
  };
}

/**
 * The overdraft comes down first, because it is the dearest and can be lowered every
 * month. Loans come next and the car last. If that order would miss the loan date, the
 * loans get just enough extra every payday to make it, so both still fall each month.
 */
export function makePlan(input: PlanInput): Plan {
  const first = run(input, 0);
  if (first.loansOnTime) return first;
  let low = 0;
  let high = 1_000_000;
  const most = run(input, high);
  if (!most.loansOnTime) return most;
  while (high - low > 0.5) {
    const mid = (low + high) / 2;
    if (run(input, mid).loansOnTime) high = mid;
    else low = mid;
  }
  return run(input, Math.ceil(high));
}

/** The most a loan could be, just before the first payday, and still be cleared on time. */
export function mostLoanOnTime(input: PlanInput, loanId: string, wholePlan = true): number {
  const ok = (balance: number) => {
    const plan = makePlan({
      ...input,
      debts: input.debts.map((d) => (d.id === loanId ? { ...d, balance } : d)),
    });
    return wholePlan ? plan.onTime : plan.loansOnTime;
  };
  if (!ok(0)) return 0;
  let low = 0;
  let high = 1_000_000;
  if (ok(high)) return high;
  while (high - low > 1) {
    const mid = (low + high) / 2;
    if (ok(mid)) low = mid;
    else high = mid;
  }
  return Math.floor(low);
}

/**
 * Lowest extra monthly amount that gets the overdraft and loans done on time.
 * Returns 0 when the plan already does, null when even a very large amount would not.
 */
export function extraNeeded(input: PlanInput): number | null {
  const ok = (extra: number) => makePlan({ ...input, leftFor: (m) => input.leftFor(m) + extra }).onTime;
  if (ok(0)) return 0;
  let low = 0;
  let high = 100_000;
  if (!ok(high)) return null;
  while (high - low > 1) {
    const mid = (low + high) / 2;
    if (ok(mid)) high = mid;
    else low = mid;
  }
  return Math.ceil(high);
}

export interface Payment {
  on_date: string;
  amount: number;
}

/**
 * Moves a known loan balance forward to just before a payday. Payments that were recorded
 * are used as they are. A payday with no recorded payment is assumed to have had its instalment.
 */
export function rollForward(
  debt: Pick<Debt, 'balance' | 'balance_on' | 'rate' | 'fee'>,
  toPayday: string,
  instalmentFor: (month: string) => number,
  payments: Payment[] = [],
): number {
  if (debt.balance === null || debt.balance <= 0) return Math.max(0, debt.balance ?? 0);
  let bal = debt.balance;
  let at = debt.balance_on ?? toPayday;
  // First payday strictly after the date the balance is for.
  let payday = `${at.slice(0, 8)}25`;
  if (payday <= at) payday = nextMonth(payday);
  const later = payments.filter((p) => p.on_date > at && p.on_date < toPayday);
  const between = (from: string, to: string) => later.filter((p) => p.on_date > from && p.on_date <= to);

  while (payday <= toPayday) {
    const days = daysBetween(at, payday);
    // A whole pay month is charged as one twelfth of a year, part months by the day.
    const wholeMonth = at.endsWith('-25') && days >= 28;
    const paidMidway = between(at, addDays(payday, -1)).reduce((sum, p) => sum + p.amount, 0);
    bal = r2(bal + (wholeMonth ? (bal * debt.rate) / 12 : (bal * debt.rate * days) / 365) + (days >= 15 ? debt.fee : 0) - paidMidway);
    if (bal <= 0) return 0;
    if (payday === toPayday) break;
    // Debit orders can run a few days either side of payday.
    const nearPayday = later.some((p) => Math.abs(daysBetween(p.on_date, payday)) <= 7);
    const onPayday = between(addDays(payday, -1), payday).reduce((sum, p) => sum + p.amount, 0);
    bal = r2(bal - onPayday - (nearPayday ? 0 : instalmentFor(payday)));
    if (bal <= 0) return 0;
    at = payday;
    payday = nextMonth(payday);
  }
  return bal;
}

/**
 * A new overdraft limit that still leaves a little room above the lowest point of the month,
 * so one small slip does not bounce a debit order.
 */
export function suggestedLimit(lowestPoint: number): number {
  if (lowestPoint <= 0.5) return 0;
  return Math.ceil((lowestPoint + 500) / 500) * 500;
}
