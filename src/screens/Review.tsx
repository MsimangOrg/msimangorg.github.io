import { useState } from 'react';
import { newId } from '../data/changes.ts';
import { withPayments } from '../data/once.ts';
import { useStore } from '../data/store.tsx';
import { statementChanges, statementDrafts, type Draft } from '../import/drafts.ts';
import { planStatement } from '../import/match.ts';
import type { Statement } from '../import/types.ts';
import { fullDate, longDate, shortDate } from '../lib/dates.ts';
import { plural } from '../lib/labels.ts';
import { r2, randCents } from '../lib/money.ts';
import type { Line, Rule } from '../lib/types.ts';
import { LineSelect, ruleFor, ruleWorthKeeping } from '../ui/forms.tsx';
import { Icon } from '../ui/kit.tsx';

type Change = (ids: string[], patch: Partial<Draft>) => void;

/** Payments that probably went to the same place, so one answer sorts them all. */
interface Group {
  key: string;
  drafts: Draft[];
  pattern: string | null;
}
function groupUp(drafts: Draft[]): Group[] {
  const groups = new Map<string, Group>();
  for (const d of drafts) {
    const pattern = d.passed ? null : ruleWorthKeeping(d.what);
    const key = pattern ? `${pattern}|${d.amount > 0}` : d.id;
    const group = groups.get(key);
    if (group) group.drafts.push(d);
    else groups.set(key, { key, drafts: [d], pattern });
  }
  return [...groups.values()].sort((a, b) => b.drafts.length - a.drafts.length);
}

const lineOf = (d: Draft, lines: Line[]) => lines.find((l) => l.id === d.line_id);

function rulesFrom(groups: Group[], drafts: Draft[], forget: Set<string>, lines: Line[]): Rule[] {
  const now = new Map(drafts.map((d) => [d.id, d]));
  return groups.flatMap((g) => {
    const first = now.get(g.drafts[0].id)!;
    const line = lineOf(first, lines);
    return line && g.pattern && ruleFor(first.what, line) && !forget.has(g.key) ? [{ id: newId(), pattern: g.pattern, line_id: line.id }] : [];
  });
}

