import { dayOf, fullDate, shortDate } from './dates.ts';
import { lineName, plural } from './labels.ts';
import { r2, rand, randCents } from './money.ts';
import { deviceName } from './safety.ts';
import type { Balance, Data, Debt, Household, Line, Member, MonthLine, Rule, Txn } from './types.ts';

export type SafetyEvent = 'password-right' | 'signed-in' | 'signed-out' | 'password' | 'code-on' | 'code-off' | 'family-code' | 'family-code-back';

/** Nothing before means that it is new, nothing after that it is gone. */
interface Step<K extends string, T> {
  tbl: K;
  was: T | null;
  now: T | null;
}
/** One thing that changed, the way the database keeps it. */
export type HistoryRow = {
  id: number;
  /** The same for everything that was saved together. */
  at: string;
  who: string | null;
  /** It was made by taking an earlier change back. */
  undo: boolean;
} & (
  | Step<'txns', Txn> | Step<'balances', Balance> | Step<'lines', Line> | Step<'month_lines', MonthLine> | Step<'debts', Debt>
  | Step<'rules', Rule> | Step<'households', Household> | Step<'members', Member> | Step<'safety', { event: SafetyEvent; device?: string }>
);

/** Everything one person saved in one go. */
export interface Entry {
  ids: number[];
  at: string;
  who: string | null;
  undo: boolean;
  about: HistoryRow['tbl'];
  /** One sentence for each change. */
  facts: string[];
  /** The same in short, when there are many. */
  short: string[];
  /** Whether it can be taken back, or why not: it was already, something in it changed again, or it is not that kind of thing. */
  can: 'undo' | 'undone' | 'changed' | 'never';
}

type Words = Pick<Data, 'lines' | 'members' | 'txns'>;
/** The sentence, and what to call it when there are many: one, and more than one. */
type Fact = [words: string, one: string, many: string];

const EVENTS: Record<SafetyEvent, string> = {
  'password-right': 'Typed the password, but not the sign-in code yet,',
  'signed-in': 'Signed in',
  'signed-out': 'Signed out other devices',
  password: 'New password',
  'code-on': 'Turned the sign-in code on',
  'code-off': 'The sign-in code went off',
  'family-code': 'Made a family code',
  'family-code-back': 'Took the family code back',
};

const percent = (rate: number) => `${r2(rate * 100)}%`;
/** "R250 is now R205", for every field that is different. */
function differences<T>(was: T, now: T, say: { [K in keyof T]?: (value: T[K]) => string }): string {
  const found = (Object.keys(say) as (keyof T)[]).filter((k) => was[k] !== now[k]).map((k) => `${say[k]!(was[k])} is now ${say[k]!(now[k])}`);
  return found.join(', ') || 'small details';
}

