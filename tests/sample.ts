import type { Balance, Data, Debt, Investment, InvestmentValue, Line, Txn } from '../src/lib/types.ts';

/* A made-up household. None of these figures belong to a real person. */

export const line = (over: Partial<Line> & Pick<Line, 'id' | 'grp' | 'slot' | 'amount' | 'account'>): Line => ({
  name: over.id,
  track: 'bill',
  due_day: null,
  note: '',
  last_actual: null,
  debt_id: null,
  investment_id: null,
  sort: 0,
  archived: false,
  ...over,
});

export const debt = (over: Partial<Debt> & Pick<Debt, 'id' | 'kind'>): Debt => ({
  name: over.id,
  balance: null,
  balance_on: null,
  rate: 0,
  fee: 0,
  extra: null,
  account: 'FNB',
  credit_limit: null,
  began: null,
  note: '',
  sort: 0,
  ...over,
});

export const investment = (over: Partial<Investment> & Pick<Investment, 'id'>): Investment => ({
  name: over.id,
  place: '',
  goal: null,
  goal_by: null,
  growth: 0,
  later: 0,
  sort: 0,
  archived: false,
  ...over,
});

let n = 0;
export const worth = (investment_id: string, on_date: string, amount: number, created_at = `${on_date}T08:00:00Z`): InvestmentValue => ({
  id: `v${++n}`,
  investment_id,
  on_date,
  amount,
  created_at,
});

export const txn = (account: string, on_date: string, amount: number, line_id: string | null = null, over: Partial<Txn> = {}): Txn => ({
  id: `t${++n}`,
  account,
  on_date,
  amount,
  what: 'test',
  line_id,
  source: 'typed',
  confirmed: false,
  ext_key: null,
  created_by: null,
  created_at: `${on_date}T12:00:00Z`,
  ...over,
});

export const balance = (account: string, on_date: string, amount: number, created_at = `${on_date}T08:00:00Z`): Balance => ({
  id: `b${++n}`,
  account,
  on_date,
  amount,
  source: 'typed',
  created_at,
});

export function sampleData(over: Partial<Data> = {}): Data {
  return {
    household: { id: 'h', name: 'Sample', overdraft_by: '2027-07-25', loans_by: '2027-07-25', car_by: '2027-12-25', plan_from: '2026-12-25' },
    members: [],
    lines: [
      line({ id: 'pay1', grp: 'income', slot: 'salary', amount: 20000, account: 'FNB', due_day: 25 }),
      line({ id: 'pay2', grp: 'income', slot: 'salary', amount: 10000, account: 'Capitec', due_day: 24 }),
      line({ id: 'rent', grp: 'home', slot: 'rent', amount: 9000, account: 'FNB', due_day: 26 }),
      line({ id: 'food', grp: 'daily', slot: 'groceries', amount: 6000, account: 'Capitec', track: 'spend' }),
      line({ id: 'fuel', grp: 'transport', slot: 'fuel', amount: 2000, account: 'Capitec', track: 'spend' }),
      line({ id: 'save', grp: 'saving', slot: 'goalsave', amount: 1000, account: 'FNB' }),
      line({ id: 'loanpay', grp: 'loans', slot: 'loan', amount: 2000, account: 'Capitec', debt_id: 'loan' }),
      line({ id: 'carpay', grp: 'loans', slot: 'car', amount: 4000, account: 'FNB', debt_id: 'car' }),
      line({ id: 'interest', grp: 'loans', slot: 'interest', amount: 0, account: 'FNB' }),
      line({ id: 'others', grp: 'passthrough', slot: 'passthrough', amount: 0, account: 'FNB', track: 'spend' }),
    ],
    monthLines: [],
    txns: [],
    balances: [balance('FNB', '2027-01-24', -21000), balance('Capitec', '2027-01-23', 1000)],
    debts: [
      debt({ id: 'od', kind: 'overdraft', rate: 0.24 }),
      debt({ id: 'loan', kind: 'loan', rate: 0.24, balance: 9000, balance_on: '2027-01-25', account: 'Capitec', sort: 1 }),
      debt({ id: 'car', kind: 'car', rate: 0.12, fee: 50, balance: 40000, balance_on: '2027-01-25', sort: 2 }),
    ],
    investments: [],
    investmentValues: [],
    rules: [],
    safety: { devices: [], codes: [], familyCode: null },
    ...over,
  };
}
