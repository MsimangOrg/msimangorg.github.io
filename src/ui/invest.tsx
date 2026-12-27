import { useState } from 'react';
import { moment, newId, type Change } from '../data/changes.ts';
import { useStore } from '../data/store.tsx';
import { OLDEST, fullDate, goalDates, goodDate } from '../lib/dates.ts';
import { asTyped, parseMoney, r2 } from '../lib/money.ts';
import type { Investment } from '../lib/types.ts';
import { Field, MoneyInput, RemoveButton, Sheet } from './kit.tsx';
import { AMOUNT, DAY, submit, useSave } from './saving.tsx';

/** 0.085 the way someone would type it: 8.5 */
export const asPercent = (share: number): string => (share ? String(r2(share * 100)) : '');
/** The other way round. Nothing typed is nothing, and null is not a percentage. */
export function parsePercent(text: string): number | null {
  if (!text.trim()) return 0;
  const n = parseMoney(text.replace('%', ''));
  return n !== null && n >= 0 && n < 100 ? Math.round(n * 100) / 10_000 : null;
}
export const PERCENT = 'Type a percentage, like 8.5.';

/** Adds or changes a place where money is saved or invested, and the goal for it. */
export function InvestmentSheet({ investment, onClose }: { investment?: Investment; onClose: () => void }) {
  const { data, today } = useStore();
  const { busy, save } = useSave(onClose);
  // The same as long as the form is open, so trying again after a dropped signal adds nothing twice.
  const [id] = useState(() => investment?.id ?? newId());
  const [valueId] = useState(newId);
  const [name, setName] = useState(investment?.name ?? '');
  const [place, setPlace] = useState(investment?.place ?? '');
  const [worth, setWorth] = useState('');
  const [goal, setGoal] = useState(investment?.goal != null ? asTyped(investment.goal) : '');
  const [by, setBy] = useState(investment?.goal_by ?? '');
  const [growth, setGrowth] = useState(asPercent(investment?.growth ?? 0));
  const [tried, setTried] = useState(false);

  const size = (text: string) => (text.trim() ? parseMoney(text) : null);
  const good = (text: string, least: number) => !text.trim() || (parseMoney(text) ?? -1) >= least;
  const share = parsePercent(growth);
  const ok = name.trim() !== '' && good(worth, 0) && good(goal, 1) && share !== null;

  const changes = (): Change[] => {
    const next: Investment = {
      ...(investment ?? { id, later: 0, archived: false, sort: Math.max(0, ...data.investments.map((i) => i.sort)) + 1 }),
      name: name.trim(), place: place.trim(), goal: size(goal), goal_by: (goal.trim() && by) || null, growth: share!,
    };
    const now = size(worth);
    return [{ do: 'save-investment', investment: next }, ...(now !== null ? [{ do: 'add-values' as const, rows: [{ id: valueId, investment_id: id, on_date: today, amount: now, created_at: moment() }] }] : [])];
  };

  return (
    <Sheet title={investment?.name ?? 'Add savings or an investment'} onClose={onClose}>
      <form
        onSubmit={submit(() => {
          setTried(true);
          if (ok) void save(changes(), 'Saved.');
        })}
      >
        <Field label="Name" bad={tried && !name.trim() ? 'Give it a name.' : null}>
          <input value={name} maxLength={60} data-first={!investment || undefined} placeholder="For example Emergency fund" onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Where is it? (optional)">
          <input value={place} maxLength={60} placeholder="The bank or company" onChange={(e) => setPlace(e.target.value)} />
        </Field>
        {!investment && (
          <Field label="What is in it now? (optional)" bad={tried && !good(worth, 0) ? AMOUNT : null}>
            <MoneyInput value={worth} onChange={setWorth} />
          </Field>
        )}
        <Field label="Goal (optional)" bad={tried && !good(goal, 1) ? AMOUNT : null} hint={goal.trim() ? undefined : 'With an amount here it also goes on the Goals tab.'}>
          <MoneyInput value={goal} onChange={setGoal} />
        </Field>
        {goal.trim() !== '' && (
          <Field label="To reach by">
            <select value={by} onChange={(e) => setBy(e.target.value)}>
              <option value="">No date</option>
              {goalDates(today, by).map((d) => <option key={d} value={d}>{fullDate(d)}</option>)}
            </select>
          </Field>
        )}
        <Field label="Interest or growth a year, in %" bad={tried && share === null ? PERCENT : null} hint="What the bank pays, or your own careful guess. Leave it empty to count on nothing.">
          <input inputMode="decimal" value={growth} onChange={(e) => setGrowth(e.target.value)} />
        </Field>
        <div className="actions">
          {investment && <RemoveButton label="Remove" onRemove={() => void save([{ do: 'save-investment', investment: { ...investment, archived: true } }], `${investment.name} removed. What goes in every month is still in the budget.`)} />}
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  );
}

/** What an investment is worth now, as its own app says. */
export function ValueSheet({ investment, onClose }: { investment: Investment; onClose: () => void }) {
  const { today } = useStore();
  const { busy, save } = useSave(onClose);
  const [id] = useState(newId);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [tried, setTried] = useState(false);
  const size = parseMoney(amount);
  const amountOk = size !== null && size >= 0;
  const dateOk = goodDate(date, today);
  return (
    <Sheet title={`${investment.name} now`} onClose={onClose}>
      <form
        onSubmit={submit(() => {
          setTried(true);
          if (amountOk && dateOk) void save([{ do: 'add-values', rows: [{ id, investment_id: investment.id, on_date: date, amount: size, created_at: moment() }] }], 'Saved.');
        })}
      >
        <p className="soft">Read it off {investment.place ? `the ${investment.place} app` : 'its own app'} or a statement. Payments you type in after this count by themselves.</p>
        <div className="pair">
          <Field label="What it is worth" bad={tried && !amountOk ? AMOUNT : null}><MoneyInput value={amount} onChange={setAmount} first /></Field>
          <Field label="On this date" bad={tried && !dateOk ? DAY : null}><input type="date" value={date} min={OLDEST} max={today} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        <div className="actions"><button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </Sheet>
  );
}
