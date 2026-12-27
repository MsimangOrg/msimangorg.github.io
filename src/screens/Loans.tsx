import { useMemo, useState, type ReactNode } from 'react';
import { onceCosts } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addMonths, fullDate, longDate, monthShort, parts, shortDate } from '../lib/dates.ts';
import { goalsOf, isDebtGoal, type DebtGoal } from '../lib/goals.ts';
import { accountName, listOf, oldWords } from '../lib/labels.ts';
import { r2, rand } from '../lib/money.ts';
import { balanceNow, limitOf, owedNow } from '../lib/month.ts';
import { extraToMakeIt, firstExtra, mostLoanToday, movesOnPayday, outlook, withoutExtra, type Outlook } from '../lib/outlook.ts';
import { limitSteps, type LimitStep, type Plan } from '../lib/plan.ts';
import type { Data, Debt } from '../lib/types.ts';
import { DebtSheet } from '../ui/forms.tsx';
import { GoalState } from '../ui/goal.tsx';
import { Choice, Icon, type IconName } from '../ui/kit.tsx';
import { StackChart, type ChartColumn } from '../ui/StackChart.tsx';

const overdraftOf = (data: Data) => data.debts.find((d) => d.kind === 'overdraft');
/** How far an account is overdrawn right now. Null when its balance is not known. */
const usedNow = (data: Data, debt: Debt): number | null => {
  const now = balanceNow(data, debt.account);
  return now && Math.max(0, -now.amount);
};

export function Loans() {
  const { data, today } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  const goals = useMemo(() => goalsOf(data, view).filter(isDebtGoal), [data, view]);
  const [open, setOpen] = useState<Debt | 'new' | null>(null);
  const { plan, unknown } = view;
  const owed = data.debts.map((d) => (d.kind === 'overdraft' ? usedNow(data, d) : owedNow(data, d)));
  const total = owed.every((n) => n !== null) ? r2(owed.reduce<number>((sum, n) => sum + n!, 0)) : null;
  const gone = goals.filter((g) => !g.done && g.on).sort((a, b) => a.on!.localeCompare(b.on!));

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Loans</h1></div>
          {!plan ? (
            <p className="hero-more">Add both bank balances on the Now tab, and the app works out how to pay everything off.</p>
          ) : total === 0 ? (
            <strong className="hero date">You owe nothing</strong>
          ) : (
            <>
              <p className="hero-label">{unknown.length ? 'What is filled in is paid off on' : 'Everything is paid off on'}</p>
              <strong className="hero date">{plan.allClosed ? fullDate(plan.allClosed) : 'Not in sight yet'}</strong>
              <p className="hero-more">
                {total !== null && <>You owe <b>{rand(total)}</b> today. </>}
                {gone.length > 1 && `First ${listOf(gone.map((g) => `${g.kind === 'loan' && g.debts.length > 1 ? 'the loans' : `the ${g.debts[0].name}`} on ${longDate(g.on!)}`)).replace(/ and (?=[^,]*$)/, ', then ')}.`}
              </p>
            </>
          )}
        </div>
      </header>
      <main className="page two">
        <div>
          {plan && view.old.length > 0 && (
            <div className="notice warn-box">
              <Icon name="warn" />
              <p className="grow">These dates are worked out with {oldWords(view.old)}. <a href="#/now">Check {view.old.length === 1 ? 'it' : 'them'} first</a>.</p>
            </div>
          )}
          {unknown.map((debt) => <Unknown key={debt.id} debt={debt} onOpen={() => setOpen(debt)} />)}
          {plan && total !== 0 && <Payday view={view} plan={plan} />}
          {plan && goals.filter((g) => g.kind === 'overdraft').map((g) => <Overdraft key={g.key} goal={g} view={view} plan={plan} onChange={setOpen} />)}
        </div>
        <div>
          {plan && goals.filter((g) => g.kind !== 'overdraft').flatMap((g) => g.debts.map((d) => <Loan key={d.id} goal={g} debt={d} view={view} plan={plan} onChange={setOpen} />))}
          <section className="section">
            {plan && total !== 0 && <WayDown data={data} plan={plan} />}
            {!plan && (
              <ul className="rows">
                {data.debts.map((d) => <li key={d.id}><button className="row" onClick={() => setOpen(d)}><span className="grow name">{d.name}</span><Icon name="next" size={20} /></button></li>)}
              </ul>
            )}
            <div className="actions"><button className="button quiet" onClick={() => setOpen('new')}>Add a loan</button></div>
          </section>
        </div>
      </main>
      {open && (
        <DebtSheet
          debt={open === 'new' ? undefined : open}
          onClose={() => setOpen(null)}
          hint={open !== 'new' && open.kind !== 'overdraft' ? 'Use the settlement amount if you can get it. Otherwise use the balance on the latest loan statement.' : undefined}
        />
      )}
    </>
  );
}

