import { useMemo, useState } from 'react';
import type { Change } from '../data/changes.ts';
import { POTS, canChange, onceCosts, openFrom, openPart, potName, potsFor, saveOnces, takenFrom, withPayments, type OnceCost, type OnceDraft, type Pot } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { addMonths, monthSpan } from '../lib/dates.ts';
import { GROUPS, shareWords } from '../lib/labels.ts';
import { asTyped, parseMoney, r2, rand } from '../lib/money.ts';
import { accountsOf } from '../lib/month.ts';
import { outlook } from '../lib/outlook.ts';
import { monthTotals, shareOf } from '../lib/plan.ts';
import type { Data, Line } from '../lib/types.ts';
import { Changes } from './effect.tsx';
import { AddItem, ItemRow, Together, useItems, type Typed } from './items.tsx';
import { Choice, Sheet } from './kit.tsx';
import { MissedNotice, MonthSelect, PartsField, PotsField, ShortNotice, onceEffect, partSize } from './once.tsx';
import { AMOUNT, submit, useSave } from './saving.tsx';

interface TypedOnce extends Typed {
  month?: string;
  parts?: number;
  pots?: Pot[];
}

/** What all once-off costs together come to in the pay months that `when` picks. */
const sumOf = (data: Data, when: (month: string) => boolean) => r2(onceCosts(data).flatMap((c) => c.rows).filter((r) => when(r.month)).reduce((sum, r) => sum + r.amount, 0));

