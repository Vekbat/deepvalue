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
  /** Dollars, or a count of shares. */
  unit: "USD" | "shares";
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

/** The latest a company's filings state of a figure (by balance date), if any is stated. */
export function partsTextLatest(ticker: string, figure: string): PartsTextFigure | null {
  const stated = PARTS_TEXT.filter((entry) => entry.ticker === ticker.toUpperCase() && entry.figure === figure && entry.value !== null);
  return stated.reduce<PartsTextFigure | null>((latest, entry) => (!latest || entry.period > latest.period ? entry : latest), null);
}

/** The form a stated figure is read from: a 10-Q where its note says so, else the 10-K. */
export const partsTextForm = (entry: PartsTextFigure): "10-K" | "10-Q" => (/\b10-Q\b/.test(entry.note) ? "10-Q" : "10-K");

/** The figures a company's filing states at a balance date, named `figure` or stated in pieces under it (`figure.<piece>`, e.g. by business line). */
export function partsTextAt(ticker: string, figure: string, period: string): PartsTextFigure[] {
  return PARTS_TEXT.filter(
    (entry) => entry.ticker === ticker.toUpperCase() && entry.period === period && entry.value !== null && (entry.figure === figure || entry.figure.startsWith(`${figure}.`)),
  );
}

/** A stated figure in millions, for a formula: "7,948m". */
export const statedWords = (entry: PartsTextFigure): string => `${(entry.value! / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m`;
