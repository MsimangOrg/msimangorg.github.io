import { useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { fullDate, longDate, monthShort, nextMonth, parts, shortDate } from '../lib/dates.ts';
import { linesInto, stepsIn, valuesOf, worthOf, type Step } from '../lib/invest.ts';
import { accountName, daysAgo, inWords, listOf } from '../lib/labels.ts';
import { r2, rand } from '../lib/money.ts';
import { accountsOf } from '../lib/month.ts';
import { freeFrom, outlook, type Outlook } from '../lib/outlook.ts';
import { inBudget, plannedFor } from '../lib/plan.ts';
import type { Data, Investment, Line } from '../lib/types.ts';
import { LineSheet } from '../ui/forms.tsx';
import { InvestmentSheet, PERCENT, ValueSheet, asPercent, parsePercent } from '../ui/invest.tsx';
import { Choice, Field, Icon, Meter } from '../ui/kit.tsx';
import { StackChart, type ChartColumn } from '../ui/StackChart.tsx';

/** The first payday without debts, and what is free every month from then on. */
type Free = ReturnType<typeof freeFrom>;
type Open = { is: 'new' } | { is: 'change' | 'value' | 'put-in'; investment: Investment } | { is: 'line'; line: Line };

/** Savings and investments: what is in them, what goes in, and what they can grow to. Only arithmetic, never advice. */
export function Invest() {
  const { data, today } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  const [open, setOpen] = useState<Open | null>(null);
  const list = data.investments.filter((i) => !i.archived);
  const total = r2(list.reduce((sum, i) => sum + worthOf(data, i.id).amount, 0));
  const steps = useMemo(() => stepsIn(data, view, data.investments.filter((i) => !i.archived)), [data, view]);
  const toGo = r2(view.status.lines.filter((s) => list.some((i) => i.id === s.line.investment_id)).reduce((sum, s) => sum + s.left, 0));
  const free = freeFrom(data, view);
  const close = () => setOpen(null);

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Invest</h1></div>
          <p className="hero-label">Saved and invested</p>
          <strong className="hero">{rand(total)}</strong>
          <p className="hero-more">{inWords(steps, view.from)}{toGo > 0 && ` ${rand(toGo)} still has to go in this month.`}</p>
        </div>
      </header>
      <main className="page two">
        <div>
          {list.length > 0 && <When view={view} list={list} steps={steps} free={free} />}
          <section className="section">
            <header><h2>What you have</h2></header>
            {!list.length && <p className="soft">Add where you save or invest, like GoalSave, a unit trust or a retirement annuity.</p>}
            <ul className="rows">
              {list.map((i) => <Card key={i.id} investment={i} view={view} free={free} onOpen={setOpen} />)}
            </ul>
            <div className="actions"><button className="button quiet" onClick={() => setOpen({ is: 'new' })}>Add savings or an investment</button></div>
          </section>
        </div>
        <div>{list.length > 0 && <Growth view={view} list={list} steps={steps} free={free} />}</div>
      </main>
      {open?.is === 'new' && <InvestmentSheet onClose={close} />}
      {open?.is === 'change' && <InvestmentSheet investment={open.investment} onClose={close} />}
      {open?.is === 'value' && <ValueSheet investment={open.investment} onClose={close} />}
      {open?.is === 'put-in' && <LineSheet month={view.from} group="saving" investment={open.investment.id} onClose={close} />}
      {open?.is === 'line' && <LineSheet line={open.line} month={view.from} onClose={close} />}
    </>
  );
}

