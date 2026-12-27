import { SLOW_DAYS } from '../import/match.ts';
import { addDays } from '../lib/dates.ts';
import { parseMoney, r2, rand, randCents } from '../lib/money.ts';
import { balanceNow } from '../lib/month.ts';
import type { Data, Debt, Txn } from '../lib/types.ts';
import { moment, newId, type Change } from './changes.ts';

/*
 * A balance the way the bank's app shows it, and what it says about the payments recorded here.
 *
 * An account with an overdraft shows two figures. "Available" has the part of the overdraft that
 * is not used yet in it. "Balance" leaves out card payments the bank has not finished yet. What is
 * really in the account is what is available, without the overdraft.
 */

/** What someone typed off the bank's screen. */
export interface Figures {
  available: string;
  balance: string;
  /** Whether the balance has a minus in front, because many phones have no minus key for amounts. */
  minus: boolean | null;
  /** Whether the bank changed the overdraft limit, when the figures look like it. */
  changed: boolean | null;
  limit: string;
}
export const NO_FIGURES: Figures = { available: '', balance: '', minus: null, changed: null, limit: '' };

/** What the app knows about an account before someone reads its figures off the bank's screen. */
export interface Known {
  /** The overdraft limit. Null for an account without one. */
  limit: number | null;
  /** What the app thinks is in the account. */
  expected: number | null;
  /** Paid from it in the last few days, which the bank may still have to take off the balance. */
  recent?: number;
  /** The lower limit the app told the family to ask the bank for. */
  asked?: number;
  /** Whether a balance fits with what is recorded already. Then there is nothing to wonder about. */
  fits?: (balance: number) => boolean;
}

export interface Reading {
  /** What is really in the account, minus when it is overdrawn. Null when nobody can tell yet. */
  real: number | null;
  /** Card payments that are off what is available, but not off the balance yet. */
  waiting: number;
  overdrawn: boolean;
  /** Only the balance was typed, without a minus. Someone has to say which side of zero it is. */
  askMinus: boolean;
  /** The figures do not fit the overdraft limit the app knows: how far apart the two are, or how much less there is than expected. */
  doubt: { apart?: number; less?: number; suggested: number } | null;
  /** The limit as it is now, when the bank has changed it. */
  newLimit: number | null;
}

export const overdraftAt = (account: string, data: Pick<Data, 'debts'>): Debt | undefined => data.debts.find((d) => d.kind === 'overdraft' && d.account === account);

/** Overdraft limits are round figures. */
const LIMIT_STEP = 500;
/** People leave the cents out, and banks take a rand or two in fees. */
const near = (a: number, b: number, by = 2) => Math.abs(a - b) < by;
const round = (n: number) => Math.round(n / LIMIT_STEP) * LIMIT_STEP;

