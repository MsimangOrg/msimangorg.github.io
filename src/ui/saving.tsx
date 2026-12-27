import { useState, type FormEvent } from 'react';
import type { Change } from '../data/changes.ts';
import { LoginError } from '../data/login.ts';
import { useStore } from '../data/store.tsx';
import { Password } from './kit.tsx';

/* What every form that saves something shares. */

export const AMOUNT = 'Type an amount, like 250 or 99.90.';
export const DAY = 'Choose a day up to today.';

/** Saves, keeps the panel open if that did not work, and closes it (or does something else) if it did. */
export function useSave(onClose: () => void) {
  const { apply } = useStore();
  const [busy, setBusy] = useState(false);
  const save = async (changes: Change[], done: string, then = onClose) => {
    setBusy(true);
    const worked = await apply(changes, done);
    setBusy(false);
    if (worked) then();
  };
  return { busy, save };
}

export const submit = (action: () => void) => (e: FormEvent) => {
  e.preventDefault();
  action();
};

/** Runs one step of signing in, or of anything else about your login, and says in plain words what went wrong. */
export function useStep(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setWrong(null);
    try {
      await action();
    } catch (error) {
      if (!(error instanceof LoginError)) console.error(error);
      setWrong(error instanceof LoginError ? error.message : 'That did not work. Try again in a minute.');
    }
    setBusy(false);
  };
  return { busy, wrong: wrong && <p className="bad" role="alert" style={{ marginTop: 16 }}>{wrong}</p>, run, onSubmit: submit(() => void run()) };
}

/** The password of whoever is signed in. The hidden name tells the phone's own password keeper whose it is. */
export function OwnPassword({ label = 'Your password', value, onChange, first }: { label?: string; value: string; onChange: (v: string) => void; first?: boolean }) {
  const { me } = useStore();
  return (
    <>
      <input name="username" autoComplete="username" value={me.name} readOnly hidden />
      <Password label={label} value={value} onChange={onChange} first={first} />
    </>
  );
}
