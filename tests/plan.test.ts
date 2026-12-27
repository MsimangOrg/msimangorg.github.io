import { describe, expect, it } from 'vitest';
import { extraNeeded, makePlan, monthTotals, mostLoanOnTime, rollForward, suggestedLimit, type PlanInput } from '../src/lib/plan.ts';
import { sampleData } from './sample.ts';

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  from: '2027-01-25',
  overdraft: 20000,
  overdraftRate: 0.24,
  debts: [
    { id: 'loan', kind: 'loan', balance: 9000, rate: 0.24, fee: 0 },
    { id: 'car', kind: 'car', balance: 40000, rate: 0.12, fee: 50 },
  ],
  leftFor: () => 6000,
  instalmentFor: (id) => (id === 'loan' ? 2000 : 4000),
  loansBy: '2027-07-25',
  ...over,
});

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
    expect(m.overdraft).toEqual({ before: 20000, paid: 6000, interest: 280, after: 14280 });
    expect(m.debts.loan).toEqual({ before: 9000, paid: 2000, interest: 140, after: 7140 });
    expect(m.debts.car).toEqual({ before: 40000, paid: 4000, interest: 410, after: 36410 });
  });

  it('lets the overdraft grow when a month is short', () => {
    const [m] = makePlan(input({ leftFor: () => -500 })).months;
    expect(m.overdraft.paid).toBe(-500);
    expect(m.overdraft.after).toBeCloseTo(20500 * 1.02, 2);
  });

  it('gives a big loan just enough extra to make the date, with both falling every month', () => {
    const plan = makePlan(input({ debts: [{ id: 'loan', kind: 'loan', balance: 38000, rate: 0.24, fee: 0 }] }));
    expect(plan.closed.loan! <= '2027-07-25').toBe(true);
    expect(plan.months[0].debts.loan.paid).toBeGreaterThan(2000);
    const upToJuly = plan.months.filter((m) => m.month < '2027-07-25');
    for (const m of upToJuly) {
      if (m.overdraft.before > 0) expect(m.overdraft.after).toBeLessThan(m.overdraft.before);
      if (m.debts.loan.before > 0) expect(m.debts.loan.after).toBeLessThan(m.debts.loan.before);
    }
  });

  it('finds the largest loan that still fits', () => {
    const most = mostLoanOnTime(input(), 'loan');
    const withLoan = (balance: number) => makePlan(input({ debts: input().debts.map((d) => (d.id === 'loan' ? { ...d, balance } : d)) }));
    expect(withLoan(most).onTime).toBe(true);
    expect(withLoan(most + 5).onTime).toBe(false);
  });

  it('finds the smallest extra that makes the date', () => {
    const tight = input({ leftFor: () => 2000 });
    const extra = extraNeeded(tight)!;
    expect(extra).toBeGreaterThan(0);
    expect(makePlan({ ...tight, leftFor: () => 2000 + extra }).onTime).toBe(true);
    expect(makePlan({ ...tight, leftFor: () => 2000 + extra - 3 }).onTime).toBe(false);
    expect(extraNeeded(input())).toBe(0);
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
    expect(late).toBeCloseTo(10150 * 1.01 + 50 - 1000, 1);
  });

  it('stops at nothing owed', () => {
    expect(rollForward({ ...loan, balance: 500 }, '2027-04-25', () => 1000)).toBe(0);
    expect(rollForward({ ...loan, balance: null }, '2027-04-25', () => 1000)).toBe(0);
  });
});

describe('overdraft limit', () => {
  it('leaves R500 to R1,000 of room', () => {
    expect(suggestedLimit(0)).toBe(0);
    for (const low of [1, 480, 3362, 11508, 19514, 27379, 35108]) {
      const room = suggestedLimit(low) - low;
      expect(room).toBeGreaterThanOrEqual(500);
      expect(room).toBeLessThan(1000);
    }
  });
});
