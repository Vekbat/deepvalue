// =============================================================================
// WHAT ONLY A BANK HAS
// The pieces of the equity method a bank adds to the excess-return core: the
// common equity tier 1 target the payout holds, the net charge-off rate over
// the last five years, and the credit stress the Capital tab shows (one, two
// and three times the five-year peak charge-off rate, on a year's earnings and
// on CET1). The stress is shown beside the value; it never changes it. Pure.
// =============================================================================

export interface CapitalTargetRule {
  /** Points taken off the bank's own average CET1 ratio. */
  cushion: number;
  /** The target is never below this. */
  floor: number;
  /** Fiscal years averaged. */
  years: number;
}

/** Runbook section 9: the larger of the bank's own three-year average CET1 ratio less half a point, and 10%. */
export const CAPITAL_TARGET_RULE: CapitalTargetRule = { cushion: 0.005, floor: 0.1, years: 3 };

export interface CapitalTarget {
  /** The bank's own average CET1 ratio over the years averaged, and those years' ratios. */
  ownAverage: number | null;
  ratios: number[];
  /** Own average less the cushion. */
  fromOwn: number | null;
  floor: number;
  /** The regulator's requirement for this bank (minimum plus buffers), where filed. */
  required: number | null;
  /** The larger of the three. */
  target: number;
  /** Which of the three set it. */
  setBy: "own" | "floor" | "required";
}

/**
 * The CET1 ratio the payout holds. A target below the bank's own requirement could not be held, so the requirement
 * stands in when it is higher than both the bank's own average less the cushion and the floor.
 */
export function capitalTarget(ratios: (number | null)[], required: number | null, rule: CapitalTargetRule = CAPITAL_TARGET_RULE): CapitalTarget {
  const recent = ratios.filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0).slice(-rule.years);
  const ownAverage = recent.length ? recent.reduce((sum, value) => sum + value, 0) / recent.length : null;
  const fromOwn = ownAverage !== null ? ownAverage - rule.cushion : null;
  const req = required !== null && Number.isFinite(required) && required > 0 ? required : null;
  let target = rule.floor;
  let setBy: CapitalTarget["setBy"] = "floor";
  if (fromOwn !== null && fromOwn > target) {
    target = fromOwn;
    setBy = "own";
  }
  if (req !== null && req > target) {
    target = req;
    setBy = "required";
  }
  return { ownAverage, ratios: recent, fromOwn, floor: rule.floor, required: req, target, setBy };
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
