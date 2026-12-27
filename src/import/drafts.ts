import { moment, newId, type Change } from '../data/changes.ts';
import { linesOn } from '../lib/month.ts';
import type { Balance, Data, Rule, Txn, TxnSource } from '../lib/types.ts';
import { closingNow, payMonthBalances, type StatementPlan } from './match.ts';
import { inAndOut, sortInto } from './sort.ts';
import type { Statement } from './types.ts';

/** One payment that was read from a file and is waiting for someone to look at it. */
export interface Draft {
  id: string;
  on_date: string;
  what: string;
  amount: number;
  fee: number;
  line_id: string | null;
  /** The bank's own mark for this line. Null while the purchase is still pending. */
  key: string | null;
  /** Came in and went straight out again, so probably for someone else. */
  passed: boolean;
}

const blank = { fee: 0, key: null, passed: false };

/** Suggests "Money for others" for money that came in and went straight out. */
export function markPassed<T extends Draft>(drafts: T[], account: string, data: Data): T[] {
  const others = data.lines.find((l) => l.slot === 'passthrough' && !l.archived);
  const found = inAndOut(drafts.map((d) => ({ ...d, account })));
  return others ? drafts.map((d, i) => (found.has(i) ? { ...d, passed: true, line_id: others.id } : d)) : drafts;
}

export function statementDrafts(s: Statement, plan: StatementPlan, data: Data): { posted: Draft[]; pending: Draft[] } {
  const lines = linesOn(data);
  const place = (row: { on_date: string; what: string; amount: number; hint: string }) => sortInto({ ...row, account: s.account }, lines(row.on_date, s.account), data.rules);
  const posted = plan.fresh.map(({ row, key }): Draft => ({
    ...blank, id: newId(), on_date: row.on_date, what: row.what, amount: row.amount, fee: row.fee, line_id: place(row), key,
  }));
  const pending = plan.pending.map((p): Draft => ({ ...blank, id: newId(), on_date: p.on_date, what: p.what, amount: p.amount, line_id: place(p) }));
  return { posted: markPassed(posted, s.account, data), pending };
}

export const toTxn = (d: Draft, account: string, source: TxnSource, created_at: string): Txn => ({
  id: d.id, account, on_date: d.on_date, amount: d.amount, what: d.what || 'Payment', line_id: d.line_id, source, confirmed: d.key !== null, ext_key: d.key, created_by: null, created_at,
});

/**
 * Everything one statement changes. The times are a second apart on purpose: a balance
 * already includes what was saved before it, and leaves out what was saved after it.
 */
export function statementChanges(
  s: Statement, plan: StatementPlan, posted: Draft[], pending: Draft[], removed: string[], rules: Rule[], data: Data,
): Change[] {
  const have = (on_date: string, amount: number) => data.balances.some((b) => b.account === s.account && b.on_date === on_date && b.amount === amount);
  const balance = (on_date: string, amount: number, after: number): Balance[] =>
    have(on_date, amount) ? [] : [{ id: newId(), account: s.account, on_date, amount, source: 'statement', created_at: moment(after) }];
  const changes: Change[] = [];
  const lines = linesOn(data);
  const fresh = [...posted.map((d) => toTxn(d, s.account, 'statement', moment())), ...pending.map((d) => toTxn(d, s.account, 'statement', moment(2000)))];
  if (fresh.length) changes.push({ do: 'add-txns', rows: fresh });
  if (plan.proven.length) {
    changes.push({
      do: 'save-txns',
      rows: plan.proven.map(({ row, key, entry }) => ({
        ...entry,
        on_date: row.on_date,
        amount: row.amount,
        // A name that someone typed or checked says more than the bank's.
        what: entry.source === 'statement' ? row.what : entry.what,
        line_id: entry.line_id ?? sortInto({ ...row, account: s.account }, lines(row.on_date, s.account), data.rules),
        confirmed: true,
        ext_key: key,
      })),
    });
  }
  if (removed.length) changes.push({ do: 'remove-txns', ids: removed });
  const balances = [...payMonthBalances(s).flatMap((b) => balance(b.on_date, b.amount, 1000)), ...balance(s.to, closingNow(s), 3000)];
  if (balances.length) changes.push({ do: 'add-balances', rows: balances });
  if (rules.length) changes.push({ do: 'add-rules', rules });
  return changes;
}
