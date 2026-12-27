import { addDays, addMonths, payMonthOf, today } from '../lib/dates.ts';
import type { Data, Group, Line, Track, Txn } from '../lib/types.ts';

/* A made-up household. None of these figures belong to a real person. */
export function demoData(): Data {
  const now = today();
  const start = payMonthOf(now);
  type Short = [Group, string, string, number, string, Track, number | null, number | null, string?, string?];
  const rows: Short[] = [
    ['income', 'salary', 'FNB salary', 24000, 'FNB', 'bill', 25, 24000],
    ['income', 'salary', 'Capitec salary', 16500, 'Capitec', 'bill', 24, 16500],
    ['income', 'extra', 'Extra income', 0, 'FNB', 'spend', null, 0],
    ['home', 'rent', 'Rent', 8500, 'FNB', 'bill', 26, 8500],
    ['home', 'power', 'Water and electricity', 1100, 'FNB', 'bill', 1, 1300],
    ['home', 'fibre', 'Fibre internet', 600, 'FNB', 'bill', 1, 600],
    ['home', 'phone', 'Cellphones', 500, 'Capitec', 'bill', 5, 480],
    ['home', 'fees', 'Bank fees', 250, 'FNB', 'bill', 24, 260],
    ['transport', 'fuel', 'Fuel and car care', 2500, 'Capitec', 'spend', null, 2900],
    ['daily', 'groceries', 'Groceries', 4000, 'Capitec', 'spend', null, 4400],
    ['daily', 'takeaways', 'Takeaways', 900, 'Capitec', 'spend', null, 2100],
    ['daily', 'medical', 'Medical and pharmacy', 400, 'Capitec', 'spend', null, 0],
    ['daily', 'surprises', 'Surprises', 300, 'Capitec', 'spend', null, 0],
    ['once', 'other', 'New glasses', 0, 'FNB', 'bill', null, null],
    ['giving', 'tithe', 'Church', 2000, 'Capitec', 'bill', 25, 2000],
    ['giving', 'family', 'Family and giving', 1500, 'Capitec', 'spend', null, 1800],
    ['saving', 'goalsave', 'GoalSave', 1000, 'FNB', 'bill', 25, 0],
    ['saving', 'goalsave', 'GoalSave', 1000, 'Capitec', 'bill', 25, 0],
    ['wants', 'wants', 'Wants', 800, 'FNB', 'spend', null, null],
    ['wants', 'wants', 'Wants', 800, 'Capitec', 'spend', null, null],
    ['loans', 'car', 'Car instalment', 3900, 'FNB', 'bill', 25, 3900, '', 'car'],
    ['loans', 'loan', 'Personal loan', 1400, 'Capitec', 'bill', 25, 1400, '', 'loan'],
    ['loans', 'interest', 'Overdraft interest', 0, 'FNB', 'bill', 24, 300],
    ['passthrough', 'passthrough', 'Money for others', 0, 'FNB', 'spend', null, null],
    ['passthrough', 'transfer', 'Between our accounts', 0, 'FNB', 'spend', null, null],
  ];
  const lines = rows.map(([grp, slot, name, amount, account, track, due_day, last_actual, note = '', debt_id = null], i): Line => ({
    id: `line-${i}`, grp, slot, name, amount, account, track, due_day, note, last_actual, debt_id, investment_id: slot === 'goalsave' ? 'save' : null, sort: i * 10, archived: false,
  }));
  const id = (name: string, account?: string) => lines.find((l) => l.name === name && (!account || l.account === account))!.id;
  let n = 0;
  const pay = (day: number, account: string, amount: number, what: string, line: string | null, confirmed = false): Txn[] => {
    const on_date = addDays(start, day);
    return on_date > now ? [] : [{ id: `txn-${n++}`, account, on_date, amount, what, line_id: line, source: confirmed ? 'statement' : 'typed', confirmed, ext_key: null, created_by: 'me', created_at: `${on_date}T10:00:00.000Z` }];
  };
  const txns = [
    ...pay(-30, 'Capitec', -640, 'Sample Grocer', id('Groceries'), true),
    ...pay(-12, 'Capitec', -210, 'Corner Pharmacy', id('Medical and pharmacy'), true),
    ...pay(0, 'FNB', 24000, 'Payroll', id('FNB salary')),
    ...pay(0, 'Capitec', 16500, 'Salary transfer', id('Capitec salary')),
    ...pay(0, 'FNB', -8500, 'Rent', id('Rent')),
    ...pay(0, 'Capitec', -820.45, 'Sample Grocer', id('Groceries')),
    ...pay(1, 'Capitec', -700, 'Fuel Stop', id('Fuel and car care')),
    ...pay(1, 'Capitec', -145.9, 'Pizza Place', id('Takeaways')),
    ...pay(1, 'Capitec', -320, 'Someone Sample', null),
  ];
  return {
    household: { id: 'home', name: 'Sample family', overdraft_by: addMonths(start, 6), loans_by: addMonths(start, 7), car_by: addMonths(start, 9), plan_from: start },
    members: [{ user_id: 'me', name: 'Hubby', account: 'FNB' }, { user_id: 'you', name: 'Wifey', account: 'Capitec' }],
    lines,
    monthLines: [{ line_id: id('New glasses'), month: addMonths(start, 1), amount: 1800 }],
    txns,
    balances: [
      { id: 'b1', account: 'FNB', on_date: addDays(start, -1), amount: -46400, source: 'statement', created_at: `${addDays(start, -1)}T10:00:00.000Z` },
      { id: 'b2', account: 'Capitec', on_date: addDays(start, -1), amount: 640, source: 'statement', created_at: `${addDays(start, -1)}T10:00:00.000Z` },
    ],
    debts: [
      { id: 'od', kind: 'overdraft', name: 'Overdraft', balance: null, balance_on: null, rate: 0.21, fee: 0, extra: null, account: 'FNB', credit_limit: 50000, began: 60000, note: '', sort: 1 },
      { id: 'loan', kind: 'loan', name: 'Personal loan', balance: 12000, balance_on: addDays(start, -1), rate: 0.24, fee: 0, extra: null, account: 'Capitec', credit_limit: null, began: 15000, note: '', sort: 2 },
      { id: 'car', kind: 'car', name: 'Car', balance: 41000, balance_on: addDays(start, -1), rate: 0.14, fee: 69, extra: 400, account: 'FNB', credit_limit: null, began: 60000, note: '', sort: 3 },
    ],
    investments: [
      { id: 'save', name: 'GoalSave', place: 'Sample Bank', goal: 24000, goal_by: addMonths(start, 12), growth: 0.05, later: 0, sort: 1, archived: false },
      { id: 'fund', name: 'Unit trust', place: 'Sample Investments', goal: null, goal_by: null, growth: 0.08, later: 4000, sort: 2, archived: false },
    ],
    investmentValues: [
      { id: 'v1', investment_id: 'fund', on_date: addDays(start, -20), amount: 1850, created_at: `${addDays(start, -20)}T10:00:00.000Z` },
      { id: 'v2', investment_id: 'save', on_date: addDays(start, -1), amount: 2300, created_at: `${addDays(start, -1)}T10:00:00.000Z` },
    ],
    rules: [{ id: 'r1', pattern: 'sample grocer', line_id: id('Groceries') }],
    safety: {
      devices: [
        { id: 'd1', device: navigator.userAgent, since: `${start}T09:00:00.000Z`, used: new Date().toISOString(), here: true, stopped: false },
        { id: 'd2', device: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', since: `${start}T10:00:00.000Z`, used: `${start}T10:05:00.000Z`, here: false, stopped: false },
      ],
      codes: ['you'],
      familyCode: null,
    },
  };
}
