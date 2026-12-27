import { describe, expect, it } from 'vitest';
import { cleanWhat } from '../src/import/layout.ts';
import { closingNow, keysFor, pairUp, payMonthBalances, planStatement } from '../src/import/match.ts';
import { inAndOut, ruleFrom, ruleMatches, sortInto } from '../src/import/sort.ts';
import { readStatement } from '../src/import/statement.ts';
import type { Page, Piece } from '../src/import/types.ts';
import { line, txn } from './sample.ts';

/* Invented statements, laid out the way the two banks print theirs. */

const at = (x: number, y: number, s: string, w = s.length * 4.4): Piece => ({ s, x, y, w });
/** Numbers are printed against the right-hand edge of their column. */
const right = (edge: number, y: number, s: string): Piece => at(edge - s.length * 4.4, y, s);
const spaced = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const comma = (n: number) => Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

interface Made { date: string; what: string; hint?: string; amount: number; fee?: number; more?: string }

function capitec(rows: Made[], opening: number, over: { from?: string; to?: string; closing?: number; pending?: [string, string, string][] } = {}): Page[] {
  let balance = opening;
  const table: Page = [
    at(35, 38, 'Date'), at(84.6, 38, 'Description', 44), at(286.6, 38, 'Category', 34.6), at(372, 38, 'Money In', 34.6), at(424, 38, 'Money Out', 41), at(496, 38, 'Fee*', 17), at(529.5, 38, 'Balance', 30.6),
  ];
  let y = 52;
  for (const r of rows) {
    balance += r.amount - (r.fee ?? 0);
    table.push(at(34.4, y, r.date, 40), at(83.8, y, r.what), at(285.8, y, r.hint ?? 'Uncategorised', 50));
    if (r.amount) table.push(right(r.amount > 0 ? 406 : 464.7, y, spaced(r.amount)));
    if (r.fee) table.push(right(512.4, y, `-${r.fee.toFixed(2)}`));
    table.push(right(559.4, y, spaced(balance)));
    if (r.more) table.push(at(83.9, (y += 12), r.more));
    y += 12;
  }
  table.push(at(479, y, '* Includes VAT at 15%'));
  if (over.pending) {
    table.push(at(40, y + 30, 'Pending Card Transactions'));
    over.pending.forEach(([d, what, amount], i) => table.push(at(34.3, y + 55 + i * 12, d, 40), at(83.3, y + 55 + i * 12, what), right(558.4, y + 55 + i * 12, amount)));
  }
  const cover: Page = [
    at(478, 99, 'Capitec Bank Limited'),
    at(34, 236, 'From Date:'), at(164, 236, over.from ?? '01/02/2027'), at(216, 236, 'Opening Balance:', 63), at(358, 236, `R${spaced(opening)}`),
    at(34, 248, 'To Date:'), at(164, 248, over.to ?? '26/02/2027'), at(216, 248, 'Closing Balance:', 60), at(363, 248, `R${spaced(over.closing ?? balance)}`),
  ];
  return [cover, table];
}

function fnb(rows: Made[], opening: number, period = '24 December 2026 to 24 January 2027'): Page[] {
  const dr = (n: number) => `${comma(n)} ${n < 0 ? 'Dr' : 'Cr'}`;
  let balance = opening;
  const page: Page = [
    at(409, 139, 'fnb.co.za'), at(374, 298, `Statement Period : ${period}`), at(11, 385, 'Transactions in RAND (ZAR)'),
    at(16, 408, 'Date', 16), at(208, 408, 'Description', 40), at(436.8, 408, 'Amount', 27.7), at(498.7, 408, 'Balance', 27.9), at(554, 408, 'Bank', 18),
  ];
  rows.forEach((r, i) => {
    balance += r.amount;
    const y = 430 + i * 10;
    page.push(at(12.2, y, r.date, 20.5));
    if (r.what) page.push(at(37.7, y, r.what));
    if (r.more) page.push(at(309, y, r.more));
    page.push(r.amount > 0 ? at(447, y, `${comma(r.amount)}Cr`, 32.6) : right(472.6, y, comma(r.amount)));
    page.push(right(536.5, y, `${comma(balance)}${balance > 0 ? 'Cr' : ''}`));
  });
  page.push(at(19.7, 332, 'Opening Balance'), at(175, 332, dr(opening)), at(19.7, 342, 'Closing Balance'), at(175, 342, dr(balance)));
  return [page];
}

