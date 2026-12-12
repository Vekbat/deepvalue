// =============================================================================
// FOOTBALL FIELD
// Lines up the value per share each method implies, on one axis. Pure.
//
// The methods themselves live in their own engines; this file only assembles
// their ranges, finds where they agree, and solves for what a financial buyer
// could pay.
// =============================================================================

export type ValuationMethod = "market" | "dcf" | "comps" | "precedents" | "lbo";

export const METHOD_ORDER: readonly ValuationMethod[] = ["market", "comps", "precedents", "dcf", "lbo"];

export const METHOD_LABEL: Record<ValuationMethod, string> = {
  market: "Market",
  comps: "Trading comparables",
  precedents: "Precedent transactions",
  dcf: "Discounted cash flow",
  lbo: "Leveraged buyout",
};

/** One bar: the value per share a method implies, from its low case to its high case. */
export interface ValuationRange {
  /** Stable identifier, unique within a field. */
  id: string;
  method: ValuationMethod;
  /** What the bar is, in a few words: "EV / EBITDA", "52-week range". */
  label: string;
  /** What the two ends stand for: "Lower to upper quartile of 8 peers". */
  basis: string;
  low: number;
  /** The method's central value, when it has one. */
  mid: number | null;
  high: number;
  /** Built on sample data, not on evidence: drawn, but left out of what the methods agree on. */
  illustrative?: boolean;
}

/** A bar that could not be drawn, and why. */
export interface MissingRange {
  id: string;
  method: ValuationMethod;
  label: string;
  reason: string;
}

type Band = { low: number; high: number };

export interface FootballField {
  /** Bars in display order: by method, then in the order given. */
  ranges: ValuationRange[];
  missing: MissingRange[];
  /** Axis bounds that hold every bar and the share price, with headroom. Null when there is nothing to draw. */
  domain: { min: number; max: number } | null;
  /** The share price, when known. */
  sharePrice: number | null;
  /**
   * The single common band, if there is exactly one. Never bridge gaps.
   */
  overlap: Band | null;
  /** Every disjoint interval supported by at least one bar of each valuation method. */
  overlaps: Band[];
  /** Median of the methods' central values, market excluded. */
  centralValue: number | null;
}

const usable = (range: ValuationRange): boolean =>
  Number.isFinite(range.low) && Number.isFinite(range.high) && range.high > 0;

/** Swaps the ends if they arrive reversed, and floors the low end at zero: a share cannot be worth less. */
function normalise(range: ValuationRange): ValuationRange {
  const low = Math.max(Math.min(range.low, range.high), 0);
  const high = Math.max(range.low, range.high);
  const mid = range.mid !== null && Number.isFinite(range.mid) ? Math.min(Math.max(range.mid, low), high) : null;
  return { ...range, low, mid, high };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Rounds an axis bound outward to a tidy number for its size. */
function tidy(value: number, direction: "down" | "up"): number {
  if (value <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const step = magnitude / 2;
  return direction === "down" ? Math.floor(value / step) * step : Math.ceil(value / step) * step;
}

function commonBands(ranges: ValuationRange[]): Band[] {
  const byMethod = new Map<ValuationMethod, Band[]>();
  for (const { method, low, high } of [...ranges].sort((a, b) => a.low - b.low)) {
    const bands = byMethod.get(method) ?? [];
    const last = bands.at(-1);
    if (last && low <= last.high) last.high = Math.max(last.high, high);
    else bands.push({ low, high });
    byMethod.set(method, bands);
  }
  if (byMethod.size < 2) return [];
  // Intersect the unions. Disjoint multiples are separate areas of support.
  return [...byMethod.values()].reduce((common, bands) =>
    common.flatMap((left) => bands
      .map((right) => ({ low: Math.max(left.low, right.low), high: Math.min(left.high, right.high) }))
      .filter(({ low, high }) => low <= high)),
  );
}

export function buildFootballField(input: {
  ranges: ValuationRange[];
  missing?: MissingRange[];
  sharePrice: number | null;
}): FootballField {
  const missing = [...(input.missing ?? [])];
  const ranges: ValuationRange[] = [];
  for (const range of input.ranges) {
    if (usable(range)) ranges.push(normalise(range));
    else missing.push({ id: range.id, method: range.method, label: range.label, reason: "The method produced no positive value per share." });
  }
  ranges.sort((a, b) => METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method));
  missing.sort((a, b) => METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method));

  const sharePrice =
    input.sharePrice !== null && Number.isFinite(input.sharePrice) && input.sharePrice > 0 ? input.sharePrice : null;

  const points = [...ranges.flatMap((range) => [range.low, range.high]), ...(sharePrice !== null ? [sharePrice] : [])];
  let domain: FootballField["domain"] = null;
  if (points.length > 0) {
    const lowest = Math.min(...points);
    const highest = Math.max(...points);
    const padding = Math.max((highest - lowest) * 0.08, highest * 0.02);
    domain = { min: tidy(Math.max(lowest - padding, 0), "down"), max: tidy(highest + padding, "up") };
  }

  const valuation = ranges.filter((range) => range.method !== "market" && !range.illustrative);
  const overlaps = commonBands(valuation);
  const overlap = overlaps.length === 1 ? overlaps[0]! : null;

  const centralValue = median(valuation.map((range) => range.mid).filter((mid): mid is number => mid !== null));

  return { ranges, missing, domain, sharePrice, overlap, overlaps, centralValue };
}

// ── What a financial buyer could pay ────────────────────────────────────────

export interface AbilityToPay {
  /** The most that can be paid while still earning the return, or null when no price in the bounds does. */
  value: number | null;
  /** Why there is no value, in plain words. */
  reason: string | null;
}

/**
 * The highest price at which a buyer still earns the target return.
 *
 * `returnAt` gives the return for a price and must fall as the price rises,
 * which a buyout's return does: paying more for the same cash flows earns less.
 * It may return null where the model cannot be computed. Solved by bisection,
 * so the model is run about twenty times.
 */
export function solveAbilityToPay(input: {
  returnAt: (price: number) => number | null;
  targetReturn: number;
  /** Prices to search between. */
  low: number;
  high: number;
  /** Stop when the bracket is this narrow, as a share of the price. */
  tolerance?: number;
}): AbilityToPay {
  const { returnAt, targetReturn } = input;
  const tolerance = input.tolerance ?? 0.0005;
  let low = input.low;
  let high = input.high;
  if (!(low > 0) || !(high > low)) return { value: null, reason: "There is no range of prices to search." };

  const atLow = returnAt(low);
  if (atLow === null) return { value: null, reason: "The buyout cannot be computed at the lowest price searched." };
  if (atLow < targetReturn) {
    return { value: null, reason: "The buyout misses the target return even at the lowest price searched." };
  }
  const atHigh = returnAt(high);
  if (atHigh !== null && atHigh >= targetReturn) {
    return { value: null, reason: "The buyout earns the target return even at the highest price searched." };
  }

  for (let step = 0; step < 60 && (high - low) / high > tolerance; step++) {
    const middle = (low + high) / 2;
    const value = returnAt(middle);
    // A price too high to compute is a price too high to pay.
    if (value !== null && value >= targetReturn) low = middle;
    else high = middle;
  }
  return { value: low, reason: null };
}
