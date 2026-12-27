import { describe, expect, it } from 'vitest';
import { applyChange, everyMonthFrom, loanNow, type Change } from '../src/data/changes.ts';
import { statementChanges, statementDrafts } from '../src/import/drafts.ts';
import { keysFor, planStatement } from '../src/import/match.ts';
import type { Statement } from '../src/import/types.ts';
import { compareMonths, daysAgo, dueDate, lineName, listOf } from '../src/lib/labels.ts';
import { balanceNow, loanAt } from '../src/lib/month.ts';
import { plannedFor } from '../src/lib/plan.ts';
import { spreadsheet } from '../src/lib/spreadsheet.ts';
import type { Data } from '../src/lib/types.ts';
import { line, sampleData, txn } from './sample.ts';

const after = (data: Data, changes: Change[]) => changes.reduce(applyChange, data);

/** An invented statement whose balances follow from its rows. */
function statement(rows: [date: string, what: string, amount: number, fee?: number][], over: Partial<Statement> = {}): Statement {
  let balance = over.opening ?? 5000;
  const made = rows.map(([on_date, what, amount, fee = 0]) => {
    balance += amount;
    return { on_date, what, amount, fee, balance: Math.round(balance * 100) / 100, hint: '' };
  });
  return { account: 'Capitec', from: '2027-02-01', to: '2027-02-26', opening: 5000, closing: Math.round(balance * 100) / 100, rows: made, pending: [], ...over };
}

/** What happens when someone uploads a statement and simply taps Save. */
function upload(data: Data, s: Statement, removed: string[] = []): Data {
  const plan = planStatement(s, data.txns);
  const { posted, pending } = statementDrafts(s, plan, data);
  return after(data, statementChanges(s, plan, posted, pending, removed, [], data));
}

describe('saving a statement', () => {
  const s = statement([['2027-02-02', 'Checkers Sample', -400], ['2027-02-20', 'Engen Sample', -600], ['2027-02-25', 'Cafe Sample', -50]], {
    pending: [{ on_date: '2027-02-26', what: 'Woolworths Sample', amount: -75.5, hint: '' }],
  });

  it('leaves the balance the bank shows, with pending purchases taken off once', () => {
    const data = upload(sampleData({ balances: [] }), s);
    expect(balanceNow(data, 'Capitec')?.amount).toBe(3874.5);
    expect(data.txns).toHaveLength(4);
    expect(data.txns.filter((t) => t.confirmed)).toHaveLength(3);
  });

  it('knows what was in the account on the last day of the pay month before', () => {
    const data = upload(sampleData({ balances: [] }), s);
    expect(balanceNow(data, 'Capitec', '2027-02-25')?.amount).toBe(4000);
  });

  it('sorts what it can', () => {
    const data = upload(sampleData({ balances: [] }), s);
    expect(data.txns.map((t) => t.line_id)).toEqual(['food', 'fuel', null, 'food']);
  });

  it('changes nothing when the same file is uploaded again', () => {
    const once = upload(sampleData({ balances: [] }), s);
    expect(upload(once, s)).toEqual(once);
  });

  it('finishes a pending purchase on the next statement, without counting it twice', () => {
    const once = upload(sampleData({ balances: [] }), s);
    const next = statement([['2027-02-27', 'Woolworths Sample', -75.5], ['2027-03-02', 'Checkers Sample', -100]], { from: '2027-02-27', to: '2027-03-10', opening: 3950 });
    const twice = upload(once, next);
    expect(twice.txns).toHaveLength(5);
    expect(twice.txns.every((t) => t.confirmed)).toBe(true);
    expect(balanceNow(twice, 'Capitec')?.amount).toBe(3774.5);
  });

  it('keeps the name and place someone typed, and takes the bank\u2019s date and amount', () => {
    const typed = txn('Capitec', '2027-02-19', -598, 'food', { id: 'mine', what: 'Petrol for the trip' });
    const data = upload(sampleData({ balances: [], txns: [typed] }), statement([['2027-02-20', 'Engen Sample', -600, 2]]));
    expect(data.txns).toHaveLength(1);
    expect(data.txns[0]).toMatchObject({ id: 'mine', what: 'Petrol for the trip', line_id: 'food', on_date: '2027-02-20', amount: -600, confirmed: true });
  });

  it('knows a payment that was typed without the cents', () => {
    const typed = [txn('Capitec', '2027-02-20', -599, 'fuel', { id: 'mine' }), txn('Capitec', '2027-02-20', -598, 'fuel', { id: 'other' })];
    const data = sampleData({ balances: [], txns: typed });
    const plan = planStatement(statement([['2027-02-20', 'Engen Sample', -599.4]]), data.txns);
    expect(plan.proven.map((p) => [p.entry.id, p.row.amount])).toEqual([['mine', -599.4]]);
    // An exact match goes first, however close the other one is.
    const both = planStatement(statement([['2027-02-20', 'Engen Sample', -599.4], ['2027-02-21', 'Engen Sample', -599]]), data.txns.slice(0, 1));
    expect(both.proven.map((p) => p.row.amount)).toEqual([-599]);
    expect(both.fresh.map((f) => f.row.amount)).toEqual([-599.4]);
  });

  it('removes only what someone agreed to remove', () => {
    const wrong = txn('Capitec', '2027-02-05', -999, 'food', { id: 'wrong' });
    const kept = txn('Capitec', '2027-02-06', -111, 'food', { id: 'kept' });
    const data = sampleData({ balances: [], txns: [wrong, kept] });
    expect(planStatement(s, data.txns).missing.map((t) => t.id)).toEqual(['wrong', 'kept']);
    expect(upload(data, s, ['wrong']).txns.map((t) => t.id)).toContain('kept');
    expect(upload(data, s, ['wrong']).txns.map((t) => t.id)).not.toContain('wrong');
  });

  it('suggests "money for others" for money that came in and went straight out', () => {
    const passed = statement([['2027-02-03', 'Payment Received', 1000], ['2027-02-03', 'Cash Sent', -1010, 10]]);
    const drafts = statementDrafts(passed, planStatement(passed, []), sampleData()).posted;
    expect(drafts.map((d) => [d.passed, d.line_id])).toEqual([[true, 'others'], [true, 'others']]);
    expect(keysFor('Capitec', passed.rows)).toHaveLength(2);
  });
});

