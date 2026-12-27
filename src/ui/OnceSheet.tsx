import { useMemo, useState } from 'react';
import type { Figures } from '../data/balances.ts';
import { newId, type Change } from '../data/changes.ts';
import { POTS, openFrom, potName, potsFor, removeOnce, saveOnce, spread, takenFrom, withPayments, type OnceCost, type OnceDraft, type Pot } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addMonths, fullDate, longDate, parts as partsOf } from '../lib/dates.ts';
import { goalsOf, newlyLate } from '../lib/goals.ts';
import { listOf } from '../lib/labels.ts';
import { asTyped, parseMoney, r2, rand, randCents } from '../lib/money.ts';
import { accountsOf, limitOf } from '../lib/month.ts';
import { outlook, roomFor } from '../lib/outlook.ts';
import type { Line, Txn } from '../lib/types.ts';
import { AFTER, BalanceFields, useBalance } from './balance.tsx';
import { Changes, aboutRoom, missedWords, stateAfter } from './effect.tsx';
import { Choice, Field, Icon, MoneyInput, RemoveButton, Sheet } from './kit.tsx';
import { AMOUNT, submit, useSave } from './saving.tsx';

const MONTHS_AHEAD = 24;
const MOST_PARTS = 12;

/** Adds or changes a once-off cost, and shows what it does to the budget and the debts before it is saved. */
export function OnceSheet({ cost, payment, figures, month, onClose }: {
  cost?: OnceCost;
  /** A payment that turns out to be a once-off cost. */
  payment?: Txn;
  /** The balance after it, when that was typed in already. */
  figures?: Figures;
  month?: string;
  onClose: () => void;
}) {
  const { data, me, today } = useStore();
  const { busy, save } = useSave(onClose);
  const view = useMemo(() => outlook(data, today), [data, today]);
  const [id] = useState(() => cost?.line.id ?? newId());
  const first = openFrom(view, id);
  const coming = cost?.rows.filter((r) => r.month >= first) ?? [];
  const behind = (cost?.rows ?? []).filter((r) => r.month < first).reduce((sum, r) => sum + r.amount, 0);
  const total = payment ? -payment.amount : r2(coming.reduce((sum, r) => sum + r.amount, 0));

  const [name, setName] = useState(cost?.line.name ?? payment?.what ?? '');
  const [amount, setAmount] = useState(total ? asTyped(total) : '');
  const [when, setWhen] = useState(coming[0]?.month ?? (month && month > first ? month : first));
  const [parts, setParts] = useState(Math.max(1, coming.length));
  const [account, setAccount] = useState(cost?.line.account ?? payment?.account ?? me.account);
  const [note, setNote] = useState(cost?.line.note ?? '');
  const [pots, setPots] = useState<Pot[]>(() => {
    const taken = takenFrom(data, coming);
    return POTS.filter((p) => taken[p] > 0);
  });
  const [paid, setPaid] = useState(false);
  const [paidOn, setPaidOn] = useState(payment?.on_date ?? today);
  const [paymentId] = useState(() => payment?.id ?? newId());
  const [tried, setTried] = useState(false);

  const size = parseMoney(amount);
  const amountOk = size !== null && size > 0;
  const isNow = when === view.month;
  const isPaid = !cost && isNow && parts === 1 && (paid || !!payment);
  /** The payment itself, when it is in the app already. It gets its place instead of being typed in twice. */
  const found = payment ?? (isPaid && amountOk ? view.status.unsorted.find((t) => t.account === account && t.amount === -size) : undefined);
  const typed = isPaid && !found;
  const dateOk = !typed || (paidOn >= view.month && paidOn <= today);
  /** Not in the app yet, so the balance after it is worth asking for. */
  const isNew = typed || (payment !== undefined && !data.txns.some((t) => t.id === payment.id));
  const balance = useBalance({ view, account, date: paidOn, amount: -(size ?? 0), start: figures });
  const balanceOk = !isNew || !balance.bad;

  const draft = (from: Pot[]): OnceDraft => {
    const base: Line = cost?.line ?? {
      id, grp: 'once', slot: 'other', name: '', amount: 0, account, track: 'bill', due_day: null, note: '', last_actual: null, debt_id: null, investment_id: null, archived: false,
      sort: Math.max(0, ...data.lines.filter((l) => l.grp === 'once').map((l) => l.sort)) + 1,
    };
    return { line: { ...base, name: name.trim(), account, note: note.trim() }, amount: size ?? 0, month: when, parts, pots: from };
  };
  const changesFor = (from: Pot[]): Change[] => {
    const saved = saveOnce(data, view, draft(from));
    if (!isPaid || !dateOk) return withPayments(data, today, saved);
    const row: Txn = found
      ? { ...found, line_id: id }
      : { id: paymentId, account, on_date: paidOn, amount: -size!, what: name.trim(), line_id: id, source: 'typed', confirmed: false, ext_key: null, created_by: me.user_id, created_at: balance.created_at };
    return [...saved, ...(isNew ? balance.save(row) : [{ do: 'save-txns' as const, rows: [row] }])];
  };

  const effect = useMemo(() => {
    if (!amountOk) return null;
    const look = (from: Pot[]) => stateAfter(data, changesFor(from), today);
    const before = goalsOf(data, view);
    const missedIn = (s: ReturnType<typeof look>) => newlyLate(before, goalsOf(s.data, s.view));
    const after = look(pots);
    const missed = missedIn(after);
    // The least that has to come from elsewhere to keep every goal.
    const rescue = missed.length ? POTS.map((_, i) => POTS.filter((p, n) => n <= i || pots.includes(p))).find((more) => !missedIn(look(more)).length) : undefined;
    return { ...after, missed, rescue, taken: takenFrom(after.data, after.data.monthLines.filter((m) => m.line_id === id && m.month >= view.month)) };
  }, [data, view, today, size, when, parts, account, pots, isPaid, paidOn, found?.id, balance.reading.real, balance.reading.newLimit, balance.counted]);

  const most = potsFor(data, view, draft(pots));
  const offered = POTS.filter((p) => most[p] > 0);
  const room = effect?.missed.length && !effect.rescue ? roomFor(view, when) : null;
  const overdraft = data.debts.find((d) => d.kind === 'overdraft');
  const end = effect && isNow && !isPaid ? effect.view.status.ends.find((e) => e.account === account)?.amount : undefined;
  const short = end !== undefined && end < -limitOf(data, account);
  const names = (list: Pot[]) => listOf(list.map((p) => potName(data, p)));

  const onSave = () => {
    setTried(true);
    if (amountOk && dateOk && balanceOk && name.trim()) void save(changesFor(pots), cost ? 'Saved. The plan has moved with it.' : `${name.trim()} is in the budget.`);
  };

  return (
    <Sheet title={cost ? cost.line.name : 'Add a once-off cost'} onClose={onClose}>
      <form onSubmit={submit(onSave)}>
        <Field label="What is it?" bad={tried && !name.trim() ? 'Give it a name.' : null}>
          <input value={name} maxLength={60} data-first={!cost || undefined} placeholder="For example new tyres" onChange={(e) => setName(e.target.value)} />
        </Field>
        {payment ? <p className="soft">{randCents(size ?? 0)} from {account} on {longDate(payment.on_date)}.</p> : <>
        <Field
          label={behind > 0 ? 'How much is still to come?' : 'How much?'}
          bad={tried && !amountOk ? AMOUNT : null}
          hint={behind > 0 ? `${rand(behind)} is behind you and stays as it was.` : undefined}
        >
          <MoneyInput value={amount} onChange={setAmount} />
        </Field>
        <Field label="Which money pays for it?">
          <select value={when} onChange={(e) => setWhen(e.target.value)}>
            {Array.from({ length: MONTHS_AHEAD + 1 }, (_, i) => addMonths(first, i)).map((m) => (
              <option key={m} value={m}>{m === view.month ? `What we have now, before ${longDate(view.from)}` : `The ${partsOf(m).y === partsOf(view.from).y ? longDate(m) : fullDate(m)} salary`}</option>
            ))}
          </select>
        </Field>
        <Field label="All at once, or in parts?">
          <select value={parts} onChange={(e) => setParts(Number(e.target.value))}>
            {Array.from({ length: MOST_PARTS }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>{n === 1 ? 'All at once' : `In ${n} monthly parts${amountOk ? partSize(size, n) : ''}`}</option>
            ))}
          </select>
        </Field>
        <Choice label="Account" value={account} onChange={setAccount} options={accountsOf(data).map((a) => ({ value: a, label: a }))} />
        {!cost && isNow && parts === 1 && (
          <label className="check">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />
            <span>It is already paid</span>
          </label>
        )}
        {isPaid && found && <p className="small soft">That payment is here already: {found.what}, {longDate(found.on_date)}. It goes with this cost, so it counts once.</p>}
        {typed && (
          <>
            <Field label="Paid on" bad={tried && !dateOk ? `Choose a day from ${longDate(view.month)} to today.` : null}>
              <input type="date" value={paidOn} min={view.month} max={today} onChange={(e) => setPaidOn(e.target.value)} />
            </Field>
          </>
        )}
        </>}
        {isNew && (
          <>
            <BalanceFields of={balance} label={`${account} balance after this payment`} hint={AFTER} bad={tried && balance.bad} />
            {balance.reading.real === null && balance.box}
          </>
        )}

        {amountOk && offered.length > 0 && (
          <fieldset className="field pots">
            <legend>Take some of it from</legend>
            <small>Tick nothing, and it all comes out of the extra for your debts.</small>
            {offered.map((p) => (
              <label key={p} className="check">
                <input type="checkbox" checked={pots.includes(p)} onChange={(e) => setPots(e.target.checked ? [...pots, p] : pots.filter((x) => x !== p))} />
                <span>{potName(data, p)}</span>
                <span className="num soft">{pots.includes(p) ? <b>{rand(effect?.taken[p] ?? 0)}</b> : `up to ${rand(most[p])}`}</span>
              </label>
            ))}
          </fieldset>
        )}

        {effect && (
          <>
            {effect.missed.length > 0 && (
              <div className="notice warn-box" role="status">
                <Icon name="warn" />
                <div className="grow">
                  <b>{missedWords(effect.missed)}</b>{' '}
                  {effect.rescue ? (
                    <>
                      Take it from {names(effect.rescue)} first, and every goal stays on time.
                      <div><button type="button" className="button" onClick={() => setPots(effect.rescue!)}>Do that</button></div>
                    </>
                  ) : (
                    `${offered.length ? `Even with ${names(offered)} it does not fit. ` : ''}${room !== null && room >= 50 ? `A cost of ${aboutRoom(room)} would. ` : ''}You can also make up for it with less wants or savings in the months after.`
                  )}
                </div>
              </div>
            )}
            {short && (
              <div className="notice warn-box" role="status">
                <Icon name="warn" />
                <p className="grow">
                  <b>{account} does not have enough for this before {longDate(view.from)}.</b>{' '}
                  {overdraft && overdraft.account !== account ? `Pay it from ${overdraft.account} if you can.` : 'Let a later salary pay for it if you can.'}
                </p>
              </div>
            )}
            <Changes before={{ data, view }} after={effect} month={when} once />
          </>
        )}

        <details>
          <summary>{note ? 'Note' : 'Add a note'}</summary>
          <Field label="Note (optional)">
            <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </details>
        <div className="actions">
          {cost && <RemoveButton label="Remove" onRemove={() => void save(removeOnce(data, view, cost), `${cost.line.name} removed.`)} />}
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
}

function partSize(size: number, n: number): string {
  const [first] = spread(size, n);
  return r2(first * n) === size && Number.isInteger(first) ? ` of ${rand(first)}` : ` of about ${rand(size / n)}`;
}
