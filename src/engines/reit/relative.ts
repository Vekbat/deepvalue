// =============================================================================
// REIT COMPARABLES
// A REIT's own multiples at a price, and the value per share its peers'
// multiples (or deals') imply. Quartiles as the operating comparables use
// them: the lower to the upper quartile, the median in the middle. Pure.
// =============================================================================

import { statistics, type Statistics } from "../shared/statistics";
import { finite } from "./types";

/** Fewer peers than this with a figure, and the figure gives no range. */
export const MIN_PEERS = 3;

export interface PeerRange {
  statistics: Statistics;
  /** Value per share at the lower quartile, the median and the upper quartile (low ≤ high). */
  low: number;
  mid: number;
  high: number;
}

/** Peers' multiples applied to the company's own per-share metric (P/FFO × FFO per share); null below MIN_PEERS or without a positive metric. */
export function peerRange(values: (number | null | undefined)[], metric: number | null): PeerRange | null {
  const stats = statistics(values.filter((value): value is number => finite(value) && value > 0));
  if (!stats || stats.count < MIN_PEERS || !finite(metric) || metric <= 0) return null;
  return { statistics: stats, low: stats.lowerQuartile * metric, mid: stats.median * metric, high: stats.upperQuartile * metric };
}

/** Peers' yields applied to the dividend: a higher yield is a lower value, so the ends swap. */
export function yieldRange(values: (number | null | undefined)[], dividendPerShare: number | null): PeerRange | null {
  const stats = statistics(values.filter((value): value is number => finite(value) && value > 0));
  if (!stats || stats.count < MIN_PEERS || !finite(dividendPerShare) || dividendPerShare <= 0) return null;
  return { statistics: stats, low: dividendPerShare / stats.upperQuartile, mid: dividendPerShare / stats.median, high: dividendPerShare / stats.lowerQuartile };
}

/**
 * Peers' EV/EBITDA applied to the company's EBITDA, less what ranks ahead of the common (debt, preferred, other
 * noncontrolling interests, net of cash), per share and unit.
 */
export function enterpriseRange(values: (number | null | undefined)[], ebitda: number | null, claimsAhead: number | null, sharesAndUnits: number | null): PeerRange | null {
  const stats = statistics(values.filter((value): value is number => finite(value) && value > 0));
  if (!stats || stats.count < MIN_PEERS || !finite(ebitda) || ebitda <= 0 || !finite(claimsAhead) || !finite(sharesAndUnits) || sharesAndUnits <= 0) return null;
  const perShare = (multiple: number) => (multiple * ebitda - claimsAhead) / sharesAndUnits;
  return { statistics: stats, low: perShare(stats.lowerQuartile), mid: perShare(stats.median), high: perShare(stats.upperQuartile) };
}

/** Peers' (or deals') cap rates turned into NAV per share by the function given: a higher cap rate is a lower value. */
export function capRateRange(values: (number | null | undefined)[], navAt: (capRate: number) => number | null): PeerRange | null {
  const stats = statistics(values.filter((value): value is number => finite(value) && value > 0));
  if (!stats || stats.count < MIN_PEERS) return null;
  const low = navAt(stats.upperQuartile);
  const mid = navAt(stats.median);
  const high = navAt(stats.lowerQuartile);
  return finite(low) && finite(mid) && finite(high) ? { statistics: stats, low, mid, high } : null;
}

export const median = (values: (number | null | undefined)[]): number | null => statistics(values)?.median ?? null;
