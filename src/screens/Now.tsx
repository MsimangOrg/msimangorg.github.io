import { useMemo, useState, type ReactNode } from 'react';
import { moment, newId } from '../data/changes.ts';
import { itWasMe, toAskAbout } from '../data/known.ts';
import { leftOpen, onceCosts, settleOpen, type OnceCost } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { fullDate, longDate, monthName, monthRange, shortDate } from '../lib/dates.ts';
import { accountName, daysAgo, lineName, listOf, oldWords, plural } from '../lib/labels.ts';
import { rand, randCents } from '../lib/money.ts';
import { accountsOf, earlyPay, isDaily, leftToUse, limitOf, notJoined, statementsDue, type LineStatus } from '../lib/month.ts';
import { billsOf, limitStep, moneyMoves, nextOpen, outlook, type Move, type Outlook } from '../lib/outlook.ts';
import { monthTotals } from '../lib/plan.ts';
import { deviceName } from '../lib/safety.ts';
import type { Data, Debt, Device, FamilyCode, Txn } from '../lib/types.ts';
import { BalanceSheet } from '../ui/balance.tsx';
import { DebtSheet, EntrySheet, PaymentSheet } from '../ui/forms.tsx';
import { Icon, Meter, Sheet, type IconName } from '../ui/kit.tsx';
import { useLock } from '../ui/Lock.tsx';
import { useSave } from '../ui/saving.tsx';
import { Updates } from '../ui/Updates.tsx';
import { PasswordSheet, whenUsed } from './Security.tsx';
import { FamilyCodeSheet, codeUntil, madeBy } from './Settings.tsx';

type Open =
  | { is: 'balance'; account: string }
  | { is: 'payments'; start: Partial<Txn> }
  | { is: 'entry'; start: Partial<Txn>; title: string }
  | { is: 'debt'; debt: Debt }
  | { is: 'move'; move: Move }
  | { is: 'left-open'; cost: OnceCost }
  | { is: 'stranger'; device: Device }
  | { is: 'family-code'; code: FamilyCode }
  | { is: 'password' };

export function Now() {
  const { data, today } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  const [open, setOpen] = useState<Open | null>(null);
  const { status } = view;
  const { daily } = status;
  const next = nextOpen(view, today);

  return (
    <>
      <header className="band">
        <div className="band-in">
          <div className="band-top">
            <h1>{data.household.name}</h1>
            <a className="round" href="#/settings" aria-label="Settings"><Icon name="gear" /></a>
          </div>
          <p className="hero-label">Left for food, transport and daily costs</p>
          <strong className="hero">{rand(daily.safe)}</strong>
          <p className="hero-more">
            About <b>{rand(daily.perDay)} a day</b> until {longDate(status.end)}.
            {daily.held >= 50 && ` ${rand(daily.held)} more is held back, because ${status.over > status.behind ? 'the overdraft limit would not cover it' : 'the month is behind plan'}.`}
          </p>
          <div className="accounts">
            {accountsOf(data).map((account) => {
              const left = leftToUse(data, account);
              return (
                <button key={account} className="account" onClick={() => setOpen({ is: 'balance', account })}>
                  <span>{accountName(account)}</span>
                  <strong className="num">{left ? rand(left.amount) : 'Add balance'}</strong>
                  {left && <span>{left.amount < 0 ? 'over the limit' : 'left to use'}, {daysAgo(left.from.on_date, today)}</span>}
                  {left?.overdraft && <small>{rand(left.overdraft.used)} of the {rand(left.overdraft.limit)} overdraft is used</small>}
                </button>
              );
            })}
          </div>
        </div>
      </header>

      <main className="page two">
        <div>
          {next && <NextMonth month={next} />}
          <ToDo view={view} onOpen={setOpen} />
          <section className="section">
            <header><h2>Spending this month</h2><a className="link" href="#/budget">Change the budget</a></header>
            <p className="small soft">{monthName(view.month, view.month)} runs from {monthRange(view.month)}.</p>
            <Updates onUpdate={(account) => setOpen({ is: 'balance', account })} />
            <Meters lines={status.lines.filter((s) => isDaily(s.line))} />
          </section>
          <MonthEnd view={view} onOpen={setOpen} />
        </div>
        <div>
          <Bills view={view} onOpen={setOpen} />
          <section className="section">
            <header><h2>Giving and miscellaneous</h2></header>
            <Meters lines={status.lines.filter((s) => s.line.track === 'spend' && (s.line.grp === 'giving' || s.line.grp === 'wants' || s.line.grp === 'saving' || s.line.grp === 'home'))} />
          </section>
        </div>
      </main>

      {open?.is === 'balance' && <BalanceSheet account={open.account} onClose={() => setOpen(null)} />}
      {open?.is === 'payments' && <PaymentSheet start={open.start} onClose={() => setOpen(null)} />}
      {open?.is === 'entry' && <EntrySheet start={open.start} title={open.title} onClose={() => setOpen(null)} />}
      {open?.is === 'debt' && <DebtSheet debt={open.debt} onClose={() => setOpen(null)} hint={open.debt.kind === 'loan' ? 'Open the loan in the bank’s app, or ask the bank for the settlement amount.' : undefined} />}
      {open?.is === 'move' && <MoveSheet move={open.move} onClose={() => setOpen(null)} />}
      {open?.is === 'left-open' && <LeftOpenSheet view={view} cost={open.cost} onClose={() => setOpen(null)} />}
      {open?.is === 'stranger' && <StrangerSheet device={open.device} onNotMe={() => setOpen({ is: 'password' })} onClose={() => setOpen(null)} />}
      {open?.is === 'family-code' && <FamilyCodeSheet code={open.code} onClose={() => setOpen(null)} />}
      {open?.is === 'password' && <PasswordSheet why="That device is signed out. Someone knows your password, so choose a new one now." onClose={() => setOpen(null)} />}
    </>
  );
}

