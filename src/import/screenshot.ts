import { WEEKDAYS, addDays, goodDate, isRealDate, iso, parts, weekday } from '../lib/dates.ts';
import { TOO_LARGE, r2 } from '../lib/money.ts';
import { cleanWhat, nameOnly } from './layout.ts';

/*
 * Makes sense of the words found on a banking-app screenshot. Every bank lays its list out
 * differently and changes it now and then, so this looks for amounts first and then for the
 * words and dates around them. A person checks the result before anything is saved.
 */

export interface Word {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ShotRow {
  on_date: string;
  /** False when no date could be read, so this one is a guess. */
  dateSeen: boolean;
  what: string;
  amount: number;
}

export interface Shot {
  /** The day the picture was made. */
  on: string;
  account: string | null;
  balance: number | null;
  /** What the bank says can be spent. For an overdraft that includes the unused limit. */
  available: number | null;
  /** What is still owed on a loan at this bank, when the picture shows it. */
  credit: number | null;
  rows: ShotRow[];
}

/** Whether there is anything on it that the budget can use. */
export const saysSomething = (s: Shot): boolean => s.rows.length > 0 || s.balance !== null || s.available !== null || s.credit !== null;

/** Words that stand together. A wide gap starts a new cell, like the amount at the end of a line. */
interface Cell {
  text: string;
  left: number;
  right: number;
}
interface TextLine {
  text: string;
  top: number;
  bottom: number;
  cells: Cell[];
}

/** Joins words that sit on the same height into lines, whatever columns they were found in. */
export function linesOf(words: Word[]): TextLine[] {
  const rows: { mid: number; words: Word[] }[] = [];
  for (const word of [...words].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const mid = word.y + word.h / 2;
    const row = rows.find((r) => Math.abs(r.mid - mid) < Math.max(6, Math.min(word.h, r.words[0].h) * 0.55));
    if (row) {
      row.words.push(word);
      row.mid = row.words.reduce((sum, w) => sum + w.y + w.h / 2, 0) / row.words.length;
    } else rows.push({ mid, words: [word] });
  }
  return rows
    .sort((a, b) => a.mid - b.mid)
    .map(({ words: found }) => {
      const across = found.sort((a, b) => a.x - b.x);
      const top = Math.min(...across.map((w) => w.y));
      const bottom = Math.max(...across.map((w) => w.y + w.h));
      const cells: Cell[] = [];
      for (const w of across) {
        const last = cells[cells.length - 1];
        if (last && w.x - last.right < (bottom - top) * 1.2) {
          last.text += ` ${w.text}`;
          last.right = Math.max(last.right, w.x + w.w);
        } else cells.push({ text: w.text, left: w.x, right: w.x + w.w });
      }
      return { text: across.map((w) => w.text).join(' '), top, bottom, cells };
    });
}

const letters = (text: string) => (text.match(/[A-Za-z]/g) ?? []).length;

const MONEY = /(?:^|[\s:])([-\u2212\u2013\u2014+~]?)\s?(?:ZAR|R)?\s?([-\u2212\u2013\u2014+]?)\s?(\d{1,3}(?:[ ,.\u00a0]\d{3})+|\d+)[.,](\d{2})\s?(cr|dr)?(?=[\s)*]|$)/gi;

interface Money {
  amount: number;
  /** -1 or 1 when the screen showed a direction, 0 when it did not. */
  sign: -1 | 0 | 1;
  start: number;
  end: number;
}

export function moneyIn(text: string): Money[] {
  const found: Money[] = [];
  for (const m of text.matchAll(MONEY)) {
    const mark = m[1] || m[2];
    const suffix = m[5]?.toLowerCase();
    const sign = suffix === 'cr' || mark === '+' ? 1 : suffix === 'dr' || mark ? -1 : 0;
    const amount = r2(Number(`${m[3].replace(/\D/g, '')}.${m[4]}`));
    // Longer than any amount a family has, so it is a number of something else.
    if (amount < TOO_LARGE) found.push({ amount, sign, start: m.index, end: m.index + m[0].length });
  }
  return found;
}

