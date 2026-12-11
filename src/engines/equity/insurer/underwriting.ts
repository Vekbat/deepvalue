// =============================================================================
// UNDERWRITING, YEAR BY YEAR
// What an insurer's Underwriting tab shows for each fiscal year and the last
// twelve months: premiums earned and their growth; the combined ratio and its
// parts (losses and loss adjustment expense, acquisition costs, other
// underwriting expense, each over premiums earned); prior-year reserve
// development in points of premium and the accident-year ratio without it;
// the underwriting result; net investment income over average investments;
// and the leverage of investments, reserves and premiums on equity. Every
// figure is worked here so the views compute nothing. Pure.
// =============================================================================

import { median } from "../history";

export interface UnderwritingPeriodInput {
  date: string;
  fiscalYear: number;
  /** "FY 2025", "LTM". */
  label: string;
  premiumsEarned: number | null;
  /** Losses and loss adjustment expenses (P&C), or benefits and claims (life). */
  claimsIncurred: number | null;
  acquisitionCosts: number | null;
  otherUnderwritingExpense: number | null;
  /**
   * The total underwriting expense where the data states it (a filer's one line for both, or the parts with the
   * charges and fees the filer itself counts): used for the expense ratio in place of the two parts' sum.
   */
  underwritingExpenses?: number | null;
  /** Positive is adverse (a charge), negative favourable. */
  priorYearDevelopment: number | null;
  netInvestmentIncome: number | null;
  /** Total investments at the period end. */
  investments: number | null;
  /** Investments a year before the period end, where filed: the yield is on the average of the two. */
  openingInvestments: number | null;
  reserves: number | null;
  /** The equity the method values (book, or book excluding AOCI) at the period end. */
  equity: number | null;
  /** The combined ratio as the company tags it, where it does. */
  reportedCombinedRatio: number | null;
  /** Premiums earned over the twelve months a year earlier, for growth; null where not filed. */
  priorPremiumsEarned: number | null;
}

