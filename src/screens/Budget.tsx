import { useMemo, useState, type ReactNode } from 'react';
import { POTS, canChange, onceCosts, openFrom, potName, takenFrom, type OnceCost } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addDays, addMonths, longDate, monthSpan, shortDate } from '../lib/dates.ts';
import { goalsOf } from '../lib/goals.ts';
import { GROUPS, dueDate, lineName, shareWords } from '../lib/labels.ts';
import { rand, randCents } from '../lib/money.ts';
import { earlyStarts, neededFor, txnsIn, usedOn } from '../lib/month.ts';
import { forDebts, freeFrom, outlook, roomFor, stepIn, type Outlook } from '../lib/outlook.ts';
import { OVERDRAFT_INTEREST, inBudget, monthTotals, overrideFor, plannedFor, shareOf, type MonthTotals } from '../lib/plan.ts';
import type { Group, Line } from '../lib/types.ts';
import { aboutRoom } from '../ui/effect.tsx';
import { LineSheet } from '../ui/forms.tsx';
import { GroupSheet } from '../ui/GroupSheet.tsx';
import { Icon, Meter } from '../ui/kit.tsx';
import { MonthPicker } from '../ui/MonthPicker.tsx';
import { OnceListSheet } from '../ui/OnceListSheet.tsx';
import { OnceSheet } from '../ui/OnceSheet.tsx';

