import { describe, expect, it } from 'vitest';
import { dateIn, moneyIn, readShot, type Word } from '../src/import/screenshot.ts';

const TODAY = '2027-02-18'; // a Thursday
const BOTH = ['FNB', 'Capitec'];

type ScreenLine = string | [left: string, right: string] | [left: string, right: string, gap: number];
/** Places invented text on a pretend screen, with 60 from one line to the next. */
function screen(lines: ScreenLine[], gap = 60): Word[] {
  const words: Word[] = [];
  let y = 0;
  for (const entry of lines) {
    const [left, right, extra] = Array.isArray(entry) ? entry : [entry, '', undefined];
    y += extra ?? gap;
    const put = (text: string, from: number) => {
      let x = from;
      for (const t of text.split(' ').filter(Boolean)) {
        words.push({ text: t, x, y: y + ((x * 7) % 5), w: t.length * 18, h: 34 });
        x += (t.length + 1) * 18;
      }
    };
    put(left, 40);
    if (right) put(right, 1000 - right.length * 18);
  }
  return words;
}
const rowsOf = (lines: ScreenLine[], accounts: string[] = []) => readShot(screen(lines), TODAY, accounts).rows;
const short = (lines: ScreenLine[], accounts?: string[]) => rowsOf(lines, accounts).map((r) => [r.on_date, r.what, r.amount]);

describe('amounts on a screen', () => {
  const one = (text: string) => moneyIn(text).map((m) => [m.amount, m.sign]);
  it('are read in every style', () => {
    expect(one('Shop -R1 742.30')).toEqual([[1742.3, -1]]);
    expect(one('Shop R 50.00')).toEqual([[50, 0]]);
    expect(one('Shop +R5,000.00')).toEqual([[5000, 1]]);
    expect(one('Shop R-135.00')).toEqual([[135, -1]]);
    expect(one('Shop 2 000.00 Cr')).toEqual([[2000, 1]]);
    expect(one('Shop \u2014R12 345.60 R6 789.10')).toEqual([[12345.6, -1], [6789.1, 0]]);
    expect(one('Order 12345 on 24.12.2026 at 10:41')).toEqual([]);
    expect(one('Reference R123 456 789.00')).toEqual([]);
  });
});

describe('dates on a screen', () => {
  const on = (text: string) => dateIn(text, TODAY)?.date ?? null;
  it('are read in every style', () => {
    expect(on('Today')).toBe('2027-02-18');
    expect(on('Yesterday')).toBe('2027-02-17');
    expect(on('Monday')).toBe('2027-02-15');
    expect(on('Thu, 11 February 2027')).toBe('2027-02-11');
    expect(on('24 Dec')).toBe('2026-12-24');
    expect(on('Feb 3, 2027')).toBe('2027-02-03');
    expect(on('2027/02/03')).toBe('2027-02-03');
    expect(on('03/02/2027 14:05')).toBe('2027-02-03');
    expect(on('31 Feb 2027')).toBeNull();
    expect(on('Mr Price May Street')).toBeNull();
  });

  it('are guessed where they cannot be right, and it says so', () => {
    const lines: ScreenLine[] = [['Sampleshop', '-R20.00', 130], ['17 Feb 2027', '', 40], ['Fuel Stop', '-R30.00', 130], ['16 Feb 2077', '', 40], ['Corner Cafe', '-R40.00', 130]];
    // The second one was misread, and the last one is cut off. The day of the row above is the best guess.
    expect(rowsOf(lines).map((r) => [r.on_date, r.dateSeen])).toEqual([['2027-02-17', true], ['2027-02-17', false], ['2027-02-17', false]]);
    expect(rowsOf([['Sampleshop', '-R20.00']])).toEqual([{ on_date: TODAY, dateSeen: false, what: 'Sampleshop', amount: -20 }]);
  });
});

