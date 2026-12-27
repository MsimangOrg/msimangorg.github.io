import { describe, expect, it } from 'vitest';
import { goalsOf, newlyLate, shareOf, type Goal } from '../src/lib/goals.ts';
import { checkGoal, goesIn, valuesOf, worthOf } from '../src/lib/invest.ts';
import { outlook } from '../src/lib/outlook.ts';
import type { Data, Investment } from '../src/lib/types.ts';
import { investment, line, sampleData, txn, worth } from './sample.ts';

const TODAY = '2027-01-28';

/** The sample family, with R1,000 a month from FNB into a fund that holds R5,000. */
function saver(over: Partial<Investment> = {}): Data {
  const base = sampleData();
  return {
    ...base,
    lines: base.lines.map((l) => (l.id === 'save' ? { ...l, investment_id: 'fund' } : l)),
    investments: [investment({ id: 'fund', name: 'Fund', ...over })],
    investmentValues: [worth('fund', '2027-01-20', 5000)],
  };
}
const fundOf = (data: Data) => data.investments[0];
const viewOf = (data: Data) => outlook(data, TODAY);

describe('what an investment is worth', () => {
  it('is the last amount someone read off, and what went in after it', () => {
    const data = saver();
    data.investmentValues.push(worth('fund', '2027-01-05', 9999));
    data.txns.push(txn('FNB', '2027-01-19', -700, 'save'), txn('FNB', '2027-01-26', -1000, 'save'), txn('FNB', '2027-01-27', 200, 'save'), txn('FNB', '2027-01-27', -50, 'rent'));
    expect(worthOf(data, 'fund')).toMatchObject({ amount: 5800, since: 800, from: { amount: 5000 } });
  });

  it('counts a payment of the same day only when it came later', () => {
    const data = saver();
    data.investmentValues = [worth('fund', '2027-01-26', 5000, '2027-01-26T09:00:00Z')];
    data.txns = [
      txn('FNB', '2027-01-26', -100, 'save', { created_at: '2027-01-26T08:00:00Z' }),
      txn('FNB', '2027-01-26', -300, 'save', { created_at: '2027-01-26T10:00:00Z' }),
    ];
    expect(worthOf(data, 'fund').amount).toBe(5300);
  });

  it('keeps the money of a line that is no longer in the budget', () => {
    const data = saver();
    data.investmentValues = [];
    data.txns.push(txn('FNB', '2027-01-26', -1000, 'save'));
    data.lines.find((l) => l.id === 'save')!.archived = true;
    expect(worthOf(data, 'fund')).toEqual({ amount: 1000, from: null, since: 1000 });
  });
});

describe('what it can come to', () => {
  it('adds what goes in every payday, and what is still to go in this month', () => {
    const data = saver();
    expect(valuesOf(data, viewOf(data), fundOf(data), 2)).toEqual([
      { month: '2027-02-25', amount: 7000, own: 7000 },
      { month: '2027-03-25', amount: 8000, own: 8000 },
    ]);
    data.txns.push(txn('FNB', '2027-01-26', -1000, 'save'));
    expect(valuesOf(data, viewOf(data), fundOf(data), 1)[0].amount).toBe(7000);
  });

  it('grows by a twelfth of the yearly growth each month', () => {
    const data = saver({ growth: 0.12 });
    const [feb, mar] = valuesOf(data, viewOf(data), fundOf(data), 2);
    expect(feb).toEqual({ month: '2027-02-25', amount: 6000 * 1.01 + 1000, own: 7000 });
    expect(mar.amount).toBeCloseTo((6000 * 1.01 + 1000) * 1.01 + 1000, 2);
  });

  it('puts in more once every debt is gone, and not a payday sooner', () => {
    const data = saver({ later: 4000 });
    const view = viewOf(data);
    expect(view.plan!.allClosed).toBe('2027-06-25');
    expect(['2027-06-25', '2027-07-25'].map((m) => goesIn(data, view, fundOf(data), m))).toEqual([1000, 5000]);
    // While nobody knows how much one of the loans is, nobody knows when that will be.
    data.debts[1].balance = null;
    expect(goesIn(data, viewOf(data), fundOf(data), '2027-12-25')).toBe(1000);
  });
});

