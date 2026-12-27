import { describe, expect, it } from 'vitest';
import { applyChange, blankLine, dropLine, saveLine, type Change } from '../src/data/changes.ts';
import { monthName, monthSpan } from '../src/lib/dates.ts';
import { stepsIn } from '../src/lib/invest.ts';
import { inWords, shareWords } from '../src/lib/labels.ts';
import { accountsOf, daysOf, earlyStarts, linesOn, neededFor, usedOn } from '../src/lib/month.ts';
import { outlook } from '../src/lib/outlook.ts';
import { inBudget, monthTotals, plannedFor, shareOf } from '../src/lib/plan.ts';
import type { Data } from '../src/lib/types.ts';
import { investment, sampleData, txn } from './sample.ts';

const [DEC, JAN, FEB, MAR, APR, MAY] = ['2026-12-25', '2027-01-25', '2027-02-25', '2027-03-25', '2027-04-25', '2027-05-25'];
const after = (data: Data, changes: Change[]) => changes.reduce(applyChange, data);
const lineOf = (data: Data, id: string) => data.lines.find((l) => l.id === id)!;
const planned = (data: Data, id: string, months = [DEC, JAN, FEB, MAR, APR]) => months.map((m) => plannedFor(lineOf(data, id), m, data.monthLines));
const out = (data: Data, month: string) => monthTotals(data.lines, month, data.monthLines).out;
const pets = (data: Data) => ({ ...blankLine(data, 'pets', 'daily', 'FNB'), name: 'Pets' });

describe('changing what something costs', () => {
  it('for one month leaves every other month as it was', () => {
    const data = sampleData();
    const next = after(data, saveLine(data, lineOf(data, 'food'), 5000, FEB, 'month'));
    expect(planned(next, 'food')).toEqual([6000, 6000, 5000, 6000, 6000]);
    expect([JAN, FEB, MAR].map((m) => out(data, m) - out(next, m))).toEqual([0, 1000, 0]);
    // Back to the normal amount leaves nothing behind.
    expect(after(next, saveLine(next, lineOf(next, 'food'), 6000, FEB, 'month')).monthLines).toEqual([]);
  });

  it('from a month on keeps what was before it, and a month with an amount of its own', () => {
    const data = sampleData({ monthLines: [{ line_id: 'food', month: APR, amount: 7000 }] });
    const next = after(data, saveLine(data, lineOf(data, 'food'), 5000, FEB, 'every'));
    expect(planned(next, 'food', [DEC, JAN, FEB, MAR, APR, MAY])).toEqual([6000, 6000, 5000, 5000, 7000, 5000]);
  });
});

describe('a new item', () => {
  it('for one month is in no other month', () => {
    const data = sampleData();
    const next = after(data, saveLine(data, pets(data), 300, FEB, 'month'));
    expect(planned(next, 'pets')).toEqual([0, 0, 300, 0, 0]);
    expect([JAN, FEB, MAR].map((m) => inBudget(lineOf(next, 'pets'), m, next.monthLines))).toEqual([false, true, false]);
    expect([JAN, FEB, MAR].map((m) => out(next, m) - out(data, m))).toEqual([0, 300, 0]);
    // It can still become one for every month from a later one on.
    const stays = after(next, saveLine(next, lineOf(next, 'pets'), 250, APR, 'every'));
    expect(planned(stays, 'pets', [DEC, JAN, FEB, MAR, APR, MAY])).toEqual([0, 0, 300, 0, 250, 250]);
  });

  it('from a month on was not there before it', () => {
    const data = sampleData();
    const next = after(data, saveLine(data, pets(data), 300, FEB, 'every'));
    expect(planned(next, 'pets')).toEqual([0, 0, 300, 300, 300]);
    expect(lineOf(next, 'pets')).toMatchObject({ archived: false, track: 'spend', sort: 1 });
  });
});

describe('taking an item out', () => {
  it('of one month keeps it in the others', () => {
    const data = sampleData();
    const next = after(data, dropLine(data, lineOf(data, 'food'), FEB, 'month'));
    expect(planned(next, 'food')).toEqual([6000, 6000, 0, 6000, 6000]);
  });

  it('from a month on keeps what the months before it looked like', () => {
    const data = sampleData({ monthLines: [{ line_id: 'food', month: JAN, amount: 6500 }, { line_id: 'food', month: APR, amount: 7000 }] });
    const next = after(data, dropLine(data, lineOf(data, 'food'), FEB, 'every'));
    expect(planned(next, 'food')).toEqual([6000, 6500, 0, 0, 0]);
    expect([DEC, JAN, FEB, APR].map((m) => inBudget(lineOf(next, 'food'), m, next.monthLines))).toEqual([true, true, false, false]);
    expect([DEC, JAN].map((m) => out(next, m))).toEqual([DEC, JAN].map((m) => out(data, m)));
    // And it can come back later, with the gap still there.
    const back = after(next, saveLine(next, lineOf(next, 'food'), 5500, APR, 'every'));
    expect(planned(back, 'food', [DEC, JAN, FEB, MAR, APR, MAY])).toEqual([6000, 6500, 0, 0, 5500, 5500]);
  });

  it('takes an item for one month away without a trace', () => {
    const data = sampleData();
    const once = after(data, saveLine(data, pets(data), 300, FEB, 'month'));
    for (const span of ['month', 'every'] as const) expect(after(once, dropLine(once, lineOf(once, 'pets'), FEB, span)).monthLines).toEqual([]);
  });
});