describe('a loan', () => {
  it('is brought up to date from the figure in the bank\u2019s app', () => {
    const data = sampleData();
    const loan = loanAt('Capitec', data)!;
    expect(loan.id).toBe('loan');
    expect(loanAt('FNB', data)).toBeNull();
    const saved = after(data, [loanNow(loan, -18500.5, '2027-02-10')]).debts.find((d) => d.id === 'loan')!;
    expect(saved).toEqual({ ...loan, balance: 18500.5, balance_on: '2027-02-10' });
    // With two loans at one bank nobody can tell which one it is.
    expect(loanAt('Capitec', { debts: [loan, { ...loan, id: 'other' }] })).toBeNull();
  });
});

describe('changing the budget', () => {
  it('keeps the old amount for months that are already behind you', () => {
    const data = sampleData();
    const food = data.lines.find((l) => l.id === 'food')!;
    const next = after(data, everyMonthFrom(data, { ...food, amount: 5000 }, '2027-02-25'));
    const now = next.lines.find((l) => l.id === 'food')!;
    const planned = ['2026-12-25', '2027-01-25', '2027-02-25', '2027-03-25'].map((m) => plannedFor(now, m, next.monthLines));
    expect(planned).toEqual([6000, 6000, 5000, 5000]);
  });

  it('starts a new line in the month it was made for', () => {
    const data = sampleData();
    const changes = everyMonthFrom(data, line({ id: 'pets', grp: 'daily', slot: 'other', amount: 300, account: 'FNB' }), '2027-02-25');
    // The amounts of single months belong to a line, so the line has to be there first.
    expect(changes.map((c) => c.do)).toEqual(['save-line', 'set-months']);
    const next = after(data, changes);
    const pets = next.lines.find((l) => l.id === 'pets')!;
    expect(['2026-12-25', '2027-01-25', '2027-02-25', '2027-03-25'].map((m) => plannedFor(pets, m, next.monthLines))).toEqual([0, 0, 300, 300]);
  });

  it('drops a once-only amount for the month the new amount starts in', () => {
    const data = sampleData({ monthLines: [{ line_id: 'food', month: '2027-02-25', amount: 100 }] });
    const food = data.lines.find((l) => l.id === 'food')!;
    expect(after(data, everyMonthFrom(data, { ...food, amount: 5000 }, '2027-02-25')).monthLines.find((m) => m.month === '2027-02-25')).toBeUndefined();
  });

  it('replaces a rule for the same words instead of keeping both', () => {
    const data = sampleData({ rules: [{ id: 'a', pattern: 'sample spar', line_id: 'food' }] });
    expect(after(data, [{ do: 'add-rules', rules: [{ id: 'b', pattern: 'sample spar', line_id: 'fuel' }] }]).rules).toEqual([{ id: 'b', pattern: 'sample spar', line_id: 'fuel' }]);
  });
});

