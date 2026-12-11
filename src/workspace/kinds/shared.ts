// =============================================================================
// SHARED HELPERS FOR EVERY KIND
// The cost of equity every equity method starts from (runbook section 9):
// CAPM with the app's risk-free rate and equity risk premium, on the peers'
// median regression beta, levered, held between 8% and 14%. Pure.
// =============================================================================

import type { RegressionBeta } from "@/data/reference/betas";

/**
 * A value against the share price in words, to the precision its band check compares it at: two decimals, or more
 * where two would put it on the other side of an edge of the band (BNY's 0.4992x, outside 0.5x to 2x, reads 0.4992x,
 * not 0.50x). Every kind's review shows its ratio so, and the check compares the ratio unrounded.
 */
export function ratioText(ratio: number, band: { readonly low: number; readonly high: number }): string {
  const side = (x: number): number => (x < band.low ? -1 : x > band.high ? 1 : 0);
  for (let digits = 2; digits < 6; digits++) {
    if (side(Number(ratio.toFixed(digits))) === side(ratio)) return ratio.toFixed(digits);
  }
  return String(ratio);
}

export const COST_OF_EQUITY_FLOOR = 0.08;
export const COST_OF_EQUITY_CAP = 0.14;
/** Fewer measured peers than this and there is no peer beta: the market's 1.0 stands in, with a note. */
export const MIN_PEER_BETAS = 3;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** Half the two-year weekly beta and half the five-year monthly one, levered as measured; the weekly alone without three years of months. */
export const blendedRaw = (beta: RegressionBeta): number => (beta.monthly ? 0.5 * beta.raw + 0.5 * beta.monthly.raw : beta.raw);

/** The peers' median levered beta, Blume-adjusted, and the peers it was measured on; null with fewer than three measured. */
export function leveredPeerBeta(peers: readonly string[], lookup: (ticker: string) => RegressionBeta | null): { value: number; basis: string } | null {
  const measured = [...new Set(peers.map((ticker) => ticker.toUpperCase()))]
    .map((ticker) => ({ ticker, beta: lookup(ticker) }))
    .filter((entry): entry is { ticker: string; beta: RegressionBeta } => entry.beta !== null && Number.isFinite(entry.beta.raw));
  if (measured.length < MIN_PEER_BETAS) return null;
  const mid = median(measured.map((entry) => blendedRaw(entry.beta)));
  const value = Math.round((0.67 * mid + 0.33) * 1000) / 1000;
  return {
    value,
    basis: `Median regression beta of ${measured.length} peers (${measured.map((entry) => entry.ticker).join(", ")}), levered as measured, ${mid.toFixed(2)}; Blume-adjusted to ${value.toFixed(2)}`,
  };
}

/** CAPM, held between the floor and the cap; says which bound applied. */
export function costOfEquity(riskFreeRate: number, beta: number, equityRiskPremium: number): { value: number; bound: "floor" | "cap" | null } {
  const raw = riskFreeRate + beta * equityRiskPremium;
  if (raw < COST_OF_EQUITY_FLOOR) return { value: COST_OF_EQUITY_FLOOR, bound: "floor" };
  if (raw > COST_OF_EQUITY_CAP) return { value: COST_OF_EQUITY_CAP, bound: "cap" };
  return { value: raw, bound: null };
}
