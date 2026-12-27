/* Shared by the app and the server function, so both always agree. */

/** The two people, by the bank account their salary goes into. */
export const PEOPLE = new Map([['FNB', 'Hubby'], ['Capitec', 'Wifey']]);

/**
 * Supabase needs something shaped like an e-mail address to sign in with. This one can never
 * receive mail (.invalid is reserved for that), and nothing is ever sent.
 */
export const loginEmail = (account: string): string => `${PEOPLE.get(account)!.toLowerCase()}@family.invalid`;

/** Codes are shown as ABCD-EFGH-JKLM. Spaces, dashes and small letters are all fine. */
export const cleanCode = (code: string): string => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Everyone can guess the two names, so the password has to do the work. */
export const MIN_PASSWORD = 12;

/** Neighbours on the keyboard and in the alphabet. */
const ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'abcdefghijklmnopqrstuvwxyz'];
/** What people try first when they guess. Longer ones before the words inside them. */
const COMMON = [
  'password', 'iloveyou', 'welcome', 'letmein', 'qwerty', 'secret', 'login', 'admin', 'family', 'budget', 'money', 'salary',
  'husband', 'hubby', 'wifey', 'wife', 'marriage', 'together', 'forever',
  'standardbank', 'tymebank', 'nedbank', 'capitec', 'investec', 'absa', 'fnb', 'bank',
  'kaizerchiefs', 'amakhosi', 'chiefs', 'orlandopirates', 'pirates', 'sundowns', 'mamelodi', 'springboks', 'bafana',
  'southafrica', 'johannesburg', 'mzansi', 'joburg', 'soweto', 'pretoria', 'durban', 'capetown', 'africa',
  'jesus', 'christ', 'jehovah', 'church', 'godisgood', 'amen', 'love', 'baby', 'angel', 'princess',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'summer', 'winter',
];
const LOOKALIKES: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

/** Whether someone who knows your family by name, or a program with a list, would guess this quickly. */
export function tooEasy(password: string, familyName = ''): boolean {
  const text = password.toLowerCase();
  // Phone numbers, ID numbers and dates.
  if (/^[\d\s.,+()/-]*$/.test(text) || new Set(text).size < 5) return true;
  const nextTo = (a: string, b: string) => a === b || ROWS.some((row) => row.includes(a) && row.includes(b) && Math.abs(row.indexOf(a) - row.indexOf(b)) === 1);
  // Walking along the keys, such as qwerty and 1q2w3e.
  const walks = (gap: number) => [...text].filter((c, i, all) => i >= gap && nextTo(all[i - gap], c)).length >= (text.length - gap) * 0.7;
  if (walks(1) || walks(2)) return true;
  // Known words and the name of the family do not count, also not with a 0 for an o or a year behind them.
  let rest = text.replace(/[^a-z]+$/, '').replace(/[013457@$!]/g, (c) => LOOKALIKES[c]).replace(/[^a-z]/g, '');
  const own = familyName.normalize('NFKD').toLowerCase().split(/\s+/).map((word) => word.replace(/[^a-z]/g, '')).filter((word) => word.length > 2);
  for (const word of [...own, ...COMMON]) rest = rest.replaceAll(word, '');
  return rest.length < 6;
}
