import { describe, expect, it } from 'vitest';
import { applyChange, dropLine, type Change } from '../src/data/changes.ts';
import { canChange, leftOpen, onceCosts, openFrom, openPart, potName, potsFor, removeOnce, saveOnce, saveOnces, settleOpen, spread, stillComing, takenFrom, withPayments, type OnceDraft, type Pot } from '../src/data/once.ts';
import { r2 } from '../src/lib/money.ts';
import { outlook, roomFor } from '../src/lib/outlook.ts';
import { inBudget, monthTotals, plannedFor } from '../src/lib/plan.ts';
import type { Data } from '../src/lib/types.ts';
import { balance, line, sampleData, txn } from './sample.ts';

const TODAY = '2027-01-28';
const [NOW, FEB, MAR, APR] = ['2027-01-25', '2027-02-25', '2027-03-25', '2027-04-25'];

/** The sample family with wants for each of them, two savings lines and something set aside for surprises. */
function family(over: Partial<Data> = {}): Data {
  const base = sampleData();
  return {
    ...base,
    lines: [
      ...base.lines.filter((l) => l.id !== 'save'),
      line({ id: 'odd', name: 'Surprises', grp: 'daily', slot: 'surprises', amount: 300, account: 'Capitec', track: 'spend' }),
      line({ id: 'w1', name: 'Wants', grp: 'wants', slot: 'wants', amount: 600, account: 'FNB', track: 'spend' }),
      line({ id: 'w2', name: 'Wants', grp: 'wants', slot: 'wants', amount: 400, account: 'Capitec', track: 'spend' }),
      line({ id: 's1', name: 'GoalSave', grp: 'saving', slot: 'goalsave', amount: 1000, account: 'FNB' }),
      line({ id: 's2', name: 'GoalSave', grp: 'saving', slot: 'goalsave', amount: 1000, account: 'Capitec' }),
    ],
    txns: [txn('FNB', NOW, 20000, 'pay1'), txn('Capitec', NOW, 10000, 'pay2')],
    balances: [balance('FNB', '2027-01-24', -21000), balance('Capitec', '2027-01-24', 1000)],
    ...over,
  };
}

const tyres = line({ id: 'tyres', name: 'Tyres', grp: 'once', slot: 'other', amount: 0, account: 'FNB' });
const draft = (over: Partial<OnceDraft> = {}): OnceDraft => ({ line: tyres, amount: 2000, month: FEB, parts: 1, pots: [], ...over });
const after = (data: Data, changes: Change[]) => changes.reduce(applyChange, data);
const add = (data: Data, over: Partial<OnceDraft> = {}) => after(data, saveOnce(data, outlook(data, TODAY), draft(over)));
const planned = (data: Data, id: string, month: string) => plannedFor(data.lines.find((l) => l.id === id)!, month, data.monthLines);
const left = (data: Data, month: string) => monthTotals(data.lines, month, data.monthLines).left;

