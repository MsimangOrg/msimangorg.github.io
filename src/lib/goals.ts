import { checkGoal, worthOf } from './invest.ts';
import { balanceNow, owedNow } from './month.ts';
import { payoffDates, type Outlook } from './outlook.ts';
import type { Data, Debt, DebtKind, Investment } from './types.ts';

/* What the family works towards, in one list: debts that have to go, and savings that have to grow. */

interface Any {
  /** The kind of debt, or the id of the investment. */
  key: string;
  name: string;
  /** The payday by which it should be there. */
  by: string | null;
  /** The payday on which it gets there as things are now. Null when that is not in sight. */
  on: string | null;
  done: boolean;
  late: boolean;
  /** Nobody can tell yet, because an amount is missing. */
  unknown: boolean;
  /** Where it started, where it is today, and where it has to end. For the overdraft these are its limits. */
  began: number;
  now: number;
  end: number;
}
export interface DebtGoal extends Any {
  kind: DebtKind;
  debts: Debt[];
}
export interface SavingGoal extends Any {
  kind: 'saving';
  investment: Investment;
  /** How much more every payday would make the date. Null when it is on time, or too late for that. */
  short: number | null;
}
export type Goal = DebtGoal | SavingGoal;

export const isDebtGoal = (goal: Goal): goal is DebtGoal => goal.kind !== 'saving';

/** Every goal, the first one to reach on top. */
export function goalsOf(data: Data, view: Outlook): Goal[] {
  const { household: h, debts } = data;
  const dates = payoffDates(data, view);
  const goals: Goal[] = [];

  const overdraft = debts.find((d) => d.kind === 'overdraft');
  if (overdraft) {
    const limit = overdraft.credit_limit;
    const used = Math.max(0, -(balanceNow(data, overdraft.account)?.amount ?? 0));
    const done = limit === 0 && used === 0;
    goals.push({
      key: 'overdraft', kind: 'overdraft', name: `${overdraft.name} closed`, debts: [overdraft], by: h.overdraft_by, on: dates?.overdraft ?? null,
      done, late: !done && !!view.plan?.late.overdraft, unknown: !view.plan, began: overdraft.began ?? limit ?? 0, now: limit ?? overdraft.began ?? 0, end: 0,
    });
  }
  for (const [kind, by] of [['loan', h.loans_by], ['car', h.car_by]] as const) {
    const some = debts.filter((d) => d.kind === kind);
    if (!some.length) continue;
    const now = some.reduce((sum, d) => sum + (owedNow(data, d) ?? 0), 0);
    const unknown = !view.plan || some.some((d) => d.balance === null);
    const done = !unknown && now === 0;
    goals.push({
      key: kind, kind, name: some.length === 1 ? `${some[0].name} paid off` : kind === 'loan' ? 'Every loan paid off' : 'Every car paid off', debts: some, by, on: dates?.[kind] ?? null,
      done, late: !done && !unknown && !!view.plan?.late[kind], unknown, began: some.reduce((sum, d) => sum + (d.began ?? owedNow(data, d) ?? 0), 0), now, end: 0,
    });
  }
  for (const investment of data.investments) {
    const check = investment.archived ? null : checkGoal(data, view, investment);
    if (!check) continue;
    goals.push({
      key: investment.id, kind: 'saving', name: `${investment.name} full`, investment, by: investment.goal_by, on: check.reached, done: check.done, late: check.late, unknown: false,
      began: 0, now: worthOf(data, investment.id).amount, end: investment.goal!, short: check.short,
    });
  }
  return goals.sort((a, b) => (a.by ?? '9').localeCompare(b.by ?? '9'));
}

/** How far a goal is, from 0 to 1. */
export const shareOf = ({ began, now, end, done }: Goal): number => (done ? 1 : began === end ? 0 : Math.min(1, Math.max(0, (now - began) / (end - began))));

/** The goals that a change makes late, while they were on time before it. */
export const newlyLate = (before: Goal[], after: Goal[]): Goal[] => after.filter((g) => g.late && !before.some((b) => b.key === g.key && b.late));
