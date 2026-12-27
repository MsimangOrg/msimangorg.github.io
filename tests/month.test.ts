import { describe, expect, it } from 'vitest';
import { balanceNow, currentMonth, earlyStarts, monthFor, monthStatus, oldBalances, planInput, statementsDue, usedMost } from '../src/lib/month.ts';
import { oldWords } from '../src/lib/labels.ts';
import { limitStep, loansDone, moneyMoves, mostLoanToday, outlook } from '../src/lib/outlook.ts';
import { makePlan } from '../src/lib/plan.ts';
import { balance, sampleData, txn } from './sample.ts';

const JAN = '2027-01-25';

describe('when a month starts', () => {
  const data = sampleData({ txns: [txn('Capitec', '2027-01-24', 10000, 'pay2'), txn('Capitec', '2027-01-24', -300, 'food')] });
  const starts = earlyStarts(data);

  it('starts early only for the account whose salary came early', () => {
    expect(starts).toEqual({ Capitec: { [JAN]: '2027-01-24' } });
    expect(monthFor('2027-01-24', 'Capitec', starts)).toBe(JAN);
    expect(monthFor('2027-01-24', 'FNB', starts)).toBe('2026-12-25');
    expect(monthFor('2027-01-23', 'Capitec', starts)).toBe('2026-12-25');
    expect(currentMonth('2027-01-24', ['FNB', 'Capitec'], starts)).toBe(JAN);
  });

  it('ignores early salaries from before the plan began', () => {
    expect(earlyStarts(sampleData({ txns: [txn('FNB', '2026-12-15', 20000, 'pay1')] }))).toEqual({});
  });
});

describe('balances', () => {
  it('adds what was recorded after the last balance', () => {
    const data = sampleData({
      balances: [balance('FNB', '2027-01-20', 500), balance('FNB', '2027-01-26', 900)],
      txns: [
        txn('FNB', '2027-01-25', -100),
        txn('FNB', '2027-01-26', -50, null, { created_at: '2027-01-26T07:00:00Z' }),
        txn('FNB', '2027-01-26', -70, null, { created_at: '2027-01-26T09:00:00Z' }),
        txn('FNB', '2027-01-27', -30),
      ],
    });
    expect(balanceNow(data, 'FNB')!.amount).toBe(800);
    expect(balanceNow(data, 'FNB', '2027-01-26')!.amount).toBe(400);
    expect(balanceNow(data, 'Capitec')).toBeNull();
  });
});

describe('how the month is going', () => {
  it('is on plan before anything has happened', () => {
    const s = monthStatus(sampleData(), JAN, '2027-01-25');
    // -21,000 + 1,000 + 30,000 in - 24,000 out = 14,000 overdrawn, plus 2% interest.
    expect(s.position).toBe(-20000);
    expect(s.landing).toBe(14280);
    expect(s.target).toBe(14280);
    expect(s.behind).toBe(0);
    expect(s.daily).toMatchObject({ planned: 8000, used: 0, left: 8000, safe: 8000, perDay: 258 });
    expect(s.daysLeft).toBe(31);
  });

  it('stays on plan while spending follows the budget', () => {
    const data = sampleData({
      txns: [txn('FNB', '2027-01-25', 20000, 'pay1'), txn('Capitec', '2027-01-25', 10000, 'pay2'), txn('FNB', '2027-01-26', -9000, 'rent'), txn('Capitec', '2027-01-28', -2500, 'food')],
    });
    const s = monthStatus(data, JAN, '2027-01-28');
    expect(s.position).toBe(-1500);
    expect(s.behind).toBe(0);
    expect(s.daily.left).toBe(5500);
    expect(s.lines.find((l) => l.line.id === 'rent')).toMatchObject({ done: true, left: 0, used: 9000 });
  });

  it('counts overspending against what is left', () => {
    const s = monthStatus(sampleData({ txns: [txn('Capitec', '2027-01-28', -2600, 'fuel')] }), JAN, '2027-01-28');
    expect(s.behind).toBeCloseTo(612, 1);
    expect(s.daily.safe).toBeCloseTo(6000 - 612, 1);
  });

  it('notices money that left without being recorded', () => {
    const data = sampleData();
    data.balances.push(balance('Capitec', '2027-01-27', 250));
    const s = monthStatus(data, JAN, '2027-01-27');
    expect(s.unexplained).toBe(750);
    expect(s.gaps).toEqual({ FNB: 0, Capitec: 750 });
    expect(s.behind).toBeCloseTo(765, 1);
  });

  it('keeps money laid out for others apart', () => {
    const data = sampleData({ txns: [txn('FNB', '2027-01-27', -800, 'others'), txn('FNB', '2027-01-29', 300, 'others')] });
    expect(monthStatus(data, JAN, '2027-01-30').owedBack).toBe(500);
  });

  it('puts the extra a loan needs on that loan\u2019s line', () => {
    const data = sampleData();
    data.debts[1].balance = 38000;
    const s = monthStatus(data, JAN, '2027-01-25');
    const plan = makePlan(planInput(data, JAN, 20000));
    const loanLine = s.lines.find((l) => l.line.id === 'loanpay')!;
    expect(loanLine.planned).toBe(plan.months[0].debts.loan.paid);
    expect(loanLine.planned).toBeGreaterThan(2000);
    expect(s.behind).toBe(0);
  });
});

