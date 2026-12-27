import { addMonths, payMonthOf } from '../lib/dates.ts';
import { r2 } from '../lib/money.ts';
import { accountsOf, currentMonth, earlyStarts, monthFor } from '../lib/month.ts';
import type { Outlook } from '../lib/outlook.ts';
import { normalAmount, overrideFor, plannedFor } from '../lib/plan.ts';
import type { Data, Line, MonthLine } from '../lib/types.ts';
import { applyChange, placeOf, type Change, type MonthAmount } from './changes.ts';

/*
 * Costs that come once: a car service, a licence, a burst tyre. Each is a budget line without
 * a normal amount, only an amount in the pay months it falls in. It comes out of the money
 * left for the debts, unless surprises, wants or savings pay for it first.
 */

export interface OnceCost {
  line: Line;
  /** The pay months it falls in, the first one first. */
  rows: MonthLine[];
}

export function onceCosts(data: Pick<Data, 'lines' | 'monthLines'>): OnceCost[] {
  const first = (c: OnceCost) => c.rows[0]?.month ?? '9';
  return data.lines
    .filter((l) => l.grp === 'once' && !l.archived)
    .map((line) => ({
      line,
      rows: data.monthLines.filter((m) => m.line_id === line.id && m.amount > 0).sort((a, b) => a.month.localeCompare(b.month)),
    }))
    .sort((a, b) => first(a).localeCompare(first(b)) || a.line.sort - b.line.sort);
}

/** An old once-off cost does not have to be offered for a new payment any more. */
export const stillComing = (line: Line, data: Pick<Data, 'monthLines'>, today: string): boolean => {
  const from = addMonths(payMonthOf(today), -2);
  return data.monthLines.some((m) => m.line_id === line.id && m.month >= from);
};

/* ---------- where the money can come from ---------- */

export type Pot = 'surprises' | 'wants' | 'saving';
/** In the order they pay: what is set aside for this first, savings last. */
export const POTS: Pot[] = ['surprises', 'wants', 'saving'];

const inPot = (line: Line, pot: Pot) => (pot === 'surprises' ? line.slot === 'surprises' : line.grp === pot);

/** "GoalSave" when every line in it is called that, otherwise a general name. */
export function potName(data: Pick<Data, 'lines'>, pot: Pot): string {
  const names = [...new Set(data.lines.filter((l) => !l.archived && inPot(l, pot)).map((l) => l.name))];
  return names.length === 1 ? names[0] : { surprises: 'Surprises', wants: 'Miscellaneous', saving: 'Savings' }[pot];
}

/** What each line of a pot can still give in a pay month: never what is spent already, nor more than was planned when some came back. */
function givers(data: Data, view: Outlook, pot: Pot, month: string): { line: Line; most: number }[] {
  return data.lines.filter((l) => inPot(l, pot)).map((line) => {
    const used = month === view.month ? (view.status.lines.find((s) => s.line.id === line.id)?.used ?? 0) : 0;
    return { line, most: r2(Math.max(0, plannedFor(line, month, data.monthLines) - Math.max(0, used))) };
  });
}

/** What was taken from each pot, added up over some pay months of a cost. */
export function takenFrom(data: Data, rows: MonthLine[]): Record<Pot, number> {
  const sum: Record<Pot, number> = { surprises: 0, wants: 0, saving: 0 };
  for (const row of rows) {
    for (const [id, amount] of Object.entries(row.taken ?? {})) {
      const line = data.lines.find((l) => l.id === id);
      const pot = line && POTS.find((p) => inPot(line, p));
      if (pot) sum[pot] = r2(sum[pot] + amount);
    }
  }
  return sum;
}

/* ---------- changing a cost ---------- */

export interface OnceDraft {
  line: Line;
  /** The whole cost, or what is still to come when a part of it is behind you. */
  amount: number;
  /** The pay month of the first part. */
  month: string;
  parts: number;
  pots: Pot[];
}

/** Equal parts to the cent. The last one takes what is left over. */
export function spread(amount: number, parts: number): number[] {
  const each = Math.floor(Math.round(amount * 100) / parts) / 100;
  return Array.from({ length: parts }, (_, i) => (i < parts - 1 ? each : r2(amount - each * (parts - 1))));
}

/** The first pay month in which a cost can still change. A part that is paid stays as it was. */
export const openFrom = (view: Outlook, lineId: string): string => (view.status.lines.some((s) => s.line.id === lineId && s.done) ? view.from : view.month);
/** What is paid or behind you is only there to look back at. */
export const canChange = (view: Outlook, cost: OnceCost): boolean => cost.rows.some((r) => r.month >= openFrom(view, cost.line.id));