/* ---------- the month that comes next ---------- */

/** The next pay month, from the day it opens: what it holds so far, and the way to set it up before the salaries land. */
function NextMonth({ month }: { month: string }) {
  const { data } = useStore();
  const { income, out, left } = monthTotals(data.lines, month, data.monthLines);
  const name = monthName(month, month);
  return (
    <div className="notice">
      <Icon name="budget" />
      <div className="grow">
        <b>{name} is open.</b> It starts on {longDate(month)}. {rand(income)} comes in and {rand(out)} is planned, so {left >= 0 ? `${rand(left)} is left over` : `it is ${rand(-left)} short`}.
        <div className="actions"><a className="button quiet" href={`#/budget?show=${month}`}>Set up {name}</a></div>
      </div>
    </div>
  );
}

/* ---------- things to do ---------- */

interface Todo {
  key: string;
  icon: IconName;
  title: string;
  more: string;
  warn?: boolean;
  href?: string;
  open?: Open;
}

function todosFor(data: Data, view: Outlook, today: string): Todo[] {
  const { status } = view;
  const todos: Todo[] = [];
  for (const debt of view.unknown) {
    todos.push({ key: debt.id, icon: 'loans', warn: true, title: `Fill in what is owed on the ${debt.name}`, more: 'The payoff dates leave it out until then.', open: { is: 'debt', debt } });
  }
  for (const { account, on, salary } of view.old) {
    todos.push({
      key: `old-${account}`,
      icon: 'balance',
      title: `Check the ${account} balance`,
      more: !on ? 'The app needs it to know what is left.' : `The last one here is from ${longDate(on)}, ${salary ? 'before the salary came in' : 'too old to plan with'}.`,
      open: { is: 'balance', account },
    });
  }
  // When only a gap or overspending does it, what is held back of the food money makes up for it.
  if (status.over >= 50 && !view.old.length && (status.over > status.behind || status.over > status.daily.left)) {
    todos.push({
      key: 'over', icon: 'warn', warn: true,
      title: `The budget needs ${rand(status.over)} more than there is`,
      more: `The overdraft limit stops it before ${longDate(view.from)}. Lower what can wait.`,
      href: '#/budget?show=now',
    });
  }
  // What to move and which limit to ask for are only right with balances that are.
  for (const move of view.old.length ? [] : moneyMoves(data, view)) {
    todos.push({
      key: `move-${move.why}`,
      icon: 'move',
      warn: move.why === 'short',
      title: `Move ${rand(move.amount)} from ${move.from} to ${move.to}`,
      more: move.why === 'short'
        ? `${move.to} runs short before ${shortDate(status.end)}. You can also pay for food with the ${move.from} card.`
        : `${move.from} does not need it this month, and it brings the overdraft down.`,
      open: { is: 'move', move },
    });
  }
  const limit = view.old.length ? null : limitStep(data, view);
  if (limit) {
    todos.push({ key: 'limit', icon: 'loans', title: `Ask ${limit.debt.account} to lower the overdraft to ${rand(limit.next)}`, more: `It is ${rand(limit.now)} now. Tap here once the bank has done it.`, open: { is: 'debt', debt: limit.debt } });
  }
  const due = statementsDue(data, today);
  if (due) {
    const one = due.accounts.length === 1;
    todos.push({
      key: 'statements',
      icon: 'file',
      title: `Bring in the ${listOf(due.accounts)} ${one ? 'statement' : 'statements'}`,
      more: `Up to ${longDate(due.upto)}. ${one ? 'It confirms what you typed and shows' : 'They confirm what you typed and show'} what is missing.`,
      href: '#/add',
    });
  }
  for (const cost of onceCosts(data)) {
    const left = leftOpen(data, view, cost);
    if (left) todos.push({ key: cost.line.id, icon: 'once', title: `Is ${cost.line.name} paid?`, more: `${rand(left)} was planned before ${longDate(view.month)}, but no payment is here.`, open: { is: 'left-open', cost } });
  }
  if (status.unsorted.length) {
    todos.push({ key: 'unsorted', icon: 'spending', title: `Say what ${plural(status.unsorted.length, 'payment')} ${status.unsorted.length === 1 ? 'was' : 'were'} for`, more: `Then ${status.unsorted.length === 1 ? 'it counts' : 'they count'} in the right place.`, href: '#/spending?show=unsorted' });
  }
  for (const account of accountsOf(data)) {
    const gap = status.gaps[account] ?? 0;
    if (Math.abs(gap) >= 50) {
      todos.push({
        key: `gap-${account}`,
        icon: 'info',
        title: gap > 0 ? `${rand(gap)} left ${account} without a record` : `${rand(-gap)} came into ${account} without a record`,
        more: gap > 0 ? 'Type in the payments that are missing.' : 'Type in what it was.',
        open: { is: 'payments', start: gap > 0 ? { account } : { account, amount: -gap } },
      });
    }
  }
  if (status.owedBack >= 50) {
    todos.push({ key: 'owed', icon: 'info', title: `${rand(status.owedBack)} still has to come back to you`, more: 'Money you laid out for others.', href: '#/spending?show=passthrough' });
  }
  return todos;
}

