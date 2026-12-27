import { describe, expect, it } from 'vitest';
import { NO_FIGURES, alreadyIn, paidLately, readFigures, saveBalance, spotFor, verdict, type Figures, type Known } from '../src/data/balances.ts';
import { applyChange } from '../src/data/changes.ts';
import { updatedWords } from '../src/lib/labels.ts';
import { balanceNow, lastUpdate, monthStatus } from '../src/lib/month.ts';
import type { Data, Txn } from '../src/lib/types.ts';
import { balance, debt, sampleData, txn } from './sample.ts';

const type = (over: Partial<Figures>): Figures => ({ ...NO_FIGURES, ...over });
const read = (over: Partial<Figures>, known: Partial<Known> = {}) => readFigures(type(over), { limit: 40000, expected: -25700, ...known });

describe('an account with one figure', () => {
  it('takes it as it is', () => {
    expect(read({ balance: '1 250,50' }, { limit: null })).toMatchObject({ real: 1250.5, overdrawn: false, askMinus: false });
    expect(read({ balance: '-80' }, { limit: null })).toMatchObject({ real: -80, overdrawn: true });
    expect(read({}, { limit: null }).real).toBeNull();
    expect(read({ balance: 'abc' }, { limit: null }).real).toBeNull();
  });
});

describe('an account with an overdraft', () => {
  it('takes the overdraft off what is available, and sees what is still on its way', () => {
    // The minus is there or was left out, that makes no difference.
    for (const typed of ['-25100', '25100', '\u221225 100']) {
      expect(read({ available: '14300', balance: typed })).toMatchObject({ real: -25700, waiting: 600, overdrawn: true, doubt: null });
    }
    expect(read({ available: '14900', balance: '25100' })).toMatchObject({ real: -25100, waiting: 0, doubt: null });
  });

  it('is happy with only what is available', () => {
    expect(read({ available: '14300' })).toMatchObject({ real: -25700, waiting: 0, overdrawn: true, askMinus: false, doubt: null });
    expect(read({ available: '41250' }, { expected: 1250 })).toMatchObject({ real: 1250, overdrawn: false });
  });

  it('works with only the balance, and asks about the minus', () => {
    expect(read({ balance: '-25700' })).toMatchObject({ real: -25700, overdrawn: true, askMinus: false });
    expect(read({ balance: '25700' })).toMatchObject({ real: -25700, overdrawn: true, askMinus: true });
    expect(read({ balance: '25700', minus: false })).toMatchObject({ real: 25700, overdrawn: false, askMinus: true });
    expect(read({ balance: '300' }, { expected: 250 })).toMatchObject({ real: 300, overdrawn: false, askMinus: true });
    expect(read({ balance: '300' }, { expected: null })).toMatchObject({ real: -300, askMinus: true });
  });

  it('takes payments off a balance that does not show them yet, but only payments that are known', () => {
    expect(read({ balance: '25100' }, { recent: 600 })).toMatchObject({ real: -25700, waiting: 600 });
    expect(read({ balance: '25100' }, { recent: 100 })).toMatchObject({ real: -25100, waiting: 0 });
    // It is simply the balance of an earlier moment.
    expect(read({ balance: '25100' }, { recent: 600, fits: (n) => n === -25100 })).toMatchObject({ real: -25100, waiting: 0 });
  });

  it('knows a balance that was typed in the other box by its minus', () => {
    expect(read({ available: '-25700' })).toMatchObject({ real: -25700, askMinus: false });
    // Unless the overdraft is used up, and a little more.
    expect(read({ available: '-150' }, { expected: -40100 })).toMatchObject({ real: -40150 });
  });

  it('asks when the two figures do not fit the limit, and waits for the answer', () => {
    // The bank lowered it from 40,000 to 30,000.
    const two = { available: '4300', balance: '25100' };
    expect(read(two)).toMatchObject({ real: null, doubt: { apart: 29400, suggested: 29500 } });
    expect(read(two, { asked: 30000 })).toMatchObject({ real: null, doubt: { apart: 29400, suggested: 30000 } });
    expect(read({ ...two, changed: true, limit: '30000' })).toMatchObject({ real: -25700, waiting: 600, newLimit: 30000 });
    expect(read({ ...two, changed: true, limit: '' })).toMatchObject({ real: null, newLimit: null });
    expect(read({ ...two, changed: false })).toMatchObject({ real: -35700, waiting: 10600, newLimit: null });
    // More apart than the limit allows: it went up.
    expect(read({ available: '19900', balance: '25100' })).toMatchObject({ real: null, doubt: { apart: 45000, suggested: 45000 } });
  });

  it('asks when much less is available, by just what a lower limit takes off', () => {
    expect(read({ available: '4300' }, { asked: 30000 })).toMatchObject({ real: null, doubt: { less: 10000, suggested: 30000 } });
    expect(read({ available: '4300' })).toMatchObject({ real: null, doubt: { less: 10000, suggested: 30000 } });
    expect(read({ available: '4300', changed: true, limit: '30 000' })).toMatchObject({ real: -25700, waiting: 0, newLimit: 30000 });
    // A few small payments nobody typed in come on top of it.
    expect(read({ available: '3950' }, { asked: 30000 })).toMatchObject({ real: null, doubt: { less: 10350, suggested: 30000 } });
    // Ordinary spending is no reason to ask.
    expect(read({ available: '11950' }, { asked: 30000 })).toMatchObject({ real: -28050, doubt: null });
  });

  it('does not ask because of one big payment that is known', () => {
    expect(read({ available: '4300', balance: '25700' }, { expected: -35700 })).toMatchObject({ real: -35700, waiting: 10000, doubt: null });
  });

  it('does without an overdraft when it is closed', () => {
    expect(read({ available: '1200', balance: '1250' }, { limit: 0, expected: 1200 })).toMatchObject({ real: 1200, waiting: 50, overdrawn: false, doubt: null });
  });
});

