import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../data/store.tsx';
import { dayOf, fullDate, timeOf, weekday } from '../lib/dates.ts';
import { entriesFrom, type Entry, type HistoryRow } from '../lib/history.ts';
import { accountName } from '../lib/labels.ts';
import { Icon, Sheet, type IconName } from '../ui/kit.tsx';

const ICONS: Record<HistoryRow['tbl'], IconName> = {
  txns: 'spending', balances: 'balance', lines: 'budget', month_lines: 'budget', debts: 'loans', investments: 'invest', investment_values: 'invest', rules: 'move', households: 'goals',
  members: 'device', safety: 'lock',
};

/** Everything that was changed, by whom, and a way to take it back. */
export function History() {
  const { data, me, today, backend } = useStore();
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('busy');
  const [open, setOpen] = useState<Entry | null>(null);
  const known = useRef<HistoryRow[]>([]);

  const read = useCallback(async (earlier: boolean) => {
    setState('busy');
    try {
      const old = known.current;
      const page = await backend.history(earlier ? old[old.length - 1]?.id : undefined);
      const newest = old[0]?.id ?? 0;
      const last = page.rows[page.rows.length - 1]?.id ?? 0;
      // What was read before stays, as long as there is no gap between it and what is new.
      const joined = earlier ? [...old, ...page.rows] : last <= newest && old.length ? [...page.rows, ...old.filter((r) => r.id < last)] : page.rows;
      if (earlier || joined === page.rows) setMore(page.more);
      known.current = joined;
      setRows(joined);
      setState('ready');
    } catch {
      setState('failed');
    }
  }, [backend]);
  // The budget is read again after every change on either phone, and then this list is too.
  useEffect(() => void read(false), [read, data]);

  const all = useMemo(() => entriesFrom(rows ?? [], data), [rows, data]);
  // The last one may go on in the part that is not here yet.
  const entries = more ? all.slice(0, -1) : all;
  const cut = more && all.length === 1;
  useEffect(() => {
    if (cut && state === 'ready') void read(true);
  }, [cut, state, read]);
  const days = [...new Set(entries.map((e) => dayOf(e.at)))];
  const who = (e: Entry) => {
    const other = data.members.find((m) => m.user_id === e.who);
    return e.who === me.user_id ? 'You' : other ? accountName(other.account) : 'Outside the app';
  };

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>History</h1><a className="round" href="#/settings" aria-label="Back to settings"><Icon name="close" /></a></div>
          <p className="hero-more" style={{ marginTop: 0 }}>Every change, and who made it. Tap one to see all of it or to undo it.</p>
        </div>
      </header>
      <main className="page narrow">
        {rows?.length === 0 && <p className="soft empty-note">Nothing has changed yet.</p>}
        {days.map((day) => (
          <section key={day}>
            <h2 className="day">{day === today ? 'Today' : `${weekday(day)} ${fullDate(day)}`}</h2>
            <ul className="rows">
              {entries.filter((e) => dayOf(e.at) === day).map((e) => (
                <li key={e.ids[0]}>
                  <button className={e.can === 'undone' ? 'row past' : 'row'} onClick={() => setOpen(e)}>
                    <Icon name={ICONS[e.about]} className="lead-icon" />
                    <span className="grow">
                      {e.short.map((words, i) => <span key={i} className="name">{words}</span>)}
                      <span className="sub">{who(e)}, {timeOf(e.at)}{e.undo ? ', by undoing' : ''}{e.can === 'undone' ? '. Undone since' : ''}</span>
                    </span>
                    <Icon name="next" size={20} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {state === 'failed' && <p className="bad empty-note" role="alert">The history could not be read. Check your connection.</p>}
        {state === 'busy' && !entries.length && <p className="soft empty-note" role="status">Looking it up…</p>}
        {(entries.length > 0 && more || state === 'failed') && <div className="actions"><button className="button quiet" disabled={state === 'busy'} onClick={() => void read(rows !== null && more)}>{state === 'failed' ? 'Try again' : 'Show earlier'}</button></div>}
      </main>
      {open && <EntryDetails entry={open} who={who(open)} onClose={() => setOpen(null)} />}
    </>
  );
}

const CHANGED = 'Something in it was changed again later, so undoing it would lose that. Undo the later change first, or correct it by hand.';

function EntryDetails({ entry, who, onClose }: { entry: Entry; who: string; onClose: () => void }) {
  const { backend, reload, say } = useStore();
  const [busy, setBusy] = useState(false);
  const undo = async () => {
    setBusy(true);
    try {
      await backend.undo(entry.ids);
      say(entry.undo ? 'It is back.' : 'Undone. Everything is as it was before.');
      reload();
      onClose();
    } catch (error) {
      say(error instanceof Error && error.message.includes('changed_since') ? 'Not undone. Something in it was changed again later.' : 'Not undone. Check your connection and try again.', true);
    }
    setBusy(false);
  };
  return (
    <Sheet title={entry.undo ? 'Undone' : 'What changed'} onClose={onClose}>
      <p className="soft">{who}, {fullDate(dayOf(entry.at))} at {timeOf(entry.at)}</p>
      <ul className="rows facts">{entry.facts.map((words, i) => <li key={i}>{words}</li>)}</ul>
      {entry.can === 'undone' && <p className="soft" style={{ marginTop: 14 }}>This was undone later.</p>}
      {entry.can === 'changed' && <p className="soft" style={{ marginTop: 14 }}>{CHANGED}</p>}
      <div className="actions">
        {entry.can === 'undo'
          ? <button className="button" disabled={busy} onClick={() => void undo()}>{busy ? 'One moment…' : entry.undo ? 'Put it back again' : 'Undo this'}</button>
          : <button className="button quiet" onClick={onClose}>Close</button>}
      </div>
    </Sheet>
  );
}
