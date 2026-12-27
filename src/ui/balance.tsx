import { useMemo, useState, type ReactNode } from 'react';
import {
  NO_FIGURES, alreadyIn, overdraftAt, paidLately, readFigures, saveBalance, spotFor, verdict, type Figures, type Reading, type Verdict,
} from '../data/balances.ts';
import { applyChange, loanNow, moment, type Change } from '../data/changes.ts';
import { useStore } from '../data/store.tsx';
import { longDate } from '../lib/dates.ts';
import { asTyped, parseMoney, r2, rand } from '../lib/money.ts';
import { balanceNow, earlyStarts, loanAt, monthFor } from '../lib/month.ts';
import { limitStep, outlook, type Outlook } from '../lib/outlook.ts';
import type { Data, Txn } from '../lib/types.ts';
import { Choice, Field, Icon, MoneyInput, Sheet } from './kit.tsx';
import { AMOUNT, submit, useSave } from './saving.tsx';

const EARLIER: Verdict = { good: true, words: 'It fits. It is from before payments that are here already, so the newer balance stays.' };
const unread = (text: string) => text.trim() !== '' && parseMoney(text) === null;

export interface BalanceTyped {
  account: string;
  figures: Figures;
  change: (patch: Partial<Figures>) => void;
  reading: Reading;
  /** The overdraft limit the app knows. Null for an account without one. */
  limit: number | null;
  /** Something was typed that cannot be saved like this. */
  bad: boolean;
  says: Verdict | null;
  /** The balance given that day already had this payment in it. */
  counted: boolean;
  /** Asks whether a balance given that day already had this payment in it, when no new balance is typed. */
  box: ReactNode;
  /** For a payment that is saved without a new balance. */
  created_at: string;
  save: (payment?: Txn) => Change[];
}

/** A balance read off the bank's screen, on its own or together with the payment that was just made. */
export function useBalance({ data: given, view, account, date, amount, line = null, entry, start }: {
  /** The budget with payments in it that are saved together with the balance. */
  data?: Data;
  view: Outlook;
  account: string;
  date: string;
  /** Minus for money out, 0 until someone has typed it, null when no payment comes with the balance. */
  amount: number | null;
  /** What it was for. A salary starts a new month. */
  line?: string | null;
  /** A payment that is here already, when that is being changed. */
  entry?: Txn;
  start?: Partial<Figures>;
}): BalanceTyped {
  const { data: saved, today } = useStore();
  const data = given ?? saved;
  const [typed, setTyped] = useState({ ...NO_FIGURES, ...start, account });
  const [choice, setChoice] = useState<{ on: string; counted: boolean } | null>(null);
  // A balance belongs to one account. The other one starts empty.
  const figures = typed.account === account ? typed : { ...NO_FIGURES, account };
  const limit = overdraftAt(account, data)?.credit_limit ?? null;
  const now = balanceNow(data, account);
  const gap = view.status.gaps[account] ?? 0;

  // A payment on a day that also has a balance is in that balance already, or it came after it.
  // Counted twice, it would put the whole budget out. The app guesses, and the person typing decides.
  const sameDay = now !== null && now.from.on_date === date;
  const on = `${account} ${date}`;
  const was = sameDay && entry ? entry.created_at <= now.from.created_at : undefined;
  const counted = sameDay && ((choice?.on === on ? choice.counted : was) ?? alreadyIn(gap, amount ?? 0));
  const created_at = !sameDay ? (entry?.created_at ?? moment()) : counted === was ? entry!.created_at : counted ? now.from.created_at : moment();

  const inIt = now !== null && (date < now.from.on_date || counted);
  const placed = amount ? { id: 'new', account, on_date: date, amount } : null;
  const reading = readFigures(figures, {
    limit,
    expected: now && r2(now.amount + (inIt ? 0 : (amount ?? 0))),
    recent: paidLately(data, account, today) + Math.max(0, -(amount ?? 0)),
    asked: limitStep(data, view)?.next,
    fits: (balance) => placed !== null && spotFor(data, placed, balance).earlier,
  });
  const { real } = reading;
  const save = (payment?: Txn) => saveBalance(data, account, today, reading, payment);

  const says = useMemo(() => {
    if (real === null || !now || amount === 0 || !date || monthFor(date, account, earlyStarts(data)) !== view.month) return null;
    if (placed && spotFor(data, placed, real).earlier) return EARLIER;
    const payment: Txn | undefined = placed ? { ...placed, what: '', line_id: line, source: 'typed', confirmed: false, ext_key: null, created_by: null, created_at: moment() } : undefined;
    const after = outlook(save(payment).reduce(applyChange, data), today);
    return verdict(account, gap, after.status.gaps[account] ?? 0, amount !== null && Math.abs(real - now.amount) < 1);
  }, [data, view, today, account, date, amount, line, real]);

  return {
    account,
    figures,
    change: (patch) => setTyped({ ...figures, ...patch, account }),
    reading,
    limit,
    bad: unread(figures.available) || unread(figures.balance) || (real === null && (figures.available + figures.balance).trim() !== ''),
    says,
    counted,
    box: sameDay && (
      <label className="check">
        <input type="checkbox" checked={counted} onChange={(e) => setChoice({ on, counted: e.target.checked })} />
        <span>The {account} balance {date === today ? 'you gave today' : `of ${longDate(date)}`} already counts it</span>
      </label>
    ),
    created_at,
    save,
  };
}

/** Where to find the balance after a payment. */
export const AFTER = 'It is in the bank’s app or its message about the payment. Leave it empty if you do not have it.';

