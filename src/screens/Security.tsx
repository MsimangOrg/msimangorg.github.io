import { useState, type ReactNode } from 'react';
import type { CodeSetup } from '../data/login.ts';
import { MIN_PASSWORD, asksPassword } from '../data/login.ts';
import { useStore } from '../data/store.tsx';
import { dayOf, longDate, timeOf } from '../lib/dates.ts';
import { daysAgo } from '../lib/labels.ts';
import { deviceName } from '../lib/safety.ts';
import type { Device } from '../lib/types.ts';
import { Choice, Icon, Password, Sheet, SixDigits, type IconName } from '../ui/kit.tsx';
import { minutes, useLock } from '../ui/Lock.tsx';
import { OwnPassword, useStep } from '../ui/saving.tsx';

type Open = 'code' | 'lock' | 'password' | null;

export function Security({ show }: { show: string | null }) {
  const { data, me, today, backend, reload, say } = useStore();
  const lock = useLock();
  const [open, setOpen] = useState<Open>(null);
  const spouse = data.members.find((m) => m.user_id !== me.user_id);
  const hasCode = data.safety.codes.includes(me.user_id);
  const others = data.safety.devices.filter((d) => !d.here);

  const signOut = async (device?: Device) => {
    try {
      await backend.signOutDevices(device?.id);
      say(device ? `${deviceName(device.device)} is signed out.` : 'Every other device is signed out.');
      reload();
    } catch {
      say('That did not work. Check your connection and try again.', true);
    }
  };

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Security</h1><a className="round" href="#/settings" aria-label="Back to settings"><Icon name="close" /></a></div>
        </div>
      </header>
      <main className="page narrow">
        {show === 'new' && (
          <section className="section">
            <p className="lead">Welcome, {me.name}.</p>
            <p>{lock.can ? 'Your password is the first lock. The next two make the budget much harder to break into, and each takes about a minute.' : 'Your password is the first lock. A sign-in code makes the budget much harder to break into, and takes about a minute.'}</p>
            <div className="actions"><a className="button quiet" href="#/now">Later, open the budget</a></div>
          </section>
        )}
        <section className="section">
          <header><h2>Getting in</h2></header>
          <ul className="rows">
            <Part
              icon="key" name="Sign-in code" on={hasCode} onOpen={() => setOpen('code')}
              more={hasCode ? 'A new device needs your password and six digits from your phone.' : 'Without it, your password alone is enough to get in.'}
            />
            {lock.can || lock.settings.key ? (
              <Part
                icon="lock" name="Lock on this device" on={lock.settings.key !== null} onOpen={() => setOpen('lock')}
                more={lock.settings.key ? `Asks for your face, finger or phone code after ${minutes(lock.idle.after)} without use.` : 'Without it, whoever picks up this device can open the budget.'}
              />
            ) : (
              <Part
                icon="lock" name="Sign out when nobody uses it" on={lock.idle.does === 'sign-out'} onOpen={() => setOpen('lock')}
                more={lock.idle.does === 'sign-out' ? `After ${minutes(lock.idle.after)}, because this device cannot check your face or finger.` : 'This device stays signed in.'}
              />
            )}
            <Part icon="type" name="Password" more="Change it when someone may have seen it." onOpen={() => setOpen('password')} />
          </ul>
          {spouse && !data.safety.codes.includes(spouse.user_id) && (
            <p className="soft small" style={{ marginTop: 10 }}>{spouse.name} has no sign-in code yet. Both logins open the same budget, so it helps most when both of you have one.</p>
          )}
        </section>

        <section className="section">
          <header><h2>Where you are signed in</h2></header>
          <ul className="rows">
            {data.safety.devices.map((d) => (
              <li key={d.id} className="row">
                <Icon name={d.stopped ? 'warn' : 'device'} className={d.stopped ? 'lead-icon warn' : 'lead-icon'} />
                <span className="grow">
                  <span className="name">{deviceName(d.device)}</span>
                  <span className="sub">
                    {d.here ? 'This device' : d.stopped ? <span className="warn">Your password was typed here {whenUsed(d, today)}, but not your code</span> : `Last used ${whenUsed(d, today)}`}
                    {!d.stopped && `, signed in since ${longDate(dayOf(d.since))}`}
                  </span>
                </span>
                {!d.here && <button className="link" aria-label={`Sign out ${deviceName(d.device)}`} onClick={() => void signOut(d)}>Sign out</button>}
              </li>
            ))}
          </ul>
          {others.length > 1 && <div className="actions"><button className="button quiet" onClick={() => void signOut()}>Sign out everywhere else</button></div>}
          <p className="soft small" style={{ marginTop: 10 }}>See something that is not yours? Sign it out, then change your password. A family code that was made there stops working too.</p>
        </section>

        <section className="section">
          <header><h2>What happened</h2></header>
          <ul className="rows">
            <li><a className="row" href="#/history"><Icon name="history" className="lead-icon" /><span className="grow"><span className="name">History</span><span className="sub">Every change and sign-in, who it was, and a way to undo it</span></span><Icon name="next" size={20} /></a></li>
          </ul>
          <p className="soft small" style={{ marginTop: 10 }}>This app never asks for a bank password, a card number or a PIN, and it cannot move money. If something asks you for those, it is not this app.</p>
        </section>
      </main>
      {open === 'code' && <CodeSheet onClose={() => setOpen(null)} />}
      {open === 'lock' && <LockSheet onClose={() => setOpen(null)} />}
      {open === 'password' && <PasswordSheet onClose={() => setOpen(null)} />}
    </>
  );
}

