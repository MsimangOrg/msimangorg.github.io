import { iso, isRealDate } from '../lib/dates.ts';
import { r2 } from '../lib/money.ts';
import { amountOf, nameOnly, printedLines, textOf } from './layout.ts';
import { ReadError, type Page, type Pending, type Piece, type Row, type Statement } from './types.ts';

const DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;

function readDate(text: string): string | null {
  const m = DATE.exec(text.trim());
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return isRealDate(y, mo, d) ? iso(y, mo, d) : null;
}

export const looksLikeCapitec = (firstPage: Page): boolean => /capitec bank/i.test(firstPage.map((p) => p.s).join(' '));

/** Left edges of the transaction table's columns, from its printed heading. */
interface Columns {
  what: number;
  hint: number;
  moneyIn: number;
  moneyOut: number;
  fee: number;
  balance: number;
}

function headingOf(line: Piece[]): Columns | null {
  const at = (name: RegExp) => line.find((p) => name.test(p.s.trim()))?.x;
  const what = at(/^Description$/);
  const hint = at(/^Category$/);
  const moneyIn = at(/^Money In$/);
  const moneyOut = at(/^Money Out$/);
  const fee = at(/^Fee/);
  const balance = at(/^Balance$/);
  if ([what, hint, moneyIn, moneyOut, fee, balance].some((x) => x === undefined)) return null;
  return { what: what!, hint: hint!, moneyIn: moneyIn!, moneyOut: moneyOut!, fee: fee!, balance: balance! };
}

export function readCapitec(pages: Page[]): Statement {
  const cover = pages[0].map((p) => p.s.trim());
  const after = (label: string): string => {
    const line = printedLines(pages[0]).find((l) => l.some((p) => p.s.trim() === label));
    const i = line?.findIndex((p) => p.s.trim() === label) ?? -1;
    return line?.[i + 1]?.s.trim() ?? '';
  };
  const from = readDate(after('From Date:'));
  const to = readDate(after('To Date:'));
  const opening = amountOf(after('Opening Balance:'));
  const closing = amountOf(after('Closing Balance:'));
  if (!from || !to || opening === null || closing === null || !cover.length) {
    throw new ReadError('This looks like a Capitec file, but not an account statement. In the Capitec app, choose Statements and send yourself the full one.');
  }

  interface Draft { on_date: string; what: string[]; hint: string[]; amount: number; fee: number; balance: number }
  const drafts: Draft[] = [];
  const pending: Pending[] = [];
  let columns: Columns | null = null;
  let part: 'before' | 'table' | 'pending' = 'before';

  for (const page of pages) {
    if (part === 'table') part = 'before';
    for (const line of printedLines(page)) {
      const words = textOf(line);
      const heading = headingOf(line);
      if (heading) {
        columns = heading;
        part = 'table';
        continue;
      }
      if (/^Pending Card Transactions/.test(words)) {
        part = 'pending';
        continue;
      }
      if (/^\* Includes VAT|Client Care Centre|^Capitec Bank is an authorised|^Unique Document/.test(words)) {
        if (part === 'table') part = 'before';
        continue;
      }
      if (part === 'table' && columns) {
        const c = columns;
        const date = readDate(line[0].s);
        const numbers = line.filter((p) => amountOf(p.s) !== null && p.x + p.w > c.moneyIn);
        const rest = line.filter((p) => !numbers.includes(p) && p.s.trim() !== '*' && !(date && p === line[0]));
        // Long descriptions push the category a little to the left, so split on the gap, not on a fixed point.
        const isHint = (p: Piece) => p.x >= c.hint - 25;
        if (date && numbers.length) {
          const right = (p: Piece) => p.x + p.w;
          const balance = numbers.find((p) => right(p) > c.balance + 10);
          const fee = numbers.find((p) => p !== balance && right(p) > c.fee && right(p) <= c.balance);
          const moved = numbers.find((p) => p !== balance && p !== fee);
          if (!balance) throw new ReadError('One line on this statement has no balance next to it, so it could not be checked.');
          drafts.push({
            on_date: date,
            what: rest.filter((p) => !isHint(p)).map((p) => p.s),
            hint: rest.filter(isHint).map((p) => p.s),
            amount: moved ? amountOf(moved.s)! : 0,
            fee: fee ? amountOf(fee.s)! : 0,
            balance: amountOf(balance.s)!,
          });
        } else if (drafts.length && !date) {
          const last = drafts[drafts.length - 1];
          last.what.push(...rest.filter((p) => !isHint(p)).map((p) => p.s));
          last.hint.push(...rest.filter(isHint).map((p) => p.s));
        }
      } else if (part === 'pending') {
        const date = readDate(line[0].s);
        const amount = amountOf(line[line.length - 1].s);
        if (date && amount !== null) pending.push({ on_date: date, what: nameOnly(textOf(line.slice(1, -1))), amount, hint: '' });
      }
    }
  }

  const rows: Row[] = drafts.map((d) => {
    const fee = r2(Math.abs(d.fee));
    return { on_date: d.on_date, what: nameOnly(d.what.join(' ')) || 'No description', amount: r2(d.amount - fee), fee, balance: d.balance, hint: d.hint.join(' ').trim() };
  });
  return { account: 'Capitec', from, to, opening, closing, rows, pending };
}

