// =============================================================================
// THE COMBINED RATIO EACH INSURER STATES
// The GAAP combined ratio a property and casualty insurer, the reinsurer, AIG
// and Loews (CNA's) state in their latest 10-K, read by hand, with the words
// it is stated in and the heading that names its basis: the whole company,
// property and casualty only, or a named segment. A test finds every quote
// word for word in the cached filing. It is shown beside the ratio worked
// from the statements, with the gap; it never drives the value.
// Owned by the insurer data builder.
// =============================================================================

import data from "./insurer-combined-ratio.json";

/** consolidated: the whole company's underwriting; propertyCasualty: its P&C business only; segment: one named segment. */
export type StatedRatioBasis = "consolidated" | "propertyCasualty" | "segment";

export interface StatedCombinedRatio {
  ticker: string;
  fiscalYear: number;
  periodEnd: string;
  /** As a fraction: 0.899 is 89.9%. */
  value: number;
  basis: StatedRatioBasis;
  /** What the ratio covers, in two or three words to sit in a sentence ("whole company", "Business Insurance"). */
  scope: string;
  /** What the ratio covers, in full. */
  basisLabel: string;
  /** The segment, where the ratio is one segment's (Hartford's two, AIG's General Insurance, CNA's for Loews). */
  segment?: string;
  /** The filing's words, as its text reads once tags and entities are taken out. */
  quote: string;
  /** The heading or line before the quote that names the basis. */
  basisQuote: string;
  accession: string;
  form: string;
  filed: string;
  /** The filing document the quote is in. */
  document: string;
  note?: string;
}

export const STATED_COMBINED_RATIOS: readonly StatedCombinedRatio[] = (data as { entries: StatedCombinedRatio[] }).entries;

/** The ratios a company states for its latest fiscal year (two for Hartford, one segment each), or none. */
export const statedCombinedRatios = (ticker: string): StatedCombinedRatio[] => STATED_COMBINED_RATIOS.filter((entry) => entry.ticker === ticker.toUpperCase());

export const STATED_BASIS_LABEL: Record<StatedRatioBasis, string> = {
  consolidated: "Whole company",
  propertyCasualty: "Property and casualty only",
  segment: "One segment",
};
