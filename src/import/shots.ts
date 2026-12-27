import { alreadyIn, type Figures } from '../data/balances.ts';
import { applyChange, moment, newId } from '../data/changes.ts';
import { addDays } from '../lib/dates.ts';
import { asTyped, r2 } from '../lib/money.ts';
import { accountsOf, latestBalance, linesOn } from '../lib/month.ts';
import { outlook } from '../lib/outlook.ts';
import type { Data, Txn } from '../lib/types.ts';
import { markPassed, toTxn, type Draft } from './drafts.ts';
import { SLOW_DAYS, pairUp, sharedWords } from './match.ts';
import type { Shot, ShotRow } from './screenshot.ts';
import { sortInto } from './sort.ts';

/*
 * What screenshots mean for the budget: which account they show, what on them is new, and what
 * is saved once someone has checked it.
 */

/** One payment on a screenshot. Everything about it can be changed before it is saved. */
export interface ShotDraft extends Draft {
  /** Only ticked ones are saved. */
  on: boolean;
  /** The bank's own words for it. The app learns from these, whatever someone calls it. */
  saw: string;
  dateSeen: boolean;
  /** The payment in the app that it seems to be. */
  same: Txn | null;
  /** Nothing about that is in doubt. */
  sure: boolean;
}

/* ---------- what is here already ---------- */

/** What Capitec takes for sending or drawing money, and puts in the same line of its statement. */
const MOST_FEE = 30;

/** The payments on a screenshot that are in the app already. */
function hereAlready(rows: ShotRow[], account: string, data: Data): Map<ShotRow, Txn> {
  const statement = latestBalance(data.balances.filter((b) => b.source === 'statement'), account);
  /** The most days the two can lie apart and still be the same payment. */
  const apart = (row: ShotRow, entry: Txn): number => {
    // What came after the last statement cannot be on it.
    if (entry.confirmed && row.dateSeen && statement && row.on_date > addDays(statement.on_date, 1)) return -1;
    // Card payments reach the bank's list days later. Where the date is a guess, they can lie further apart.
    if (sharedWords(row.what, entry.what) > 0) return row.dateSeen ? SLOW_DAYS : 14;
    // Someone who types a payment calls it what they like. Two of the bank's own names should say the same.
    return entry.source === 'typed' && !entry.confirmed ? 3 : 1;
  };
  return pairUp(rows, data.txns.filter((t) => t.account === account), apart, MOST_FEE);
}

/** The account a screenshot shows: the one it names, or the one that clearly has more of its payments already. */
function accountOn(shot: Shot, data: Data): string | null {
  if (shot.account) return shot.account;
  const known = accountsOf(data).map((account) => ({ account, n: hereAlready(shot.rows, account, data).size })).sort((a, b) => b.n - a.n);
  return known.length > 0 && known[0].n >= (known[1]?.n ?? 0) + 2 ? known[0].account : null;
}

/* ---------- several screenshots at once ---------- */

/** Puts screenshots of one account together. Where they overlap, each payment counts once. */
export function joinShots(shots: Shot[]): Shot {
  const rows: ShotRow[] = [];
  for (const shot of shots) {
    const before = [...rows];
    for (const row of shot.rows) {
      // Where a picture starts or ends halfway a list, a date can be missing.
      const i = before.findIndex((r) => r.amount === row.amount && (r.on_date === row.on_date || !r.dateSeen || !row.dateSeen) && (sharedWords(r.what, row.what) > 0 || !r.what || !row.what || r.what === row.what));
      if (i < 0) {
        rows.push(row);
        continue;
      }
      const [twin] = before.splice(i, 1);
      if (!twin.dateSeen || !twin.what) rows[rows.indexOf(twin)] = { ...twin, ...(row.dateSeen && { on_date: row.on_date, dateSeen: true }), what: twin.what || row.what };
    }
  }
  const newest = shots.reduce((a, b) => (b.on > a.on ? b : a));
  const first = <K extends 'account' | 'balance' | 'available' | 'credit'>(key: K) => shots.find((s) => s.on === newest.on && s[key] !== null)?.[key] ?? null;
  return { on: newest.on, account: shots[0].account, balance: first('balance'), available: first('available'), credit: first('credit'), rows };
}