/** Asks once for each shop or person the app does not know yet. */
function NeedsPlace({ account, groups, drafts, change, forget, setForget }: {
  account: string;
  groups: Group[];
  drafts: Draft[];
  change: Change;
  forget: Set<string>;
  setForget: (s: Set<string>) => void;
}) {
  const { data } = useStore();
  const now = new Map(drafts.map((d) => [d.id, d]));
  return (
    <ul className="rows">
      {groups.map((g) => {
        const first = now.get(g.drafts[0].id)!;
        const total = r2(g.drafts.reduce((sum, d) => sum + d.amount, 0));
        const dates = g.drafts.map((d) => shortDate(d.on_date));
        return (
          <li key={g.key} className="item">
            <div className="item-top">
              <span className="grow">
                <span className="name">{first.what}</span>
                <span className="sub">
                  {g.drafts.length > 1 ? `${g.drafts.length} payments: ${dates.slice(0, 4).join(', ')}${dates.length > 4 ? ' and more' : ''}` : dates[0]}
                  {first.passed && '. Came in and went straight out, so probably for someone else.'}
                </span>
              </span>
              <span className="amount num">{total > 0 && '+'}{randCents(total)}</span>
            </div>
            <LineSelect value={first.line_id} on={first.on_date} account={account} moneyIn={first.amount > 0} label={`What was ${first.what} for?`} onChange={(line_id) => change(g.drafts.map((d) => d.id), { line_id })} />
            {g.pattern && ruleFor(first.what, lineOf(first, data.lines)) && (
              <label className="check small">
                <input
                  type="checkbox"
                  checked={!forget.has(g.key)}
                  onChange={(e) => {
                    const next = new Set(forget);
                    if (e.target.checked) next.delete(g.key);
                    else next.add(g.key);
                    setForget(next);
                  }}
                />
                <span>Always put “{g.pattern}” here</span>
              </label>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function StatementReview({ statement, onCancel, onDone }: { statement: Statement; onCancel: () => void; onDone: () => void }) {
  const { data, today, apply } = useStore();
  // Worked out once for each file, so a change from the other phone cannot shift the list under your finger.
  const [plan] = useState(() => planStatement(statement, data.txns));
  const [start] = useState(() => statementDrafts(statement, plan, data));
  const [drafts, setDrafts] = useState([...start.posted, ...start.pending]);
  const [groups] = useState(() => groupUp(drafts.filter((d) => !d.line_id || d.passed)));
  const [forget, setForget] = useState(new Set<string>());
  const [remove, setRemove] = useState(() => new Set(plan.missing.map((t) => t.id)));
  const [busy, setBusy] = useState(false);
  const change: Change = (ids, patch) => setDrafts((all) => all.map((d) => (ids.includes(d.id) ? { ...d, ...patch } : d)));

  const asked = new Set(groups.flatMap((g) => g.drafts.map((d) => d.id)));
  const sorted = drafts.filter((d) => !asked.has(d.id));
  const left = drafts.filter((d) => !d.line_id).length;
  const pendingIds = new Set(start.pending.map((d) => d.id));
  const nothingNew = !drafts.length && !plan.proven.length && !remove.size;

  const save = async () => {
    setBusy(true);
    const changes = withPayments(data, today, statementChanges(
      statement,
      plan,
      drafts.filter((d) => !pendingIds.has(d.id)),
      drafts.filter((d) => pendingIds.has(d.id)),
      [...remove],
      rulesFrom(groups, drafts, forget, data.lines),
      data,
    ));
    const worked = !changes.length || (await apply(changes, `${statement.account} statement saved.`));
    setBusy(false);
    if (worked) onDone();
  };

  return (
    <>
      <section className="section">
        <p className="lead">{statement.account}, {longDate(statement.from)} to {fullDate(statement.to)}</p>
        <p className="state good"><Icon name="check" size={20} />All {statement.rows.length} lines add up to the bank’s own balances</p>
        <p className="soft" style={{ marginTop: 6 }}>
          {[
            plan.fresh.length ? `${plan.fresh.length} new` : 'nothing new',
            plan.pending.length ? `${plan.pending.length} still pending at the bank` : '',
            plan.proven.length ? `${plan.proven.length} you added earlier ${plan.proven.length === 1 ? 'is' : 'are'} now confirmed` : '',
            plan.known ? `${plan.known} were already here` : '',
          ].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())}.
        </p>
      </section>

      {groups.length > 0 && (
        <section className="section">
          <header><h2>What were these for?</h2></header>
          <p className="soft">You can also save now and sort them later.</p>
          <NeedsPlace account={statement.account} groups={groups} drafts={drafts} change={change} forget={forget} setForget={setForget} />
        </section>
      )}

      {plan.missing.length > 0 && (
        <section className="section">
          <header><h2>Not on this statement</h2></header>
          <p className="soft">Someone added these, but the bank shows no such payment. Untick any you want to keep.</p>
          <ul className="rows">
            {plan.missing.map((t) => (
              <li key={t.id}>
                <label className="check" style={{ padding: '10px 0' }}>
                  <input
                    type="checkbox"
                    checked={remove.has(t.id)}
                    onChange={(e) => {
                      const next = new Set(remove);
                      if (e.target.checked) next.add(t.id);
                      else next.delete(t.id);
                      setRemove(next);
                    }}
                  />
                  <span>Remove {t.what}, {randCents(t.amount)} on {shortDate(t.on_date)}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {sorted.length > 0 && (
        <section className="section">
          <details open={sorted.length <= 8}>
            <summary>{plural(sorted.length, 'payment')} sorted for you</summary>
            <ul className="rows">
              {sorted.map((d) => (
                <li key={d.id} className="item">
                  <div className="item-top">
                    <span className="grow"><span className="name">{d.what}</span><span className="sub">{shortDate(d.on_date)}{pendingIds.has(d.id) && ', still pending'}</span></span>
                    <span className="amount num">{d.amount > 0 && '+'}{randCents(d.amount)}</span>
                  </div>
                  <LineSelect value={d.line_id} on={d.on_date} account={statement.account} moneyIn={d.amount > 0} label={`What was ${d.what} for?`} onChange={(line_id) => change([d.id], { line_id })} />
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      <div className="save-bar">
        {left > 0 && <p className="small soft">{plural(left, 'payment')} still without a place.</p>}
        <div className="actions" style={{ marginTop: left ? 8 : 0 }}>
          <button className="button quiet" onClick={onCancel}>Cancel</button>
          <button className="button" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : nothingNew ? 'Done' : 'Save statement'}</button>
        </div>
      </div>
    </>
  );
}
