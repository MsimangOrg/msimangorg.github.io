import { describe, expect, it } from 'vitest';
import { applyChange, blankLine, dropLine, saveLine, type Change } from '../src/data/changes.ts';
import { changesBetween, putBack } from '../src/data/demo.ts';
import { entriesFrom, type HistoryRow } from '../src/lib/history.ts';
import type { Data } from '../src/lib/types.ts';
import { balance, investment, line, sampleData, txn, worth } from './sample.ts';

const DAY = '2027-01-28';
/** Keeps the same history as the database does: one row for each thing that changed, the newest first. */
function family(start: Data) {
  let data = start;
  let rows: HistoryRow[] = [];
  let clock = 0;
  const to = (next: Data, who: string | null, undo = false) => {
    const at = `${DAY}T10:${String(clock++).padStart(2, '0')}:00.000Z`;
    for (const change of changesBetween(data, next)) rows = [{ id: rows.length + 1, at, who, undo, ...change } as HistoryRow, ...rows];
    data = next;
  };
  return {
    save: (changes: Change[], who = 'me') => to(changes.reduce(applyChange, data), who),
    undo(ids: number[], who = 'me') {
      to(putBack(data, rows.filter((r) => ids.includes(r.id))), who, true);
    },
    note(event: string, device?: string, time = '11:00') {
      rows = [{ id: rows.length + 1, at: `${DAY}T${time}:00.000Z`, who: 'me', undo: false, tbl: 'safety', was: null, now: { event, device } } as HistoryRow, ...rows];
    },
    entries: () => entriesFrom(rows, data),
    get data() {
      return data;
    },
  };
}
const shop = txn('Capitec', DAY, -250, 'food', { id: 'shop', what: 'Corner shop' });

