// =============================================================================
// THE RETURN ON BOOK WITH UNDERWRITING AT ITS MEDIAN
// A property and casualty insurer's or reinsurer's starting return: the
// latest earnings with the underwriting margin restated to the five-year
// median combined ratio, after tax, over the latest average book. Underwriting
// is cyclical (catastrophe years, reserve releases, pricing), so it is taken
// through the cycle; investment income is left at the latest twelve months',
// the yield the bond book earns today, which a median of past returns would
// not see. Pure.
// =============================================================================

export interface NormalisedReturnInputs {
  /** Earnings to common over the latest period (after leaving out a business sold in it). */
  earnings: number | null;
  /** The latest period's average book on the equity basis. */
  averageBook: number | null;
  premiumsEarned: number | null;
  /** The latest period's combined ratio, and the median of the last fiscal years' with how many there were. */
  combinedRatio: number | null;
  medianCombinedRatio: number | null;
  medianYears: number;
  /** The tax rate on the change in underwriting result. */
  taxRate: number;
}

export interface NormalisedReturn {
  value: number;
  earnings: number;
  /** The after-tax change in underwriting result: (latest − median combined ratio) × premiums × (1 − tax). */
  adjustment: number;
  normalisedEarnings: number;
  averageBook: number;
  premiumsEarned: number;
  combinedRatio: number;
  medianCombinedRatio: number;
  medianYears: number;
  taxRate: number;
}

/** At least this many fiscal years' combined ratios make a median the underwriting is restated to. */
export const NORMALISED_MIN_YEARS = 3;

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** Null where a figure is missing, the book is not positive, or fewer than three fiscal years' combined ratios are known. */
export function normalisedReturn(inputs: NormalisedReturnInputs): NormalisedReturn | null {
  const { earnings, averageBook, premiumsEarned, combinedRatio, medianCombinedRatio, medianYears, taxRate } = inputs;
  if (!finite(earnings) || !finite(averageBook) || !(averageBook > 0) || !finite(premiumsEarned) || !(premiumsEarned > 0)) return null;
  if (!finite(combinedRatio) || !finite(medianCombinedRatio) || medianYears < NORMALISED_MIN_YEARS) return null;
  const adjustment = (combinedRatio - medianCombinedRatio) * premiumsEarned * (1 - taxRate);
  const normalisedEarnings = earnings + adjustment;
  return {
    value: normalisedEarnings / averageBook,
    earnings,
    adjustment,
    normalisedEarnings,
    averageBook,
    premiumsEarned,
    combinedRatio,
    medianCombinedRatio,
    medianYears,
    taxRate,
  };
}