/**
 * Screenshots chosen together can come from both banks. One that does not show which bank
 * it is belongs with the one before it, because people scroll down and take the next.
 */
export function byAccount(shots: Shot[], data: Data): Shot[] {
  const named = shots.map((s) => accountOn(s, data));
  let last = named.find((a) => a !== null) ?? null;
  const groups = new Map<string | null, Shot[]>();
  shots.forEach((shot, i) => {
    last = named[i] ?? last;
    groups.set(last, [...(groups.get(last) ?? []), { ...shot, account: last }]);
  });
  return [...groups.values()].map(joinShots);
}

/* ---------- what is on it ---------- */

export function shotDrafts(shot: Shot, account: string, data: Data): ShotDraft[] {
  const here = hereAlready(shot.rows, account, data);
  const lines = linesOn(data);
  const drafts = shot.rows.map((row): ShotDraft => {
    const same = here.get(row) ?? null;
    return {
      id: newId(), on_date: row.on_date, what: row.what, amount: row.amount, fee: 0, key: null, passed: false,
      line_id: sortInto({ what: row.what, amount: row.amount, account }, lines(row.on_date, account), data.rules),
      on: !same,
      saw: row.what,
      dateSeen: row.dateSeen,
      same,
      sure: same !== null && row.dateSeen && same.on_date === row.on_date,
    };
  });
  // Something that is here already says nothing about what is new.
  const fresh = new Map(markPassed(drafts.filter((d) => d.on), account, data).map((d) => [d.id, d]));
  return drafts.map((d) => fresh.get(d.id) ?? d);
}

/** The figures on the picture, the way someone would type them. */
export function figuresOn(shot: Shot, limit: number | null): Partial<Figures> {
  const { available, balance } = shot;
  if (limit === null) {
    const amount = available ?? balance;
    return amount === null ? {} : { balance: asTyped(amount) };
  }
  return {
    ...(available !== null && { available: asTyped(available) }),
    ...(balance !== null && { balance: asTyped(Math.abs(balance)), minus: balance < 0 ? true : null }),
  };
}

/* ---------- saving it ---------- */

/** The payments that are saved. Those of the day of the last balance are in it already, when `counted`, or they came after it. */
export function shotTxns(drafts: ShotDraft[], account: string, data: Data, counted: boolean): Txn[] {
  const last = latestBalance(data.balances, account);
  const now = moment();
  return drafts.filter((d) => d.on).map((d) => {
    const line = data.lines.find((l) => l.id === d.line_id);
    return toTxn({ ...d, what: d.what.trim() || line?.name || '' }, account, 'screenshot', counted && last?.on_date === d.on_date ? last.created_at : now);
  });
}

/** Ticked payments on the day of the last balance: nobody can see whether that balance has them in it. */
export const sameDay = (drafts: ShotDraft[], account: string, data: Data): ShotDraft[] => {
  const last = latestBalance(data.balances, account);
  return drafts.filter((d) => d.on && d.on_date === last?.on_date);
};

/** The best guess for that. The money that is gone without a record tells. */
export function countedAlready(drafts: ShotDraft[], account: string, data: Data, today: string): boolean {
  const these = sameDay(drafts, account, data);
  if (!these.length) return false;
  const rest = shotTxns(drafts.filter((d) => !these.includes(d)), account, data, false);
  const gap = outlook(applyChange(data, { do: 'add-txns', rows: rest }), today).status.gaps[account] ?? 0;
  return alreadyIn(gap, r2(these.reduce((sum, d) => sum + d.amount, 0)));
}