/** The safety of the budget itself comes before anything in it. */
function safetyTodos(data: Data, me: string, today: string, lock: ReturnType<typeof useLock>): Todo[] {
  const todos: Todo[] = toAskAbout(data.safety, me).map((device) => ({
    key: device.id,
    icon: 'warn',
    warn: true,
    title: device.stopped ? 'Someone typed your password. Was it you?' : 'New sign-in with your login. Was it you?',
    more: `${deviceName(device.device)}, ${whenUsed(device, today)}`,
    open: { is: 'stranger', device },
  }));
  const { familyCode } = data.safety;
  // While someone still has to join, an open code is just what that person is going to use.
  if (familyCode && !notJoined(data).length) {
    todos.push({
      key: 'family-code',
      icon: 'key',
      warn: familyCode.by !== me,
      title: familyCode.by === me ? 'Your family code still works' : `${madeBy(familyCode, data)} made a family code`,
      more: `Until ${codeUntil(familyCode)} it can give one of the two logins a new password.`,
      open: { is: 'family-code', code: familyCode },
    });
  }
  const code = !data.safety.codes.includes(me);
  const locks = lock.can && !lock.settings.key && !lock.settings.not;
  if (code || locks) {
    todos.push({
      key: 'safe',
      icon: 'lock',
      title: 'Finish making this safe',
      more: code && locks ? 'Turn on a sign-in code, and a lock on this device.' : code ? 'Turn on a sign-in code, so your password alone is not enough.' : 'Turn on the lock on this device.',
      href: '#/security',
    });
  }
  return todos;
}

