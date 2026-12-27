import { iso, isRealDate, parts } from '../lib/dates.ts';
import { r2 } from '../lib/money.ts';
import { amountOf, nameOnly, printedLines, textOf } from './layout.ts';
import { ReadError, type Page, type Row, type Statement } from './types.ts';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const PERIOD = /Statement Period\s*:\s*(\d{1,2}) ([A-Za-z]+) (\d{4}) to (\d{1,2}) ([A-Za-z]+) (\d{4})/;

const monthNumber = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

export const looksLikeFnb = (firstPage: Page): boolean =>
  /fnb\.co\.za|first national bank/i.test(firstPage.map((p) => p.s).join(' ')) && /Transactions in RAND/i.test(firstPage.map((p) => p.s).join(' '));

/** FNB prints money in as "1,000.00Cr" and money out with nothing behind it. */
function signed(text: string): number | null {
  const m = /^(.*?)\s*(Cr|Dr)?$/i.exec(text.trim())!;
  const n = amountOf(m[1]);
  if (n === null) return null;
  return m[2]?.toLowerCase() === 'cr' ? n : r2(-n);
}

export function readFnb(pages: Page[]): Statement {
  const cover = printedLines(pages[0]).map(textOf).join('\n');
  const period = PERIOD.exec(cover);
  const balanceAfter = (label: string) => {
    const m = new RegExp(`${label}\\s+([\\d, ]+\\.\\d{2})\\s*(Dr|Cr)?`).exec(cover);
    return m ? signed(`${m[1]}${m[2] ?? ''}`) : null;
  };
  const opening = balanceAfter('Opening Balance');
  const closing = balanceAfter('Closing Balance');
  if (!period || opening === null || closing === null) {
    throw new ReadError('This looks like an FNB file, but not an account statement. In the FNB app, open the account, choose Statements and share the monthly one.');
  }
  const from = iso(Number(period[3]), monthNumber(period[2]), Number(period[1]));
  const to = iso(Number(period[6]), monthNumber(period[5]), Number(period[4]));

  /** Rows only say "24 Dec", so the year comes from the statement's own dates. */
  const dated = (day: number, month: number): string | null => {
    for (const y of new Set([parts(to).y, parts(from).y])) {
      if (!isRealDate(y, month, day)) continue;
      const date = iso(y, month, day);
      if (date >= from && date <= to) return date;
    }
    return null;
  };

  const rows: Row[] = [];
  for (const page of pages) {
    let amountRight = 0;
    let balanceRight = 0;
    for (const line of printedLines(page)) {
      const amountHead = line.find((p) => p.s.trim() === 'Amount');
      const balanceHead = line.find((p) => p.s.trim() === 'Balance');
      if (amountHead && balanceHead) {
        amountRight = amountHead.x + amountHead.w;
        balanceRight = balanceHead.x + balanceHead.w;
        continue;
      }
      if (!balanceRight) continue;
      const day = /^(\d{1,2}) ([A-Z][a-z]{2})$/.exec(line[0].s.trim());
      if (!day) continue;
      const numbers = line.filter((p, i) => i > 0 && signed(p.s) !== null && p.x > amountRight - 60);
      const balance = numbers.find((p) => p.x > amountRight + 5 && p.x < balanceRight + 5);
      const moved = numbers.find((p) => p !== balance && p.x <= amountRight + 5);
      if (!balance || !moved) continue;
      const date = dated(Number(day[1]), monthNumber(day[2]));
      if (!date) throw new ReadError(`A line dated ${day[0]} falls outside the dates of this statement, so it could not be checked.`);
      const words = line.filter((p, i) => i > 0 && !numbers.includes(p) && p.x < moved.x);
      rows.push({
        on_date: date,
        // FNB leaves its own fees without a description.
        what: nameOnly(textOf(words)) || 'Bank fee',
        amount: signed(moved.s)!,
        fee: 0,
        balance: signed(balance.s)!,
        hint: '',
      });
    }
  }
  return { account: 'FNB', from, to, opening, closing, rows, pending: [] };
}
