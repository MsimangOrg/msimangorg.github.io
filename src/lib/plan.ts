import { addDays, daysBetween, nextMonth } from './dates.ts';
import { r2 } from './money.ts';
import type { Debt, DebtKind, Line, MonthLine } from './types.ts';

/* ---------- the monthly budget ---------- */

export const OVERDRAFT_INTEREST = 'interest';

export function overrideFor(line: Line, month: string, monthLines: MonthLine[]): MonthLine | undefined {
  return monthLines.find((m) => m.line_id === line.id && m.month === month);
}

/**
 * What a line costs in every pay month without its own amount. That is nothing once it was taken out of the budget:
 * then it only counts in the months before it went, or in the single month it was for, and those have their own amount.
 */
export const normalAmount = (line: Line): number => (line.archived ? 0 : line.amount);

export function plannedFor(line: Line, month: string, monthLines: MonthLine[]): number {
  return overrideFor(line, month, monthLines)?.amount ?? normalAmount(line);
}

/** Whether a line belongs in the budget of a pay month. */
export const inBudget = (line: Line, month: string, monthLines: MonthLine[]): boolean => !line.archived || plannedFor(line, month, monthLines) > 0;

export interface MonthTotals {
  income: number;
  /** Everything that goes out, loan instalments included, overdraft interest excluded. */
  out: number;
  /** What is left to bring debts down. */
  left: number;
}

export interface Share {
  part: number;
  /** Of the money that comes in, or of everything planned, when that is more than what comes in. */
  of: 'income' | 'out';
}
/** How much of a month's budget an amount takes. Null when there is nothing to compare it with. */
export function shareOf(amount: number, { income, out }: MonthTotals): Share | null {
  const whole = Math.max(income, out);
  return whole > 0 ? { part: amount / whole, of: income >= out ? 'income' : 'out' } : null;
}

/**
 * Overdraft interest is left out here because it depends on the overdraft itself.
 * The payoff plan works it out month by month.
 */
export function monthTotals(lines: Line[], month: string, monthLines: MonthLine[]): MonthTotals {
  let income = 0;
  let out = 0;
  for (const line of lines) {
    if (line.slot === OVERDRAFT_INTEREST) continue;
    const amount = plannedFor(line, month, monthLines);
    if (line.grp === 'income') income += amount;
    else out += amount;
  }
  return { income: r2(income), out: r2(out), left: r2(income - out) };
}

/* ---------- paying the debts off ---------- */

/** The payday by which each kind of debt should be gone. */
export type Goals = Record<DebtKind, string>;

export interface PlanDebt {
  id: string;
  kind: 'loan' | 'car';
  /** Owed just before the first payday. */
  balance: number;
  rate: number;
  fee: number;
  /** What the family pays on top of the instalment every payday. Null when the plan may work it out. */
  extra: number | null;
}

export interface PlanInput {
  /** The first payday the plan covers. */
  from: string;
  /** Overdrawn amount the day before that payday, as a positive number. */
  overdraft: number;
  overdraftRate: number;
  debts: PlanDebt[];
  /** Money left after the budget for a pay month, instalments already counted as spent. */
  leftFor: (month: string) => number;
  /** The instalment the budget sets aside for a debt in a pay month. */
  instalmentFor: (debtId: string, month: string) => number;
  goals: Goals;
  months?: number;
}

export interface DebtStep {
  /** Owed just before payday. */
  before: number;
  paid: number;
  /** The part of it on top of the normal instalment. */
  extra: number;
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
  /** Which goals this plan misses. */
  late: Record<DebtKind, boolean>;
}

/** What the plan pays on top of the instalment of each loan that has no fixed extra, and from which payday on. */
interface Pace {
  start: number;
  extra: Record<string, number>;
}