export interface UnderwritingYear {
  date: string;
  fiscalYear: number;
  label: string;
  premiumsEarned: number | null;
  /** Premiums earned against the same twelve months a year earlier. */
  premiumsGrowth: number | null;
  claimsIncurred: number | null;
  acquisitionCosts: number | null;
  otherUnderwritingExpense: number | null;
  /** Claims ÷ premiums earned. */
  lossRatio: number | null;
  acquisitionRatio: number | null;
  otherExpenseRatio: number | null;
  /** (Acquisition costs + other underwriting expense) ÷ premiums earned; one part alone where only one is filed. */
  expenseRatio: number | null;
  /** False where one of the two expense parts is not filed, so the expense ratio may be understated. */
  expenseComplete: boolean;
  /** Loss ratio + expense ratio, derived from the parts. */
  combinedRatio: number | null;
  reportedCombinedRatio: number | null;
  /** Derived less reported, in ratio points (0.01 is one point); null without both. */
  combinedRatioGap: number | null;
  priorYearDevelopment: number | null;
  /** Prior-year development ÷ premiums earned: negative is favourable. */
  priorYearDevelopmentRatio: number | null;
  /** The combined ratio without prior-year development: the accident year's own. */
  accidentYearCombinedRatio: number | null;
  /** Premiums − claims − acquisition costs − other underwriting expense. */
  underwritingResult: number | null;
  netInvestmentIncome: number | null;
  averageInvestments: number | null;
  /** Net investment income ÷ average investments (closing alone where the opening is not filed). */
  netInvestmentYield: number | null;
  investmentYieldBasis: "average" | "closing" | null;
  /** Investments ÷ equity. */
  investmentLeverage: number | null;
  /** Reserves ÷ equity. */
  reservesToEquity: number | null;
  /** Premiums earned ÷ equity. */
  premiumsToEquity: number | null;
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const over = (top: number | null, bottom: number | null): number | null => (finite(top) && finite(bottom) && bottom > 0 ? top / bottom : null);

export function underwritingYear(input: UnderwritingPeriodInput): UnderwritingYear {
  const premiums = finite(input.premiumsEarned) && input.premiumsEarned > 0 ? input.premiumsEarned : null;
  const claims = finite(input.claimsIncurred) ? input.claimsIncurred : null;
  const acquisition = finite(input.acquisitionCosts) ? input.acquisitionCosts : null;
  const other = finite(input.otherUnderwritingExpense) ? input.otherUnderwritingExpense : null;
  const development = finite(input.priorYearDevelopment) ? input.priorYearDevelopment : null;
  const lossRatio = over(claims, premiums);
  const expenses = finite(input.underwritingExpenses)
    ? input.underwritingExpenses
    : acquisition === null && other === null
      ? null
      : (acquisition ?? 0) + (other ?? 0);
  const expenseRatio = over(expenses, premiums);
  const combinedRatio = lossRatio !== null && expenseRatio !== null ? lossRatio + expenseRatio : null;
  const reported = finite(input.reportedCombinedRatio) ? input.reportedCombinedRatio : null;
  const developmentRatio = over(development, premiums);
  const opening = finite(input.openingInvestments) && input.openingInvestments > 0 ? input.openingInvestments : null;
  const closing = finite(input.investments) && input.investments > 0 ? input.investments : null;
  const averageInvestments = closing !== null ? (opening !== null ? (opening + closing) / 2 : closing) : null;
  const equity = finite(input.equity) && input.equity > 0 ? input.equity : null;
  return {
    date: input.date,
    fiscalYear: input.fiscalYear,
    label: input.label,
    premiumsEarned: premiums,
    premiumsGrowth: premiums !== null && finite(input.priorPremiumsEarned) && input.priorPremiumsEarned > 0 ? premiums / input.priorPremiumsEarned - 1 : null,
    claimsIncurred: claims,
    acquisitionCosts: acquisition,
    otherUnderwritingExpense: other,
    lossRatio,
    acquisitionRatio: over(acquisition, premiums),
    otherExpenseRatio: over(other, premiums),
    expenseRatio,
    expenseComplete: acquisition !== null && other !== null,
    combinedRatio,
    reportedCombinedRatio: reported,
    combinedRatioGap: combinedRatio !== null && reported !== null ? combinedRatio - reported : null,
    priorYearDevelopment: development,
    priorYearDevelopmentRatio: developmentRatio,
    accidentYearCombinedRatio: combinedRatio !== null && developmentRatio !== null ? combinedRatio - developmentRatio : null,
    underwritingResult: premiums !== null && claims !== null && expenses !== null ? premiums - claims - expenses : null,
    netInvestmentIncome: finite(input.netInvestmentIncome) ? input.netInvestmentIncome : null,
    averageInvestments,
    netInvestmentYield: over(finite(input.netInvestmentIncome) ? input.netInvestmentIncome : null, averageInvestments),
    investmentYieldBasis: averageInvestments === null ? null : opening !== null ? "average" : "closing",
    investmentLeverage: over(closing, equity),
    reservesToEquity: over(finite(input.reserves) ? input.reserves : null, equity),
    premiumsToEquity: over(premiums, equity),
  };
}

export interface UnderwritingSummary {
  /** The fiscal years oldest first, then the last twelve months where filed. */
  years: UnderwritingYear[];
  /** The last twelve months where filed, else the last fiscal year. */
  latest: UnderwritingYear | null;
  /** The median combined ratio of the last fiscal years (not the last twelve months), and how many. */
  medianCombinedRatio: number | null;
  medianYears: number;
  /** Cumulative prior-year development over those years ÷ their premiums: negative means reserves have proved prudent. */
  cumulativeDevelopmentRatio: number | null;
}

/** Each period's underwriting, and the medians over the last `window` fiscal years. */
export function underwritingSummary(fiscalYears: UnderwritingPeriodInput[], ltm: UnderwritingPeriodInput | null, window = 5): UnderwritingSummary {
  const annual = fiscalYears.map(underwritingYear);
  const last = ltm ? underwritingYear(ltm) : null;
  const recent = annual.slice(-window);
  const combined = recent.map((y) => y.combinedRatio).filter(finite);
  const developed = recent.filter((y) => y.priorYearDevelopment !== null && y.premiumsEarned !== null);
  const premiums = developed.reduce((sum, y) => sum + y.premiumsEarned!, 0);
  return {
    years: last ? [...annual, last] : annual,
    latest: last ?? annual.at(-1) ?? null,
    medianCombinedRatio: median(combined),
    medianYears: combined.length,
    cumulativeDevelopmentRatio: developed.length && premiums > 0 ? developed.reduce((sum, y) => sum + y.priorYearDevelopment!, 0) / premiums : null,
  };
}
