import { describe, expect, it } from 'vitest';
import { applyChange, dropLine, normalFrom, saveLine, type Change } from '../src/data/changes.ts';
import { addDays, daysBetween, daysWords, isPayMonth } from '../src/lib/dates.ts';
import { cameBefore, earlyMonth, earlyPay, earlyStarts, leftIn, monthStatus, withEarlySalaries } from '../src/lib/month.ts';
import { billsOf, forDebts, isOpen, nextOpen, opensOn, outlook } from '../src/lib/outlook.ts';
import { OVERDRAFT_INTEREST, monthTotals, plannedFor } from '../src/lib/plan.ts';
import type { Data } from '../src/lib/types.ts';
import { balance, line, sampleData, txn } from './sample.ts';

/* Whether the screens tell one story: what the Budget holds is what Now counts with, and what the plan starts from. */

const [DEC, JAN, FEB, MAR, APR] = ['2026-12-25', '2027-01-25', '2027-02-25', '2027-03-25', '2027-04-25'];
const after = (data: Data, changes: Change[]) => changes.reduce(applyChange, data);
const lineOf = (data: Data, id: string) => data.lines.find((l) => l.id === id)!;
const statusOf = (data: Data, id: string, month: string, today: string) => monthStatus(data, month, today).lines.find((s) => s.line.id === id)!;

describe('when a pay month opens', () => {
  it('knows what the name of a pay month looks like', () => {
    expect([JAN, '2027-01-24', '2027-13-25', 'next', ''].map(isPayMonth)).toEqual([true, false, false, false, false]);
  });

  it('opens the next one five days before its payday, and no other', () => {
    const data = sampleData();
    expect(opensOn(FEB)).toBe('2027-02-20');
    const early = outlook(data, '2027-02-19');
    expect([early.month, early.from, nextOpen(early, '2027-02-19')]).toEqual([JAN, FEB, null]);
    expect([DEC, JAN, FEB, MAR].map((m) => isOpen(early, m, '2027-02-19'))).toEqual([true, true, false, false]);
    const open = outlook(data, '2027-02-20');
    expect(nextOpen(open, '2027-02-20')).toBe(FEB);
    expect([DEC, JAN, FEB, MAR].map((m) => isOpen(open, m, '2027-02-20'))).toEqual([true, true, true, false]);
  });

  it('has moved on once a salary landed early', () => {
    const data = sampleData({ txns: [txn('Capitec', '2027-02-22', 10000, 'pay2')] });
    const view = outlook(data, '2027-02-22');
    expect([view.month, view.from, nextOpen(view, '2027-02-22')]).toEqual([FEB, MAR, null]);
    expect([JAN, FEB, MAR].map((m) => isOpen(view, m, '2027-02-22'))).toEqual([true, true, false]);
  });
});

describe('what is still to pay', () => {
  const household = (txns = [] as ReturnType<typeof txn>[]) => {
    const data = sampleData({ txns });
    data.lines.push(line({ id: 'fibre', grp: 'home', slot: 'fibre', amount: 600, account: 'FNB', due_day: 1 }));
    lineOf(data, 'save').due_day = 25;
    return data;
  };
  const bills = (data: Data, today: string) => billsOf(data, outlook(data, today), today);
  const ids = (list: { status: { line: { id: string } } }[]) => list.map((b) => b.status.line.id);

  it('lists the bills in the order they go off, without the money that comes in', () => {
    const { open, paid, toPay } = bills(household(), '2027-01-25');
    expect(ids(open)).toEqual(['save', 'rent', 'fibre', 'loanpay', 'carpay']);
    expect(open.map((b) => b.due)).toEqual(['2027-01-25', '2027-01-26', '2027-02-01', null, null]);
    expect(paid).toEqual([]);
    expect(toPay).toBe(1000 + 9000 + 600 + 2000 + 4000);
  });

  it('moves a bill to the paid ones once its payment is recorded, with the day it was paid', () => {
    const data = household([txn('FNB', '2027-01-27', -9000, 'rent'), txn('FNB', '2027-01-26', -200, 'fibre')]);
    const { open, paid, toPay } = bills(data, '2027-01-28');
    expect(ids(open)).toEqual(['save', 'fibre', 'loanpay', 'carpay']);
    expect(ids(paid)).toEqual(['rent']);
    expect(paid[0]).toMatchObject({ paidOn: '2027-01-27', late: false });
    // A part payment leaves the rest open.
    expect(open[1].status).toMatchObject({ used: 200, left: 400, done: false });
    expect(toPay).toBe(1000 + 400 + 2000 + 4000);
  });

  it('calls a bill late two days after its day, never one that is paid', () => {
    const data = household([txn('FNB', '2027-01-26', -9000, 'rent')]);
    expect(bills(data, '2027-01-26').open[0]).toMatchObject({ due: '2027-01-25', late: false });
    const later = bills(data, '2027-01-28');
    expect(later.open[0]).toMatchObject({ due: '2027-01-25', late: true });
    expect(later.paid[0].late).toBe(false);
  });

  it('adds up to the same figure as the bills in what is left on the last day', () => {
    const data = household([txn('FNB', '2027-01-27', -9000, 'rent'), txn('FNB', '2027-01-26', -200, 'fibre')]);
    data.debts[0].credit_limit = 25000;
    const view = outlook(data, '2027-01-28');
    expect(view.status.sum!.bills).toBe(billsOf(data, view, '2027-01-28').toPay);
    expect(view.status.sum!.interest).toBe(view.status.interestToCome);
  });
});

