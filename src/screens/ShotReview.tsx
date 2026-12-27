import { useMemo, useState } from 'react';
import { overdraftAt } from '../data/balances.ts';
import { applyChange, loanNow, newId } from '../data/changes.ts';
import { withPayments } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import type { Shot } from '../import/screenshot.ts';
import { countedAlready, figuresOn, sameDay, shotDrafts, shotTxns, type ShotDraft } from '../import/shots.ts';
import { OLDEST, goodDate, longDate, shortDate } from '../lib/dates.ts';
import { lineName, listOf, plural } from '../lib/labels.ts';
import { asTyped, parseMoney, randCents } from '../lib/money.ts';
import { accountsOf, latestBalance, loanAt } from '../lib/month.ts';
import { outlook } from '../lib/outlook.ts';
import type { Line, Rule } from '../lib/types.ts';
import { BalanceFields, useBalance } from '../ui/balance.tsx';
import { LineSelect, ruleFor, ruleWorthKeeping } from '../ui/forms.tsx';
import { Choice, Field, Icon, MoneyInput } from '../ui/kit.tsx';
import { AMOUNT, DAY, useSave } from '../ui/saving.tsx';

type Patch = Partial<ShotDraft>;
const wrong = (d: ShotDraft, today: string) => !d.amount || !goodDate(d.on_date, today);

/** What was read from the screenshots of one bank. Everything can be changed before it is saved. */
export function ShotReview({ shot, more, onCancel, onDone }: {
  shot: Shot;
  /** The other bank's screenshots come after this. */
  more: boolean;
  onCancel: () => void;
  onDone: () => void;
}) {
  const { data } = useStore();
  // Never a guess: payments in the wrong account would throw the whole plan off.
  const [account, setAccount] = useState(shot.account);
  return (
    <>
      <section className="section">
        <p className="lead">{shot.rows.length ? `${plural(shot.rows.length, 'payment')} found` : 'A balance, and no payments'}</p>
        <p className="soft">
          {shot.rows.length ? 'Change a name, choose a category, and untick what should stay out. ' : 'Check what was read from the picture. '}
          Nothing is saved until you tap Save.{more && ' The other bank comes after this.'}
        </p>
        <Choice
          label={shot.account ? 'Account' : 'The picture does not say which bank this is. Choose the account.'}
          value={account ?? ''}
          onChange={setAccount}
          options={accountsOf(data).map((a) => ({ value: a, label: a }))}
        />
      </section>
      {account
        ? <Checking key={account} shot={shot} account={account} onCancel={onCancel} onDone={onDone} />
        : <div className="actions"><button className="button quiet" onClick={onCancel}>Cancel</button></div>}
    </>
  );
}

