/** Date helpers on plain 'YYYY-MM-DD' strings, so time zones can never shift a day. */

export const PAYDAY = 25;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n: number) => String(n).padStart(2, '0');
export const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export const parts = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
};

const localDay = (t: Date) => iso(t.getFullYear(), t.getMonth() + 1, t.getDate());
export const today = (): string => localDay(new Date());
/** The day a moment falls on where the reader is. */
export const dayOf = (moment: string): string => localDay(new Date(moment));
/** 14:05 */
export const timeOf = (moment: string): string => {
  const t = new Date(moment);
  return `${pad(t.getHours())}:${pad(t.getMinutes())}`;
};

const toUtc = (s: string) => {
  const { y, m, d } = parts(s);
  return Date.UTC(y, m - 1, d);
};

export function addDays(s: string, days: number): string {
  const t = new Date(toUtc(s) + days * 86_400_000);
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export const daysBetween = (from: string, to: string): number => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);

/** The first day a payment can have. A year like 27 instead of 2027 is a slip. */
export const OLDEST = '2020-01-01';
/** A day on which something can have been paid already. */
export const goodDate = (date: string, today: string): boolean => date >= OLDEST && date <= today;

export function isRealDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

/** 25 Jan */
export function shortDate(s: string): string {
  const { m, d } = parts(s);
  return `${d} ${MONTHS[m - 1].slice(0, 3)}`;
}
/** 25 January */
export function longDate(s: string): string {
  const { m, d } = parts(s);
  return `${d} ${MONTHS[m - 1]}`;
}
/** 25 January 2027 */
export const fullDate = (s: string): string => `${longDate(s)} ${parts(s).y}`;

/** "14 and 15 December", or "30 November and 1 December" when the days are not in one month. */
export function daysWords(days: string[]): string {
  const sameMonth = days.every((d) => d.slice(0, 7) === days[0].slice(0, 7));
  const words = days.map((d, i) => (sameMonth && i < days.length - 1 ? String(parts(d).d) : longDate(d)));
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}
/** Jan */
export const monthShort = (s: string): string => MONTHS[parts(s).m - 1].slice(0, 3);

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weekday = (s: string): string => WEEKDAYS[new Date(toUtc(s)).getUTCDay()];

/*
 * A pay month runs from one payday to the day before the next one, and is named
 * by the payday that starts it: '2027-01-25' covers 25 Jan to 24 Feb.
 */

export function payMonthOf(date: string): string {
  const { y, m, d } = parts(date);
  if (d >= PAYDAY) return iso(y, m, PAYDAY);
  return m === 1 ? iso(y - 1, 12, PAYDAY) : iso(y, m - 1, PAYDAY);
}

export function addMonths(month: string, n: number): string {
  const { y, m, d } = parts(month);
  const total = y * 12 + (m - 1) + n;
  return iso(Math.floor(total / 12), (total % 12) + 1, d);
}

export const nextMonth = (month: string): string => addMonths(month, 1);
/** Whether this is the name of a pay month: the 25th of some month. */
export const isPayMonth = (s: string): boolean => /^\d{4}-(0[1-9]|1[0-2])-25$/.test(s);
export const lastDay = (month: string): string => addDays(nextMonth(month), -1);
/** Paydays to choose a goal from: every one for three years, then two a year for twelve more. */
export function goalDates(today: string, chosen: string): string[] {
  const first = nextMonth(payMonthOf(today));
  const soon = Array.from({ length: 36 }, (_, i) => addMonths(first, i));
  const far = Array.from({ length: 12 * 12 }, (_, i) => addMonths(first, 36 + i)).filter((d) => parts(d).m % 6 === 0);
  return [...new Set([...soon, ...far, ...(chosen ? [chosen] : [])])].sort();
}
export const monthRange = (month: string): string => `${shortDate(month)} to ${shortDate(lastDay(month))}`;

/** A pay month goes by the name of its payday: "January 2027", or just "January" when that is in the same year as `near`. */
export function monthName(month: string, near = ''): string {
  const { y, m } = parts(month);
  return near !== '' && parts(near).y === y ? MONTHS[m - 1] : `${MONTHS[m - 1]} ${y}`;
}
/** "January to March", "January to March 2027", "November 2026 to January 2027" */
export const monthSpan = (first: string, last: string, near = ''): string =>
  first === last ? monthName(first, near) : `${monthName(first, near === '' || parts(near).y !== parts(first).y ? last : near)} to ${monthName(last, near)}`;