const MONTH = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const DAY_FIRST = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[ -]${MONTH}\\.?(?:[ ,-]+(\\d{4}))?`, 'i');
const MONTH_FIRST = new RegExp(`\\b${MONTH}\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:,? +(\\d{4}))?`, 'i');
const monthNumber = (name: string) => 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(name.slice(0, 3).toLowerCase()) / 3 + 1;

interface FoundDate {
  date: string;
  /** The words that made up the date. */
  words: string;
}

export function dateIn(text: string, today: string): FoundDate | null {
  const said = /\b(today|yesterday)\b/i.exec(text);
  if (said) return { date: said[1].toLowerCase() === 'today' ? today : addDays(today, -1), words: said[0] };

  let m = /\b(\d{4})[/.-](\d{2})[/.-](\d{2})\b/.exec(text);
  if (m && isRealDate(+m[1], +m[2], +m[3])) return { date: iso(+m[1], +m[2], +m[3]), words: m[0] };
  m = /\b(\d{2})[/.-](\d{2})[/.-](\d{4})\b/.exec(text);
  if (m && isRealDate(+m[3], +m[2], +m[1])) return { date: iso(+m[3], +m[2], +m[1]), words: m[0] };

  const dayFirst = DAY_FIRST.exec(text);
  const monthFirst = dayFirst ? null : MONTH_FIRST.exec(text);
  const named = dayFirst ?? monthFirst;
  if (named) {
    const day = Number(dayFirst ? named[1] : named[2]);
    const month = monthNumber(dayFirst ? named[2] : named[1]);
    const thisYear = parts(today).y;
    if (named[3]) return isRealDate(+named[3], month, day) ? { date: iso(+named[3], month, day), words: named[0] } : null;
    // Without a year it is the most recent such day.
    for (const y of [thisYear, thisYear - 1]) {
      if (isRealDate(y, month, day) && iso(y, month, day) <= addDays(today, 1)) return { date: iso(y, month, day), words: named[0] };
    }
    return null;
  }

  const day = new RegExp(`^\\W*(${WEEKDAYS.join('|')})\\W*$`, 'i').exec(text);
  if (day) {
    for (let back = 0; back < 7; back++) {
      const date = addDays(today, -back);
      if (weekday(date).toLowerCase() === day[1].toLowerCase()) return { date, words: day[0] };
    }
  }
  return null;
}

/* ---------- the figures at the top, and the bank's home screen ---------- */

/**
 * The words banks put next to a balance. FNB writes "Avail" and "Bal". Capitec writes "Main
 * Account" on its home screen, and what is still owed on a loan under "Credit".
 */
const LABEL = /\b(?:(?<owed>outstanding(?: balance| amount)?|settlement (?:balance|amount)|(?:balance|amount) (?:owing|owed|outstanding))|(?<available>(?:avail(?:able)?|aval|avl)(?: bal(?:ance)?)?)|(?<balance>(?:(?:current|latest) )?bal(?:ance)?)|(?<main>main account))\b/gi;
/** "Int On Debit Balance" and "Balance enquiry fee" are payments, not balances. */
const NOT_A_LABEL = /\b(?:int|interest|fees?|enquiry|notification|debit|brought|opening|previous|minimum|limit)\b/i;
/** Other things a bank lists beside the account. The amount next to one is not a payment. */
const PRODUCT = /^(?:(?:my|flexible|fixed|tax[- ]free|live better) )*(?:savings?|save|e-?bucks|rewards|investments?|goals?|credit(?: card)?|(?:personal |term |home )?loans?|access facility)(?: (?:account|pocket|plan))?$/i;
const LOAN = /^(?:credit|(?:personal |term )?loans?|access facility)$/i;

const SIZE = String.raw`(\d{1,3}(?:[ ,.\u00a0]\d{3})+|\d{1,7})(?:[.,](\d{2}))?\s?(cr|dr)?`;
/** An amount straight after a label. */
const AFTER = new RegExp(String.raw`^[\s:|]{0,3}([-\u2212\u2013\u2014+]?)\s?(?:ZAR|R)?\s?([-\u2212\u2013\u2014+]?)\s?${SIZE}(?![\d.,:/%]|\s\d)`, 'i');
const ALONE = new RegExp(String.raw`^[^\w+%\u2212\u2013\u2014-]*([-\u2212\u2013\u2014+]?)\s?(ZAR|R)?\s?([-\u2212\u2013\u2014+]?)\s?${SIZE}[^\w%]*$`, 'i');

const toValue = (signs: string, whole: string, cents = '', side = ''): number => {
  const size = Number(`${whole.replace(/\D/g, '')}.${cents || '00'}`);
  return r2(side.toLowerCase() === 'dr' || /[-\u2212\u2013\u2014]/.test(signs) ? -size : size);
};
function amountAfter(text: string): number | null {
  const m = AFTER.exec(text);
  return m && toValue(m[1] + m[2], m[3], m[4], m[5]);
}
/**
 * An amount with nothing else around it. It needs an R, a sign or cents, or it could be any
 * number. `loose` takes whole numbers too, because FNB leaves all three out.
 */
function amountAlone(text: string, loose: boolean): number | null {
  const m = ALONE.exec(text);
  if (!m) return null;
  const value = toValue(m[1] + m[3], m[4], m[5], m[6]);
  return m[1] || m[2] || m[3] || m[5] || m[6] || (loose && value < 10_000_000) ? value : null;
}

type Kind = 'owed' | 'available' | 'balance' | 'main' | 'product';
interface Label {
  kind: Kind;
  /** What stands behind the word in the same cell. */
  rest: string;
}

function labelsIn(text: string): Label[] {
  if (!NOT_A_LABEL.test(text)) {
    const found = [...text.matchAll(LABEL)].map((m, i, all): Label => ({
      kind: (Object.keys(m.groups!) as Kind[]).find((k) => m.groups![k])!,
      rest: text.slice(m.index + m[0].length, all[i + 1]?.index),
    }));
    if (found.length) return found;
  }
  // The name of a product, with or without its amount.
  const m = /^[^A-Za-z]*([A-Za-z][A-Za-z -]*?)[\s:|]*([-\u2212\u2013\u2014]?\s?(?:R\s?)?[-\u2212\u2013\u2014]?\d[\d ,.]*)?\W*$/.exec(text);
  const name = m?.[1].trim() ?? '';
  return PRODUCT.test(name) ? [{ kind: LOAN.test(name) ? 'owed' : 'product', rest: m![2] ?? '' }] : [];
}

interface Figures {
  /** By label. The first one on the screen counts. */
  found: Partial<Record<Kind, number>>;
  /** The same for figures that stand under the name of another product, like a savings account. */
  aside: Partial<Record<Kind, number>>;
  /** Lines that hold a label or its amount, so they are not payments. */
  taken: Set<number>;
  /** True when the screen lists several products, the way a home screen does. */
  home: boolean;
}

/** Finds each figure by its label: behind it, beside it, or just under or above it. */
function figures(lines: TextLine[], height: number, dated: boolean): Figures {
  const result: Figures = { found: {}, aside: {}, taken: new Set(), home: false };
  const used = new Set<Cell>();
  let underOther = false;

  /** The amount that belongs to a label, and the line it is on. */
  const amountFor = (i: number, c: number, rest: string, loose: boolean): [number, number] | null => {
    const line = lines[i];
    const cell = line.cells[c];
    const behind = amountAfter(rest);
    if (behind !== null) return [behind, i];
    const take = (at: number, from: Cell | undefined): [number, number] | null => {
      const value = from && !used.has(from) ? amountAlone(from.text, loose) : null;
      if (value === null) return null;
      used.add(from!);
      return [value, at];
    };
    const beside = take(i, line.cells[c + 1]);
    if (beside) return beside;
    for (const j of [i + 1, i - 1]) {
      const other = lines[j];
      const gap = !other ? Infinity : j > i ? other.top - line.bottom : line.top - other.bottom;
      if (gap > height * 3) continue;
      // With several side by side it is the one in the same column.
      const column = other.cells.find((o) => o.left < cell.right && o.right > cell.left && !used.has(o) && amountAlone(o.text, loose) !== null);
      const near = take(j, column ?? (other.cells.length === line.cells.length ? other.cells[c] : undefined));
      if (near) return near;
    }
    return null;
  };

  lines.forEach((line, i) => {
    const labels = line.cells.map((cell) => labelsIn(cell.text));
    if (!labels.some((l) => l.length)) {
      // Another name starts, so what follows no longer belongs to the product above it.
      if (letters(line.text) > 3 && !moneyIn(line.text).length) underOther = false;
      return;
    }
    labels.forEach((inCell, c) => {
      for (const { kind, rest } of inCell) {
        const plain = kind === 'available' || kind === 'balance';
        const hit = amountFor(i, c, rest, false) ?? (plain ? amountFor(i, c, rest, true) : null);
        const product = kind === 'product' || kind === 'owed';
        // In a list with dates, "Savings -R500.00" is money that moved, not what is in the savings.
        if (product && dated && hit && hit[0] < 0) continue;
        if (product || kind === 'main') result.home = true;
        if (product && !hit) underOther = true;
        result.taken.add(i);
        if (!hit) continue;
        result.taken.add(hit[1]);
        const into = plain && underOther ? result.aside : result.found;
        into[kind] ??= kind === 'owed' ? Math.abs(hit[0]) : hit[0];
      }
    });
  });
  return result;
}

const CAME_IN = /\b(received|salary|payroll|deposit|refund|rebate|reversal|reversed|cash ?back|(?:payment|transfer|pmt) from|cash in|credit interest)\b/i;
const WENT_OUT = /\b(purch(?:ase)?|fees?|debit|withdrawal|(?:payment|transfer|pmt) to|sent|prepaid|airtime|electricity)\b/i;
/** A sign says it best, then the words. A bank that puts a minus in front of what went out leaves what came in without one. */
const comesIn = (what: string, sign: number, minuses: boolean): boolean =>
  sign ? sign > 0 : CAME_IN.test(what) || (!WENT_OUT.test(what) && (minuses || /\bcredit\b/i.test(what)));

/** Totals and offers on the screen that look like transactions but are not. */
const NOT_A_ROW = /\b(total|limit|money in|money out|spent this|budget|you could|pre-?approved|qualify|credit facility|opening)\b/i;

/** An icon in front of a line turns into a letter or two, with a gap after it. */
const withoutIcon = ({ text, cells: [first, second] }: TextLine): string =>
  second && first.text.length <= 2 && letters(second.text) > 2 ? text.slice(first.text.length + 1) : text;

/** A card number the way FNB prints it: four digits, and the number with its middle hidden. The name ends before it. */
const CARD = /(?:\s\d{4})?\s\d{2,6}\*{2,}.*$|\s\d{4}\s\d{2,6}(?:[^\w\s].*)?$/;

/** Drops the odd characters that icons and arrows turn into, and what is not a name. */
function nameFrom(text: string): string {
  const cleaned = cleanWhat(text.replace(CARD, ''))
    .replace(/^(?:[^A-Za-z0-9]+|(?:[A-Za-z0-9]|[a-z0-9]{2})\s+(?=[A-Z][a-z]|[=~|_<>\u00a9\u00ae\u00b0\u00ab\u00bb\u2022]))+/, '')
    .replace(/\b\d{1,2}[:h]\d{2}\b/g, ' ')
    .replace(/(?:\s+\d{3,})+\s*$/, '')
    .replace(/[\s|>\u203a\u00bb()\u2022\u00b7\u2026,.:;-]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return letters(cleaned) >= 2 ? nameOnly(cleaned) : '';
}

/** What only one bank has on its screens. */
const OWN_WORDS: Record<string, RegExp> = {
  Capitec: /\bglobal one\b|\blive better\b|\bmain account\b|\bbanking app\b|\bcapitec pay\b/i,
  FNB: /\baccount options\b|\be-?bucks\b|\bfusion\b|\bbyc debit\b|\bdr interest rebate\b|\bint on debit balance\b|\bmagtape\b|\bpurch\b.*\*{3}/i,
};
/** A name says less: it is also in a payment to someone at that bank. */
const BANK_NAMES: Record<string, RegExp> = { Capitec: /\bcapitec\b/i, FNB: /\bfnb\b|\bfirst national\b/i };

function bankOn(text: string, accounts: string[]): string | null {
  for (const words of [OWN_WORDS, BANK_NAMES]) {
    const named = accounts.filter((a) => words[a]?.test(text));
    if (named.length) return named.length === 1 ? named[0] : null;
  }
  return null;
}

/** `today` is the day the picture was made: "Yesterday" on it is the day before that. */
export function readShot(words: Word[], today: string, accounts: string[]): Shot {
  const lines = linesOf(words);
  const height = lines.length ? [...lines].map((l) => l.bottom - l.top).sort((a, b) => a - b)[Math.floor(lines.length / 2)] : 0;

  const dated = lines.some((l) => dateIn(l.text, today));
  const { found: shown, aside, taken, home } = figures(lines, height, dated);

  interface Found { line: number; money: Money[]; date: string | null; what: string }
  const rows: Found[] = [];
  const dates: { line: number; date: string }[] = [];
  lines.forEach((line, i) => {
    if (taken.has(i)) return;
    const found = dateIn(line.text, today);
    const own = withoutIcon(line);
    const money = moneyIn(own);
    if (!money.length) {
      if (found) dates.push({ line: i, date: found.date });
      return;
    }
    if (NOT_A_ROW.test(line.text)) return;
    // A home screen has amounts of its own. Without a date or a sign they are not payments.
    if (home && !dated && money[0].sign === 0) return;
    let text = own.slice(0, money[0].start) + ' ' + own.slice(money[money.length - 1].end);
    if (found) text = text.replace(found.words, ' ');
    rows.push({ line: i, money, date: found?.date ?? null, what: nameFrom(text) });
  });

  /* A date on its own line is either a heading over the rows below it, or belongs to the row
     just above it. Whichever row most dates sit closer to tells which kind of list this is. */
  let headings = 0;
  for (const d of dates) {
    const above = [...rows].reverse().find((r) => r.line < d.line);
    const below = rows.find((r) => r.line > d.line);
    const gapAbove = above ? lines[d.line].top - lines[above.line].bottom : Infinity;
    const gapBelow = below ? lines[below.line].top - lines[d.line].bottom : Infinity;
    headings += gapBelow <= gapAbove ? 1 : -1;
  }
  const dateFor = (row: Found): string | null => {
    if (row.date) return row.date;
    if (headings > 0) return [...dates].reverse().find((d) => d.line < row.line)?.date ?? null;
    const next = rows.find((r) => r.line > row.line);
    return dates.find((d) => d.line > row.line && (!next || d.line < next.line))?.date ?? null;
  };

  const used = new Set(rows.map((r) => r.line));
  const describe = (row: Found): string => {
    if (row.what) return row.what;
    // The name can sit on the line above the amount, or on the one below it.
    for (const j of [row.line - 1, row.line + 1]) {
      const other = lines[j];
      if (!other || used.has(j) || taken.has(j)) continue;
      const gap = j < row.line ? lines[row.line].top - other.bottom : other.top - lines[row.line].bottom;
      const found = dateIn(other.text, today);
      const own = withoutIcon(other);
      const name = nameFrom(found ? own.replace(found.words, ' ') : own);
      if (name && gap < height * 2) return name;
    }
    return '';
  };

  const minuses = rows.some((r) => r.money[0].sign < 0);
  /** The day of the row above. Where the last date is cut off the picture, that is the best guess. */
  let above: string | null = null;
  const read = rows.flatMap((row): ShotRow[] => {
    const found = dateFor(row);
    const date = found !== null && goodDate(found, today) ? found : null;
    const what = describe(row);
    const { amount, sign } = row.money[0];
    // Without a name, a sign or any date on the picture, nothing says that it is a payment.
    if (!amount || (!what && !sign && !dated)) return [];
    if (date && headings <= 0) above = date;
    return [{ on_date: date ?? above ?? today, dateSeen: date !== null, what, amount: comesIn(what, sign, minuses) ? amount : r2(-amount) }];
  });

  return {
    on: today,
    account: bankOn(lines.map((l) => l.text).join('\n'), accounts),
    balance: shown.balance ?? aside.balance ?? null,
    available: shown.available ?? shown.main ?? aside.available ?? null,
    credit: shown.owed ?? null,
    rows: read,
  };
}
