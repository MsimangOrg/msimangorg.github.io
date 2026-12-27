import type { Line, Rule } from '../lib/types.ts';

/*
 * Guesses which budget line a bank description belongs to. The family's own rules come
 * first, then shops and services most people here use, then the bank's own category.
 * No guess is better than a wrong one: those stay unsorted for a person to choose.
 */

/** Lower case, words only: "Hpy*okay Accessories" -> "hpy okay accessories" */
export const plain = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** A rule matches whole words. End it with * to match longer words too: "telkom*". */
export function ruleMatches(pattern: string, description: string): boolean {
  const open = pattern.trim().endsWith('*');
  const want = plain(pattern);
  return want !== '' && ` ${plain(description)} `.includes(` ${want}${open ? '' : ' '}`);
}

type Way = 'in' | 'out' | 'any';
const words = (list: string): RegExp => new RegExp(`(?:^| )(?:${list})(?: |$)`);

/* The first one that fits counts. Mr D brings the groceries here, unless the name says which takeaway it was. */
const KNOWN: [slot: string, way: Way, match: RegExp][] = [
  ['salary', 'in', words('salary transfer|payroll|salaris|salary')],
  ['interest', 'any', words('int on debit balance|dr interest rebate|debit interest|overdraft interest')],
  ['extra', 'in', words('interest received|credit interest')],
  ['fees', 'any', words('bank fee|service fee|(?:monthly )?(?:account|credit) (?:admin )?fee|admin fee|unpaid item fee')],
  ['surprises', 'any', words('byc debit')],
  ['loan', 'out', words('debicheck debit order capitec|loan repayment|personal loan')],
  ['car', 'out', words('nedabf mfc|mfc|wesbank|motor finance')],
  ['carinsurance', 'any', words('king price.*|cartrack|outsurance|santam|miway|netstar|tracker|discovery insure|auto general|momentum insure')],
  ['takeaways', 'any', words('uber eats|bolt food|kfc|mcd|mcdonalds?|bk|burger king|nandos|steers|debonairs(?: pizza)?|wimpy|panarottis|spur|ocean basket|romans pizza|roman s pizza|chicken licken|fishaways|barcelos|galitos|mugg bean|seattle coffee.*|vida e.*|starbucks|krispy kreme|restaurant|cafe|coffee|bakery|grill')],
  ['groceries', 'any', words('mrd|mr d|pick n pay|pnp|checkers|sixty60|shoprite|usave|spar|superspar|kwikspar|woolworths|food lovers.*|boxer|makro|[a-z]*superette|butchery|fruit veg.*')],
  ['fuel', 'any', words('fuel|garage|service station|engen|sasol|shell|bp|caltex|astron.*|total ?energies|puma energy|toll(?: pla.*)?|[a-z0-9 ]*toll pla|[a-z]+ plaza|sanral|parking|admyt|car wash|tiger wheel.*|supa quick|hi q|autozone|midas|mechanic|licen[cs]e renewal')],
  ['rides', 'any', words('bolt|uber|indrive|gautrain')],
  ['medical', 'any', words('clicks|dis chem|dischem|medirite|pharmacy|apteek|doctor|dr|dentist|dental|hospital|clinic|optom.*|spec savers|lancet.*|pathcare|ampath')],
  ['fibre', 'any', words('afrihost.*|webafrica|rsaweb|vuma.*|openserve|mweb|cool ideas|axxess|home connect|supersonic')],
  ['phone', 'any', words('telkommobi|telkom.*|vodacom|mtn|cell c|cellc|rain|airtime')],
  ['power', 'any', words('electricity|eskom|city power|municipality|prepaid water|city of [a-z]+|joburg water')],
  ['subs', 'any', words('canva.*|google one|google.*|elevenlabs.*|xneelo.*|netflix.*|spotify.*|showmax|dstv|multichoice|apple com bill|itunes.*|microsoft.*|adobe.*|openai.*|chatgpt.*|anthropic.*|claude.*|youtube.*|prime video|amazon prime|audible.*|disney.*|dropbox.*')],
  ['funeral', 'any', words('funeral (?:cover|policy|plan)|avbob|old mutual funeral')],
  ['goalsave', 'any', words('tymebank|tyme|goalsave')],
  ['grooming', 'any', words('avon.*|[a-z]*nailbar.*|nails?|salon|barber.*|hair.*|spa|[a-z]*wellness.*|grooming')],
  ['wants', 'any', words('takealot.*|mr price.*|ackermans|pep|truworths.*|foschini|the fix.*|edgars|jet|h m|zara|cotton on|superbalist|shein.*|temu.*|bash|sportscene|totalsports|markham|identity|sterns|american swiss|ster kinekor|nu metro|webtickets|ticketpro')],
];