/* ---------- a balance together with a payment ---------- */

const DAY = '2027-02-10';
const START = [balance('Capitec', '2027-02-01', 5000), balance('FNB', '2027-01-24', -21000), balance('Capitec', '2027-01-23', 1000)];
const paid = (id: string, amount: number, on_date = DAY): Txn => txn('Capitec', on_date, amount, 'food', { id, created_at: new Date().toISOString() });

/** Types a payment with the balance after it, the way the form saves it. */
function enter(data: Data, id: string, amount: number, real: number, on_date = DAY, today = DAY): Data {
  const reading = readFigures(type({ balance: String(real) }), { limit: null, expected: null });
  return saveBalance(data, 'Capitec', today, reading, paid(id, amount, on_date)).reduce(applyChange, data);
}
const now = (data: Data) => balanceNow(data, 'Capitec')?.amount;
const gap = (data: Data, today = DAY) => monthStatus(data, '2027-01-25', today).gaps.Capitec;

describe('payments with the balance after them', () => {
  const start = sampleData({ balances: START });

  it('follows them in the order they were made', () => {
    const data = enter(enter(enter(start, 'a', -100, 4900), 'b', -50, 4850), 'c', 300, 5150);
    expect(now(data)).toBe(5150);
    expect(data.balances).toHaveLength(START.length + 3);
    // Whatever comes later without a balance is taken off.
    expect(now(applyChange(data, { do: 'add-txns', rows: [paid('d', -20, '2027-02-11')] }))).toBe(5130);
  });

  it('follows them the other way round, from the newest message to the oldest', () => {
    const data = enter(enter(enter(start, 'c', -30, 4820), 'b', -50, 4850), 'a', -100, 4900);
    expect(now(data)).toBe(4820);
    expect(data.balances).toHaveLength(START.length + 1);
    expect(gap(data)).toBe(gap(start));
  });

  it('puts one that was forgotten in between', () => {
    const data = enter(enter(start, 'a', -100, 4900), 'c', -30, 4820);
    expect(gap(data)).toBe(gap(start) + 50);
    const whole = enter(data, 'b', -50, 4850);
    expect(now(whole)).toBe(4820);
    expect(gap(whole)).toBe(gap(start));
  });

  it('keeps the balance someone gave today when a payment before it is added later', () => {
    const today = sampleData({ balances: [...START, balance('Capitec', DAY, 4900, new Date().toISOString())] });
    // The bank's app still shows the same amount, because the payment was in it.
    const data = enter(today, 'a', -100, 4900);
    expect(now(data)).toBe(4900);
    expect(gap(data)).toBe(gap(start));
  });

  it('dates the balance with the day of the payment', () => {
    const data = enter(start, 'a', -100, 4900, '2027-02-08');
    expect(balanceNow(data, 'Capitec')?.from).toMatchObject({ on_date: '2027-02-08', amount: 4900 });
    // And a payment of an earlier day does not replace the balance of a later one.
    const more = enter(data, 'b', -60, 4000, '2027-02-05');
    expect(balanceNow(more, 'Capitec')).toMatchObject({ amount: 4900, from: { on_date: '2027-02-08' } });
    expect(spotFor(data, paid('b', -60, '2027-02-05'), 5000).earlier).toBe(true);
  });

  it('starts from the first balance it ever gets', () => {
    const none = sampleData({ balances: [] });
    expect(now(enter(none, 'a', -100, 700))).toBe(700);
  });

  it('believes the bank when nothing fits', () => {
    const data = enter(start, 'a', -100, 4400);
    expect(now(data)).toBe(4400);
    expect(gap(data)).toBe(gap(start) + 500);
  });

  it('adds nothing twice when it is saved again', () => {
    const reading = readFigures(type({ balance: '4900' }), { limit: null, expected: null });
    const changes = saveBalance(start, 'Capitec', DAY, reading, paid('a', -100));
    // The balance goes first. If the signal drops after it, only the payment is missing.
    expect(changes.map((c) => c.do)).toEqual(['add-balances', 'add-txns']);
    const half = applyChange(start, changes[0]);
    const again = saveBalance(half, 'Capitec', DAY, reading, paid('a', -100)).reduce(applyChange, half);
    const twice = saveBalance(again, 'Capitec', DAY, reading, paid('a', -100)).reduce(applyChange, again);
    for (const data of [again, twice]) {
      expect(data.txns).toHaveLength(1);
      expect(now(data)).toBe(4900);
      expect(gap(data)).toBe(gap(start));
    }
  });

  it('saves the new overdraft limit with it', () => {
    const data = sampleData({ debts: [debt({ id: 'od', kind: 'overdraft', credit_limit: 40000 })] });
    const reading = read({ available: '4300', changed: true, limit: '30000' });
    const saved = saveBalance(data, 'FNB', DAY, reading).reduce(applyChange, data);
    expect(saved.debts[0].credit_limit).toBe(30000);
    expect(balanceNow(saved, 'FNB')?.amount).toBe(-25700);
  });

  it('saves nothing but the payment when no balance was typed', () => {
    expect(saveBalance(start, 'Capitec', DAY, read({}, { limit: null }), paid('a', -5)).map((c) => c.do)).toEqual(['add-txns']);
    expect(saveBalance(start, 'Capitec', DAY, read({}, { limit: null }))).toEqual([]);
  });
});

