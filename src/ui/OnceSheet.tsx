import { useMemo, useState } from 'react';
import type { Figures } from '../data/balances.ts';
import { blankLine, newId, type Change } from '../data/changes.ts';
import { POTS, openFrom, openPart, potsFor, removeOnce, saveOnce, takenFrom, withPayments, type OnceCost, type OnceDraft, type Pot } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { longDate } from '../lib/dates.ts';
import { asTyped, parseMoney, rand, randCents } from '../lib/money.ts';
import { accountsOf } from '../lib/month.ts';
import { outlook, roomFor } from '../lib/outlook.ts';
import type { Line, Txn } from '../lib/types.ts';
import { AFTER, BalanceFields, useBalance } from './balance.tsx';
import { Changes } from './effect.tsx';
import { Choice, Field, MoneyInput, RemoveButton, Sheet } from './kit.tsx';
import { MissedNotice, MonthSelect, PartsField, PotsField, ShortNotice, onceEffect } from './once.tsx';
import { AMOUNT, submit, useSave } from './saving.tsx';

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
  const was = cost && openPart(data, view, cost);
  const behind = was?.behind ?? 0;
  const total = payment ? -payment.amount : was?.amount;

  const [name, setName] = useState(cost?.line.name ?? payment?.what ?? '');
  const [amount, setAmount] = useState(total ? asTyped(total) : '');
  const [when, setWhen] = useState(was?.month ?? (month && month > first ? month : first));
  const [parts, setParts] = useState(was?.parts ?? 1);
  const [account, setAccount] = useState(cost?.line.account ?? payment?.account ?? me.account);
  const [note, setNote] = useState(cost?.line.note ?? '');
  const [pots, setPots] = useState<Pot[]>(was?.pots ?? []);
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
    const base: Line = cost?.line ?? blankLine(data, id, 'once', account);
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

  /** What is ticked already, and these. */
  const withThese = (more: Pot[]) => POTS.filter((p) => pots.includes(p) || more.includes(p));
  const effect = useMemo(() => {
    if (!amountOk) return null;
    const after = onceEffect({ data, view }, today, (more) => changesFor(withThese(more)));
    return { ...after, taken: takenFrom(after.data, after.data.monthLines.filter((m) => m.line_id === id && m.month >= view.month)) };
  }, [data, view, today, size, when, parts, account, pots, isPaid, paidOn, found?.id, balance.reading.real, balance.reading.newLimit, balance.counted]);

  const most = potsFor(data, view, draft(pots));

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
        <Field label="Which month?" hint={isNow ? `From what is in the accounts now, before ${longDate(view.from)}.` : `From the salary of ${longDate(when)}.`}>
          <MonthSelect value={when} first={first} view={view} onChange={setWhen} />
        </Field>
        <PartsField value={parts} size={size} onChange={setParts} />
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

        {amountOk && <PotsField most={most} pots={pots} taken={effect?.taken} onChange={setPots} />}

        {effect && (
          <>
            {effect.missed.length > 0 && (
              <MissedNotice
                missed={effect.missed}
                rescue={effect.rescue && withThese(effect.rescue)}
                offered={POTS.filter((p) => most[p] > 0)}
                room={effect.rescue ? null : roomFor(view, when)}
                onRescue={setPots}
              />
            )}
            {isNow && !isPaid && <ShortNotice account={account} after={effect} />}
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
