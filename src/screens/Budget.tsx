import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { POTS, canChange, onceCosts, openFrom, potName, takenFrom, type OnceCost } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addDays, addMonths, daysWords, isPayMonth, longDate, monthName, monthSpan, shortDate } from '../lib/dates.ts';
import { goalsOf } from '../lib/goals.ts';
import { GROUPS, dueDate, lineName, shareWords } from '../lib/labels.ts';
import { rand, randCents } from '../lib/money.ts';
import { cameBefore, earlyMonth, earlyStarts, neededFor, txnsIn, usedOn, type EarlyMonth } from '../lib/month.ts';
import { OPENS_BEFORE, forDebts, freeFrom, isOpen, nextOpen, opensOn, outlook, roomFor, stepIn, type Outlook } from '../lib/outlook.ts';
import { OVERDRAFT_INTEREST, inBudget, monthTotals, overrideFor, plannedFor, shareOf, type MonthTotals } from '../lib/plan.ts';
import type { Group, Line } from '../lib/types.ts';
import { aboutRoom } from '../ui/effect.tsx';
import { LineSheet } from '../ui/forms.tsx';
import { GroupSheet } from '../ui/GroupSheet.tsx';
import { Icon, Meter } from '../ui/kit.tsx';
import { MonthPicker } from '../ui/MonthPicker.tsx';
import { OnceListSheet } from '../ui/OnceListSheet.tsx';
import { OnceSheet } from '../ui/OnceSheet.tsx';