function run(input: PlanInput, pace: Pace): Plan {
  const { overdraftRate, goals } = input;
  const horizon = input.months ?? 48;
  let od = Math.max(0, input.overdraft);
  /** Money in the bank rather than an overdraft at the start still counts. */
  let cushion = Math.max(0, -input.overdraft);
  const owed = new Map(input.debts.map((d) => [d.id, d.balance]));
  const closed: Record<string, string | null> = Object.fromEntries(
    input.debts.map((d) => [d.id, d.balance <= 0 ? input.from : null]),
  );
  /** Loans come before the car. */
  const inOrder = [...input.debts.filter((d) => d.kind === 'loan'), ...input.debts.filter((d) => d.kind === 'car')];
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
      steps[d.id] = { before, paid, extra: 0, interest: 0, after: 0 };
    }

    const odBefore = od;
    if (free < 0) {
      od = r2(od - free);
      free = 0;
    }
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
      steps[id].extra = r2(steps[id].extra + pay);
      free = r2(free - pay);
      return pay;
    };

    // 2. The extra payments. The overdraft gets its own interest first, so it never grows to pay a loan faster.
    let share = Math.max(0, r2(free - (od - od / (1 + overdraftRate / 12))));
    for (const d of inOrder) {
      const wanted = d.extra ?? (i >= pace.start && month <= goals.loan ? (pace.extra[d.id] ?? 0) : 0);
      share = r2(share - payOff(d.id, Math.min(wanted, share)));
    }

    // 3. Whatever is left stays in the bank and brings the overdraft down. Once that is closed, it goes to one debt at a time.
    for (const id of ['overdraft', ...inOrder.map((d) => d.id)]) payOff(id, free);
    if (od <= 0.005 && !overdraftClosed) overdraftClosed = month;
    if (od > 0.005) overdraftClosed = null;

    // 4. Interest until the next payday. The overdraft climbs back to its lowest point
    //    within days of payday, so charging interest on that point is slightly cautious.
    const odInterest = r2((od * overdraftRate) / 12);
    const overdraft: DebtStep = {
      before: odBefore,
      paid: r2(odBefore - od),
      extra: 0,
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
  const late = (payday: string | null, goal: string) => payday === null || payday > goal;
  const anyLate = (kind: 'loan' | 'car') => input.debts.some((d) => d.kind === kind && late(closed[d.id], goals[kind]));
  return {
    months,
    overdraftClosed,
    closed,
    allClosed: last && last.owed <= 0 ? last.month : null,
    late: { overdraft: late(overdraftClosed, goals.overdraft), loan: anyLate('loan'), car: anyLate('car') },
  };
}

/** The same extra amount every payday, from payday number `start` on, that has a loan gone on the last of these paydays. */
function levelExtra(input: PlanInput, debt: PlanDebt, paydays: string[], start: number): number {
  let owed = debt.balance;
  /** What one rand extra each payday has saved by then, with the interest on it. */
  let worth = 0;
  paydays.forEach((month, i) => {
    if (i > 0) {
      owed = owed * (1 + debt.rate / 12) + debt.fee;
      worth *= 1 + debt.rate / 12;
    }
    owed -= input.instalmentFor(debt.id, month);
    if (i >= start) worth += 1;
  });
  // A round amount is easier to pay by hand.
  return owed > 0 && worth > 0 ? Math.ceil(owed / worth / 50) * 50 : 0;
}

/** Missing the loans is worst, then the overdraft, then the car. */
const missed = ({ late }: Plan) => (late.loan ? 4 : 0) + (late.overdraft ? 2 : 0) + (late.car ? 1 : 0);
/** Lowest when the overdraft comes down by the same amount every month. */
const uneven = (plan: Plan) => plan.months.reduce((sum, m) => sum + m.overdraft.paid ** 2, 0);

/**
 * Shares the money that is left over the debts.
 *
 * A loan gets its instalment and the same extra amount every payday, just enough to be gone by its date. So does
 * anything with a fixed extra. The rest brings the overdraft down, as evenly as the months allow: when the first
 * paydays have less to give, the extra on the loan starts a little later. What comes free when a debt is gone goes to the next.
 */
export function makePlan(input: PlanInput): Plan {
  const loans = input.debts.filter((d) => d.kind === 'loan' && d.extra === null && d.balance > 0);
  const paydays: string[] = [];
  for (let month = input.from; month <= input.goals.loan && paydays.length < 120; month = nextMonth(month)) paydays.push(month);
  if (!loans.length || !paydays.length) return run(input, { start: 0, extra: {} });

  const extras = (start: number) => loans.map((d): [string, number] => [d.id, levelExtra(input, d, paydays, start)]);
  const best = paydays
    .slice(0, 4)
    .map((_, start) => run(input, { start, extra: Object.fromEntries(extras(start)) }))
    .reduce((a, b) => (missed(b) < missed(a) || (missed(b) === missed(a) && uneven(b) < uneven(a)) ? b : a));
  if (!best.late.loan && !best.late.overdraft) return best;

  const level = extras(0);
  const times = (n: number) => run(input, { start: 0, extra: Object.fromEntries(level.map(([id, extra]) => [id, Math.round((extra * n) / 10) * 10])) });
  let other: Plan | null = null;
  if (!best.late.loan) {
    // A smaller extra may still do: once the overdraft is closed, all its money goes to the loans.
    let [low, high] = [0, 1];
    for (let i = 0; i < 7; i++) {
      const mid = (low + high) / 2;
      if (times(mid).late.overdraft) high = mid;
      else low = mid;
    }
    other = times(low);
  } else {
    // A payday with too little money has to be made up for on the others.
    let [low, high] = [1, 64];
    if (!times(high).late.loan) {
      for (let i = 0; i < 12; i++) {
        const mid = Math.sqrt(low * high);
        if (times(mid).late.loan) low = mid;
        else high = mid;
      }
      other = times(high);
    }
  }
  return other && missed(other) < missed(best) ? other : best;
}