describe('the plan that follows from this month', () => {
  it('starts from where this month is heading', () => {
    const view = outlook(sampleData(), '2027-01-28');
    expect(view.from).toBe('2027-02-25');
    expect(view.plan!.months[0].overdraft.before).toBe(14280);
    expect(loansDone(view.plan!, view.input!)! <= '2027-07-25').toBe(true);
  });

  it('never counts on the instalment of a loan nobody has filled in', () => {
    const data = sampleData();
    const known = outlook(data, '2027-01-28');
    data.debts[1].balance = null;
    const view = outlook(data, '2027-01-28');
    expect(view.unknown.map((d) => d.id)).toEqual(['loan']);
    expect(view.plan!.months.every((m) => !('loan' in m.debts))).toBe(true);
    expect(view.plan!.months[0].overdraft.paid).toBe(6000);
    expect(known.plan!.months[0].overdraft.paid).toBe(6000);
  });

  it('knows how big the unknown loan may be', () => {
    const data = sampleData();
    data.debts[1].balance = null;
    const view = outlook(data, '2027-01-28');
    const most = mostLoanToday(data, view, data.debts[1], '2027-01-28')!;
    const withLoan = (balance: number) => {
      const filled = structuredClone(data);
      Object.assign(filled.debts[1], { balance, balance_on: '2027-01-28' });
      return outlook(filled, '2027-01-28').plan!.onTime;
    };
    expect(withLoan(most - 10)).toBe(true);
    expect(withLoan(most + 60)).toBe(false);
  });

  it('asks for a lower limit only once the salaries are in', () => {
    const data = sampleData();
    data.debts[0].credit_limit = 30000;
    expect(limitStep(data, outlook(data, '2027-01-25'))).toBeNull();
    data.txns.push(txn('FNB', '2027-01-25', 20000, 'pay1'), txn('Capitec', '2027-01-25', 10000, 'pay2'));
    expect(limitStep(data, outlook(data, '2027-01-26'))).toMatchObject({ now: 30000, next: 15000 });
    data.debts[0].credit_limit = 15000;
    expect(limitStep(data, outlook(data, '2027-01-26'))).toBeNull();
  });

  it('shows which account runs out first', () => {
    const { ends, landing } = outlook(sampleData(), '2027-01-25').status;
    expect(ends).toEqual([{ account: 'FNB', amount: -15280 }, { account: 'Capitec', amount: 1000 }]);
    expect(-ends.reduce((sum, e) => sum + e.amount, 0)).toBe(landing);
  });

  it('says when to move money between the accounts', () => {
    const data = sampleData();
    // Before the salary is in, nobody should move anything away.
    expect(moneyMoves(data, outlook(data, '2027-01-25'))).toEqual([]);
    data.txns.push(txn('Capitec', '2027-01-25', 10000, 'pay2'));
    expect(moneyMoves(data, outlook(data, '2027-01-26'))).toEqual([{ from: 'Capitec', to: 'FNB', amount: 1000, why: 'spare' }]);
    data.lines.find((l) => l.id === 'food')!.amount = 9020;
    expect(moneyMoves(data, outlook(data, '2027-01-26'))).toEqual([{ from: 'FNB', to: 'Capitec', amount: 2050, why: 'short' }]);
  });
});

