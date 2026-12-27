import { PAYDAY, addDays, daysBetween, iso, nextMonth, parts } from '../lib/dates.ts';
import { r2 } from '../lib/money.ts';
import type { Txn } from '../lib/types.ts';
import { plain } from './sort.ts';
import type { Row, Statement } from './types.ts';

/** Stable from one upload to the next, so reading a statement twice adds nothing twice. */
export function keysFor(account: string, rows: Row[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${account}|${r.on_date}|${r.amount.toFixed(2)}|${r.balance.toFixed(2)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}|${n}`;
  });
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

/** How many words of two descriptions are the same. */
export function sharedWords(a: string, b: string): number {
  const first = new Set(plain(a).split(' ').filter((w) => w.length > 2));
  return plain(b).split(' ').filter((w) => first.has(w)).length;
}

interface Wanted {
  on_date: string;
  what: string;
  amount: number;
  fee?: number;
}

/** How well an amount someone typed fits the bank's: 0 is exact, 1 is the same without the cents, 2 is all but a bank fee, null is not at all. */
function fit(row: Wanted, entry: Txn, hiddenFee: number): number | null {
  // People type the price they paid. The bank adds its fee to the same line.
  const prices = [row.amount, r2(row.amount + (row.fee ?? 0))];
  if (prices.some((p) => near(p, entry.amount))) return 0;
  const whole = entry.source === 'typed' && Number.isInteger(entry.amount);
  if (whole && prices.some((p) => Math.abs(p - entry.amount) < 1 && p * entry.amount > 0)) return 1;
  const extra = r2(row.amount - entry.amount);
  return entry.confirmed && row.amount < 0 && extra > 0 && extra <= hiddenFee && sharedWords(row.what, entry.what) > 0 ? 2 : null;
}

/**
 * Pairs new lines with entries that are already there: same amount, close in time, each
 * used once. The best amount wins, then the closest date, then the most similar description.
 * `hiddenFee` is the most a line from a statement can be bigger, because the bank's fee is in it.
 */
export function pairUp<T extends Wanted>(rows: T[], entries: Txn[], maxDays: number | ((row: T, entry: Txn) => number), hiddenFee = 0): Map<T, Txn> {
  const options: { row: T; entry: Txn; off: number; days: number; words: number }[] = [];
  for (const row of rows) {
    for (const entry of entries) {
      const days = Math.abs(daysBetween(row.on_date, entry.on_date));
      if (days > (typeof maxDays === 'number' ? maxDays : maxDays(row, entry))) continue;
      const off = fit(row, entry, hiddenFee);
      if (off !== null) options.push({ row, entry, off, days, words: sharedWords(row.what, entry.what) });
    }
  }
  options.sort((a, b) => a.off - b.off || a.days - b.days || b.words - a.words);
  const pairs = new Map<T, Txn>();
  const used = new Set<string>();
  for (const { row, entry } of options) {
    if (pairs.has(row) || used.has(entry.id)) continue;
    pairs.set(row, entry);
    used.add(entry.id);
  }
  return pairs;
}

export interface StatementPlan {
  /** Lines the app has not seen. */
  fresh: { row: Row; key: string }[];
  /** Entries people added earlier that this statement now proves. */
  proven: { row: Row; key: string; entry: Txn }[];
  /** Lines read from an earlier upload. */
  known: number;
  /** Pending card purchases the app has not seen. */
  pending: Statement['pending'];
  /** Entries in the app that should be on this statement, but are not. */
  missing: Txn[];
}

/** Card purchases can take this many days to reach a statement. */
export const SLOW_DAYS = 5;

export function planStatement(statement: Statement, all: Txn[]): StatementPlan {
  const here = all.filter((t) => t.account === statement.account);
  const byKey = new Set(here.map((t) => t.ext_key).filter(Boolean));
  const keys = keysFor(statement.account, statement.rows);
  const unread = statement.rows.map((row, i) => ({ ...row, key: keys[i], row })).filter((r) => !byKey.has(r.key));
  const open = here.filter((t) => !t.confirmed);
  const pairs = pairUp(unread, open, SLOW_DAYS);
  const usedIds = new Set([...pairs.values()].map((t) => t.id));

  // A pending purchase may have been saved before, or may have been finished since.
  const others = here.filter((t) => !usedIds.has(t.id) && t.on_date >= addDays(statement.from, -SLOW_DAYS));
  const pendingPairs = pairUp(statement.pending, others, SLOW_DAYS + 2);
  for (const t of pendingPairs.values()) usedIds.add(t.id);

  return {
    fresh: unread.filter((r) => !pairs.has(r)).map((r) => ({ row: r.row, key: r.key })),
    proven: unread.filter((r) => pairs.has(r)).map((r) => ({ row: r.row, key: r.key, entry: pairs.get(r)! })),
    known: statement.rows.length - unread.length,
    pending: statement.pending.filter((p) => !pendingPairs.has(p)),
    missing: open.filter((t) => !usedIds.has(t.id) && t.on_date >= statement.from && t.on_date <= addDays(statement.to, -SLOW_DAYS)),
  };
}

/** What the statement says was in the account on the last day of each pay month it covers. */
export function payMonthBalances(s: Statement): { on_date: string; amount: number }[] {
  const found: { on_date: string; amount: number }[] = [];
  const { y, m } = parts(s.from);
  for (let payday = iso(y, m, PAYDAY); payday <= addDays(s.to, 1); payday = nextMonth(payday)) {
    const last = addDays(payday, -1);
    if (last < s.from || last >= s.to) continue;
    const before = s.rows.filter((r) => r.on_date <= last);
    found.push({ on_date: last, amount: before.length ? before[before.length - 1].balance : s.opening });
  }
  return found;
}

/** The closing balance with pending card purchases already taken off. */
export const closingNow = (s: Statement): number => r2(s.closing + s.pending.reduce((sum, p) => sum + p.amount, 0));
