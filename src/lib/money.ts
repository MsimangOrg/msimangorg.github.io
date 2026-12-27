/** Rounds to whole cents. */
export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** Someone may be looking over your shoulder. Then every amount on the screens is a row of dots. */
let hidden = false;
export const hideAmounts = (yes: boolean): void => {
  hidden = yes;
};
export const HIDDEN = 'R\u2022\u2022\u2022';
/** Does something with the real amounts, such as comparing them. `mask` hides them again. */
export function unhidden<T>(work: () => T): T {
  const was = hidden;
  hidden = false;
  try {
    return work();
  } finally {
    hidden = was;
  }
}
export const mask = (text: string): string => (hidden ? text.replace(/\u2212?R\d[\d,]*(\.\d\d)?/g, HIDDEN) : text);

/** R7,250 for overviews. */
export function rand(n: number): string {
  if (hidden) return HIDDEN;
  const v = Math.round(Math.abs(n));
  return `${n < 0 && v !== 0 ? '\u2212' : ''}R${group(String(v))}`;
}

/** R1,234.56 where cents matter, R7,250 where there are none. */
export function randCents(n: number): string {
  if (hidden) return HIDDEN;
  const [whole, cents] = Math.abs(r2(n)).toFixed(2).split('.');
  const sign = r2(n) < 0 ? '\u2212' : '';
  return `${sign}R${group(whole)}${cents === '00' ? '' : `.${cents}`}`;
}

/** 1234.5 the way someone would type it. */
export const asTyped = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/** R12.5k or R1.25m, in and along the side of a chart. */
export function randShort(n: number): string {
  if (hidden && n) return HIDDEN;
  if (n >= 999_950) return `R${r2(n / 1_000_000)}m`;
  return n >= 1000 ? `R${Math.round(n / 100) / 10}k` : `R${Math.round(n)}`;
}

/** The database does not take amounts of this size either. */
export const TOO_LARGE = 100_000_000;
/**
 * Reads an amount the way people type it here: "1 250,50", "R1,250.50", "1250".
 * Returns null when it is not an amount.
 */
export function parseMoney(input: string): number | null {
  let s = input.replace(/[Rr\s\u00a0\u202f]/g, '').replace(/[\u2212\u2013]/g, '-');
  if (!s) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) {
    // A comma with one or two digits after it is a decimal comma.
    s = /,\d{1,2}$/.test(s) ? s.replace(/[.,](?=.*,)/g, '').replace(',', '.') : s.replace(/,/g, '');
  } else {
    s = s.replace(/,/g, '');
  }
  if (!/^-?\d*\.?\d+$|^-?\d+\.$/.test(s)) return null;
  const n = Number(s);
  return Math.abs(n) < TOO_LARGE ? r2(n) : null;
}