function Unknown({ debt, onOpen }: { debt: Debt; onOpen: () => void }) {
  const { data, today } = useStore();
  const most = useMemo(() => mostLoanToday(data, debt, today), [data, debt, today]);
  return (
    <div className="notice warn-box">
      <Icon name="warn" />
      <div className="grow">
        <b>How much is still owed on the {debt.name}?</b>{' '}
        {most !== null && most > 0 && `If it is ${rand(most)} or less today, the budget as it is clears it by ${fullDate(data.household.loans_by)}.`}
        <div><button className="button" onClick={onOpen}>Fill it in</button></div>
      </div>
    </div>
  );
}

/* ---------- the next payday ---------- */

/** Everything to pay, move and ask on the next payday, in the order to do it. */
function Payday({ view, plan }: { view: Outlook; plan: Plan }) {
  const { data } = useStore();
  const [step] = plan.months;
  const rows: { key: string; icon: IconName; name: string; more: string; amount: ReactNode }[] = [];
  for (const move of movesOnPayday(data, view)) {
    rows.push({
      key: move.to, icon: 'move', amount: rand(move.amount), name: `Move from ${move.from} to ${move.to}`,
      more: move.why === 'short' ? `The ${accountName(move.to)} needs it to reach the next payday` : `The ${accountName(move.from)} can miss it, and it brings the overdraft down`,
    });
  }
  const loans = data.debts.filter((d) => d.kind !== 'overdraft' && step.debts[d.id]?.paid);
  for (const d of loans) {
    const { paid, extra } = step.debts[d.id];
    if (paid - extra >= 0.5) rows.push({ key: d.id, icon: 'check', name: `${d.name}: instalment`, more: `Goes off the ${accountName(d.account)} as always`, amount: rand(paid - extra) });
    if (extra) rows.push({ key: `${d.id} extra`, icon: 'plus', name: `${d.name}: extra`, more: 'You pay this one yourself, in the bank’s app', amount: rand(extra) });
  }
  const later = loans.map((d) => ({ d, from: firstExtra(plan, d.id) })).filter(({ from }) => from && from.month > view.from);
  const overdraft = overdraftOf(data);
  const [ask] = overdraft ? limitSteps(plan, overdraft.credit_limit) : [];
  if (overdraft && ask?.less) {
    rows.push({
      key: 'ask', icon: 'phone', amount: ask.limit ? rand(ask.limit) : 'Close it',
      name: ask.limit ? `Ask ${overdraft.account} for a lower overdraft limit` : `Ask ${overdraft.account} to close the overdraft`, more: `On ${longDate(ask.on)}, when both salaries are in`,
    });
  }
  if (!rows.length) return null;
  return (
    <section className="section">
      <header><h2>What to do on {longDate(view.from)}</h2></header>
      <ul className="rows">
        {rows.map((r) => (
          <li key={r.key} className="row">
            <Icon name={r.icon} className="lead-icon" />
            <span className="grow"><span className="name">{r.name}</span><span className="sub">{r.more}</span></span>
            <span className="amount num">{r.amount}</span>
          </li>
        ))}
      </ul>
      {later.map(({ d, from }) => <p key={d.id} className="small soft" style={{ marginTop: 10 }}>The extra on the {d.name} starts on {longDate(from!.month)}, with {rand(from!.amount)} every payday.</p>)}
    </section>
  );
}

/* ---------- one card for each debt ---------- */

