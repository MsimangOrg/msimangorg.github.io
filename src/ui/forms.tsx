import { useMemo, useState, type ReactNode } from 'react';
import type { Figures } from '../data/balances.ts';
import { blankLine, dropLine, newId, normalFrom, saveLine, type Change, type Span } from '../data/changes.ts';
import { stillComing, withPayments } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { ruleFrom, ruleMatches } from '../import/sort.ts';
import { OLDEST, fullDate, goodDate, longDate, monthName, monthRange, nextMonth } from '../lib/dates.ts';
import { GROUPS, lineName, plural } from '../lib/labels.ts';
import { asTyped, parseMoney, r2, rand, randCents } from '../lib/money.ts';
import { accountsOf, currentMonth, earlyPay, earlyStarts, linesOn, monthFor, usedMost } from '../lib/month.ts';
import { outlook } from '../lib/outlook.ts';
import { overrideFor, plannedFor } from '../lib/plan.ts';
import type { Debt, Group, Line, Track, Txn } from '../lib/types.ts';
import { AFTER, BalanceFields, useBalance } from './balance.tsx';
import { Effect } from './effect.tsx';
import { Choice, Field, MoneyInput, RemoveButton, Sheet } from './kit.tsx';
import { OnceSheet } from './OnceSheet.tsx';
import { AMOUNT, DAY, submit, useSave } from './saving.tsx';

/* ---------- choosing a budget line ---------- */

const NEW = 'new';

export function LineSelect({ value, on, account, onChange, onNew, moneyIn = false, label = 'What was it for?' }: {
  value: string | null;
  /** The day of the payment. What has gone out of the budget since is still there for older ones. */
  on: string;
  /** The account it went out of or into. Its usual places come first. */
  account: string;
  onChange: (id: string | null) => void;
  /** Offers a new once-off cost at the end of that part of the list. */
  onNew?: () => void;
  moneyIn?: boolean;
  label?: string;
}) {
  const { data, today } = useStore();
  const income = GROUPS.filter((g) => g.id === 'income');
  const outside = GROUPS.filter((g) => g.id === 'passthrough');
  const rest = GROUPS.filter((g) => g.id !== 'income' && g.id !== 'passthrough');
  const usual = usedMost(data, account, moneyIn, today);
  const there = new Set(linesOn(data)(on || today, account));
  return (
    <select aria-label={label} className={value ? undefined : 'empty'} value={value ?? ''} onChange={(e) => (e.target.value === NEW ? onNew!() : onChange(e.target.value || null))}>
      <option value="">Choose what it was for</option>
      {usual.length > 0 && (
        <optgroup label="Used most">
          {usual.map((l) => <option key={l.id} value={l.id}>{lineName(l, data)}</option>)}
        </optgroup>
      )}
      {(moneyIn ? [...income, ...outside, ...rest] : [...rest, ...outside, ...income]).map((g) => {
        const lines = data.lines.filter((l) => l.grp === g.id && (l.id === value || (there.has(l) && (g.id !== 'once' || stillComing(l, data, today)))));
        const more = g.id === 'once' && onNew;
        return lines.length || more ? (
          <optgroup key={g.id} label={g.name}>
            {lines.map((l) => <option key={l.id} value={l.id}>{lineName(l, data)}</option>)}
            {more && <option value={NEW}>Something new…</option>}
          </optgroup>
        ) : null;
      })}
    </select>
  );
}

/** Words like "Cash Sent" say nothing about where money went, so no rule is made from them. */
const VAGUE = /^(cell cash|cash|payment|payments|send|transfer|immediate|atm|deposit|purchase|debit|credit|no description|test)\b/;
export function ruleWorthKeeping(what: string): string | null {
  const pattern = ruleFrom(what);
  return pattern.length >= 3 && !VAGUE.test(pattern) ? pattern : null;
}
/** The same, once a payment has its place. A once-off cost says nothing about where the next one goes. */
export const ruleFor = (what: string, line: Line | undefined): string | null => (line && line.grp !== 'once' ? ruleWorthKeeping(what) : null);

/* ---------- one payment ---------- */