describe('a list with date headings', () => {
  it('gives each row the heading above it', () => {
    const shot = readShot(
      screen([
        '10:41', 'Capitec Main Account', 'Available Balance', 'R3 210.45',
        ['Today', '', 120], ['Sample Grocer Town', '-R742.30'], ['Bolt', '-R135.00'],
        ['16 February 2027', '', 120], ['Payment Received', 'R5 000.00'], ['Prepaid Airtime', '-R29.00'],
      ]),
      TODAY,
      BOTH,
    );
    expect(shot).toMatchObject({ on: TODAY, account: 'Capitec', available: 3210.45, balance: null });
    expect(shot.rows).toEqual([
      { on_date: '2027-02-18', dateSeen: true, what: 'Sample Grocer Town', amount: -742.3 },
      { on_date: '2027-02-18', dateSeen: true, what: 'Bolt', amount: -135 },
      { on_date: '2027-02-16', dateSeen: true, what: 'Payment Received', amount: 5000 },
      { on_date: '2027-02-16', dateSeen: true, what: 'Prepaid Airtime', amount: -29 },
    ]);
  });
});

describe('a list with the date under each row', () => {
  it('gives each row the date below it', () => {
    const shot = readShot(
      screen([
        'FNB Fusion Account', ['Balance', '-R12 345.67'], ['Available', 'R27 654.33'],
        ['POS Purchase Sampleshop', '-R123.45', 130], ['17 Feb 2027', '', 40],
        ['Payment From A Friend', '2 000.00 Cr', 130], ['16 Feb 2027', '', 40],
        ['Magtape Debit Tracker', '-R99.90', 130], ['15 Feb 2027', '', 40],
      ]),
      TODAY,
      BOTH,
    );
    expect(shot).toMatchObject({ account: 'FNB', balance: -12345.67, available: 27654.33 });
    expect(shot.rows.map((r) => [r.on_date, r.what, r.amount])).toEqual([
      ['2027-02-17', 'Sampleshop', -123.45],
      ['2027-02-16', 'Payment From A Friend', 2000],
      ['2027-02-15', 'Tracker', -99.9],
    ]);
  });
});

describe('the list in the FNB app', () => {
  // A card for each payment: the name, the amount at the right just below it, and the date under the name.
  const card = (name: string, amount: string, date: string): ScreenLine[] => [[name, '', 150], ['', amount, 45], [date, '', 45]];
  const list: ScreenLine[] = [
    '09:12', 'Accounts', 'Transaction history Account options',
    ...card('Byc Debit 12345678 901', 'R-0.45', '17 Feb 2027'),
    ...card('#Monthly Account Fee', 'R-111.00', '17 Feb 2027'),
    ...card('Dr Interest Rebate', 'R22.33', '17 Feb 2027'),
    ...card('INT On Debit Balance', 'R-444.55', '17 Feb 2027'),
    ...card('Trackit 7654321', 'R-88.10', '16 Feb 2027'),
    ...card('Purch Streambox.io 4321 12******(Q', 'R-77.70', '15 Feb 2027'),
    ...card('Purch XY*Sampleride 4321 12******9876', 'R-66.60', '14 Feb 2027'),
    ...card('Purch Sample Pharmacy 4321 12*..', 'R-55.50', '14 Feb 2027'),
  ];
  it('is read with clean names, and money that came in apart from what went out', () => {
    expect(readShot(screen(list), TODAY, BOTH)).toMatchObject({ account: 'FNB', balance: null, available: null });
    expect(short(list, BOTH)).toEqual([
      ['2027-02-17', 'Byc Debit', -0.45],
      ['2027-02-17', 'Monthly Account Fee', -111],
      ['2027-02-17', 'Dr Interest Rebate', 22.33],
      ['2027-02-17', 'INT On Debit Balance', -444.55],
      ['2027-02-16', 'Trackit', -88.1],
      ['2027-02-15', 'Streambox.io', -77.7],
      ['2027-02-14', 'XY*Sampleride', -66.6],
      ['2027-02-14', 'Sample Pharmacy', -55.5],
    ]);
  });
});

