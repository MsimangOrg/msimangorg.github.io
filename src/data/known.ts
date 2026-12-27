import { knownNow, strangers } from '../lib/safety.ts';
import type { Device, Safety } from '../lib/types.ts';

const KNOWN = 'family-budget-known';
const read = (): string[] | null => JSON.parse(localStorage.getItem(KNOWN) ?? 'null');

/** Sign-ins with your name that nobody has said are yours. Remembers the ones that are fine. */
export function toAskAbout(safety: Safety, me: string): Device[] {
  const known = knownNow(safety, me, read());
  localStorage.setItem(KNOWN, JSON.stringify(known));
  return strangers(safety, me, known, Date.now());
}

export const itWasMe = (device: Device): void => localStorage.setItem(KNOWN, JSON.stringify([...(read() ?? []), device.id]));
