import { MIN_PASSWORD, PEOPLE, cleanCode, loginEmail, tooEasy } from '../../supabase/functions/family/login.ts';
import { DATABASE_URL, db, send, unreachable } from './client.ts';
import { used } from './lock.ts';

export { MIN_PASSWORD, PEOPLE };

const PASSWORD_WEAK = 'That password is too easy to guess. Three or four words that do not belong together work well.';
const TOO_MANY = 'Too many tries. Wait a few minutes, then try again.';
const NOT_NOW = 'That did not work. Try again in a minute.';
/** What the family function answers. */
const REASONS: Record<string, string> = {
  code_not_valid: 'That code is not right, or it has expired. Ask for a new one.',
  not_joined: 'That one of you has not joined yet. Go back and choose “Join with a family code”.',
  password_length: `Use a password of ${MIN_PASSWORD} to 72 characters.`,
  password_weak: PASSWORD_WEAK,
  family_full: 'Both of you have joined already. If you forgot your password, choose “Forgot your password?” instead.',
  account_not_known: 'Choose who you are first.',
  account_taken: 'That one of you has joined already. If you forgot your password, choose “Forgot your password?” instead.',
};
const WRONG_CODE = 'That code is not right. Wait for the next one and try again.';
const SIGNED_OUT = 'This device was signed out. Sign in again first.';
/** What the login service answers. */
const PROBLEMS: Record<string, string> = {
  invalid_credentials: 'That is not the password of the one you chose. Check both and try again.',
  mfa_verification_failed: WRONG_CODE,
  mfa_challenge_expired: WRONG_CODE,
  mfa_ip_address_mismatch: 'Your phone changed networks halfway. Try once more.',
  same_password: 'That is the password you have now. Choose another one.',
  weak_password: PASSWORD_WEAK,
  reauthentication_needed: 'Sign out and in again first. Then change your password.',
  session_not_found: SIGNED_OUT,
  refresh_token_not_found: SIGNED_OUT,
};

/** A problem already put in words for the person. */
export class LoginError extends Error {}

interface Problem {
  name: string;
  status?: number;
  code?: string;
}
/** Goes on when there is no problem, and otherwise says what it is. */
function check(error: Problem | null, other = NOT_NOW): void {
  if (!error) return;
  if (error.status === 429) throw new LoginError(TOO_MANY);
  throw new LoginError(error.name === 'AuthRetryableFetchError' ? unreachable() : (PROBLEMS[error.code ?? ''] ?? other));
}

/* ---------- with a family code ---------- */

export interface Family {
  name: string;
  /** The accounts of whoever joined already. */
  taken: string[];
}

