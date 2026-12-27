import { useMemo, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { fullDate, weekday } from '../lib/dates.ts';
import { GROUPS, lineName } from '../lib/labels.ts';
import { rand, randCents } from '../lib/money.ts';
import { accountsOf, currentMonth, earlyStarts, txnsIn } from '../lib/month.ts';
import type { Txn } from '../lib/types.ts';
import { BalanceSheet } from '../ui/balance.tsx';
import { EntrySheet, PaymentSheet } from '../ui/forms.tsx';
import { MonthPicker } from '../ui/MonthPicker.tsx';
import { Updates } from '../ui/Updates.tsx';

/** Where a payment comes from that no bank statement has shown yet. */
const FROM = { typed: ', typed in', screenshot: ', from a screenshot', statement: ', pending' };

export function Spending({ show }: { show: string | null }) {
  const { data, today, since, showEarlier } = useStore();
  const starts = useMemo(() => earlyStarts(data), [data]);
  const now = currentMonth(today, accountsOf(data), starts);
  const [month, setMonth] = useState(now);
  const [filter, setFilter] = useState(show ?? 'all');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<Txn | 'new' | null>(null);
  const [update, setUpdate] = useState<string | null>(null);

  const lineById = useMemo(() => new Map(data.lines.map((l) => [l.id, l])), [data.lines]);
  const slotOf = (t: Txn) => (t.line_id ? lineById.get(t.line_id)?.slot : undefined);
  const inMonth = useMemo(() => txnsIn(data, month, starts), [data, month, starts]);
  const unsorted = inMonth.filter((t) => !t.line_id).length;
  const words = search.trim().toLowerCase();
  const shown = inMonth
    .filter((t) => (filter === 'all' ? true : filter === 'unsorted' ? !t.line_id : filter === 'passthrough' ? slotOf(t) === 'passthrough' : t.line_id === filter))
    .filter((t) => !words || t.what.toLowerCase().includes(words) || (t.line_id && lineById.get(t.line_id)?.name.toLowerCase().includes(words)))
    .sort((a, b) => b.on_date.localeCompare(a.on_date) || b.created_at.localeCompare(a.created_at));

  // Moving money between your own accounts, or passing it on for others, is neither spending nor income.
  const passed = shown.filter((t) => slotOf(t) === 'passthrough');
  const real = filter === 'passthrough' ? passed : shown.filter((t) => slotOf(t) !== 'transfer' && slotOf(t) !== 'passthrough');
  const total = (txns: Txn[], way: 1 | -1) => txns.reduce((sum, t) => sum + Math.max(0, way * t.amount), 0);
  const [out, income] = [total(real, -1), total(real, 1)];
  const days = [...new Set(shown.map((t) => t.on_date))];
  const line = lineById.get(filter);

  const pick = (m: string) => {
    if (m < since) showEarlier();
    setMonth(m);
  };

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Spending</h1></div>
          <MonthPicker month={month} onChange={pick} last={now} />
          <div className="accounts">
            <div className="account"><span>Money out</span><strong className="num">{rand(out)}</strong></div>
            <div className="account"><span>Money in</span><strong className="num">{rand(income)}</strong></div>
          </div>
        </div>
      </header>
      <main className="page narrow">
        {month === now && <Updates onUpdate={setUpdate} />}
        <div className="filters">
          <select aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">Everything</option>
            <option value="unsorted">Still needs a place ({unsorted})</option>
            <option value="passthrough">Money for others</option>
            {GROUPS.filter((g) => g.id !== 'passthrough').map((g) => (
              <optgroup key={g.id} label={g.name}>
                {data.lines.filter((l) => l.grp === g.id && !l.archived).map((l) => <option key={l.id} value={l.id}>{lineName(l, data)}</option>)}
              </optgroup>
            ))}
          </select>
          <input type="search" aria-label="Search" placeholder="Search a shop or name" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {passed.length > 0 && filter === 'all' && (
          <p className="small soft" style={{ marginTop: 12 }}>
            Money for others is not in these totals: {rand(total(passed, 1))} came in for them and {rand(total(passed, -1))} went out.
          </p>
        )}
        {line && <button className="link" onClick={() => setOpen('new')}>Add a payment for {line.name.toLowerCase()}</button>}
        {!shown.length && (
          <p className="soft empty-note">
            {words ? 'Nothing matches that search in this month.' : filter === 'unsorted' ? 'Every payment in this month has its place.' : 'Nothing recorded here in this month yet.'}
          </p>
        )}
        {days.map((day) => (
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