describe('a first month whose salaries came in before it began', () => {
  // Both salaries land in mid December. Rent, the car and the loan are paid from them before the 25th, so December plans nothing for those.
  const early = (over: Partial<Data> = {}): Data => {
    const data = sampleData({
      balances: [balance('FNB', '2026-12-13', -21000), balance('Capitec', '2026-12-13', 1000)],
      txns: [
        txn('Capitec', '2026-12-14', 10000, 'pay2'),
        txn('FNB', '2026-12-15', 20000, 'pay1'),
        txn('Capitec', '2026-12-15', -2000, 'loanpay'),
        txn('FNB', '2026-12-17', -9000, 'rent'),
        txn('FNB', '2026-12-18', -4000, 'carpay'),
        txn('Capitec', '2026-12-20', -1500, 'food'),
      ],
      monthLines: [
        { line_id: 'rent', month: DEC, amount: 0 },
        { line_id: 'carpay', month: DEC, amount: 0 },
        { line_id: 'loanpay', month: DEC, amount: 0 },
        { line_id: 'food', month: DEC, amount: 3000 },
      ],
      ...over,
    });
    for (const d of data.debts) if (d.balance !== null) d.balance_on = '2026-12-20';
    return data;
  };
  const dec = (rows: [string, number][]) => [...early().monthLines, ...rows.map(([line_id, amount]) => ({ line_id, month: DEC, amount }))];
  /** The same month written the other way: no salary planned at all, because it is in the bank already. */
  const without = early({ monthLines: dec([['pay1', 0], ['pay2', 0]]) });
  const TODAY = '2026-12-27';

  it('finds them, each with the day it came in', () => {
    expect(earlyPay(early(), DEC).map((p) => [p.line.id, p.account, p.on, p.amount, p.counted])).toEqual([['pay1', 'FNB', '2026-12-15', 20000, 20000], ['pay2', 'Capitec', '2026-12-14', 10000, 10000]]);
    expect(earlyPay(early(), JAN)).toEqual([]);
    expect(cameBefore(early(), DEC)).toBe(30000);
    expect(cameBefore(early(), JAN)).toBe(0);
  });

  it('counts them as received, so nothing more is expected to come in', () => {
    const s = monthStatus(early(), DEC, TODAY);
    expect(s.lines.filter((l) => l.line.slot === 'salary').map((l) => [l.planned, l.used, l.left, l.done])).toEqual([[20000, 20000, 0, true], [10000, 10000, 0, true]]);
    expect(s.sum!.toCome).toBe(0);
    // -6,500 in the accounts, 6,000 still planned, and 2% interest on the 12,500 that makes.
    expect([s.position, s.landing, s.target, s.behind]).toEqual([-6500, 12750, 12750, 0]);
  });

  it('never counts that money twice: Now and the plan are the same as with no salary planned at all', () => {
    const [a, b] = [outlook(early(), TODAY), outlook(without, TODAY)];
    const rest = ({ lines, ...status }: typeof a.status) => ({ ...status, lines: lines.filter((l) => l.line.slot !== 'salary') });
    expect(rest(a.status)).toEqual(rest(b.status));
    expect(a.plan).toEqual(b.plan);
    expect([leftIn(early(), DEC), leftIn(without, DEC)]).toEqual([-6000, -6000]);
    expect([forDebts(early(), DEC), forDebts(without, DEC)]).toEqual([-6000, -6000]);
    // The budget itself shows the salaries again.
    expect(monthTotals(early().lines, DEC, early().monthLines)).toEqual({ income: 30000, out: 6000, left: 24000 });
    expect(monthTotals(without.lines, DEC, without.monthLines)).toEqual({ income: 0, out: 6000, left: -6000 });
  });

  it('adds the whole month up from the day they came in', () => {
    // 13,000 left FNB before the 25th and 3,500 left Capitec.
    expect(earlyMonth(early(), DEC)).toMatchObject({ days: ['2026-12-14', '2026-12-15'], cameIn: 30000, toCome: 0, usedBefore: 16500, planned: 6000, left: 7500 });
    expect(earlyMonth(without, DEC)).toBeNull();
    expect(earlyMonth(early(), JAN)).toBeNull();
    // From before the salaries to the last day, the accounts are better off by exactly what is left.
    const before = -21000 + 1000;
    const s = monthStatus(early(), DEC, TODAY);
    expect(-(s.landing! - s.interestToCome) - before).toBe(7500);
  });

  it('still expects what the budget plans on top of what came in', () => {
    const more = early({ monthLines: dec([['pay1', 23000]]) });
    expect(earlyPay(more, DEC)[0]).toMatchObject({ amount: 20000, counted: 20000 });
    expect(statusOf(more, 'pay1', DEC, TODAY)).toMatchObject({ planned: 23000, used: 20000, left: 3000, done: false });
    expect(monthStatus(more, DEC, TODAY).sum!.toCome).toBe(3000);
    expect(leftIn(more, DEC)).toBe(-3000);
    expect(earlyMonth(more, DEC)).toMatchObject({ cameIn: 30000, toCome: 3000, left: 10500 });
  });

  it('expects nothing more when the budget plans less than came in', () => {
    const less = early({ monthLines: dec([['pay1', 18000]]) });
    expect(earlyPay(less, DEC)[0]).toMatchObject({ amount: 20000, counted: 18000 });
    expect(statusOf(less, 'pay1', DEC, TODAY)).toMatchObject({ planned: 18000, used: 18000, left: 0, done: true });
    expect(leftIn(less, DEC)).toBe(-6000);
    expect(monthStatus(less, DEC, TODAY).landing).toBe(12750);
  });

  it('only takes a salary of the days before that first payday', () => {
    const on = (day: string) => earlyPay(early({ txns: [txn('FNB', day, 20000, 'pay1')] }), DEC).length;
    expect(['2026-12-12', '2026-12-13', '2026-12-24', '2026-12-25', '2026-11-20', '2027-01-20'].map(on)).toEqual([0, 1, 1, 0, 0, 0]);
    // A later month starts on the day its salary lands, which needs none of this.
    const jan = sampleData({ txns: [txn('FNB', '2027-01-22', 20000, 'pay1')] });
    expect(earlyPay(jan, JAN)).toEqual([]);
    expect(earlyStarts(jan)).toEqual({ FNB: { [JAN]: '2027-01-22' } });
  });

  it('says so when no bank balance can tell what was used before the month began', () => {
    const blind = early({ balances: [balance('FNB', '2026-12-26', -14000), balance('Capitec', '2026-12-26', 7500)] });
    expect(earlyMonth(blind, DEC)).toMatchObject({ cameIn: 30000, usedBefore: null, left: null, planned: 6000 });
    expect(monthStatus(blind, DEC, TODAY).sum!.toCome).toBe(0);
  });

  it('names the days in words', () => {
    expect(daysWords(['2026-12-14', '2026-12-15'])).toBe('14 and 15 December');
    expect(daysWords(['2026-12-15'])).toBe('15 December');
    expect(daysWords(['2026-11-30', '2026-12-01'])).toBe('30 November and 1 December');
    expect(daysWords(['2026-12-13', '2026-12-14', '2026-12-15'])).toBe('13, 14 and 15 December');
  });

  it('reads a salary that an older version of the app kept at nothing as planned, and as come in', () => {
    const seen = withEarlySalaries(without);
    // That month has what came in as an amount of its own, so that a new normal amount later leaves it alone.
    expect(seen.monthLines).toEqual(dec([['pay1', 20000], ['pay2', 10000]]));
    expect({ ...seen, monthLines: without.monthLines }).toEqual(without);
    // What is saved is not touched: a phone with the older version open reads the same budget.
    expect(without.monthLines.filter((m) => m.amount === 0 && ['pay1', 'pay2'].includes(m.line_id))).toHaveLength(2);
    expect(earlyMonth(without, DEC)).toBeNull();
    expect(earlyMonth(seen, DEC)).toEqual(earlyMonth(early(), DEC));
  });

  it('moves nothing on Now or in the plan by reading it that way', () => {
    const [a, b] = [outlook(withEarlySalaries(without), TODAY), outlook(without, TODAY)];
    const rest = ({ lines, ...status }: typeof a.status) => ({ ...status, lines: lines.filter((l) => l.line.slot !== 'salary') });
    expect(rest(a.status)).toEqual(rest(b.status));
    expect(a.plan).toEqual(b.plan);
  });

  it('leaves every other amount of nothing as it is', () => {
    const same = (data: Data) => expect(withEarlySalaries(data)).toBe(data);
    same(early());
    same(sampleData());
    // An amount of its own that is not nothing, and nothing in another month.
    same(early({ monthLines: dec([['pay1', 5000]]) }));
    same(early({ monthLines: [...early().monthLines, { line_id: 'pay1', month: JAN, amount: 0 }] }));
    // A salary that was taken out of the budget.
    const gone = early({ monthLines: dec([['pay2', 0]]) });
    lineOf(gone, 'pay2').archived = true;
    same(gone);
    // Of two, only the one that came in.
    const one = early({ monthLines: dec([['pay1', 0], ['pay2', 0]]) });
    one.txns = one.txns.filter((x) => x.line_id !== 'pay2');
    expect(withEarlySalaries(one).monthLines.filter((m) => m.amount === 0).map((m) => m.line_id)).toEqual(['rent', 'carpay', 'loanpay', 'pay2']);
  });

  /** Now and the plan, without the lines of the salaries themselves. */
  const money = (data: Data) => {
    const { status, plan } = outlook(data, TODAY);
    return { status: { ...status, lines: status.lines.filter((l) => l.line.slot !== 'salary') }, plan };
  };
  const ownIn = (data: Data, id: string, month = DEC) => data.monthLines.find((m) => m.line_id === id && m.month === month)?.amount;
  const rowsOf = (changes: Change[]) => changes.flatMap((c) => (c.do === 'set-months' ? c.rows : []));
  const inBoth = (data: Data, id: string) => [plannedFor(lineOf(data, id), DEC, data.monthLines), plannedFor(lineOf(data, id), JAN, data.monthLines)];
  /** How the month adds up, without the lines themselves. */
  const sums = (data: Data) => {
    const { pays, ...rest } = earlyMonth(data, DEC)!;
    return { ...rest, pays: pays.map(({ line: l, ...pay }) => ({ ...pay, id: l.id })) };
  };

  it('reads it as what came in, whatever the normal amount is', () => {
    // Only a part of it came in early. The budget said that no more comes, and it still says so.
    const part = early({ monthLines: dec([['pay1', 0], ['pay2', 0]]) });
    part.txns = part.txns.map((x) => (x.line_id === 'pay1' ? { ...x, amount: 12000 } : x));
    const seen = withEarlySalaries(part);
    expect([ownIn(seen, 'pay1'), ownIn(seen, 'pay2')]).toEqual([12000, 10000]);
    expect(earlyPay(seen, DEC).map((p) => [p.line.id, p.amount, p.counted])).toEqual([['pay1', 12000, 12000], ['pay2', 10000, 10000]]);
    expect(monthStatus(seen, DEC, TODAY).sum!.toCome).toBe(0);
    expect(money(seen)).toEqual(money(part));
    expect(ownIn(part, 'pay1')).toBe(0);
    // More than the normal amount came in.
    const more = early({ monthLines: dec([['pay1', 0]]) });
    more.txns = more.txns.map((x) => (x.line_id === 'pay1' ? { ...x, amount: 21500 } : x));
    expect(ownIn(withEarlySalaries(more), 'pay1')).toBe(21500);
    expect(money(withEarlySalaries(more))).toEqual(money(more));
    // Reading it twice changes nothing more.
    expect(withEarlySalaries(seen)).toBe(seen);
  });

  it('leaves that month alone when the salary gets a new normal amount from that month on', () => {
    const now = withEarlySalaries(without);
    const before = money(now);
    // A raise, typed in while the budget shows the month whose salary is in the bank already.
    const raise = saveLine(now, lineOf(now, 'pay1'), 23000, DEC, 'every');
    expect(rowsOf(raise)).toEqual([]);
    // What a form shows before saving, and what is there once it is saved.
    const shown = withEarlySalaries(raise.reduce(applyChange, now));
    const saved = raise.reduce(applyChange, without);
    expect(ownIn(saved, 'pay1')).toBe(0);
    for (const data of [shown, withEarlySalaries(saved)]) {
      expect(inBoth(data, 'pay1')).toEqual([20000, 23000]);
      expect(monthStatus(data, DEC, TODAY).sum!.toCome).toBe(0);
      expect(money(data).status).toEqual(before.status);
      expect(sums(data)).toEqual(sums(now));
    }
    expect(money(shown)).toEqual(money(withEarlySalaries(saved)));
    // The same again, and again nothing of that month is touched.
    const again = saveLine(shown, lineOf(shown, 'pay1'), 25000, DEC, 'every');
    expect(rowsOf(again)).toEqual([]);
    expect(inBoth(withEarlySalaries(again.reduce(applyChange, saved)), 'pay1')).toEqual([20000, 25000]);

    // A month without an amount of its own for that salary gets one: the amount it had.
    const plain = early();
    const pinned = saveLine(plain, lineOf(plain, 'pay1'), 23000, DEC, 'every');
    expect(rowsOf(pinned)).toEqual([{ line_id: 'pay1', month: DEC, amount: 20000 }]);
    const later = pinned.reduce(applyChange, plain);
    expect(inBoth(later, 'pay1')).toEqual([20000, 23000]);
    expect(monthStatus(later, DEC, TODAY).sum!.toCome).toBe(0);
    expect(money(later).status).toEqual(money(plain).status);

    // An amount that someone typed for that month stays as well. "Only December" is what changes it.
    const typed = early({ monthLines: dec([['pay1', 19000]]) });
    expect(rowsOf(saveLine(typed, lineOf(typed, 'pay1'), 23000, DEC, 'every'))).toEqual([]);
    expect(rowsOf(saveLine(typed, lineOf(typed, 'pay1'), 18000, DEC, 'month'))).toEqual([{ line_id: 'pay1', month: DEC, amount: 18000 }]);
    // Anything that did not come in early gives up its own amount for the new one, as always.
    expect(rowsOf(saveLine(typed, lineOf(typed, 'food'), 3500, DEC, 'every'))).toEqual([{ line_id: 'food', month: DEC, amount: null }]);
    // And a salary that goes out of the budget takes its amounts with it.
    expect(rowsOf(dropLine(typed, lineOf(typed, 'pay1'), DEC, 'every'))).toEqual([{ line_id: 'pay1', month: DEC, amount: null }]);
  });

  it('leaves that month alone when the new amount starts in the month after it', () => {
    const now = withEarlySalaries(without);
    const raise = saveLine(now, lineOf(now, 'pay1'), 23000, JAN, 'every');
    expect(rowsOf(raise)).toEqual([]);
    const saved = raise.reduce(applyChange, without);
    expect(ownIn(saved, 'pay1')).toBe(0);
    expect(inBoth(withEarlySalaries(saved), 'pay1')).toEqual([20000, 23000]);
    expect(money(withEarlySalaries(saved)).status).toEqual(money(now).status);
  });

  it('writes nothing for a month whose amount is saved as it is', () => {
    // The form of such a salary opens on "Only December" with what came in. Saving it like that must not touch what is saved.
    const now = withEarlySalaries(without);
    expect(saveLine(now, lineOf(now, 'pay1'), 20000, DEC, 'month')).toEqual([{ do: 'save-line', line: lineOf(now, 'pay1') }]);
    const plain = early();
    const [food, rent] = [lineOf(plain, 'food'), lineOf(plain, 'rent')];
    expect(rowsOf(saveLine(plain, food, 3000, DEC, 'month'))).toEqual([]);
    expect(rowsOf(saveLine(plain, food, food.amount, JAN, 'month'))).toEqual([]);
    // Anything else is written as before: another amount, and back to the normal one.
    expect(rowsOf(saveLine(plain, food, 2500, DEC, 'month'))).toEqual([{ line_id: 'food', month: DEC, amount: 2500 }]);
    expect(rowsOf(saveLine(plain, rent, rent.amount, DEC, 'month'))).toEqual([{ line_id: 'rent', month: DEC, amount: null }]);
    // Something new for one month has its amount in that month.
    expect(rowsOf(saveLine(plain, line({ id: 'new', grp: 'home', slot: 'own-1', amount: 0, account: 'FNB' }), 400, DEC, 'month'))).toEqual([{ line_id: 'new', month: DEC, amount: 400 }]);
  });

  it('cannot keep such a salary at nothing any more, and a form shows that before saving', () => {
    const now = withEarlySalaries(without);
    const zero = saveLine(now, lineOf(now, 'pay1'), 0, DEC, 'month');
    expect(rowsOf(zero)).toEqual([{ line_id: 'pay1', month: DEC, amount: 0 }]);
    // Read the way every screen reads it, before saving and after it.
    for (const data of [withEarlySalaries(zero.reduce(applyChange, now)), withEarlySalaries(zero.reduce(applyChange, without))]) {
      expect(ownIn(data, 'pay1')).toBe(20000);
      expect(money(data)).toEqual(money(now));
    }
  });

  it('takes what was used before from the payments, and from a bank balance of those days', () => {
    const base = earlyMonth(early(), DEC)!;
    expect([base.usedBefore, base.left]).toEqual([16500, 7500]);
    // A balance from long before the salaries and the next one after the month began, with money missing in between.
    const apart = early({ balances: [balance('FNB', '2026-11-30', -21000), balance('Capitec', '2026-11-30', 1000), balance('FNB', '2026-12-27', -16000), balance('Capitec', '2026-12-27', 7000)] });
    expect(earlyMonth(apart, DEC)).toMatchObject({ usedBefore: 16500, left: 7500 });
    // What is missing is not lost: Now says so.
    expect(monthStatus(apart, DEC, TODAY).gaps).toMatchObject({ FNB: 2000, Capitec: 500 });
    // A balance in the middle of those days that holds R500 less than the payments explain, in each account. The
    // month starts from it, so Now has nothing to say about that money: it was used before the month.
    const less = [balance('FNB', '2026-12-13', -21000), balance('Capitec', '2026-12-13', 1000), balance('FNB', '2026-12-19', -14500), balance('Capitec', '2026-12-22', 7000)];
    const between = early({ balances: less });
    expect(earlyMonth(between, DEC)).toMatchObject({ usedBefore: 17500, left: 6500 });
    expect(monthStatus(between, DEC, TODAY).gaps).toMatchObject({ FNB: 0, Capitec: 0 });
    // Counted once: what is used before and what Now misses are together what is gone, wherever the balances are from.
    const [later, laterStill] = [balance('FNB', '2026-12-27', -15000), balance('Capitec', '2026-12-27', 6800)];
    const both = early({ balances: [...less, later, laterStill] });
    expect(earlyMonth(both, DEC)).toMatchObject({ usedBefore: 17500, left: 6500 });
    expect(monthStatus(both, DEC, TODAY).gaps).toMatchObject({ FNB: 500, Capitec: 200 });
    // A balance of those days that holds more than the payments explain: something else came in.
    const more = early({ balances: [balance('FNB', '2026-12-13', -21000), balance('Capitec', '2026-12-13', 1000), balance('FNB', '2026-12-19', -13700)] });
    expect(earlyMonth(more, DEC)).toMatchObject({ usedBefore: 16200, left: 7800 });
    // Typing in the payment that was missing changes nothing: the bank balance had said it already.
    const typed = early({ balances: less });
    typed.txns.push(txn('FNB', '2026-12-18', -500, 'food'), txn('Capitec', '2026-12-21', -500, 'food'));
    expect(earlyMonth(typed, DEC)).toMatchObject({ usedBefore: 17500, left: 6500 });
    // Two salaries into one account: its days are counted once, from the first of them.
    const oneAccount = early();
    oneAccount.txns = oneAccount.txns.map((x) => (x.line_id === 'pay2' ? { ...x, account: 'FNB' } : x));
    oneAccount.txns.push(txn('FNB', '2026-12-14', -250, 'food'));
    expect(earlyMonth(oneAccount, DEC)).toMatchObject({ cameIn: 30000, usedBefore: 13250 });
    // Nothing of the month itself counts: not what is paid after the payday, nor the next salary when that one lands early too.
    const onwards = early();
    onwards.txns.push(txn('Capitec', '2026-12-26', -700, 'food'), txn('FNB', '2027-01-15', 20000, 'pay1'));
    expect(earlyMonth(onwards, DEC)).toMatchObject({ usedBefore: 16500, left: 7500 });
    // With no bank balance from before the salaries, the payments of those days alone say it.
    const late = early({ balances: [balance('FNB', '2026-12-16', -1000), balance('Capitec', '2026-12-16', 9000)] });
    late.txns.push(txn('Capitec', '2026-12-26', -700, 'food'));
    expect(earlyMonth(late, DEC)).toMatchObject({ usedBefore: 16500, left: 7500 });
    // Salary that was taken back in those days is money that went.
    const back = early();
    back.txns.push(txn('FNB', '2026-12-16', -300, 'pay1'));
    expect(earlyMonth(back, DEC)).toMatchObject({ cameIn: 30000, usedBefore: 16800 });
  });

  it('counts money moved between the two accounts as used by neither, whatever day it moved', () => {
    const moved = (on: string, from: string, to: string, balances?: Data['balances']) => {
      const data = early(balances ? { balances } : {});
      data.lines.push(line({ id: 'move', grp: 'passthrough', slot: 'transfer', amount: 0, account: 'FNB', track: 'spend' }));
      data.txns.push(txn(from, on, -5000, 'move'), txn(to, on, 5000, 'move'));
      return earlyMonth(data, DEC)!;
    };
    // On the day the first salary came in, when the other account's days have not begun: only one half is in those days.
    expect(moved('2026-12-14', 'Capitec', 'FNB')).toMatchObject({ usedBefore: 16500, left: 7500 });
    expect(moved('2026-12-14', 'FNB', 'Capitec')).toMatchObject({ usedBefore: 16500, left: 7500 });
    // And once both have.
    expect(moved('2026-12-16', 'Capitec', 'FNB')).toMatchObject({ usedBefore: 16500, left: 7500 });
    // A bank balance of those days knows of the move, and still shows the R500 that is missing in each account.
    const after = [balance('FNB', '2026-12-13', -21000), balance('Capitec', '2026-12-13', 1000), balance('FNB', '2026-12-19', -9500), balance('Capitec', '2026-12-22', 2000)];
    expect(moved('2026-12-16', 'Capitec', 'FNB', after)).toMatchObject({ usedBefore: 17500, left: 6500 });
    expect(moved('2026-12-14', 'Capitec', 'FNB', after)).toMatchObject({ usedBefore: 17500, left: 6500 });
  });
});

