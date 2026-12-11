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

/** The EV/EBITDA sensitivity: steps of a turn either side of the peers' median, and EBITDA moved either way. */
export const EV_GRID_TURNS = [-2, -1, 0, 1, 2];
export const EV_GRID_EBITDA = [-0.05, 0, 0.05];

export interface EvGrid {
  /** The peers' median EV/EBITDA, the grid's middle column. */
  median: number;
  multiples: number[];
  ebitdaChanges: number[];
  /** Value per share and unit: rows are the EBITDA changes, columns the multiples. */
  perShare: (number | null)[][];
}

/** Value per share at each multiple and EBITDA change: (multiple × EBITDA × (1 + change) − claims ahead) ÷ shares and units. */
export function evGrid(median: number | null, ebitda: number | null, claimsAhead: number | null, sharesAndUnits: number | null): EvGrid | null {
  if (!finite(median) || median <= 0 || !finite(ebitda) || ebitda <= 0 || !finite(claimsAhead) || !finite(sharesAndUnits) || sharesAndUnits <= 0) return null;
  const multiples = EV_GRID_TURNS.map((turn) => median + turn).filter((multiple) => multiple > 0);
  return {
    median,
    multiples,
    ebitdaChanges: EV_GRID_EBITDA,
    perShare: EV_GRID_EBITDA.map((change) => multiples.map((multiple) => (multiple * ebitda * (1 + change) - claimsAhead) / sharesAndUnits)),
  };
}
