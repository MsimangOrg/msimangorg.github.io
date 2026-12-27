import { useState, type ReactNode } from 'react';
import { blankLine, newId } from '../data/changes.ts';
import { useStore } from '../data/store.tsx';
import { monthName } from '../lib/dates.ts';
import { rand } from '../lib/money.ts';
import type { Group, Line } from '../lib/types.ts';
import { Icon, MoneyInput } from './kit.tsx';

/* The forms behind Edit on the Budget tab: all items of one part of the budget, changed and saved together. */

/** What someone changed about one item. What is not in here is as it was. */
export interface Typed {
  name?: string;
  amount?: string;
  account?: string;
  gone?: boolean;
}

/** What is typed so far, the items that are new, and the one that is open. */
export function useItems<T extends Typed>(group: Group) {
  const { data, me } = useStore();
  const [typed, setTyped] = useState<Record<string, T>>({});
  const [added, setAdded] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  return {
    typed,
    open,
    setOpen,
    // While they are being saved, the new ones are already among the others.
    fresh: added.filter((id) => !data.lines.some((l) => l.id === id)).map((id, i): Line => {
      const line = blankLine(data, id, group, me.account);
      return { ...line, sort: line.sort + i };
    }),
    change: (id: string, patch: T) => setTyped((all) => ({ ...all, [id]: { ...all[id], ...patch } })),
    add: () => {
      const id = newId();
      setAdded([...added, id]);
      setOpen(id);
    },
    takeAway: (id: string) => setAdded(added.filter((x) => x !== id)),
  };
}

/** One item: its name and what it costs, and everything else about it once someone taps the name. */
export function ItemRow({ shown, name, facts, amount, isNew, open, gone, bad, below, onOpen, onChange, children }: {
  /** What it is called in the list. */
  shown: string;
  /** What stands in the field for its name. */
  name: string;
  facts: string;
  amount: string;
  isNew: boolean;
  open: boolean;
  /** In words, when it goes out of the budget. */
  gone: string | null;
  bad: string | null;
  /** What there is always to change, not only when it is open. */
  below?: ReactNode;
  onOpen: () => void;
  onChange: (patch: Typed) => void;
  children: ReactNode;
}) {
  if (gone) {
    return (
      <li className="item">
        <div className="edit-row">
          <span className="grow"><span className="name past">{shown}</span><span className="sub">{gone}</span></span>
          <button type="button" className="link" onClick={() => onChange({ gone: false })}>Put it back</button>
        </div>
      </li>
    );
  }
  return (
    <li className="item">
      <div className="edit-row">
        {open ? (
          <input className="grow" aria-label="Name" placeholder="Name" value={name} maxLength={60} autoFocus={isNew} onChange={(e) => onChange({ name: e.target.value })} />
        ) : (
          <button type="button" className="grow rename" aria-label={`Change ${shown || 'the new item'}`} onClick={onOpen}>
            <span className="name">{shown || 'New item'}<Icon name="type" size={16} /></span>
            <span className="sub">{facts}</span>
          </button>
        )}
        <MoneyInput label={`Amount for ${shown || 'the new item'}`} value={amount} onChange={(v) => onChange({ amount: v })} />
      </div>
      {below}
      {bad && <p className="small bad" role="alert">{bad}</p>}
      {open && <div className="item-edit">{children}</div>}
    </li>
  );
}

export const AddItem = ({ onClick }: { onClick: () => void }) => <button type="button" className="link add" onClick={onClick}><Icon name="plus" size={20} />Add an item</button>;

/** What all the items come to in one month, and what comes after it when that matters. */
export function Together({ month, total, words, later = 0 }: { month: string; total: number; words: (string | false | null)[]; later?: number }) {
  return (
    <div className="between total" role="status">
      <span>
        <b>Together in {monthName(month, month)}</b>
        <small>{words.filter(Boolean).join(', ')}</small>
        {later > 0 && <small>{rand(later)} more in the months after</small>}
      </span>
      <strong className="num">{rand(total)}</strong>
    </div>
  );
}
