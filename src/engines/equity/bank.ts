// =============================================================================
// WHAT ONLY A BANK HAS
// The pieces of the equity method a bank adds to the excess-return core: the
// common equity tier 1 target the payout holds, the net charge-off rate over
// the last five years, and the credit stress the Capital tab shows (one, two
// and three times the five-year peak charge-off rate, on a year's earnings and
// on CET1). The stress is shown beside the value; it never changes it. Pure.
// =============================================================================

export interface CapitalTargetRule {
  /** Points held above the regulator's requirement: management's buffer. */
  buffer: number;
  /** The target is never below this, and is this where no requirement is filed. */
  floor: number;
  /** Fiscal years averaged for the label shown beside the target (never the target itself). */
  years: number;
}

/**
 * K10 fix 3: the bank's regulatory requirement (minimum + stress capital buffer + G-SIB surcharge) plus a point, never
 * below 10%; 10% where no requirement is filed or the bank's binding limit is leverage (a broker). The bank's own
 * three-year average is shown beside it, not used: a target from its own history would penalise a bank for returning
 * capital it had built.
 */
export const CAPITAL_TARGET_RULE: CapitalTargetRule = { buffer: 0.01, floor: 0.1, years: 3 };

export interface CapitalTarget {
  /** The bank's own average CET1 ratio over the years averaged, and those years' ratios: a label, not the target. */
  ownAverage: number | null;
  ratios: number[];
  floor: number;
  buffer: number;
  /** The regulator's requirement for this bank (minimum plus buffers), where filed or stated; null where not, or ignored. */
  required: number | null;
  /** Requirement + buffer, where there is a requirement. */
  fromRequired: number | null;
  /** The larger of requirement + buffer and the floor. */
  target: number;
  /** "required": requirement + buffer; "floor": 10%, with or without a requirement; "leverage": 10%, leverage binds. */
  setBy: "required" | "floor" | "leverage";
}

/**
 * The CET1 ratio the payout holds: requirement + buffer, floored; the floor alone where the requirement is not filed
 * or, for a broker whose binding limit is leverage, not what binds.
 */
export function capitalTarget(ratios: (number | null)[], required: number | null, options: { leverageBinds?: boolean } = {}, rule: CapitalTargetRule = CAPITAL_TARGET_RULE): CapitalTarget {
  const recent = ratios.filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0).slice(-rule.years);
  const ownAverage = recent.length ? recent.reduce((sum, value) => sum + value, 0) / recent.length : null;
  const req = !options.leverageBinds && required !== null && Number.isFinite(required) && required > 0 ? required : null;
  const fromRequired = req !== null ? req + rule.buffer : null;
  const common = { ownAverage, ratios: recent, floor: rule.floor, buffer: rule.buffer, required: req, fromRequired };
  if (options.leverageBinds) return { ...common, target: rule.floor, setBy: "leverage" };
  if (fromRequired !== null && fromRequired > rule.floor) return { ...common, target: fromRequired, setBy: "required" };
  return { ...common, target: rule.floor, setBy: "floor" };
}

/**
 * Capital added to the value: CET1 above the target in full; a shortfall only as far as CET1 is below the requirement
 * itself (a bank between its requirement and its target needs no new capital), and none where no requirement is known.
 */
export function capitalAdded(excessOverTarget: number, held: number, base: number, required: number | null): number {
  if (excessOverTarget >= 0) return excessOverTarget;
  if (required === null || !(base > 0)) return 0;
  return Math.max(excessOverTarget, Math.min(held - required * base, 0));
}

export interface ChargeOffYear {
  fiscalYear: number;
  netChargeOffs: number | null;
  /** Loans at the year end. */
  loans: number | null;
}

export interface ChargeOffRate {
  fiscalYear: number;
  netChargeOffs: number;
  /** Average of opening and closing loans, or the closing loans where the opening is not filed. */
  averageLoans: number;
  rate: number;
  basis: "average" | "closing";
}

export interface ChargeOffHistory {
  rates: ChargeOffRate[];
  /** The highest rate of the last `years` fiscal years. */
  peak: ChargeOffRate | null;
  years: number;
}

