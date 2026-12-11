// =============================================================================
// REIT LINES READ FROM A 10-K'S WORDS
// A few fiscal-year figures the REIT model needs that no XBRL fact gives, read
// from the 10-K's tables (reit-lines.json), each with the exact passages it is
// read from, the accession and the fiscal year; a test finds each passage word
// for word in the cached filing (tests/kinds/reit/reportedFfo.test.ts):
//   DLR, BXP   dividends declared per share (the XBRL tags none, or two of four)
//   AMT        dividends declared per share, standing for the twelve months (its
//              quarters are tagged under two tags, so none are worked out)
//   IRM        the property costs of storage rental: its facilities costs; and
//              its general and administrative expense, which its MD&A table
//              splits from sales and marketing (the XBRL tags only the sum)
//   HST, INVH, MAA   EBITDAre (Nareit) as the 10-K states it, which EV/EBITDA
//              uses before our own build
//   O, EXR     the debt maturity ladder: O's consolidated table (its tags cover
//              only mortgages and notes), EXR's term debt (none of it tagged)
//   WELL, ARE  a one-off item the filing states, with the months it fell in and
//              the line it sits in, taken out of earnings whichever way it goes:
//              WELL's charge (10-K) added back to FFO and EBITDA, ARE's gain on
//              the early extinguishment of debt (10-Q) taken out of them, for a
//              period that holds it; never inferred (stated, with its quote)
//   HST        a special dividend a share the filing declares, with the quarter it is declared for and the day it is
//              paid: taken out of the twelve months' dividends, yield and payout (any REIT's, where a filing states one)
// Pure: a static import, no I/O.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import entries from "./reit-lines.json";
import type { FilingQuote } from "./reitFfo";

export type TextLine =
  | "dividendsDeclaredPerShare"
  | "propertyOperatingCosts"
  | "generalAndAdministrative"
  | "ebitdare"
  | "debtMaturingYear1"
  | "debtMaturingYear2"
  | "debtMaturingYear3"
  | "debtMaturingYear4"
  | "debtMaturingYear5"
  | "debtMaturingAfter"
  | "oneOffCharge"
  | "oneOffGain"
  | "specialDividend";

/** Where a one-off item sits: only one inside general and administrative expense comes out of the overhead too. */
export type OneOffLine = "generalAndAdministrative" | "operatingExpenses" | "belowOperatingIncome";

export interface ReitTextLine {
  ticker: string;
  line: TextLine;
  fiscalYear: number;
  periodEnd: string;
  form: string;
  accession: string;
  url: string;
  /** The figure: the one quote's, or the quotes' sum. */
  value: number;
  label: string;
  quotes: FilingQuote[];
  note: string;
  /**
   * A one-off item: the days it was recognised over and the line it sits in (general and administrative expense, an
   * operating expense line of its own, or below operating income).
   */
  charged?: { from: string; to: string; inLine: OneOffLine };
  /**
   * A special (supplemental, one-time) dividend a share: periodEnd is the quarter it is declared for, paid the day it is
   * paid. Declared dividends drop it for twelve months that hold that quarter, dividends paid for twelve months that hold the day.
   */
  paid?: string;
  /** A one-off item in a fiscal year: the diluted count the 10-K divides its FFO by, to put the item a share. */
  ffoShares?: FilingQuote;
}

export const REIT_TEXT_LINES: readonly ReitTextLine[] = entries as ReitTextLine[];

/** The company's entries for a line from its 10-K's words, latest fiscal year first. */
export const textLinesOf = (ticker: string, line: TextLine): ReitTextLine[] =>
  REIT_TEXT_LINES.filter((entry) => entry.ticker.toUpperCase() === ticker.toUpperCase() && entry.line === line).sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));

/** The figure as a sourced value: the filing's passage, or for several the sum with each passage. */
export function textLineValue(entry: ReitTextLine, carried?: string): SourcedValue {
  const where = `${entry.form} for fiscal ${entry.fiscalYear} (${entry.accession})`;
  if (entry.quotes.length === 1 && !carried) {
    const [quote] = entry.quotes;
    return {
      value: entry.value,
      source: { kind: "document", location: where, label: entry.label, quote: quote!.words, ...(quote!.scale !== 1 ? { note: `stated in ${quote!.scale === 1_000_000 ? "millions" : "thousands"}; shown in dollars` } : {}) },
    };
  }
  const parts = entry.quotes.map((quote) => `"${quote.words}"`).join(" + ");
  return { value: entry.value, source: { kind: "derived", formula: `${entry.label}: ${parts}, ${where}${carried ? `; ${carried}` : ""}` } };
}