function tell(row: HistoryRow, data: Words): Fact {
  const place = (id: string | null) => {
    const line = data.lines.find((l) => l.id === id);
    return line ? lineName(line, data) : id ? 'a line that is gone' : 'no category';
  };
  switch (row.tbl) {
    case 'txns': {
      const t = (row.now ?? row.was)!;
      const paid = `${t.what}, ${randCents(Math.abs(t.amount))} ${t.amount < 0 ? 'from' : 'into'} ${t.account}${t.on_date === dayOf(row.at) ? '' : ` on ${shortDate(t.on_date)}`}${t.line_id ? `, for ${place(t.line_id)}` : ''}`;
      if (!row.was) return [`Added ${paid}`, 'payment added', 'payments added'];
      if (!row.now) return [`Removed ${paid}`, 'payment removed', 'payments removed'];
      const [was, now] = [row.was, row.now];
      const amount = (v: number) => `${randCents(Math.abs(v))}${was.amount < 0 === now.amount < 0 ? '' : v < 0 ? ' out' : ' in'}`;
      const other = differences(was, now, { amount, line_id: place, on_date: shortDate, account: String, what: (v) => `“${v}”`, confirmed: (v) => (v ? 'on the bank statement' : 'not on a statement yet') });
      return [`${was.what}${was.amount === now.amount ? `, ${amount(was.amount)}` : ''}: ${other}`, 'payment changed', 'payments changed'];
    }
    case 'balances': {
      const b = (row.now ?? row.was)!;
      const words = `${b.account} balance${b.on_date === dayOf(row.at) ? '' : ` of ${shortDate(b.on_date)}`}: ${randCents(b.amount)}`;
      return row.now ? [`New ${words}`, 'balance added', 'balances added'] : [`Removed the ${words}`, 'balance removed', 'balances removed'];
    }
    case 'lines': {
      const l = (row.now ?? row.was)!;
      const once = l.grp === 'once';
      const many: [string, string] = ['budget line changed', 'budget lines changed'];
      if (!row.now || (row.now.archived && !row.was?.archived)) return [`Took ${l.name} out of the budget`, ...many];
      if (!row.was) return [once ? `New once-off cost: ${l.name}` : `New in the budget: ${l.name}, ${rand(l.amount)} a month`, ...many];
      if (row.was.archived && !row.now.archived) return [`Put ${l.name} back in the budget`, ...many];
      const other = differences(row.was, row.now, {
        amount: (v) => `${rand(v)} a month`, name: (v) => `“${v}”`, account: String, due_day: (v) => (v ? `day ${v}` : 'no fixed day'),
        track: (v) => (v === 'bill' ? 'once a month' : 'bit by bit'), note: (v) => (v ? `the note “${v}”` : 'no note'),
      });
      return [`${lineName(row.was, data)}: ${other}`, ...many];
    }
    case 'month_lines': {
      const m = (row.now ?? row.was)!;
      const line = data.lines.find((l) => l.id === m.line_id);
      const amount = (x: MonthLine | null) => (x ? rand(x.amount) : line?.grp === 'once' ? 'nothing' : 'the normal amount');
      return [`${place(m.line_id)}, month of ${shortDate(m.month)}: ${row.was ? `${amount(row.was)} is now ${amount(row.now)}` : amount(row.now)}`, 'month amount changed', 'month amounts changed'];
    }
    case 'debts': {
      const d = (row.now ?? row.was)!;
      if (!row.was) return [`New loan: ${d.name}${d.balance === null ? '' : `, ${rand(d.balance)} owed`}`, 'loan added', 'loans added'];
      if (!row.now) return [`Took ${d.name} off the loans`, 'loan removed', 'loans removed'];
      const other = differences(row.was, row.now, {
        balance: (v) => (v === null ? 'an empty amount' : `${rand(v)} owed`), credit_limit: (v) => (v === null ? 'no limit' : `a limit of ${rand(v)}`),
        rate: (v) => `${percent(v)} interest`, name: (v) => `“${v}”`, account: String, balance_on: (v) => (v ? `on ${shortDate(v)}` : 'no date'),
      });
      return [`${row.was.name}: ${other}`, 'loan changed', 'loans changed'];
    }
    case 'rules': {
      const r = (row.now ?? row.was)!;
      const words = `“${r.pattern.replace(/\*$/, '…')}” ${row.now ? 'goes' : 'no longer goes'} to ${place(r.line_id)} by itself`;
      return [words, 'rule changed', 'rules changed'];
    }
    case 'households': {
      const other = differences(row.was!, row.now!, { name: (v) => `“${v}”`, loans_by: (v) => `${fullDate(v)} for the loans`, car_by: (v) => `${fullDate(v)} for the car` });
      return [`Goals and name: ${other}`, 'goal changed', 'goals changed'];
    }
    case 'members': {
      const m = (row.now ?? row.was)!;
      return [row.now ? `${m.name} joined, with ${m.account}` : `${m.name} is no longer in the family`, 'person changed', 'people changed'];
    }
    case 'safety': {
      const { event, device } = row.now!;
      return [`${EVENTS[event] ?? event}${device ? ` on ${deviceName(device)}` : ''}`, 'sign-in', 'sign-ins'];
    }
  }
}

