// =============================================================================
// RETURN ON BOOK, AS FILED
// Each fiscal year's earnings over the average of its opening and closing book,
// and the starting return a forecast begins from: the average of the latest
// twelve months' return and the median of the last fiscal years'. Pure.
// =============================================================================

export interface BookPeriod {
  date: string;
  fiscalYear: number;
  /** Earnings to the owners of the book over the period (after preferred dividends). */
  earnings: number | null;
  /** Book at the period end. */
  book: number | null;
}

export interface ReturnOnBook {
  date: string;
  fiscalYear: number;
  earnings: number | null;
  openingBook: number | null;
  closingBook: number | null;
  /** (Opening + closing) ÷ 2, or the closing book where there is no opening. */
  averageBook: number | null;
  returnOnBook: number | null;
  /** "average" on the two ends; "closing" where the opening book is not filed. */
  basis: "average" | "closing" | null;
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * The return on one period's average book; the opening book may be null (the closing alone is used). Null where the
 * closing book, or the opening book where there is one, is not positive.
 */
export function returnOnAverageBook(period: BookPeriod, openingBook: number | null): ReturnOnBook {
  const closing = finite(period.book) ? period.book : null;
  const opening = finite(openingBook) ? openingBook : null;
  const average = closing !== null && opening !== null ? (opening + closing) / 2 : closing;
  const basis = closing === null ? null : opening !== null ? "average" : "closing";
  return {
    date: period.date,
    fiscalYear: period.fiscalYear,
    earnings: finite(period.earnings) ? period.earnings : null,
    openingBook: opening,
    closingBook: closing,
    averageBook: average,
    // An average across a sign change (a book that was negative at one end) is not a base a return can be read on.
    returnOnBook: closing !== null && closing > 0 && (opening === null || opening > 0) && finite(period.earnings) ? period.earnings / average! : null,
    basis,
  };
}

/** Each fiscal year's return on its average book, oldest first; a year's opening book is the year before's closing. */
export function returnsOnAverageBook(years: BookPeriod[]): ReturnOnBook[] {
  return years.map((year, i) => returnOnAverageBook(year, i > 0 ? (years[i - 1]!.book ?? null) : null));
}

export const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

export interface StartingReturn {
  /** The latest twelve months' return. */
  latest: number | null;
  /** The median of the last fiscal years' returns, and how many there were. */
  median: number | null;
  years: number;
  /** The average of the two; whichever exists where only one does. */
  value: number | null;
}

/** The average of the latest return and the median of the last `count` fiscal years' (oldest first). */
export function startingReturn(latest: number | null, fiscalYears: (number | null)[], count = 3): StartingReturn {
  const recent = fiscalYears.filter(finite).slice(-count);
  const mid = median(recent);
  const now = finite(latest) ? latest : null;
  const value = now !== null && mid !== null ? (now + mid) / 2 : (now ?? mid);
  return { latest: now, median: mid, years: recent.length, value };
}