async function ask<T>(body: Record<string, string>): Promise<T> {
  let response: Response;
  try {
    response = await send(`${DATABASE_URL}/functions/v1/family`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new LoginError(unreachable());
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new LoginError(REASONS[answer.error] ?? 'The sign-in service had a problem. Wait a minute and try again.');
  return answer as T;
}

export const checkCode = (code: string) => ask<Family>({ action: 'check', code: cleanCode(code) });

export async function join(code: string, account: string, password: string): Promise<void> {
  await ask({ action: 'join', code: cleanCode(code), account, password });
  await signIn(account, password);
}

export async function resetPassword(code: string, account: string, password: string): Promise<void> {
  await ask({ action: 'reset', code: cleanCode(code), account, password });
  await signIn(account, password);
}

/* ---------- signing in ---------- */

const WHO = 'family-budget-who';
/** Which of the two signed in here last. */
export const lastHere = (): string => localStorage.getItem(WHO) ?? '';

export async function signIn(account: string, password: string): Promise<void> {
  // Whoever signs in is there, so the lock on this device starts counting from now.
  used();
  const { error } = await db.auth.signInWithPassword({ email: loginEmail(account), password });
  check(error, 'Signing in did not work. Try again in a minute.');
  localStorage.setItem(WHO, account);
  typedAt = performance.now();
}

const digits = (code: string) => code.replace(/\D/g, '');

/** The second step, on a device where the password was right. */
export async function typeCode(code: string): Promise<void> {
  used();
  const { data } = await db.auth.getSession();
  const factorId = data.session?.user.factors?.find((f) => f.status === 'verified')?.id;
  if (!factorId) throw new LoginError(SIGNED_OUT);
  check((await db.auth.mfa.challengeAndVerify({ factorId, code: digits(code) })).error);
}

/* ---------- is it really you ---------- */

/** When the password was last typed here. Nobody can set this clock back. */
let typedAt = -Infinity;

/** Asks for something that the database only gives to whoever knows the password. */
async function withPassword<T>(what: 'right_password' | 'make_family_code', password: string): Promise<T> {
  const { data, error, status } = await db.rpc(what, { password });
  if (error) {
    throw new LoginError(
      error.message === 'too_many_tries' ? 'Too many wrong passwords. Try again in an hour.' : error.code === '42501' ? SIGNED_OUT : status === 0 ? unreachable() : NOT_NOW,
    );
  }
  if (!data) throw new LoginError('That is not the password you have now.');
  typedAt = performance.now();
  return data as T;
}

export const makeFamilyCode = (password: string) => withPassword<string>('make_family_code', password);

/* ---------- the sign-in code ---------- */

export interface CodeSetup {
  id: string;
  /** To type over, when a link or a picture does not work. */
  key: string;
  /** Opens an authenticator app on this phone. */
  link: string;
  /** For the camera of a phone, when this is a computer. */
  picture: string;
}

const APP = 'Family budget';
const STARTED = 'family-budget-code';
/** A phone may close this page while the authenticator app is open. For a while the same key is still good. */
const HALFWAY = 15 * 60_000;
function halfway(): CodeSetup | null {
  const { at, ...setup } = JSON.parse(sessionStorage.getItem(STARTED) ?? '{"at":0}');
  return Date.now() - at < HALFWAY ? setup : null;
}

async function factors() {
  const { data, error } = await db.auth.mfa.listFactors();
  check(error);
  return data!.all;
}

/** Not when it was typed a moment ago, and not again halfway. */
export const asksPassword = (): boolean => performance.now() - typedAt > 5 * 60_000 && !halfway();

/** Without the password, whoever finds your phone open could add an authenticator app of their own and shut you out. */
export async function startCode(password: string | null): Promise<CodeSetup> {
  if (password !== null) await withPassword('right_password', password);
  const unfinished = (await factors()).filter((f) => f.status !== 'verified');
  const kept = halfway();
  if (kept && unfinished.some((f) => f.id === kept.id)) return kept;
  for (const f of unfinished) check((await db.auth.mfa.unenroll({ factorId: f.id })).error);
  const { data, error } = await db.auth.mfa.enroll({ factorType: 'totp', friendlyName: APP, issuer: APP });
  check(error);
  const { qr_code, secret, uri } = data!.totp;
  // The colours are inside style attributes, which not every browser takes from a picture.
  const drawing = qr_code.slice(qr_code.indexOf(',') + 1).replace(/style="fill:(\w+);stroke:none"/g, 'fill="$1"');
  // In that app it stands under the person's name, without the made-up address behind it.
  const link = uri.replace(/(%40|@)family\.invalid/, '');
  const setup = { id: data!.id, key: secret, link, picture: `data:image/svg+xml,${encodeURIComponent(drawing)}` };
  sessionStorage.setItem(STARTED, JSON.stringify({ ...setup, at: Date.now() }));
  return setup;
}

export async function finishCode(factorId: string, code: string): Promise<void> {
  check((await db.auth.mfa.challengeAndVerify({ factorId, code: digits(code) })).error);
  sessionStorage.removeItem(STARTED);
}

/** Asks for a code first, so a phone that someone left open is not enough to take it off. */
export async function stopCode(code: string): Promise<void> {
  for (const { id: factorId, status } of await factors()) {
    if (status === 'verified') check((await db.auth.mfa.challengeAndVerify({ factorId, code: digits(code) })).error);
    check((await db.auth.mfa.unenroll({ factorId })).error);
  }
  await db.auth.refreshSession();
}

/* ---------- a new password ---------- */

export async function changePassword(old: string, next: string, familyName: string): Promise<void> {
  if (tooEasy(next, familyName)) throw new LoginError(PASSWORD_WEAK);
  await withPassword('right_password', old);
  // This signs out every other device as well.
  check((await db.auth.updateUser({ password: next, current_password: old })).error);
}