export const whenUsed = (d: Device, today: string): string => `${daysAgo(dayOf(d.used), today)} at ${timeOf(d.used)}`;

function Part({ icon, name, more, on, onOpen }: { icon: IconName; name: string; more: string; on?: boolean; onOpen: () => void }) {
  return (
    <li>
      <button className="row" onClick={onOpen}>
        <Icon name={icon} className="lead-icon" />
        <span className="grow"><span className="name">{name}</span><span className="sub">{more}</span></span>
        {on !== undefined && <span className={on ? 'good' : 'warn'}><b>{on ? 'On' : 'Off'}</b></span>}
        <Icon name="next" size={20} />
      </button>
    </li>
  );
}

/* ---------- the sign-in code ---------- */

function CodeSheet({ onClose }: { onClose: () => void }) {
  const { data, me } = useStore();
  // It goes on or off while this is open, and then there is still something to read.
  const [had] = useState(data.safety.codes.includes(me.user_id));
  return <Sheet title="Sign-in code" onClose={onClose}>{had ? <CodeOff onClose={onClose} /> : <CodeOn onClose={onClose} />}</Sheet>;
}

function CodeOn({ onClose }: { onClose: () => void }) {
  const { data, me, backend, reload } = useStore();
  const [setup, setSetup] = useState<CodeSetup | null>(null);
  const [asks] = useState(asksPassword);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [done, setDone] = useState(false);
  const spouse = data.members.find((m) => m.user_id !== me.user_id)?.name ?? 'your spouse';
  const start = useStep(async () => setSetup(await backend.startCode(asks ? password : null)));
  const finish = useStep(async () => {
    await backend.finishCode(setup!.id, code);
    setDone(true);
    reload();
  });

  if (done) {
    return (
      <>
        <p className="state good" role="status"><Icon name="check" size={20} />The sign-in code is on</p>
        <p style={{ marginTop: 10 }}>This device stays signed in. A new one asks for your password, and then for the six digits.</p>
        <p style={{ marginTop: 10 }}><b>If you lose your phone,</b> {spouse} makes a family code for you in Settings. With it you choose a new password, and the sign-in code goes off until you set it up again.</p>
        <div className="actions"><button className="button" onClick={onClose}>Done</button></div>
      </>
    );
  }
  if (!setup) {
    return (
      <form onSubmit={start.onSubmit}>
        <p>After your password, the app then also asks for six digits that only your phone can show. Someone who finds out your password still cannot get in.</p>
        <p className="soft" style={{ marginTop: 10 }}>You need an authenticator app. An iPhone already has one: the Passwords app. On another phone, install Google Authenticator or Microsoft Authenticator first.</p>
        {asks && <OwnPassword label="Your password, to be sure it is you" value={password} onChange={setPassword} />}
        {start.wrong}
        <div className="actions"><button className="button" disabled={start.busy}>{start.busy ? 'One moment…' : 'I have the app, go on'}</button></div>
      </form>
    );
  }
  const phone = matchMedia('(pointer: coarse)').matches;
  const link = <a className="button quiet wide" href={setup.link}>Open my authenticator app</a>;
  const picture = (
    <>
      <img className="qr" src={setup.picture} width={208} height={208} alt="A square code for the camera of your phone" />
      <p className="small soft">Point the camera of your authenticator app at it.</p>
    </>
  );
  return (
    <form onSubmit={finish.onSubmit}>
      <h3>1. Add “Family budget” to your authenticator app</h3>
      <div style={{ margin: '10px 0' }}>{phone ? link : picture}</div>
      <details>
        <summary>{phone ? 'Nothing opens?' : 'No camera?'}</summary>
        <CopyKey text={setup.key} />
      </details>
      <h3>2. Type the six digits it shows</h3>
      <SixDigits label="Six digits" value={code} onChange={setCode} first={!phone} />
      {finish.wrong}
      <div className="actions"><button className="button" disabled={finish.busy}>{finish.busy ? 'One moment…' : 'Turn it on'}</button></div>
    </form>
  );
}

function CopyKey({ text }: { text: string }) {
  const { say } = useStore();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      say('Copying did not work. Type the key over instead.', true);
    }
  };
  return (
    <>
      <p className="soft">In your authenticator app, choose to add an account by hand (“Enter a setup key”). Call it Family budget and use this key:</p>
      <p className="setup-key">{text.match(/.{1,4}/g)!.join(' ')}</p>
      <button type="button" className="link" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy the key'}</button>
    </>
  );
}

