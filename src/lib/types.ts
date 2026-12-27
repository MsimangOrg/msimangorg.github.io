/** Shapes shared by the whole app. Dates are plain local 'YYYY-MM-DD' strings. */

export type Group =
  | 'income' | 'once' | 'home' | 'transport' | 'daily' | 'giving' | 'saving' | 'wants' | 'loans' | 'passthrough';

/** 'bill' is ticked off once; 'spend' runs down through the month. */
export type Track = 'bill' | 'spend';

export interface Line {
  id: string;
  grp: Group;
  /** What the line is for, so bank descriptions can be sorted into it. */
  slot: string;
  name: string;
  /** The normal monthly amount. */
  amount: number;
  account: string;
  track: Track;
  due_day: number | null;
  note: string;
  /** What was really spent in a recent month, for comparison. */
  last_actual: number | null;
  debt_id: string | null;
  /** The investment this money goes into. */
  investment_id: string | null;
  sort: number;
  /** Taken out of the budget. It still counts in the pay months that have their own amount for it. */
  archived: boolean;
}

/** A different amount for one line in one pay month only. */
export interface MonthLine {
  line_id: string;
  month: string;
  amount: number;
  /** For a once-off cost: what other lines gave up in that month to pay for it, by line. */
  taken?: Record<string, number>;
}

export type TxnSource = 'typed' | 'screenshot' | 'statement';

export interface Txn {
  id: string;
  account: string;
  on_date: string;
  /** Negative is money out, positive is money in. */
  amount: number;
  what: string;
  line_id: string | null;
  source: TxnSource;
  /** True once a bank statement has shown it. */
  confirmed: boolean;
  ext_key: string | null;
  created_by: string | null;
  created_at: string;
}

export interface Balance {
  id: string;
  account: string;
  on_date: string;
  amount: number;
  source: TxnSource;
  created_at: string;
}

export type DebtKind = 'overdraft' | 'loan' | 'car';

export interface Debt {
  id: string;
  kind: DebtKind;
  name: string;
  /** What is owed. Null means nobody has filled it in yet. */
  balance: number | null;
  balance_on: string | null;
  /** Yearly interest rate as a fraction: 0.2125 is 21.25%. */
  rate: number;
  /** Monthly fee added by the lender. */
  fee: number;
  /** What you pay on top of the instalment every payday. Null when the plan works it out. */
  extra: number | null;
  account: string;
  credit_limit: number | null;
  /** What was owed at the start, to show how far you have come. For the overdraft that is its limit. */
  began: number | null;
  note: string;
  sort: number;
}

/** A place where money is saved or invested. What goes in every month is on the budget lines that belong to it. */
export interface Investment {
  id: string;
  name: string;
  /** Where it is, like the name of a bank. */
  place: string;
  /** The amount it should reach, and the payday by which. */
  goal: number | null;
  goal_by: string | null;
  /** Yearly growth or interest that you expect, as a fraction. */
  growth: number;
  /** What goes in on top every payday once all debts are gone. */
  later: number;
  sort: number;
  archived: boolean;
}

/** What an investment was worth on a day, as its own app or statement says. */
export interface InvestmentValue {
  id: string;
  investment_id: string;
  on_date: string;
  amount: number;
  created_at: string;
}

export interface Rule {
  id: string;
  pattern: string;
  line_id: string;
}

export interface Household {
  id: string;
  name: string;
  /** The paydays by which the overdraft, every loan and the car should be gone. */
  overdraft_by: string;
  loans_by: string;
  car_by: string;
  /** First pay month the app keeps track of. */
  plan_from: string;
}

export interface Member {
  user_id: string;
  /** The name they sign in with. */
  name: string;
  account: string;
}

/** A phone or computer where someone is signed in. */
export interface Device {
  id: string;
  /** What its browser says about itself. */
  device: string;
  since: string;
  used: string;
  here: boolean;
  /** The password was right there, but the sign-in code was never typed. */
  stopped: boolean;
}

export interface Safety {
  /** Where you are signed in, the last one used first. */
  devices: Device[];
  /** The people whose login asks for a sign-in code. */
  codes: string[];
  /** A family code that nobody used yet. It was made outside the app when `by` is empty. */
  familyCode: FamilyCode | null;
}

export interface FamilyCode {
  by: string | null;
  until: string;
}

export interface Data {
  household: Household;
  members: Member[];
  lines: Line[];
  monthLines: MonthLine[];
  txns: Txn[];
  balances: Balance[];
  debts: Debt[];
  investments: Investment[];
  investmentValues: InvestmentValue[];
  rules: Rule[];
  safety: Safety;
}