/** `show` is a pay month for someone who has to look at that one. */
export function Budget({ show }: { show: string | null }) {
  const { data, today, since, goBackTo } = useStore();
  const view = useMemo(() => outlook(data, today), [data, today]);
  const [first, last] = [data.household.plan_from, addMonths(view.month, 24)];
  // It starts on the month that Now is about, so what changes here shows there.
  const [month, setMonth] = useState(show && isPayMonth(show) && show >= first && show <= last ? show : view.month);
  /** The month that someone chose to change before it has opened. Another month asks again. */
  const [ahead, setAhead] = useState<string | null>(null);
  // The first month is added up from the day its salaries came in. Months later those payments are only read when someone looks.
  const waits = month === first && neededFor(month) < since;
  const [failed, setFailed] = useState(false);
  const fetchOlder = () => {
    setFailed(false);
    void goBackTo(neededFor(first)).then((worked) => setFailed(!worked));
  };
  useEffect(() => {
    if (waits) fetchOlder();
  }, [waits]);
  // Until they are here, nothing in that month can be changed: a form would not know what came in already.
  const closed = waits || (!isOpen(view, month, today) && ahead !== month);
  const [open, setOpen] = useState<Line | null>(null);
  const [edit, setEdit] = useState<Group | null>(null);
  const [once, setOnce] = useState<OnceCost | 'new' | null>(null);
  const totals = monthTotals(data.lines, month, data.monthLines);
  /** The salaries of this month, when they came in before it began. */
  const early = useMemo(() => earlyMonth(data, month), [data, month]);
  /** The once-off costs that this line gave up money for in this month. */
  const givenTo = (l: Line) => data.monthLines.filter((m) => m.month === month && m.taken?.[l.id]).flatMap((m) => data.lines.filter((c) => c.id === m.line_id && !c.archived).map((c) => `${rand(m.taken![l.id])} goes to ${c.name}`));
  /** What really went out in a month that has begun, or came in. Null when its payments are not here. */
  const paid = useMemo(() => {
    if (month > view.month || neededFor(month) < since) return null;
    const used = usedOn(txnsIn(data, month, earlyStarts(data)));
    const before = cameBefore(data, month);
    return (grp: Group) => data.lines.reduce((sum, l) => sum + (l.grp === grp ? used.get(l.id) ?? 0 : 0), grp === 'income' ? before : 0);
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
          <MonthPicker month={month} now={view.month} onChange={setMonth} first={first} last={last} tag={(m) => (m < view.month ? '' : isOpen(view, m, today) ? 'Next month' : 'Not open yet')} />
          {waits ? (
            // Nobody can say what came in before those payments are here.
            <div className="accounts three">
              <div className="account"><span>Money in</span><strong className="num">…</strong></div>
              <div className="account"><span>Planned</span><strong className="num">{rand(totals.out)}</strong></div>
            </div>
          ) : early && early.usedBefore !== null && early.left !== null ? (
            // From the day the salaries came in, so the three add up.
            <div className="accounts three">
              <div className="account"><span>Money in</span><strong className="num">{rand(early.cameIn + early.toCome)}</strong></div>
              <div className="account"><span>Used and planned</span><strong className="num">{rand(early.usedBefore + early.planned)}</strong></div>
              <div className="account"><span>{early.left >= 0 ? 'Left over' : 'Short'}</span><strong className="num">{rand(Math.abs(early.left))}</strong></div>
            </div>
          ) : (
            <div className="accounts three">
              <div className="account"><span>Money in</span><strong className="num">{rand(totals.income)}</strong></div>
              <div className="account"><span>Planned</span><strong className="num">{rand(totals.out)}</strong></div>
              {!early && <div className="account"><span>{totals.left >= 0 ? 'Left over' : 'Short'}</span><strong className="num">{rand(Math.abs(totals.left))}</strong></div>}
            </div>
          )}
        </div>
      </header>
      <main className="page">
        <section className="section">
          <MonthNotice view={view} month={month} ahead={ahead === month} onGo={setMonth} onAhead={() => setAhead(month)} />
          {waits ? (
            <p role="status">
              {failed
                ? <>The payments from before {monthName(month, month)} could not be read, so this month cannot be added up or changed for now. Check your connection. <button className="link" onClick={fetchOlder}>Try again</button></>
                : `Getting the payments from before ${monthName(month, month)}…`}
            </p>
          ) : early ? (
            <CameEarly early={early} month={month} />
          ) : totals.income === 0 ? (
            <p>No salary lands in this month, because the last ones were paid early. The {rand(totals.out)} of this month comes out of what is in the accounts and the overdraft.</p>
          ) : totals.left < 0 ? (
            <p>More goes out than comes in this month, so the overdraft grows by {rand(-totals.left)}.</p>
          ) : (
            <WhatIsLeft view={view} month={month} totals={totals} />
          )}
          {!closed && <p className="small soft" style={{ marginTop: 10 }}>Tap Edit to change a part of the budget, or tap one item. Before you save, you see what it does to every goal.</p>}
        </section>
        {!waits && <div className="columns">
          <OnceOff view={view} month={month} totals={totals} paid={paidWords('once')} closed={closed} onOpen={setOnce} onEdit={() => setEdit('once')} />
          {GROUPS.filter((g) => g.id !== 'passthrough' && g.id !== 'once').map((g) => {
            const lines = data.lines.filter((l) => l.grp === g.id && l.slot !== OVERDRAFT_INTEREST && inBudget(l, month, data.monthLines));
            const total = lines.reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);
            return (
              <section key={g.id} className="group">
                <GroupHead name={g.name} total={total} totals={g.id === 'income' ? null : totals} paid={paidWords(g.id)}>
                  {!closed && <EditButton name={g.name} onClick={() => setEdit(g.id)} />}
                </GroupHead>
                {!lines.length && <p className="soft" style={{ paddingBottom: 12 }}>Nothing here in this month.{!closed && ' Tap Edit to add something.'}</p>}
                <ul className="rows">
                  {lines.map((l) => {
                    const amount = plannedFor(l, month, data.monthLines);
                    const special = !l.archived && overrideFor(l, month, data.monthLines) !== undefined && amount !== l.amount;
                    const due = dueDate(l, month);
                    const pay = early?.pays.find((p) => p.line.id === l.id);
                    const facts = [
                      l.account,
                      pay ? `came in on ${longDate(pay.on)}` : '',
                      l.grp !== 'income' && due ? `due ${shortDate(due)}` : '',
                      special ? [`normally ${rand(l.amount)}`, ...(amount < l.amount ? givenTo(l) : [])].join(', ') : l.last_actual !== null && Math.abs(l.last_actual - l.amount) >= 25 ? `was ${rand(l.last_actual)}` : '',
                    ].filter(Boolean);
                    const inside = (
                      <>
                        <span className="grow">
                          <span className="name">{lineName(l, data)}</span>
                          <span className="sub">{facts.join(', ')}{l.note && `. ${l.note}`}</span>
                        </span>
                        <span className="amount num">{randCents(amount)}</span>
                      </>
                    );
                    return <li key={l.id}>{closed ? <div className="row">{inside}</div> : <button className="row" onClick={() => setOpen(l)}>{inside}<Icon name="next" size={20} /></button>}</li>;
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
        </div>}
        {!waits && (
          <p className="small soft" style={{ margin: '18px 0' }}>
            “Was” is what you really spent in the pay month up to {longDate(addDays(data.household.plan_from, -1))}.
          </p>
        )}
      </main>
      {open && <LineSheet line={open} month={month} onClose={() => setOpen(null)} />}
      {edit === 'once' ? <OnceListSheet month={month} onClose={() => setEdit(null)} /> : edit && <GroupSheet group={edit} month={month} onClose={() => setEdit(null)} />}
      {once && <OnceSheet cost={once === 'new' ? undefined : once} month={month} onClose={() => setOnce(null)} />}
    </>
  );
}

/**
 * Which month this is, next to the one that Now is about. A later month opens by itself a few days before its payday.
 * Until then it is only there to look at, unless someone says they want to change it already.
 */
function MonthNotice({ view, month, ahead, onGo, onAhead }: { view: Outlook; month: string; ahead: boolean; onGo: (month: string) => void; onAhead: () => void }) {
  const { today } = useStore();
  const [name, now] = [monthName(month, month), monthName(view.month, view.month)];
  const back = <button className="button quiet" onClick={() => onGo(view.month)}>Back to {now}</button>;
  const stays = `Now and Spending stay on ${now} until then.`;
  if (month === view.month) {
    const next = nextOpen(view, today);
    if (!next) return null;
    return (
      <div className="notice first">
        <Icon name="budget" />
        <div className="grow">
          <b>{monthName(next, next)} is open.</b> It starts on {longDate(next)}, so you can set it up now.
          <div className="actions"><button className="button quiet" onClick={() => onGo(next)}>Go to {monthName(next, next)}</button></div>
        </div>
      </div>
    );
  }
  if (month < view.month) {
    return (
      <div className="notice first">
        <Icon name="history" />
        <div className="grow">
          <b>{name} is behind you.</b> A change for only {name} changes how you look back. A change from {name} on also counts in every month after it, so in {now} too.
          <div className="actions">{back}</div>
        </div>
      </div>
    );
  }
  if (isOpen(view, month, today)) {
    return (
      <div className="notice first">
        <Icon name="budget" />
        <div className="grow">
          <b>{name} is open, and starts on {longDate(month)}.</b> What you change here counts from that day. {stays}
          <div className="actions">{back}</div>
        </div>
      </div>
    );
  }
  if (ahead) {
    return (
      <div className="notice first">
        <Icon name="info" />
        <div className="grow">
          <b>You are changing {name} ahead of time.</b> It starts on {longDate(month)}. {stays}
          <div className="actions">{back}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="notice first">
      <Icon name="lock" />
      <div className="grow">
        <b>{name} is not open yet.</b> It opens by itself on {longDate(opensOn(month))}, {OPENS_BEFORE} days before it starts. Until then it is here to look at.
        <div className="actions">{back}<button className="button quiet" onClick={onAhead}>Change it already</button></div>
      </div>
    </div>
  );
}

/**
 * A month whose salaries came in before it began. Its budget only holds what is planned from its first day on,
 * so what was used before that day stands next to it, and the month adds up.
 */
function CameEarly({ early, month }: { early: EarlyMonth; month: string }) {
  const { pays, days, cameIn, toCome, usedBefore, planned, left } = early;
  const [on, start] = [daysWords(days), longDate(month)];
  const who = pays.length === 1 ? 'The salary' : pays.length === 2 ? 'Both salaries' : 'The salaries';
  if (usedBefore === null || left === null) {
    return <p>{who} for this month came in early, on {on}, and {pays.length === 1 ? 'is' : 'are'} part of what the accounts held on {start}. How much of {pays.length === 1 ? 'it' : 'them'} was used before that day, no bank balance here can tell. From {start}, {rand(planned)} is planned.</p>;
  }
  return (
    <>
      <p>{who} for this month came in early, on {on}. The budget below starts on {start}, so this is the whole month from the day {pays.length === 1 ? 'it' : 'they'} came in:</p>
      <table className="sum">
        <tbody>
          <tr><th scope="row">Came in on {on}</th><td>{rand(cameIn)}</td></tr>
          {toCome >= 0.5 && <tr><th scope="row">Also planned to come in</th><td>+{rand(toCome)}</td></tr>}
          <tr><th scope="row">Used before {start}</th><td>{rand(-usedBefore)}</td></tr>
          <tr><th scope="row">Planned from {start}</th><td>{rand(-planned)}</td></tr>
        </tbody>
        <tfoot><tr><th scope="row">{left >= 0 ? 'Left over' : 'Short'}</th><td><strong className={left < -0.5 ? 'bad' : undefined}>{rand(Math.abs(left))}</strong></td></tr></tfoot>
      </table>
      {left < -0.5 && <p style={{ marginTop: 10 }}>Short means that {rand(-left)} more goes out than came in. Overdraft interest comes on top.</p>}
      <p className="small soft" style={{ marginTop: 10 }}>
        What was used before {start} is what left each account from the day its salary came in until {longDate(addDays(month, -1))}, less anything else that came in. Whatever was paid in those days is left out of the budget below, so it is not counted twice: those items are at R0, or lower than normal. The payments are under Spending, when you choose those dates.
      </p>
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

function OnceOff({ view, month, totals, paid, closed, onOpen, onEdit }: { view: Outlook; month: string; totals: MonthTotals; paid: string; closed: boolean; onOpen: (cost: OnceCost | 'new') => void; onEdit: () => void }) {
  const { data } = useStore();
  const costs = onceCosts(data);
  const here = costs.filter((c) => c.rows.some((r) => r.month === month));
  const later = costs.filter((c) => !here.includes(c) && c.rows.some((r) => r.month > month));
  const sum = (rows: OnceCost['rows']) => rows.reduce((total, r) => total + r.amount, 0);
  const now = here.flatMap((c) => c.rows.filter((r) => r.month === month));

  const row = (c: OnceCost, facts: (string | false)[], amount: number) => {
    const opens = !closed && canChange(view, c);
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
        {!closed && costs.some((c) => canChange(view, c)) && <EditButton name="Once-off costs" onClick={onEdit} />}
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
      {closed ? <div style={{ height: 20 }} /> : <button className="button quiet" style={{ margin: '12px 0 20px' }} onClick={() => onOpen('new')}>Add a once-off cost</button>}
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
