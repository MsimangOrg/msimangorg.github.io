import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

const PATHS = {
  now: 'M4 11.5 12 4l8 7.5M6.5 10v9.5h11V10M10 19.5v-5h4v5',
  budget: 'M5 5h14v14.5l-2.3-1.6-2.4 1.6-2.3-1.6-2.3 1.6-2.4-1.6L5 19.5zM8.5 9.5h7M8.5 13h7',
  plus: 'M12 5v14M5 12h14',
  loans: 'M4 5v14.5h16M8 9h3v3h3v3h3v4.5',
  goals: 'M6.5 20.5V4M6.5 4.8h11.5l-2.7 4 2.7 4H6.5',
  invest: 'M4 17l5.5-5.5 3.5 3.5L20 8M15 8h5v5',
  spending: 'M4 7.5h16v11H4zM4 11h16M7.5 15h3',
  gear: 'M10.1 5.78 10.48 2.93A9.2 9.2 0 0 1 13.52 2.93L13.9 5.78A6.5 6.5 0 0 1 16.43 7.25L19.1 6.15A9.2 9.2 0 0 1 20.62 8.78L18.33 10.54A6.5 6.5 0 0 1 18.33 13.46L20.62 15.22A9.2 9.2 0 0 1 19.1 17.85L16.43 16.75A6.5 6.5 0 0 1 13.9 18.22L13.52 21.07A9.2 9.2 0 0 1 10.48 21.07L10.1 18.22A6.5 6.5 0 0 1 7.57 16.75L4.9 17.85A9.2 9.2 0 0 1 3.38 15.22L5.67 13.46A6.5 6.5 0 0 1 5.67 10.54L3.38 8.78A9.2 9.2 0 0 1 4.9 6.15L7.57 7.25A6.5 6.5 0 0 1 10.1 5.78zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z',
  check: 'm5.5 12.5 4.2 4.2 8.8-9.4',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M14.5 5.5 8 12l6.5 6.5',
  next: 'M9.5 5.5 16 12l-6.5 6.5',
  warn: 'M12 4.5 21 19.5H3zM12 10v4.2M12 16.8v.1',
  info: 'M12 3.8a8.2 8.2 0 1 0 0 16.4 8.2 8.2 0 0 0 0-16.4zM12 11v5M12 7.9v.1',
  file: 'M6 3.5h8l4 4v13H6zM14 3.5v4h4M9 12.5h6M9 16h6',
  type: 'M4 20h16M14.8 4.7l3 3L9 16.5l-3.7.7.7-3.7z',
  balance: 'M12 4v15M7.5 19.5h9M5 7.5h14M5 7.5l-2.2 5.7h4.4zM19 7.5l-2.2 5.7h4.4z',
  once: 'M5 6.5h14v13H5zM5 10.5h14M9 4v4M15 4v4M11 13.7l1.6-1v4.6',
  move: 'M4 8.5h14M14.5 5 18 8.5 14.5 12M20 15.5H6M9.5 12 6 15.5 9.5 19',
  lock: 'M5.5 10.5h13V20h-13zM8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.2v2.3',
  'eye-off': 'M4.5 4.5l15 15M9.6 6.1A9.5 9.5 0 0 1 12 5.8c5.8 0 9.2 6.2 9.2 6.2a16 16 0 0 1-2.9 3.6M6.2 7.7A15.5 15.5 0 0 0 2.8 12S6.2 18.2 12 18.2a9 9 0 0 0 4-.9M10 10a2.8 2.8 0 0 0 4 4',
  history: 'M4.5 12a7.5 7.5 0 1 0 2.3-5.4L4.5 8.8M4.5 4.5v4.3h4.3M12 8v4.3l2.9 1.7',
  device: 'M7 3.5h10v17H7zM11 17.5h2',
  phone: 'M7.5 3.5h9v17h-9zM11 17.7h2M10 8h4M10 11h4',
  key: 'M15.5 4.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12.3 12.2 4.5 20M7 17.5l2 2M9.5 15l1.8 1.8',
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 24, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg className={`icon ${className}`.trim()} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A panel that slides up from the bottom of a phone, or sits in the middle of a computer screen. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    // Without a field to type in, the title gets the attention, not the close button.
    (dialog.querySelector<HTMLElement>('[data-first]') ?? dialog.querySelector('h2'))?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="sheet-in">
        <header>
          <h2 id={id} tabIndex={-1}>{title}</h2>
          <button className="round" onClick={onClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Field({ label, hint, bad, children }: { label: string; hint?: ReactNode; bad?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {bad ? <small className="bad" role="alert">{bad}</small> : hint && <small>{hint}</small>}
    </label>
  );
}

export function Password({ label, value, onChange, fresh = 0, first }: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** The fewest characters, for a password that is being chosen now. */
  fresh?: number;
  first?: boolean;
}) {
  const [seen, setSeen] = useState(false);
  return (
    <Field label={label} hint={fresh ? `At least ${fresh} characters. Three or four words that do not belong together work well.` : undefined}>
      <span className="password">
        <input type={seen ? 'text' : 'password'} name={fresh ? 'new-password' : 'password'} required minLength={fresh || undefined} maxLength={72} autoComplete={fresh ? 'new-password' : 'current-password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} data-first={first || undefined} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" aria-label="Show the password" aria-pressed={seen} onClick={() => setSeen(!seen)}>{seen ? 'Hide' : 'Show'}</button>
      </span>
    </Field>
  );
}

/** The six digits from an authenticator app. */
export function SixDigits({ label, value, onChange, first }: { label: string; value: string; onChange: (v: string) => void; first?: boolean }) {
  return (
    <Field label={label}>
      <input className="digits" name="code" required inputMode="numeric" pattern="\s*(\d\s*){6}" title="Six digits" maxLength={9} autoComplete="one-time-code" autoFocus={first} data-first={first || undefined} value={value} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}

/** A rand amount. It stays text while someone types, so nothing jumps around. */
export function MoneyInput({ value, onChange, label, first, minus }: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  /** Shows a minus in front, for an amount below zero that was typed without one. */
  minus?: boolean;
  /** Gets the cursor when its panel opens. */
  first?: boolean;
}) {
  return (
    <span className="money">
      {minus ? '\u2212R' : 'R'}
      <input inputMode="decimal" autoComplete="off" value={value} aria-label={label} data-first={first || undefined} onChange={(e) => onChange(e.target.value)} onFocus={(e) => e.target.select()} />
    </span>
  );
}

export function Choice<T extends string>({ label, value, options, onChange, unseen = false, required }: {
  label: string;
  value: T | '';
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  /** Keeps the label for screen readers only. */
  unseen?: boolean;
  required?: boolean;
}) {
  const name = useId();
  return (
    <fieldset className="field">
      <legend className={unseen ? 'unseen' : undefined}>{label}</legend>
      <div className="choice">
        {options.map((o) => (
          <label key={o.value}>
            <input type="radio" name={name} required={required} checked={value === o.value} disabled={o.disabled} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Meter({ used, planned, label }: { used: number; planned: number; label: string }) {
  const over = used > planned + 0.5;
  const share = planned > 0 ? Math.min(1, Math.max(0, used / planned)) : used > 0 ? 1 : 0;
  return (
    <div className={over ? 'meter over' : 'meter'} role="img" aria-label={label}>
      <i style={{ width: `${share * 100}%` }} />
    </div>
  );
}

/** Asks once more before removing something. */
export function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button type="button" className="button danger" onClick={() => (sure ? onRemove() : setSure(true))} onBlur={() => setSure(false)}>
      {sure ? 'Tap again to remove' : label}
    </button>
  );
}
