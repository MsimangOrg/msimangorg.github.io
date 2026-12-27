import type { HistoryRow } from '../lib/history.ts';
import type { Data, Txn } from '../lib/types.ts';
import type { Change } from './changes.ts';
import { GONE, db, leave, whoIs } from './client.ts';
import { changePassword, finishCode, makeFamilyCode, startCode, stopCode, type CodeSetup } from './login.ts';

export interface Backend {
  /** The signed-in person's id. */
  me: string;
  /** Null when this device is not let in. */
  load(from: string): Promise<Data | null>;
  /** Saves all of it, or nothing. */
  save(changes: Change[]): Promise<void>;
  /** Calls back whenever either phone changes something. */
  watch(changed: () => void): () => void;
  /** Every payment ever recorded, for the download. */
  allTxns(): Promise<Txn[]>;
  /** What happened, the newest first, a page at a time. */
  history(before?: number): Promise<{ rows: HistoryRow[]; more: boolean }>;
  undo(ids: number[]): Promise<void>;
  /** Takes your password: with a family code someone can choose a new one. */
  familyCode(password: string): Promise<string>;
  /** Stops a family code that nobody used yet. */
  cancelFamilyCode(): Promise<void>;
  /** Makes a key for an authenticator app. It counts from the moment a code of it has been typed. */
  startCode(password: string | null): Promise<CodeSetup>;
  finishCode(id: string, code: string): Promise<void>;
  stopCode(code: string): Promise<void>;
  /** The family's name is only used to refuse a password that is built from it. */
  changePassword(old: string, next: string, familyName: string): Promise<void>;
  /** One other device of your own, or all of them. */
  signOutDevices(id?: string): Promise<void>;
  /** The words are for the sign-in screen. */
  signOut(words?: string): Promise<void>;
}

interface Answer<T> {
  data: T | null;
  error: { message: string; code?: string } | null;
}
async function need<T>(query: PromiseLike<Answer<T>>): Promise<T> {
  const { data, error } = await query;
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data as T;
}

/** One way of writing times, so they can be compared as text. */
const sameClock = <T extends { created_at: string }>(row: T): T => ({ ...row, created_at: new Date(row.created_at).toISOString() });

async function budget(since: string | null, again = true): Promise<Data | null> {
  const found = await need<Data | null>(db.rpc('budget', { since }));
  if (found) return { ...found, balances: found.balances.map(sameClock), txns: found.txns.map(sameClock), investmentValues: found.investmentValues.map(sameClock) };
  // Not let in: signed out from another device, or the sign-in code is still to come. Asking for
  // a new pass tells which one, and the screen that belongs to it follows by itself.
  const { data, error } = await db.auth.refreshSession();
  if (error && ![400, 401, 403].includes(error.status ?? 0)) throw error;
  // The login library would hold on to a login that is gone until it runs out, with the budget still on the screen.
  if (error) await leave(GONE);
  return data.session && again && !whoIs(data.session)?.code ? budget(since, false) : null;
}

const PAGE = 300;
/** The line that is being closed. A new one for the same person has to wait for it. */
let closing: Promise<unknown> = Promise.resolve();

export function supabaseBackend(me: string): Backend {
  return {
    me,
    load: budget,
    save: (changes) => need(db.rpc('save_changes', { changes })),
    watch(changed) {
      // A private line per person. It only says that something changed, never what.
      let line: ReturnType<typeof db.channel> | undefined;
      let stopped = false;
      // It opens with the newest pass: typing the sign-in code gives another one than the password did.
      void closing.then(() => db.realtime.setAuth()).then(() => {
        if (stopped) return;
        line = db.channel(`person:${me}`, { config: { private: true } }).on('broadcast', { event: 'changed' }, changed);
        // Whatever happened while the line was down is fetched as soon as it is back.
        line.subscribe((status) => status === 'SUBSCRIBED' && changed());
      });
      return () => {
        stopped = true;
        if (line) closing = db.removeChannel(line);
      };
    },
    allTxns: async () => (await budget(null))?.txns ?? [],
    async history(before) {
      let query = db.from('history').select('id,at,who,tbl,was,now,undo').order('id', { ascending: false }).limit(PAGE);
      if (before) query = query.lt('id', before);
      const rows = (await need(query)) as HistoryRow[];
      return { rows, more: rows.length === PAGE };
    },
    undo: (ids) => need(db.rpc('undo_changes', { ids })),
    familyCode: makeFamilyCode,
    cancelFamilyCode: () => need(db.rpc('cancel_family_code')),
    startCode,
    finishCode,
    stopCode,
    changePassword,
    signOutDevices: (device) => need(db.rpc('sign_out_devices', device ? { device } : {})),
    signOut: leave,
  };
}