describe('money in and money out', () => {
  const on = (lines: ScreenLine[]) => rowsOf([['Today', '', 120], ...lines]).map((r) => r.amount);
  it('follow the minus where the bank uses one', () => {
    expect(on([['Sampleshop', '-R20.00'], ['Aunt Sample', 'R300.00'], ['Refund Sampleshop', 'R20.00']])).toEqual([-20, 300, 20]);
  });
  it('follow the words where it does not', () => {
    expect(on([['Sampleshop', 'R20.00'], ['Payment From Aunt', 'R300.00'], ['Magtape Credit Sample', 'R50.00'], ['Monthly Credit Fee', 'R9.00'], ['Debit Order Reversal', 'R80.00']])).toEqual([-20, 300, 50, -9, 80]);
  });
});

describe('names', () => {
  const name = (left: string) => rowsOf([['Today', '', 120], [left, '-R20.00']])[0].what;
  it('lose card, account and store numbers, but nothing people know them by', () => {
    expect(name('Mr Sample Clothing 1234')).toBe('Mr Sample Clothing');
    expect(name('BP Sampletown')).toBe('BP Sampletown');
    expect(name('ol Corner Cafe')).toBe('Corner Cafe');
    expect(name('C = Cash Sent Sample')).toBe('Cash Sent Sample');
    expect(name('H & M Sample Mall')).toBe('H & M Sample Mall');
    expect(name('Sample Grocer Tow\u2026')).toBe('Sample Grocer Tow');
    expect(name('Prepaid Airtime 0820000000')).toBe('Prepaid Airtime');
  });
  it('lose the icon in front of them', () => {
    const icon: Word = { text: 'Gr', x: 10, y: 180, w: 34, h: 34 };
    const words = screen([['Today', '', 120], ['', '-R20.00']]);
    const at = (text: string, x: number): Word => ({ text, x, y: 180, w: text.length * 18, h: 34 });
    expect(readShot([...words, icon, at('Sample', 130), at('Grocer', 260)], TODAY, []).rows[0].what).toBe('Sample Grocer');
  });
});

describe('the home screen of each bank', () => {
  const read = (lines: ScreenLine[]) => readShot(screen(lines), TODAY, BOTH);
  const capitec = { on: TODAY, account: 'Capitec', available: 8765.43, balance: null, credit: 19876.54, rows: [] };
  const fnb = { on: TODAY, account: 'FNB', available: 14300, balance: -25100, credit: null, rows: [] };

  it('Capitec: takes the main account, and the loan apart from the savings', () => {
    expect(read(['10:41', 'Good evening', ['Main Account', 'R8 765.43', 120], ['Savings', 'R12.34', 120], ['Credit', 'R19 876.54', 120], 'Home Cards Transact Messages'])).toEqual(capitec);
  });

  it('Capitec: the same with each amount under its name', () => {
    expect(read([['Main Account', '', 160], 'R8 765.43', ['Savings', '', 160], 'R12.34', ['Credit', '', 160], 'R19 876.54'])).toEqual(capitec);
  });

  it('Capitec: the same with the tiles side by side, and all on one line', () => {
    expect(read([['Main Account', 'Savings', 160], ['R8 765.43', 'R12.34'], ['Credit', 'Insure', 160], 'R19 876.54'])).toEqual(capitec);
    expect(read(['Main Account: 8765.43 Savings: 12.34', 'Credit 19 876.54'])).toEqual(capitec);
  });

  it('FNB: tells "Aval" from "Bal", without an R or cents', () => {
    expect(read(['10:41 85%', 'Sample Fusion', ['Aval', '14 300'], ['Bal', '-25 100'], ['eBucks', 'eB77', 120], ['Savings', '15', 120]])).toEqual(fnb);
    expect(read(['Fusion', 'Avail: 14300 Bal: -25100', 'eBucks eB77', 'Savings: 15'])).toEqual(fnb);
    expect(read(['Fusion Account', 'Available R14,300.00', 'Balance -R25,100.00', 'eBucks', 'eB77'])).toEqual(fnb);
  });

  it('FNB: reads the two figures under their headings', () => {
    expect(read([['Fusion Account', '', 120], ['Aval', 'Bal'], ['14 300', '-25 100'], ['eBucks', 'eB77', 120], ['Savings', '15', 120]])).toEqual(fnb);
  });

  it('does not take the figures of a savings account that is listed first', () => {
    expect(read([['Savings Pocket', '', 120], ['Aval', '15'], ['Bal', '15'], ['Fusion Account', '', 120], ['Aval', '14 300'], ['Bal', '-25 100'], 'eBucks eB77'])).toEqual(fnb);
    // When there is nothing else, it is still shown for someone to check.
    expect(read([['Savings Pocket', '', 120], ['Aval', '15']])).toMatchObject({ available: 15 });
  });

  it('never takes an account number for a balance', () => {
    expect(read([['Main Account', '', 120], '1234567890', ['Available balance', '', 120], '62 123 456 789'])).toMatchObject({ available: null, balance: null });
  });

  it('keeps money moved to savings as a payment when the screen has dates', () => {
    const { credit, rows } = read([['Main Account', 'R8 765.43'], ['Today', '', 120], ['Savings', '-R500.00'], ['Loan', '-R900.00'], ['Sampleshop', '-R20.00']]);
    expect(credit).toBeNull();
    expect(rows.map((r) => [r.what, r.amount])).toEqual([['Savings', -500], ['Loan', -900], ['Sampleshop', -20]]);
  });
});

