import { useEffect, useState, type ReactNode } from 'react';
import { leave } from '../data/client.ts';
import { MIN_PASSWORD, PEOPLE, checkCode, join, lastHere, resetPassword, signIn, typeCode, type Family } from '../data/login.ts';
import { Choice, Field, Icon, Password, SixDigits } from '../ui/kit.tsx';
import { useStep } from '../ui/saving.tsx';

type Way = 'in' | 'join' | 'reset';
interface Start {
  way: Way;
  code: string;
}

/** A link from the family can carry the code, so nobody has to type it over. */
function fromLink(): Start {
  const [place, query] = location.hash.split('?');
  const way = place === '#/join' ? 'join' : place === '#/reset' ? 'reset' : 'in';
  const code = new URLSearchParams(query).get('code') ?? '';
  // The code does not stay in the address, and signing in always starts at the first screen.
  history.replaceState(null, '', '#/');
  return { way, code };
}

const Frame = ({ children }: { children: ReactNode }) => (
  <div className="door">
    <header className="band">
      <div className="door-in">
        <h1>Family budget</h1>
        <p>Two salaries, one plan, on both your phones.</p>
      </div>
    </header>
    <main className="door-in">{children}</main>
  </div>
);

/** `words` say why someone is here who did not sign out. */
export function Door({ words }: { words: string }) {
  const [{ way, code }, setStart] = useState(fromLink);
  const setWay = (next: Way) => setStart({ way: next, code: '' });
  useEffect(() => {
    // The link was opened while this screen was already there.
    const moved = () => setStart((now) => (/^#\/(join|reset)\b/.test(location.hash) ? fromLink() : now));
    window.addEventListener('hashchange', moved);
    return () => window.removeEventListener('hashchange', moved);
  }, []);
  return (
    <Frame>
      {way === 'in' && <SignIn words={words} onWay={setWay} />}
      {way === 'join' && <Join key={code} linked={code} onBack={() => setWay('in')} onFull={(typed) => setStart({ way: 'reset', code: typed })} />}
      {way === 'reset' && <Reset key={code} linked={code} onBack={() => setWay('in')} />}
    </Frame>
  );
}

/** The second step, once the password was right. */
export function CodeDoor() {
  const [code, setCode] = useState('');
  const { busy, wrong, onSubmit } = useStep(() => typeCode(code));
  return (
    <Frame>
      <form onSubmit={onSubmit}>
        <h2>Now your sign-in code</h2>
        <p className="soft">Open the authenticator app on your phone. It shows six digits next to “Family budget”.</p>
        <SixDigits label="The six digits" value={code} onChange={setCode} first />
        {wrong}
        <button className="button wide" disabled={busy}>{busy ? 'One moment…' : 'Open the budget'}</button>
        <details>
          <summary>I don’t have that app any more</summary>
          <p className="soft">Ask your spouse for a family code: in the app, under Settings. Then go back, tap “Forgot your password?” and use it. That also takes the sign-in code off, so you can set it up again on your new phone.</p>
        </details>
        <button type="button" className="link" onClick={() => void leave()}>Back to sign in</button>
      </form>
    </Frame>
  );
}

/** The names are fixed, so nobody has to type one. With `family` it is for joining, and shows whose place is taken. */
function WhoAreYou({ value, onChange, family }: { value: string; onChange: (account: string) => void; family?: Family }) {
  /** The phone's own password keeper looks for a field with a name in it, and fills in the one it knows. */
  const filledIn = (typed: string) => {
    const known = [...PEOPLE].find(([, name]) => name.toLowerCase() === typed.trim().toLowerCase());
    if (known) onChange(known[0]);
  };
  return (
    <>
      <Choice
        required label="Who are you?" value={value} onChange={onChange}
        options={[...PEOPLE].map(([account, name]) => ({ value: account, label: family ? `${name} (${account})` : name, disabled: family?.taken.includes(account) }))}
      />
      <span className="unseen"><input name="username" autoComplete="username" tabIndex={-1} aria-hidden="true" value={PEOPLE.get(value) ?? ''} onChange={(e) => filledIn(e.target.value)} /></span>
    </>
  );
}
const Code = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <Field label="Family code" hint="It looks like ABCD-EFGH-JKLM.">
    <input name="code" required maxLength={20} autoComplete="off" autoCapitalize="characters" autoCorrect="off" value={value} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

function SignIn({ words, onWay }: { words: string; onWay: (w: Way) => void }) {
  const [who, setWho] = useState(lastHere);
  const [password, setPassword] = useState('');
  const { busy, wrong, onSubmit } = useStep(() => signIn(who, password));
  return (
    <form onSubmit={onSubmit}>
      <h2>Sign in</h2>
      {words && !wrong && <div className="notice"><Icon name="info" /><p className="grow">{words}</p></div>}
      {!words && !lastHere() && (
        <div className="notice">
          <Icon name="info" />
          <div className="grow">
            <b>First time here?</b> Then you have no password yet. Join with the family code, and choose one yourself.
            <div><button type="button" className="button quiet" onClick={() => onWay('join')}>Join with a family code</button></div>
          </div>
        </div>
      )}
      <WhoAreYou value={who} onChange={setWho} />
      <Password label="Password" value={password} onChange={setPassword} />
      {wrong}
      <button className="button wide" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <div className="door-more">
        {(words || lastHere()) && <button type="button" className="link" onClick={() => onWay('join')}>Join with a family code</button>}
        <button type="button" className="link" onClick={() => onWay('reset')}>Forgot your password?</button>
      </div>
    </form>
  );
}

function Join({ linked, onBack, onFull }: { linked: string; onBack: () => void; onFull: (code: string) => void }) {
  const [code, setCode] = useState(linked);
  const [family, setFamily] = useState<Family | null>(null);
  const [who, setWho] = useState('');
  const [password, setPassword] = useState('');
  const { busy, wrong, onSubmit } = useStep(async () => {
    if (family) {
      // Whoever is new sees first how to keep the budget safe.
      history.replaceState(null, '', '#/security?show=new');
      return join(code, who, password).catch((error) => {
        history.replaceState(null, '', '#/');
        throw error;
      });
    }
    const found = await checkCode(code);
    const free = [...PEOPLE.keys()].filter((account) => !found.taken.includes(account));
    // Both of you are in already, so this code can only be for a new password.
    if (!free.length) return onFull(code);
    setWho(free.length === 1 ? free[0] : '');
    setFamily(found);
  });
  return (
    <form onSubmit={onSubmit}>
      {family ? (
        <>
          <h2>Join {family.name}</h2>
          <WhoAreYou value={who} onChange={setWho} family={family} />
          <Password label="Choose a password" value={password} onChange={setPassword} fresh={MIN_PASSWORD} />
          <p className="small soft" style={{ marginTop: 14 }}>Choose one that you use nowhere else, and not your bank’s. No e-mail address is needed and none is kept. If you forget the password, your spouse can make a new family code in Settings.</p>
        </>
      ) : (
        <>
          <h2>Join with a family code</h2>
          <Code value={code} onChange={setCode} />
        </>
      )}
      {wrong}
      <button className="button wide" disabled={busy}>{busy ? 'One moment…' : family ? 'Join and open the budget' : 'Next'}</button>
      <div className="door-more"><button type="button" className="link" onClick={onBack}>Back to sign in</button></div>
    </form>
  );
}

function Reset({ linked, onBack }: { linked: string; onBack: () => void }) {
  const [code, setCode] = useState(linked);
  const [who, setWho] = useState(lastHere);
  const [password, setPassword] = useState('');
  const { busy, wrong, onSubmit } = useStep(() => resetPassword(code, who, password));
  return (
    <form onSubmit={onSubmit}>
      <h2>Choose a new password</h2>
      {!linked && <p className="soft">Ask your spouse for a code: in the app, under Settings, they tap “Make a family code”.</p>}
      <Code value={code} onChange={setCode} />
      <WhoAreYou value={who} onChange={setWho} />
      <Password label="New password" value={password} onChange={setPassword} fresh={MIN_PASSWORD} />
      <p className="small soft" style={{ marginTop: 14 }}>This signs you out on every other device and takes your sign-in code off, if you had one.</p>
      {wrong}
      <button className="button wide" disabled={busy}>{busy ? 'One moment…' : 'Save and sign in'}</button>
      <div className="door-more"><button type="button" className="link" onClick={onBack}>Back to sign in</button></div>
    </form>
  );
}