/** Where something goes in a budget without a line of its own for it. */
const INSTEAD: Record<string, string> = { grooming: 'wants' };

/** The categories Capitec prints, where they mean one clear budget line. */
const HINTS: Record<string, string> = {
  groceries: 'groceries',
  takeaways: 'takeaways',
  restaurants: 'takeaways',
  fuel: 'fuel',
  parking: 'fuel',
  'vehicle maintenance': 'fuel',
  pharmacy: 'medical',
  'doctors therapists': 'medical',
  cellphone: 'phone',
  electricity: 'power',
  'loan payments': 'loan',
  'vehicle insurance': 'carinsurance',
  'personal care': 'grooming',
  'clothing shoes': 'wants',
  'going out': 'wants',
  fees: 'fees',
};

/** Two lines can share a purpose, one for each account. Prefer the one for this account. */
export function lineFor(slot: string, account: string, lines: Line[]): Line | undefined {
  const same = lines.filter((l) => l.slot === slot);
  return same.find((l) => l.account === account) ?? same[0] ?? (INSTEAD[slot] ? lineFor(INSTEAD[slot], account, lines) : undefined);
}

export interface Sortable {
  what: string;
  amount: number;
  account: string;
  hint?: string;
}

/** `lines` are the ones that were in the budget on the day of the payment. */
export function sortInto(item: Sortable, lines: Line[], rules: Rule[]): string | null {
  const own = rules
    .filter((r) => ruleMatches(r.pattern, item.what))
    .sort((a, b) => plain(b.pattern).length - plain(a.pattern).length)[0];
  if (own) {
    const line = lines.find((l) => l.id === own.line_id);
    if (line) return (line.slot === 'other' ? line : (lineFor(line.slot, item.account, lines.filter((l) => l.grp === line.grp)) ?? line)).id;
  }

  const text = plain(item.what);
  const way: Way = item.amount > 0 ? 'in' : 'out';
  for (const [slot, only, match] of KNOWN) {
    if (only !== 'any' && only !== way) continue;
    if (match.test(text)) return lineFor(slot, item.account, lines)?.id ?? null;
  }
  // Money coming in is rarely what the bank calls it, so only trust its label for money out.
  const slot = way === 'out' ? HINTS[plain(item.hint ?? '')] : undefined;
  return slot ? (lineFor(slot, item.account, lines)?.id ?? null) : null;
}

/** The database takes no longer rule. */
const LONGEST = 80;
/**
 * A rule to remember when someone chooses a line: the shop's name without the town,
 * store number or bank wording around it.
 */
export function ruleFrom(what: string): string {
  const named = what.includes(':') ? what.slice(what.lastIndexOf(':') + 1) : what.replace(/^(?:Payment (?:To|From)|Geo Payment To|Internet Pmt To|Capitec Pay Payment)\s+/i, '');
  const parts = plain(named).split(' ').filter((w) => !/^\d+$/.test(w));
  const useful = parts.length ? parts : plain(what).split(' ');
  const rule = useful.slice(0, useful[0].length <= 3 ? 3 : 2).join(' ');
  return rule.length > LONGEST ? `${rule.slice(0, LONGEST - 1)}*` : rule;
}

/**
 * Finds money that came in and went straight out again: the same amount in the same account
 * within a day. That is usually something bought or passed on for someone else.
 * Returns the places of both halves.
 */
export function inAndOut(items: { on_date: string; amount: number; fee?: number; account: string; line_id: string | null }[]): Set<number> {
  const found = new Set<number>();
  items.forEach((income, i) => {
    if (income.amount <= 0 || income.line_id) return;
    const j = items.findIndex((out, k) => {
      if (out.amount >= 0 || out.line_id || found.has(k) || out.account !== income.account) return false;
      const paid = Math.round(-(out.amount + (out.fee ?? 0)) * 100);
      const days = (Date.parse(out.on_date) - Date.parse(income.on_date)) / 86_400_000;
      return paid === Math.round(income.amount * 100) && days >= 0 && days <= 1;
    });
    if (j >= 0) {
      found.add(i);
      found.add(j);
    }
  });
  return found;
}
