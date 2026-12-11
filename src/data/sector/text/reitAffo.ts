// =============================================================================
// AFFO AS THE REITS REPORT IT
// Each REIT's AFFO for its latest fiscal year, read from the words of its 10-K
// (reit-affo.json), beside the FFO file: no filing tags it, so the figure is
// kept with the exact passage it is read from, the accession and the fiscal
// year, and a test finds each passage word for word in the cached filing
// (tests/kinds/reit/reportedFfo.test.ts). Where the 10-K prints none but the
// company's fourth-quarter earnings release (an 8-K's Exhibit 99.1) prints the
// year's (CCI, DLR, IRM), that is the filing read; SBAC's releases print each
// quarter's alone, so its year is the four quarters' releases added up.
//
//   reported   the filing prints AFFO per diluted share (and unit)
//   computed   the filing prints AFFO in dollars only: AFFO (or the four
//              quarters' added up) ÷ the diluted weighted count it prints
//   none       no filing read prints AFFO: P/AFFO rests on our derived figure
//
// Companies define AFFO their own way (what they take off for recurring capital
// expenditure, straight-line rent and stock pay), so the figure is each one's
// own, kept beside ours. Pure: a static import, no I/O.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import entries from "./reit-affo.json";
import type { FilingQuote } from "./reitFfo";

export interface ReportedAffo {
  ticker: string;
  fiscalYear: number;
  periodEnd: string;
  form: string;
  accession: string;
  url: string;
  basis: "reported" | "computed" | "none";
  /** AFFO per diluted share (and unit), as printed or computed; null where the 10-K prints none. */
  perShare: number | null;
  /** AFFO in dollars, as printed; null where the 10-K prints none in a table. */
  affo: number | null;
  /** The diluted weighted count AFFO is divided by, where per share is computed. */
  sharesAndUnits: number | null;
  /** What the filing calls the figure. */
  label: string | null;
  /** affoQuarters: each quarter's AFFO, from its own earnings release, where the year's is their sum. */
  quotes: { perShare?: FilingQuote; affo?: FilingQuote; affoQuarters?: FilingQuote[]; shares?: FilingQuote[] };
  note: string;
}

export const REIT_REPORTED_AFFO: readonly ReportedAffo[] = entries as ReportedAffo[];

const BY_TICKER = new Map(REIT_REPORTED_AFFO.map((entry) => [entry.ticker.toUpperCase(), entry]));

/** The company's reported AFFO entry, whatever its basis; undefined for a ticker not read. */
export const reportedAffoOf = (ticker: string): ReportedAffo | undefined => BY_TICKER.get(ticker.toUpperCase());

const millions = (amount: number): string => `${(amount / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m`;
const where = (entry: ReportedAffo): string => `${entry.form} for fiscal ${entry.fiscalYear} (${entry.accession})`;

/** AFFO per share as a sourced value: the filing's passage for a printed figure, AFFO over the count for a computed one. */
export function reportedAffoPerShare(entry: ReportedAffo | undefined): SourcedValue | null {
  if (!entry || entry.perShare === null) return null;
  const { perShare, affo, affoQuarters, shares } = entry.quotes;
  if (entry.basis === "reported" && perShare) {
    return { value: entry.perShare, source: { kind: "document", location: where(entry), label: entry.label ?? "AFFO per diluted share", quote: perShare.words } };
  }
  if (entry.basis === "computed" && (affo || affoQuarters?.length) && shares?.length && entry.affo !== null && entry.sharesAndUnits !== null) {
    const counts = shares.map((quote) => `"${quote.words}"`).join(" + ");
    const amount = affo
      ? `("${affo.words}")`
      : `(the four quarters' releases added up: ${affoQuarters!.map((quote) => `"${quote.words}" (${quote.accession ?? entry.accession})`).join(" + ")})`;
    return {
      value: entry.perShare,
      source: {
        kind: "derived",
        formula: `${entry.label} ${millions(entry.affo)} ${amount} ÷ ${(entry.sharesAndUnits / 1e6).toFixed(1)}m diluted weighted shares and units (${counts}): ${where(entry)}, which prints AFFO in dollars and no figure a share for the year`,
      },
    };
  }
  return null;
}
