// =============================================================================
// PRICE AGAINST BOOK AND RETURN, ACROSS PEERS
// A multiple of book is earned by the return on it: peers that earn more trade
// at more. A straight line through the peers' (return, multiple of book) points
// says what multiple the company's own return would fetch, and how far it
// trades from that line. Also the plain quartiles of any peer multiple applied
// to the company's own figure. Pure.
// =============================================================================

import { statistics, type Statistics } from "../shared/statistics";

export interface PeerPoint {
  ticker: string;
  /** The driver, e.g. the return on book. */
  x: number;
  /** The multiple, e.g. price to book. */
  y: number;
}

export interface LineFit {
  slope: number;
  intercept: number;
  /** Share of the multiples' spread the line explains. */
  rSquared: number;
  /** Standard deviation of the points about the line, with n − 2 degrees of freedom. */
  residualStandardError: number;
  points: PeerPoint[];
}

/** The fewest points a line needs before it means anything. */
export const MINIMUM_FIT_POINTS = 4;

/** Least squares through the points; null with fewer than the minimum or no spread in x. */
export function fitLine(points: PeerPoint[], minimum = MINIMUM_FIT_POINTS): LineFit | null {
  const usable = points.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));
  const n = usable.length;
  if (n < minimum) return null;
  const meanX = usable.reduce((sum, p) => sum + p.x, 0) / n;
  const meanY = usable.reduce((sum, p) => sum + p.y, 0) / n;
  const sxx = usable.reduce((sum, p) => sum + (p.x - meanX) ** 2, 0);
  const sxy = usable.reduce((sum, p) => sum + (p.x - meanX) * (p.y - meanY), 0);
  const syy = usable.reduce((sum, p) => sum + (p.y - meanY) ** 2, 0);
  if (sxx <= 0) return null;
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;
  const residual = usable.reduce((sum, p) => sum + (p.y - (intercept + slope * p.x)) ** 2, 0);
  return {
    slope,
    intercept,
    rSquared: syy > 0 ? 1 - residual / syy : 0,
    residualStandardError: n > 2 ? Math.sqrt(residual / (n - 2)) : 0,
    points: usable,
  };
}

export interface MultipleOnLine {
  fit: LineFit;
  /** The company's own driver. */
  x: number;
  /** The multiple the line gives at the company's driver. */
  fitted: number;
  /** One residual standard error either side, floored at zero. */
  low: number;
  high: number;
  /** The company's own multiple at its price, when known. */
  actual: number | null;
  /** Actual − fitted: above zero, the company trades above its peers' line. */
  residual: number | null;
}

export function multipleOnLine(points: PeerPoint[], x: number | null, actual: number | null, minimum = MINIMUM_FIT_POINTS): MultipleOnLine | null {
  if (x === null || !Number.isFinite(x)) return null;
  const fit = fitLine(points, minimum);
  if (!fit) return null;
  const fitted = fit.intercept + fit.slope * x;
  // A line that falls as the driver rises (a higher return earning a lower multiple), or that gives no positive
  // multiple at the company's driver, says nothing about its value: no figure, as with too few peers.
  if (!(fit.slope > 0) || !(fitted > 0)) return null;
  return {
    fit,
    x,
    fitted,
    low: Math.max(fitted - fit.residualStandardError, 0),
    high: Math.max(fitted + fit.residualStandardError, 0),
    actual,
    residual: actual !== null && Number.isFinite(actual) ? actual - fitted : null,
  };
}

/** The fewest peers a quartile range needs. */
export const MINIMUM_PEERS = 3;

export interface PeerRange {
  statistics: Statistics;
  /** The company's own figure the multiple is applied to (per share). */
  base: number;
  /** Per share at the lower quartile, median and upper quartile. */
  low: number;
  mid: number;
  high: number;
}

/** A peer multiple's quartiles applied to a per-share figure; null with too few peers or a base that is not positive. */
export function peerRange(multiples: (number | null | undefined)[], base: number | null, minimum = MINIMUM_PEERS): PeerRange | null {
  const stats = statistics(multiples.filter((value) => typeof value === "number" && Number.isFinite(value) && value > 0));
  if (!stats || stats.count < minimum || base === null || !Number.isFinite(base) || base <= 0) return null;
  return { statistics: stats, base, low: stats.lowerQuartile * base, mid: stats.median * base, high: stats.upperQuartile * base };
}
