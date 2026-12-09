// =============================================================================
// REGRESSION BETAS
// Each saved company's and saved peer's beta: two years of weekly returns
// regressed on the S&P 500, and that beta with the effect of the company's own
// debt taken out. Written by scripts/universe/betas.ts. A company's starting
// beta is the median of its peers', adjusted toward one, floored, and relevered
// at its own debt (src/workspace/model.ts).
// =============================================================================

import file from "./betas.json";

export interface RegressionBeta {
  /** The slope of the stock's weekly returns on the index's. */
  raw: number;
  /** With the company's own debt taken out (Hamada). */
  unlevered: number;
  /** Weekly returns in the regression. */
  observations: number;
  /** The last week in the window, ISO (Yahoo dates a weekly bar by its first day). */
  end: string;
  /** Debt ÷ market value of equity it was unlevered at. */
  debtToEquity: number;
  taxRate: number;
  /** "net" for a saved outside peer, unlevered at its net claims ahead of the equity, as no gross debt is saved. */
  debtBasis?: "net";
}

interface BetaFile {
  source: string;
  url: string;
  method: string;
  windowEnd: string | null;
  retrieved: string;
  betas: Record<string, RegressionBeta>;
}

export const REGRESSION_BETAS = file as BetaFile;

export function regressionBeta(ticker: string): RegressionBeta | null {
  return REGRESSION_BETAS.betas[ticker.trim().toUpperCase()] ?? null;
}

/** Blume's adjustment: betas drift toward the market's 1 over time, so two thirds of the measured beta plus one third of 1. */
export const blume = (beta: number): number => 0.67 * beta + 0.33;

/**
 * The least unlevered beta (after Blume) an operating company starts with. At 0.5 the business's own cost of
 * capital is the risk-free rate plus half the equity risk premium, about 7.1% today: already below the 9% to 10%
 * returns on equity regulators allow utilities, the quietest operating businesses there are. A measured beta
 * below it says the stock had two calm years against the index, not that the business is nearly riskless.
 */
export const UNLEVERED_BETA_FLOOR = 0.5;

/** Fewer peers with a measured beta than this and the median is no better than the industry table's. */
export const MIN_PEER_BETAS = 3;

export interface PeerBeta {
  /** The starting unlevered beta: the median, Blume-adjusted, floored. */
  value: number;
  median: number;
  adjusted: number;
  floored: boolean;
  peers: { ticker: string; unlevered: number }[];
  /** The last week of the regression window, ISO. */
  windowEnd: string | null;
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/** The starting unlevered beta from a set of peers' regression betas, or null when too few of them have one. */
export function peerBeta(peers: readonly string[], lookup: (ticker: string) => RegressionBeta | null = regressionBeta): PeerBeta | null {
  const measured = [...new Set(peers.map((ticker) => ticker.toUpperCase()))]
    .map((ticker) => ({ ticker, beta: lookup(ticker) }))
    .filter((entry): entry is { ticker: string; beta: RegressionBeta } => entry.beta !== null && Number.isFinite(entry.beta.unlevered));
  if (measured.length < MIN_PEER_BETAS) return null;
  const mid = median(measured.map((entry) => entry.beta.unlevered));
  const adjusted = blume(mid);
  const value = Math.max(adjusted, UNLEVERED_BETA_FLOOR);
  const ends = measured.map((entry) => entry.beta.end).sort();
  return {
    value: Math.round(value * 1000) / 1000,
    median: Math.round(mid * 1000) / 1000,
    adjusted: Math.round(adjusted * 1000) / 1000,
    floored: adjusted < UNLEVERED_BETA_FLOOR,
    peers: measured.map((entry) => ({ ticker: entry.ticker, unlevered: entry.beta.unlevered })),
    windowEnd: ends.at(-1) ?? null,
  };
}
