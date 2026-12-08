// =============================================================================
// SUMMARY STATISTICS
// The summary a comparables or precedents table ends with.
// =============================================================================

export interface Statistics {
  count: number;
  mean: number;
  median: number;
  /** First quartile: a quarter of the values are at or below it. */
  lowerQuartile: number;
  /** Third quartile: three quarters of the values are at or below it. */
  upperQuartile: number;
  min: number;
  max: number;
}

/**
 * The value at a fraction of the way through the sorted list, interpolating
 * between neighbours. This is the method spreadsheets use for QUARTILE.INC and
 * PERCENTILE.INC, so the figures match what an analyst would compute by hand.
 */
export function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return Number.NaN;
  const position = (sorted.length - 1) * Math.min(Math.max(fraction, 0), 1);
  const below = Math.floor(position);
  const above = Math.ceil(position);
  const lower = sorted[below]!;
  const upper = sorted[above]!;
  return lower + (upper - lower) * (position - below);
}

/** Summary of the finite values in a list. Null when there are none. */
export function statistics(values: (number | null | undefined)[]): Statistics | null {
  const sorted = values
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value))
    .sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return {
    count: sorted.length,
    mean: sorted.reduce((acc, value) => acc + value, 0) / sorted.length,
    median: percentile(sorted, 0.5),
    lowerQuartile: percentile(sorted, 0.25),
    upperQuartile: percentile(sorted, 0.75),
    min: sorted[0]!,
    max: sorted[sorted.length - 1]!,
  };
}
