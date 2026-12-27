import { randCents, r2 } from '../lib/money.ts';
import { looksLikeCapitec, readCapitec } from './capitec.ts';
import { looksLikeFnb, readFnb } from './fnb.ts';
import { ReadError, type Page, type Statement } from './types.ts';

/**
 * Follows the running balance from the first line to the last. When every step adds up,
 * no line was missed and no amount was misread.
 */
export function checkStatement(s: Statement): void {
  let balance = s.opening;
  s.rows.forEach((row, i) => {
    if (r2(balance + row.amount) !== row.balance) {
      throw new ReadError(`Line ${i + 1} of this statement (${row.what}, ${randCents(row.amount)}) does not add up, so nothing was read in. Send the original file from the bank and try again.`);
    }
    balance = row.balance;
  });
  if (balance !== s.closing) {
    throw new ReadError(`The lines add up to ${randCents(balance)}, but the bank says ${randCents(s.closing)}. Some of the statement may be missing.`);
  }
}

export function readStatement(pages: Page[]): Statement {
  if (!pages.some((p) => p.length)) {
    throw new ReadError('This PDF is a picture without any text. Use the original statement from the bank\u2019s app, not a scan or a photo.');
  }
  let statement: Statement;
  if (looksLikeCapitec(pages[0])) statement = readCapitec(pages);
  else if (looksLikeFnb(pages[0])) statement = readFnb(pages);
  else throw new ReadError('This is not a Capitec or FNB statement the app knows. Those two are the only ones it can read.');
  checkStatement(statement);
  return statement;
}