/** Whether the overdraft and every loan are gone by their dates. */
export const debtsOnTime = ({ late }: Plan) => !late.overdraft && !late.loan;

/** The largest amount for which `fits` still holds, to the rand. Null when nothing fits, not even zero. */
export function largest(fits: (amount: number) => boolean): number | null {
  if (!fits(0)) return null;
  let low = 0;
  let high = 1_000_000;
  if (fits(high)) return high;
  while (high - low > 1) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return Math.floor(low);
}

const KINDS: DebtKind[] = ['overdraft', 'loan', 'car'];

/**
 * The largest cost on one payday that makes no goal late that is on time without it.
 * Null when there is no such goal.
 */
export function roomOn(input: PlanInput, month: string): number | null {
  const { late } = makePlan(input);
  const there = (kind: DebtKind) => (kind === 'overdraft' ? input.overdraft > 0 : input.debts.some((d) => d.kind === kind && d.balance > 0));
  const kept = KINDS.filter((kind) => there(kind) && !late[kind] && input.goals[kind] >= month);
  if (!kept.length) return null;
  return largest((cost) => {
    const next = makePlan(month < input.from
      ? { ...input, overdraft: input.overdraft + cost * (1 + input.overdraftRate / 12) }
      : { ...input, leftFor: (m) => input.leftFor(m) - (m === month ? cost : 0) });
    return kept.every((kind) => !next.late[kind]);
  });
}

/**
 * Lowest extra monthly amount for which the plan is good enough.
 * Returns 0 when it already is, null when even a very large amount would not do it.
 */
export function extraNeeded(input: PlanInput, good: (plan: Plan) => boolean = debtsOnTime): number | null {
  const ok = (extra: number) => good(makePlan({ ...input, leftFor: (m) => input.leftFor(m) + extra }));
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
    // A whole pay month is charged as one twelfth of a year, part months by the day. What is paid on the way saves interest from that day on.
    const wholeMonth = at.endsWith('-25') && days >= 28;
    const interest = (amount: number, since: string) => amount * debt.rate * (wholeMonth ? daysBetween(since, payday) / days / 12 : daysBetween(since, payday) / 365);
    const midway = between(at, addDays(payday, -1)).reduce((sum, p) => sum + p.amount + interest(p.amount, p.on_date), 0);
    bal = r2(bal + interest(bal, at) + (days >= 15 ? debt.fee : 0) - midway);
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

/* ---------- the overdraft limit ---------- */

/** Breathing room between the lowest point of a month and the limit, so that a small slip does not bounce a debit order. */
export const ROOM = 1000;

/** The bank is asked so many days after payday, when both salaries are in. */
export const ASK_AFTER = 2;

/** The limit that fits a lowest point: a round amount, with about R1,000 of room. */
export function suggestedLimit(lowestPoint: number): number {
  if (lowestPoint <= 0.5) return 0;
  return Math.round((lowestPoint + ROOM) / 500) * 500;
}

export interface LimitStep {
  month: string;
  /** The day to ask the bank. */
  on: string;
  limit: number;
  /** How much lower that is than the one before. Null when nobody has filled in the limit of today. */
  less: number | null;
  /** The furthest the account goes down before the next payday. */
  low: number;
}

/** The new limit to ask for after each payday, until the overdraft is closed. A limit never goes back up. */
export function limitSteps(plan: Pick<Plan, 'months'>, now: number | null): LimitStep[] {
  const steps: LimitStep[] = [];
  let before = now;
  for (const { month, overdraft } of plan.months) {
    const fits = suggestedLimit(overdraft.after);
    const limit = before === null ? fits : Math.min(before, fits);
    steps.push({ month, on: addDays(month, ASK_AFTER), limit, less: before === null ? null : r2(before - limit), low: overdraft.after });
    before = limit;
    if (limit === 0) break;
  }
  return steps;
}