describe('a once-off cost', () => {
  it('comes out of the money for the debts, in its own month only', () => {
    const data = family();
    const next = add(data);
    expect([NOW, FEB, MAR].map((m) => left(data, m) - left(next, m))).toEqual([0, 2000, 0]);
    const [before, now] = [data, next].map((d) => outlook(d, TODAY).plan!.months[0]);
    expect(now.month).toBe(FEB);
    expect(r2(before.overdraft.paid - now.overdraft.paid)).toBe(2000);
  });

  it('is split to the cent', () => {
    expect(spread(1500, 3)).toEqual([500, 500, 500]);
    expect(spread(1000, 3)).toEqual([333.33, 333.33, 333.34]);
    expect(spread(0.05, 2)).toEqual([0.02, 0.03]);
    for (const [amount, parts] of [[1999.99, 7], [250, 12], [4350.1, 6]]) expect(r2(spread(amount, parts).reduce((a, b) => a + b, 0))).toBe(amount);
    const next = add(family(), { amount: 1000, parts: 3 });
    expect([FEB, MAR, APR].map((m) => planned(next, 'tyres', m))).toEqual([333.33, 333.33, 333.34]);
    expect(onceCosts(next)[0].rows.map((r) => r.month)).toEqual([FEB, MAR, APR]);
  });

  it('leaves the overdraft exactly that much deeper when it falls before the next salary', () => {
    const data = family();
    const [before, now] = [data, add(data, { month: NOW })].map((d) => outlook(d, TODAY).status);
    // The interest on it for a month comes on top. What is left for food does not change.
    expect(r2(now.landing! - before.landing!)).toBe(r2(2000 * (1 + 0.24 / 12)));
    expect(now.behind).toBeCloseTo(before.behind, 1);
    expect(now.daily.safe).toBe(before.daily.safe);
  });

  it('changes nothing twice when it was already paid', () => {
    const data = family();
    const planned = outlook(add(data, { month: NOW }), TODAY).status;
    const paid = outlook(applyChange(add(data, { month: NOW }), { do: 'add-txns', rows: [txn('FNB', TODAY, -2000, 'tyres')] }), TODAY).status;
    expect(paid.landing).toBe(planned.landing);
    expect(paid.lines.find((s) => s.line.id === 'tyres')!.done).toBe(true);
  });
});

describe('letting something else pay for it', () => {
  it('takes surprises first, then wants from both of you, then savings', () => {
    const pay = (amount: number, pots: Pot[]) => {
      const next = add(family(), { amount, pots });
      return ['odd', 'w1', 'w2', 's1', 's2'].map((id) => planned(next, id, FEB));
    };
    expect(pay(200, ['saving', 'wants', 'surprises'])).toEqual([100, 600, 400, 1000, 1000]);
    expect(pay(800, ['saving', 'wants', 'surprises'])).toEqual([0, 300, 200, 1000, 1000]);
    expect(pay(1400, ['saving', 'wants', 'surprises'])).toEqual([0, 0, 0, 950, 950]);
    expect(pay(5000, ['saving', 'wants', 'surprises'])).toEqual([0, 0, 0, 0, 0]);
    expect(pay(500, ['saving'])).toEqual([300, 600, 400, 750, 750]);
  });

  it('spares the money for the debts by exactly what was taken', () => {
    const data = family();
    const next = add(data, { amount: 2000, pots: ['wants'] });
    expect(left(data, FEB) - left(next, FEB)).toBe(1000);
    expect(takenFrom(next, onceCosts(next)[0].rows)).toEqual({ surprises: 0, wants: 1000, saving: 0 });
    expect(potName(next, 'saving')).toBe('GoalSave');
  });

  it('never takes what is already spent this month', () => {
    const data = family({ txns: [txn('FNB', NOW, 20000, 'pay1'), txn('Capitec', NOW, 10000, 'pay2'), txn('FNB', '2027-01-26', -450, 'w1'), txn('FNB', '2027-01-26', -1000, 's1')] });
    const view = outlook(data, TODAY);
    expect(potsFor(data, view, draft({ month: NOW }))).toEqual({ surprises: 300, wants: 550, saving: 1000 });
    const next = add(data, { month: NOW, pots: ['wants', 'saving'] });
    expect(['w1', 'w2', 's1', 's2'].map((id) => planned(next, id, NOW))).toEqual([450, 0, 1000, 0]);
  });

  it('does not count money that came back as extra room', () => {
    const data = family({ txns: [txn('FNB', NOW, 20000, 'pay1'), txn('FNB', '2027-01-26', 300, 'w1')] });
    expect(potsFor(data, outlook(data, TODAY), draft({ month: NOW })).wants).toBe(1000);
  });

  it('lets a second cost have only what the first one left', () => {
    const first = add(family(), { amount: 700, pots: ['wants'] });
    const other = { ...tyres, id: 'glasses', name: 'Glasses' };
    expect(potsFor(first, outlook(first, TODAY), draft({ line: other })).wants).toBe(300);
    const both = add(first, { line: other, amount: 1000, pots: ['wants'] });
    expect(planned(both, 'w1', FEB) + planned(both, 'w2', FEB)).toBe(0);
    // Taking the first one off gives back what that one had taken, and no more.
    const cost = onceCosts(both).find((c) => c.line.id === 'tyres')!;
    const one = after(both, removeOnce(both, outlook(both, TODAY), cost));
    expect(planned(one, 'w1', FEB) + planned(one, 'w2', FEB)).toBe(700);
  });
});