describe('a change in the Budget', () => {
  const TODAY = '2027-01-28';
  const data = sampleData({ txns: [txn('FNB', '2027-01-25', 20000, 'pay1'), txn('Capitec', '2027-01-25', 10000, 'pay2'), txn('FNB', '2027-01-26', -9000, 'rent'), txn('Capitec', '2027-01-27', -1200, 'food')] });
  const before = outlook(data, TODAY);

  it('for this month moves Now by exactly that much', () => {
    const view = outlook(after(data, saveLine(data, lineOf(data, 'food'), 6400, JAN, 'month')), TODAY);
    const moved = (read: (v: typeof view) => number) => Math.round((read(view) - read(before)) * 100) / 100;
    expect(moved((v) => v.status.daily.planned)).toBe(400);
    expect(moved((v) => v.status.daily.left)).toBe(400);
    expect(moved((v) => v.status.daily.safe)).toBe(400);
    // The overdraft ends 400 higher, with 2% interest on it, and so does where the plan says it should end.
    expect(moved((v) => v.status.landing!)).toBe(408);
    expect(moved((v) => v.status.target!)).toBe(408);
    expect(view.status.behind).toBe(before.status.behind);
    expect(moved((v) => v.plan!.months[0].overdraft.before)).toBe(408);
  });

  it('from this month on moves Now and every month after it', () => {
    const next = after(data, saveLine(data, lineOf(data, 'food'), 6400, JAN, 'every'));
    const view = outlook(next, TODAY);
    expect(view.status.daily.planned - before.status.daily.planned).toBe(400);
    expect([DEC, JAN, FEB, MAR].map((m) => plannedFor(lineOf(next, 'food'), m, next.monthLines))).toEqual([6000, 6400, 6400, 6400]);
    expect(view.plan!.months[0].left - before.plan!.months[0].left).toBe(-400);
  });

  it('for a later month leaves this month as it is, and moves the plan instead', () => {
    const next = after(data, saveLine(data, lineOf(data, 'food'), 5000, FEB, 'every'));
    const view = outlook(next, TODAY);
    const own = (v: typeof view) => v.status.lines.filter((s) => !s.line.debt_id).map((s) => [s.line.id, s.planned, s.used, s.left, s.done]);
    expect(view.status.daily).toEqual(before.status.daily);
    expect(own(view)).toEqual(own(before));
    expect([view.plan!.months[0].month, view.plan!.months[0].left - before.plan!.months[0].left]).toEqual([FEB, 1000]);
    expect(view.plan!.months[1].left - before.plan!.months[1].left).toBe(1000);
  });

  it('keeps the instalment that the months behind had when a loan gets a new one', () => {
    const start = sampleData({ monthLines: [{ line_id: 'carpay', month: FEB, amount: 0 }] });
    const next = after(start, normalFrom(start, { ...lineOf(start, 'carpay'), amount: 4500 }, FEB));
    // December and January keep 4,000, February keeps its own amount, and from March on it is the new one.
    expect([DEC, JAN, FEB, MAR, APR].map((m) => plannedFor(lineOf(next, 'carpay'), m, next.monthLines))).toEqual([4000, 4000, 0, 4500, 4500]);
    // In the first month there is nothing behind to keep.
    expect(normalFrom(start, { ...lineOf(start, 'carpay'), amount: 4500 }, DEC)).toHaveLength(1);
  });
});

