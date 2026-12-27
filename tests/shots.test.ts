import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyChange, type Change } from '../src/data/changes.ts';
import { statementChanges, statementDrafts } from '../src/import/drafts.ts';
import { planStatement } from '../src/import/match.ts';
import type { Shot, ShotRow } from '../src/import/screenshot.ts';
import { byAccount, countedAlready, figuresOn, joinShots, sameDay, shotDrafts, shotTxns } from '../src/import/shots.ts';
import type { Statement } from '../src/import/types.ts';
import { balanceNow, lastUpdate } from '../src/lib/month.ts';
import type { Balance, Data } from '../src/lib/types.ts';
import { balance, sampleData, txn } from './sample.ts';

const TODAY = '2027-02-10';
const row = (on_date: string, what: string, amount: number, dateSeen = true): ShotRow => ({ on_date, what, amount, dateSeen });
const shot = (rows: ShotRow[], over: Partial<Shot> = {}): Shot => ({ on: TODAY, account: null, balance: null, available: null, credit: null, rows, ...over });
const after = (data: Data, changes: Change[]) => changes.reduce(applyChange, data);
const statement = (account: string, on_date: string, amount: number): Balance => ({ ...balance(account, on_date, amount), source: 'statement' });

describe('several screenshots at once', () => {
  it('count a payment once where they overlap, and twice when it happened twice', () => {
    const one = shot([row('2027-02-10', 'Bus Fare', -20), row('2027-02-10', 'Bus Fare', -20), row('2027-02-09', 'Sample Spar', -80)]);
    const two = shot([row('2027-02-09', 'Sample Spar', -80), row('2027-02-08', 'Sample Cafe', -35)]);
    expect(joinShots([one, two]).rows.map((r) => r.amount)).toEqual([-20, -20, -80, -35]);
  });

  it('take a date or a name that is cut off on one from the other', () => {
    const one = shot([row('2027-02-10', 'Bus Fare', -20), row('2027-02-10', 'Sample Spar', -80, false)]);
    const two = shot([row('2027-02-10', '', -20), row('2027-02-07', 'Sample Spar', -80)]);
    expect(joinShots([two, one]).rows).toEqual([row('2027-02-10', 'Bus Fare', -20), row('2027-02-07', 'Sample Spar', -80)]);
    expect(joinShots([one, two]).rows).toEqual([row('2027-02-10', 'Bus Fare', -20), row('2027-02-07', 'Sample Spar', -80)]);
  });

  it('stay with their bank, also after scrolling down', () => {
    const groups = byAccount([shot([], { account: 'FNB', available: 500 }), shot([row('2027-02-10', 'Sample Shop', -10)]), shot([], { account: 'Capitec', available: 70 })], sampleData());
    expect(groups.map((g) => [g.account, g.available, g.rows.length])).toEqual([['FNB', 500, 1], ['Capitec', 70, 0]]);
  });

  it('show the balance of the newest day', () => {
    const joined = joinShots([shot([], { on: '2027-02-08', available: 100 }), shot([], { available: 70 })]);
    expect(joined).toMatchObject({ on: TODAY, available: 70 });
  });
});

describe('the bank, when no screenshot names it', () => {
  const rows = [row('2027-02-09', 'Sample Spar', -80), row('2027-02-08', 'Sample Cafe', -35), row('2027-02-10', 'Fuel Stop', -300)];
  it('is the account that has these payments already', () => {
    const data = sampleData({ txns: [txn('Capitec', '2027-02-09', -80), txn('Capitec', '2027-02-08', -35)] });
    expect(byAccount([shot(rows)], data)[0].account).toBe('Capitec');
  });
  it('stays open when that is not clear', () => {
    expect(byAccount([shot(rows)], sampleData())[0].account).toBeNull();
    const data = sampleData({ txns: [txn('Capitec', '2027-02-09', -80), txn('FNB', '2027-02-08', -35)] });
    expect(byAccount([shot(rows)], data)[0].account).toBeNull();
  });
});

