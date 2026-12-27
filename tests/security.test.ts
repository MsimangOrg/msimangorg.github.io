import { afterEach, describe, expect, it, vi } from 'vitest';
import { MIN_PASSWORD, PEOPLE, cleanCode, loginEmail, tooEasy } from '../supabase/functions/family/login.ts';
import { noLongerUsed, onIdle, unused, used } from '../src/data/lock.ts';
import { hideAmounts, mask, rand, randCents, randShort, unhidden } from '../src/lib/money.ts';
import { deviceName, knownNow, strangers } from '../src/lib/safety.ts';
import type { Device, Safety } from '../src/lib/types.ts';

type SignIns = Pick<Safety, 'devices' | 'codes'>;

describe('passwords', () => {
  it('refuses what is quickly guessed', () => {
    const easy = [
      '0821234567', '1990-04-23 07', '8001015009087', 'aaaaaaaaaaaa', 'abababababab', 'abcdefghijkl', 'qwertyuiop12', '12345qwerty', '1q2w3e4r5t6y',
      'Password2027', 'P@ssw0rd2027!', 'passwordpasswordpassword', 'iloveyou2027', 'ILoveJesus2027', 'Budget2027!', 'family budget', 'Kaizer Chiefs 1970', 'Capitec1234',
      'HubbyAndWifey', 'hubbywifey4ever', 'Forever Together 2027', 'Hlongwane2027', 'Hl0ngw4neBudget!', 'hlongwane.family.1990',
    ];
    for (const password of easy) expect(tooEasy(password, 'Hlongwane Budget'), password).toBe(true);
  });

  it('takes words that do not belong together, and what a password keeper makes', () => {
    const fine = ['purple kettle mountain', 'Lamp-River-Seven-Goat', 'my dog eats 4 shoes', 'hubdyb-3cuwqo-gyrvan', 'k9#Vq2!xLmTz', 'Umfula ugcwele izinhlanzi'];
    for (const password of fine) {
      expect(tooEasy(password, 'Hlongwane Budget'), password).toBe(false);
      expect(password.length).toBeGreaterThanOrEqual(MIN_PASSWORD);
    }
  });

  it('only counts a surname against the family it belongs to', () => {
    expect(tooEasy('Hlongwane2027', 'Hlongwane Budget')).toBe(true);
    expect(tooEasy('Hlongwane2027', 'Sample Budget')).toBe(false);
  });
});

describe('names and codes', () => {
  it('are fixed: one name for each account', () => {
    expect([...PEOPLE.values()]).toEqual(['Hubby', 'Wifey']);
    expect([loginEmail('FNB'), loginEmail('Capitec')]).toEqual(['hubby@family.invalid', 'wifey@family.invalid']);
  });
  it('take a code however it is typed', () => {
    expect(cleanCode(' abcd-efgh jklm')).toBe('ABCDEFGHJKLM');
  });
});

describe('devices', () => {
  it('have a name people recognise', () => {
    const cases: [string, string][] = [
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', 'iPhone, Safari'],
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148', 'iPhone'],
      ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1', 'iPhone, Chrome'],
      ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 'Android phone, Chrome'],
      ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36', 'Android phone, Samsung Internet'],
      ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0', 'Windows computer, Edge'],
      ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:145.0) Gecko/20100101 Firefox/145.0', 'Mac, Firefox'],
      ['curl/8.7.1', 'Unknown device'], ['', 'Unknown device'],
    ];
    for (const [agent, name] of cases) expect(deviceName(agent)).toBe(name);
  });

  const now = Date.parse('2027-01-10T12:00:00Z');
  const device = (id: string, over: Partial<Device> = {}): Device => ({ id, device: '', since: '2027-01-10T11:00:00Z', used: '2027-01-10T11:00:00Z', here: false, stopped: false, ...over });
  const ask = (safety: SignIns, known: string[] | null) => strangers(safety, 'me', knownNow(safety, 'me', known), now).map((d) => d.id);

  it('that are new are asked about once', () => {
    const before: SignIns = { devices: [device('phone', { here: true }), device('laptop')], codes: [] };
    expect(ask(before, null)).toEqual([]);
    const known = knownNow(before, 'me', null);
    const after: SignIns = { devices: [...before.devices, device('new')], codes: [] };
    expect(ask(after, known)).toEqual(['new']);
    expect(ask(after, [...known, 'new'])).toEqual([]);
  });

  it('are fine with a sign-in code, except where someone only had the password', () => {
    const safety: SignIns = {
      devices: [device('phone', { here: true }), device('new'), device('stuck', { stopped: true }), device('typing', { stopped: true, since: '2027-01-10T11:58:00Z' })],
      codes: ['me'],
    };
    expect(ask(safety, ['phone'])).toEqual(['stuck']);
    expect(ask(safety, null)).toEqual(['stuck']);
    // The other person's code does not protect your login.
    expect(ask({ ...safety, codes: ['you'] }, ['phone'])).toEqual(['new', 'stuck']);
  });

  it('that are gone are forgotten', () => {
    expect(knownNow({ devices: [device('phone', { here: true })], codes: [] }, 'me', ['phone', 'old'])).toEqual(['phone']);
  });
});

describe('when nobody uses the app', () => {
  const none = { key: null, after: null, not: false };
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('counts the minutes, and trusts neither an empty memory nor a clock that was set back', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v), removeItem: (k: string) => kept.delete(k) });
    vi.useFakeTimers({ now: new Date('2027-01-10T12:00:00Z') });
    expect(unused()).toBeGreaterThan(1_000_000);
    used();
    expect(unused()).toBe(0);
    vi.setSystemTime(new Date('2027-01-10T12:07:00Z'));
    expect(unused()).toBe(7);
    vi.setSystemTime(new Date('2027-01-10T11:00:00Z'));
    expect(unused()).toBe(Infinity);
    vi.setSystemTime(new Date('2027-01-10T12:00:00Z'));
    noLongerUsed();
    expect(unused()).toBeGreaterThan(1_000_000);
  });

  it('locks where there is a lock, and signs out where a device cannot check anyone', () => {
    expect(onIdle({ ...none, key: 'k' }, true)).toEqual({ does: 'lock', after: 5 });
    expect(onIdle({ ...none, key: 'k', after: 15 }, true)).toEqual({ does: 'lock', after: 15 });
    expect(onIdle(none, false)).toEqual({ does: 'sign-out', after: 30 });
    expect(onIdle({ ...none, after: 60 }, false)).toEqual({ does: 'sign-out', after: 60 });
    expect(onIdle({ ...none, after: 0 }, false).does).toBe('nothing');
    expect(onIdle(none, true).does).toBe('nothing');
  });
});

describe('hidden amounts', () => {
  afterEach(() => hideAmounts(false));
  it('show nothing, not even how large they are', () => {
    hideAmounts(true);
    const dots = 'R\u2022\u2022\u2022';
    expect([rand(5), rand(-1234567), randCents(-12.34), randShort(30000)]).toEqual([dots, dots, dots, dots]);
    expect(randShort(0)).toBe('R0');
    const real = unhidden(() => `${rand(-1250)} of ${randCents(99.9)}`);
    expect(real).toBe('\u2212R1,250 of R99.90');
    expect(mask(real)).toBe(`${dots} of ${dots}`);
    expect(rand(5)).toBe(dots);
    hideAmounts(false);
    expect(mask(real)).toBe(real);
  });
});