describe('which bank it is', () => {
  const bank = (lines: ScreenLine[]) => readShot(screen(lines), TODAY, BOTH).account;
  it('follows from the screen itself, not from a payment to the other bank', () => {
    expect(bank(['Transaction history Account options', ['Payment To Capitec', '-R50.00', 120]])).toBe('FNB');
    expect(bank(['Main Account', ['FNB Loan Sample', '-R50.00', 120]])).toBe('Capitec');
    expect(bank(['Capitec', ['Sampleshop', '-R50.00', 120]])).toBe('Capitec');
  });
  it('stays open when nothing says it, or both could be', () => {
    expect(bank([['Sampleshop', '-R50.00', 120]])).toBeNull();
    expect(bank([['Capitec Sample', '-R50.00', 120], ['FNB Sample', '-R50.00']])).toBeNull();
  });
});

describe('other screens', () => {
  it('reads one line per purchase with a running balance', () => {
    expect(short(['15/02/2027 Sampleshop -50.00 4 950.00', '16/02/2027 Fuel Stop -742.30 4 207.70'])).toEqual([['2027-02-15', 'Sampleshop', -50], ['2027-02-16', 'Fuel Stop', -742.3]]);
  });

  it('finds the name on the line above the amount', () => {
    expect(short([['Sample Pharmacy', '', 120], ['Today 09:12', '-R200.00', 45], ['Corner Cafe', '', 120], ['Yesterday 18:40', '-R48.00', 45]])).toEqual([['2027-02-18', 'Sample Pharmacy', -200], ['2027-02-17', 'Corner Cafe', -48]]);
  });

  it('does not make a payment of an amount that says nothing else', () => {
    expect(rowsOf(['34', ['', 'R11 750.00', 200]])).toEqual([]);
    expect(rowsOf([['Today', '', 120], ['', '-R50.00']])).toMatchObject([{ what: '', amount: -50 }]);
  });

  it('leaves totals, limits and offers out', () => {
    expect(rowsOf([['Money Out', '-R9 000.00'], ['You could qualify for', 'R250 000.00'], ['Facility limit', 'R40 000.00'], 'Home Cards Pay'])).toEqual([]);
  });
});
