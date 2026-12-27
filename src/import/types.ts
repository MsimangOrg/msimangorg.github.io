/** One piece of text on a PDF page, measured from the top left. */
export interface Piece {
  s: string;
  x: number;
  y: number;
  w: number;
}
export type Page = Piece[];

export interface Row {
  on_date: string;
  what: string;
  /** Signed, with any bank fee on the same line included. */
  amount: number;
  /** The part of the amount that was a bank fee, as a positive number. */
  fee: number;
  /** The balance the bank printed next to it. */
  balance: number;
  /** The bank's own category, when it prints one. */
  hint: string;
}

export interface Pending {
  on_date: string;
  what: string;
  amount: number;
  hint: string;
}

export interface Statement {
  account: string;
  from: string;
  to: string;
  opening: number;
  closing: number;
  rows: Row[];
  /** Card purchases the bank has set aside but not finished processing. */
  pending: Pending[];
}

/** Something about the file the person can act on, in plain words. */
export class ReadError extends Error {}

/** The parts that read files are big, so they are only fetched when someone needs them. */
export const notLoaded = (error: unknown): never => {
  console.error(error);
  throw new ReadError('Part of the app could not be loaded. Check your connection, then close the app and open it again.');
};
