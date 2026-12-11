// =============================================================================
// CAPITAL AGAINST A TARGET
// Capital held against a base it must cover (risk-weighted assets, premiums,
// total assets), the ratio that gives, and what sits above or below a target
// ratio. What sits above can be paid out today; a shortfall must be retained.
// Pure.
// =============================================================================

export interface CapitalPosition {
  held: number;
  base: number;
  /** Held ÷ base. */
  ratio: number;
  targetRatio: number;
  /** Target ratio × base. */
  required: number;
  /** Held − required; negative for a shortfall. */
  excess: number;
}

/** Null when the base is missing or not positive, or a figure is not a number. */
export function capitalAgainstTarget(held: number | null, base: number | null, targetRatio: number | null): CapitalPosition | null {
  if (held === null || base === null || targetRatio === null) return null;
  if (!Number.isFinite(held) || !Number.isFinite(base) || !Number.isFinite(targetRatio) || base <= 0) return null;
  const required = targetRatio * base;
  return { held, base, ratio: held / base, targetRatio, required, excess: held - required };
}

export interface PayoutCapacity {
  /** Excess capital today, where positive (a shortfall is shown, not paid). */
  excessToday: number;
  /** What next year's earnings leave once the book has grown at the target. */
  distributableNextYear: number;
  /** Dividends at today's rate. */
  dividends: number;
  /** Excess today + distributable next year − dividends: what buybacks could return over the coming year. */
  buybacks: number;
  /** Buybacks ÷ market value, when the market value is known. */
  shareOfMarketValue: number | null;
  /** Shares the buybacks would retire at the price, when it is known. */
  sharesRetired: number | null;
}

export function payoutCapacity(input: { excess: number; distributableNextYear: number; dividends: number; marketValue: number | null; price: number | null }): PayoutCapacity {
  const excessToday = Math.max(input.excess, 0);
  const buybacks = Math.max(excessToday + input.distributableNextYear - input.dividends, 0);
  return {
    excessToday,
    distributableNextYear: input.distributableNextYear,
    dividends: input.dividends,
    buybacks,
    shareOfMarketValue: input.marketValue && input.marketValue > 0 ? buybacks / input.marketValue : null,
    sharesRetired: input.price && input.price > 0 ? buybacks / input.price : null,
  };
}
