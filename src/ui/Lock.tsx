import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { canCheck, isOwner, makeKey, noLongerUsed, onIdle, readLock, saveLock, unused, used, type LockSettings } from '../data/lock.ts';
import { plural } from '../lib/labels.ts';
import { Icon } from './kit.tsx';

interface Lock {
  /** Whether this device can check who is holding it. */
  can: boolean;
  settings: LockSettings;
  /** What happens after how many minutes without use. */
  idle: ReturnType<typeof onIdle>;
  /** Asks the phone to look once more, before something that matters. Always true without a lock. */
  ask: () => Promise<boolean>;
  turnOn: (name: string) => Promise<boolean>;
  change: (settings: Partial<LockSettings>) => void;
}
const Context = createContext<Lock | null>(null);
export function useLock(): Lock {
  const lock = useContext(Context);
  if (!lock) throw new Error('useLock needs a LockProvider around it');
  return lock;
}

export const minutes = (n: number): string => (n === 60 ? 'an hour' : plural(n, 'minute'));

/** Keeps the budget behind the phone's own lock when nobody has used the app for a while. */
export function LockProvider({ onLeave, children }: { onLeave: (words?: string) => void; children: ReactNode }) {
  const [can, setCan] = useState<boolean | null>(null);
  const [settings, setSettings] = useState(readLock);
  const [locked, setLocked] = useState(false);
  /** Nothing is even loaded before the phone has seen its owner. */
  const [opened, setOpened] = useState(false);
  const idle = useMemo(() => onIdle(settings, can ?? true), [settings, can]);

  useEffect(() => {
    void canCheck().then(setCan);
  }, []);

  useEffect(() => {
    if (can === null) return;
    const { does, after } = idle;
    /** Answers true when it was left alone too long. */
    const late = (): boolean => {
      if (does === 'nothing' || unused() < after) return false;
      if (does === 'lock') {
        noLongerUsed();
        setLocked(true);
      } else onLeave(`You were signed out, because nobody used the app for ${minutes(after)}.`);
      return true;
    };
    if (!late()) setOpened(true);

    let last = 0;
    const busy = () => {
      if (Date.now() - last < 3000 || late()) return;
      last = Date.now();
      used();
    };
    const seen = () => {
      const away = document.visibilityState === 'hidden';
      // After too long it stays empty until the lock lies over it.
      if (!away && late()) return;
      // Phones show the last picture of an app when you switch between apps. That picture is empty too.
      if (does === 'lock') document.documentElement.classList.toggle('away', away);
    };
    const timer = setInterval(late, 10_000);
    const signs = ['pointerdown', 'keydown', 'scroll'] as const;
    for (const sign of signs) document.addEventListener(sign, busy, { capture: true, passive: true });
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(timer);
      for (const sign of signs) document.removeEventListener(sign, busy, { capture: true });
      document.removeEventListener('visibilitychange', seen);
      document.documentElement.classList.remove('away');
    };
  }, [can, idle, onLeave]);

  const change = (patch: Partial<LockSettings>) => {
    const next = { ...settings, ...patch };
    saveLock(next);
    setSettings(next);
  };
  const ask = async () => !settings.key || isOwner(settings.key);
  const lock: Lock = {
    can: can ?? false,
    settings,
    idle,
    ask,
    turnOn: async (name) => {
      const key = await makeKey(name);
      if (key) change({ key, after: settings.after || 5, not: false });
      return key !== null;
    },
    change,
  };
  return (
    <Context value={lock}>
      {locked && (
        <Locked
          onOpen={async () => {
            if (!(await ask())) return false;
            used();
            setLocked(false);
            setOpened(true);
            return true;
          }}
          onLeave={() => {
            // The login goes first. Only then may the lock go, so nobody finds the budget without it.
            onLeave();
            change({ key: null });
          }}
        />
      )}
      {opened && children}
    </Context>
  );
}

/** Lies over everything, so a form that was half filled in is still there afterwards. */
function Locked({ onOpen, onLeave }: { onOpen: () => Promise<boolean>; onLeave: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const before = document.activeElement;
    dialog.showModal();
    document.documentElement.classList.add('locked');
    return () => {
      document.documentElement.classList.remove('locked', 'away');
      dialog.close();
      if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="lock"
      aria-labelledby="locked"
      onCancel={(e) => e.preventDefault()}
      // A browser may close it all the same, when someone keeps pressing Escape or Back.
      onClose={() => ref.current?.isConnected && !ref.current.open && ref.current.showModal()}
    >
      <Icon name="lock" size={44} />
      <h1 id="locked">Locked</h1>
      <p>{failed ? 'That did not work. Try once more, or sign in again.' : 'Nobody used the app for a while.'}</p>
      <button className="button" autoFocus onClick={() => void onOpen().then((worked) => setFailed(!worked))}>Unlock</button>
      <button className="link" onClick={onLeave}>Sign in again instead</button>
    </dialog>,
    document.body,
  );
}