describe('what is in the app already', () => {
  const check = (rows: ShotRow[], over: Partial<Data>, account = 'Capitec') => shotDrafts(shot(rows), account, sampleData(over)).map((d) => (d.on ? 'new' : d.sure ? 'here' : 'ask'));

  it('is not saved again', () => {
    const txns = [txn('Capitec', '2027-02-09', -80, 'food', { what: 'Groceries' }), txn('Capitec', '2027-02-10', -35, null, { what: 'Sample Cafe', source: 'screenshot' })];
    expect(check([row('2027-02-09', 'Sample Spar', -80), row('2027-02-10', 'Sample Cafe', -35), row('2027-02-10', 'Sample Spar', -12)], { txns })).toEqual(['here', 'here', 'new']);
    // The other account has nothing to do with it.
    expect(check([row('2027-02-09', 'Sample Spar', -80)], { txns }, 'FNB')).toEqual(['new']);
  });

  it('is asked about when the day is another one', () => {
    const txns = [txn('Capitec', '2027-02-08', -29, null, { what: 'Prepaid Airtime', source: 'screenshot' })];
    expect(check([row('2027-02-10', 'Prepaid Airtime', -29)], { txns })).toEqual(['ask']);
    // With both on the picture, each goes with its own.
    expect(check([row('2027-02-10', 'Prepaid Airtime', -29), row('2027-02-08', 'Prepaid Airtime', -29)], { txns })).toEqual(['new', 'here']);
    // The same amount somewhere else is something else.
    expect(check([row('2027-02-10', 'Corner Cafe', -29)], { txns })).toEqual(['new']);
  });

  it('is asked about when the day could not be read', () => {
    expect(check([row(TODAY, 'Sample Spar', -80, false)], { txns: [txn('Capitec', TODAY, -80, null, { what: 'Sample Spar', source: 'screenshot' })] })).toEqual(['ask']);
  });

  it('can have the bank fee in it, on the statement only', () => {
    const onStatement = txn('Capitec', '2027-02-03', -210, null, { what: 'Cash Sent Sample', source: 'statement', confirmed: true });
    const balances = [statement('Capitec', '2027-02-05', 900)];
    expect(check([row('2027-02-03', 'Cash Sent', -200)], { txns: [onStatement], balances })).toEqual(['here']);
    expect(check([row('2027-02-03', 'Corner Cafe', -200)], { txns: [onStatement], balances })).toEqual(['new']);
    expect(check([row('2027-02-03', 'Cash Sent', -200)], { txns: [{ ...onStatement, source: 'typed', confirmed: false }], balances })).toEqual(['new']);
  });

  it('cannot be on a statement that ends before it', () => {
    const txns = [txn('Capitec', '2027-02-05', -29, null, { what: 'Prepaid Airtime', source: 'statement', confirmed: true })];
    const balances = [statement('Capitec', '2027-02-05', 900)];
    expect(check([row('2027-02-07', 'Prepaid Airtime', -29)], { txns, balances })).toEqual(['new']);
    expect(check([row('2027-02-05', 'Prepaid Airtime', -29)], { txns, balances })).toEqual(['here']);
  });
});

