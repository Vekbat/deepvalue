// =============================================================================
// THE PARTS COMPANIES' FIGURES FROM THEIR 10-K TEXT
// What a filing states only in words or untagged tables: each figure with its
// exact words, the filing and the period, and the figures a filing does not
// state (value null, with a note saying so). Nothing here is estimated.
// Owned by the parts data builder.
// =============================================================================

import data from "./parts-text.json";

export interface PartsTextFigure {
  ticker: string;
  /** A parts line ("ownedInsurerBook", "accruedPerformanceFees") or a context figure ("bookValue", …). */
  figure: string;
  /** Null where the filing does not state the figure. */
  value: number | null;
  unit: "USD";
  /** The balance date the figure is at. */
  period: string;
  /** The filing's own words, as filingWords (./filingWords.ts) renders its document. */
  quote: string;
  accession: string;
  /** The filing's primary document. */
  document: string;
  note: string;
}

export const PARTS_TEXT: readonly PartsTextFigure[] = data.figures as PartsTextFigure[];

/** What the company's 10-K text says about a parts line it does not tag, if anything was read. */
export function partsTextFor(ticker: string, figure: string): PartsTextFigure | null {
  return PARTS_TEXT.find((entry) => entry.ticker === ticker.toUpperCase() && entry.figure === figure) ?? null;
}