describe('changing your mind', () => {
  it('leaves no trace once it is removed', () => {
    const data = family({ monthLines: [{ line_id: 'w1', month: MAR, amount: 250 }] });
    const next = add(data, { amount: 4000, parts: 3, pots: ['surprises', 'wants', 'saving'] });
    const gone = after(next, removeOnce(next, outlook(next, TODAY), onceCosts(next)[0]));
    expect(gone.monthLines).toEqual(data.monthLines);
    expect(onceCosts(gone)).toEqual([]);
    expect([FEB, MAR, APR].map((m) => left(gone, m))).toEqual([FEB, MAR, APR].map((m) => left(data, m)));
  });

  it('moves to another month and takes the savings along', () => {
    const first = add(family(), { pots: ['saving'] });
    const moved = add(first, { month: APR, amount: 1500, pots: ['saving'] });
    expect([FEB, APR].map((m) => planned(moved, 's1', m) + planned(moved, 's2', m))).toEqual([2000, 500]);
    expect([FEB, APR].map((m) => planned(moved, 'tyres', m))).toEqual([0, 1500]);
  });

  it('saves nothing but the name when nothing else changed', () => {
    const next = add(family(), { pots: ['wants', 'saving'], parts: 2 });
    // The database hands the taken amounts back in its own order.
    const stored = { ...next, monthLines: next.monthLines.map((m) => ({ ...m, taken: Object.fromEntries(Object.entries(m.taken ?? {}).reverse()) })) };
    expect(saveOnce(stored, outlook(stored, TODAY), draft({ pots: ['wants', 'saving'], parts: 2 })).map((c) => c.do)).toEqual(['save-line']);
  });

  it('never gives a line more than its normal amount back', () => {
    const next = add(family(), { pots: ['saving'] });
    // Someone set the saving for that month by hand in the meantime.
    const touched = applyChange(next, { do: 'set-months', rows: [{ line_id: 's1', month: FEB, amount: 800 }] });
    const gone = after(touched, removeOnce(touched, outlook(touched, TODAY), onceCosts(touched)[0]));
    expect(['s1', 's2'].map((id) => planned(gone, id, FEB))).toEqual([1000, 1000]);
  });

  it('does not bring back an item that left the budget in the meantime', () => {
    const next = add(family(), { pots: ['wants'] });
    const without = after(next, dropLine(next, next.lines.find((l) => l.id === 'w1')!, FEB, 'every'));
    expect(potsFor(without, outlook(without, TODAY), draft({ month: MAR })).wants).toBe(400);
    const gone = after(without, removeOnce(without, outlook(without, TODAY), onceCosts(without)[0]));
    const [w1, w2] = ['w1', 'w2'].map((id) => gone.lines.find((l) => l.id === id)!);
    expect([w1, w2].map((l) => inBudget(l, FEB, gone.monthLines))).toEqual([false, true]);
    expect(planned(gone, 'w2', FEB)).toBe(400);
  });

  it('leaves the parts that are behind you alone', () => {
    const data = add(family(), { month: NOW, parts: 3, amount: 1500 });
    const later = '2027-02-26';
    const view = outlook(data, later);
    const next = after(data, saveOnce(data, view, draft({ month: FEB, parts: 1, amount: 1700 })));
    expect([NOW, FEB, MAR].map((m) => planned(next, 'tyres', m))).toEqual([500, 1700, 0]);
    const off = after(data, removeOnce(data, view, onceCosts(data)[0]));
    expect(onceCosts(off)[0].rows.map((r) => r.month)).toEqual([NOW]);
  });
});

