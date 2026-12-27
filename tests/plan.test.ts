import { describe, expect, it } from 'vitest';
import { debtsOnTime, extraNeeded, limitSteps, makePlan, monthTotals, rollForward, roomOn, suggestedLimit, type PlanInput } from '../src/lib/plan.ts';
import { sampleData } from './sample.ts';

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  from: '2027-01-25',
  overdraft: 20000,
  overdraftRate: 0.24,
  debts: [
    { id: 'loan', kind: 'loan', balance: 9000, rate: 0.24, fee: 0, extra: null },
    { id: 'car', kind: 'car', balance: 40000, rate: 0.12, fee: 50, extra: null },
  ],
  leftFor: () => 6000,
  instalmentFor: (id) => (id === 'loan' ? 2000 : 4000),
  goals: { overdraft: '2027-07-25', loan: '2027-07-25', car: '2027-12-25' },
  ...over,
});
const bigLoan = (over: Partial<PlanInput> = {}) => input({ debts: [{ id: 'loan', kind: 'loan', balance: 20000, rate: 0.24, fee: 0, extra: null }], ...over });

describe('payoff plan', () => {
  it('uses every rand that is available, and no more', () => {
    for (const month of makePlan(input()).months) {
      const paid = month.overdraft.paid + Object.values(month.debts).reduce((sum, d) => sum + d.paid, 0);
      expect(paid + month.spare).toBeCloseTo(6000 + 2000 + 4000, 1);
    }
  });

  it('carries each balance into the next month', () => {
    const { months } = makePlan(input());
    for (let i = 1; i < months.length; i++) {
      expect(months[i].overdraft.before).toBe(months[i - 1].overdraft.after);
      expect(months[i].debts.car.before).toBe(months[i - 1].debts.car.after);
    }
  });

  it('works the first month out by hand', () => {
    const [m] = makePlan(input()).months;
    expect(m.overdraft).toEqual({ before: 20000, paid: 6000, extra: 0, interest: 280, after: 14280 });
    expect(m.debts.loan).toEqual({ before: 9000, paid: 2000, extra: 0, interest: 140, after: 7140 });
    expect(m.debts.car).toEqual({ before: 40000, paid: 4000, extra: 0, interest: 410, after: 36410 });
  });

  it('lets the overdraft grow when a month is short', () => {
    const [m] = makePlan(input({ leftFor: () => -500 })).months;
    expect(m.overdraft.paid).toBe(-500);
    expect(m.overdraft.after).toBeCloseTo(20500 * 1.02, 2);
  });

  it('gives a big loan just enough extra to make the date, with both falling every month', () => {
    const plan = makePlan(input({ debts: [{ id: 'loan', kind: 'loan', balance: 38000, rate: 0.24, fee: 0, extra: null }] }));
    expect(plan.closed.loan! <= '2027-07-25').toBe(true);
    expect(plan.months[0].debts.loan.paid).toBeGreaterThan(2000);
    const upToJuly = plan.months.filter((m) => m.month < '2027-07-25');
    for (const m of upToJuly) {
      if (m.overdraft.before > 0) expect(m.overdraft.after).toBeLessThan(m.overdraft.before);
      if (m.debts.loan.before > 0) expect(m.debts.loan.after).toBeLessThan(m.debts.loan.before);
    }
  });

  it('asks for the same extra on a loan every payday, and no more than its date needs', () => {
    const plan = makePlan(bigLoan());
    const open = plan.months.filter((m) => m.overdraft.after > 0);
    // R20,000 in seven payments at 2% a month is R3,029.65 each: the instalment and R1,050, rounded up.
    expect(open.map((m) => m.debts.loan.extra)).toEqual([1050, 1050, 1050, 1050]);
    // Everything else goes to the overdraft, and once that is closed the loan gets all of it.
    expect(open.map((m) => m.overdraft.paid)).toEqual([4950, 4950, 4950, 4950]);
    expect(plan.months[4].month).toBe(plan.overdraftClosed);
    expect(plan.months[4].debts.loan.extra).toBeGreaterThan(1050);
    expect(plan.closed.loan! <= '2027-07-25').toBe(true);
  });

  it('starts that extra a payday later when the first one has less to give', () => {
    const plan = makePlan(bigLoan({ leftFor: (month) => (month === '2027-01-25' ? 1500 : 6000) }));
    expect(plan.months.slice(0, 3).map((m) => m.debts.loan.extra)).toEqual([0, 1250, 1250]);
    expect(plan.months.slice(0, 3).map((m) => m.overdraft.paid)).toEqual([1500, 4750, 4750]);
    expect(plan.late).toEqual({ overdraft: false, loan: false, car: false });
  });

  it('pays the extra someone chose from the first payday on, and the rest once the overdraft is gone', () => {
    const { months, overdraftClosed } = makePlan(input({ debts: input().debts.map((d) => (d.id === 'car' ? { ...d, extra: 500 } : d)) }));
    const before = months.filter((m) => m.month < overdraftClosed!);
    expect(before.length).toBeGreaterThan(2);
    expect(before.every((m) => m.debts.car.paid === 4500 && m.debts.car.extra === 500)).toBe(true);
    expect(months.find((m) => m.month > overdraftClosed!)!.debts.car.extra).toBeGreaterThan(500);
  });

  it('never lets the overdraft grow to pay something extra', () => {
    const [m] = makePlan(input({ leftFor: () => 600, debts: input().debts.map((d) => ({ ...d, extra: 1000 })) })).months;
    // R392 of the R600 is the interest that comes on the overdraft. Only the rest can be extra.
    expect(m.debts.loan.extra).toBeCloseTo(600 - 392.16, 2);
    expect(m.debts.car.extra).toBe(0);
    expect(m.overdraft.after).toBeCloseTo(20000, 1);
  });

  it('says which goals it misses, each by its own date', () => {
    const late = (goals: Partial<PlanInput['goals']>) => makePlan(input({ goals: { ...input().goals, ...goals } })).late;
    expect(late({})).toEqual({ overdraft: false, loan: false, car: false });
    expect(late({ overdraft: '2027-02-25' })).toEqual({ overdraft: true, loan: false, car: false });
    expect(late({ car: '2027-03-25' })).toEqual({ overdraft: false, loan: false, car: true });
    expect(late({ loan: '2027-01-25' }).loan).toBe(true);
  });

  it('finds the smallest extra that makes the date', () => {
    const tight = input({ leftFor: () => 2000 });
    const extra = extraNeeded(tight)!;
    expect(extra).toBeGreaterThan(0);
    expect(debtsOnTime(makePlan({ ...tight, leftFor: () => 2000 + extra }))).toBe(true);
    expect(debtsOnTime(makePlan({ ...tight, leftFor: () => 2000 + extra - 3 }))).toBe(false);
    expect(extraNeeded(input())).toBe(0);
  });

  it('finds the largest cost that makes nothing late, on the payday it falls on', () => {
    const plan = input();
    const withCost = (cost: number) => makePlan({ ...plan, leftFor: (m) => 6000 - (m === '2027-03-25' ? cost : 0) }).late;
    const room = roomOn(plan, '2027-03-25')!;
    expect(room).toBeGreaterThan(0);
    expect(Object.values(withCost(room))).toEqual([false, false, false]);
    expect(Object.values(withCost(room + 5))).toContain(true);
    // A goal that is late without it does not count, and a payday after the last goal has none to touch.
    expect(roomOn(input({ goals: { ...plan.goals, overdraft: '2027-02-25' } }), '2027-03-25')).toBeGreaterThan(0);
    expect(roomOn(plan, '2028-01-25')).toBeNull();
  });

  it('counts money in the bank at the start', () => {
    const plan = makePlan(input({ overdraft: -1000 }));
    expect(plan.overdraftClosed).toBe('2027-01-25');
    expect(plan.months[0].debts.loan.paid).toBe(9000);
  });
});