/* ---------- the same sums, checked on households that chance made up ---------- */

function chance(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function household(seed: number): { data: Data; today: string } {
  const next = chance(seed);
  const cents = (most: number) => Math.round(next() * most * 100) / 100;
  const pick = <T,>(list: T[]): T => list[Math.floor(next() * list.length)];
  const months = [DEC, JAN, FEB, MAR, APR];
  const data = sampleData();
  const size = (grp: string) => (grp === 'income' ? 30000 : 6000);
  for (const l of data.lines) if (l.slot !== OVERDRAFT_INTEREST && l.slot !== 'passthrough') l.amount = cents(size(l.grp));
  data.lines.push(line({ id: 'gift', grp: 'giving', slot: 'family', amount: cents(2000), account: 'Capitec', track: 'spend' }));
  data.lines.push(line({ id: 'fibre', grp: 'home', slot: 'fibre', amount: cents(900), account: 'FNB', due_day: 1 }));
  data.lines.push(line({ id: 'tyre', grp: 'once', slot: 'other', amount: 0, account: 'FNB', archived: next() < 0.5 }));
  data.monthLines = [{ line_id: 'tyre', month: pick(months), amount: cents(3000) }];
  for (const l of data.lines) {
    if (next() < 0.3 && l.slot !== OVERDRAFT_INTEREST && l.id !== 'tyre') data.monthLines.push({ line_id: l.id, month: pick(months), amount: next() < 0.2 ? 0 : cents(size(l.grp)) });
  }
  data.debts[0].credit_limit = next() < 0.8 ? Math.round(next() * 40000) : null;
  data.debts[1].balance = cents(30000);
  data.debts[2].balance = cents(80000);
  data.balances = [balance('FNB', '2027-01-24', next() < 0.2 ? cents(8000) : -cents(30000)), balance('Capitec', '2027-01-24', cents(5000))];
  const today = addDays(JAN, Math.floor(next() * 30));
  const span = daysBetween(JAN, today) + 1;
  for (const l of data.lines) {
    if (l.slot === 'passthrough' || next() > 0.6) continue;
    for (let i = Math.floor(next() * 3); i >= 0; i--) {
      data.txns.push(txn(l.account, addDays(JAN, Math.floor(next() * span)), (l.grp === 'income' ? 1 : -1) * cents(l.grp === 'income' ? 30000 : 3000), l.id));
    }
  }
  if (next() < 0.5) data.txns.push(txn('FNB', today, -cents(500)));
  return { data, today };
}

describe('on any household', () => {
  const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.03);

  it('the parts of a month add up to its totals', () => {
    for (const seed of SEEDS) {
      const { data } = household(seed);
      for (const month of [DEC, JAN, FEB, MAR, APR]) {
        const totals = monthTotals(data.lines, month, data.monthLines);
        const part = (income: boolean) => data.lines.filter((l) => l.slot !== OVERDRAFT_INTEREST && (l.grp === 'income') === income).reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
        near(part(true), totals.income);
        near(part(false), totals.out);
        near(totals.income - totals.out, totals.left);
        near(leftIn(data, month), totals.left - cameBefore(data, month));
        near(forDebts(data, month), leftIn(data, month) + data.lines.filter((l) => l.debt_id).reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0));
      }
    }
  });

  it('Now counts with what the Budget holds', () => {
    for (const seed of SEEDS) {
      const { data, today } = household(seed);
      const { month, status } = outlook(data, today);
      for (const s of status.lines) {
        const planned = plannedFor(s.line, month, data.monthLines);
        if (s.line.slot === OVERDRAFT_INTEREST) expect(s.planned).toBe(0);
        // A loan's line also holds the extra that the plan sends to it this month.
        else if (s.line.debt_id && planned > 0 && status.step?.debts[s.line.debt_id]) expect(s.planned).toBe(status.step.debts[s.line.debt_id].paid);
        else expect(s.planned).toBe(planned);
        expect(s.left).toBeGreaterThanOrEqual(0);
        if (!s.done) near(s.left, Math.max(0, s.planned - s.used));
      }
    }
  });

  it('what is left to spend, what is held back and what the month ends on fit together', () => {
    for (const seed of SEEDS) {
      const { data, today } = household(seed);
      const view = outlook(data, today);
      const { daily, sum, landing, ends, interestToCome, daysLeft } = view.status;
      near(daily.safe + daily.held, daily.left);
      expect(daily.held).toBeGreaterThanOrEqual(0);
      expect(daily.safe).toBeGreaterThanOrEqual(0);
      expect(daily.perDay).toBe(daysLeft > 0 ? Math.floor(daily.safe / daysLeft) : 0);
      expect(sum).not.toBeNull();
      const limit = data.debts[0].credit_limit ?? 0;
      near(sum!.end, sum!.now + sum!.toCome - sum!.bills - sum!.interest - sum!.daily - sum!.other);
      near(sum!.end, limit - landing! + daily.held);
      near(sum!.interest, interestToCome);
      near(sum!.bills, billsOf(data, view, today).toPay);
      near(ends.reduce((total, e) => total + e.amount, 0) + limit, sum!.end);
    }
  });

  it('the plan starts where the month ends, pays out exactly what the budget leaves, and carries every balance forward', () => {
    for (const seed of SEEDS) {
      const { data, today } = household(seed);
      const { status, plan, input } = outlook(data, today);
      const months = plan!.months;
      near(input!.overdraft, status.landing! - status.over);
      near(months[0].overdraft.before, Math.max(0, input!.overdraft));
      months.forEach((m, i) => {
        expect(m.left).toBe(leftIn(data, m.month));
        const set = input!.debts.reduce((sum, d) => sum + input!.instalmentFor(d.id, m.month), 0);
        const paid = input!.debts.reduce((sum, d) => sum + m.debts[d.id].paid, 0);
        const cushion = i === 0 ? Math.max(0, -input!.overdraft) : 0;
        // What the budget leaves, and the instalments in it, all go somewhere: to the overdraft, to the loans, or nobody needs it.
        near(m.left + cushion + set, m.overdraft.paid + paid + m.spare);
        near(m.overdraft.after, (m.overdraft.before - m.overdraft.paid) * (1 + input!.overdraftRate / 12));
        for (const d of input!.debts) {
          const step = m.debts[d.id];
          const rest = step.before - step.paid;
          near(step.after, rest <= 0.005 ? 0 : rest * (1 + d.rate / 12) + d.fee);
          expect(step.paid).toBeLessThanOrEqual(step.before + 0.001);
          if (months[i + 1]) near(months[i + 1].debts[d.id].before, step.after);
        }
        if (months[i + 1]) near(months[i + 1].overdraft.before, m.overdraft.after);
      });
    }
  });
});