/** Works out what is really in the account. */
export function readFigures(f: Figures, { limit, expected, recent = 0, asked, fits = () => false }: Known): Reading {
  const nothing: Reading = { real: null, waiting: 0, overdrawn: false, askMinus: false, doubt: null, newLimit: null };
  let available = parseMoney(f.available);
  let typed = parseMoney(f.balance);
  if (limit === null) return { ...nothing, real: typed, overdrawn: (typed ?? 0) < 0 };
  // Of the two, the balance is the one below zero. So a minus usually says which one it is.
  const isBalance = (n: number) => expected === null || Math.abs(n - expected) <= Math.abs(n - limit - expected);
  if (available !== null && available < 0 && typed === null && isBalance(available)) [available, typed] = [null, available];
  if (available === null && typed === null) return nothing;

  if (available === null) {
    const overdrawn = typed! < 0 || (f.minus ?? (expected ?? -1) < 0);
    const balance = overdrawn ? -Math.abs(typed!) : typed!;
    const late = expected === null ? 0 : r2(balance - expected);
    const waiting = late >= 1 && late < recent + 1 && !fits(balance) ? late : 0;
    return { ...nothing, real: r2(balance - waiting), waiting, overdrawn, askMinus: typed! > 0 };
  }

  const real = r2(available - limit);
  let waiting = 0;
  let doubt: Reading['doubt'] = null;
  let overdrawn = real < 0;
  if (typed === null) {
    // Much less than expected, by just what a lower limit would take off: the bank may have changed it.
    const less = expected === null ? 0 : r2(expected - real);
    if (less > LIMIT_STEP - 1 && !fits(real)) {
      const left = (l: number) => Math.abs(available! - l - expected!);
      const exact = round(available - expected!);
      if (asked !== undefined && asked < limit && left(asked) < Math.min(5 * LIMIT_STEP, less / 2)) doubt = { less, suggested: asked };
      else if (exact >= 0 && exact < limit && left(exact) < 1) doubt = { less, suggested: exact };
    }
  } else {
    overdrawn = typed < 0 || available < limit;
    const balance = overdrawn ? -Math.abs(typed) : typed;
    const apart = r2(available - balance);
    waiting = r2(limit - apart);
    // A big gap is either a big card payment on its way, or a limit the bank has lowered.
    const unexplained = expected === null || Math.abs(expected - balance) < Math.abs(expected - real);
    if (waiting <= -1 || (unexplained && waiting >= (near(apart, round(apart), 1) ? LIMIT_STEP : 5 * LIMIT_STEP))) {
      const wasAsked = asked !== undefined && asked > apart - 1 && asked - apart < 5 * LIMIT_STEP;
      doubt = { apart, suggested: wasAsked ? asked : Math.ceil((apart - 1) / LIMIT_STEP) * LIMIT_STEP };
    }
    waiting = Math.max(0, waiting);
  }
  if (!doubt || f.changed === false) return { ...nothing, real, waiting, overdrawn, doubt };
  const newLimit = f.changed ? parseMoney(f.limit) : null;
  if (newLimit === null || newLimit < 0) return { ...nothing, overdrawn, doubt };
  return { ...nothing, real: r2(available - newLimit), waiting: doubt.apart === undefined ? 0 : Math.max(0, r2(newLimit - doubt.apart)), overdrawn: available < newLimit, doubt, newLimit };
}

/** What was typed in as paid from an account in the last few days, which the bank may not have finished yet. */
export const paidLately = (data: Pick<Data, 'txns'>, account: string, today: string): number =>
  r2(-data.txns.filter((t) => t.account === account && !t.confirmed && t.amount < 0 && t.on_date >= addDays(today, -SLOW_DAYS)).reduce((sum, t) => sum + t.amount, 0));

/** Whether the balance given last already had a payment in it. The money that is gone without a record tells. */
export const alreadyIn = (gap: number, amount: number): boolean => gap * amount < 0 && Math.abs(gap) > Math.abs(amount) - 1;

/* ---------- where a balance belongs ---------- */

type Placed = Pick<Txn, 'id' | 'account' | 'on_date' | 'amount'>;

export interface Spot {
  /** The moment the payment belongs at, among what was saved on the same day. */
  at: string;
  /** The day and moment of the balance, when it becomes the newest one. Null when it tells nothing new. */
  row: { on_date: string; created_at: string } | null;
  /** It is an earlier balance of that day, and it fits with what is recorded around it. */
  earlier: boolean;
}

const shift = (when: string, ms: number) => new Date(Date.parse(when) + ms).toISOString();

/**
 * A payment comes with the balance right after it. People also work backwards through their bank
 * messages, the newest first, so that balance is not always the newest one. What it comes to tells:
 * it fits with what the app has now, or with an earlier moment of that day, or with nothing.
 * Only in the first and the last case does it become the balance the app counts on from.
 */