/** What to show first when payments, amounts and balances were saved together. */
const ORDER: HistoryRow['tbl'][] = ['txns', 'lines', 'month_lines', 'debts', 'balances', 'rules', 'households', 'members', 'safety'];
const FEW = 3;

/** Which row of the family's data it is about. */
function keyOf(row: HistoryRow): string {
  const it = (row.now ?? row.was)!;
  if (row.tbl === 'month_lines') return `${row.tbl} ${(it as MonthLine).line_id} ${(it as MonthLine).month}`;
  return row.tbl === 'safety' || row.tbl === 'members' ? `${row.id}` : `${row.tbl} ${(it as { id: string }).id}`;
}

/** So long it may take from the password to the sign-in code. */
const HALFWAY = 10 * 60_000;
/** A sign-in with a code is kept as two steps. The password alone is only worth a line when the code never came. */
function withoutFirstSteps(rows: HistoryRow[]): HistoryRow[] {
  const signedIn: HistoryRow[] = [];
  return rows.filter((row) => {
    if (row.tbl !== 'safety') return true;
    if (row.now!.event === 'signed-in') signedIn.push(row);
    if (row.now!.event !== 'password-right') return true;
    const its = signedIn.findIndex((s) => s.who === row.who && s.tbl === 'safety' && s.now!.device === row.now!.device && Date.parse(s.at) - Date.parse(row.at) < HALFWAY);
    if (its < 0) return true;
    signedIn.splice(its, 1);
    return false;
  });
}

/** Puts what was saved together in one entry. The rows come the newest first, and so do the entries. */
export function entriesFrom(rows: HistoryRow[], data: Words): Entry[] {
  const groups: HistoryRow[][] = [];
  for (const row of withoutFirstSteps(rows)) {
    const last = groups[groups.length - 1];
    if (last && last[0].at === row.at && last[0].who === row.who) last.push(row);
    else groups.push([row]);
  }
  /** How everything is now, as text: the newest change to it says so. */
  const current = new Map<string, string>();
  return groups.map((group) => {
    /** One save can touch the same thing twice. Then only its beginning and its end count. */
    const net = new Map<string, { was: string; now: string }>();
    for (const row of group) {
      const [was, now] = [JSON.stringify(row.was), JSON.stringify(row.now)];
      net.set(keyOf(row), { was, now: net.get(keyOf(row))?.now ?? now });
    }
    for (const [key, { now }] of net) if (!current.has(key)) current.set(key, now);
    const stands = (side: 'was' | 'now') => [...net].every(([key, step]) => step[side] === current.get(key));
    /** A new budget line cannot go while payments made later belong to it. */
    const used = group.some((row) => row.tbl === 'lines' && !row.was && data.txns.some((t) => t.line_id === row.now!.id && !net.has(`txns ${t.id}`)));

    const sorted = [...group].sort((x, y) => ORDER.indexOf(x.tbl) - ORDER.indexOf(y.tbl) || x.id - y.id);
    const told = sorted.map((row) => tell(row, data));
    const facts = told.map(([words]) => words);
    const kinds = [...new Map(told.map(([, one, many]) => [one, many]))];
    return {
      ids: group.map((row) => row.id),
      at: group[0].at,
      who: group[0].who,
      undo: group.some((row) => row.undo),
      about: sorted[0].tbl,
      facts,
      short: facts.length <= FEW ? facts : kinds.map(([one, many]) => plural(told.filter((t) => t[1] === one).length, one, many)),
      can: group.some((row) => row.tbl === 'members' || row.tbl === 'safety') ? 'never' : stands('now') ? (used ? 'changed' : 'undo') : stands('was') ? 'undone' : 'changed',
    };
  });
}
