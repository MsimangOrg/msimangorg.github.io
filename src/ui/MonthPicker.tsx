import { addMonths, monthName, monthRange } from '../lib/dates.ts';
import { Icon } from './kit.tsx';

export function MonthPicker({ month, now, onChange, first, last }: {
  month: string;
  /** The pay month that is going on. */
  now: string;
  onChange: (m: string) => void;
  first?: string;
  last?: string;
}) {
  return (
    <div className="months">
      <button className="round" aria-label="Earlier month" disabled={first !== undefined && month <= first} onClick={() => onChange(addMonths(month, -1))}><Icon name="back" /></button>
      <p aria-live="polite"><strong>{monthName(month)}</strong><span>{month === now && 'This month, '}{monthRange(month)}</span></p>
      <button className="round" aria-label="Later month" disabled={last !== undefined && month >= last} onClick={() => onChange(addMonths(month, 1))}><Icon name="next" /></button>
    </div>
  );
}
