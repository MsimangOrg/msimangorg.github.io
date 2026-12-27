import type { Device, Safety } from './types.ts';

const MACHINES: [RegExp, string][] = [
  [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android.*Mobile/, 'Android phone'], [/Android/, 'Android tablet'],
  [/Windows/, 'Windows computer'], [/Macintosh/, 'Mac'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux computer'],
];
/** Most browsers also call themselves Chrome or Safari, so those two come last. */
const BROWSERS: [RegExp, string][] = [
  [/SamsungBrowser/, 'Samsung Internet'], [/HuaweiBrowser/, 'Huawei Browser'], [/Edg(A|iOS)?\//, 'Edge'], [/OPR\/|OPT\//, 'Opera'],
  [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari'],
];

/** "iPhone, Safari", from what a browser says about itself. */
export function deviceName(agent: string): string {
  const find = (list: [RegExp, string][]) => list.find(([mark]) => mark.test(agent))?.[1];
  return [find(MACHINES), find(BROWSERS)].filter(Boolean).join(', ') || 'Unknown device';
}

type SignIns = Pick<Safety, 'devices' | 'codes'>;
/** Someone who is typing the sign-in code right now is not stuck at it yet. */
const TYPING = 5 * 60_000;

/**
 * Sign-ins with your name to ask you about. Without a sign-in code that is every one you have not said
 * is yours. With one, nobody gets in on a password alone, so only someone who got stuck at the code counts.
 */
export const strangers = ({ devices, codes }: SignIns, me: string, known: string[], now: number): Device[] =>
  devices.filter((d) => !d.here && !known.includes(d.id) && (d.stopped ? now - Date.parse(d.since) > TYPING : !codes.includes(me)));

/** The sign-ins this device takes for yours. The first time, and with a sign-in code, that is everyone who got in. */
export function knownNow({ devices, codes }: SignIns, me: string, known: string[] | null): string[] {
  const all = known === null || codes.includes(me);
  return devices.filter((d) => known?.includes(d.id) || (all && !d.stopped)).map((d) => d.id);
}