/** The part of a cost that is still to come, which is what the forms change, and how much of it is behind you. */
export function openPart(data: Data, view: Outlook, cost: OnceCost): Omit<OnceDraft, 'line'> & { behind: number } {
  const from = openFrom(view, cost.line.id);
  const sum = (rows: MonthLine[]) => r2(rows.reduce((total, r) => total + r.amount, 0));
  const open = cost.rows.filter((r) => r.month >= from);
  const taken = takenFrom(data, open);
  return {
    amount: sum(open), month: open[0]?.month ?? from, parts: Math.max(1, open.length),
    pots: POTS.filter((p) => taken[p] > 0), behind: sum(cost.rows.filter((r) => r.month < from)),
  };
}

const setMonths = (data: Data, rows: MonthAmount[]): Data => applyChange(data, { do: 'set-months', rows });

/**
 * Takes what is still open of a cost out of this pay month and later ones, and gives other lines back what they
 * gave up for it. Never more than their normal amount: someone may have changed it since.
 */
export function clearCost(data: Data, view: Outlook, lineId: string): Data {
  for (const row of data.monthLines.filter((m) => m.line_id === lineId && m.month >= openFrom(view, lineId))) {
    const rows: MonthAmount[] = [{ line_id: lineId, month: row.month, amount: null }];
    for (const [id, taken] of Object.entries(row.taken ?? {})) {
      const line = data.lines.find((l) => l.id === id);
      // A line that was taken out of the budget since does not come back for this.
      if (!line || (line.archived && !overrideFor(line, row.month, data.monthLines))) continue;
      const now = plannedFor(line, row.month, data.monthLines);
      const amount = Math.min(r2(now + taken), Math.max(line.amount, now));
      rows.push({ line_id: id, month: row.month, amount: amount === normalAmount(line) ? null : amount });
    }
    data = setMonths(data, rows);
  }
  return data;
}

/** The most each pot could give to a cost, all its parts together. */
export function potsFor(data: Data, view: Outlook, draft: OnceDraft): Record<Pot, number> {
  const free = clearCost(data, view, draft.line.id);
  const most = { surprises: 0, wants: 0, saving: 0 };
  for (const pot of POTS) {
    for (let i = 0; i < draft.parts; i++) most[pot] += givers(free, view, pot, addMonths(draft.month, i)).reduce((sum, g) => sum + g.most, 0);
    most[pot] = r2(most[pot]);
  }
  return most;
}

/** Everything that changes when a once-off cost is added or edited. */
export function saveOnce(data: Data, view: Outlook, draft: OnceDraft): Change[] {
  const { line } = draft;
  const saved: Change = { do: 'save-line', line };
  let next = clearCost(applyChange(data, saved), view, line.id);
  spread(draft.amount, draft.parts).forEach((part, i) => {
    const month = addMonths(draft.month, i);
    const taken: Record<string, number> = {};
    const rows: MonthAmount[] = [];
    let need = part;
    for (const pot of POTS.filter((p) => draft.pots.includes(p))) {
      const from = givers(next, view, pot, month);
      const most = from.reduce((sum, g) => sum + g.most, 0);
      const take = r2(Math.min(need, most));
      if (take <= 0) continue;
      need = r2(need - take);
      // Two lines in one pot, one for each of you, give in proportion.
      let rest = take;
      from.forEach((g, n) => {
        const share = Math.min(g.most, n === from.length - 1 ? rest : r2((take * g.most) / most));
        rest = r2(rest - share);
        if (share <= 0) return;
        taken[g.line.id] = share;
        const amount = r2(plannedFor(g.line, month, next.monthLines) - share);
        rows.push({ line_id: g.line.id, month, amount: amount === normalAmount(g.line) ? null : amount });
      });
    }
    next = setMonths(next, [{ line_id: line.id, month, amount: part, taken }, ...rows]);
  });
  return [saved, ...monthChanges(data, next)];
}

/** Takes a cost off the budget. What lies behind you stays as it was. */
export function removeOnce(data: Data, view: Outlook, cost: OnceCost): Change[] {
  const changes = monthChanges(data, clearCost(data, view, cost.line.id));
  return cost.rows.some((r) => r.month < openFrom(view, cost.line.id)) ? changes : [...changes, { do: 'save-line', line: { ...cost.line, archived: true } }];
}

/**
 * Everything that changes when several costs are added, edited or taken off together. What other lines gave up for
 * them is given back first. Then each takes what it needs from what the ones before it left.
 */
