import { createClient, type Session } from '@supabase/supabase-js';

/*
 * Both of these are meant to be public. They say where the database is, not how to get in:
 * its own rules only answer to people signed in to the family.
 */
export const DATABASE_URL = 'https://zgjfsfwsbncyzbtezpmx.supabase.co';
const PUBLIC_KEY = 'sb_publishable_K4yqEPxKymgZeUB7sF0xOw_Hq04W8Ta';

/** A weak signal can leave a request hanging for minutes. After half a minute it counts as no connection. */
export const send: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) });

const LOGIN = 'family-budget';
export const db = createClient(DATABASE_URL, PUBLIC_KEY, {
  auth: { storageKey: LOGIN, detectSessionInUrl: false },
  global: { fetch: send },
});

export interface Who {
  id: string;
  /** The password was right, and now the six digits of the sign-in code are still to come. */
  code: boolean;
}
export function whoIs(session: Pick<Session, 'access_token' | 'user'> | null): Who | null {
  if (!session?.user) return null;
  const { aal } = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
  return { id: session.user.id, code: aal !== 'aal2' && !!session.user.factors?.some((f) => f.status === 'verified') };
}
/** Who is signed in on this phone, also while the login service cannot be reached to renew it. */
export function lastSignedIn(): Who | null {
  try {
    return whoIs(JSON.parse(localStorage.getItem(LOGIN) ?? 'null'));
  } catch {
    return null;
  }
}

export const GONE = 'This device was signed out. Sign in again to open the budget.';
let left: ((words: string) => void) | undefined;

/** Tells who is signed in here, at every change. The words, if there are any, are for the sign-in screen. */
export function watchLogin(tell: (now: Who | null, words?: string) => void): () => void {
  left = (words) => tell(null, words);
  const { data } = db.auth.onAuthStateChange((event, session) => {
    // Opened without a connection, a login that needs renewing is first reported as nobody. It is still there.
    tell(whoIs(session) ?? (event === 'INITIAL_SESSION' ? lastSignedIn() : null), event === 'SIGNED_OUT' ? GONE : undefined);
  });
  const otherTab = (e: StorageEvent) => e.key === LOGIN && !e.newValue && tell(null, GONE);
  window.addEventListener('storage', otherTab);
  return () => {
    left = undefined;
    data.subscription.unsubscribe();
    window.removeEventListener('storage', otherTab);
  };
}

/** Keeps nothing on the device, so it can finish a login that is no longer here. */
let leaver: typeof db | undefined;
/** Signs this device out, also without a connection. The words, if there are any, are for the sign-in screen. */
export async function leave(words = ''): Promise<void> {
  const login = localStorage.getItem(LOGIN);
  // It goes off this device before anything else. The library would first try to renew it, and that can take a minute.
  localStorage.removeItem(LOGIN);
  left?.(words);
  if (!login) return;
  // Then the login service may forget it too. It renews it once more when it has run out, or the service would not listen.
  const { access_token, refresh_token } = JSON.parse(login);
  leaver ??= createClient(DATABASE_URL, PUBLIC_KEY, {
    auth: { storageKey: `${LOGIN}-leaving`, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: send },
  });
  const { error } = await leaver.auth.setSession({ access_token, refresh_token });
  if (!error) await leaver.auth.signOut({ scope: 'local' });
}

export const NO_CONNECTION = 'No connection. Check your data or Wi-Fi and try again.';
/** A free database that nobody used for a week is put to sleep, and then looks unreachable. */
export const ASLEEP = 'If nobody used the app for a week, the free database may be asleep: sign in at supabase.com, open the project and choose \u201cResume project\u201d.';
export const unreachable = () => (navigator.onLine ? `The budget cannot be reached. Check your data or Wi-Fi first. ${ASLEEP}` : NO_CONNECTION);
