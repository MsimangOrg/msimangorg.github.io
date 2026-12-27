import { useMemo, useState } from 'react';
import { POTS, onceCosts, openFrom, potName, takenFrom, type OnceCost } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addDays, addMonths, longDate, shortDate } from '../lib/dates.ts';
import { goalsOf } from '../lib/goals.ts';
import { GROUPS, dueDate, lineName } from '../lib/labels.ts';
import { rand, randCents } from '../lib/money.ts';
import { forDebts, freeFrom, outlook, roomFor, stepIn, type Outlook } from '../lib/outlook.ts';
import { OVERDRAFT_INTEREST, monthTotals, overrideFor, plannedFor } from '../lib/plan.ts';
import type { Line } from '../lib/types.ts';
import { aboutRoom } from '../ui/effect.tsx';
import { LineSheet } from '../ui/forms.tsx';
import { MonthPicker } from '../ui/MonthPicker.tsx';
import { OnceSheet } from '../ui/OnceSheet.tsx';

/** `show` is "now" for someone who has to look at this month. */
export function Budget({ show }: { show: string | null }) {
  const { data, today } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  // Most of the time people come here to look at a whole month, so start with the next full one if this one has no salary.
  const noIncome = monthTotals(data.lines, view.month, data.monthLines).income === 0;
  const [month, setMonth] = useState(noIncome && show !== 'now' ? view.from : view.month);
  const [open, setOpen] = useState<Line | 'new' | null>(null);
  const [once, setOnce] = useState<OnceCost | 'new' | null>(null);
  const totals = monthTotals(data.lines, month, data.monthLines);
  /** The once-off costs that this line gave up money for in this month. */
  const givenTo = (l: Line) => data.monthLines.filter((m) => m.month === month && m.taken?.[l.id]).flatMap((m) => data.lines.filter((c) => c.id === m.line_id && !c.archived).map((c) => `${rand(m.taken![l.id])} goes to ${c.name}`));
  const interest = month === view.month ? view.status.interestToCome : (view.plan?.months.find((m) => m.month === month)?.overdraft.interest ?? 0);

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Budget</h1></div>
          <MonthPicker month={month} onChange={setMonth} first={data.household.plan_from} last={addMonths(view.month, 24)} />
          <div className="accounts three">
            <div className="account"><span>Money in</span><strong className="num">{rand(totals.income)}</strong></div>
            <div className="account"><span>Planned</span><strong className="num">{rand(totals.out)}</strong></div>
            <div className="account"><span>{totals.left >= 0 ? 'Left over' : 'Short'}</span><strong className="num">{rand(Math.abs(totals.left))}</strong></div>
          </div>
        </div>
      </header>
      <main className="page">
        <section className="section">
          {totals.income === 0 ? (
            <p>No salary lands in this month, because the last ones were paid early. The {rand(totals.out)} of this month comes out of what is in the accounts and the overdraft.</p>
          ) : totals.left < 0 ? (
            <p>More goes out than comes in this month, so the overdraft grows by {rand(-totals.left)}.</p>
          ) : (
            <Share view={view} month={month} left={totals.left} />
          )}
        </section>
        <div className="columns">
          <OnceOff view={view} month={month} onOpen={setOnce} />
          {GROUPS.filter((g) => g.id !== 'passthrough' && g.id !== 'once').map((g) => {
            const lines = data.lines.filter((l) => l.grp === g.id && !l.archived && l.slot !== OVERDRAFT_INTEREST);
            if (!lines.length) return null;
            const total = lines.reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
            return (
              <section key={g.id} className="group">
                <div className="group-head"><h2>{g.name}</h2><strong className="num">{rand(total)}</strong></div>
                <ul className="rows">
                  {lines.map((l) => {
                    const amount = plannedFor(l, month, data.monthLines);
                    const special = overrideFor(l, month, data.monthLines) !== undefined && amount !== l.amount;
                    const due = dueDate(l, month);
                    const facts = [
                      l.account,
                      l.grp !== 'income' && due ? `due ${shortDate(due)}` : '',
                      special ? [`normally ${rand(l.amount)}`, ...(amount < l.amount ? givenTo(l) : [])].join(', ') : l.last_actual !== null && Math.abs(l.last_actual - l.amount) >= 25 ? `was ${rand(l.last_actual)}` : '',
                    ].filter(Boolean);
                    return (
                      <li key={l.id}>
                        <button className="row" onClick={() => setOpen(l)}>
                          <span className="grow">
                            <span className="name">{lineName(l, data)}</span>
                            <span className="sub">{facts.join(', ')}{l.note && `. ${l.note}`}</span>
                          </span>
                          <span className="amount num">{randCents(amount)}</span>
                        </button>
                      </li>
                    );
                  })}
                  {g.id === 'loans' && interest > 0 && (
                    <li className="row">
                      <span className="grow">
                        <span className="name">Overdraft interest</span>
                        <span className="sub">Comes on top. It shrinks as the overdraft does.</span>
                      </span>
                      <span className="amount num">about {rand(interest)}</span>
                    </li>
                  )}
                </ul>
              </section>
            );
          })}
        </div>
        <div className="actions"><button className="button quiet" onClick={() => setOpen('new')}>Add a budget line</button></div>
        <p className="small soft" style={{ margin: '18px 0' }}>
          “Was” is what you really spent in the pay month up to {longDate(addDays(data.household.plan_from, -1))}.
        </p>
      </main>
      {open && <LineSheet line={open === 'new' ? undefined : open} month={month} onClose={() => setOpen(null)} />}
      {once && <OnceSheet cost={once === 'new' ? undefined : once} month={month} onClose={() => setOnce(null)} />}
    </>
  );
}

