import { useState } from 'react';
import { applyChange, blankLine, dropLine, newId, saveLine, type Change, type Span } from '../data/changes.ts';
import { useStore } from '../data/store.tsx';
import { monthName, shortDate } from '../lib/dates.ts';
import { GROUPS, dueDate, lineName, shareWords } from '../lib/labels.ts';
import { asTyped, parseMoney, rand } from '../lib/money.ts';
import { accountsOf } from '../lib/month.ts';
import { OVERDRAFT_INTEREST, inBudget, monthTotals, overrideFor, plannedFor, shareOf } from '../lib/plan.ts';
import type { Data, Group, Line } from '../lib/types.ts';
import { Effect } from './effect.tsx';
import { FIXED, IntoSelect, SpanChoice } from './forms.tsx';
import { Choice, Icon, MoneyInput, Sheet } from './kit.tsx';
import { AMOUNT, submit, useSave } from './saving.tsx';

/** What someone changed about one item. What is not in here is as it was. */
interface Typed {
  name?: string;
  amount?: string;
  account?: string;
  into?: string | null;
  gone?: boolean;
}

const linesOf = (data: Data, group: Group, month: string) => data.lines.filter((l) => l.grp === group && l.slot !== OVERDRAFT_INTEREST && inBudget(l, month, data.monthLines));
const totalOf = (data: Data, group: Group, month: string) => linesOf(data, group, month).reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);

