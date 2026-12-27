import { daysBetween, nextMonth } from './dates.ts';
import { accountsOf, currentMonth, earlyStarts, monthStatus, oldBalances, planInput, unknownLoans, type MonthStatus, type OldBalance } from './month.ts';
import { extraNeeded, makePlan, mostLoanOnTime, suggestedLimit, type Plan, type PlanInput } from './plan.ts';
import type { Data, Debt } from './types.ts';

/** This month as it is really going, and the payoff plan that follows from it. */
export interface Outlook {
  month: string;
  status: MonthStatus;
  /** The first payday the plan covers. */
  from: string;
  /** Null until both bank balances are known. */
  plan: Plan | null;
  input: PlanInput | null;
  unknown: Debt[];
  /** Balances that are too old to give advice on. Everything here is only as good as they are. */
  old: OldBalance[];
}

export function outlook(data: Data, today: string, extra = 0): Outlook {
  const month = currentMonth(today, accountsOf(data), earlyStarts(data));
  const status = monthStatus(data, month, today);
  const from = nextMonth(month);
  const input = status.landing === null ? null : planInput(data, from, status.landing, extra);
  return { month, status, from, input, plan: input && makePlan(input), unknown: unknownLoans(data), old: oldBalances(data, today) };
}

/** The last payday that still has something to clear, for the overdraft and the loans. */
export function loansDone(plan: Plan, input: PlanInput): string | null {
  const paydays = [plan.overdraftClosed, ...input.debts.filter((d) => d.kind === 'loan').map((d) => plan.closed[d.id])];
  return paydays.some((p) => p === null) ? null : (paydays as string[]).reduce((a, b) => (a > b ? a : b));
}

/** When each debt is gone. Null means not within four years. Undefined means there is none, or nobody has filled it in. */
export interface Dates {
  overdraft: string | null | undefined;
  loans: string | null | undefined;
  car: string | null | undefined;
}
export function payoffDates(data: Data, { plan, input }: Outlook): Dates | null {
  if (!plan || !input) return null;
  const car = input.debts.find((d) => d.kind === 'car');
  const hasLoans = input.debts.some((d) => d.kind === 'loan');
  return {
    overdraft: data.debts.some((d) => d.kind === 'overdraft') ? plan.overdraftClosed : undefined,
    loans: hasLoans ? loansDone(plan, input) : undefined,
    car: car ? plan.closed[car.id] : undefined,
  };
}

/**
 * The most a loan can be today and still be gone, together with the overdraft, by the
 * family's date. `wholePlan` false asks about the loan alone.
 */
export function mostLoanToday(data: Data, view: Outlook, loan: Debt, today: string, wholePlan = true, extra = 0): number | null {
  if (view.status.landing === null) return null;
  const atPayday = mostLoanOnTime(planInput(data, view.from, view.status.landing, extra, true), loan.id, wholePlan);
  return Math.floor(atPayday / (1 + (loan.rate * daysBetween(today, view.from)) / 365));
}

/**
 * The largest once-off cost in a pay month that still leaves the overdraft and every loan gone
 * by the family's date. Null when a cost in that month cannot touch them, or nobody can tell.
 */
export function roomFor(view: Outlook, month: string): number | null {
  const { input } = view;
  if (!input || view.unknown.length || month > input.loansBy) return null;
  const fits = (cost: number) =>
    makePlan(
      month < view.from
        ? { ...input, overdraft: input.overdraft + cost * (1 + input.overdraftRate / 12) }
        : { ...input, leftFor: (m) => input.leftFor(m) - (m === month ? cost : 0) },
    ).onTime;
  if (!fits(0)) return 0;
  let low = 0;
  let high = 1_000_000;
  while (high - low > 1) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return Math.floor(low);
}

export const extraToMakeIt = (view: Outlook): number | null => (view.input ? extraNeeded(view.input) : null);

/**
 * The new overdraft limit to ask the bank for, once this month's salaries are in.
 * Null when there is nothing to lower.
 */
export function limitStep(data: Data, view: Outlook): { debt: Debt; now: number; next: number } | null {
  const debt = data.debts.find((d) => d.kind === 'overdraft');
  const { step, landing } = view.status;
  if (!debt?.credit_limit || !step || landing === null || step.left <= 0) return null;
  if (view.status.lines.some((s) => s.line.slot === 'salary' && s.left > 0)) return null;
  const next = suggestedLimit(Math.max(landing, step.overdraft.after));
  return next < debt.credit_limit ? { debt, now: debt.credit_limit, next } : null;
}

export interface Move {
  from: string;
  to: string;
  amount: number;
  /** 'short' when the account would run dry, 'spare' when it holds more than the month needs. */
  why: 'short' | 'spare';
}

/**
 * Money to move between the two accounts. Only one of them has an overdraft, so the other
 * must not run dry, and anything it does not need works harder against the overdraft.
 */
export function moneyMoves(data: Data, view: Outlook): Move[] {
  const home = data.debts.find((d) => d.kind === 'overdraft')?.account;
  if (!home) return [];
  return view.status.ends
    .filter((e) => e.account !== home)
    .flatMap(({ account, amount }): Move[] => {
      const waiting = view.status.lines.some((s) => s.line.slot === 'salary' && s.line.account === account && s.left > 0);
      if (amount < -50) return [{ from: home, to: account, amount: Math.ceil(-amount / 50) * 50, why: 'short' }];
      const inOverdraft = (view.status.ends.find((e) => e.account === home)?.amount ?? 0) < 0;
      if (amount >= 100 && !waiting && inOverdraft) return [{ from: account, to: home, amount: Math.floor(amount / 50) * 50, why: 'spare' }];
      return [];
    });
}
