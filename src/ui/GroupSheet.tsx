import { useState } from 'react';
import { applyChange, dropLine, saveLine, type Change, type Span } from '../data/changes.ts';
import { useStore } from '../data/store.tsx';
import { monthName, shortDate } from '../lib/dates.ts';
import { GROUPS, dueDate, lineName, shareWords } from '../lib/labels.ts';
import { asTyped, parseMoney, rand } from '../lib/money.ts';
import { accountsOf, currentMonth, earlyPay, earlyStarts, withEarlySalaries } from '../lib/month.ts';
import { OVERDRAFT_INTEREST, inBudget, monthTotals, overrideFor, plannedFor, shareOf } from '../lib/plan.ts';
import type { Data, Group, Line } from '../lib/types.ts';
import { Effect } from './effect.tsx';
import { FIXED, IntoSelect, SpanChoice, savedWords } from './forms.tsx';
import { AddItem, ItemRow, Together, useItems, type Typed } from './items.tsx';
import { Choice, Sheet } from './kit.tsx';
import { AMOUNT, submit, useSave } from './saving.tsx';

const linesOf = (data: Data, group: Group, month: string) => data.lines.filter((l) => l.grp === group && l.slot !== OVERDRAFT_INTEREST && inBudget(l, month, data.monthLines));
const totalOf = (data: Data, group: Group, month: string) => linesOf(data, group, month).reduce((sum, l) => sum + plannedFor(l, month, data.monthLines), 0);

/** One part of the budget with all its items in one form: what they cost, what they are called, new ones and ones that go. */
export function GroupSheet({ group, month, onClose }: { group: Group; month: string; onClose: () => void }) {
  const { data, today } = useStore();
  const { busy, save } = useSave(onClose);
  const { typed, fresh, open, setOpen, change, add, takeAway } = useItems<Typed & { into?: string | null }>(group);
  const here = linesOf(data, group, month);
  const ownAmount = (line: Line) => {
    const own = overrideFor(line, month, data.monthLines);
    return own && (line.archived || own.amount !== line.amount) ? own.amount : null;
  };
  /** The salaries that came in for this month before the month began. */
  const cameEarly = group === 'income' ? earlyPay(data, month).map((p) => p.line.id) : [];
  // Where this month has its own amounts, a change is probably meant for this month too. So is one in a month that is behind.
  // Not for a salary that came in early: what it has in this month is what came in, and a new amount is meant for later.
  const [span, setSpan] = useState<Span>(() => (
    here.some((l) => ownAmount(l) !== null && !cameEarly.includes(l.id)) || month < currentMonth(today, accountsOf(data), earlyStarts(data)) ? 'month' : 'every'
  ));
  const [tried, setTried] = useState(false);
  const name = monthName(month, month);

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
  const after = withEarlySalaries(changes.reduce(applyChange, data));
  const [was, total] = [totalOf(data, group, month), totalOf(after, group, month)];
  const share = group === 'income' ? null : shareOf(total, monthTotals(after.lines, month, after.monthLines));

  const onSave = () => {
    setTried(true);
    const wrong = items.find((i) => i.bad);
    if (wrong) return setOpen(wrong.line.id);
    if (!changes.length) return onClose();
    void save(changes, savedWords(month, span));
  };

  return (
    <Sheet title={GROUPS.find((g) => g.id === group)!.name} onClose={onClose}>
      <form onSubmit={submit(onSave)}>
        <SpanChoice value={span} onChange={setSpan} month={month} early={cameEarly.length > 0} />
        <ul className="rows edit">
          {items.map(({ line, next, isNew, text, name: called, gone, bad }) => {
            const own = ownAmount(line);
            const due = group === 'income' ? null : dueDate(line, month);
            const facts = [next.account, due && `due ${shortDate(due)}`, !line.archived && own !== null && (span === 'month' ? `normally ${rand(line.amount)}` : `${rand(own)} in ${name} only`)];
            return (
              <ItemRow
                key={line.id}
                shown={next.name === line.name ? lineName(line, data) : next.name}
                name={called}
                facts={facts.filter(Boolean).join(', ')}
                amount={text}
                isNew={isNew}
                open={open === line.id}
                gone={gone ? (span === 'month' ? `Not in ${name}` : `Goes out from ${name} on`) : null}
                bad={tried ? bad : null}
                onOpen={() => setOpen(line.id)}
                onChange={(patch) => change(line.id, patch)}
              >
                <Choice label="Account" value={next.account} onChange={(account) => change(line.id, { account })} options={accountsOf(data).map((a) => ({ value: a, label: a }))} />
                {group === 'saving' && <IntoSelect value={next.investment_id} was={line.investment_id} onChange={(into) => change(line.id, { into })} />}
                {!FIXED.has(line.slot) && line.debt_id === null && (
                  <button type="button" className="link bad" onClick={() => (isNew ? takeAway(line.id) : change(line.id, { gone: true }))}>
                    {isNew ? 'Take it away again' : span === 'month' ? `Leave it out of ${name}` : `Take it out from ${name} on`}
                  </button>
                )}
              </ItemRow>
            );
          })}
        </ul>
        {group === 'loans' ? (
          <p className="small soft" style={{ margin: '10px 0' }}>These are the instalments. What is owed, extra payments and new loans are under <a href="#/loans">Loans</a>.</p>
        ) : (
          <AddItem onClick={add} />
        )}
        <Together month={month} total={total} words={[share && shareWords(share), total !== was && `it was ${rand(was)}`]} />
        {changes.length > 0 && <Effect changes={changes} month={month} />}
        <div className="actions"><button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Sheet>
  );
}