/** Which figure to type in, in the words of the bank's own app. */
const FIGURE: Record<string, string> = { Capitec: 'The amount at “Main Account”, not the one at “Savings”.' };

export function BalanceFields({ of: b, label, hint, bad, first }: {
  of: BalanceTyped;
  label: string;
  /** Said after what the figure is, while nothing is typed. */
  hint?: string;
  bad?: boolean;
  first?: boolean;
}) {
  const { account, figures, change, reading, limit } = b;
  const { real, waiting, doubt } = reading;
  const said = b.says && (
    <p className={b.says.good ? 'state good' : 'state warn'} role="status">
      <Icon name={b.says.good ? 'check' : 'info'} size={20} />
      <span>{b.says.words}</span>
    </p>
  );
  if (limit === null) {
    return (
      <>
        <Field label={label} bad={bad ? AMOUNT : null} hint={[FIGURE[account], real === null ? hint : ''].filter(Boolean).join(' ')}>
          <MoneyInput value={figures.balance} onChange={(balance) => change({ balance })} first={first} />
        </Field>
        {said}
      </>
    );
  }
  // New figures ask the same questions again.
  const type = (patch: Partial<Figures>) => change({ ...patch, changed: null, limit: '' });
  return (
    <>
      <fieldset className="field figures">
        <legend>{label}</legend>
        <div className="pair">
          <Field label="Available"><MoneyInput value={figures.available} onChange={(available) => type({ available })} first={first} /></Field>
          <Field label="Balance"><MoneyInput value={figures.balance} minus={reading.overdrawn && (parseMoney(figures.balance) ?? 0) > 0} onChange={(balance) => type({ balance })} /></Field>
        </div>
        {bad && !doubt ? (
          <small className="bad" role="alert">{AMOUNT}</small>
        ) : real !== null ? (
          <small role="status">
            So {leftWords(real, reading.newLimit ?? limit)}{waiting >= 1 && `, with ${rand(waiting)} of card payments the bank has not finished yet`}.
            {!figures.available.trim() && ' Type “Available” too if you can. It counts every card payment straight away.'}
          </small>
        ) : !doubt && (
          <small>“Available” still has your {rand(limit)} overdraft in it, so the app takes that off. One of the two is enough. {hint}</small>
        )}
      </fieldset>
      {reading.askMinus && (
        <Choice
          label="Is there a minus in front of that balance?"
          value={reading.overdrawn ? 'yes' : 'no'}
          onChange={(answer) => change({ minus: answer === 'yes' })}
          options={[{ value: 'yes', label: 'Yes, a minus' }, { value: 'no', label: 'No minus' }]}
        />
      )}
      {doubt && (
        <>
          <Choice
            label={`${doubt.apart !== undefined ? `These two are ${rand(doubt.apart)} apart` : `That is ${rand(doubt.less!)} less than the payments here explain`}, and the overdraft limit here is ${rand(limit)}. Has ${account} changed the limit?`}
            value={figures.changed === null ? '' : figures.changed ? 'yes' : 'no'}
            onChange={(answer) => change({ changed: answer === 'yes', limit: asTyped(doubt.suggested) })}
            options={[{ value: 'yes', label: 'Yes, changed' }, { value: 'no', label: 'No, the same' }]}
          />
          {bad && figures.changed === null && <p className="small bad" role="alert" style={{ marginTop: 6 }}>Choose one, or check what you typed.</p>}
          {figures.changed && (
            <Field label="Overdraft limit now" bad={bad ? AMOUNT : null}>
              <MoneyInput value={figures.limit} onChange={(limit) => change({ limit })} />
            </Field>
          )}
        </>
      )}
      {said}
    </>
  );
}

/** "R8,000 is left to use, and R32,000 of the overdraft is used" */
function leftWords(real: number, limit: number): string {
  const left = r2(real + limit);
  const used = real < 0 ? `${rand(-real)} of the overdraft is used` : 'the overdraft is not used';
  return left < 0 ? `the account is ${rand(-left)} over its limit` : `${rand(left)} is left to use, and ${used}`;
}

/** Brings one account up to date without a payment. */
export function BalanceSheet({ account, onClose }: { account: string; onClose: () => void }) {
  const { data, today } = useStore();
  const { busy, save } = useSave(onClose);
  const view = useMemo(() => outlook(data, today), [data, today]);
  const loan = loanAt(account, data);
  const balance = useBalance({ view, account, date: today, amount: null });
  const [owed, setOwed] = useState('');
  const [tried, setTried] = useState(false);
  const owes = parseMoney(owed);
  const owedOk = owed.trim() === '' || owes !== null;
  const ok = balance.reading.real !== null && !balance.bad;
  return (
    <Sheet title={`${account} balance now`} onClose={onClose}>
      <form
        onSubmit={submit(() => {
          setTried(true);
          if (!ok || !owedOk) return;
          void save([...balance.save(), ...(loan && owes !== null ? [loanNow(loan, owes, today)] : [])], loan && owes !== null ? `${account} balance and loan saved.` : `${account} balance saved.`);
        })}
      >
        <BalanceFields of={balance} label="What the bank’s app shows now" bad={tried && !ok} first />
        {loan && (
          <Field label={`Still owed on the ${loan.name} (optional)`} bad={tried && !owedOk ? AMOUNT : null} hint="The amount at “Credit” in the same app.">
            <MoneyInput value={owed} onChange={setOwed} />
          </Field>
        )}
        <div className="actions">
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save balance'}</button>
        </div>
      </form>
    </Sheet>
  );
}
