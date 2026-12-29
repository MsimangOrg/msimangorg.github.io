import { addDays, daysBetween, nextMonth } from './dates.ts';
import { dueDate } from './labels.ts';
import { r2 } from './money.ts';
import { accountsOf, currentMonth, earlyStarts, leftIn, meanwhile, monthStatus, oldBalances, planInput, txnsIn, unknownLoans, type LineStatus, type MonthStatus, type OldBalance } from './month.ts';
import {
  ASK_AFTER, OVERDRAFT_INTEREST, debtsOnTime, extraNeeded, largest, makePlan, plannedFor, roomOn, suggestedLimit, type Plan, type PlanInput, type PlanMonth,
} from './plan.ts';
import type { Data, Debt, DebtKind } from './types.ts';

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
  // The bank stops at the limit, so that is the worst the next payday can start with.
  const input = status.landing === null ? null : planInput(data, from, r2(status.landing - status.over), meanwhile(status), extra);
  return { month, status, from, input, plan: input && makePlan(input), unknown: unknownLoans(data), old: oldBalances(data, today) };
}

/* ---------- when a pay month opens ---------- */

/** So many days before its payday a pay month opens, so that it can be set up before the salaries land. */
export const OPENS_BEFORE = 5;
/** The first day on which a pay month is open. */
export const opensOn = (month: string): string => addDays(month, -OPENS_BEFORE);
/** The pay month after this one, from the day it opens. Null before that day. */
export const nextOpen = (view: Pick<Outlook, 'from'>, today: string): string | null => (today >= opensOn(view.from) ? view.from : null);
/** Whether a pay month is open: this one, the ones behind it, and the next one in the days before its payday. */
export const isOpen = (view: Pick<Outlook, 'month' | 'from'>, month: string, today: string): boolean => month <= view.month || month === nextOpen(view, today);

/* ---------- this month's bills ---------- */

export interface Bill {
  status: LineStatus;
  /** The day it normally goes off. Null when nobody said. */
  due: string | null;
  /** It should have gone off two days ago or longer, and no payment is here. */
  late: boolean;
  /** The day of its last payment in this pay month. Null while there is none. */
  paidOn: string | null;
}

/** What goes off once a month, in the order of the days it goes off: first what is still to pay, then what is paid. */
export function billsOf(data: Data, { month, status }: Pick<Outlook, 'month' | 'status'>, today: string): { open: Bill[]; paid: Bill[]; toPay: number } {
  const lastPaid = new Map<string, string>();
  for (const t of txnsIn(data, month, earlyStarts(data))) {
    if (t.line_id && t.amount < 0 && t.on_date > (lastPaid.get(t.line_id) ?? '')) lastPaid.set(t.line_id, t.on_date);
  }
  const bills = status.lines
    .filter((s) => s.line.track === 'bill' && s.line.grp !== 'income' && s.planned > 0)
    .map((s): Bill => {
      const due = dueDate(s.line, month);
      // Debit orders can take a day or two to go through.
      return { status: s, due, late: !s.done && due !== null && daysBetween(due, today) >= 2, paidOn: lastPaid.get(s.line.id) ?? null };
    })
    .sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'));
  const open = bills.filter((b) => !b.status.done);
  return { open, paid: bills.filter((b) => b.status.done), toPay: r2(open.reduce((sum, b) => sum + b.status.left, 0)) };
}

/** When each kind of debt is gone. Null means not within four years. Undefined means there is none, or nobody has filled it in. */
export type Dates = Record<DebtKind, string | null | undefined>;

export function payoffDates(data: Pick<Data, 'debts'>, { plan, input }: Pick<Outlook, 'plan' | 'input'>): Dates | null {
  if (!plan || !input) return null;
  const last = (kind: 'loan' | 'car') => {
    const paydays = input.debts.filter((d) => d.kind === kind).map((d) => plan.closed[d.id]);
    return paydays.length === 0 ? undefined : paydays.reduce((a, b) => (a === null || b === null ? null : a > b ? a : b));
  };
  return {
    overdraft: data.debts.some((d) => d.kind === 'overdraft') ? plan.overdraftClosed : undefined,
    loan: last('loan'),
    car: last('car'),
  };
}

/** What the plan does in a pay month, also in the one that is going on now. Null when it does not get that far. */
export const stepIn = (view: Outlook, month: string): PlanMonth | null =>
  month === view.month ? view.status.step : (view.plan?.months.find((m) => m.month === month) ?? null);

/** What the budget of a pay month leaves for the debts: the instalments, and everything on top of them. */
export function forDebts(data: Pick<Data, 'lines' | 'monthLines' | 'txns' | 'household'>, month: string): number {
  const instalments = data.lines.filter((l) => l.debt_id).reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
  return r2(leftIn(data, month) + instalments);
}

/** The first payday after the last debt, and what is free every month from then on. Null while nobody can tell. */
export function freeFrom(data: Data, view: Outlook): { month: string; amount: number } | null {
  if (!view.plan?.allClosed || view.unknown.length) return null;
  const month = nextMonth(view.plan.allClosed);
  return { month, amount: forDebts(data, month) };
}