/* ---------- what does not come every month ---------- */

function OnceOff({ view, month, onOpen }: { view: Outlook; month: string; onOpen: (cost: OnceCost | 'new') => void }) {
  const { data } = useStore();
  const costs = onceCosts(data);
  const here = costs.filter((c) => c.rows.some((r) => r.month === month));
  const later = costs.filter((c) => !here.includes(c) && c.rows.some((r) => r.month > month));
  const sum = (rows: OnceCost['rows']) => rows.reduce((total, r) => total + r.amount, 0);
  const now = here.flatMap((c) => c.rows.filter((r) => r.month === month));

  const row = (c: OnceCost, facts: (string | false)[], amount: number) => {
    const inside = (
      <>
        <span className="grow">
          <span className="name">{c.line.name}</span>
          <span className="sub">{facts.filter(Boolean).join(', ')}{c.line.note && `. ${c.line.note}`}</span>
        </span>
        <span className="amount num">{randCents(amount)}</span>
      </>
    );
    // What is paid or behind you is only there to look back at.
    return <li key={c.line.id}>{c.rows.some((r) => r.month >= openFrom(view, c.line.id)) ? <button className="row" onClick={() => onOpen(c)}>{inside}</button> : <div className="row">{inside}</div>}</li>;
  };

  return (
    <section className="group">
      <div className="group-head"><h2>Once-off costs</h2><strong className="num">{rand(sum(now))}</strong></div>
      <p className="small soft">What does not come every month, like a car service, a licence or a burst tyre.</p>
      {here.length > 0 && (
        <ul className="rows">
          {here.map((c) => {
            const at = c.rows.findIndex((r) => r.month === month);
            const taken = takenFrom(data, [c.rows[at]]);
            return row(c, [c.line.account, c.rows.length > 1 && `part ${at + 1} of ${c.rows.length}`, month === view.month && openFrom(view, c.line.id) !== month && 'paid', ...POTS.map((p) => taken[p] > 0 && `${rand(taken[p])} from ${potName(data, p)}`)], c.rows[at].amount);
          })}
        </ul>
      )}
      {later.length > 0 && (
        <>
          <h3 className="day">Later</h3>
          <ul className="rows">
            {later.map((c) => {
              const rows = c.rows.filter((r) => r.month > month);
              const last = rows[rows.length - 1].month;
              return row(c, [c.line.account, rows.length > 1 ? `${longDate(rows[0].month)} to ${longDate(last)}` : longDate(last)], sum(rows));
            })}
          </ul>
        </>
      )}
      {month >= view.month && !view.old.length && <Room view={view} month={month} />}
      <button className="button quiet" style={{ margin: '12px 0 20px' }} onClick={() => onOpen('new')}>Add a once-off cost</button>
    </section>
  );
}

/** How much more can go wrong before a goal is missed. */
function Room({ view, month }: { view: Outlook; month: string }) {
  const { data } = useStore();
  const room = useMemo(() => roomFor(view, month), [view, month]);
  const goal = useMemo(() => (goalsOf(data, view).some((g) => g.late) ? 'another goal' : 'a goal'), [data, view]);
  if (room === null) return null;
  return (
    <p style={{ marginTop: 10 }}>
      {room < 50 ? `There is no room left before you miss ${goal}, so let wants or savings pay for a new cost.`
        : <>There is room for <b>{aboutRoom(room)}</b> more before you miss <a href="#/goals">{goal}</a>.</>}
    </p>
  );
}

/** Where the money goes that this month's budget leaves for the debts. */
function Share({ view, month, left }: { view: Outlook; month: string; left: number }) {
  const { data } = useStore();
  const step = stepIn(view, month);
  if (!step) {
    const free = freeFrom(data, view);
    return free && month >= free.month
      ? <p>Every debt is gone by then, so {rand(forDebts(data, month))} is free this month: {rand(left)} that is left after everything below, and the instalments. <a href="#/invest">See what you can do with it</a>.</p>
      : <p>After everything below, {rand(left)} is left for the debts.</p>;
  }
  const parts = [
    ...data.debts.map((d): [string, number] => (d.kind === 'overdraft' ? [`Off the ${d.name}`, step.overdraft.paid] : [`Extra on the ${d.name}`, step.debts[d.id]?.extra ?? 0])),
    ['Free to use', step.spare] as [string, number],
  ].filter(([, amount]) => amount >= 0.5);
  return (
    <>
      <p>After everything below, {rand(left)} is left. {parts.length > 0 && 'The plan puts it to work like this:'}</p>
      {parts.length > 0 && (
        <table className="sum">
          <tbody>{parts.map(([name, amount]) => <tr key={name}><th scope="row">{name}</th><td>{rand(amount)}</td></tr>)}</tbody>
        </table>
      )}
      <p className="small soft" style={{ marginTop: 10 }}>Tap a line to change it, and see what that does to every goal before you save.</p>
    </>
  );
}