/** `show` is "now" for someone who has to look at this month. */
export function Budget({ show }: { show: string | null }) {
  const { data, today, since } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  // Most of the time people come here to look at a whole month, so start with the next full one if this one has no salary.
  const noIncome = monthTotals(data.lines, view.month, data.monthLines).income === 0;
  const [month, setMonth] = useState(noIncome && show !== 'now' ? view.from : view.month);
  const [open, setOpen] = useState<Line | null>(null);
  const [edit, setEdit] = useState<Group | null>(null);
  const [once, setOnce] = useState<OnceCost | 'new' | null>(null);
  const totals = monthTotals(data.lines, month, data.monthLines);
  /** The once-off costs that this line gave up money for in this month. */
  const givenTo = (l: Line) => data.monthLines.filter((m) => m.month === month && m.taken?.[l.id]).flatMap((m) => data.lines.filter((c) => c.id === m.line_id && !c.archived).map((c) => `${rand(m.taken![l.id])} goes to ${c.name}`));
  /** What really went out in a month that has begun, or came in. Null when its payments are not here. */
  const paid = useMemo(() => {
    if (month > view.month || neededFor(month) < since) return null;
    const used = usedOn(txnsIn(data, month, earlyStarts(data)));
    return (grp: Group) => data.lines.reduce((sum, l) => sum + (l.grp === grp ? used.get(l.id) ?? 0 : 0), 0);
  }, [data, month, view.month, since]);
  const paidWords = (grp: Group): string => {
    if (!paid) return '';
    const amount = Math.max(0, grp === 'income' ? paid(grp) : -paid(grp));
    return `${rand(amount)} ${grp === 'income' ? 'came in' : 'paid'}${month === view.month ? ' so far' : ''}`;
  };
  const interest = month === view.month ? view.status.interestToCome : (view.plan?.months.find((m) => m.month === month)?.overdraft.interest ?? 0);

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Budget</h1></div>
          <MonthPicker month={month} now={view.month} onChange={setMonth} first={data.household.plan_from} last={addMonths(view.month, 24)} />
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
            <WhatIsLeft view={view} month={month} totals={totals} />
          )}
          <p className="small soft" style={{ marginTop: 10 }}>Tap Edit to change a part of the budget, or tap one item. Before you save, you see what it does to every goal.</p>
        </section>
        <div className="columns">
          <OnceOff view={view} month={month} totals={totals} paid={paidWords('once')} onOpen={setOnce} onEdit={() => setEdit('once')} />
          {GROUPS.filter((g) => g.id !== 'passthrough' && g.id !== 'once').map((g) => {
            const lines = data.lines.filter((l) => l.grp === g.id && l.slot !== OVERDRAFT_INTEREST && inBudget(l, month, data.monthLines));
            const total = lines.reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
            return (
              <section key={g.id} className="group">
                <GroupHead name={g.name} total={total} totals={g.id === 'income' ? null : totals} paid={paidWords(g.id)}>
                  <EditButton name={g.name} onClick={() => setEdit(g.id)} />
                </GroupHead>
                {!lines.length && <p className="soft" style={{ paddingBottom: 12 }}>Nothing here in this month. Tap Edit to add something.</p>}
                <ul className="rows">
                  {lines.map((l) => {
                    const amount = plannedFor(l, month, data.monthLines);
                    const special = !l.archived && overrideFor(l, month, data.monthLines) !== undefined && amount !== l.amount;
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
                          <Icon name="next" size={20} />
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
        <p className="small soft" style={{ margin: '18px 0' }}>
          “Was” is what you really spent in the pay month up to {longDate(addDays(data.household.plan_from, -1))}.
        </p>
      </main>
      {open && <LineSheet line={open} month={month} onClose={() => setOpen(null)} />}
      {edit === 'once' ? <OnceListSheet month={month} onClose={() => setEdit(null)} /> : edit && <GroupSheet group={edit} month={month} onClose={() => setEdit(null)} />}
      {once && <OnceSheet cost={once === 'new' ? undefined : once} month={month} onClose={() => setOnce(null)} />}
    </>
  );
}

/** The name of a part of the budget, what it comes to, and how much of the whole month's budget that is. */
function GroupHead({ name, total, totals, paid, children }: {
  name: string;
  total: number;
  /** The whole month. Null for the money that comes in, which is what the rest is measured by. */
  totals: MonthTotals | null;
  /** What went out so far, in words. */
  paid: string;
  children?: ReactNode;
}) {
  const share = totals && shareOf(total, totals);
  const words = [share && shareWords(share), paid].filter(Boolean).join(', ');
  return (
    <header>
      <div className="group-head"><h2>{name}</h2><strong className="num">{rand(total)}</strong></div>
      {share && <Meter used={share.part} planned={1} label={`${name} takes ${shareWords(share)}`} />}
      {(words || children) && <div className="between share"><span>{words}</span>{children}</div>}
    </header>
  );
}

const EditButton = ({ name, onClick }: { name: string; onClick: () => void }) => <button className="link edit-link" aria-label={`Edit ${name}`} onClick={onClick}><Icon name="type" size={18} />Edit</button>;

/* ---------- what does not come every month ---------- */

function OnceOff({ view, month, totals, paid, onOpen, onEdit }: { view: Outlook; month: string; totals: MonthTotals; paid: string; onOpen: (cost: OnceCost | 'new') => void; onEdit: () => void }) {
  const { data } = useStore();
  const costs = onceCosts(data);
  const here = costs.filter((c) => c.rows.some((r) => r.month === month));
  const later = costs.filter((c) => !here.includes(c) && c.rows.some((r) => r.month > month));
  const sum = (rows: OnceCost['rows']) => rows.reduce((total, r) => total + r.amount, 0);
  const now = here.flatMap((c) => c.rows.filter((r) => r.month === month));

  const row = (c: OnceCost, facts: (string | false)[], amount: number) => {
    const opens = canChange(view, c);
    const inside = (
      <>
        <span className="grow">
          <span className="name">{c.line.name}</span>
          <span className="sub">{facts.filter(Boolean).join(', ')}{c.line.note && `. ${c.line.note}`}</span>
        </span>
        <span className="amount num">{randCents(amount)}</span>
        {opens && <Icon name="next" size={20} />}
      </>
    );
    return <li key={c.line.id}>{opens ? <button className="row" onClick={() => onOpen(c)}>{inside}</button> : <div className="row">{inside}</div>}</li>;
  };

  return (
    <section className="group">
      <GroupHead name="Once-off costs" total={sum(now)} totals={sum(now) > 0 ? totals : null} paid={sum(now) > 0 ? paid : ''}>
        {costs.some((c) => canChange(view, c)) && <EditButton name="Once-off costs" onClick={onEdit} />}
      </GroupHead>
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
              return row(c, [c.line.account, monthSpan(rows[0].month, last, month)], sum(rows));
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
      {room < 50 ? `There is no room left before you miss ${goal}, so take a new cost from miscellaneous or savings.`
        : <>There is room for <b>{aboutRoom(room)}</b> more before you miss <a href="#/goals">{goal}</a>.</>}
    </p>
  );
}

/** Where the money goes that this month's budget leaves for the debts. */
function WhatIsLeft({ view, month, totals }: { view: Outlook; month: string; totals: MonthTotals }) {
  const { data } = useStore();
  const { left } = totals;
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
      <p>After everything below, {rand(left)} is left, {shareWords(shareOf(left, totals)!)}. {parts.length > 0 && 'The plan puts it to work like this:'}</p>
      {parts.length > 0 && (
        <table className="sum">
          <tbody>{parts.map(([name, amount]) => <tr key={name}><th scope="row">{name}</th><td>{rand(amount)}</td></tr>)}</tbody>
        </table>
      )}
    </>
  );
}