export function spotFor(data: Pick<Data, 'balances' | 'txns'>, payment: Placed, real: number): Spot {
  const { account, on_date: day, amount } = payment;
  const mine = data.txns.filter((t) => t.account === account && t.id !== payment.id);
  const now = balanceNow({ balances: data.balances, txns: mine }, account);
  // A payment saved at the same moment as a balance is in that balance, so it goes first.
  const events = [...mine.map((t) => ({ ...t, base: false })), ...data.balances.filter((b) => b.account === account).map((b) => ({ ...b, base: true }))]
    .sort((a, b) => a.on_date.localeCompare(b.on_date) || a.created_at.localeCompare(b.created_at) || Number(a.base) - Number(b.base));
  /** A moment after everything that is here for a day. */
  const after = (date: string): string => {
    const last = events.findLast((e) => e.on_date === date);
    const t = moment();
    return last && last.created_at >= t ? shift(last.created_at, 1) : t;
  };
  const newest = (on_date: string): Spot => {
    const at = after(day);
    const then = after(on_date);
    return { at, row: { on_date, created_at: shift(then > at ? then : at, 1000) }, earlier: false };
  };
  if (!now) return newest(day);

  // The balance the app has now, with or without this payment: then it was read after everything that is here.
  const last = events[events.length - 1].on_date;
  if (near(real, now.amount + amount) || near(real, now.amount)) return newest(last > day ? last : day);

  const from = (found: number, otherwise: number) => (found < 0 ? otherwise : found);
  const lo = from(events.findIndex((e) => e.on_date >= day), events.length);
  const hi = from(events.findIndex((e) => e.on_date > day), events.length);
  /** Whether the balance fits when the payment was made just before the event at `i`. */
  const fitsAt = (i: number): boolean => {
    let sum = 0;
    // Counting on from the balance before it,
    for (let j = i - 1; j >= 0; j--) {
      if (!events[j].base) sum += events[j].amount;
      else if (near(real, events[j].amount + sum + amount)) return true;
      else break;
    }
    sum = 0;
    // or back from the balance after it, which has the payment in it already.
    for (let j = i; j < events.length; j++) {
      if (events[j].base) return near(real, events[j].amount - sum);
      sum += events[j].amount;
    }
    return false;
  };
  for (let i = hi; i >= lo; i--) {
    if (!fitsAt(i)) continue;
    if (i === hi) return { at: after(day), row: null, earlier: true };
    const at = shift(events[i].created_at, -1);
    const before = events[i - 1];
    if (before?.base && before.on_date === day && at <= before.created_at) continue;
    return { at, row: null, earlier: true };
  }
  // It fits with nothing. A balance of a later day knows more, so then this one is left out.
  return day < now.from.on_date ? { at: after(day), row: null, earlier: false } : newest(day);
}

/**
 * Everything that changes with a balance, and with the payment it came with. The balance goes first:
 * if the signal drops halfway, the money is right and the app asks what the payment was.
 */
export function saveBalance(data: Data, account: string, today: string, reading: Reading, payment?: Txn): Change[] {
  const { real, newLimit } = reading;
  if (real === null) return payment ? [{ do: 'add-txns', rows: [payment] }] : [];
  const spot = payment ? spotFor(data, payment, real) : { at: '', row: { on_date: today, created_at: moment(1000) } };
  const overdraft = overdraftAt(account, data);
  return [
    ...(spot.row ? [{ do: 'add-balances' as const, rows: [{ id: newId(), account, ...spot.row, amount: real, source: 'typed' as const }] }] : []),
    ...(overdraft && newLimit !== null ? [{ do: 'save-debt' as const, debt: { ...overdraft, credit_limit: newLimit } }] : []),
    ...(payment ? [{ do: 'add-txns' as const, rows: [{ ...payment, created_at: spot.at }] }] : []),
  ];
}

/* ---------- what it says about the payments recorded here ---------- */

export interface Verdict {
  good: boolean;
  words: string;
}

/**
 * `was` and `is` are the money that left the account without a record, before and after the balance
 * is saved. Minus means money that came in. `same` means the balance did not move with the payment.
 */
export function verdict(account: string, was: number, is: number, same = false): Verdict {
  const all = `every rand in and out of ${account} this month is recorded`;
  if (near(is, was)) return { good: true, words: near(is, 0) ? `It fits: ${all}.` : 'It fits with the payments recorded here.' };
  if (near(is, 0)) return { good: true, words: `Now ${all}.` };
  if (is > 0) {
    if (is < was) return { good: false, words: `${rand(is)} that left ${account} is still not recorded.` };
    const more = is - Math.max(0, was);
    return {
      good: false,
      words: more < 20 ? `${randCents(more)} more left ${account} than is recorded here. That may be a bank fee.` : `${rand(more)} more left ${account} than is recorded here. Is another payment missing?`,
    };
  }
  if (is > was) return { good: false, words: `${rand(-is)} that came into ${account} is still not recorded.` };
  if (same) return { good: false, words: 'That is the same balance as before this payment. Look at the bank’s app once more.' };
  return { good: false, words: `${rand(Math.min(0, was) - is)} more is in ${account} than the payments here explain. Did money come in?` };
}
