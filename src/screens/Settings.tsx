import { useState } from 'react';
import { useStore } from '../data/store.tsx';
import { addMonths, dayOf, fullDate, longDate, payMonthOf, timeOf, today as todayNow } from '../lib/dates.ts';
import { lineName, listOf, ownerOf } from '../lib/labels.ts';
import { notJoined } from '../lib/month.ts';
import { EXCEL, spreadsheet } from '../lib/spreadsheet.ts';
import type { Data, FamilyCode } from '../lib/types.ts';
import { Field, Icon, Sheet } from '../ui/kit.tsx';
import { useLock } from '../ui/Lock.tsx';
import { OwnPassword, useStep } from '../ui/saving.tsx';

export function Settings() {
  const { data, me, today, apply, say, backend } = useStore();
  const lock = useLock();
  /** The code that was made here, and what was known before that. */
  const [made, setMade] = useState<{ code: string; before: Data } | null>(null);
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(data.household.name);
  const waiting = notJoined(data);
  const them = listOf(waiting.map(ownerOf));
  /** Until both of you are in, a code is for joining. After that it is for a new password. */
  const joining = waiting.length > 0;
  const { familyCode } = data.safety;
  // Used or taken back since? Then there is nothing left to send.
  const code = made && (made.before === data || familyCode?.by === me.user_id) ? made.code : null;
  const link = `${location.origin}${location.pathname}#/${joining ? 'join' : 'reset'}?code=${code}`;

  const send = async () => {
    try {
      if ('share' in navigator) await navigator.share({ title: 'Family budget', text: `Open this link within 24 hours to ${joining ? 'join our budget' : 'choose a new password'}. Code: ${code}`, url: link });
      else {
        await (navigator as Navigator).clipboard.writeText(link);
        say('Link copied.');
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) say('Sending did not work. Read the code out instead.', true);
    }
  };
  const download = async () => {
    // The file holds the whole budget, so first see who is asking.
    if (!(await lock.ask())) return say('Your phone did not recognise you, so nothing was made.', true);
    setBusy(true);
    try {
      const blob = new Blob([spreadsheet(await backend.allTxns(), data)], { type: EXCEL });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `family-budget-${todayNow()}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      say('Downloaded. The file itself has no lock, so remove it when you are done.');
    } catch {
      say('The file could not be made. Check your connection and try again.', true);
    }
    setBusy(false);
  };

  const paydays = Array.from({ length: 36 }, (_, i) => addMonths(payMonthOf(today), i + 1));
  const goal = (key: 'loans_by' | 'car_by') => (
    <select value={data.household[key]} onChange={(e) => void apply({ do: 'save-household', patch: { [key]: e.target.value } }, 'Goal changed.')}>
      {[...new Set([data.household[key], ...paydays])].sort().map((p) => <option key={p} value={p}>{fullDate(p)}</option>)}
    </select>
  );

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Settings</h1><a className="round" href="#/now" aria-label="Close settings"><Icon name="close" /></a></div>
        </div>
      </header>
      <main className="page narrow">
        <section className="section">
          <ul className="rows">
            <li><a className="row" href="#/security"><Icon name="lock" className="lead-icon" /><span className="grow"><span className="name">Security</span><span className="sub">Sign-in code {data.safety.codes.includes(me.user_id) ? 'on' : 'off'}, lock on this device {lock.settings.key ? 'on' : 'off'}, and where you are signed in</span></span><Icon name="next" size={20} /></a></li>
            <li><a className="row" href="#/history"><Icon name="history" className="lead-icon" /><span className="grow"><span className="name">History</span><span className="sub">Who changed what, and a way to undo it</span></span><Icon name="next" size={20} /></a></li>
          </ul>
        </section>
        <section className="section">
          <header><h2>The two of you</h2></header>
          <ul className="rows">
            {data.members.map((m) => (
              <li key={m.user_id} className="row"><span className="grow name">{m.name}</span><span className="soft">{m.account}</span></li>
            ))}
            {waiting.map((a) => (
              <li key={a} className="row"><span className="grow"><span className="name">{ownerOf(a)}</span><span className="sub">Not joined yet</span></span><span className="soft">{a}</span></li>
            ))}
          </ul>
          {code ? (
            <div className="notice">
              <div className="grow">
                <p className="code">{code}</p>
                <p className="soft">Works once, within 24 hours. {joining ? `Send it to ${them} to join.` : 'Whoever forgot the password opens the link and chooses a new one. That also takes their sign-in code off.'} Send it to nobody else.</p>
                <div className="actions"><TakeBack /><button className="button" onClick={() => void send()}>Send the link</button></div>
              </div>
            </div>
          ) : (
            <>
              <p className="soft" style={{ marginTop: 10 }}>
                {joining ? `${them} joins with a family code.` : 'Forgot a password, or lost a phone? With a family code that person can get in again.'}
                {familyCode && ` There is one that still works, until ${codeUntil(familyCode)}.`}
              </p>
              <div className="actions">{familyCode && <TakeBack />}<button className="button quiet" onClick={() => setMaking(true)}>Make a {familyCode ? 'new' : 'family'} code</button></div>
            </>
          )}
        </section>

        <section className="section">
          <header><h2>Your goals</h2></header>
          <Field label="Overdraft and loans gone by">{goal('loans_by')}</Field>
          <Field label="Car paid off by">{goal('car_by')}</Field>
          <Field label="Name of this budget">
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name.trim() !== data.household.name && void apply({ do: 'save-household', patch: { name: name.trim() } }, 'Name changed.')} />
          </Field>
        </section>

        <section className="section">
          <details>
            <summary>Where payments go by themselves ({data.rules.length})</summary>
            <ul className="rows">
              {data.rules.map((r) => {
                const line = data.lines.find((l) => l.id === r.line_id);
                return (
                  <li key={r.id} className="row">
                    <span className="grow"><span className="name">{r.pattern.replace(/\*$/, '…')}</span><span className="sub">{line ? lineName(line, data) : ''}</span></span>
                    <button className="round" aria-label={`Remove the rule for ${r.pattern}`} onClick={() => void apply({ do: 'remove-rule', id: r.id }, 'Rule removed.')}><Icon name="close" size={20} /></button>
                  </li>
                );
              })}
            </ul>
          </details>
        </section>

        <section className="section">
          <header><h2>Your information</h2></header>
          <p className="soft">
            Screenshots and bank statements are read on this device and never sent anywhere. Card, account and phone numbers are taken out before anything is saved. The database only answers to the two of you, and your bank passwords are never asked for.
          </p>
          <div className="actions">
            <button className="button quiet" disabled={busy} onClick={() => void download()}>{busy ? 'One moment…' : 'Download all payments'}</button>
            <button className="button quiet" onClick={() => void backend.signOut()}>Sign out</button>
          </div>
        </section>
      </main>
      {making && <MakeCodeSheet joining={them} onMade={(code) => setMade({ code, before: data })} onClose={() => setMaking(false)} />}
    </>
  );
}

/* ---------- family codes ---------- */

export const madeBy = ({ by }: FamilyCode, { members }: Data): string => members.find((m) => m.user_id === by)?.name ?? 'Someone outside the app';
export const codeUntil = ({ until }: FamilyCode): string => `${longDate(dayOf(until))} at ${timeOf(until)}`;

function TakeBack({ onDone }: { onDone?: () => void }) {
  const { backend, reload, say } = useStore();
  const [busy, setBusy] = useState(false);
  const takeBack = async () => {
    setBusy(true);
    try {
      await backend.cancelFamilyCode();
      say('That code does not work any more.');
      reload();
      onDone?.();
    } catch {
      say('That did not work. Check your connection and try again.', true);
    }
    setBusy(false);
  };
  return <button className="button danger" disabled={busy} onClick={() => void takeBack()}>{busy ? 'One moment…' : 'Take it back'}</button>;
}

export function FamilyCodeSheet({ code, onClose }: { code: FamilyCode; onClose: () => void }) {
  const { data, me } = useStore();
  const mine = code.by === me.user_id;
  const who = madeBy(code, data);
  return (
    <Sheet title="The family code" onClose={onClose}>
      <p>{mine ? 'You' : who} made a family code that nobody has used yet. Whoever has it can choose a new password for one of you, until {codeUntil(code)}.</p>
      <p className="soft" style={{ marginTop: 10 }}>
        {mine ? 'Did you not make one? Then someone else knows your password: take the code back, and change your password under Security.' : `Do you know nothing about it? Ask ${who}, or take it back to be sure.`}
      </p>
      <div className="actions"><TakeBack onDone={onClose} /><button className="button" onClick={onClose}>It is fine</button></div>
    </Sheet>
  );
}

/** `joining` is who still has to join, or empty when both of you are in. */
function MakeCodeSheet({ joining, onMade, onClose }: { joining: string; onMade: (code: string) => void; onClose: () => void }) {
  const { data, backend, reload } = useStore();
  const [password, setPassword] = useState('');
  const { busy, wrong, onSubmit } = useStep(async () => {
    onMade(await backend.familyCode(password));
    reload();
    onClose();
  });
  return (
    <Sheet title="Make a family code" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p className="soft">{joining ? `It lets ${joining} into this budget` : 'It lets one of you choose a new password'}, so first the app makes sure that it is you.{data.safety.familyCode && ' The one that works now stops working.'}</p>
        <OwnPassword value={password} onChange={setPassword} first />
        {wrong}
        <div className="actions"><button className="button" disabled={busy}>{busy ? 'One moment…' : 'Make the code'}</button></div>
      </form>
    </Sheet>
  );
}
