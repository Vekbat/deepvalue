// =============================================================================
// FINANCIAL MATH
// Time-value helpers shared by the valuation engines.
// =============================================================================

/** Net present value of yearly cash flows, the first at time zero. */
export const npv = (rate: number, cashFlows: number[]): number => {
  return cashFlows.reduce((acc, cf, t) => acc + cf / (1 + rate) ** t, 0);
};

/**
 * Internal rate of return of yearly cash flows, the first at time zero.
 * Returns null when the flows never change sign or no rate between -99.9% and
 * 1,000% brings the net present value within `tolerance` of zero.
 */
export const solveIrr = (cashFlows: number[], tolerance = 0.0001): number | null => {
  if (!cashFlows.length) return null;
  const hasPositive = cashFlows.some((cf) => cf > 0);
  const hasNegative = cashFlows.some((cf) => cf < 0);
  if (!hasPositive || !hasNegative) return null;

  let low = -0.999;
  let high = 10;
  let lowNpv = npv(low, cashFlows);
  let highNpv = npv(high, cashFlows);

  if (Math.sign(lowNpv) === Math.sign(highNpv)) {
    let guess = 0.2;
    for (let i = 0; i < 100; i += 1) {
      const value = npv(guess, cashFlows);
      if (Math.abs(value) < tolerance) return guess;

      const derivative = cashFlows.slice(1).reduce((acc, cf, t) => {
        const period = t + 1;
        return acc - (period * cf) / (1 + guess) ** (period + 1);
      }, 0);

      if (!Number.isFinite(derivative) || derivative === 0) break;
      const next = guess - value / derivative;
      if (!Number.isFinite(next) || next <= -0.999) break;
      guess = next;
    }
    return null;
  }

  for (let i = 0; i < 200; i += 1) {
    const mid = (low + high) / 2;
    const midNpv = npv(mid, cashFlows);
    if (Math.abs(midNpv) < tolerance) return mid;

    if (Math.sign(midNpv) === Math.sign(lowNpv)) {
      low = mid;
      lowNpv = midNpv;
    } else {
      high = mid;
      highNpv = midNpv;
    }

    if (Math.abs(high - low) < tolerance) {
      return (high + low) / 2;
    }
  }

  return null;
};