describe('what a balance says about the payments', () => {
  it('is glad when everything is there', () => {
    expect(verdict('FNB', 0, 0)).toEqual({ good: true, words: 'It fits: every rand in and out of FNB this month is recorded.' });
    expect(verdict('FNB', 600, 0)).toEqual({ good: true, words: 'Now every rand in and out of FNB this month is recorded.' });
    expect(verdict('FNB', 600, 600).good).toBe(true);
  });

  it('says what is missing', () => {
    expect(verdict('FNB', 0, 450).words).toBe('R450 more left FNB than is recorded here. Is another payment missing?');
    expect(verdict('FNB', 0, 7.5).words).toBe('R7.50 more left FNB than is recorded here. That may be a bank fee.');
    expect(verdict('FNB', 600, 200).words).toBe('R200 that left FNB is still not recorded.');
    expect(verdict('FNB', 0, -900).words).toBe('R900 more is in FNB than the payments here explain. Did money come in?');
    expect(verdict('FNB', -900, -400).words).toBe('R400 that came into FNB is still not recorded.');
    expect(verdict('FNB', 0, -80, true).words).toContain('same balance as before');
    expect([verdict('FNB', 0, 450), verdict('FNB', 600, 200), verdict('FNB', 0, -900)].every((v) => !v.good)).toBe(true);
  });

  it('guesses whether the last balance had a payment in it', () => {
    expect(alreadyIn(300, -299.63)).toBe(true);
    expect(alreadyIn(300, -900)).toBe(false);
    expect(alreadyIn(0, -50)).toBe(false);
    expect(alreadyIn(-400, 400)).toBe(true);
    expect(alreadyIn(300, 300)).toBe(false);
  });

  it('counts what was paid in the last few days', () => {
    const txns = [txn('FNB', DAY, -100), txn('FNB', '2027-02-05', -20), txn('FNB', '2027-02-04', -3), txn('FNB', DAY, 900), txn('FNB', DAY, -7, null, { confirmed: true }), txn('Capitec', DAY, -11)];
    expect(paidLately({ txns }, 'FNB', DAY)).toBe(120);
  });
});

describe('when an account was last updated', () => {
  const at = (day: string, time: string) => new Date(`${day}T${time}:00`).toISOString();

  it('is the time someone typed something in', () => {
    const data = sampleData({ balances: [balance('FNB', DAY, 100, at(DAY, '14:05'))] });
    expect(updatedWords(lastUpdate(data, 'FNB'), DAY)).toBe('updated today at 14:05');
    expect(updatedWords(lastUpdate(data, 'FNB'), '2027-02-11')).toBe('updated yesterday at 14:05');
    expect(updatedWords(lastUpdate(data, 'FNB'), '2027-02-20')).toBe('updated 10 Feb');
    expect(updatedWords(lastUpdate(data, 'Capitec'), DAY)).toBe('not updated yet');
  });

  it('says so when only payments came after the balance', () => {
    const data = sampleData({ balances: [balance('FNB', '2027-02-07', 100, at('2027-02-07', '09:00'))], txns: [txn('FNB', DAY, -20, null, { created_at: at(DAY, '10:30') })] });
    expect(updatedWords(lastUpdate(data, 'FNB'), DAY)).toBe('updated today at 10:30, balance from 7 Feb');
  });

  it('takes a statement for the day it ends on, not the day it was read', () => {
    const data = sampleData({ balances: [{ ...balance('FNB', '2027-01-26', 100, at(DAY, '20:00')), source: 'statement' }] });
    expect(updatedWords(lastUpdate(data, 'FNB'), DAY)).toBe('updated 26 Jan');
  });
});