/** The first payday on which a debt gets something on top of its instalment, and how much. */
export function firstExtra(plan: Plan, debtId: string): { month: string; amount: number } | null {
  const first = plan.months.find((m) => (m.debts[debtId]?.extra ?? 0) > 0);
  return first ? { month: first.month, amount: first.debts[debtId].extra } : null;
}

/** When a loan would be gone with nothing but its instalment. Null when that takes more than ten years. */
export function withoutExtra(input: PlanInput, debtId: string): string | null {
  const debt = input.debts.find((d) => d.id === debtId);
  if (!debt) return null;
  let owed = debt.balance;
  let month = input.from;
  for (let i = 0; i < 120; i++, month = nextMonth(month)) {
    owed -= input.instalmentFor(debtId, month);
    if (owed <= 0.005) return month;
    owed = owed * (1 + debt.rate / 12) + debt.fee;
  }
  return null;
}

/** The most a loan can be today and still be gone by its date, with the overdraft closed by its own. Null when nobody can tell. */
export function mostLoanToday(data: Data, loan: Debt, today: string): number | null {
  const owing = (balance: number) => outlook({ ...data, debts: data.debts.map((d) => (d.id === loan.id ? { ...d, balance, balance_on: today } : d)) }, today).plan;
  return owing(0) && (largest((balance) => debtsOnTime(owing(balance)!)) ?? 0);
}

/**
 * The largest once-off cost in a pay month that still leaves every goal on time that is on time now.
 * Null when a cost in that month cannot touch them, or nobody can tell.
 */
export function roomFor(view: Outlook, month: string): number | null {
  return !view.input || view.unknown.length ? null : roomOn(view.input, month);
}

/** What the budget would have to leave more every month to have one kind of debt gone on its date. Null when no amount would do. */
export const extraToMakeIt = (view: Outlook, kind: DebtKind): number | null => (view.input ? extraNeeded(view.input, (plan) => !plan.late[kind]) : null);

/**
 * The new overdraft limit to ask the bank for, once this month's salaries are in.
 * Null when there is nothing to lower.
 */
export function limitStep(data: Data, view: Outlook): { debt: Debt; now: number; next: number; on: string } | null {
  const debt = data.debts.find((d) => d.kind === 'overdraft');
  const { step, landing } = view.status;
  if (!debt?.credit_limit || !step || landing === null || step.left <= 0) return null;
  if (view.status.lines.some((s) => s.line.slot === 'salary' && s.left > 0)) return null;
  const next = suggestedLimit(Math.max(landing, step.overdraft.after));
  return next < debt.credit_limit ? { debt, now: debt.credit_limit, next, on: addDays(view.month, ASK_AFTER) } : null;
}

export interface Move {
  from: string;
  to: string;
  amount: number;
  /** 'short' when the account would run dry, 'spare' when it holds more than the month needs. */
  why: 'short' | 'spare';
}

/** What to do about an account that holds `end` on the last day of the month, next to `home`, the one with the overdraft. */
function moveFor(home: string, account: string, end: number, spare: boolean): Move[] {
  if (end < -50) return [{ from: home, to: account, amount: Math.ceil(-end / 50) * 50, why: 'short' }];
  return end >= 100 && spare ? [{ from: account, to: home, amount: Math.floor(end / 50) * 50, why: 'spare' }] : [];
}
const homeOf = (data: Pick<Data, 'debts'>) => data.debts.find((d) => d.kind === 'overdraft')?.account;

/**
 * Money to move between the two accounts. Only one of them has an overdraft, so the other
 * must not run dry, and anything it does not need works harder against the overdraft.
 */
export function moneyMoves(data: Data, view: Outlook): Move[] {
  const home = homeOf(data);
  if (!home) return [];
  const inOverdraft = (view.status.ends.find((e) => e.account === home)?.amount ?? 0) < 0;
  return view.status.ends
    .filter((e) => e.account !== home)
    .flatMap(({ account, amount }) => {
      const waiting = view.status.lines.some((s) => s.line.slot === 'salary' && s.line.account === account && s.left > 0);
      return moveFor(home, account, amount, !waiting && inOverdraft);
    });
}

/** The same for the next payday, as it looks now. */
export function movesOnPayday(data: Data, view: Outlook): Move[] {
  const home = homeOf(data);
  const step = view.plan?.months[0];
  if (!home || !step) return [];
  return view.status.ends
    .filter((e) => e.account !== home)
    .flatMap(({ account, amount }) => {
      const end = data.lines
        .filter((l) => l.account === account && l.slot !== OVERDRAFT_INTEREST)
        .reduce((sum, l) => {
          const planned = plannedFor(l, view.from, data.monthLines);
          return sum + (l.grp === 'income' ? planned : -((l.debt_id && step.debts[l.debt_id]?.paid) || planned));
        }, amount);
      return moveFor(home, account, end, step.overdraft.after > 0);
    });
}