describe('changing the whole list together', () => {
  const glasses = { ...tyres, id: 'glasses', name: 'Glasses', sort: 7 };
  const wants = (data: Data, month: string) => planned(data, 'w1', month) + planned(data, 'w2', month);
  const saveAll = (data: Data, drafts: OnceDraft[], gone: string[] = []) => saveOnces(data, outlook(data, TODAY), drafts, onceCosts(data).filter((c) => gone.includes(c.line.id)));

  it('saves new, changed and removed costs in one go', () => {
    const data = add(add(family()), { line: glasses, amount: 900, month: MAR });
    const course = { ...tyres, id: 'course', name: 'Course', sort: 8 };
    const changes = saveAll(data, [draft({ line: { ...tyres, name: 'Four tyres' }, amount: 3000, month: APR }), draft({ line: course, amount: 1200, month: NOW, parts: 3 })], ['glasses']);
    // The lines come first, because an amount needs a line to belong to. All amounts are one change.
    expect(changes.map((c) => c.do)).toEqual(['save-line', 'save-line', 'save-line', 'set-months']);
    const next = after(data, changes);
    expect(onceCosts(next).map((c) => [c.line.name, ...c.rows.map((r) => `${r.month} ${r.amount}`)])).toEqual([
      ['Course', `${NOW} 400`, `${FEB} 400`, `${MAR} 400`],
      ['Four tyres', `${APR} 3000`],
    ]);
  });

  it('is the same as saving them one by one', () => {
    const data = family();
    const drafts = [draft({ amount: 700, pots: ['wants'] }), draft({ line: glasses, amount: 1000, pots: ['wants', 'saving'] })];
    const single = drafts.reduce((d, one) => add(d, one), data);
    const places = (d: Data) => d.monthLines.map((m) => `${m.line_id} ${m.month} ${m.amount} ${JSON.stringify(Object.entries(m.taken ?? {}).sort())}`).sort();
    expect(places(after(data, saveAll(data, drafts)))).toEqual(places(single));
  });

  it('gives back what other lines gave up before anything is taken again', () => {
    // 1,000 of wants in the month: the first cost took 700, so 300 were left for the second.
    const both = add(add(family(), { amount: 700, pots: ['wants'] }), { line: glasses, amount: 1000, pots: ['wants'] });
    const share = (data: Data, id: string) => takenFrom(data, onceCosts(data).find((c) => c.line.id === id)!.rows).wants;
    expect([share(both, 'tyres'), share(both, 'glasses')]).toEqual([700, 300]);
    const swapped = after(both, saveAll(both, [draft({ line: glasses, amount: 800, pots: ['wants'] }), draft({ amount: 700, pots: ['wants'] })]));
    expect([share(swapped, 'glasses'), share(swapped, 'tyres'), wants(swapped, FEB)]).toEqual([800, 200, 0]);
    // The one that goes leaves its money to the other.
    const one = after(both, saveAll(both, [draft({ line: glasses, amount: 1000, pots: ['wants'] })], ['tyres']));
    expect([share(one, 'glasses'), wants(one, FEB)]).toEqual([1000, 0]);
    // A cost that nobody touched keeps what it took.
    const touched = after(both, saveAll(both, [draft({ amount: 100, pots: ['wants'] })]));
    expect([share(touched, 'tyres'), share(touched, 'glasses'), wants(touched, FEB)]).toEqual([100, 300, 600]);
  });

  it('leaves no trace of costs that were added and taken off again', () => {
    const data = family();
    const both = after(data, saveAll(data, [draft({ amount: 4000, parts: 2, pots: ['surprises', 'wants', 'saving'] }), draft({ line: glasses, amount: 5000, month: MAR, pots: ['saving'] })]));
    expect(after(both, saveAll(both, [], ['tyres', 'glasses'])).monthLines).toEqual([]);
    expect(saveAll(data, [])).toEqual([]);
  });

  it('knows what can still change of a cost', () => {
    const data = add(family(), { month: NOW, amount: 1500, parts: 3, pots: ['wants'] });
    const [cost] = onceCosts(data);
    expect(openPart(data, outlook(data, TODAY), cost)).toEqual({ amount: 1500, month: NOW, parts: 3, pots: ['wants'], behind: 0 });
    expect(openPart(data, outlook(data, '2027-02-26'), cost)).toEqual({ amount: 1000, month: FEB, parts: 2, pots: ['wants'], behind: 500 });
    expect(canChange(outlook(data, '2027-02-26'), cost)).toBe(true);
    expect(canChange(outlook(data, '2027-04-26'), cost)).toBe(false);
    // Paid this month: that part is behind you too.
    const paid = applyChange(data, { do: 'add-txns', rows: [txn('FNB', TODAY, -500, 'tyres')] });
    expect(openPart(paid, outlook(paid, TODAY), onceCosts(paid)[0])).toMatchObject({ amount: 1000, month: FEB, parts: 2, behind: 500 });
  });
});