/** One part of the budget with all its items in one form: what they cost, what they are called, new ones and ones that go. */
export function GroupSheet({ group, month, onClose }: { group: Group; month: string; onClose: () => void }) {
  const { data, me } = useStore();
  const { busy, save } = useSave(onClose);
  const here = linesOf(data, group, month);
  const ownAmount = (line: Line) => {
    const own = overrideFor(line, month, data.monthLines);
    return own && (line.archived || own.amount !== line.amount) ? own.amount : null;
  };
  // Where this month has its own amounts, a change is probably meant for this month too.
  const [span, setSpan] = useState<Span>(here.some((l) => ownAmount(l) !== null) ? 'month' : 'every');
  const [typed, setTyped] = useState<Record<string, Typed>>({});
  const [added, setAdded] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const change = (id: string, patch: Typed) => setTyped((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const name = monthName(month, month);
  const title = GROUPS.find((g) => g.id === group)!.name;

  // While they are being saved, the new ones are already among the others.
  const fresh = added.filter((id) => !data.lines.some((l) => l.id === id)).map((id, i): Line => {
    const line = blankLine(data, id, group, me.account);
    return { ...line, sort: line.sort + i };
  });
  const items = [...here, ...fresh].map((line) => {
    const t = typed[line.id] ?? {};
    const isNew = fresh.includes(line);
    const was = span === 'month' || line.archived ? plannedFor(line, month, data.monthLines) : line.amount;
    const text = t.amount ?? (isNew ? '' : asTyped(was));
    const size = parseMoney(text);
    const next: Line = { ...line, name: (t.name ?? line.name).trim(), account: t.account ?? line.account, investment_id: t.into !== undefined ? t.into : line.investment_id };
    // A new one that nobody filled in is not an item yet.
    const empty = isNew && !next.name && !text.trim();
    // With nothing for its only month, a new one would be in no month at all.
    const sizeOk = size !== null && size >= 0 && !(isNew && span === 'month' && size === 0);
    const renamed = next.name !== line.name || next.account !== line.account || next.investment_id !== line.investment_id;
    const changes: Change[] =
      t.gone ? dropLine(data, line, month, span)
      : empty || !next.name || !sizeOk ? []
      : isNew || size !== was ? saveLine(data, next, size, month, span)
      : renamed ? [{ do: 'save-line', line: next }] : [];
    return { line, next, isNew, text, name: t.name ?? line.name, gone: t.gone ?? false, changes, bad: empty || t.gone ? null : !next.name ? 'Give it a name.' : sizeOk ? null : AMOUNT };
  });
  const changes = items.flatMap((i) => i.changes);
  const after = changes.reduce(applyChange, data);
  const [was, total] = [totalOf(data, group, month), totalOf(after, group, month)];
  const share = group === 'income' ? null : shareOf(total, monthTotals(after.lines, month, after.monthLines));

  const onSave = () => {
    setTried(true);
    const wrong = items.find((i) => i.bad);
    if (wrong) return setOpen(wrong.line.id);
    if (!changes.length) return onClose();
    void save(changes, 'Budget changed.');
  };

  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={submit(onSave)}>
        <SpanChoice value={span} onChange={setSpan} month={month} />
        <ul className="rows edit">
          {items.map(({ line, next, isNew, text, name: called, gone, bad }) => {
            const own = ownAmount(line);
            const due = group === 'income' ? null : dueDate(line, month);
            const facts = [next.account, due && `due ${shortDate(due)}`, !line.archived && own !== null && (span === 'month' ? `normally ${rand(line.amount)}` : `${rand(own)} in ${name} only`)];
            const shown = next.name === line.name ? lineName(line, data) : next.name;
            if (gone) {
              return (
                <li key={line.id} className="item">
                  <div className="edit-row">
                    <span className="grow"><span className="name past">{shown}</span><span className="sub">{span === 'month' ? `Not in ${name}` : `Goes out from ${name} on`}</span></span>
                    <button type="button" className="link" onClick={() => change(line.id, { gone: false })}>Put it back</button>
                  </div>
                </li>
              );
            }
            return (
              <li key={line.id} className="item">
                <div className="edit-row">
                  {open === line.id ? (
                    <input className="grow" aria-label="Name" placeholder="Name" value={called} maxLength={60} autoFocus={isNew} onChange={(e) => change(line.id, { name: e.target.value })} />
                  ) : (
                    <button type="button" className="grow rename" aria-label={`Change ${shown || 'the new item'}`} onClick={() => setOpen(line.id)}>
                      <span className="name">{shown || 'New item'}<Icon name="type" size={16} /></span>
                      <span className="sub">{facts.filter(Boolean).join(', ')}</span>
                    </button>
                  )}
                  <MoneyInput label={`Amount for ${shown || 'the new item'}`} value={text} onChange={(amount) => change(line.id, { amount })} />
                </div>
                {tried && bad && <p className="small bad" role="alert">{bad}</p>}
                {open === line.id && (
                  <div className="item-edit">
                    <Choice label="Account" value={next.account} onChange={(account) => change(line.id, { account })} options={accountsOf(data).map((a) => ({ value: a, label: a }))} />
                    {group === 'saving' && <IntoSelect value={next.investment_id} was={line.investment_id} onChange={(into) => change(line.id, { into })} />}
                    {!FIXED.has(line.slot) && line.debt_id === null && (
                      <button type="button" className="link bad" onClick={() => (isNew ? setAdded(added.filter((id) => id !== line.id)) : change(line.id, { gone: true }))}>
                        {isNew ? 'Take it away again' : span === 'month' ? `Leave it out of ${name}` : `Take it out from ${name} on`}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {group === 'loans' ? (
          <p className="small soft" style={{ margin: '10px 0' }}>These are the instalments. What is owed, extra payments and new loans are under <a href="#/loans">Loans</a>.</p>
        ) : (
          <button
            type="button"
            className="link add"
            onClick={() => {
              const id = newId();
              setAdded([...added, id]);
              setOpen(id);
            }}
          >
            <Icon name="plus" size={20} />Add an item
          </button>
        )}
        <div className="between total" role="status">
          <span><b>Together in {name}</b><small>{[share && shareWords(share), total !== was && `it was ${rand(was)}`].filter(Boolean).join(', ')}</small></span>
          <strong className="num">{rand(total)}</strong>
        </div>
        {changes.length > 0 && <Effect changes={changes} month={month} />}
        <div className="actions"><button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Sheet>
  );
}
