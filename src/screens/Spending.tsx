import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { OLDEST, fullDate, goodDate, monthName, weekday } from '../lib/dates.ts';
import { GROUPS, lineName } from '../lib/labels.ts';
import { rand, randCents } from '../lib/money.ts';
import { accountsOf, currentMonth, daysOf, earlyStarts, neededFor, txnsIn } from '../lib/month.ts';
import type { Txn } from '../lib/types.ts';
import { BalanceSheet } from '../ui/balance.tsx';
import { EntrySheet, PaymentSheet } from '../ui/forms.tsx';
import { MonthPicker } from '../ui/MonthPicker.tsx';
import { Updates } from '../ui/Updates.tsx';

/** Where a payment comes from that no bank statement has shown yet. */
const FROM = { typed: ', typed in', screenshot: ', from a screenshot', statement: ', pending' };

export function Spending({ show }: { show: string | null }) {
  const { data, today, since, goBackTo } = useStore();
  const starts = useMemo(() => earlyStarts(data), [data]);
  const accounts = accountsOf(data);
  const now = currentMonth(today, accounts, starts);
  const [month, setMonth] = useState(now);
  /** The days someone chose instead of a pay month, as they typed them. */
  const [own, setOwn] = useState<{ from: string; to: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState(show ?? 'all');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Txn | 'new' | null>(null);
  const [update, setUpdate] = useState<string | null>(null);

  const days = own ?? daysOf(month, accounts, starts, today);
  // The first day may have been typed after the last one. It is clear enough what is meant.
  const [first, last] = days.from <= days.to ? [days.from, days.to] : [days.to, days.from];
  const needed = own ? first : neededFor(month);
  /** Payments from longer ago are only read when someone looks for them. */
  const missing = needed < since;
  const fetchOlder = () => {
    setFailed(false);
    void goBackTo(needed).then((worked) => setFailed(!worked));
  };
  useEffect(() => {
    if (missing) fetchOlder();
  }, [missing, needed]);

  const lineById = useMemo(() => new Map(data.lines.map((l) => [l.id, l])), [data.lines]);
  const slotOf = (t: Txn) => (t.line_id ? lineById.get(t.line_id)?.slot : undefined);
  const there = useMemo(
    () => (own ? data.txns.filter((t) => t.on_date >= first && t.on_date <= last) : txnsIn(data, month, starts)),
    [data, month, starts, own, first, last],
  );
  const unsorted = there.filter((t) => !t.line_id).length;
  const words = search.trim().toLowerCase();
  const shown = there
    .filter((t) => (filter === 'all' ? true : filter === 'unsorted' ? !t.line_id : filter === 'passthrough' ? slotOf(t) === 'passthrough' : t.line_id === filter))
    .filter((t) => !words || t.what.toLowerCase().includes(words) || (t.line_id && lineById.get(t.line_id)?.name.toLowerCase().includes(words)))
    .sort((a, b) => b.on_date.localeCompare(a.on_date) || b.created_at.localeCompare(a.created_at));

  // Moving money between your own accounts, or passing it on for others, is neither spending nor income.
  const passed = shown.filter((t) => slotOf(t) === 'passthrough');
  const real = filter === 'passthrough' ? passed : shown.filter((t) => slotOf(t) !== 'transfer' && slotOf(t) !== 'passthrough');
  const total = (txns: Txn[], way: 1 | -1) => txns.reduce((sum, t) => sum + Math.max(0, way * t.amount), 0);
  const [out, income] = [total(real, -1), total(real, 1)];
  const line = lineById.get(filter);
  const when = own ? 'on these days' : 'in this month';
  /** What is not in the budget any more is only offered where there are payments for it. */
  const offered = (id: string) => id === filter || there.some((t) => t.line_id === id);

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Spending</h1></div>
          {own ? (
            <div className="months own"><p aria-live="polite"><strong>Your own dates</strong><button className="link" onClick={() => setOwn(null)}>Back to {monthName(month)}</button></p></div>
          ) : (
            <MonthPicker month={month} now={now} onChange={setMonth} last={now} />
          )}
          <div className="dates">
            <Day label="From" value={days.from} today={today} onChange={(from) => setOwn({ ...days, from })} />
            <Day label="To" value={days.to} today={today} onChange={(to) => setOwn({ ...days, to })} />
          </div>
          <div className="accounts">
            <div className="account"><span>Money out</span><strong className="num">{rand(out)}</strong></div>
            <div className="account"><span>Money in</span><strong className="num">{rand(income)}</strong></div>
          </div>
        </div>
      </header>
      <main className="page narrow">
        {month === now && !own && <Updates onUpdate={setUpdate} />}
        <div className="filters">
          <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">Everything</option>
            <option value="unsorted">Still needs a place ({unsorted})</option>
            <option value="passthrough">Money for others</option>
            {GROUPS.filter((g) => g.id !== 'passthrough').map((g) => (
              <optgroup key={g.id} label={g.name}>
                {data.lines.filter((l) => l.grp === g.id && (!l.archived || offered(l.id))).map((l) => <option key={l.id} value={l.id}>{lineName(l, data)}</option>)}
              </optgroup>
            ))}
          </select>
          <input type="search" aria-label="Search" placeholder="Search a shop or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {missing && (
          <p className="soft empty-note" role="status">
            {failed ? <>The payments from before {fullDate(since)} could not be read. Check your connection. <button className="link" onClick={fetchOlder}>Try again</button></> : 'Getting the older payments…'}
          </p>
        )}
        {passed.length > 0 && filter === 'all' && (
          <p className="small soft" style={{ marginTop: 12 }}>
            Money for others is not in these totals: {rand(total(passed, 1))} came in for them and {rand(total(passed, -1))} went out.
          </p>
        )}
        {line && !line.archived && <button className="link" onClick={() => setOpen('new')}>Add a payment for {line.name.toLowerCase()}</button>}
        {!shown.length && !missing && (
          <p className="soft empty-note">
            {words ? `Nothing matches that search ${when}.` : filter === 'unsorted' ? `Every payment ${when} has its place.` : own ? 'Nothing recorded here on these days.' : 'Nothing recorded here in this month yet.'}
          </p>
        )}
        {[...new Set(shown.map((t) => t.on_date))].map((day) => (
          <section key={day}>
            <h2 className="day">{day === today ? 'Today' : `${weekday(day)} ${fullDate(day)}`}</h2>
            <ul className="rows">
              {shown.filter((t) => t.on_date === day).map((t) => {
                const place = t.line_id ? lineById.get(t.line_id) : undefined;
                return (
                  <li key={t.id}>
                    <button className="row" onClick={() => setOpen(t)}>
                      <span className="grow">
                        <span className="name">{t.what}</span>
                        <span className="sub">
                          {place ? lineName(place, data) : <span className="warn">Needs a place</span>}, {t.account}{!t.confirmed && FROM[t.source]}
                        </span>
                      </span>
                      <span className="amount num">{t.amount > 0 && '+'}{randCents(t.amount)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </main>
      {open === 'new' && <PaymentSheet start={line && { line_id: line.id, account: line.account }} onClose={() => setOpen(null)} />}
      {open && open !== 'new' && <EntrySheet entry={open} title={open.what} onClose={() => setOpen(null)} />}
      {update && <BalanceSheet account={update} onClose={() => setUpdate(null)} />}
    </>
  );
}

/** One end of the days that are shown. Someone who types a year goes through dates that nobody means, so those wait. */
function Day({ label, value, today, onChange }: { label: string; value: string; today: string; onChange: (day: string) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <label>
      <span>{label}</span>
      <input
        type="date"
        value={typed ?? value}
        min={OLDEST}
        max={today}
        onChange={(e) => {
          const day = e.target.value;
          const good = goodDate(day, today);
          setTyped(good ? null : day);
          if (good) onChange(day);
        }}
        onBlur={() => setTyped(null)}
      />
    </label>
  );
}