/** The form for new payments, as many after each other as someone wants to type. */
export function PaymentSheet({ start, title = 'Add a payment', onClose }: { start?: Partial<Txn>; title?: string; onClose: () => void }) {
  const [round, setRound] = useState({ n: 0, start });
  return <EntrySheet key={round.n} start={round.start} title={title} onClose={onClose} onAgain={(next) => setRound({ n: round.n + 1, start: next })} />;
}

export function EntrySheet({ entry, start = {}, title, onClose, onAgain }: {
  entry?: Txn;
  start?: Partial<Txn>;
  title: string;
  onClose: () => void;
  /** Offers to save and go straight on with the next payment. */
  onAgain?: (start: Partial<Txn>) => void;
}) {
  const { data, me, today } = useStore();
  const { busy, save } = useSave(onClose);
  const from = entry ?? start;
  // One id for as long as the form is open, so trying again after a dropped signal adds nothing twice.
  const [id] = useState(() => entry?.id ?? newId());
  const [way, setWay] = useState<'out' | 'in'>((from.amount ?? -1) > 0 ? 'in' : 'out');
  const [amount, setAmount] = useState(from.amount ? asTyped(Math.abs(from.amount)) : '');
  const [lineId, setLineId] = useState(from.line_id ?? null);
  const [account, setAccount] = useState(from.account ?? me.account);
  const [date, setDate] = useState(from.on_date ?? today);
  const [what, setWhat] = useState(from.what ?? '');
  const [always, setAlways] = useState(true);
  const [tried, setTried] = useState(false);
  /** The payment, once someone says it was for a new once-off cost. */
  const [asOnce, setAsOnce] = useState<{ payment: Txn; figures: Figures } | null>(null);

  const size = parseMoney(amount);
  const amountOk = size !== null && size > 0;
  const dateOk = goodDate(date, today) || date === entry?.on_date;
  const signed = way === 'in' ? (size ?? 0) : -(size ?? 0);
  const line = data.lines.find((l) => l.id === lineId);
  const view = useMemo(() => outlook(data, today), [data, today]);
  const balance = useBalance({ view, account, date, amount: signed, line: lineId || null, entry });
  const thisMonth = date !== '' && monthFor(date, account, earlyStarts(data)) === view.month;
  /** The bank's own figures are not for changing. */
  const proven = entry?.confirmed ?? false;
  const pattern = entry && lineId !== entry.line_id ? ruleFor(what, line) : null;
  /** Money moved between your own accounts is saved as two halves, and they go together. */
  const otherHalf = entry && !proven && line?.slot === 'transfer'
    ? data.txns.find((t) => !t.confirmed && t.line_id === entry.line_id && t.account !== entry.account && t.on_date === entry.on_date && t.amount === -entry.amount && t.what === entry.what)
    : undefined;
  const alike = pattern ? data.txns.filter((t) => t.id !== entry!.id && !t.line_id && ruleMatches(pattern, t.what)) : [];

  const rowNow = (): Txn => ({
    id,
    account,
    on_date: date,
    amount: signed,
    what: what.trim() || line?.name || 'Payment',
    line_id: lineId,
    source: entry?.source ?? 'typed',
    confirmed: proven,
    ext_key: entry?.ext_key ?? null,
    created_by: entry?.created_by ?? me.user_id,
    created_at: proven ? entry!.created_at : balance.created_at,
  });
  const onSave = (then?: () => void) => {
    setTried(true);
    if (!amountOk || !dateOk || balance.bad) return;
    const row = rowNow();
    if (!entry) return void save(withPayments(data, today, balance.save(row)), 'Saved.', then);
    const learn = pattern !== null && always;
    const others = learn ? alike.map((t) => ({ ...t, line_id: lineId })) : [];
    void save(
      withPayments(data, today, [{ do: 'save-txns', rows: [row, ...others] }, ...(learn ? [{ do: 'add-rules' as const, rules: [{ id: newId(), pattern, line_id: lineId! }] }] : [])]),
      others.length ? `Saved, and ${plural(others.length, 'other payment')} like it.` : 'Saved.',
    );
  };

  if (asOnce) return <OnceSheet {...asOnce} onClose={onClose} />;
  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={submit(() => onSave())}>
        {proven ? (
          <p className="soft">
            {randCents(entry!.amount)} on {fullDate(entry!.on_date)}, {entry!.account}. This comes from the bank statement, so only its place and name can change.
          </p>
        ) : (
          <>
            <Choice label="Direction" unseen value={way} onChange={setWay} options={[{ value: 'out', label: 'Money out' }, { value: 'in', label: 'Money in' }]} />
            <Field label="Amount" bad={tried && !amountOk ? AMOUNT : null}>
              <MoneyInput value={amount} onChange={setAmount} first={!from.amount} />
            </Field>
          </>
        )}
        <Field label="Category">
          <LineSelect
            value={lineId}
            on={date}
            account={account}
            onChange={setLineId}
            moneyIn={way === 'in'}
            label="Category"
            onNew={way === 'out' && thisMonth ? () => (amountOk ? setAsOnce({ payment: rowNow(), figures: balance.figures }) : setTried(true)) : undefined}
          />
        </Field>
        {pattern && (
          <label className="check">
            <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
            <span>Always put “{pattern}” here{alike.length > 0 && `, and move ${plural(alike.length, 'other payment')} like it`}</span>
          </label>
        )}
        {!proven && (
          <div className="pair">
            <Choice label="Account" value={account} onChange={setAccount} options={accountsOf(data).map((a) => ({ value: a, label: a }))} />
            <Field label="Date" bad={tried && !dateOk ? DAY : null}>
              <input type="date" value={date} min={OLDEST} max={today} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
        )}
        {!entry && (
          <BalanceFields
            of={balance}
            label={`${account} balance after this payment`}
            hint={AFTER}
            bad={tried && balance.bad}
          />
        )}
        {!proven && balance.reading.real === null && balance.box}
        <Field label="Name (optional)">
          <input value={what} maxLength={120} autoCorrect="off" placeholder={line?.name ?? 'For example the shop'} onChange={(e) => setWhat(e.target.value)} />
        </Field>
        <div className="actions">
          {entry && !proven && <RemoveButton label="Remove" onRemove={() => void save([{ do: 'remove-txns', ids: [entry.id, ...(otherHalf ? [otherHalf.id] : [])] }], otherHalf ? 'Removed from both accounts.' : 'Removed.')} />}
          {onAgain && <button type="button" className="button quiet" disabled={busy} onClick={() => onSave(() => onAgain({ account, on_date: date }))}>Save, then another</button>}
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
}