const sampleCapitec = () =>
  capitec(
    [
      { date: '02/02/2027', what: 'Pick n Pay Sampletown (Card 1234)', hint: 'Groceries', amount: -250.5 },
      { date: '03/02/2027', what: 'Banking App Cash Sent: C*******999', hint: 'Cash Withdrawal', amount: -500, fee: 10 },
      { date: '10/02/2027', what: 'Banking App Immediate Payment: A Very', hint: 'Digital Payments', amount: -1000, fee: 1, more: 'Long Name' },
      { date: '24/02/2027', what: 'Payment Received: Salary Transfer 1234567890', hint: 'Salary', amount: 10000 },
      { date: '26/02/2027', what: 'Monthly Account Admin Fee', hint: 'Fees', amount: 0, fee: 7.5 },
    ],
    1500,
    { pending: [['25/02/2027', 'Bolt Sampletown (Card 1234)', '-R60.00']] },
  );

describe('Capitec statements', () => {
  const s = readStatement(sampleCapitec());

  it('reads every line, with fees, long names and pending purchases', () => {
    expect(s).toMatchObject({ account: 'Capitec', from: '2027-02-01', to: '2027-02-26', opening: 1500, closing: 9731 });
    expect(s.rows.map((r) => [r.on_date, r.what, r.amount, r.fee])).toEqual([
      ['2027-02-02', 'Pick n Pay Sampletown', -250.5, 0],
      ['2027-02-03', 'Cash Sent', -510, 10],
      ['2027-02-10', 'Immediate Payment: A Very Long Name', -1001, 1],
      ['2027-02-24', 'Payment Received: Salary Transfer', 10000, 0],
      ['2027-02-26', 'Monthly Account Admin Fee', -7.5, 7.5],
    ]);
    expect(s.pending).toEqual([{ on_date: '2027-02-25', what: 'Bolt Sampletown', amount: -60, hint: '' }]);
    expect(closingNow(s)).toBe(9671);
  });

  it('knows the balance on the last day of the pay month', () => {
    expect(payMonthBalances(s)).toEqual([{ on_date: '2027-02-24', amount: 9738.5 }]);
  });

  it('refuses a statement that does not add up', () => {
    const changed = sampleCapitec();
    const amount = changed[1].find((p) => p.s === '-250.50')!;
    amount.s = '-150.50';
    expect(() => readStatement(changed)).toThrow(/Line 1 .*does not add up/);
    expect(() => readStatement(capitec([{ date: '02/02/2027', what: 'Shop', amount: -10 }], 100, { closing: 55 }))).toThrow(/bank says R55/);
  });

  it('refuses other files in words that help', () => {
    expect(() => readStatement([[at(1, 1, 'Dear customer')]])).toThrow(/not a Capitec or FNB statement/);
    expect(() => readStatement([[], []])).toThrow(/picture without any text/);
  });
});

describe('FNB statements', () => {
  it('reads debits, credits and nameless fees across a new year', () => {
    const s = readStatement(
      fnb(
        [
          { date: '28 Dec', what: 'POS Purchase Shoprite', more: '400000*1234 27 Dec', amount: -300 },
          { date: '04 Jan', what: 'FNB App Payment To Someone', amount: -1200.4 },
          { date: '24 Jan', what: '', amount: -69 },
          { date: '24 Jan', what: 'Payment 1Day Cr Payroll', amount: 9000 },
        ],
        -2000,
      ),
    );
    expect(s).toMatchObject({ account: 'FNB', from: '2026-12-24', to: '2027-01-24', opening: -2000, closing: 5430.6 });
    expect(s.rows.map((r) => [r.on_date, r.what, r.amount, r.balance])).toEqual([
      ['2026-12-28', 'Shoprite', -300, -2300],
      ['2027-01-04', 'Payment To Someone', -1200.4, -3500.4],
      ['2027-01-24', 'Bank fee', -69, -3569.4],
      ['2027-01-24', 'Payment 1Day Cr Payroll', 9000, 5430.6],
    ]);
  });
});

