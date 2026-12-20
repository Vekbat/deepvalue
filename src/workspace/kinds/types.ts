// =============================================================================
// THE KIND CONTRACT
// What every kind of company other than operating supplies to open in the app:
// its starting assumptions, its valuation, its headline, the bars of its
// football field, its comparables figures, its gates and checks, and what the
// first page and the memo read from it. Pure: no clock, no network, no React.
//
// The operating kind keeps its own path (workspace/model.ts and the DCF and
// LBO tabs), unchanged; a KindSpec is how a bank, insurer, REIT or sum-of-the-
// parts company plugs in beside it. Each kind's spec lives in its own file and
// is owned by that kind's engine builder.
// =============================================================================

import type { CompanyKind } from "@/data/kinds";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import type { SectorKind } from "@/data/sector";
import type { ValuationRange } from "@/engines/football/engine";
import type { FigureSource } from "@/workspace/store";

/** One comparables multiple a kind shows: price to tangible book, P/FFO, implied cap rate. */
export interface KindMultiple {
  /** Stable id; also the key of the figure in a peer's figures, e.g. "priceToTangibleBook". */
  id: string;
  /** As a column heading: "P / TBV". */
  label: string;
  /** "x" for a multiple (1.8x), "%" for a rate or yield (5.2%). */
  unit: "x" | "%";
  /** True where a lower figure means cheaper (P/E, P/TBV); false for a yield or a cap rate. */
  lowerIsCheaper: boolean;
}

/**
 * A peer's figures for the comparables at its saved price: each multiple by id, and the drivers a regression reads (ROTCE,
 * ROE). A peer of the subject's own kind or another non-operating kind comes from kind-peer-figures.json; an operating
 * company among the peers (an asset manager among an insurer's) has kind "operating" and only the figures saved for it
 * in peer-multiples.json: P/E, and P/B and dividend yield where that file has them.
 */
export interface KindPeerFigures {
  ticker: string;
  name: string;
  kind: CompanyKind;
  price: number | null;
  priceAsOf: string | null;
  /** A carried issuer's (scripts/refresh/carried.ts): its last good release's date, which `priceAsOf` equals, and its flag. */
  carriedAsOf?: string;
  carried?: string;
  /** Keyed by KindMultiple id, plus any driver the kind names (e.g. "rotce"); null where the filings cannot give it. */
  figures: Record<string, number | null>;
}

/** Reference figures the defaults start from, with where each came from. */
export interface KindReference {
  riskFreeRate: number;
  riskFreeAsOf: string;
  equityRiskPremium: number;
  /** The peers' median regression beta, levered (banks and insurers carry their leverage in the business), Blume-adjusted. */
  peerBeta: number | null;
  /** The peers it was measured on, and how. */
  peerBetaBasis: string;
  /** The starting peers, by ticker. */
  peers: string[];
  /** The peers' saved figures, by ticker (data/reference/kind-peer-figures.json). */
  peerFigures: Record<string, KindPeerFigures>;
  /**
   * Saved figures of the companies a spec's defaults are benchmarked on (its benchmarkTickers), by ticker; only for a
   * kind whose spec names some.
   */
  benchmarks?: Record<string, KindBenchmarkFigures>;
}

/**
 * A benchmark company's saved figures at its saved price: EV/EBITDA from data/reference/peer-multiples.json for any
 * saved company, and its kind's figures (P/B ex-AOCI for a life insurer) from data/reference/kind-peer-figures.json.
 */
export interface KindBenchmarkFigures {
  ticker: string;
  /** A stale or mixed reporting period cannot supply an operating multiple. */
  exclusion?: string;
  /** "evEbitda", and each kind figure by its KindMultiple id ("priceToBookExAoci"); null where none is saved. */
  figures: Record<string, number | null>;
  /** The price date of the figures: EV/EBITDA's, else the kind figures'. */
  priceAsOf: string | null;
  /** Each figure's file and price date, by figure. */
  from: Record<string, { file: "peer-multiples.json" | "kind-peer-figures.json"; priceAsOf: string | null }>;
}

/** What a spec is told about the company beyond its statements. */
export interface KindContext {
  ticker: string;
  /** The GICS sub-industry, e.g. "Regional Banks"; null for a company outside the index. */
  group: string | null;
  reference: KindReference;
  /** The kind's precedent deals (data/precedents/kinds/<kind>.json), the company's own excluded. */
  deals: KindDeal[];
}