describe('the share of a part of the budget', () => {
  it('is measured by the money that comes in', () => {
    const share = shareOf(9000, { income: 30000, out: 24000, left: 6000 })!;
    expect(share).toEqual({ part: 0.3, of: 'income' });
    expect(shareWords(share)).toBe('30% of the money in');
  });

  it('is measured by everything planned when more goes out than comes in', () => {
    expect(shareWords(shareOf(9000, { income: 0, out: 12000, left: -12000 })!)).toBe('75% of everything planned');
    expect(shareOf(0, { income: 0, out: 0, left: 0 })).toBeNull();
  });

  it('never calls something nothing', () => {
    const totals = { income: 30000, out: 24000, left: 6000 };
    expect(shareWords(shareOf(100, totals)!)).toBe('less than 1% of the money in');
    expect(shareWords(shareOf(0, totals)!)).toBe('0% of the money in');
  });
});

describe('the payments of a pay month', () => {
  it('can belong to what was in the budget on that day', () => {
    const data = sampleData();
    const next = after(data, dropLine(data, lineOf(data, 'fuel'), FEB, 'every'));
    const has = (day: string) => linesOn(next)(day, 'Capitec').some((l) => l.id === 'fuel');
    expect(['2027-01-26', '2027-02-24', '2027-02-25'].map(has)).toEqual([true, true, false]);
    // An early salary starts the new month, and its budget, on that day.
    const early = { ...next, txns: [txn('Capitec', '2027-02-22', 10000, 'pay2')] };
    expect(['2027-02-21', '2027-02-22'].map((day) => linesOn(early)(day, 'Capitec').some((l) => l.id === 'fuel'))).toEqual([true, false]);
  });

  it('are added up for each item', () => {
    const used = usedOn([txn('Capitec', JAN, -300, 'food'), txn('Capitec', JAN, 50, 'food'), txn('FNB', JAN, -10)]);
    expect([...used]).toEqual([['food', -250]]);
  });

  it('run from the first salary to the day before the next one, but never past today', () => {
    const data = sampleData();
    const days = (over: Partial<Data>, today: string, month = JAN) => {
      const next = { ...data, ...over };
      return daysOf(month, accountsOf(next), earlyStarts(next), today);
    };
    expect(days({}, '2027-04-02')).toEqual({ from: '2027-01-25', to: '2027-02-24' });
    expect(days({}, '2027-02-03')).toEqual({ from: '2027-01-25', to: '2027-02-03' });
    // One salary came early. The other account is still in the old month until the 24th.
    const txns = [txn('FNB', '2027-01-22', 20000, 'pay1'), txn('FNB', '2027-02-23', 20000, 'pay1')];
    expect(days({ txns }, '2027-04-02')).toEqual({ from: '2027-01-22', to: '2027-02-24' });
    // What has to be read from the database starts early enough for the earliest salary.
    expect(neededFor(JAN)).toBe('2027-01-13');
  });
});

describe('the name of a month', () => {
  it('leaves the year out where it is clear', () => {
    expect([monthName(JAN), monthName(JAN, MAR), monthName(DEC, JAN)]).toEqual(['January 2027', 'January', 'December 2026']);
    expect(monthSpan(JAN, JAN)).toBe('January 2027');
    expect([monthSpan(JAN, MAR), monthSpan(JAN, MAR, FEB), monthSpan(DEC, FEB, DEC)]).toEqual(['January to March 2027', 'January to March', 'December to February 2027']);
    expect(monthSpan(DEC, FEB)).toBe('December 2026 to February 2027');
  });
});

describe('when saving starts', () => {
  const TODAY = '2027-01-28';
  const saver = (later = 0, monthLines: Data['monthLines'] = []): Data => {
    const base = sampleData({ monthLines, investments: [investment({ id: 'fund', later })] });
    return { ...base, lines: base.lines.map((l) => (l.id === 'save' ? { ...l, investment_id: 'fund' } : l)) };
  };
  const steps = (data: Data) => stepsIn(data, outlook(data, TODAY), data.investments);
  const words = (data: Data) => inWords(steps(data), FEB);

  it('is told from this month on, until the debts are gone', () => {
    expect(steps(saver())).toEqual([{ from: JAN, amount: 1000 }]);
    expect(steps(saver(4000))).toEqual([{ from: JAN, amount: 1000 }, { from: '2027-07-25', amount: 5000 }]);
    expect(words(saver(4000))).toBe('R1,000 goes in every payday.');
  });

  it('says when the first money goes in', () => {
    const none = (...months: string[]) => saver(0, months.map((month) => ({ line_id: 'save', month, amount: 0 })));
    expect(steps(none(JAN))).toEqual([{ from: JAN, amount: 0 }, { from: FEB, amount: 1000 }]);
    expect(words(none(JAN))).toBe('R1,000 goes in every payday, starting on 25 February 2027.');
    expect(words(none(JAN, FEB, MAR))).toBe('R1,000 goes in every payday, starting on 25 April 2027.');
  });

  it('does not promise what is not in the budget', () => {
    const data = saver();
    expect(words({ ...data, lines: data.lines.filter((l) => l.id !== 'save') })).toBe('Nothing goes in yet.');
  });
});
