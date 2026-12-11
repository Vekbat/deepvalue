// =============================================================================
// FFO AS THE REITS REPORT IT
// Each REIT's Nareit FFO for its latest fiscal year, read from the words of its
// 10-K (reit-ffo.json): no filing tags it, so the figure is kept with the exact
// passage it is read from, the filing's accession and the fiscal year, and a
// test finds each passage word for word in the cached filing and the figure in
// the passage (tests/kinds/reit/reportedFfo.test.ts).
//
//   reported   the 10-K prints FFO per diluted share (and unit)
//   computed   the 10-K prints FFO in dollars only: FFO ÷ the diluted weighted
//              share-and-unit count it prints, each with its passage
//   none       the 10-K prints no FFO (the derived figure stands alone)
//
// A company that was the legal acquirer in a reverse acquisition reports the
// accounting acquirer's history as its own: its entry reads that company's
// 10-K, with the share count restated in its own shares by the exchange ratio
// its own filing states (FilingQuote.exchangeRatio).
//
// Pure: a static import, no I/O.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import entries from "./reit-ffo.json";

/** A passage of the filing and the figure it states: `stated` as printed, times `scale` (1,000 for thousands). */
export interface FilingQuote {
  words: string;
  stated: string;
  scale: number;
  /** The filing the passage is in, where it is not the entry's own (a quarter's earnings release beside the year's). */
  url?: string;
  accession?: string;
  /**
   * A count in the accounting acquirer's shares, restated in the reporting company's by the exchange ratio of a
   * reverse acquisition: stated × scale × ratio. The words state the ratio, in the filing named.
   */
  exchangeRatio?: { ratio: number; words: string; stated: string; url: string; accession: string };
}

/** A quote's figure: as stated, times its scale, times the exchange ratio that restates it where it has one. */
export const quotedValue = (quote: FilingQuote): number => Number(quote.stated.replace(/,/g, "")) * quote.scale * (quote.exchangeRatio?.ratio ?? 1);

export interface ReportedFfo {
  ticker: string;
  fiscalYear: number;
  /** The fiscal year's last day. */
  periodEnd: string;
  form: string;
  accession: string;
  /** The 10-K's main document. */
  url: string;
  basis: "reported" | "computed" | "none";
  /** Nareit FFO per diluted share (and unit), as printed or computed; null where the 10-K prints no FFO. */
  perShare: number | null;
  /** FFO in dollars, as printed. */
  ffo: number | null;
  /** The diluted weighted average count FFO is divided by, where per share is computed. */
  sharesAndUnits: number | null;
  /** What the filing calls the FFO figure. */
  label: string | null;
  quotes: { perShare?: FilingQuote; ffo?: FilingQuote; shares?: FilingQuote[] };
  note: string;
}

export const REIT_REPORTED_FFO: readonly ReportedFfo[] = entries as ReportedFfo[];

const BY_TICKER = new Map(REIT_REPORTED_FFO.map((entry) => [entry.ticker.toUpperCase(), entry]));

/** The company's reported FFO entry, whatever its basis; undefined for a ticker not read. */
export const reportedFfoOf = (ticker: string): ReportedFfo | undefined => BY_TICKER.get(ticker.toUpperCase());

const millions = (amount: number): string => `${(amount / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m`;
const where = (entry: ReportedFfo): string => `${entry.form} for fiscal ${entry.fiscalYear} (${entry.accession})`;

/**
 * FFO per share as a sourced value: the filing's passage for a printed figure; for a computed one, FFO over the count,
 * each with its passage. Null where the filing prints no FFO.
 */
export function reportedFfoPerShare(entry: ReportedFfo | undefined): SourcedValue | null {
  if (!entry || entry.perShare === null) return null;
  const { perShare, ffo, shares } = entry.quotes;
  if (entry.basis === "reported" && perShare) {
    return { value: entry.perShare, source: { kind: "document", location: where(entry), label: "Nareit FFO per diluted share", quote: perShare.words } };
  }
  if (entry.basis === "computed" && ffo && shares?.length && entry.ffo !== null && entry.sharesAndUnits !== null) {
    const counts = shares
      .map((quote) => `"${quote.words}"${quote.exchangeRatio ? ` × ${quote.exchangeRatio.ratio}, the exchange ratio ("${quote.exchangeRatio.words}", ${quote.exchangeRatio.accession})` : ""}`)
      .join(" + ");
    return {
      value: entry.perShare,
      source: {
        kind: "derived",
        formula: `${entry.label} ${millions(entry.ffo)} ("${ffo.words}") ÷ ${(entry.sharesAndUnits / 1e6).toFixed(1)}m diluted weighted shares and units (${counts}): ${where(entry)}, which prints FFO in dollars and no figure a share`,
      },
    };
  }
  return null;
}

/** FFO in dollars as a sourced value, from the filing's passage. */
export function reportedFfoAmount(entry: ReportedFfo | undefined): SourcedValue | null {
  if (!entry || entry.ffo === null || !entry.quotes.ffo) return null;
  return {
    value: entry.ffo,
    source: { kind: "document", location: where(entry), label: entry.label ?? "FFO", quote: entry.quotes.ffo.words, ...(entry.quotes.ffo.scale !== 1 ? { note: `stated in ${entry.quotes.ffo.scale === 1e3 ? "thousands" : "millions"}; shown in dollars` } : {}) },
  };
}