/** All once-off costs in one form: what they cost, in which month, what they are called, new ones and ones that go. */
export function OnceListSheet({ month, onClose }: { month: string; onClose: () => void }) {
  const { data, today } = useStore();
  const { busy, save } = useSave(onClose);
  const view = useMemo(() => outlook(data, today), [data, today]);
  const { typed, fresh, open, setOpen, change, add, takeAway } = useItems<TypedOnce>('once');
  const [tried, setTried] = useState(false);
  const costs = onceCosts(data);

  const itemOf = (line: Line, cost?: OnceCost) => {
    const t = typed[line.id] ?? {};
    const was = cost ? openPart(data, view, cost) : { amount: 0, month: month > view.month ? month : view.month, parts: 1, pots: [], behind: 0 };
    const text = t.amount ?? (cost ? asTyped(was.amount) : '');
    const size = parseMoney(text);
    const next: Line = { ...line, name: (t.name ?? line.name).trim(), account: t.account ?? line.account };
    const draft: OnceDraft = { line: next, amount: size ?? 0, month: t.month ?? was.month, parts: t.parts ?? was.parts, pots: t.pots ?? was.pots };
    // A new one that nobody filled in is not a cost yet.
    const empty = !cost && !next.name && !text.trim();
    const gone = t.gone ?? false;
    const bad = empty || gone ? null : !next.name ? 'Give it a name.' : draft.amount > 0 ? null : cost && size === 0 ? 'Type an amount, or take it out below.' : AMOUNT;
    const ready = !empty && !gone && !bad;
    const other = !cost || draft.amount !== was.amount || draft.month !== was.month || draft.parts !== was.parts || draft.pots.join() !== was.pots.join();
    return {
      line, cost, draft, text, bad, gone, name: t.name ?? line.name, behind: was.behind,
      moved: ready && other,
      // Its months stay as they are then, uneven parts too.
      renamed: ready && !other && (next.name !== line.name || next.account !== line.account),
    };
  };
  const items = [...costs.filter((c) => canChange(view, c)).map((c) => itemOf(c.line, c)), ...fresh.map((line) => itemOf(line))];
  const moved = items.filter((i) => i.moved);

  const changesWith = (more: Pot[]): Change[] => {
    const renamed = items.filter((i) => i.renamed).map((i): Change => ({ do: 'save-line', line: i.draft.line }));
    const drafts = moved.map(({ draft }) => ({ ...draft, pots: POTS.filter((p) => draft.pots.includes(p) || more.includes(p)) }));
    const gone = items.flatMap((i) => (i.gone && i.cost ? [i.cost] : []));
    return drafts.length || gone.length ? [...renamed, ...withPayments(data, today, saveOnces(data, view, drafts, gone))] : renamed;
  };
  const changes = changesWith([]);
  const effect = useMemo(() => (changes.length ? onceEffect({ data, view }, today, changesWith) : null), [data, view, today, typed, fresh.length]);
  const after = effect?.data ?? data;
  const [was, total, later] = [sumOf(data, (m) => m === month), sumOf(after, (m) => m === month), sumOf(after, (m) => m > month)];
  const share = total > 0 ? shareOf(total, monthTotals(after.lines, month, after.monthLines)) : null;
  /** The months that get another amount. The effect is shown for the one on the screen, if that is one of them. */
  const months = changes.flatMap((c) => (c.do === 'set-months' ? c.rows.map((r) => r.month) : [])).sort();
  const canGive = (i: (typeof items)[number]) => potsFor(after, view, i.draft);

  const onSave = () => {
    setTried(true);
    const wrong = items.find((i) => i.bad);
    if (wrong) return setOpen(wrong.line.id);
    if (!changes.length) return onClose();
    void save(changes, 'Budget changed.');
  };

  return (
    <Sheet title={GROUPS.find((g) => g.id === 'once')!.name} onClose={onClose}>
      <form onSubmit={submit(onSave)}>
        <p className="small soft">Each amount is the whole cost. It comes out of the month you choose.</p>
        <ul className="rows edit">
          {costs.filter((c) => !canChange(view, c) && c.rows.some((r) => r.month === month)).map((c) => (
            <li key={c.line.id} className="item">
              <div className="edit-row">
                <span className="grow"><span className="name">{c.line.name}</span><span className="sub">{c.line.account}, {month === view.month ? 'paid' : 'behind you'}, so it stays as it was</span></span>
                <strong className="num">{rand(c.rows.find((r) => r.month === month)!.amount)}</strong>
              </div>
            </li>
          ))}
          {items.map((item) => {
            const { line, cost, draft, text, name, behind, gone, bad } = item;
            const first = openFrom(view, line.id);
            const { parts } = draft;
            const taken = takenFrom(after, after.monthLines.filter((m) => m.line_id === line.id && m.month >= first));
            const facts = [
              draft.line.account,
              parts > 1 && `${parts} parts${draft.amount > 0 ? partSize(draft.amount, parts) : ''}, ${monthSpan(draft.month, addMonths(draft.month, parts - 1), month)}`,
              behind > 0 && `${rand(behind)} is behind you`,
              ...POTS.map((p) => taken[p] > 0 && `${rand(taken[p])} from ${potName(data, p)}`),
            ];
            const shown = draft.line.name || (cost ? line.name : '');
            return (
              <ItemRow
                key={line.id}
                shown={shown}
                name={name}
                facts={facts.filter(Boolean).join(', ')}
                amount={text}
                isNew={!cost}
                open={open === line.id}
                gone={gone ? (behind > 0 ? 'The rest goes out of the budget' : 'Goes out of the budget') : null}
                bad={tried ? bad : null}
                below={<MonthSelect label={`Month for ${shown || 'the new item'}`} value={draft.month} first={first} view={view} onChange={(m) => change(line.id, { month: m })} />}
                onOpen={() => setOpen(line.id)}
                onChange={(patch) => change(line.id, patch)}
              >
                <PartsField value={parts} size={draft.amount} onChange={(n) => change(line.id, { parts: n })} />
                <Choice label="Account" value={draft.line.account} onChange={(account) => change(line.id, { account })} options={accountsOf(data).map((a) => ({ value: a, label: a }))} />
                {draft.amount > 0 && <PotsField most={canGive(item)} pots={draft.pots} taken={taken} onChange={(pots) => change(line.id, { pots })} />}
                <button type="button" className="link bad" onClick={() => (cost ? change(line.id, { gone: true }) : takeAway(line.id))}>
                  {!cost ? 'Take it away again' : behind > 0 ? 'Take the rest out of the budget' : 'Take it out of the budget'}
                </button>
              </ItemRow>
            );
          })}
        </ul>
        <AddItem onClick={add} />
        <Together month={month} total={total} words={[share && shareWords(share), total !== was && `it was ${rand(was)}`]} later={later} />
        {effect && (
          <>
            {effect.missed.length > 0 && (
              <MissedNotice
                missed={effect.missed}
                rescue={effect.rescue}
                offered={POTS.filter((p) => moved.some((i) => canGive(i)[p] > 0))}
                onRescue={(pots) => moved.forEach((i) => change(i.line.id, { pots: POTS.filter((p) => i.draft.pots.includes(p) || pots.includes(p)) }))}
              />
            )}
            {[...new Set(moved.filter((i) => i.draft.month === view.month).map((i) => i.draft.line.account))].map((a) => <ShortNotice key={a} account={a} after={effect} />)}
            <Changes before={{ data, view }} after={effect} month={months.includes(month) ? month : (months[0] ?? null)} once={months.length > 0} />
          </>
        )}
        <div className="actions"><button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Sheet>
  );
}
