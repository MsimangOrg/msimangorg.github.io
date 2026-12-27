import type { HistoryRow, SafetyEvent } from '../lib/history.ts';
import type { Data, Safety } from '../lib/types.ts';
import type { Backend } from './backend.ts';
import { applyChange, placeOf } from './changes.ts';
import { demoData } from './demo-data.ts';
import { used } from './lock.ts';

/* A stand-in for the database, in the memory of this page. It keeps the same history as the real one. */

const LISTS = {
  txns: 'txns', balances: 'balances', lines: 'lines', month_lines: 'monthLines', debts: 'debts', rules: 'rules', investments: 'investments', investment_values: 'investmentValues',
} as const;
type Listed = keyof typeof LISTS;
type Any = Record<string, unknown>;
const keyOf = (row: unknown): string => ('id' in (row as Any) ? String((row as Any).id) : placeOf(row as { line_id: string; month: string }));

type Change = Pick<HistoryRow, 'tbl' | 'was' | 'now'>;
/** What is different between two states of the budget, one row for each thing. */
export function changesBetween(before: Data, after: Data): Change[] {
  const changes = (Object.keys(LISTS) as Listed[]).flatMap((tbl) => {
    const old = new Map((before[LISTS[tbl]] as unknown[]).map((row) => [keyOf(row), row]));
    const found: unknown[] = [];
    for (const now of after[LISTS[tbl]] as unknown[]) {
      const was = old.get(keyOf(now)) ?? null;
      old.delete(keyOf(now));
      if (was !== now && JSON.stringify(was) !== JSON.stringify(now)) found.push({ tbl, was, now });
    }
    for (const was of old.values()) found.push({ tbl, was, now: null });
    return found as Change[];
  });
  if (before.household !== after.household) changes.push({ tbl: 'households', was: before.household, now: after.household } as Change);
  return changes;
}

/** Puts rows back as they were before a change. */
export function putBack(data: Data, rows: Change[]): Data {
  for (const { tbl, was, now } of rows) {
    if (tbl === 'households') data = { ...data, household: was as Data['household'] };
    if (!(tbl in LISTS)) continue;
    const list = LISTS[tbl as Listed];
    const kept = (data[list] as unknown[]).filter((row) => keyOf(row) !== keyOf(now ?? was));
    data = { ...data, [list]: was ? [...kept, was] : kept };
  }
  return data;
}

/** Keeps everything in memory. Reloading the page starts again. */
export function demoBackend(): Backend {
  let data: Data = demoData();
  const me = data.members[0].user_id;
  let past: HistoryRow[] = [];
  // As if someone signed in just now.
  used();
  const soon = () => new Promise((done) => setTimeout(done, 150));
  const keep = (changes: Change[], undo = false) => {
    const at = new Date().toISOString();
    for (const change of changes) past = [{ id: past.length + 1, at, who: me, undo, ...change } as HistoryRow, ...past];
  };
  const safety = (event: SafetyEvent, now: Partial<Safety>) => {
    keep([{ tbl: 'safety', was: null, now: { event } } as Change]);
    data = { ...data, safety: { ...data.safety, ...now } };
  };
  return {
    me,
    async load() {
      await soon();
      return data;
    },
    async save(changes) {
      await soon();
      const next = changes.reduce(applyChange, data);
      keep(changesBetween(data, next));
      data = next;
    },
    watch: () => () => {},
    allTxns: async () => data.txns,
    history: async () => ({ rows: past, more: false }),
    async undo(ids) {
      await soon();
      const next = putBack(data, past.filter((row) => ids.includes(row.id)));
      keep(changesBetween(data, next), true);
      data = next;
    },
    async familyCode() {
      safety('family-code', { familyCode: { by: me, until: new Date(Date.now() + 24 * 3600_000).toISOString() } });
      return 'DEMO-CODE-2345';
    },
    cancelFamilyCode: async () => safety('family-code-back', { familyCode: null }),
    startCode: async () => ({ id: 'demo', key: 'DEMODEMODEMODEMO', link: '#/security', picture: './icon.svg' }),
    finishCode: async () => safety('code-on', { codes: [me] }),
    stopCode: async () => safety('code-off', { codes: [] }),
    changePassword: async () => {},
    async signOutDevices(id) {
      data = { ...data, safety: { ...data.safety, devices: data.safety.devices.filter((d) => d.here || (id && d.id !== id)) } };
    },
    signOut: async () => location.reload(),
  };
}