describe('the places most payments go to', () => {
  const spent = (line: string, times: number, account = 'Capitec', day = '2027-01-20', amount = -50) => Array.from({ length: times }, () => txn(account, day, amount, line));

  it('puts the most used first, for that account only', () => {
    const data = sampleData({ txns: [...spent('fuel', 3), ...spent('food', 5), ...spent('rent', 4, 'FNB')] });
    expect(usedMost(data, 'Capitec', false, '2027-01-26').map((l) => l.id)).toEqual(['food', 'fuel']);
    expect(usedMost(data, 'FNB', false, '2027-01-26').map((l) => l.id)).toEqual(['rent']);
  });

  it('leaves out what is rare, long ago, or the other way round', () => {
    const data = sampleData({ txns: [...spent('fuel', 2), ...spent('food', 5, 'Capitec', '2026-11-01'), ...spent('others', 3, 'Capitec', '2027-01-20', 50)] });
    expect(usedMost(data, 'Capitec', false, '2027-01-26')).toEqual([]);
    expect(usedMost(data, 'Capitec', true, '2027-01-26').map((l) => l.id)).toEqual(['others']);
  });
});

describe('when nobody gave a balance for weeks', () => {
  /** R3,000 went out at FNB after the balance of `last`, and nobody typed it in. */
  const forgotten = (last: string, salary = true) => sampleData({
    balances: [balance('FNB', last, -21000), balance('Capitec', '2027-01-24', 1000), balance('FNB', '2027-01-26', -4000)],
    txns: salary ? [txn('FNB', '2027-01-25', 20000, 'pay1')] : [],
  });

  it('does not charge the new month for what went out in the old one', () => {
    const s = monthStatus(forgotten('2026-12-28'), JAN, '2027-01-26');
    expect(s.gaps).toEqual({ FNB: 0, Capitec: 0 });
    expect(s.behind).toBe(0);
    expect(s.daily.safe).toBe(8000);
  });

  it('still says what is missing after a balance from just before payday', () => {
    const s = monthStatus(forgotten('2027-01-22'), JAN, '2027-01-26');
    expect(s.gaps.FNB).toBe(3000);
    expect(s.behind).toBe(3060);
    expect(s.daily.safe).toBe(4940);
  });

  it('goes by the balance that is nearest to payday', () => {
    const data = forgotten('2027-01-17');
    data.balances[2].on_date = '2027-02-04';
    expect(monthStatus(data, JAN, '2027-02-04').gaps.FNB).toBe(3000);
  });

  it('asks where the money came from until the salary is typed in', () => {
    expect(monthStatus(forgotten('2026-12-28', false), JAN, '2027-01-26').gaps.FNB).toBe(-17000);
  });
});

describe('whether the balances are good enough for advice', () => {
  const at = (day: string, txns = [txn('FNB', '2027-01-25', 20000, 'pay1')]) => oldBalances(sampleData({ balances: [balance('FNB', day, -21000), balance('Capitec', '2027-01-25', 1000)], txns }), '2027-01-26');

  it('needs one of the last few days', () => {
    expect(at('2027-01-22', [])).toEqual([]);
    expect(at('2027-01-21', [])).toEqual([{ account: 'FNB', on: '2027-01-21', salary: false }]);
    expect(oldBalances(sampleData({ balances: [] }), '2027-01-26').map((o) => o.on)).toEqual([null, null]);
  });

  it('needs one from after the salary', () => {
    expect(at('2027-01-24')).toEqual([{ account: 'FNB', on: '2027-01-24', salary: true }]);
    expect(at('2027-01-25')).toEqual([]);
  });

  it('says which days it counts on', () => {
    expect(oldWords(at('2026-12-27'))).toBe('the FNB balance of 27 December');
    const both = (a: string, b: string) => oldWords([{ account: 'FNB', on: a, salary: false }, { account: 'Capitec', on: b, salary: false }]);
    expect(both('2026-12-27', '2026-12-27')).toBe('balances of 27 December');
    expect(both('2026-12-27', '2027-01-03')).toBe('balances of 27 December and 3 January');
  });

  it('asks for the statements from the day after payday, until they are in', () => {
    const data = sampleData();
    expect(statementsDue(data, '2027-01-25')).toBeNull();
    expect(statementsDue(data, '2027-01-26')).toEqual({ accounts: ['FNB', 'Capitec'], upto: '2027-01-24' });
    data.balances.push({ ...balance('FNB', '2027-01-23', -21000), source: 'statement' });
    expect(statementsDue(data, '2027-02-20')).toEqual({ accounts: ['Capitec'], upto: '2027-01-24' });
    data.balances.push({ ...balance('Capitec', '2027-01-24', 1000), source: 'statement' });
    expect(statementsDue(data, '2027-02-20')).toBeNull();
  });
});