/** Net charge-offs over average loans for each fiscal year (oldest first), and the peak of the last five. */
export function chargeOffHistory(years: ChargeOffYear[], window = 5): ChargeOffHistory {
  const rates: ChargeOffRate[] = [];
  years.forEach((year, i) => {
    const closing = year.loans;
    const opening = i > 0 ? years[i - 1]!.loans : null;
    if (year.netChargeOffs === null || closing === null || !(closing > 0)) return;
    const average = opening !== null && opening > 0 ? (opening + closing) / 2 : closing;
    rates.push({ fiscalYear: year.fiscalYear, netChargeOffs: year.netChargeOffs, averageLoans: average, rate: year.netChargeOffs / average, basis: opening !== null && opening > 0 ? "average" : "closing" });
  });
  const recent = rates.slice(-window);
  const peak = recent.reduce<ChargeOffRate | null>((best, rate) => (best === null || rate.rate > best.rate ? rate : best), null);
  return { rates, peak, years: recent.length };
}

export interface CreditStressInput {
  /** The charge-off rate the stress multiplies (the five-year peak). */
  peakRate: number;
  /** Loans today. */
  loans: number;
  /** Provision for credit losses over the latest twelve months. */
  provision: number;
  netIncomeToCommon: number;
  taxRate: number;
  cet1Capital: number | null;
  riskWeightedAssets: number | null;
  targetRatio: number | null;
  requiredRatio: number | null;
  multiples: number[];
}

export interface CreditStressCase {
  multiple: number;
  /** Multiple × peak rate. */
  chargeOffRate: number;
  /** Rate × loans: the credit cost of a year at that rate. */
  creditCost: number;
  /** Credit cost above the latest provision, before tax; zero where the provision already covers it. */
  additionalBeforeTax: number;
  additionalAfterTax: number;
  /** Net income to common with the additional cost. */
  netIncomeToCommon: number;
  /** Change in net income to common, as a share of it. */
  earningsChange: number | null;
  /** CET1 ratio after the after-tax cost is taken from CET1 capital (risk-weighted assets held). */
  cet1RatioAfter: number | null;
  /** In points of CET1 ratio, negative. */
  cet1RatioChange: number | null;
  /** Whether the ratio after stays at or above the target and the requirement. */
  aboveTarget: boolean | null;
  aboveRequired: boolean | null;
}

/**
 * One year of charge-offs at a multiple of the peak rate in place of the latest provision. A stress never charges less
 * than the provision already taken, so where the provision covers a case the case shows no change.
 */
export function creditStress(input: CreditStressInput): CreditStressCase[] {
  const capital = input.cet1Capital !== null && input.riskWeightedAssets !== null && input.riskWeightedAssets > 0 ? { cet1: input.cet1Capital, rwa: input.riskWeightedAssets } : null;
  return input.multiples.map((multiple) => {
    const chargeOffRate = multiple * input.peakRate;
    const creditCost = chargeOffRate * input.loans;
    const additionalBeforeTax = Math.max(creditCost - input.provision, 0);
    const additionalAfterTax = additionalBeforeTax * (1 - input.taxRate);
    const netIncomeToCommon = input.netIncomeToCommon - additionalAfterTax;
    const cet1RatioAfter = capital ? (capital.cet1 - additionalAfterTax) / capital.rwa : null;
    const cet1RatioChange = capital && cet1RatioAfter !== null ? cet1RatioAfter - capital.cet1 / capital.rwa : null;
    return {
      multiple,
      chargeOffRate,
      creditCost,
      additionalBeforeTax,
      additionalAfterTax,
      netIncomeToCommon,
      earningsChange: input.netIncomeToCommon !== 0 ? -additionalAfterTax / Math.abs(input.netIncomeToCommon) : null,
      cet1RatioAfter,
      cet1RatioChange,
      aboveTarget: cet1RatioAfter !== null && input.targetRatio !== null ? cet1RatioAfter >= input.targetRatio : null,
      aboveRequired: cet1RatioAfter !== null && input.requiredRatio !== null ? cet1RatioAfter >= input.requiredRatio : null,
    };
  });
}

/** Non-interest expense over revenue (net interest income + non-interest income). */
export function efficiencyRatio(nonInterestExpense: number | null, netInterestIncome: number | null, nonInterestIncome: number | null): number | null {
  if (nonInterestExpense === null || netInterestIncome === null || nonInterestIncome === null) return null;
  const revenue = netInterestIncome + nonInterestIncome;
  return revenue > 0 ? nonInterestExpense / revenue : null;
}
