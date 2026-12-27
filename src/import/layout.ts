import { r2 } from '../lib/money.ts';
import type { Page, Piece } from './types.ts';

/** Groups the pieces of a page into printed lines, left to right. */
export function printedLines(page: Page, tolerance = 2.5): Piece[][] {
  const sorted = [...page].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Piece[][] = [];
  let top = -Infinity;
  for (const piece of sorted) {
    if (!lines.length || piece.y - top > tolerance) {
      lines.push([piece]);
      top = piece.y;
    } else {
      lines[lines.length - 1].push(piece);
    }
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x));
}

export const textOf = (line: Piece[]): string => line.map((p) => p.s.trim()).filter(Boolean).join(' ');

/** "-1 234.56", "R12 345.60", "5,000.00" */
export function amountOf(text: string): number | null {
  const s = text.replace(/[R\s\u00a0\u202f*]/g, '').replace(/[\u2212\u2013]/g, '-');
  if (!/^-?\d{1,3}(?:,?\d{3})*\.\d{2}$/.test(s)) return null;
  return r2(Number(s.replace(/,/g, '')));
}

/** Words the banks put in front of a name that say nothing about it. */
const BANK_WORDS = /^(?:(?:banking app|fnb app|pos purchase|purch|magtape debit|recurring card purchase:|online purchase:) )+(?=\S)/i;

/** The name of a shop or person, without the bank's own wording and numbers around it. */
export const nameOnly = (text: string): string => cleanWhat(text).replace(BANK_WORDS, '');

/**
 * Takes card numbers, account numbers and phone numbers out of a description.
 * They add nothing to a budget and do not belong in it.
 */
export function cleanWhat(text: string): string {
  return text
    .replace(/\(\s*card\s*[\d*]*\s*\)/gi, ' ')
    .replace(/\bC\*{3,}\d*/g, ' ')
    .replace(/(^|\s)[\d*]*\*[\d*]{3,}(?:\s+\d{1,2} [A-Z][a-z]{2}\b)?/g, ' ')
    .replace(/#/g, '')
    .replace(/\d[\d-]{5,}/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+([:,.)])/g, '$1')
    .replace(/[\s:,*-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 120);
}
