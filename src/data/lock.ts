/*
 * The lock on this device. The phone itself checks the face, the finger or the phone's own code, and only
 * tells the app that it was right. It keeps out whoever picks up a phone that is lying open. It is no match
 * for someone who can take the phone apart: for that, sign the phone out from another device.
 */

export interface LockSettings {
  /** What the phone knows its owner by. Null without a lock. */
  key: string | null;
  /** Minutes without use before it locks, or signs out where the device cannot check anyone. 0 is never. Null is not chosen yet. */
  after: number | null;
  /** Someone decided that this device needs no lock. */
  not: boolean;
}

const LOCK = 'family-budget-lock';
const USED = 'family-budget-used';
const NONE: LockSettings = { key: null, after: null, not: false };
const MINUTE = 60_000;

export function readLock(): LockSettings {
  try {
    return { ...NONE, ...JSON.parse(localStorage.getItem(LOCK) ?? '{}') };
  } catch {
    return NONE;
  }
}
export const saveLock = (settings: LockSettings): void => localStorage.setItem(LOCK, JSON.stringify(settings));

/** Somebody is using the app right now. */
export const used = (): void => localStorage.setItem(USED, String(Date.now()));
/** For how many minutes nobody has. A clock that was set back proves nothing, so that counts as endless. */
export function unused(): number {
  const gone = (Date.now() - Number(localStorage.getItem(USED) ?? 0)) / MINUTE;
  return gone < -1 ? Infinity : gone;
}
/** Once it is locked, the clock of the phone no longer matters. */
export const noLongerUsed = (): void => localStorage.removeItem(USED);

/** What happens when nobody uses the app: it locks, it signs out, or nothing. */
export function onIdle({ key, after }: LockSettings, can: boolean): { does: 'lock' | 'sign-out' | 'nothing'; after: number } {
  if (key) return { does: 'lock', after: after || 5 };
  // Where the phone could lock, that is up to the person. A computer that cannot may be anyone's.
  if (!can && after !== 0) return { does: 'sign-out', after: after ?? 30 };
  return { does: 'nothing', after: 0 };
}

/* ---------- asking the phone ---------- */

export async function canCheck(): Promise<boolean> {
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));
const toText = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const toBytes = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Lets the phone make a key that only its owner can use. Null when that did not happen. */
export async function makeKey(name: string): Promise<string | null> {
  try {
    const made = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Family budget' },
        user: { id: random(16), name, displayName: name },
        challenge: random(32),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: MINUTE,
      },
    });
    return made && toText((made as PublicKeyCredential).rawId);
  } catch {
    return null;
  }
}

/** Whether the phone recognised its owner just now. */
export async function isOwner(key: string): Promise<boolean> {
  try {
    const found = await navigator.credentials.get({
      publicKey: { challenge: random(32), allowCredentials: [{ type: 'public-key', id: toBytes(key), transports: ['internal'] }], userVerification: 'required', timeout: MINUTE },
    });
    if (!found) return false;
    // One bit says whether the phone really looked at who it was.
    const said = new Uint8Array(((found as PublicKeyCredential).response as AuthenticatorAssertionResponse).authenticatorData);
    return (said[32] & 4) !== 0;
  } catch {
    return false;
  }
}
