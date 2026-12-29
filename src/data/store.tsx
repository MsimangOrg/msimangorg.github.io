import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { addMonths, payMonthOf, today as todayNow } from '../lib/dates.ts';
import { hideAmounts } from '../lib/money.ts';
import { withEarlySalaries } from '../lib/month.ts';
import type { Data, Member } from '../lib/types.ts';
import type { Backend } from './backend.ts';
import { applyChange, type Change } from './changes.ts';
import { ASLEEP, NO_CONNECTION, unreachable } from './client.ts';

interface Store {
  data: Data;
  me: Member;
  today: string;
  /** Payments from this day on are in `data`. */
  since: string;
  /** Reads the payments from an earlier day on too. Answers false if that did not work. */
  goBackTo: (day: string) => Promise<boolean>;
  /** Shows the changes at once, then saves all of them. Answers false if that did not work, and then none is saved. */
  apply: (changes: Change | Change[], done?: string) => Promise<boolean>;
  /** Reads everything again, after something that does not go through `apply`. */
  reload: () => void;
  say: (text: string, problem?: boolean) => void;
  /** Whether amounts are hidden on this device. */
  hidden: boolean;
  setHidden: (yes: boolean) => void;
  backend: Backend;
}

const Context = createContext<Store | null>(null);
export function useStore(): Store {
  const store = useContext(Context);
  if (!store) throw new Error('useStore needs a StoreProvider around it');
  return store;
}

const offline = (error: unknown) => !navigator.onLine || (error instanceof Error && /fetch|network|load failed|time(d )?out/i.test(error.message));
/** The database says so when this device was signed out from another one. */
const notLetIn = (error: unknown) => (error as { code?: string }).code === '42501';
const HIDE = 'family-budget-hide';
const PAST_MONTHS = 3;
/** After this long the screen says what may be wrong, while it keeps trying. */
const PATIENCE = 7000;

export function StoreProvider({ backend, children }: { backend: Backend; children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [state, setState] = useState<'loading' | 'slow' | 'ready' | 'offline' | 'failed' | 'outsider'>('loading');
  const [today, setToday] = useState(todayNow);
  const [since, setSince] = useState(() => addMonths(payMonthOf(todayNow()), -PAST_MONTHS));
  /** The same, for the next time that everything is read. */
  const from = useRef(since);
  const [note, setNote] = useState<Note | null>(null);
  const [hidden, setHidden] = useState(() => localStorage.getItem(HIDE) === 'yes');
  const loadedAt = useRef(0);
  /** What was asked for last, and what is on the screen. An answer that comes too late does not go over a newer one. */
  const turns = useRef({ asked: 0, shown: 0 });
  const saving = useRef(0);
  /** What the database held when it was last read. */
  const truth = useRef<Data | null>(null);

  const say = useCallback((text: string, problem = false) => setNote({ text, problem }), []);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => setNote(null), note.problem ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [note]);

  const refresh = useCallback(async () => {
    const [turn, first] = [++turns.current.asked, from.current];
    const next = await backend.load(first);
    loadedAt.current = Date.now();
    setToday(todayNow());
    // Something was changed while this was loading. That save brings its own refresh.
    if (saving.current > 0 || turn < turns.current.shown) return;
    turns.current.shown = turn;
    truth.current = next;
    if (next) {
      setData(next);
      setSince(first);
    }
    setState(next?.members.some((m) => m.user_id === backend.me) ? 'ready' : 'outsider');
  }, [backend]);
  const goBackTo = useCallback(async (day: string) => {
    const month = payMonthOf(day);
    if (month < from.current) from.current = month;
    return refresh().then(() => true, () => false);
  }, [refresh]);

  const start = useCallback(() => {
    if (!navigator.onLine) setState((s) => (s === 'ready' ? s : 'offline'));
    refresh().catch((error) => setState((s) => (s === 'ready' ? s : offline(error) ? 'offline' : 'failed')));
  }, [refresh]);
  useEffect(() => {
    if (state !== 'loading') return;
    const timer = setTimeout(() => setState('slow'), PATIENCE);
    return () => clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    start();
    let timer: ReturnType<typeof setTimeout>;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(start, 700);
    };
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > 30_000) start();
    };
    const stop = backend.watch(soon);
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', start);
    return () => {
      clearTimeout(timer);
      stop();
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', start);
    };
  }, [backend, start]);

  const apply = useCallback(
    async (changes: Change | Change[], done?: string) => {
      const list = Array.isArray(changes) ? changes : [changes];
      setData((d) => d && list.reduce(applyChange, d));
      saving.current++;
      let worked = true;
      try {
        await backend.save(list);
        if (done) say(done);
      } catch (error) {
        worked = false;
        // Never leave something on the screen that was not saved.
        setData(truth.current);
        say(offline(error) ? `Not saved. ${NO_CONNECTION}` : notLetIn(error) ? 'Not saved, because this device was signed out.' : 'That was not saved. Try again in a moment.', true);
      }
      saving.current--;
      if (saving.current === 0) start();
      return worked;
    },
    [backend, say, start],
  );

  /** What every screen reads. What is saved stays as the database has it, in `data`. */
  const seen = useMemo(() => data && withEarlySalaries(data), [data]);
  const me = data?.members.find((m) => m.user_id === backend.me);
  const store = useMemo<Store | null>(
    () =>
      seen && me
        ? {
            data: seen, me, today, since, goBackTo, apply, reload: start, say, backend, hidden,
            setHidden: (yes) => {
              localStorage.setItem(HIDE, yes ? 'yes' : 'no');
              setHidden(yes);
            },
          }
        : null,
    [seen, me, today, since, goBackTo, apply, start, say, backend, hidden],
  );
  // Everything below writes its amounts with the same few functions, so they are told here.
  hideAmounts(hidden);

  if (!store) {
    const words = {
      loading: 'Getting your budget\u2026',
      ready: 'Getting your budget\u2026',
      slow: `This is taking long. Check your data or Wi-Fi. ${ASLEEP}`,
      offline: unreachable(),
      failed: `The budget could not be opened. ${ASLEEP}`,
      outsider: 'This login is not part of a family.',
    }[state];
    return (
      <div className="waiting" role="status">
        <p>{words}</p>
        {state !== 'loading' && state !== 'ready' && (
          <div className="actions">
            {state !== 'outsider' && <button className="button" onClick={() => { setState('loading'); start(); }}>Try again</button>}
            <button className="button quiet" onClick={() => void backend.signOut()}>Sign out</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <Context value={store}>
      {children}
      <Toast note={note} />
    </Context>
  );
}

interface Note {
  text: string;
  problem: boolean;
}
/** A short message at the top of the screen. */
function Toast({ note }: { note: Note | null }) {
  const ref = useRef<HTMLDivElement>(null);
  // It opens anew for every message, so that it lies over a form that is open too.
  useLayoutEffect(() => {
    ref.current?.togglePopover?.(false);
    if (note) ref.current?.togglePopover?.(true);
  }, [note]);
  return (
    <div ref={ref} popover="manual" className="toast-place" role="status" aria-live="polite">
      {note && <div className={note.problem ? 'toast problem' : 'toast'}>{note.text}</div>}
    </div>
  );
}