function Checking({ shot, account, onCancel, onDone }: { shot: Shot; account: string; onCancel: () => void; onDone: () => void }) {
  const { data, today } = useStore();
  const { busy, save } = useSave(onDone);
  // Worked out once, so a change from the other phone cannot shift the list under your finger.
  const [found] = useState(() => shotDrafts(shot, account, data));
  const [drafts, setDrafts] = useState(found);
  /** Shops and people the app should not learn from this. */
  const [forget, setForget] = useState(new Set<string>());
  const [choice, setChoice] = useState<boolean | null>(null);
  const [owed, setOwed] = useState(shot.credit === null ? '' : asTyped(shot.credit));
  const [tried, setTried] = useState(false);

  const change = (id: string, patch: Patch) => setDrafts((all) => all.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  /** Others from the same shop get the category too, as long as nobody has chosen one for them. */
  const place = (id: string, line_id: string | null) =>
    setDrafts((all) => {
      const it = all.find((d) => d.id === id)!;
      const pattern = line_id ? ruleWorthKeeping(it.saw) : null;
      const alike = (d: ShotDraft) => pattern !== null && !d.line_id && d.amount > 0 === it.amount > 0 && ruleWorthKeeping(d.saw) === pattern;
      return all.map((d) => (d.id === id || alike(d) ? { ...d, line_id } : d));
    });

  /** What the app can learn from a category that someone chose. */
  const learns = (d: ShotDraft): string | null =>
    d.line_id === found.find((f) => f.id === d.id)!.line_id ? null : ruleFor(d.saw, data.lines.find((l) => l.id === d.line_id));
  const on = drafts.filter((d) => d.on);
  const rules = on.flatMap((d): Rule[] => {
    const pattern = learns(d);
    return pattern && !forget.has(pattern) ? [{ id: newId(), pattern, line_id: d.line_id! }] : [];
  });

  const last = latestBalance(data.balances, account);
  /** One without an amount or a date cannot be saved yet, and counts for nothing until then. */
  const right = useMemo(() => drafts.filter((d) => !wrong(d, today)), [drafts, today]);
  const onThatDay = sameDay(right, account, data);
  const counted = useMemo(() => choice ?? countedAlready(right, account, data, today), [choice, right, account, data, today]);
  const rows = useMemo(() => shotTxns(right, account, data, counted), [right, account, data, counted]);
  const added = useMemo(() => applyChange(data, { do: 'add-txns', rows }), [data, rows]);
  const view = useMemo(() => outlook(added, today), [added, today]);
  /** The balance on an older picture says nothing about now. */
  const old = shot.on < today && (shot.available ?? shot.balance) !== null;
  const start = shot.on < today ? {} : figuresOn(shot, overdraftAt(account, data)?.credit_limit ?? null);
  const balance = useBalance({ data: added, view, account, date: today, amount: null, start });
  const given = balance.reading.real !== null;

  const loan = shot.credit === null ? null : loanAt(account, data);
  const owes = loan ? parseMoney(owed) : null;
  const ok = !on.some((d) => wrong(d, today)) && !balance.bad && (!loan || !owed.trim() || owes !== null);
  const nothing = !on.length && !given && owes === null && !owed.trim() && !balance.bad;
  const left = on.filter((d) => !d.line_id).length;

  const onSave = () => {
    setTried(true);
    if (nothing) return onDone();
    if (!ok) return;
    const said = listOf([on.length ? plural(on.length, 'payment') : '', given ? `the ${account} balance` : '', owes !== null ? 'the loan' : ''].filter(Boolean));
    void save(
      withPayments(data, today, [
        ...(rows.length ? [{ do: 'add-txns' as const, rows }] : []),
        ...balance.save(),
        ...(rules.length ? [{ do: 'add-rules' as const, rules: [...new Map(rules.map((r) => [r.pattern, r])).values()] }] : []),
        ...(loan && owes !== null ? [loanNow(loan, owes, today)] : []),
      ]),
      `${said.replace(/^./, (c) => c.toUpperCase())} saved.`,
    );
  };

  const list = (which: ShotDraft[]) => (
    <ul className="rows">
      {which.map((d) => (
        <ShotItem
          key={d.id}
          draft={d}
          account={account}
          tried={tried}
          pattern={learns(d)}
          forget={forget}
          setForget={setForget}
          change={(patch) => change(d.id, patch)}
          place={(line_id) => place(d.id, line_id)}
        />
      ))}
    </ul>
  );
  const known = drafts.filter((d) => d.sure);
  const fresh = drafts.filter((d) => !d.sure);

  return (
    <>
      {fresh.length > 0 && (
        <section className="section">
          <header><h2>{known.length ? `${plural(fresh.length, 'payment')} to check` : 'Check each payment'}</h2></header>
          {list(fresh)}
        </section>
      )}
      {known.length > 0 && (
        <section className="section">
          {!fresh.length && <p className="state good"><Icon name="check" size={20} />Nothing new. {known.length === 1 ? 'This payment is' : `All ${known.length} are`} in the app already.</p>}
          <details>
            <summary>{fresh.length ? `${plural(known.length, 'payment')} already in the app` : known.length === 1 ? 'See which one' : 'See which ones'}</summary>
            {list(known)}
          </details>
        </section>
      )}
      <section className="section">
        <header><h2>{account} balance</h2></header>
        {old && <p className="soft">The picture is from {longDate(shot.on)}, so the balance on it was left out.</p>}
        <BalanceFields
          of={balance}
          label={Object.keys(start).length ? 'What the picture shows' : 'What the bank’s app shows now (optional)'}
          hint="With it the app can check that nothing is missing."
          bad={tried && balance.bad}
        />
        {!given && last && onThatDay.length > 0 && (
          <label className="check">
            <input type="checkbox" checked={counted} onChange={(e) => setChoice(e.target.checked)} />
            <span>
              The {account} balance {last.on_date === today ? 'you gave today' : `of ${longDate(last.on_date)}`} already counts {onThatDay.length === 1 ? 'the payment' : `the ${onThatDay.length} payments`} of {last.on_date === today ? 'today' : 'that day'}
            </span>
          </label>
        )}
        {loan && (
          <Field label={`Still owed on the ${loan.name}`} bad={tried && owed.trim() && owes === null ? AMOUNT : null} hint="From “Credit” on the picture. Empty it if that is something else.">
            <MoneyInput value={owed} onChange={setOwed} />
          </Field>
        )}
      </section>
      <div className="save-bar">
        {tried && !ok
          ? <p className="small bad" role="alert">Something above still needs a look. It is marked in red.</p>
          : left > 0 && <p className="small soft">{plural(left, 'payment')} still without a category. You can also choose later.</p>}
        <div className="actions" style={{ marginTop: left || (tried && !ok) ? 8 : 0 }}>
          <button className="button quiet" onClick={onCancel}>Cancel</button>
          <button className="button" disabled={busy} onClick={onSave}>
            {busy ? 'Saving…' : on.length ? `Save ${plural(on.length, 'payment')}` : nothing ? 'Done' : 'Save'}
          </button>
        </div>
      </div>
    </>
  );
}

function ShotItem({ draft: d, account, tried, pattern, forget, setForget, change, place }: {
  draft: ShotDraft;
  account: string;
  tried: boolean;
  pattern: string | null;
  forget: Set<string>;
  setForget: (s: Set<string>) => void;
  change: (patch: Patch) => void;
  place: (line_id: string | null) => void;
}) {
  const { data, today } = useStore();
  const [amount, setAmount] = useState(asTyped(Math.abs(d.amount)));
  const [way, setWay] = useState<'out' | 'in'>(d.amount > 0 ? 'in' : 'out');
  const [correct, setCorrect] = useState(!d.dateSeen);
  const bad = tried && wrong(d, today);
  const day = goodDate(d.on_date, today) ? shortDate(d.on_date) : null;
  const type = (text: string, to: 'out' | 'in') => {
    setAmount(text);
    setWay(to);
    const size = Math.abs(parseMoney(text) ?? 0);
    change({ amount: to === 'in' ? size : -size });
  };
  const name = d.what.trim() || 'this payment';
  return (
    <li className={d.on ? 'item' : 'item off'}>
      <label className="item-top">
        <input type="checkbox" checked={d.on} aria-label={`Save ${name}, ${randCents(d.amount)}`} onChange={(e) => change({ on: e.target.checked })} />
        <span className="grow">
          {!d.on && <span className="name">{d.what || 'No name found'}</span>}
          <span className={d.on ? undefined : 'sub'}>
            {day && d.dateSeen ? day : <span className="warn">{day ? `No date on the picture. ${d.on_date === today ? 'Today' : day}?` : DAY}</span>}
            {d.amount > 0 && ', money in'}
            {!d.on && d.same && <Here same={d.same} sure={d.sure} named={d.what} line={data.lines.find((l) => l.id === d.same!.line_id)} />}
          </span>
        </span>
        <span className="amount num">{d.amount > 0 && '+'}{randCents(d.amount)}</span>
      </label>
      {d.on && (
        <>
          <input aria-label={`Name of the payment of ${randCents(d.amount)}`} placeholder="Name, for example the shop" value={d.what} maxLength={120} autoCorrect="off" onChange={(e) => change({ what: e.target.value })} />
          <LineSelect value={d.line_id} on={d.on_date} account={account} moneyIn={d.amount > 0} label={`Category of ${name}`} onChange={place} />
          {pattern && (
            <label className="check small">
              <input
                type="checkbox"
                checked={!forget.has(pattern)}
                onChange={(e) => {
                  const next = new Set(forget);
                  if (e.target.checked) next.delete(pattern);
                  else next.add(pattern);
                  setForget(next);
                }}
              />
              <span>Always put “{pattern}” here</span>
            </label>
          )}
          {correct || bad ? (
            <div className="item-edit">
              <Choice label="Direction" unseen value={way} onChange={(to) => type(amount, to)} options={[{ value: 'out', label: 'Money out' }, { value: 'in', label: 'Money in' }]} />
              <div className="pair">
                <Field label="Amount" bad={tried && !d.amount ? AMOUNT : null}><MoneyInput value={amount} onChange={(text) => type(text, way)} /></Field>
                <Field label="Date" bad={tried && !goodDate(d.on_date, today) ? DAY : null}>
                  <input type="date" value={d.on_date} min={OLDEST} max={today} onChange={(e) => change({ on_date: e.target.value, dateSeen: true })} />
                </Field>
              </div>
            </div>
          ) : (
            <button type="button" className="link small" onClick={() => setCorrect(true)}>Correct the amount or date</button>
          )}
        </>
      )}
    </li>
  );
}

/** Which payment in the app it is, for one that is not saved again. */
function Here({ same, sure, named, line }: { same: NonNullable<ShotDraft['same']>; sure: boolean; named: string; line: Line | undefined }) {
  const { data } = useStore();
  const place = line ? `, for ${lineName(line, data)}` : ', without a category';
  if (sure) return <>. Already here{same.what === named ? '' : ` as ${same.what}`}{place}</>;
  return <>. Probably the same as {same.what} of {longDate(same.on_date)}{place}. Tick it if this is another payment.</>;
}