function ToDo({ view, onOpen }: { view: Outlook; onOpen: (o: Open) => void }) {
  const { data, me, today } = useStore();
  const todos = [...safetyTodos(data, me.user_id, today, useLock()), ...todosFor(data, view, today)];
  if (!todos.length) return null;
  return (
    <section className="section">
      <header><h2>To do</h2></header>
      <ul className="rows">
        {todos.map((t) => {
          const inside: ReactNode = (
            <>
              <Icon name={t.icon} className={t.warn ? 'lead-icon warn' : 'lead-icon'} />
              <span className="grow"><span className="name">{t.title}</span><span className="sub">{t.more}</span></span>
              <Icon name="next" size={20} />
            </>
          );
          return <li key={t.key}>{t.href ? <a className="row" href={t.href}>{inside}</a> : <button className="row" onClick={() => onOpen(t.open!)}>{inside}</button>}</li>;
        })}
      </ul>
    </section>
  );
}

function StrangerSheet({ device, onNotMe, onClose }: { device: Device; onNotMe: () => void; onClose: () => void }) {
  const { today, backend, reload, say } = useStore();
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setBusy(true);
    try {
      await backend.signOutDevices(device.id);
      reload();
      onNotMe();
    } catch {
      say('That did not work. Check your connection and try again.', true);
    }
    setBusy(false);
  };
  return (
    <Sheet title="Was this you?" onClose={onClose}>
      <p>
        <b>{deviceName(device.device)}</b>, {whenUsed(device, today)}.{' '}
        {device.stopped ? 'Your password was right, but nobody typed your sign-in code. So that device did not get in.' : 'It signed in with your login and password, and it can see the budget.'}
      </p>
      <p className="soft" style={{ marginTop: 10 }}>If it was not you, that device is signed out at once, and then you choose a new password.</p>
      <div className="actions">
        <button className="button danger" disabled={busy} onClick={() => void signOut()}>It was not me</button>
        <button className="button" disabled={busy} onClick={() => { itWasMe(device); onClose(); }}>It was me</button>
      </div>
    </Sheet>
  );
}

function MoveSheet({ move, onClose }: { move: Move; onClose: () => void }) {
  const { data, me, today, apply } = useStore();
  const line = data.lines.find((l) => l.slot === 'transfer' && !l.archived);
  const [busy, setBusy] = useState(false);
  const half = (account: string, amount: number): Txn => ({
    id: newId(), account, on_date: today, amount, what: `${move.from} to ${move.to}`, line_id: line?.id ?? null, source: 'typed', confirmed: false, ext_key: null, created_by: me.user_id, created_at: moment(),
  });
  return (
    <Sheet title={`Move ${rand(move.amount)}`} onClose={onClose}>
      <p>Send {rand(move.amount)} from {move.from} to {move.to} in the bank’s app. Tap the button when it is done, and both balances here change with it.</p>
      <div className="actions">
        <button
          className="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const worked = await apply({ do: 'add-txns', rows: [half(move.from, -move.amount), half(move.to, move.amount)] }, 'Both balances updated.');
            setBusy(false);
            if (worked) onClose();
          }}
        >
          I moved it
        </button>
      </div>
    </Sheet>
  );
}