describe('reading a statement into the app', () => {
  const s = readStatement(sampleCapitec());

  it('adds nothing the second time', () => {
    const keys = keysFor('Capitec', s.rows);
    const first = planStatement(s, []);
    expect(first.fresh).toHaveLength(5);
    expect(first.pending).toHaveLength(1);
    const saved = s.rows.map((r, i) => txn('Capitec', r.on_date, r.amount, null, { ext_key: keys[i], confirmed: true }));
    const waiting = txn('Capitec', '2027-02-25', -60);
    const again = planStatement(s, [...saved, waiting]);
    expect(again).toMatchObject({ fresh: [], proven: [], known: 5, pending: [], missing: [] });
  });

  it('proves what was typed in, fee or no fee, and points out what is missing', () => {
    const typed = [
      txn('Capitec', '2027-02-01', -250.5, 'food'),
      txn('Capitec', '2027-02-03', -500, 'family'),
      txn('Capitec', '2027-02-09', -75, 'food', { what: 'Never happened' }),
      txn('FNB', '2027-02-02', -250.5, 'food'),
    ];
    const plan = planStatement(s, typed);
    expect(plan.proven.map((p) => [p.entry.id, p.row.amount])).toEqual([[typed[0].id, -250.5], [typed[1].id, -510]]);
    expect(plan.fresh).toHaveLength(3);
    expect(plan.missing.map((t) => t.what)).toEqual(['Never happened']);
  });

  it('turns a pending purchase into the finished one', () => {
    const pending = txn('Capitec', '2027-01-31', -250.5, 'food', { source: 'statement' });
    const plan = planStatement(s, [pending]);
    expect(plan.proven[0].entry.id).toBe(pending.id);
  });

  it('tells two identical lines apart, the same way every time', () => {
    const row = { on_date: '2027-02-02', what: 'A', amount: -50, fee: 0, balance: 100, hint: '' };
    expect(keysFor('X', [row, { ...row, amount: 50, balance: 150 }, row])).toEqual(['X|2027-02-02|-50.00|100.00', 'X|2027-02-02|50.00|150.00', 'X|2027-02-02|-50.00|100.00|2']);
  });

  it('uses each entry once and takes the closest date', () => {
    const rows = [{ on_date: '2027-02-05', what: 'Shop', amount: -20 }, { on_date: '2027-02-06', what: 'Shop', amount: -20 }];
    const entries = [txn('X', '2027-02-06', -20), txn('X', '2027-02-03', -20)];
    const pairs = pairUp(rows, entries, 5);
    expect(pairs.get(rows[1])).toBe(entries[0]);
    expect(pairs.get(rows[0])).toBe(entries[1]);
  });
});