describe('a savings goal', () => {
  const check = (over: Partial<Investment>) => {
    const data = saver(over);
    return checkGoal(data, viewOf(data), fundOf(data));
  };

  it('is reached on the first payday with enough in it', () => {
    expect(check({})).toBeNull();
    expect(check({ goal: 8000 })).toEqual({ expected: null, reached: '2027-03-25', done: false, late: false, short: null });
    expect(check({ goal: 8000, goal_by: '2027-04-25' })).toMatchObject({ expected: 9000, reached: '2027-03-25', late: false, short: null });
    expect(check({ goal: 5000 })).toMatchObject({ done: true, reached: '2027-01-25' });
  });

  it('says how much more every payday would make its date', () => {
    // Three paydays bring it to R9,000, and R12,000 needs R1,000 more on each of them.
    expect(check({ goal: 12000, goal_by: '2027-04-25' })).toMatchObject({ expected: 9000, reached: '2027-07-25', late: true, short: 1000 });
    expect(check({ goal: 12000, goal_by: '2027-01-25' })).toMatchObject({ late: true, short: null });
  });

  it('may never be reached', () => {
    const data = saver({ goal: 6000, goal_by: '2027-12-25' });
    data.lines.find((l) => l.id === 'save')!.amount = 0;
    expect(checkGoal(data, viewOf(data), fundOf(data))).toMatchObject({ reached: null, late: true, short: 91 });
  });
});

describe('the goals together', () => {
  const family = (over: Partial<Investment> = {}) => {
    const data = saver({ goal: 9000, goal_by: '2027-04-25', ...over });
    Object.assign(data.household, { overdraft_by: '2027-06-25', loans_by: '2027-07-25', car_by: '2027-08-25' });
    Object.assign(data.debts[0], { credit_limit: 30000, began: 40000 });
    Object.assign(data.debts[1], { began: 12000 });
    Object.assign(data.debts[2], { began: 50000 });
    return data;
  };
  const goals = (data: Data) => goalsOf(data, viewOf(data));

  it('come in the order of their dates, with where they started and where they are', () => {
    expect(goals(family()).map(({ key, name, by, on, began, now, end, late }) => ({ key, name, by, on, began, now, end, late }))).toEqual([
      { key: 'fund', name: 'Fund full', by: '2027-04-25', on: '2027-04-25', began: 0, now: 5000, end: 9000, late: false },
      { key: 'overdraft', name: 'od closed', by: '2027-06-25', on: '2027-04-25', began: 40000, now: 30000, end: 0, late: false },
      { key: 'loan', name: 'loan paid off', by: '2027-07-25', on: '2027-04-25', began: 12000, now: 9000, end: 0, late: false },
      { key: 'car', name: 'car paid off', by: '2027-08-25', on: '2027-06-25', began: 50000, now: 40000, end: 0, late: false },
    ]);
  });

  it('show how far they are, from nothing to all of it', () => {
    expect(goals(family()).map((g) => Math.round(shareOf(g) * 100))).toEqual([56, 25, 25, 20]);
    const share = (over: Partial<Goal>) => shareOf({ ...goals(family())[1], ...over } as Goal);
    expect([share({ now: 45000 }), share({ began: 0, now: 0 }), share({ done: true })]).toEqual([0, 0, 1]);
  });

  it('are done when nothing is owed, and unknown while an amount is missing', () => {
    const data = family();
    data.debts[2].balance = 0;
    data.debts[1].balance = null;
    const byKey = Object.fromEntries(goals(data).map((g) => [g.key, g]));
    expect(byKey.car).toMatchObject({ done: true, late: false });
    expect(byKey.loan).toMatchObject({ unknown: true, done: false, late: false });
  });

  it('have one name for more than one loan', () => {
    const data = family();
    data.debts.push({ ...data.debts[1], id: 'store', name: 'store card', balance: 500, began: 1000 });
    expect(goals(data).find((g) => g.key === 'loan')).toMatchObject({ name: 'Every loan paid off', now: 9500, began: 13000 });
  });

  it('tell which ones a change makes late', () => {
    const before = family();
    const after = { ...before, lines: [...before.lines, line({ id: 'school', grp: 'home', slot: 'other', amount: 5000, account: 'FNB' })] };
    const late = newlyLate(goals(before), goals(after)).map((g) => g.key);
    expect(late).toContain('overdraft');
    expect(late).not.toContain('fund');
    expect(newlyLate(goals(after), goals(after))).toEqual([]);
  });
});