/** Starting assumptions, with a note for each that departs from a plain reading of the filings. */
export interface KindDefaults<Settings> {
  settings: Settings;
  /** Notes shown above the assumptions, as the operating workspace's are. */
  notes: string[];
  /** A note beside one setting, keyed by the setting's name, where its default departs from a plain reading. */
  fieldNotes?: Record<string, string>;
}

/** The figure the company is valued at, the method that gives it, and its range. */
export interface KindHeadline {
  /** Value per share; null when the method cannot give one. */
  perShare: number | null;
  /** The method in a few words: "Excess return on tangible book", "Net asset value". */
  method: string;
  /**
   * The method in a word or two, as the first page names it on a company's card and in compare: "Excess return",
   * "NAV", "Sum of the parts". Omitted: the first page shows `method`.
   */
  short?: string;
  low?: number | null;
  high?: number | null;
}

/** A check on the outputs: a value far from the price, a ratio out of range. Shown on the page; a failed one puts the company under review. */
export interface KindCheck {
  id: string;
  ok: boolean;
  /** One sentence; when not ok, names the driver. */
  message: string;
}

/** A figure the filing check compares with the 10-K. */
export interface KindFilingFigure {
  id: string;
  label: string;
  /** The value from the saved statements, with its source (the tag and accession the checker cites), or null. */
  read: (company: CompanyFinancials) => SourcedValue | null;
}

/** A fact for the memo, with where it came from. */
export interface KindMemoFact {
  /** The memo section it belongs in, e.g. "Capital", "Portfolio". */
  group: string;
  label: string;
  value: string;
  /** Where the figure came from; opens in the sources panel as an operating memo fact's does. Omitted for a setting. */
  source?: FigureSource;
}

/** The first page's figures for a company of this kind (any may be null). */
export interface KindShareFigures {
  priceEarnings: number | null;
  priceToBook: number | null;
  dividendYield: number | null;
  returnOnEquity: number | null;
}

export interface KindSpec<Settings = unknown, Results = unknown> {
  kind: SectorKind;
  /** Labels of the two tabs whose address ids stay "dcf" and "lbo": the value tab and the kind's own tool. */
  tabs: { value: string; fourth: string };
  /**
   * The same two labels for one company, where they depend on it (Berkshire's fourth tab holds its holdings and float,
   * not a fee business LBO). Omitted: every company of the kind reads `tabs`. Read through kindTabs, never directly.
   */
  tabsFor?(context: KindContext): { value: string; fourth: string };
  /** False until the kind is built: a company of this kind does not open. */
  built: boolean;
  /**
   * Base statement lines (row keys, e.g. "totalCurrentAssets", "costOfRevenue") the kind's model does not use: the
   * mapping's warnings about them describe an operating company's statements, so the kind's overview, workbook and memo
   * leave them out and say how many (read through kindWarnings). Omitted: every warning is shown.
   */
  hiddenWarningLines?: readonly string[];
  /** Companies whose saved figures the defaults are benchmarked on (the parts kind's peer groups); the loader hands them over as reference.benchmarks. */
  benchmarkTickers?: readonly string[];
  defaults(company: CompanyFinancials, quote: MarketQuote | null, context: KindContext): KindDefaults<Settings>;
  /** The valuation on these settings. Pure; runs in the browser on every edit. */
  evaluate(company: CompanyFinancials, quote: MarketQuote | null, settings: Settings, context: KindContext): Results;
  headline(results: Results): KindHeadline;
  /** The football field's bars: the kind's methods plus the comparables and precedents it reads. */
  footballRows(results: Results, context: KindContext, quote: MarketQuote | null): ValuationRange[];
  /** The multiples the comparables tab and the peer file carry, in display order. */
  compsMultiples: KindMultiple[];
  /**
   * A company's own comparables figures at a price (also what it contributes as a peer). benchmarks: the saved figures of the
   * companies its defaults are benchmarked on (benchmarkTickers), for a figure that reads them as the page does.
   */
  peerFigures(company: CompanyFinancials, price: number | null, benchmarks?: Record<string, KindBenchmarkFigures>): Record<string, number | null>;
  outputChecks(results: Results, quote: MarketQuote | null): KindCheck[];
  /** The figures the filing check compares (13 per kind, runbook section 5). */
  filingCheckFigures: KindFilingFigure[];
  memoFacts(results: Results, company: CompanyFinancials, quote: MarketQuote | null): KindMemoFact[];
  shareFigures(company: CompanyFinancials, results: Results, quote: MarketQuote | null): KindShareFigures;
}

/** A spec of any kind, as the registry holds them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyKindSpec = KindSpec<any, any>;