/** A household in its first pay month, with salaries that came in before it, some of them kept at nothing the old way. */
function firstMonth(seed: number): { data: Data; today: string } {
  const next = chance(seed);
  const cents = (most: number) => Math.round(next() * most * 100) / 100;
  const data = sampleData({ balances: [balance('FNB', '2026-12-12', -cents(30000)), balance('Capitec', '2026-12-12', cents(5000))] });
  const today = addDays(DEC, Math.floor(next() * 25));
  for (const d of data.debts) if (d.balance !== null) d.balance_on = '2026-12-12';
  for (const l of data.lines) {
    if (l.slot === OVERDRAFT_INTEREST || l.slot === 'passthrough') continue;
    l.amount = cents(l.grp === 'income' ? 30000 : 6000);
    if (l.slot === 'salary') {
      // All of it, more than it, or only a part.
      const how = next();
      const amount = how < 0.6 ? l.amount : how < 0.8 ? Math.round((l.amount + cents(3000)) * 100) / 100 : Math.round(l.amount * next() * 100) / 100;
      if (next() < 0.9 && amount > 0) data.txns.push(txn(l.account, addDays(DEC, -1 - Math.floor(next() * 12)), amount, l.id));
      if (next() < 0.6) data.monthLines.push({ line_id: l.id, month: DEC, amount: next() < 0.8 ? 0 : cents(30000) });
      continue;
    }
    if (next() < 0.5) data.txns.push(txn(l.account, addDays(DEC, -1 - Math.floor(next() * 11)), -cents(3000), l.id));
    if (next() < 0.4) data.monthLines.push({ line_id: l.id, month: DEC, amount: next() < 0.5 ? 0 : cents(6000) });
    if (next() < 0.4) data.txns.push(txn(l.account, addDays(DEC, Math.floor(next() * (daysBetween(DEC, today) + 1))), -cents(2000), l.id));
  }
  // Money moved from one account to the other, as the two halves that the app saves.
  data.lines.push(line({ id: 'move', grp: 'passthrough', slot: 'transfer', amount: 0, account: 'FNB', track: 'spend' }));
  while (next() < 0.4) {
    const [on, amount, out] = [addDays(DEC, -1 - Math.floor(next() * 12)), cents(4000), next() < 0.5 ? 'FNB' : 'Capitec'];
    data.txns.push(txn(out, on, -amount, 'move'), txn(out === 'FNB' ? 'Capitec' : 'FNB', on, amount, 'move'));
  }
  // More bank balances on any day around it, none of which fits the payments exactly. One a day at most.
  for (const account of ['FNB', 'Capitec']) {
    const days = new Set<string>();
    while (next() < 0.5) {
      const on = addDays(DEC, Math.floor(next() * 24) - 12);
      if (!days.has(on)) data.balances.push(balance(account, on, cents(20000) - 12000));
      days.add(on);
    }
  }
  return { data, today };
}