/** A once-off cost that was planned last month and that nobody has paid, as far as the app knows. */
function LeftOpenSheet({ view, cost, onClose }: { view: Outlook; cost: OnceCost; onClose: () => void }) {
  const { data } = useStore();
  const { busy, save } = useSave(onClose);
  return (
    <Sheet title={cost.line.name} onClose={onClose}>
      <p>{rand(leftOpen(data, view, cost))} was planned for this before {longDate(view.month)}, but no payment is here.</p>
      <p className="soft">If it is paid, type in that payment and choose this as its category. Then this question goes away.</p>
      <div className="actions">
        <button className="button quiet" disabled={busy} onClick={() => void save(settleOpen(data, view, cost, false), 'Taken out of the budget.')}>Not needed any more</button>
        <button className="button" disabled={busy} onClick={() => void save(settleOpen(data, view, cost, true), 'Moved to this month.')}>Still to be paid</button>
      </div>
    </Sheet>
  );
}

/* ---------- spending against the budget ---------- */

function Meters({ lines }: { lines: LineStatus[] }) {
  const { data } = useStore();
  const shown = lines.filter((s) => s.planned > 0 || s.used > 0);
  if (!shown.length) return <p className="soft">Nothing planned here this month.</p>;
  return (
    <ul className="rows meters">
      {shown.map(({ line, planned, used }) => {
        const left = planned - used;
        const name = lineName(line, data);
        return (
          <li key={line.id}>
            <a className="row" href={`#/spending?show=${line.id}`}>
              <span className="grow">
                <span className="name">{name}</span>
                <Meter used={used} planned={planned} label={`${name}: ${rand(used)} of ${rand(planned)} used`} />
                <span className="sub">{rand(used)} of {rand(planned)} used</span>
              </span>
              <span className="amount num">
                {left < -0.5 ? <span className="bad">{rand(-left)}<span className="sub bad">over</span></span> : <>{rand(left)}<span className="sub">left</span></>}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- bills ---------- */

function Bills({ view, onOpen }: { view: Outlook; onOpen: (o: Open) => void }) {
  const { data, today } = useStore();
  const { open, paid, toPay } = useMemo(() => billsOf(data, view, today), [data, view, today]);
  return (
    <section className="section">
      <header>
        <h2>Still to pay</h2>
        {open.length > 0 && <span className="num soft">{rand(toPay)}</span>}
      </header>
      {open.length === 0 && <p className="state good"><Icon name="check" size={20} />Everything for this month is paid.</p>}
      <ul className="rows">
        {open.map(({ status: s, due, late }) => {
          const name = lineName(s.line, data);
          return (
            <li key={s.line.id}>
              <button
                className="row"
                onClick={() => onOpen({ is: 'entry', title: `Paid: ${name}`, start: { line_id: s.line.id, amount: -s.left, account: s.line.account, on_date: late ? due! : today, what: s.line.name } })}
              >
                <span className="tick" aria-hidden="true"><i /></span>
                <span className="grow">
                  <span className="name"><span className="unseen">Mark as paid: </span>{name}</span>
                  <span className="sub">
                    {s.line.account}{due && (late ? `, was due ${shortDate(due)}. Paid already?` : `, due ${shortDate(due)}`)}{s.used > 0 && `, ${rand(s.used)} paid so far`}
                  </span>
                </span>
                <span className="amount num">{randCents(s.left)}</span>
              </button>
            </li>
          );
        })}
        {/* What is paid stays in the list, greyed out, so the whole month is in one place. */}
        {paid.map(({ status: s, paidOn }) => (
          <li key={s.line.id}>
            <a className="row paid" href={`#/spending?show=${s.line.id}`}>
              <span className="tick on" aria-hidden="true"><i><Icon name="check" size={16} /></i></span>
              <span className="grow">
                <span className="name">{lineName(s.line, data)}</span>
                <span className="sub">{s.line.account}, paid{paidOn && ` ${shortDate(paidOn)}`}</span>
              </span>
              <span className="amount num">{randCents(s.used)}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- where the month is heading ---------- */

function MonthEnd({ view, onOpen }: { view: Outlook; onOpen: (o: Open) => void }) {
  const { data } = useStore();
  const { status, plan } = view;
  const { sum } = status;
  if (!sum) {
    return (
      <section className="section">
        <header><h2>Until {longDate(status.end)}</h2></header>
        <p className="soft">Add both bank balances and the app works out what will be left on {longDate(status.end)}.</p>
      </section>
    );
  }
  const salaries = status.lines.filter((s) => s.line.slot === 'salary');
  const noSalary = salaries.every((s) => s.planned === 0) || (earlyPay(data, view.month).length > 0 && salaries.every((s) => s.left === 0));
  const better = -status.behind;
  const saving = data.lines.find((l) => l.slot === 'goalsave' && !l.archived);
  const giving = data.lines.find((l) => l.slot === 'family' && !l.archived);
  const steps: [string, number][] = [
    ['Still coming in', sum.toCome],
    ['Bills still to pay', -sum.bills],
    ['Overdraft interest, about', -sum.interest],
    ['Food, transport and daily costs', -sum.daily],
    ['Giving, miscellaneous and the rest', -sum.other],
  ];
  return (
    <section className="section">
      <header><h2>Until {longDate(status.end)}</h2></header>
      <p className="soft">
        What both accounts can still pay, and what happens to it.
        {noSalary && ' No salary comes in before then, because the last ones were paid early.'}
      </p>
      <table className="sum">
        <tbody>
          <tr><th scope="row">Left to use now</th><td>{rand(sum.now)}</td></tr>
          {steps.filter(([, amount]) => Math.abs(amount) >= 0.5).map(([name, amount]) => (
            <tr key={name}><th scope="row">{name}</th><td>{amount > 0 ? '+' : ''}{rand(amount)}</td></tr>
          ))}
        </tbody>
        <tfoot><tr><th scope="row">Left to use on {longDate(status.end)}</th><td><strong className={sum.end < 0 ? 'bad' : undefined}>{rand(sum.end)}</strong></td></tr></tfoot>
      </table>
      {view.old.length > 0 ? (
        <p className="state warn" style={{ marginTop: 10 }}><Icon name="warn" size={20} /><span>Worked out with {oldWords(view.old)}, so this may be off.</span></p>
      ) : Math.abs(status.behind) < 100 ? (
        <p className="state good" style={{ marginTop: 10 }}><Icon name="check" size={20} />Right on plan</p>
      ) : status.behind > 0 ? (
        <p className="state warn" style={{ marginTop: 10 }}><Icon name="warn" size={20} />{rand(status.behind)} worse than planned</p>
      ) : (
        <div className="notice">
          <Icon name="check" />
          <div className="grow">
            <b>{rand(better)} better than planned.</b> Leave it, and it brings the overdraft down by itself. Or put it to use:
            <div className="actions" style={{ marginTop: 0 }}>
              {saving && <button className="button quiet" onClick={() => onOpen({ is: 'entry', title: 'Save the extra', start: { line_id: saving.id, amount: -Math.floor(better), account: saving.account, what: 'Extra saving' } })}>Save it</button>}
              {giving && <button className="button quiet" onClick={() => onOpen({ is: 'entry', title: 'Give the extra', start: { line_id: giving.id, amount: -Math.floor(better), account: giving.account, what: '' } })}>Give it</button>}
            </div>
          </div>
        </div>
      )}
      <ul className="rows" style={{ marginTop: 10 }}>
        {status.ends.map(({ account, amount }) => {
          const left = amount + limitOf(data, account);
          return (
            <li key={account} className="row">
              <span className="grow name">{accountName(account)} on {shortDate(status.end)}</span>
              <span className="amount num">{rand(Math.abs(left))}<span className="sub">{left < -0.5 ? 'short' : 'left to use'}</span></span>
            </li>
          );
        })}
        {plan && !view.unknown.length && (
          <li>
            <a className="row" href="#/loans">
              <span className="grow"><span className="name">Every debt gone</span><span className="sub">See the plan, payday by payday</span></span>
              <span className="amount">{plan.allClosed ? fullDate(plan.allClosed) : 'Not yet in sight'}</span>
              <Icon name="next" size={20} />
            </a>
          </li>
        )}
      </ul>
    </section>
  );
}