describe('labels', () => {
  it('finds the day a line is due inside its pay month', () => {
    const due = (day: number | null, month: string) => dueDate(line({ id: 'x', grp: 'home', slot: 'rent', amount: 1, account: 'FNB', due_day: day }), month);
    expect(due(26, '2027-01-25')).toBe('2027-01-26');
    expect(due(1, '2026-12-25')).toBe('2027-01-01');
    expect(due(31, '2027-02-25')).toBe('2027-02-28');
    expect(due(null, '2027-01-25')).toBeNull();
  });

  it('names twins after their account', () => {
    const wants = [line({ id: 'w1', name: 'Wants', grp: 'wants', slot: 'wants', amount: 1, account: 'FNB' }), line({ id: 'w2', name: 'Wants', grp: 'wants', slot: 'wants', amount: 1, account: 'Capitec' })];
    expect(wants.map((w) => lineName(w, { lines: wants }))).toEqual(['Wants (FNB)', 'Wants (Capitec)']);
    expect(lineName(wants[0], { lines: [wants[0]] })).toBe('Wants');
  });

  it('writes a list the way people say it', () => {
    expect([listOf(['a']), listOf(['a', 'b']), listOf(['a', 'b', 'c'])]).toEqual(['a', 'a and b', 'a, b and c']);
  });

  it('says when, in words', () => {
    expect([daysAgo('2027-02-10', '2027-02-10'), daysAgo('2027-02-09', '2027-02-10'), daysAgo('2027-02-01', '2027-02-10')]).toEqual(['today', 'yesterday', '1 Feb']);
    expect(compareMonths('2027-06-25', '2027-07-25')).toBe('one month before your goal');
    expect(compareMonths('2028-01-25', '2027-07-25')).toBe('6 months after your goal');
    expect(compareMonths('2027-07-25', '2027-07-25')).toBe('right on your goal');
  });
});

describe('the spreadsheet', () => {
  it('has real dates and amounts in date order, and text that cannot run anything', () => {
    const file = spreadsheet(
      [txn('Capitec', '2027-02-10', -80, 'food', { what: '=HYPERLINK("x")\u0001', confirmed: true }), txn('FNB', '2027-02-01', 12.5, null, { what: 'Bread & <milk>' })],
      sampleData(),
    );
    const rows = [...new TextDecoder().decode(file).matchAll(/<row r="\d+">(.*?)<\/row>/g)].map(([, row]) => [...row.matchAll(/<c r="(\w+)" s="(\d)"[^>]*>(?:<is><t[^>]*>|<v>)(.*?)</g)].map(([, ...cell]) => cell.join(' ')));
    expect(rows[0].map((cell) => cell.slice(5))).toEqual(['Date', 'Account', 'Name', 'Amount', 'Category', 'Part of the budget', 'On a statement']);
    expect(rows[1]).toEqual(['A2 2 46419', 'B2 0 FNB', 'C2 0 Bread &amp; &lt;milk&gt;', 'D2 3 12.5', 'E2 0 ', 'F2 0 ', 'G2 0 no']);
    expect(rows[2]).toEqual(['A3 2 46428', 'B3 0 Capitec', 'C3 0 =HYPERLINK(&quot;x&quot;)', 'D3 3 -80', 'E3 0 food', 'F3 0 Food and daily costs', 'G3 0 yes']);
  });
});