/* ---------- one budget line ---------- */

/** Lines the app counts on. They can change, but not go. */
export const FIXED = new Set(['salary', 'interest', 'car', 'loan', 'passthrough', 'transfer']);

/** One month only, or that month and all after it: "Only January", "From January on". Under it, which days that month is and whether Now shows it. */
export function SpanChoice({ value, onChange, month, early = false }: {
  value: Span;
  onChange: (v: Span) => void;
  month: string;
  /** A salary in this form came in for this month before the month began. */
  early?: boolean;
}) {
  const { data, today } = useStore();
  const now = useMemo(() => currentMonth(today, accountsOf(data), earlyStarts(data)), [data, today]);
  const name = monthName(month, month);
  const next = nextMonth(month);
  return (
    <>
      <Choice label="Change it for" value={value} onChange={onChange} options={[{ value: 'every', label: `From ${name} on` }, { value: 'month', label: `Only ${name}` }]} />
      <p className="small soft" style={{ marginTop: 6 }}>
        {name} runs from {monthRange(month)}.{month > now && ` It has not started, so Now stays as it is until ${longDate(month)}.`}
        {early && value === 'every' && ` A salary that already came in for ${name} keeps its amount in ${name}. A new amount for it counts from ${monthName(next, next)} on.`}
        {early && value === 'month' && ` What already came in for ${name} is counted. A higher amount here means that the rest still comes in.`}
      </p>
    </>
  );
}