describe('sorting', () => {
  const lines = [
    line({ id: 'pay', grp: 'income', slot: 'salary', amount: 1, account: 'FNB' }),
    line({ id: 'food', grp: 'daily', slot: 'groceries', amount: 1, account: 'Capitec' }),
    line({ id: 'eat', grp: 'daily', slot: 'takeaways', amount: 1, account: 'Capitec' }),
    line({ id: 'ride', grp: 'transport', slot: 'rides', amount: 1, account: 'Capitec' }),
    line({ id: 'med', grp: 'daily', slot: 'medical', amount: 1, account: 'Capitec' }),
    line({ id: 'want1', grp: 'wants', slot: 'wants', amount: 1, account: 'FNB' }),
    line({ id: 'want2', grp: 'wants', slot: 'wants', amount: 1, account: 'Capitec' }),
    line({ id: 'fam', grp: 'giving', slot: 'family', amount: 1, account: 'Capitec' }),
    line({ id: 'swim', grp: 'home', slot: 'other', amount: 1, account: 'Capitec' }),
  ];
  const rules = [
    { id: '1', pattern: 'mom', line_id: 'fam' },
    { id: '2', pattern: 'swim school', line_id: 'swim' },
    { id: '3', pattern: 'mr price', line_id: 'want1' },
  ];
  const sort = (what: string, amount = -10, account = 'Capitec', hint = '') => sortInto({ what, amount, account, hint }, lines, rules);

  it('knows common shops and services', () => {
    expect(sort('Checkers Sixty60 Cape Town')).toBe('food');
    expect(sort('Dl*Uber')).toBe('ride');
    expect(sort('Uber Eats')).toBe('eat');
    // Mr D brings the groceries, unless the name says which takeaway it was.
    expect(sort('Mr D Cape Town')).toBe('food');
    expect(sort('Credit Voucher Vouch Mrd', 50)).toBe('food');
    expect(sort('Mr D Kfc Sampletown')).toBe('eat');
    expect(sort('Payment 1Day Cr - Payroll', 900, 'FNB')).toBe('pay');
  });

  it('puts the family\u2019s own rules first and picks the line for the account', () => {
    expect(sort('Immediate Payment: Mom')).toBe('fam');
    expect(sort('Momentum Insure')).toBeNull();
    expect(sort('Swim School Woolworths Branch')).toBe('swim');
    expect(sort('Mr Price Sampletown', -10, 'Capitec')).toBe('want2');
    expect(sort('Mr Price Sampletown', -10, 'FNB')).toBe('want1');
  });

  it('puts grooming on its own line, or with the wants while there is none', () => {
    const own = [...lines, line({ id: 'groom', grp: 'wants', slot: 'grooming', amount: 1, account: 'Capitec' })];
    const both = (what: string, hint = '') => [own, lines].map((list) => sortInto({ what, amount: -10, account: 'Capitec', hint }, list, rules));
    for (const what of ['Avon Sampletown', 'Samplenailbar', 'City Barbers', 'Hair By Sample']) expect(both(what)).toEqual(['groom', 'want2']);
    expect(both('Sample Studio', 'Personal Care')).toEqual(['groom', 'want2']);
    expect(both('Spar Sampletown')).toEqual(['food', 'food']);
    expect(both('Mr Price Sampletown')).toEqual(['want2', 'want2']);
  });

  it('uses the bank\u2019s label last, and leaves the rest for a person', () => {
    expect(sort('Sample Family Practice', -10, 'Capitec', 'Doctors & Therapists')).toBe('med');
    expect(sort('Cash Sent')).toBeNull();
    expect(sort('Payment Received', 100, 'Capitec', 'Groceries')).toBeNull();
  });

  it('makes a sensible rule from a description', () => {
    expect(ruleFrom('Immediate Payment: Aunt Sample')).toBe('aunt sample');
    expect(ruleFrom('Fakeshop Sampletown')).toBe('fakeshop sampletown');
    expect(ruleFrom('Payment To Swim School 12')).toBe('swim school');
    const long = 'x'.repeat(100);
    expect(ruleFrom(long)).toHaveLength(80);
    expect(ruleMatches(ruleFrom(long), long)).toBe(true);
    expect(ruleMatches('telkom*', 'Telkommobi')).toBe(true);
    expect(ruleMatches('telkom', 'Telkommobi')).toBe(false);
  });

  it('spots money that came in and went straight out', () => {
    const item = (on_date: string, amount: number, fee = 0, line_id: string | null = null) => ({ on_date, amount, fee, account: 'X', line_id });
    expect([...inAndOut([item('2027-02-01', 900), item('2027-02-01', -910, 10), item('2027-02-03', 900), item('2027-02-09', -900), item('2027-02-01', -900, 0, 'x')])]).toEqual([0, 1]);
  });
});

describe('descriptions', () => {
  it('lose card, account and phone numbers', () => {
    expect(cleanWhat('Shop (Card 1234) 0821234567')).toBe('Shop');
    expect(cleanWhat('POS Purchase KFC 412345*6789 28 Nov')).toBe('POS Purchase KFC');
    expect(cleanWhat('Cash Sent: C*******999')).toBe('Cash Sent');
    expect(cleanWhat('Eft Debit Order (1234567890): Telkom')).toBe('Eft Debit Order: Telkom');
    expect(cleanWhat('Canva* 01234-56789012 Sydney')).toBe('Canva* Sydney');
  });
});
