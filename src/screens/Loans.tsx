import { useMemo, useState } from 'react';
import { onceCosts } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addMonths, fullDate, longDate, monthShort, parts, shortDate } from '../lib/dates.ts';
import { compareMonths, listOf, oldWords } from '../lib/labels.ts';
import { r2, rand } from '../lib/money.ts';
import { balanceNow } from '../lib/month.ts';
import { extraToMakeIt, loansDone, mostLoanToday, outlook, type Outlook } from '../lib/outlook.ts';
import { suggestedLimit, type Plan } from '../lib/plan.ts';
import type { Data, Debt } from '../lib/types.ts';
import { DebtChart, type ChartColumn } from '../ui/DebtChart.tsx';
import { DebtSheet } from '../ui/forms.tsx';
import { Choice, Icon } from '../ui/kit.tsx';

const dated = (date: string | null) => (date ? fullDate(date) : 'Not within four years');

export function Loans() {
  const { data, today } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  const [open, setOpen] = useState<Debt | 'new' | null>(null);
  const { plan, input, unknown } = view;
  const overdraft = data.debts.find((d) => d.kind === 'overdraft');
  const done = plan && input && !unknown.length ? loansDone(plan, input) : null;
  const goal = data.household.loans_by;
  const extra = done === null || done > goal ? extraToMakeIt(view) : 0;

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Loans</h1></div>
          {!plan ? (
            <p className="hero-more">Add both bank balances on the Now screen to see your payoff dates.</p>
          ) : unknown.length ? (
            <>
              <p className="hero-label">The overdraft is closed on</p>
              <strong className="hero date">{dated(plan.overdraftClosed)}</strong>
              <p className="hero-more">Fill in the {unknown.map((d) => d.name).join(' and ')} below to see when everything is gone.</p>
            </>
          ) : (
            <>
              <p className="hero-label">The overdraft and every loan gone on</p>
              <strong className="hero date">{dated(done)}</strong>
              <p className="hero-more">
                {done && `That is ${compareMonths(done, goal)} of ${fullDate(goal)}. `}
                {extra ? `${rand(extra)} a month more would still make it.` : ''}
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
          {unknown.map((debt) => <Unknown key={debt.id} view={view} debt={debt} onOpen={() => setOpen(debt)} />)}
          {plan && <WayDown data={data} plan={plan} goal={goal} />}
          <section className="section">
            <header><h2>What you owe</h2></header>
            <ul className="rows">
              {data.debts.map((d) => (
                <li key={d.id}>
                  <button className="row" onClick={() => setOpen(d)}>
                    <span className="grow">
                      <span className="name">{d.name}</span>
                      <span className="sub">{factsFor(d, plan)}</span>
                    </span>
                    <Owed debt={d} />
                    <Icon name="next" size={20} />
                  </button>
                </li>
              ))}
            </ul>
            <button className="link" onClick={() => setOpen('new')}>Add a loan</button>
          </section>
        </div>
        <div>
          {plan && overdraft && <Limits data={data} plan={plan} account={overdraft.account} />}
          {plan && <WhatIf view={view} />}
          {plan && data.debts.filter((d) => d.kind === 'car' && plan.closed[d.id]).map((d, _, cars) => <Settling key={d.id} debt={d} name={cars.length === 1 ? 'the car' : d.name} closed={plan.closed[d.id]!} plan={plan} goal={data.household.car_by} />)}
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

function factsFor(d: Debt, plan: Plan | null): string {
  const rate = `${r2(d.rate * 100)}% a year`;
  if (d.kind === 'overdraft') return `${rate}, limit ${rand(d.credit_limit ?? 0)}`;
  if (d.balance === null) return 'Nobody has filled this in yet';
  const gone = plan?.closed[d.id];
  return `${rate}${gone ? `, gone on ${fullDate(gone)}` : ''}`;
}

/** How far the account is overdrawn right now. Null when its balance is not known. */
function overdraftNow(data: Data, debt: Debt): number | null {
  const now = balanceNow(data, debt.account);
  return now ? Math.max(0, -now.amount) : null;
}

function Owed({ debt }: { debt: Debt }) {
  const { data } = useStore();
  if (debt.kind === 'overdraft') {
    const now = overdraftNow(data, debt);
    return <span className="amount num">{now === null ? '' : rand(now)}</span>;
  }
  if (debt.balance === null) return <span className="amount warn">Fill in</span>;
  return <span className="amount num">{rand(debt.balance)}{debt.balance_on && <span className="sub">on {shortDate(debt.balance_on)}</span>}</span>;
}

function Unknown({ view, debt, onOpen }: { view: Outlook; debt: Debt; onOpen: () => void }) {
  const { data, today } = useStore();
  const most = mostLoanToday(data, view, debt, today);
  return (
    <div className="notice warn-box">
      <Icon name="warn" />
      <div className="grow">
        <b>How much is still owed on the {debt.name}?</b>{' '}
        {most !== null && most > 0 && `If it is ${rand(most)} or less today, the budget as it is clears it and the overdraft by ${fullDate(data.household.loans_by)}.`}
        <div><button className="button" onClick={onOpen}>Fill it in</button></div>
      </div>
    </div>
  );
}

/* ---------- the chart ---------- */

function WayDown({ data, plan, goal }: { data: Data; plan: Plan; goal: string }) {
  const [as, setAs] = useState<'chart' | 'table'>('chart');
  const months = plan.months.slice(0, 26);
  const loans = data.debts.filter((d) => d.kind === 'loan' && d.balance !== null);
  const cars = data.debts.filter((d) => d.kind === 'car' && d.balance !== null);
  const owed = (debts: Debt[], amount: (d: Debt) => number) => debts.reduce((total, d) => total + amount(d), 0);
  const overdraft = data.debts.find((d) => d.kind === 'overdraft');
  const rows = [
    {
      key: 'start',
      label: 'Now',
      title: 'Now',
      overdraft: overdraft ? overdraftNow(data, overdraft) ?? 0 : 0,
      loans: owed(loans, (d) => d.balance!),
      cars: owed(cars, (d) => d.balance!),
    },
    ...months.map((m) => ({
      key: m.month,
      label: monthShort(m.month),
      title: `After ${shortDate(m.month)} ${parts(m.month).y}`,
      overdraft: m.overdraft.after,
      loans: owed(loans, (d) => m.debts[d.id]?.after ?? 0),
      cars: owed(cars, (d) => m.debts[d.id]?.after ?? 0),
    })),
  ];
  const loanName = loans.length === 1 ? loans[0].name : 'Loans';
  const carName = cars.length === 1 ? cars[0].name : 'Cars';
  const columns: ChartColumn[] = rows.map((r) => ({
    key: r.key,
    label: r.label,
    title: r.title,
    parts: [
      { name: carName, colour: 's3', amount: r.cars },
      { name: loanName, colour: 's2', amount: r.loans },
      { name: 'Overdraft', colour: 's1', amount: r.overdraft },
    ],
  }));
  const goalIndex = months.findIndex((m) => m.month === goal);
  return (
    <section className="section">
      <header><h2>The way down to zero</h2></header>
      <p className="soft">What you still owe after each payday.</p>
      <Choice label="Show as" unseen value={as} onChange={setAs} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
      {as === 'chart' ? (
        <>
          <div className="legend">
            <span><i style={{ background: 'var(--s1)' }} />Overdraft</span>
            {loans.length > 0 && <span><i style={{ background: 'var(--s2)' }} />{loanName}</span>}
            {cars.length > 0 && <span><i style={{ background: 'var(--s3)' }} />{carName}</span>}
          </div>
          <DebtChart columns={columns} goalAfter={goalIndex < 0 ? null : goalIndex + 1} goalLabel={`Goal: ${shortDate(goal)}`} />
        </>
      ) : (
        <div className="scroll">
          <table>
            <thead><tr><th scope="col">Payday</th><th scope="col">Overdraft</th>{loans.length > 0 && <th scope="col">{loanName}</th>}{cars.length > 0 && <th scope="col">{carName}</th>}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row">{r.key === 'start' ? 'Now' : `${shortDate(r.key)} ${parts(r.key).y}`}</th>
                  <td>{rand(r.overdraft)}</td>
                  {loans.length > 0 && <td>{rand(r.loans)}</td>}
                  {cars.length > 0 && <td>{rand(r.cars)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ---------- the overdraft limit, month by month ---------- */

function Limits({ data, plan, account }: { data: Data; plan: Plan; account: string }) {
  const end = plan.overdraftClosed ? plan.months.findIndex((m) => m.month === plan.overdraftClosed) : -1;
  const rows = end >= 0 ? plan.months.slice(0, end + 1) : plan.months.slice(0, 24);
  if (rows[0].overdraft.before <= 0) return null;
  // What once-off costs leave out of a payment, after what wants and savings gave up for them.
  const once = onceCosts(data).flatMap((c) => c.rows.map((r) => ({ month: r.month, less: r.amount - Object.values(r.taken ?? {}).reduce((sum, n) => sum + n, 0) })));
  const smaller = rows
    .map((m) => ({ month: m.month, less: once.filter((o) => o.month === m.month).reduce((sum, o) => sum + o.less, 0) }))
    .filter((m) => m.less >= 1);
  return (
    <section className="section">
      <header><h2>Overdraft, step by step</h2></header>
      <p>Once the salaries are in, ask {account} to lower the limit to the amount on the right. What you have paid off then stays paid off.</p>
      <table>
        <thead><tr><th scope="col">Payday</th><th scope="col">You pay in</th><th scope="col">Lowest point</th><th scope="col">New limit</th></tr></thead>
        <tbody>
          {rows.map((m) => {
            const limit = suggestedLimit(m.overdraft.after);
            return (
              <tr key={m.month}>
                <th scope="row">{shortDate(m.month)}</th>
                <td>{rand(m.overdraft.paid)}</td>
                <td>{rand(m.overdraft.after)}</td>
                <td><strong>{limit === 0 ? 'Close it' : rand(limit)}</strong></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {smaller.length > 0 && (
        <p style={{ marginTop: 10 }}>
          <a href="#/budget">Once-off costs</a> make some payments smaller: {listOf(smaller.map((m) => `${rand(m.less)} on ${shortDate(m.month)}`))}.
        </p>
      )}
      <p className="small soft" style={{ marginTop: 10 }}>Interest is included. Each limit leaves R500 to R1,000 of room, so one small slip does not bounce a debit order.</p>
    </section>
  );
}

/* ---------- what if ---------- */

function WhatIf({ view }: { view: Outlook }) {
  const { data, today } = useStore();
  const [extra, setExtra] = useState(1000);
  const more = useMemo(() => outlook(data, today, extra), [data, today, extra]);
  const pairs: [string, string | null, string | null][] = [['Overdraft closed', view.plan!.overdraftClosed, more.plan!.overdraftClosed]];
  for (const d of data.debts) {
    if (d.kind !== 'overdraft' && d.balance !== null) pairs.push([`${d.name} gone`, view.plan!.closed[d.id], more.plan!.closed[d.id]]);
  }
  return (
    <section className="section">
      <header><h2>What if you pay in more?</h2></header>
      <label className="field">
        <span>{rand(extra)} extra every month</span>
        <input type="range" min={0} max={8000} step={250} value={extra} onChange={(e) => setExtra(Number(e.target.value))} />
      </label>
      <ul className="rows">
        {pairs.map(([name, before, after]) => (
          <li key={name} className="row">
            <span className="grow name">{name}</span>
            <span className="amount">
              {dated(after)}
              {after !== before && <span className="sub">instead of {before ? longDate(before) : 'later'}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- settling the car early ---------- */

function Settling({ debt, name, closed, plan, goal }: { debt: Debt; name: string; closed: string; plan: Plan; goal: string }) {
  const last = plan.months.find((m) => m.month === closed);
  return (
    <section className="section">
      <header><h2>Paying off {name} early</h2></header>
      <p>
        The plan settles it on {fullDate(closed)}{last ? ` with a last payment of about ${rand(last.debts[debt.id].paid)}` : ''}. That is {compareMonths(closed, goal)} of {fullDate(goal)}.
      </p>
      <p className="soft">
        Tell the lender in writing by {fullDate(addMonths(closed, -3))}. On a large agreement it may charge up to three months’ interest for settling early, and three months’ notice takes that away. Ask for a settlement quote before you pay.
      </p>
    </section>
  );
}
