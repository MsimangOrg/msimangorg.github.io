import { Component, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabaseBackend, type Backend } from './data/backend.ts';
import { lastSignedIn, watchLogin, type Who } from './data/client.ts';
import { StoreProvider } from './data/store.tsx';
import { Add } from './screens/Add.tsx';
import { Budget } from './screens/Budget.tsx';
import { CodeDoor, Door } from './screens/Door.tsx';
import { Goals } from './screens/Goals.tsx';
import { History } from './screens/History.tsx';
import { Invest } from './screens/Invest.tsx';
import { Loans } from './screens/Loans.tsx';
import { Now } from './screens/Now.tsx';
import { Security } from './screens/Security.tsx';
import { Settings } from './screens/Settings.tsx';
import { Spending } from './screens/Spending.tsx';
import { Icon, type IconName } from './ui/kit.tsx';
import { LockProvider } from './ui/Lock.tsx';

const TABS: { place: string; name: string; icon: IconName }[] = [
  { place: 'now', name: 'Now', icon: 'now' },
  { place: 'budget', name: 'Budget', icon: 'budget' },
  { place: 'spending', name: 'Spending', icon: 'spending' },
  { place: 'add', name: 'Update', icon: 'plus' },
  { place: 'loans', name: 'Loans', icon: 'loans' },
  { place: 'goals', name: 'Goals', icon: 'goals' },
  { place: 'invest', name: 'Invest', icon: 'invest' },
];
const PLACES = [...TABS.map((t) => t.place), 'settings', 'security', 'history'];

function whereNow() {
  const [place, query] = location.hash.replace(/^#\/?/, '').split('?');
  return { place, show: new URLSearchParams(query).get('show') };
}

/** When one screen cannot be drawn, the others go on. The history can undo whatever caused it. */
class Screen extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="page narrow">
        <section className="section" role="alert">
          <h1>This screen could not be shown</h1>
          <p className="soft" style={{ marginTop: 8 }}>Nothing is lost. If it happened after something was changed, open the history and undo that.</p>
          <div className="actions"><a className="button quiet" href="#/history">History</a><button className="button" onClick={() => location.reload()}>Try again</button></div>
        </section>
      </main>
    );
  }
}

function Frame() {
  const [where, setWhere] = useState(whereNow);
  useEffect(() => {
    const moved = () => {
      setWhere(whereNow());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', moved);
    return () => window.removeEventListener('hashchange', moved);
  }, []);
  const place = PLACES.includes(where.place) ? where.place : 'now';
  return (
    <div className="app">
      <Screen key={place}>
        {place === 'now' && <Now />}
        {place === 'budget' && <Budget key={where.show} show={where.show} />}
        {place === 'spending' && <Spending key={where.show} show={where.show} />}
        {place === 'add' && <Add />}
        {place === 'loans' && <Loans />}
        {place === 'goals' && <Goals />}
        {place === 'invest' && <Invest />}
        {place === 'settings' && <Settings />}
        {place === 'security' && <Security show={where.show} />}
        {place === 'history' && <History />}
      </Screen>
      <nav className="tabs" aria-label="Screens">
        {TABS.map((t) => (
          <a key={t.place} href={`#/${t.place}`} className={t.place === 'add' ? 'add' : undefined} aria-current={place === t.place ? 'page' : undefined}>
            <Icon name={t.icon} />
            {t.name}
          </a>
        ))}
      </nav>
    </div>
  );
}

const same = (a: Who | null | undefined, b: Who | null) => a === b || (!!a && !!b && a.id === b.id && a.code === b.code);

export function App({ backend }: { backend?: Backend }) {
  const [who, setWho] = useState<Who | null | undefined>(() => (backend ? { id: backend.me, code: false } : (lastSignedIn() ?? undefined)));
  /** Why someone is at the sign-in screen who did not go there. */
  const [words, setWords] = useState('');
  useEffect(() => {
    if (backend) return;
    return watchLogin((now, why) => {
      if (why !== undefined) setWords(why);
      setWho((before) => (same(before, now) ? before : now));
    });
  }, [backend]);
  const me = who?.id;
  const own = useMemo(() => backend ?? (me ? supabaseBackend(me) : null), [backend, me]);
  const leave = useCallback((why?: string) => void own?.signOut(why), [own]);
  if (who === undefined) return null;
  if (!who || !own) return <Door words={words} />;
  if (who.code) return <CodeDoor />;
  return (
    <LockProvider key={own.me} onLeave={leave}>
      <StoreProvider backend={own}><Frame /></StoreProvider>
    </LockProvider>
  );
}