export function saveOnces(data: Data, view: Outlook, drafts: OnceDraft[], gone: OnceCost[] = []): Change[] {
  const lines: Change[] = [];
  let next = data;
  const run = (changes: Change[]) => {
    lines.push(...changes.filter((c) => c.do === 'save-line'));
    next = changes.reduce(applyChange, next);
  };
  for (const cost of gone) run(removeOnce(next, view, cost));
  for (const draft of drafts) next = clearCost(next, view, draft.line.id);
  for (const draft of drafts) run(saveOnce(next, view, draft));
  return [...lines, ...monthChanges(data, next)];
}

/* ---------- when it is paid in another month than planned ---------- */

const paidIn = (data: Data, line: Line, month: string): number => {
  const starts = earlyStarts(data);
  return r2(-data.txns.filter((t) => t.line_id === line.id && monthFor(t.on_date, t.account, starts) === month).reduce((sum, t) => sum + t.amount, 0));
};

/** Lowers an amount. What wants or savings gave up in that month stays given up, so then an empty amount is kept. */
const lower = (row: MonthLine, by: number): MonthAmount => {
  const amount = r2(row.amount - by);
  return { ...row, amount: amount > 0 || Object.keys(row.taken ?? {}).length > 0 ? amount : null };
};

/** Moves up to `amount` of a cost to one pay month, from the month before it and from later ones. */
function moveTo(data: Data, cost: OnceCost, month: string, now: string, amount: number): Data {
  const before = addMonths(now, -1);
  const rows: MonthAmount[] = [];
  let need = amount;
  for (const row of cost.rows) {
    if (row.month === month || row.month < before) continue;
    const part = r2(Math.min(need, row.amount - (row.month <= now ? paidIn(data, cost.line, row.month) : 0)));
    if (part <= 0) continue;
    need = r2(need - part);
    rows.push(lower(row, part));
  }
  if (need === amount) return data;
  const here = data.monthLines.find((m) => m.line_id === cost.line.id && m.month === month);
  return setMonths(data, [...rows, { line_id: cost.line.id, month, amount: r2((here?.amount ?? 0) + amount - need), taken: here?.taken ?? {} }]);
}

/**
 * Changes with payments in them, and what those payments move in the budget: a cost that is paid
 * earlier or later than planned moves to the pay month it is paid in, so it never counts twice.
 */
export function withPayments(data: Data, today: string, changes: Change[]): Change[] {
  const paid = changes.reduce(applyChange, data);
  const now = currentMonth(today, accountsOf(paid), earlyStarts(paid));
  let next = paid;
  for (const month of [addMonths(now, -1), now]) {
    for (const cost of onceCosts(next)) {
      const over = r2(paidIn(next, cost.line, month) - plannedFor(cost.line, month, next.monthLines));
      if (over >= 1) next = moveTo(next, cost, month, now, over);
    }
  }
  return [...changes, ...monthChanges(paid, next)];
}

/** What was planned for a cost in the last pay month and never went out. */
export function leftOpen(data: Data, view: Outlook, cost: OnceCost): number {
  const row = cost.rows.find((r) => r.month === addMonths(view.month, -1));
  if (!row) return 0;
  const open = r2(row.amount - paidIn(data, cost.line, row.month));
  return open < Math.max(1, row.amount * 0.03) ? 0 : open;
}

/** Settles what is left open: it is still to be paid in this pay month, or not at all. */
export function settleOpen(data: Data, view: Outlook, cost: OnceCost, still: boolean): Change[] {
  const open = leftOpen(data, view, cost);
  const last = cost.rows.find((r) => r.month === addMonths(view.month, -1));
  if (!last || !open) return [];
  if (still) return monthChanges(data, moveTo(data, { ...cost, rows: [last] }, view.month, view.month, open));
  const changes = monthChanges(data, setMonths(data, [lower(last, open)]));
  return cost.rows.length > 1 || open < last.amount ? changes : [...changes, { do: 'save-line', line: { ...cost.line, archived: true } }];
}

const flat = (taken: MonthLine['taken'] = {}) => Object.entries(taken).map(([id, amount]) => `${id}=${amount}`).sort().join();

/** The month amounts that differ between two states of the budget. */
function monthChanges(before: Data, after: Data): Change[] {
  const old = new Map(before.monthLines.map((m) => [placeOf(m), m]));
  const rows: MonthAmount[] = [];
  for (const m of after.monthLines) {
    const was = old.get(placeOf(m));
    old.delete(placeOf(m));
    if (was?.amount !== m.amount || flat(was.taken) !== flat(m.taken)) rows.push(m);
  }
  for (const { line_id, month } of old.values()) rows.push({ line_id, month, amount: null });
  return rows.length ? [{ do: 'set-months', rows }] : [];
}