describe('paid in another month than planned', () => {
  const pay = (data: Data, on: string, amount: number, today = on) => after(data, withPayments(data, today, [{ do: 'add-txns', rows: [txn('FNB', on, -amount, 'tyres')] }]));

  it('moves to the month it is paid in, so it does not count twice', () => {
    const data = add(family(), { month: MAR, amount: 1200 });
    const next = pay(data, TODAY, 1200);
    expect([NOW, FEB, MAR].map((m) => planned(next, 'tyres', m))).toEqual([1200, 0, 0]);
    const status = outlook(next, TODAY).status;
    expect(status.lines.find((s) => s.line.id === 'tyres')!.done).toBe(true);
    expect(status.behind).toBeCloseTo(0, 1);
  });

  it('takes the next parts first when a part is paid early', () => {
    const next = pay(add(family(), { month: NOW, amount: 1500, parts: 3 }), TODAY, 1200);
    expect([NOW, FEB, MAR].map((m) => planned(next, 'tyres', m))).toEqual([1200, 0, 300]);
  });

  it('keeps what wants gave up in the month it was planned for', () => {
    const data = add(family(), { month: FEB, amount: 1200, pots: ['wants'] });
    const next = pay(data, TODAY, 1200);
    expect(planned(next, 'w1', FEB) + planned(next, 'w2', FEB)).toBe(0);
    expect(left(next, FEB) - left(family(), FEB)).toBe(1000);
    // And gives it back when the cost is taken off after all.
    const unpaid = { ...next, txns: family().txns };
    const gone = after(unpaid, removeOnce(unpaid, outlook(unpaid, TODAY), onceCosts(unpaid)[0]));
    expect(planned(gone, 'w1', FEB) + planned(gone, 'w2', FEB)).toBe(1000);
  });

  it('leaves the plan alone when it only costs more than planned', () => {
    const data = add(family(), { month: NOW, amount: 1200 });
    const next = pay(data, TODAY, 1500);
    expect(next.monthLines).toEqual(data.monthLines);
    expect(outlook(next, TODAY).status.behind).toBeCloseTo(306, 0);
  });

  it('follows a statement that comes in after the month has turned', () => {
    // Planned for March, paid in February, and the statement is only added in March.
    const next = pay(add(family(), { month: MAR, amount: 1200 }), '2027-03-10', 1200, '2027-03-27');
    expect([FEB, MAR].map((m) => planned(next, 'tyres', m))).toEqual([1200, 0]);
  });

  const LATER = '2027-02-27';
  const open = (data: Data) => leftOpen(data, outlook(data, LATER), onceCosts(data)[0]);

  it('asks about a cost that nobody paid last month', () => {
    const data = add(family(), { month: NOW, amount: 1000, parts: 2 });
    expect(leftOpen(data, outlook(data, TODAY), onceCosts(data)[0])).toBe(0);
    expect(open(data)).toBe(500);
    expect(open(pay(data, '2027-02-03', 490, LATER))).toBe(0);
    expect(open(pay(data, '2027-02-03', 200, LATER))).toBe(300);
    const settle = (still: boolean) => after(data, settleOpen(data, outlook(data, LATER), onceCosts(data)[0], still));
    expect([NOW, FEB].map((m) => planned(settle(true), 'tyres', m))).toEqual([0, 1000]);
    expect([NOW, FEB].map((m) => planned(settle(false), 'tyres', m))).toEqual([0, 500]);
    // Paid late without answering: the payment settles it.
    const late = pay(data, LATER, 1000);
    expect([NOW, FEB].map((m) => planned(late, 'tyres', m))).toEqual([0, 1000]);
    expect(open(late)).toBe(0);
  });

  it('is gone once the only part of it is not needed any more', () => {
    const data = add(family(), { month: NOW, amount: 1000 });
    const none = after(data, settleOpen(data, outlook(data, LATER), onceCosts(data)[0], false));
    expect(onceCosts(none)).toEqual([]);
    expect(none.monthLines).toEqual([]);
  });

  it('keeps a part that is paid, whatever changes after it', () => {
    const data = pay(add(family(), { month: NOW, amount: 1500, parts: 3, pots: ['wants'] }), TODAY, 500);
    const view = outlook(data, TODAY);
    expect(openFrom(view, 'tyres')).toBe(FEB);
    const next = after(data, saveOnce(data, view, draft({ month: FEB, amount: 400 })));
    expect([NOW, FEB, MAR].map((m) => planned(next, 'tyres', m))).toEqual([500, 400, 0]);
    expect(planned(next, 'w1', NOW) + planned(next, 'w2', NOW)).toBe(500);
    const off = after(data, removeOnce(data, view, onceCosts(data)[0]));
    expect(onceCosts(off)[0].rows.map((r) => r.month)).toEqual([NOW]);
  });
});