/** What goes in from which payday on. The saving starts long before the debts are gone, and here nobody has to guess that. */
function When({ view, list, steps, free }: { view: Outlook; list: Investment[]; steps: Step[]; free: Free }) {
  const { data } = useStore();
  const later = list.reduce((sum, i) => sum + i.later, 0);
  const last = steps[steps.length - 1];
  // The end of the debts is told too when nothing more goes in from then on.
  const all = free && free.amount > 0 && last.from !== free.month ? [...steps, { ...last, from: free.month }] : steps;
  /** Whether the next payday brings another amount again. */
  const once = (n: number) => all[n + 1]?.from === nextMonth(all[n].from);
  const when = ({ from, amount }: Step, n: number): string => {
    if (from === view.month) return amount > 0 && !once(n) ? 'Every payday now' : 'This month';
    return once(n) ? `Only on ${fullDate(from)}` : `From ${fullDate(from)}`;
  };
  const about = ({ from, amount }: Step): string => {
    if (from === view.month && amount === 0) return `Nothing is planned until ${longDate(view.status.end)}.`;
    if (from === free?.month) return `Every debt is gone, so ${rand(free.amount)} a month comes free. ${later > 0 ? `${rand(later)} of that goes in here too.` : 'How much of that goes in here too is up to you. You can choose it below.'}`;
    const by = accountsOf(data).map((account) => ({
      account,
      amount: list.flatMap((i) => linesInto(data, i.id)).filter((l) => l.account === account).reduce((sum, l) => sum + plannedFor(l, from, data.monthLines), 0),
    }));
    const split = listOf(by.filter((a) => a.amount > 0).map((a) => `${rand(a.amount)} from the ${accountName(a.account)}`));
    return amount === 0 ? 'Nothing goes in.' : `${split}. This is in your budget.`;
  };
  return (
    <section className="section">
      <header><h2>What goes in every payday</h2></header>
      <ul className="rows">
        {all.map((step, n) => (
          <li key={step.from} className="row">
            <span className="grow">
              <span className="name">{when(step, n)}</span>
              <span className="sub">{about(step)}</span>
            </span>
            <span className="amount num">{rand(step.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Card({ investment: i, view, free, onOpen }: { investment: Investment; view: Outlook; free: Free; onOpen: (o: Open) => void }) {
  const { data, today } = useStore();
  const { amount, from, since } = worthOf(data, i.id);
  const lines = linesInto(data, i.id).filter((l) => inBudget(l, view.from, data.monthLines));
  const facts = [i.place, from ? `updated ${daysAgo(from.on_date, today)}${since ? `, and ${rand(Math.abs(since))} ${since > 0 ? 'went in' : 'came out'} after that` : ''}` : since ? 'counted from your payments' : 'nothing filled in yet'];
  return (
    <li className="item">
      <div className="item-top">
        <span className="grow"><b className="name">{i.name}</b><span className="sub">{facts.filter(Boolean).join(', ')}</span></span>
        <span className="amount num">{rand(amount)}</span>
      </div>
      {i.goal !== null && (
        <>
          <Meter used={Math.min(amount, i.goal)} planned={i.goal} label={`${rand(amount)} of the goal of ${rand(i.goal)}`} />
          <p className="small soft">Goal: {rand(i.goal)}{i.goal_by && ` by ${fullDate(i.goal_by)}`}</p>
        </>
      )}
      <ul className="rows plain">
        {lines.map((l) => (
          <li key={l.id}>
            <button className="row" onClick={() => onOpen({ is: 'line', line: l })}>
              <span className="grow">From the {accountName(l.account)} {l.archived ? `on ${longDate(view.from)}` : 'every payday'}</span>
              <span className="amount num">{rand(plannedFor(l, view.from, data.monthLines))}</span>
              <Icon name="next" size={20} />
            </button>
          </li>
        ))}
        {i.later > 0 && <li className="row"><span className="grow">Extra every payday once the debts are gone{free && `, from ${fullDate(free.month)}`}</span><span className="amount num">{rand(i.later)}</span></li>}
      </ul>
      <p className="links">
        <button className="link" onClick={() => onOpen({ is: 'value', investment: i })}>Update the amount</button>
        <button className="link" onClick={() => onOpen({ is: 'put-in', investment: i })}>{lines.length ? 'Put in more' : 'Put money in every month'}</button>
        <button className="link" onClick={() => onOpen({ is: 'change', investment: i })}>Change</button>
      </p>
    </li>
  );
}

/* ---------- what it can grow to ---------- */

const YEARS = [5, 10, 20] as const;
const COLUMNS = 10;
type Span = `${(typeof YEARS)[number]}`;

/** What everything together can come to, and what one investment gets of the money that comes free. */
function Growth({ view, list, steps, free }: { view: Outlook; list: Investment[]; steps: Step[]; free: Free }) {
  const [into, setInto] = useState(() => (list.find((i) => i.later > 0) ?? list[0]).id);
  const chosen = list.find((i) => i.id === into) ?? list[0];
  const others = list.reduce((sum, i) => sum + (i.id === chosen.id ? 0 : i.later), 0);
  const most = free ? Math.max(chosen.later, Math.floor((free.amount - others) / 250) * 250, 0) : 0;
  return (
    <section className="section">
      <header><h2>What it can grow to</h2></header>
      <p>{inWords(steps, view.from)} That counts here from the first day.{!free && ' Once the app can see when every debt is gone, you can also plan here what to do with the money that comes free.'}</p>
      {list.length > 1 && (
        <Field label="Which one do you want to plan?">
          <select value={chosen.id} onChange={(e) => setInto(e.target.value)}>{list.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
        </Field>
      )}
      <Draft key={`${chosen.id} ${chosen.later} ${chosen.growth}`} view={view} investment={chosen} list={list} most={most} free={free} />
    </section>
  );
}

function Draft({ view, investment, list, most, free }: { view: Outlook; investment: Investment; list: Investment[]; most: number; free: Free }) {
  const { data, apply } = useStore();
  const [later, setLater] = useState(investment.later);
  const [growth, setGrowth] = useState(asPercent(investment.growth));
  const [years, setYears] = useState<Span>('10');
  const [as, setAs] = useState<'chart' | 'table'>('chart');
  const [busy, setBusy] = useState(false);
  const share = parsePercent(growth);
  const rows = useMemo(() => grow(data, view, list.map((i) => (i.id === investment.id ? { ...i, later, growth: share ?? 0 } : i)), Number(years)), [data, view, list, investment, later, share, years]);
  const end = rows[rows.length - 1];
  const changed = share !== null && (later !== investment.later || share !== investment.growth);
  const columns: ChartColumn[] = rows.map((r, i) => ({
    key: r.key,
    label: i === 0 ? 'Now' : years === '5' ? `${monthShort(r.key)} ${String(parts(r.key).y).slice(2)}` : String(parts(r.key).y),
    title: i === 0 ? 'Now' : fullDate(r.key),
    parts: [{ name: 'What you put in', colour: 's4', amount: r.own }, { name: 'Growth', colour: 's5', amount: r2(r.amount - r.own) }],
  }));
  const save = async () => {
    setBusy(true);
    await apply({ do: 'save-investment', investment: { ...investment, later, growth: share! } }, 'This is the plan now.');
    setBusy(false);
  };
  return (
    <>
      {free && most > 0 && (
        <Field
          label={`Extra after the debts: ${rand(later)} a month into ${investment.name}`}
          hint={`From ${fullDate(free.month)} every debt is gone and ${rand(free.amount)} a month comes free. Slide how much of that you want to put away on top.`}
        >
          <input type="range" min={0} max={most} step={250} value={later} aria-valuetext={rand(later)} onChange={(e) => setLater(Number(e.target.value))} />
        </Field>
      )}
      <Field label={`Growth of ${investment.name} a year, in %`} bad={share === null ? PERCENT : null} hint="Your own guess. Nobody can promise it, so a low one is safer.">
        <input inputMode="decimal" value={growth} placeholder="0" onChange={(e) => setGrowth(e.target.value)} />
      </Field>
      <Choice label="Look ahead" value={years} onChange={setYears} options={YEARS.map((n) => ({ value: `${n}` as Span, label: `${n} years` }))} />
      <p className="lead" style={{ marginTop: 18 }} role="status">In {years} years that comes to about {rand(Math.round(end.amount / 100) * 100)}.</p>
      <p className="soft">{rand(end.own)} of it you put in yourselves{end.amount - end.own >= 1 ? `, and ${rand(end.amount - end.own)} is growth` : ''}. Prices go up too, so it will buy less than it does today.</p>
      <div style={{ marginTop: 14 }}><Choice label="Show as" unseen value={as} onChange={setAs} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} /></div>
      {as === 'chart' ? (
        <>
          <div className="legend">
            <span><i style={{ background: 'var(--s4)' }} />What you put in</span>
            <span><i style={{ background: 'var(--s5)' }} />Growth</span>
          </div>
          <StackChart columns={columns} label={`What ${listOf(list.map((i) => i.name))} can be worth`} total="Together" nothing="nothing yet" named={(i) => i === rows.length - 1} />
        </>
      ) : (
        <table>
          <thead><tr><th scope="col">Payday</th><th scope="col">You put in</th><th scope="col">Growth</th><th scope="col">Together</th></tr></thead>
          <tbody>
            {rows.map((r, i) => <tr key={r.key}><th scope="row">{i === 0 ? 'Now' : `${shortDate(r.key)} ${parts(r.key).y}`}</th><td>{rand(r.own)}</td><td>{rand(r.amount - r.own)}</td><td><strong>{rand(r.amount)}</strong></td></tr>)}
          </tbody>
        </table>
      )}
      {changed && <div className="actions"><button className="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Make this the plan'}</button></div>}
      <p className="small soft" style={{ marginTop: 12 }}>This is only arithmetic with the growth you typed in. The app does not know which investment suits you, and cannot buy one. A licensed financial adviser can help you choose.</p>
    </>
  );
}

/** What everything together comes to, at ten moments over so many years. */
function grow(data: Data, view: Outlook, list: Investment[], years: number): { key: string; amount: number; own: number }[] {
  const every = (years * 12) / COLUMNS;
  const all = list.map((i) => valuesOf(data, view, i, years * 12 + 1));
  const now = r2(list.reduce((sum, i) => sum + worthOf(data, i.id).amount, 0));
  const at = Array.from({ length: COLUMNS }, (_, n) => (n + 1) * every);
  return [
    { key: 'now', amount: now, own: now },
    ...at.map((n) => ({ key: all[0][n].month, amount: r2(all.reduce((sum, v) => sum + v[n].amount, 0)), own: r2(all.reduce((sum, v) => sum + v[n].own, 0)) })),
  ];
}