describe('the words in the history', () => {
  it('say what was typed in, with the balance after it', () => {
    const f = family(sampleData());
    f.save([{ do: 'add-balances', rows: [balance('Capitec', DAY, 750)] }, { do: 'add-txns', rows: [shop] }]);
    const [entry] = f.entries();
    expect(entry.facts).toEqual(['Added Corner shop, R250 from Capitec, for food', 'New Capitec balance: R750']);
    expect(entry).toMatchObject({ about: 'txns', who: 'me', undo: false, can: 'undo' });
  });

  it('say what was different before', () => {
    const f = family(sampleData({ txns: [shop] }));
    f.save([{ do: 'save-txns', rows: [{ ...shop, amount: -205, line_id: null }] }]);
    f.save([{ do: 'save-line', line: { ...f.data.lines.find((l) => l.id === 'food')!, amount: 5500 } }]);
    f.save([{ do: 'set-months', rows: [{ line_id: 'food', month: '2027-02-25', amount: 5000 }] }]);
    f.save([{ do: 'set-months', rows: [{ line_id: 'food', month: '2027-02-25', amount: null }] }]);
    f.save([{ do: 'save-debt', debt: { ...f.data.debts.find((d) => d.id === 'od')!, credit_limit: 39000 } }]);
    f.save([{ do: 'save-debt', debt: { ...f.data.debts.find((d) => d.id === 'loan')!, balance: 8000, rate: 0.255 } }]);
    f.save([{ do: 'save-household', patch: { loans_by: '2027-08-25' } }]);
    f.save([{ do: 'add-rules', rules: [{ id: 'r', pattern: 'corner*', line_id: 'food' }] }]);
    f.save([{ do: 'remove-txns', ids: ['shop'] }]);
    expect(f.entries().map((e) => e.facts.join(' | '))).toEqual([
      'Removed Corner shop, R205 from Capitec',
      '\u201ccorner\u2026\u201d goes to food by itself',
      'Goal for the loans: 25 July 2027 is now 25 August 2027',
      'loan: R9,000 owed is now R8,000 owed, 24% interest is now 25.5% interest',
      'od: no limit is now a limit of R39,000',
      'food, February: R5,000 is now the normal amount',
      'food, February: R5,000',
      'food: R6,000 a month is now R5,500 a month',
      'Corner shop: R250 is now R205, food is now no category',
    ]);
  });

  it('say from which month on something is different, and not what that took', () => {
    const start = sampleData({ monthLines: [{ line_id: 'food', month: '2027-06-25', amount: 7000 }] });
    const f = family(start);
    const line = (id: string) => f.data.lines.find((l) => l.id === id)!;
    const pets = { ...blankLine(f.data, 'pets', 'daily', 'FNB'), name: 'Pets' };
    f.save(saveLine(f.data, line('food'), 5500, '2027-03-25', 'every'));
    f.save(saveLine(f.data, pets, 300, '2027-02-25', 'month'));
    f.save(saveLine(f.data, line('pets'), 250, '2027-04-25', 'every'));
    f.save(dropLine(f.data, line('food'), '2027-05-25', 'every'));
    f.save(dropLine(f.data, line('fuel'), '2027-02-25', 'month'));
    f.save(saveLine(f.data, { ...blankLine(f.data, 'gym', 'home', 'FNB'), name: 'Gym' }, 400, '2028-01-25', 'every'));
    expect(f.entries().map((e) => e.facts.join(' | '))).toEqual([
      'New in the budget: Gym, R400 a month from January 2028 on',
      'fuel, February: R0',
      'Took food out of the budget from May on',
      'Put Pets back in the budget from April on',
      'New in the budget: Pets | Pets, February: R300',
      'food: R6,000 a month is now R5,500 a month from March on',
    ]);
    // Each of them can be taken back in one go, the newest first.
    for (let n = 0; n < 6; n++) f.undo(f.entries().find((e) => e.can === 'undo' && !e.undo)!.ids);
    expect(changesBetween(start, f.data)).toEqual([]);
  });

  it('say what happened to goals and investments', () => {
    const f = family(sampleData());
    const fund = investment({ id: 'fund', name: 'Unit trust', place: 'Sample Invest' });
    f.save([{ do: 'save-investment', investment: fund }, { do: 'add-values', rows: [worth('fund', DAY, 12000)] }]);
    f.save([{ do: 'save-investment', investment: { ...fund, goal: 50000, goal_by: '2029-01-25', growth: 0.085 } }]);
    f.save([{ do: 'save-investment', investment: { ...fund, goal: 50000, goal_by: '2029-01-25', growth: 0.085, later: 4000 } }]);
    f.save([{ do: 'save-line', line: { ...f.data.lines.find((l) => l.id === 'save')!, investment_id: 'fund' } }]);
    f.save([{ do: 'save-debt', debt: { ...f.data.debts.find((d) => d.id === 'car')!, extra: 500 } }]);
    f.save([{ do: 'save-household', patch: { overdraft_by: '2027-06-25' } }]);
    f.save([{ do: 'add-balances', rows: [balance('FNB', DAY, -20500)] }]);
    f.save([{ do: 'save-investment', investment: { ...f.data.investments[0], archived: true } }]);
    expect(f.entries().map((e) => e.facts.join(' | '))).toEqual([
      'Took Unit trust off the investments',
      'New FNB balance: R20,500 overdrawn',
      'Goal for the overdraft: 25 July 2027 is now 25 June 2027',
      'car: an extra that the plan works out is now R500 extra a month',
      'save: no investment is now Unit trust',
      'Unit trust: R0 more a month after the debts is now R4,000 more a month after the debts',
      'Unit trust: no goal is now a goal of R50,000, no date is now by 25 January 2029, 0% a year is now 8.5% a year',
      'New investment: Unit trust | Unit trust: worth R12,000',
    ]);
  });

  it('do not call it a change when a part of the app is new', () => {
    const f = family(sampleData());
    // This is how the database remembers a loan from before there were extras.
    const { extra: _extra, began: _began, ...was } = f.data.debts[1];
    const row = { id: 1, at: `${DAY}T10:00:00.000Z`, who: 'me', undo: false, tbl: 'debts', was, now: { ...f.data.debts[1], balance: 8000 } } as unknown as HistoryRow;
    expect(entriesFrom([row], f.data)[0].facts).toEqual(['loan: R9,000 owed is now R8,000 owed']);
  });

  it('count when there are many', () => {
    const f = family(sampleData());
    f.save([{ do: 'add-txns', rows: [1, 2, 3, 4].map((n) => txn('FNB', DAY, -n)) }, { do: 'add-balances', rows: [balance('FNB', DAY, 5)] }]);
    expect(f.entries()[0].short).toEqual(['4 payments added', '1 balance added']);
    expect(f.entries()[0].facts).toHaveLength(5);
  });

  it('name the device of a sign-in', () => {
    const f = family(sampleData());
    f.note('signed-in', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148');
    f.note('code-on');
    expect(f.entries()[0]).toMatchObject({ facts: ['Turned the sign-in code on', 'Signed in on iPhone'].reverse(), can: 'never' });
  });

  it('only keep a password without its sign-in code when the code never came', () => {
    const [phone, computer] = ['iPhone', 'Windows NT'].map((name) => `Mozilla/5.0 (${name})`);
    const f = family(sampleData());
    f.note('password-right', phone, '11:00');
    f.note('password-right', computer, '11:01');
    f.note('signed-in', phone, '11:02');
    const says = () => f.entries().map((e) => e.facts.join(' | '));
    expect(says()).toEqual(['Signed in on iPhone', 'Typed the password, but not the sign-in code yet, on Windows computer']);
    f.note('password-right', phone, '12:00');
    f.note('signed-in', phone, '12:30');
    expect(says().slice(0, 2)).toEqual(['Signed in on iPhone', 'Typed the password, but not the sign-in code yet, on iPhone']);
  });

  it('say who made a family code, and who took it back', () => {
    const f = family(sampleData());
    f.note('family-code');
    f.note('family-code-back', undefined, '11:05');
    expect(f.entries().map((e) => e.facts[0])).toEqual(['Took the family code back', 'Made a family code']);
  });
});

describe('undoing', () => {
  it('brings everything back, and can be undone itself', () => {
    const start = sampleData({ txns: [shop] });
    const f = family(start);
    const cost = line({ id: 'tyres', grp: 'once', slot: 'other', amount: 0, account: 'FNB' });
    f.save([
      { do: 'save-line', line: cost },
      { do: 'set-months', rows: [{ line_id: 'tyres', month: '2027-01-25', amount: 1800 }] },
      { do: 'add-txns', rows: [txn('FNB', DAY, -1800, 'tyres', { id: 'paid' })] },
      { do: 'save-txns', rows: [{ ...shop, amount: -300 }] },
    ]);
    const changed = f.data;
    f.undo(f.entries()[0].ids);
    expect(changesBetween(start, f.data)).toEqual([]);
    expect(f.entries().map((e) => e.can)).toEqual(['undo', 'undone']);
    f.undo(f.entries()[0].ids);
    expect(changesBetween(changed, f.data)).toEqual([]);
    // Done, undone and done again: the first one counts again.
    expect(f.entries().map((e) => e.can)).toEqual(['undo', 'undone', 'undo']);
  });

  it('is not offered where a later change would get lost', () => {
    const f = family(sampleData({ txns: [shop] }));
    f.save([{ do: 'save-txns', rows: [{ ...shop, amount: -300 }] }]);
    f.save([{ do: 'save-txns', rows: [{ ...shop, amount: -350 }] }], 'you');
    f.save([{ do: 'add-txns', rows: [txn('FNB', DAY, -10)] }]);
    expect(f.entries().map((e) => e.can)).toEqual(['undo', 'undo', 'changed']);
    // Once the later one is undone, the earlier one can be.
    f.undo(f.entries()[1].ids);
    expect(f.entries().map((e) => e.can)).toEqual(['undo', 'undo', 'undone', 'undo']);
  });

  it('keeps a new budget line that has payments of its own', () => {
    const f = family(sampleData());
    f.save([{ do: 'save-line', line: line({ id: 'pets', grp: 'daily', slot: 'other', amount: 300, account: 'FNB' }) }]);
    expect(f.entries()[0].can).toBe('undo');
    f.save([{ do: 'add-txns', rows: [txn('FNB', DAY, -80, 'pets')] }]);
    expect(f.entries().map((e) => e.can)).toEqual(['undo', 'changed']);
  });

  it('keeps a new investment that has a value or a budget line of its own', () => {
    for (const later of [
      { do: 'add-values', rows: [worth('fund', DAY, 900)] },
      { do: 'save-line', line: { ...sampleData().lines.find((l) => l.id === 'save')!, investment_id: 'fund' } },
    ] satisfies Change[]) {
      const f = family(sampleData());
      f.save([{ do: 'save-investment', investment: investment({ id: 'fund' }) }]);
      expect(f.entries()[0].can).toBe('undo');
      f.save([later]);
      expect(f.entries().map((e) => e.can)).toEqual(['undo', 'changed']);
    }
  });

  it('sees one save that touched the same thing twice as one change', () => {
    const f = family(sampleData({ txns: [shop] }));
    const at = `${DAY}T12:00:00.000Z`;
    const row = (id: number, was: number, now: number) => ({ id, at, who: 'me', undo: false, tbl: 'txns', was: { ...shop, amount: was }, now: { ...shop, amount: now } }) as HistoryRow;
    expect(entriesFrom([row(2, -300, -350), row(1, -250, -300)], f.data).map((e) => [e.can, e.ids])).toEqual([['undo', [2, 1]]]);
  });
});