const SHOWN = 12;
/** A table with a row for each payday, the first year of it when there are many. */
function Steps({ head, rows }: { head: string[]; rows: { key: string; cells: ReactNode[] }[] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <table>
        <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>
          {(all ? rows : rows.slice(0, SHOWN)).map(({ key, cells: [first, ...rest] }) => (
            <tr key={key}><th scope="row">{first}</th>{rest.map((cell, i) => <td key={i}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > SHOWN && !all && <button className="link" onClick={() => setAll(true)}>Show all {rows.length} paydays</button>}
    </>
  );
}

function DebtHead({ debt, onChange, children }: { debt: Debt; onChange: (d: Debt) => void; children: ReactNode }) {
  return (
    <>
      <header><h2>{debt.name}</h2><button className="link" aria-label={`Change ${debt.name}`} onClick={() => onChange(debt)}>Change</button></header>
      <p className="lead">{children}</p>
    </>
  );
}

/** What would still make a goal that is late now. */
function Rescue({ goal, view }: { goal: DebtGoal; view: Outlook }) {
  const more = useMemo(() => (goal.late ? extraToMakeIt(view, goal.kind) : null), [goal, view]);
  return goal.late ? <GoalState goal={goal} more={more ? `${rand(more)} a month more would make it.` : undefined} /> : <GoalState goal={goal} />;
}

const dayOfYear = (date: string, before?: string) => (before && parts(before).y !== parts(date).y ? `${shortDate(date)} ${parts(date).y}` : shortDate(date));

function Overdraft({ goal, view, plan, onChange }: { goal: DebtGoal; view: Outlook; plan: Plan; onChange: (d: Debt) => void }) {
  const { data } = useStore();
  const [debt] = goal.debts;
  const now = limitOf(data, debt.account);
  const used = usedNow(data, debt) ?? 0;
  const steps = limitSteps(plan, debt.credit_limit);
  // Lower steps that a once-off cost explains, after what wants and savings gave up for it.
  const once = onceCosts(data).flatMap((c) => c.rows.map((r) => ({ month: r.month, less: r.amount - Object.values(r.taken ?? {}).reduce((sum, n) => sum + n, 0) })));
  const smaller = steps.map((s) => ({ on: s.month, less: once.filter((o) => o.month === s.month).reduce((sum, o) => sum + o.less, 0) })).filter((s) => s.less >= 1);
  const row = (s: LimitStep, i: number) => ({
    key: s.month,
    cells: [dayOfYear(s.on, steps[i - 1]?.on), <strong>{s.limit ? rand(s.limit) : 'Close it'}</strong>, s.less ? rand(s.less) : 'Same', s.limit ? rand(s.limit - s.low) : '\u2013'],
  });
  return (
    <section className="section">
      <DebtHead debt={debt} onChange={onChange}>{goal.done ? 'Closed' : <>{rand(used)} used of the {rand(now)} limit</>}</DebtHead>
      <Rescue goal={goal} view={view} />
      {!goal.done && (
        <>
          <p style={{ marginTop: 10 }}>Every month more comes in than goes out, so the {accountName(debt.account)} needs less overdraft. Ask {debt.account} to lower the limit each time, so that what is paid off stays paid off.</p>
          <Steps head={['Ask on', 'New limit', 'Lower by', 'Room left']} rows={[{ key: 'now', cells: ['Now', rand(now), '\u2013', rand(Math.max(0, now - used))] }, ...steps.map(row)]} />
          <p className="small soft" style={{ marginTop: 10 }}>
            Room left is your breathing space: what is still between the limit and the furthest the account goes down that month.
            {smaller.length > 0 && <> <a href="#/budget">Once-off costs</a> make some steps smaller: {listOf(smaller.map((m) => `${rand(m.less)} on ${shortDate(m.on)}`))}.</>}
          </p>
        </>
      )}
    </section>
  );
}

function Loan({ goal, debt, view, plan, onChange }: { goal: DebtGoal; debt: Debt; view: Outlook; plan: Plan; onChange: (d: Debt) => void }) {
  const { data } = useStore();
  const owed = owedNow(data, debt);
  if (owed === null || !view.input) return null;
  const closed = plan.closed[debt.id];
  const paydays = plan.months.filter((m) => m.debts[debt.id]?.paid);
  const own: DebtGoal = { ...goal, on: closed, done: owed === 0, late: owed > 0 && (closed === null || closed > goal.by!) };
  const extra = firstExtra(plan, debt.id);
  const alone = withoutExtra(view.input, debt.id);
  const last = paydays.find((m) => m.month === closed);
  /** What goes to it on a normal payday, before what comes free from the other debts joins in. */
  const normal = paydays.find((m) => m.month === extra?.month)?.debts[debt.id];
  return (
    <section className="section">
      <DebtHead debt={debt} onChange={onChange}>{own.done ? 'Paid off' : <>{rand(owed)} still owed</>}</DebtHead>
      <Rescue goal={own} view={view} />
      {!own.done && (
        <>
          <p style={{ marginTop: 10 }}>
            {normal && extra && extra.amount > 0 && (!closed || extra.month < closed)
              ? <>{extra.month > view.from && `From ${longDate(extra.month)} you `}{extra.month > view.from ? 'pay' : 'You pay'} <b>{rand(normal.paid)}</b> every payday: the {rand(normal.paid - normal.extra)} instalment and <b>{rand(normal.extra)} extra</b>. </>
              : <>You pay the {rand(paydays[0]?.debts[debt.id].paid ?? 0)} instalment every payday. </>}
            {closed && (alone === null || alone > closed) && `With only the instalment it would take until ${alone ? fullDate(alone) : 'long after that'}.`}
          </p>
          <Steps
            head={['Payday', 'Instalment', 'Extra', 'Still owed']}
            rows={paydays.map((m, i) => {
              const s = m.debts[debt.id];
              const left = r2(s.before - s.paid);
              return { key: m.month, cells: [dayOfYear(m.month, paydays[i - 1]?.month), rand(s.paid - s.extra), s.extra ? <strong>{rand(s.extra)}</strong> : '\u2013', left < 0.5 ? <strong>Paid off</strong> : rand(left)] };
            })}
          />
          {debt.kind === 'car' && closed && last && (
            <p className="soft" style={{ marginTop: 12 }}>
              Tell the lender in writing by {fullDate(addMonths(closed, -3))} that you settle it on {longDate(closed)}. On a large agreement it may charge up to three months’ interest for settling early, and three months’ notice takes that away. Ask for a settlement quote before you pay.
            </p>
          )}
          <p className="small soft" style={{ marginTop: 10 }}>Worked out with {r2(debt.rate * 100)}% interest a year{debt.fee > 0 && ` and a fee of ${rand(debt.fee)} a month`}. Tap Change if your statement says something else.</p>
        </>
      )}
    </section>
  );
}

/* ---------- the chart ---------- */

function WayDown({ data, plan }: { data: Data; plan: Plan }) {
  const [as, setAs] = useState<'chart' | 'table'>('chart');
  const months = plan.months.slice(0, 26);
  const { overdraft_by, loans_by, car_by } = data.household;
  const loans = data.debts.filter((d) => d.kind === 'loan' && d.balance !== null);
  const cars = data.debts.filter((d) => d.kind === 'car' && d.balance !== null);
  const overdraft = overdraftOf(data);
  const goal = [overdraft_by, ...(loans.length ? [loans_by] : []), ...(cars.length ? [car_by] : [])].sort().pop()!;
  const owed = (debts: Debt[], amount: (d: Debt) => number) => debts.reduce((total, d) => total + amount(d), 0);
  const after = (m: Plan['months'][number], d: Debt) => (m.debts[d.id] ? r2(m.debts[d.id].before - m.debts[d.id].paid) : 0);
  const rows = [
    { key: 'start', label: 'Now', title: 'Now', overdraft: (overdraft && usedNow(data, overdraft)) ?? 0, loans: owed(loans, (d) => owedNow(data, d)!), cars: owed(cars, (d) => owedNow(data, d)!) },
    ...months.map((m) => ({
      key: m.month, label: monthShort(m.month), title: `After ${shortDate(m.month)} ${parts(m.month).y}`,
      overdraft: m.overdraft.after, loans: owed(loans, (d) => after(m, d)), cars: owed(cars, (d) => after(m, d)),
    })),
  ];
  const overdraftName = overdraft?.name ?? 'Overdraft';
  const loanName = loans.length === 1 ? loans[0].name : 'Loans';
  const carName = cars.length === 1 ? cars[0].name : 'Cars';
  const columns: ChartColumn[] = rows.map((r) => ({
    key: r.key,
    label: r.label,
    title: r.title,
    parts: [
      { name: carName, colour: 's3', amount: r.cars },
      { name: loanName, colour: 's2', amount: r.loans },
      { name: overdraftName, colour: 's1', amount: r.overdraft },
    ],
  }));
  const at = months.findIndex((m) => m.month === goal);
  return (
    <>
      <header><h2>Everything together</h2></header>
      <p className="soft">What you still owe after each payday, all the way down to nothing.</p>
      <Choice label="Show as" unseen value={as} onChange={setAs} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
      {as === 'chart' ? (
        <>
          <div className="legend">
            {overdraft && <span><i style={{ background: 'var(--s1)' }} />{overdraftName}</span>}
            {loans.length > 0 && <span><i style={{ background: 'var(--s2)' }} />{loanName}</span>}
            {cars.length > 0 && <span><i style={{ background: 'var(--s3)' }} />{carName}</span>}
          </div>
          <StackChart
            columns={columns} label="What is still owed after each payday" total="Still owed" nothing="nothing owed"
            named={(i, sum) => i === 0 || sum === 0} line={at < 0 ? null : { after: at + 1, label: `Goal: ${shortDate(goal)}` }}
          />
        </>
      ) : (
        <div className="scroll">
          <table>
            <thead><tr><th scope="col">Payday</th>{overdraft && <th scope="col">{overdraftName}</th>}{loans.length > 0 && <th scope="col">{loanName}</th>}{cars.length > 0 && <th scope="col">{carName}</th>}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row">{r.key === 'start' ? 'Now' : `${shortDate(r.key)} ${parts(r.key).y}`}</th>
                  {overdraft && <td>{rand(r.overdraft)}</td>}
                  {loans.length > 0 && <td>{rand(r.loans)}</td>}
                  {cars.length > 0 && <td>{rand(r.cars)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small soft" style={{ marginTop: 10 }}>For the overdraft it is the furthest the account goes down before the next payday.</p>
    </>
  );
}