describe('room for surprises', () => {
  const view = outlook(family(), TODAY);
  const late = (data: Data) => Object.entries(outlook(data, TODAY).plan!.late).filter(([, is]) => is).map(([kind]) => kind);

  it('is the most a cost can be with every goal still on time', () => {
    expect(late(family())).toEqual([]);
    for (const month of [NOW, FEB, MAR]) {
      const room = roomFor(view, month)!;
      expect(room).toBeGreaterThan(0);
      expect(late(add(family(), { month, amount: room }))).toEqual([]);
      expect(late(add(family(), { month, amount: room + 5 }))).not.toEqual([]);
    }
  });

  it('only looks at goals that can still be made, and at none once their dates are behind you', () => {
    const missed = family({ household: { ...family().household, loans_by: NOW } });
    expect(late(missed)).toEqual(['loan']);
    const room = roomFor(outlook(missed, TODAY), FEB)!;
    expect(late(add(missed, { month: FEB, amount: room }))).toEqual(['loan']);
    expect(late(add(missed, { month: FEB, amount: room + 5 })).length).toBeGreaterThan(1);
    expect(roomFor(view, '2028-01-25')).toBeNull();
  });
});

describe('old once-off costs', () => {
  it('stop being offered for new payments after two months', () => {
    const next = add(family());
    expect(stillComing(tyres, next, '2027-04-24')).toBe(true);
    expect(stillComing(tyres, next, '2027-05-26')).toBe(false);
  });
});