function CodeOff({ onClose }: { onClose: () => void }) {
  const { backend, reload, say } = useStore();
  const [code, setCode] = useState('');
  const { busy, wrong, onSubmit } = useStep(async () => {
    await backend.stopCode(code);
    say('The sign-in code is off.');
    reload();
    onClose();
  });
  return (
    <form onSubmit={onSubmit}>
      <p className="state good"><Icon name="check" size={20} />The sign-in code is on</p>
      <p className="soft" style={{ marginTop: 10 }}>Got a new phone? Turn it off here, and on again with the new phone. To be sure it is you, type the digits your authenticator app shows now.</p>
      <SixDigits label="Six digits" value={code} onChange={setCode} first />
      {wrong}
      <div className="actions"><button className="button danger" disabled={busy}>{busy ? 'One moment…' : 'Turn it off'}</button></div>
    </form>
  );
}

/* ---------- the lock on this device ---------- */

const times = (list: number[]) => list.map((n) => ({ value: String(n), label: n === 0 ? 'Never' : n === 60 ? '1 hour' : `${n} min` }));

function LockSheet({ onClose }: { onClose: () => void }) {
  const { me, say } = useStore();
  const lock = useLock();
  const { settings, idle } = lock;
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<ReactNode>(null);
  const run = async (work: () => Promise<boolean>, worked: string, not: string) => {
    setBusy(true);
    const ok = await work();
    setBusy(false);
    setFailed(ok ? null : not);
    if (ok) {
      say(worked);
      onClose();
    }
  };
  const wrong = failed && <p className="bad" role="alert" style={{ marginTop: 16 }}>{failed}</p>;

  if (settings.key) {
    return (
      <Sheet title="Lock on this device" onClose={onClose}>
        <p>The app asks for your face, your finger or your phone’s code when nobody has used it for a while.</p>
        <Choice label="Lock after" value={String(idle.after)} options={times([1, 5, 15, 60])} onChange={(v) => lock.change({ after: Number(v) })} />
        {wrong}
        <div className="actions">
          <button
            className="button danger" disabled={busy}
            onClick={() => void run(async () => (await lock.ask()) && (lock.change({ key: null, not: true }), true), 'The lock is off.', 'Your phone did not recognise you, so the lock stays on.')}
          >
            Turn it off
          </button>
          <button className="button" onClick={onClose}>Done</button>
        </div>
      </Sheet>
    );
  }
  if (!lock.can) {
    return (
      <Sheet title="Sign out when nobody uses it" onClose={onClose}>
        <p>This device cannot check your face or finger, and other people may use it. So the app signs you out by itself.</p>
        <Choice label="Sign out after" value={String(settings.after === 0 ? 0 : idle.after)} options={times([5, 30, 60, 0])} onChange={(v) => lock.change({ after: Number(v) })} />
        <div className="actions"><button className="button" onClick={onClose}>Done</button></div>
      </Sheet>
    );
  }
  return (
    <Sheet title="Lock on this device" onClose={onClose}>
      <p>When nobody has used the app for five minutes, it asks for your face, your finger or your phone’s code, the same as when you open your phone.</p>
      <p className="soft" style={{ marginTop: 10 }}>Your phone may ask to save a “passkey” for Family budget. Say yes: that is how it knows you. Your face and finger never leave the phone.</p>
      {wrong}
      <div className="actions">
        {!settings.not && <button className="button quiet" onClick={() => { lock.change({ not: true }); onClose(); }}>Not on this device</button>}
        <button className="button" disabled={busy} onClick={() => void run(() => lock.turnOn(me.name), 'The lock is on. It locks after five minutes without use.', 'The lock is not on. Your phone needs a screen lock of its own, and it has to recognise you.')}>
          {busy ? 'One moment…' : 'Turn on the lock'}
        </button>
      </div>
    </Sheet>
  );
}

/* ---------- a new password ---------- */

export function PasswordSheet({ why, onClose }: { why?: string; onClose: () => void }) {
  const { data, backend, reload, say } = useStore();
  const [old, setOld] = useState('');
  const [next, setNext] = useState('');
  const { busy, wrong, onSubmit } = useStep(async () => {
    await backend.changePassword(old, next, data.household.name);
    say('Your password is changed, and every other device is signed out.');
    reload();
    onClose();
  });
  return (
    <Sheet title="Change your password" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p className="soft">{why ?? 'Every other device of yours is signed out, and has to sign in with the new one. A family code that you made before stops working.'}</p>
        <OwnPassword label="The password you have now" value={old} onChange={setOld} first />
        <Password label="New password" value={next} onChange={setNext} fresh={MIN_PASSWORD} />
        {wrong}
        <div className="actions"><button className="button" disabled={busy}>{busy ? 'One moment…' : 'Change it'}</button></div>
      </form>
    </Sheet>
  );
}