describe('the budget', () => {
  it('adds up, with a one-month change', () => {
    const { lines } = sampleData();
    expect(monthTotals(lines, '2027-01-25', [])).toEqual({ income: 30000, out: 24000, left: 6000 });
    expect(monthTotals(lines, '2027-01-25', [{ line_id: 'food', month: '2027-01-25', amount: 5000 }]).left).toBe(7000);
    expect(monthTotals(lines, '2027-02-25', [{ line_id: 'food', month: '2027-01-25', amount: 5000 }]).left).toBe(6000);
  });
});

describe('moving a balance forward', () => {
  const loan = { balance: 10000, balance_on: '2027-01-25', rate: 0.12, fee: 50 };

  it('adds interest and assumes the instalment was paid', () => {
    expect(rollForward(loan, '2027-02-25', () => 1000)).toBe(10150);
    expect(rollForward(loan, '2027-03-25', () => 1000)).toBe(9291.5);
  });

  it('uses a payment that was recorded instead of the instalment', () => {
    const paid = [{ on_date: '2027-02-25', amount: 3000 }];
    expect(rollForward(loan, '2027-03-25', () => 1000, paid)).toBe(7271.5);
    // A debit order one day late still counts as February's instalment.
    const late = rollForward(loan, '2027-03-25', () => 1000, [{ on_date: '2027-02-26', amount: 1000 }]);
    expect(late).toBeCloseTo(10150 * 1.01 + 50 - 1000 * (1 + (0.01 * 27) / 28), 1);
  });

  it('stops at nothing owed', () => {
    expect(rollForward({ ...loan, balance: 500 }, '2027-04-25', () => 1000)).toBe(0);
    expect(rollForward({ ...loan, balance: null }, '2027-04-25', () => 1000)).toBe(0);
  });
});

describe('overdraft limit', () => {
  it('is a round amount with about R1,000 of room', () => {
    expect(suggestedLimit(0)).toBe(0);
    for (const low of [1, 480, 3362, 11508, 19514, 27379, 35108]) {
      const limit = suggestedLimit(low);
      expect(limit % 500).toBe(0);
      expect(limit - low).toBeGreaterThanOrEqual(750);
      expect(limit - low).toBeLessThanOrEqual(1250);
    }
  });

  it('comes down after every payday, two days later, until it can be closed', () => {
    const steps = limitSteps(makePlan(input()), 22000);
    expect(steps.map((s) => s.limit)).toEqual([15500, 9500, 3500, 0]);
    expect(steps.map((s) => s.less)).toEqual([6500, 6000, 6000, 3500]);
    expect(steps.map((s) => s.on)).toEqual(['2027-01-27', '2027-02-27', '2027-03-27', '2027-04-27']);
    expect(steps.every((s) => s.limit >= s.low)).toBe(true);
  });

  it('never goes back up, and says nothing about a limit that nobody filled in', () => {
    // March is short, so the account goes deeper than the limit of February would leave room for.
    const plan = makePlan(input({ leftFor: (m) => (m === '2027-03-25' ? -3000 : 3000) }));
    const limits = limitSteps(plan, 22000).map((s) => s.limit);
    expect(limits).toEqual([...limits].sort((a, b) => b - a));
    expect(limitSteps(plan, 22000)[2].less).toBe(0);
    expect(limitSteps(plan, null)[0].less).toBeNull();
  });
});