describe('on any first month', () => {
  const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1001);
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(0.03);

  it('reading an early salary the new way moves nothing on Now or in the plan', () => {
    let read = 0;
    for (const seed of SEEDS) {
      const { data, today } = firstMonth(seed);
      const seen = withEarlySalaries(data);
      const readThatWay = data.monthLines.filter((x) => !seen.monthLines.includes(x));
      read += readThatWay.length;
      expect(seen.monthLines).toHaveLength(data.monthLines.length);
      const [a, b] = [outlook(seen, today), outlook(data, today)];
      const rest = ({ lines, ...status }: typeof a.status) => ({ ...status, lines: lines.filter((l) => l.line.slot !== 'salary') });
      expect(rest(a.status)).toEqual(rest(b.status));
      expect(a.plan).toEqual(b.plan);
      near(leftIn(seen, DEC), leftIn(data, DEC));
      // Whatever it read that way is planned at what came in early, and all of that is there.
      for (const m of readThatWay) {
        const s = a.status.lines.find((l) => l.line.id === m.line_id)!;
        const came = data.txns.filter((x) => x.line_id === m.line_id && x.on_date < DEC && x.amount > 0).reduce((sum, x) => sum + x.amount, 0);
        near(s.planned, came);
        expect([s.used, s.left, s.done]).toEqual([s.planned, 0, true]);
      }
    }
    // Chance made enough of them to mean something.
    expect(read).toBeGreaterThan(60);
  });

  it('the month adds up from the day the salaries came in, and what was used before is what the payments and the bank balances say', () => {
    let [months, withBalance, withMove] = [0, 0, 0];
    for (const seed of SEEDS) {
      const { data } = firstMonth(seed);
      const seen = withEarlySalaries(data);
      const month = earlyMonth(seen, DEC);
      if (!month) continue;
      months++;
      const totals = monthTotals(seen.lines, DEC, seen.monthLines);
      for (const p of month.pays) expect(p.counted).toBeLessThanOrEqual(Math.min(p.amount, plannedFor(p.line, DEC, seen.monthLines)) + 0.001);
      near(month.cameIn, month.pays.reduce((sum, p) => sum + p.amount, 0));
      near(month.toCome, totals.income - cameBefore(seen, DEC));
      near(month.planned, totals.out);
      near(month.left!, month.cameIn + month.toCome - month.usedBefore! - month.planned);
      // By hand, account by account. In these households a bank balance is from the morning of its day and a
      // payment from noon, so a payment counts after a balance of the same day.
      const came = new Set(month.pays.map((p) => p.line.id));
      let byHand = 0;
      for (const account of new Set(month.pays.map((p) => p.account))) {
        const from = month.pays.filter((p) => p.account === account).map((p) => p.on).sort()[0];
        const inDays = seen.txns.filter((x) => x.account === account && x.on_date >= from && x.on_date < DEC);
        // Everything that went, less what came in, without those salaries and without moves between the accounts.
        const spent = inDays.filter((x) => !(x.amount > 0 && came.has(x.line_id!)) && x.line_id !== 'move');
        byHand -= spent.reduce((sum, x) => sum + x.amount, 0);
        if (inDays.some((x) => x.line_id === 'move')) withMove++;
        // What the last bank balance of those days holds less than the one before the salary and everything since explain.
        const last = (before: string) => seen.balances.filter((b) => b.account === account && b.on_date < before).sort((a, b) => (a.on_date < b.on_date ? -1 : 1)).at(-1)!;
        const [b1, b2] = [last(from), last(DEC)];
        if (b1 !== b2) {
          withBalance++;
          const between = seen.txns.filter((x) => x.account === account && x.on_date >= b1.on_date && x.on_date < b2.on_date);
          byHand += b1.amount + between.reduce((sum, x) => sum + x.amount, 0) - b2.amount;
        }
      }
      near(month.usedBefore!, byHand);
      // What the plan gets is what still comes in, less what is planned.
      near(leftIn(seen, DEC), month.toCome - month.planned);
    }
    expect(months).toBeGreaterThan(100);
    // Chance made enough of both to mean something.
    expect(withBalance).toBeGreaterThan(40);
    expect(withMove).toBeGreaterThan(20);
  });
});