/** What the app says once a change to the budget is saved: which months it is for. */
export const savedWords = (month: string, span: Span): string => `Budget changed ${span === 'month' ? `for ${monthName(month, month)}` : `from ${monthName(month, month)} on`}.`;

/** The investment that a savings line puts its money in. */
export function IntoSelect({ value, was = null, onChange }: { value: string | null; was?: string | null; onChange: (v: string | null) => void }) {
  const { data } = useStore();
  const places = data.investments.filter((i) => !i.archived || i.id === was);
  if (!places.length) return null;
  return (
    <Field label="Goes into">
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        {places.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
        <option value="">Something that is not on the Invest tab</option>
      </select>
    </Field>
  );
}

export function LineSheet({ line, month, group, investment = null, onClose }: {
  line?: Line;
  month: string;
  /** For a new line: the part of the budget it belongs to, and the investment it goes into. */
  group?: Group;
  investment?: string | null;
  onClose: () => void;
}) {
  const { data, me, today } = useStore();
  const { busy, save } = useSave(onClose);
  const planned = line ? plannedFor(line, month, data.monthLines) : 0;
  /** What it costs in other months. An item that is in this month only has no such amount. */
  const normal = line && !line.archived ? line.amount : planned;
  // The same as long as the form is open, so trying again after a dropped signal adds nothing twice.
  const [id] = useState(newId);
  const [name, setName] = useState(line?.name ?? '');
  /** A salary that came in for this month before the month began. */
  const cameEarly = !!line && earlyPay(data, month).some((p) => p.line.id === line.id);
  const [span, setSpan] = useState<Span>(() => {
    // Looking back at a month that is behind must not change this month.
    if (month < currentMonth(today, accountsOf(data), earlyStarts(data))) return 'month';
    // What such a salary has in this month is what came in. A new amount for it is meant for the salaries to come.
    if (cameEarly) return 'every';
    // An amount that is only for this month must not become the amount of every month by accident.
    return line && overrideFor(line, month, data.monthLines) ? 'month' : 'every';
  });
  const [amount, setAmount] = useState(() => (line ? asTyped(span === 'month' ? planned : normal) : ''));
  const [grp, setGrp] = useState<Group>(line?.grp ?? group ?? 'home');
  const [account, setAccount] = useState(line?.account ?? me.account);
  const [track, setTrack] = useState<Track | null>(line?.track ?? null);
  const [due, setDue] = useState(line?.due_day ? String(line.due_day) : '');
  const [note, setNote] = useState(line?.note ?? '');
  const [into, setInto] = useState(line ? line.investment_id : investment);
  const [tried, setTried] = useState(false);

  const size = parseMoney(amount);
  // With nothing for its only month, a new one would be in no month at all.
  const amountOk = size !== null && size >= 0 && !(!line && span === 'month' && size === 0);
  const day = due.trim() ? Number(due) : null;
  const dayOk = day === null || (Number.isInteger(day) && day >= 1 && day <= 31);
  const base = line ?? blankLine(data, id, grp, account);
  const next: Line = { ...base, grp, name: name.trim(), note: note.trim(), account, track: track ?? base.track, due_day: day, investment_id: grp === 'saving' ? into : null };
  const changes: Change[] = saveLine(data, next, amountOk ? size : planned, month, span);
  const changeSpan = (to: Span) => {
    // Show the amount that goes with the choice, unless someone has typed another one.
    if (line && size === (span === 'month' ? planned : normal)) setAmount(asTyped(to === 'month' ? planned : normal));
    setSpan(to);
  };
  const isDebt = line?.debt_id != null;
  const called = monthName(month, month);

  return (
    <Sheet title={line ? lineName(line, data) : 'New item in the budget'} onClose={onClose}>
      <form
        onSubmit={submit(() => {
          setTried(true);
          if (amountOk && dayOk && next.name) void save(changes, savedWords(month, span));
        })}
      >
        {!line && (
          <>
            <Field label="Name" bad={tried && !name.trim() ? 'Give it a name.' : null}>
              <input value={name} maxLength={60} data-first onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Part of the budget">
              <select value={grp} onChange={(e) => setGrp(e.target.value as Group)}>
                {GROUPS.filter((g) => g.id !== 'loans' && g.id !== 'passthrough' && g.id !== 'once').map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
          </>
        )}
        <Field label="Amount" bad={tried && !amountOk ? AMOUNT : null} hint={line?.last_actual ? `${rand(line.last_actual)} in the last month before this budget.` : undefined}>
          <MoneyInput value={amount} onChange={setAmount} first={!!line} />
        </Field>
        <SpanChoice value={span} onChange={changeSpan} month={month} early={cameEarly} />
        {grp === 'saving' && <IntoSelect value={into} was={line?.investment_id} onChange={setInto} />}
        {amountOk && (!line ? size > 0 : span === 'month' ? size !== planned : size !== normal || (!cameEarly && size !== planned)) && <Effect changes={changes} month={month} />}
        <details>
          <summary>{line ? 'Name, account and due day' : 'Account and due day'}</summary>
          {line && (
            <Field label="Name" bad={tried && !name.trim() ? 'Give it a name.' : null}>
              <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </Field>
          )}
          <Choice label="Account" value={account} onChange={setAccount} options={accountsOf(data).map((a) => ({ value: a, label: a }))} />
          <Choice
            label="How it is paid"
            value={track ?? base.track}
            onChange={setTrack}
            options={[{ value: 'bill', label: 'Once a month' }, { value: 'spend', label: 'Bit by bit' }]}
          />
          <Field label="Day of the month it goes off (optional)" bad={tried && !dayOk ? 'Use a day from 1 to 31.' : null}>
            <input inputMode="numeric" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field label="Note (optional)">
            <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </details>
        <div className="actions">
          {line && !FIXED.has(line.slot) && !isDebt && (
            <RemoveButton
              label={span === 'month' ? `Leave out of ${called}` : `Remove from ${called} on`}
              onRemove={() => void save(dropLine(data, line, month, span), `${line.name} is out of ${span === 'month' ? called : `the budget from ${called} on`}.`)}
            />
          )}
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
}

/* ---------- a loan, the car or the overdraft ---------- */

const percent = (rate: number) => String(r2(rate * 100));

export function DebtSheet({ debt, onClose, hint }: { debt?: Debt; onClose: () => void; hint?: ReactNode }) {
  const { data, me, today } = useStore();
  const { busy, save } = useSave(onClose);
  const line = data.lines.find((l) => debt && l.debt_id === debt.id && !l.archived);
  const isOverdraft = debt?.kind === 'overdraft';
  const [name, setName] = useState(debt?.name ?? '');
  const [owed, setOwed] = useState(debt?.balance != null ? asTyped(debt.balance) : '');
  const [date, setDate] = useState(today);
  const [rate, setRate] = useState(debt ? percent(debt.rate) : '');
  const [instalment, setInstalment] = useState(line ? asTyped(line.amount) : '');
  const [limit, setLimit] = useState(debt?.credit_limit != null ? asTyped(debt.credit_limit) : '');
  const [own, setOwn] = useState<'plan' | 'own'>(debt?.extra != null ? 'own' : 'plan');
  const [extra, setExtra] = useState(debt?.extra != null ? asTyped(debt.extra) : '');
  const [account, setAccount] = useState(debt?.account ?? me.account);
  const [tried, setTried] = useState(false);
  // The same as long as the form is open, so trying again after a dropped signal adds nothing twice.
  const [id] = useState(newId);
  const [lineId] = useState(newId);

  const owedSize = parseMoney(owed);
  const rateSize = parseMoney(rate.replace('%', ''));
  const paySize = parseMoney(instalment);
  const limitSize = parseMoney(limit);
  const extraSize = own === 'plan' ? null : parseMoney(extra);
  const extraOk = own === 'plan' || (extraSize !== null && extraSize >= 0);
  const rateOk = rateSize !== null && rateSize >= 0 && rateSize < 100;
  const dateOk = goodDate(date, today);
  const ok = isOverdraft
    ? limitSize !== null && limitSize >= 0 && rateOk
    : name.trim() !== '' && owedSize !== null && owedSize >= 0 && rateOk && paySize !== null && paySize >= 0 && extraOk && dateOk;

  const changes = (): Change[] => {
    if (isOverdraft) return [{ do: 'save-debt', debt: { ...debt, credit_limit: limitSize, began: debt.began ?? debt.credit_limit ?? limitSize, rate: rateSize! / 100 } }];
    const base: Debt = debt ?? { id, kind: 'loan', name: '', balance: null, balance_on: null, rate: 0, fee: 0, extra: null, account, credit_limit: null, began: null, note: '', sort: 5 };
    const next: Debt = {
      ...base,
      name: name.trim(),
      rate: Math.round(rateSize! * 100) / 10_000,
      account,
      extra: extraSize,
      began: base.began ?? base.balance ?? owedSize,
      // Keep the date when only something else changed, so payments since then still count.
      ...(owedSize !== debt?.balance || date !== today ? { balance: owedSize, balance_on: date } : {}),
    };
    const saved: Change[] = [{ do: 'save-debt', debt: next }];
    if (!line) {
      saved.push({ do: 'save-line', line: { ...blankLine(data, lineId, 'loans', account), slot: 'loan', name: next.name, amount: paySize!, due_day: 25, debt_id: next.id } });
    } else if (line.amount !== paySize) {
      // From this pay month on. The months behind keep the instalment they had.
      saved.push(...normalFrom(data, { ...line, amount: paySize! }, currentMonth(today, accountsOf(data), earlyStarts(data))));
    }
    return saved;
  };

  return (
    <Sheet title={debt?.name ?? 'Add a loan'} onClose={onClose}>
      <form
        onSubmit={submit(() => {
          setTried(true);
          if (ok) void save(changes(), 'Saved.');
        })}
      >
        {hint && <p className="soft">{hint}</p>}
        {isOverdraft ? (
          <Field label="Overdraft limit now" bad={tried && limitSize === null ? AMOUNT : null} hint="Change this once the bank has lowered it.">
            <MoneyInput value={limit} onChange={setLimit} first />
          </Field>
        ) : (
          <>
            {!debt && (
              <Field label="Who is it with?" bad={tried && !name.trim() ? 'Give the loan a name.' : null}>
                <input value={name} maxLength={60} data-first onChange={(e) => setName(e.target.value)} />
              </Field>
            )}
            <div className="pair">
              <Field label="Still owed" bad={tried && owedSize === null ? AMOUNT : null}>
                <MoneyInput value={owed} onChange={setOwed} first={!!debt} />
              </Field>
              <Field label="On this date" bad={tried && !dateOk ? DAY : null}>
                <input type="date" value={date} min={OLDEST} max={today} onChange={(e) => setDate(e.target.value)} />
              </Field>
            </div>
            <Field label="Monthly instalment" bad={tried && paySize === null ? AMOUNT : null}>
              <MoneyInput value={instalment} onChange={setInstalment} />
            </Field>
            <Choice
              label="Extra on top of it, every payday"
              value={own}
              onChange={setOwn}
              options={[{ value: 'plan', label: debt?.kind === 'car' ? 'Only what is over' : 'The app works it out' }, { value: 'own', label: 'An amount I choose' }]}
            />
            {own === 'own' ? (
              <Field label="Extra every payday" bad={tried && !extraOk ? AMOUNT : null}>
                <MoneyInput value={extra} onChange={setExtra} />
              </Field>
            ) : (
              <p className="small soft" style={{ marginTop: 6 }}>
                {debt?.kind === 'car' ? 'Nothing extra until the overdraft and the loans are gone. Then everything that is over goes to the car.' : 'The same amount every payday, just enough to be done by your goal.'}
              </p>
            )}
          </>
        )}
        <Field label="Interest rate a year, in %" bad={tried && !rateOk ? 'Type a percentage, like 21.25.' : null} hint="It is on your loan statement or quote.">
          <input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
        {!debt && <Choice label="Paid from" value={account} onChange={setAccount} options={accountsOf(data).map((a) => ({ value: a, label: a }))} />}
        {ok && <Effect changes={changes()} />}
        <div className="actions">
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
}
