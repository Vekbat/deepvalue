// =============================================================================
// REGRESSION BETAS
// Each saved company's and saved peer's beta: two years of weekly returns and
// five years of monthly returns regressed on the S&P 500, and each with the
// effect of the company's own debt taken out. Written by
// scripts/universe/betas.ts. A company's starting beta is the median of its
// peers' blend of the two, adjusted toward one, floored, and relevered at its
// target debt (src/workspace/model.ts).
// =============================================================================

import file from "./betas.json";
import { periodClosed } from "./closedPeriods";

export interface RegressionBeta {
  /** The slope of the stock's weekly returns on the index's. */
  raw: number;
  /** With the company's own debt taken out (Hamada). */
  unlevered: number;
  /** Weekly returns in the regression. */
  observations: number;
  /** ISO label for the last week in the window. */
  end: string;
  /** Confirmed adjusted close date on the final session. Older records have only the label. */
  sessionEnd?: string;
  /** Debt ÷ market value of equity it was unlevered at. */
  debtToEquity: number;
  taxRate: number;
  /** "net" for a saved outside peer, unlevered at its net claims ahead of the equity, as no gross debt is saved. */
  debtBasis?: "net";
  /** Five years of monthly returns on the same index, unlevered at the same debt; absent with fewer than 36 months. */
  monthly?: { raw: number; unlevered: number; observations: number; end: string; sessionEnd?: string };
  marketEvidence?: { provider: string; symbol: string; benchmarkProvider: string; benchmarkSymbol: string; exchangeTimezone: string; currency: string; adjustment: string; from: string; through: string; firstSession: string };
}

/**
 * The unlevered beta a company's peers are measured by: half the two-year weekly beta and half the five-year monthly
 * one, or the weekly alone when there are not three years of months. Two years of weeks can catch one calm stretch
 * (Exxon 0.08, Duke −0.13 against an index led by a few technology names); five years of months see a cycle, but
 * fewer, noisier points. Bankers' services blend them for the same reason.
 */
export function blendedUnlevered(beta: RegressionBeta): number {
  return beta.monthly && Number.isFinite(beta.monthly.unlevered) ? (beta.unlevered + beta.monthly.unlevered) / 2 : beta.unlevered;
}

interface BetaFile {
  source: string;
  url: string;
  method: string;
  windowEnd: string | null;
  windowSessionEnd?: string | null;
  retrieved: string;
  betas: Record<string, RegressionBeta>;
}

export const REGRESSION_BETAS = file as BetaFile;

/** Reject unfinished bars on read too, including older saves and partial refreshes. */
export function betaAtClose(beta: RegressionBeta | undefined, asOf: string | null): RegressionBeta | null {
  if (!beta || beta.end.length !== 10 || !periodClosed(beta.end, asOf, beta.sessionEnd)) return null;
  if (!beta.monthly || (beta.monthly.end.length === 7 && periodClosed(beta.monthly.end, asOf, beta.monthly.sessionEnd))) return beta;
  const weekly = { ...beta };
  delete weekly.monthly;
  return weekly;
}

export function regressionBeta(ticker: string, asOf: string | null = null): RegressionBeta | null {
  return betaAtClose(REGRESSION_BETAS.betas[ticker.trim().toUpperCase()], asOf);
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
  /** Each peer's blended unlevered beta, with its weekly and monthly parts. */
  peers: { ticker: string; unlevered: number; weekly?: number; monthly?: number | null }[];
  /** How many of the peers have a five-year monthly beta in the blend. */
  withMonthly?: number;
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
  const mid = median(measured.map((entry) => blendedUnlevered(entry.beta)));
  const adjusted = blume(mid);
  const value = Math.max(adjusted, UNLEVERED_BETA_FLOOR);
  const ends = measured.map((entry) => entry.beta.end).sort();
  return {
    value: Math.round(value * 1000) / 1000,
    median: Math.round(mid * 1000) / 1000,
    adjusted: Math.round(adjusted * 1000) / 1000,
    floored: adjusted < UNLEVERED_BETA_FLOOR,
    peers: measured.map((entry) => ({
      ticker: entry.ticker,
      unlevered: Math.round(blendedUnlevered(entry.beta) * 1000) / 1000,
      weekly: entry.beta.unlevered,
      monthly: entry.beta.monthly?.unlevered ?? null,
    })),
    withMonthly: measured.filter((entry) => entry.beta.monthly).length,
    windowEnd: ends.at(-1) ?? null,
  };
}

/** The most debt a target capital structure starts with, as a share of capital: beyond it the weights are the business's leverage, not its industry's. */
export const TARGET_DEBT_WEIGHT_CAP = 0.5;

export interface PeerDebtWeight {
  /** The starting debt weight: the median, held at no more than TARGET_DEBT_WEIGHT_CAP. */
  value: number;
  median: number;
  capped: boolean;
  /** Each peer's debt ÷ (debt + market value of equity), at the date its beta was measured. */
  peers: { ticker: string; weight: number }[];
}

/**
 * A target capital structure from the peers: the median of their debt ÷ (debt + market value of equity), measured
 * with their regression betas at the saved price, held at no more than half. Bankers weigh a WACC at the structure
 * the business would carry over time, not at one company's leverage on one day: Charter's 84% debt weight on a
 * depressed share price would otherwise discount its cash flow at little more than the cost of its debt.
 * Null when fewer than three peers have one.
 */
export function peerDebtWeight(peers: readonly string[], lookup: (ticker: string) => RegressionBeta | null = regressionBeta): PeerDebtWeight | null {
  const measured = [...new Set(peers.map((ticker) => ticker.toUpperCase()))]
    .map((ticker) => ({ ticker, beta: lookup(ticker) }))
    .filter((entry): entry is { ticker: string; beta: RegressionBeta } => entry.beta !== null && Number.isFinite(entry.beta.debtToEquity) && entry.beta.debtToEquity >= 0);
  if (measured.length < MIN_PEER_BETAS) return null;
  const weights = measured.map((entry) => ({ ticker: entry.ticker, weight: Math.round((entry.beta.debtToEquity / (1 + entry.beta.debtToEquity)) * 1000) / 1000 }));
  const mid = median(weights.map((entry) => entry.weight));
  return {
    value: Math.round(Math.min(mid, TARGET_DEBT_WEIGHT_CAP) * 1000) / 1000,
    median: Math.round(mid * 1000) / 1000,
    capped: mid > TARGET_DEBT_WEIGHT_CAP,
    peers: weights,
  };
}