describe('saving a screenshot', () => {
  beforeEach(() => void vi.useFakeTimers({ now: new Date(`${TODAY}T15:00:00Z`) }));
  afterEach(() => void vi.useRealTimers());

  const rows = [row('2027-02-10', 'Checkers Sample', -80), row('2027-02-10', 'Unheard Of', -12)];
  const start = sampleData({ balances: [balance('Capitec', '2027-02-10', 1000)] });

  it('suggests a category, and takes the name and the category someone gives', () => {
    const drafts = shotDrafts(shot(rows), 'Capitec', start);
    expect(drafts.map((d) => [d.what, d.line_id])).toEqual([['Checkers Sample', 'food'], ['Unheard Of', null]]);
    const named = [{ ...drafts[0], what: ' Bread and milk ' }, { ...drafts[1], what: '', line_id: 'fuel' }];
    expect(shotTxns(named, 'Capitec', start, false)).toMatchObject([
      { account: 'Capitec', on_date: '2027-02-10', amount: -80, what: 'Bread and milk', line_id: 'food', source: 'screenshot', confirmed: false, ext_key: null },
      { what: 'fuel', line_id: 'fuel' },
    ]);
    expect(shotTxns([{ ...drafts[0], on: false }], 'Capitec', start, false)).toEqual([]);
  });

  it('takes the payments off the balance of that day, unless it counted them already', () => {
    const drafts = shotDrafts(shot(rows), 'Capitec', start);
    const saved = (counted: boolean) => balanceNow(after(start, [{ do: 'add-txns', rows: shotTxns(drafts, 'Capitec', start, counted) }]), 'Capitec')!.amount;
    expect([saved(false), saved(true)]).toEqual([908, 1000]);
    expect(sameDay(drafts, 'Capitec', start)).toHaveLength(2);
    expect(sameDay(drafts, 'Capitec', sampleData({ balances: [balance('Capitec', '2027-02-09', 1000)] }))).toEqual([]);
  });

  it('guesses from the money that is gone without a record whether the balance counted them', () => {
    const month = (now: number) => sampleData({
      txns: [txn('Capitec', '2027-01-25', 10000, 'pay2')],
      balances: [balance('Capitec', '2027-01-24', 500), balance('Capitec', '2027-02-10', now)],
    });
    const guess = (now: number, on = rows) => {
      const data = month(now);
      return countedAlready(shotDrafts(shot(on), 'Capitec', data), 'Capitec', data, TODAY);
    };
    expect(guess(10500 - 92)).toBe(true);
    expect(guess(10500)).toBe(false);
    // An earlier payment on the same screenshot explains the difference, so these came after the balance.
    expect(guess(10500 - 100, [...rows, row('2027-02-08', 'Earlier Shop', -100)])).toBe(false);
  });

  it('counts as an update of that account', () => {
    const txns = [txn('Capitec', '2027-02-11', -5, null, { source: 'screenshot', created_at: '2027-02-11T09:00:00Z' })];
    expect(lastUpdate({ ...start, txns }, 'Capitec')).toMatchObject({ on: '2027-02-11', checked: '2027-02-10' });
  });

  it('keeps the name someone gave when the statement comes', () => {
    const mine = txn('Capitec', '2027-02-10', -80, 'food', { id: 'mine', what: 'Bread and milk', source: 'screenshot' });
    const data = sampleData({ balances: [], txns: [mine] });
    const s: Statement = { account: 'Capitec', from: '2027-02-01', to: '2027-02-26', opening: 500, closing: 420, pending: [], rows: [{ on_date: '2027-02-11', what: 'Checkers Sample', amount: -80, fee: 0, balance: 420, hint: '' }] };
    const plan = planStatement(s, data.txns);
    const { posted, pending } = statementDrafts(s, plan, data);
    const [saved, ...others] = after(data, statementChanges(s, plan, posted, pending, [], [], data)).txns;
    expect(others).toEqual([]);
    expect(saved).toMatchObject({ id: 'mine', what: 'Bread and milk', line_id: 'food', on_date: '2027-02-11', confirmed: true });
  });
});

describe('the figures on a screenshot', () => {
  it('are filled in the way someone would type them', () => {
    expect(figuresOn(shot([], { available: 27000, balance: -13000.5 }), 40000)).toEqual({ available: '27000', balance: '13000.50', minus: true });
    expect(figuresOn(shot([], { balance: 250 }), 40000)).toEqual({ balance: '250', minus: null });
    expect(figuresOn(shot([], { available: 1234.5 }), null)).toEqual({ balance: '1234.50' });
    expect(figuresOn(shot([]), null)).toEqual({});
  });
});
