import type { Change } from '../data/changes.ts';
import { POTS, potName, spread, type Pot } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addMonths, longDate, monthName } from '../lib/dates.ts';
import { goalsOf, newlyLate, type Goal } from '../lib/goals.ts';
import { listOf } from '../lib/labels.ts';
import { r2, rand } from '../lib/money.ts';
import { limitOf } from '../lib/month.ts';
import type { Outlook } from '../lib/outlook.ts';
import { aboutRoom, missedWords, stateAfter, type State } from './effect.tsx';
import { Field, Icon } from './kit.tsx';

/* What the form for one once-off cost and the form for all of them share. */

const MONTHS_AHEAD = 24;
const MOST_PARTS = 12;

/** The pay month in which a cost, or the first part of it, goes out. */
export function MonthSelect({ value, first, view, label, onChange }: { value: string; first: string; view: Outlook; label?: string; onChange: (month: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {Array.from({ length: MONTHS_AHEAD + 1 }, (_, i) => addMonths(first, i)).map((m) => (
        <option key={m} value={m}>{m === view.month ? `This month, until ${longDate(view.status.end)}` : monthName(m)}</option>
      ))}
    </select>
  );
}

/** " of R500", or " of about R333" when it does not divide evenly. */
export function partSize(size: number, n: number): string {
  const [first] = spread(size, n);
  return r2(first * n) === size && Number.isInteger(first) ? ` of ${rand(first)}` : ` of about ${rand(size / n)}`;
}

export function PartsField({ value, size, onChange }: { value: number; size: number | null; onChange: (parts: number) => void }) {
  return (
    <Field label="All at once, or in parts?">
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {Array.from({ length: MOST_PARTS }, (_, i) => i + 1).map((n) => (
          <option key={n} value={n}>{n === 1 ? 'All at once' : `In ${n} monthly parts${size !== null && size > 0 ? partSize(size, n) : ''}`}</option>
        ))}
      </select>
    </Field>
  );
}

/** What else can pay for a cost, so that not all of it comes out of the extra for the debts. */
export function PotsField({ most, pots, taken, onChange }: { most: Record<Pot, number>; pots: Pot[]; taken?: Record<Pot, number>; onChange: (pots: Pot[]) => void }) {
  const { data } = useStore();
  const offered = POTS.filter((p) => most[p] > 0);
  if (!offered.length) return null;
  return (
    <fieldset className="field pots">
      <legend>Take some of it from</legend>
      <small>Tick nothing, and it all comes out of the extra for your debts.</small>
      {offered.map((p) => (
        <label key={p} className="check">
          <input type="checkbox" checked={pots.includes(p)} onChange={(e) => onChange(POTS.filter((x) => (x === p ? e.target.checked : pots.includes(x))))} />
          <span>{potName(data, p)}</span>
          <span className="num soft">{pots.includes(p) ? <b>{rand(taken?.[p] ?? 0)}</b> : `up to ${rand(most[p])}`}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** What a change to once-off costs does, and the least that has to come from elsewhere as well to keep every goal. */
export function onceEffect(before: State, today: string, changesWith: (more: Pot[]) => Change[]) {
  const goals = goalsOf(before.data, before.view);
  const look = (more: Pot[]) => {
    const after = stateAfter(before.data, changesWith(more), today);
    return { ...after, missed: newlyLate(goals, goalsOf(after.data, after.view)) };
  };
  const after = look([]);
  const rescue = after.missed.length ? POTS.map((_, i) => POTS.slice(0, i + 1)).find((more) => !look(more).missed.length) : undefined;
  return { ...after, rescue };
}

/** Which goals this misses, and how to keep them. */
export function MissedNotice({ missed, rescue, offered, room = null, onRescue }: {
  missed: Goal[];
  rescue?: Pot[];
  /** What still has money to give. */
  offered: Pot[];
  /** The most that would fit, when anybody can tell. */
  room?: number | null;
  onRescue: (pots: Pot[]) => void;
}) {
  const { data } = useStore();
  const names = (list: Pot[]) => listOf(list.map((p) => potName(data, p)));
  const from = rescue?.filter((p) => offered.includes(p));
  return (
    <div className="notice warn-box" role="status">
      <Icon name="warn" />
      <div className="grow">
        <b>{missedWords(missed)}</b>{' '}
        {from ? (
          <>
            Take it from {names(from)} first, and every goal stays on time.
            <div><button type="button" className="button" onClick={() => onRescue(from)}>Do that</button></div>
          </>
        ) : (
          `${offered.length ? `Even with ${names(offered)} it does not fit. ` : ''}${room !== null && room >= 50 ? `A cost of ${aboutRoom(room)} would. ` : ''}You can also make up for it by putting less into miscellaneous or savings in the months after.`
        )}
      </div>
    </div>
  );
}

/** For a cost of this month: says so when the account it is paid from cannot carry it until the next salary. */
export function ShortNotice({ account, after }: { account: string; after: State }) {
  const { data } = useStore();
  const end = after.view.status.ends.find((e) => e.account === account)?.amount;
  if (end === undefined || end >= -limitOf(data, account)) return null;
  const overdraft = data.debts.find((d) => d.kind === 'overdraft');
  return (
    <div className="notice warn-box" role="status">
      <Icon name="warn" />
      <p className="grow">
        <b>{account} does not have enough for this before {longDate(after.view.from)}.</b>{' '}
        {overdraft && overdraft.account !== account ? `Pay it from ${overdraft.account} if you can.` : 'Let a later salary pay for it if you can.'}
      </p>
    </div>
  );
}
