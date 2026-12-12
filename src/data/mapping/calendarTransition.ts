// The July fiscal year and five-month transition report cannot be combined
// with January–September growth. The issuer separately filed calendar figures.
// Source: https://www.sec.gov/Archives/edgar/data/2011641/000201164126000002/exhibit991pressreleasetran.htm
import type { BuildOptions, CompanyFactsJson } from "./build";

const report = "0002011641-26-000002";
const year = "2025-12-31";
export const TRANSITION_NOTE = "Ferguson changed year-end from July to December. The annual series retains the July fiscal years. The four latest quarters use the new calendar. LTM uses unaudited calendar 2025 from the February 24, 2026 8-K, Exhibit 99.1 (0002011641-26-000002, pp. 12, 15), plus nine months of 2026 less nine months of 2025 from the September 10-Q. The five-month transition report is excluded.";

// Exhibit 99.1, condensed consolidated earnings and cash flows. These are
// mapping keys only, not XBRL supplied by the 8-K. Cash payments are positive
// here and signed as outflows by the same rules as the quarterly statements.
const figures: Record<string, number> = {
  Revenues: 31316,
  CostOfGoodsAndServicesSold: 21608,
  GrossProfit: 9708,
  SellingGeneralAndAdministrativeExpense: 6465,
  RestructuringCosts: 74,
  DepreciationDepletionAndAmortization: 380,
  OperatingIncomeLoss: 2789,
  InterestIncomeExpenseNet: -190,
  NonoperatingIncomeExpense: -15,
  IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: 2584,
  IncomeTaxExpenseBenefit: 578,
  NetIncomeLoss: 2006,
  ShareBasedCompensation: 88,
  IncreaseDecreaseInInventories: 179,
  IncreaseDecreaseInAccountsReceivableAndOtherOperatingAssets: 210,
  IncreaseDecreaseInAccountsPayableAndOtherOperatingLiabilities: 95,
  IncreaseDecreaseInAccruedIncomeTaxesPayable: -41,
  NetCashProvidedByUsedInOperatingActivities: 2181,
  PaymentsToAcquireBusinessesNetOfCashAcquired: 276,
  PaymentsToAcquireProductiveAssets: 354,
  NetCashProvidedByUsedInInvestingActivities: -545,
  PaymentsForRepurchaseOfCommonStock: 902,
  PaymentsOfDividends: 656,
  NetCashProvidedByUsedInFinancingActivities: -1848,
  CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect: -212,
  EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations: 20,
};

export function calendarTransition(options: BuildOptions) {
  if (Number(options.identity.cik) !== 2011641 || options.retrievedAt.slice(0, 10) < "2026-11-09") return null;
  const base = options.facts.facts["us-gaap"];
  const sales = base?.Revenues?.units?.USD;
  if (!sales || sales.some(row => row.end > "2026-09-30")) return null;
  // Cross-check the supplied CY figure against the transition report's
  // two 5-month periods. Refuse a different reporting perimeter or revision.
  const spans = [
    ["0002011641-26-000006", "2024-08-01", "2025-07-31", 30762],
    ["0002011641-26-000006", "2024-08-01", "2024-12-31", 12279],
    ["0002011641-26-000006", "2025-08-01", "2025-12-31", 12833],
    ["0002011641-26-000044", "2025-01-01", "2025-09-30", 23821],
    ["0002011641-26-000044", "2026-01-01", "2026-09-30", 25249],
  ] as const;
  if (!spans.every(([accn, start, end, amount]) => sales.some(r =>
    r.accn === accn && r.start === start && r.end === end && r.val === amount * 1e6 && r.filed <= options.retrievedAt.slice(0, 10)))) return null;

  const gaap = { ...base };
  const facts: CompanyFactsJson = { ...options.facts, facts: { ...options.facts.facts, "us-gaap": gaap } };
  const add = (tag: string, amount: number, unit = "USD", start = "2025-01-01") => {
    const units = gaap[tag]?.units;
    gaap[tag] = { units: { ...units, [unit]: [...(units?.[unit] ?? []), {
      start, end: year, val: amount, accn: report, form: "8-K", filed: "2026-02-24",
      concept: { taxonomy: "Exhibit 99.1", tag },
      note: "Unaudited calendar-period disclosure mapped from the earnings release, not an XBRL tag.",
    }] } };
  };
  for (const [tag, amount] of Object.entries(figures)) add(tag, amount * 1e6);
  add("WeightedAverageNumberOfSharesOutstandingBasic", 195_700_000, "shares", "2025-10-01");
  add("WeightedAverageNumberOfDilutedSharesOutstanding", 195_900_000, "shares", "2025-10-01");
  add("EarningsPerShareBasic", 1.99, "USD/shares", "2025-10-01");
  add("EarningsPerShareDiluted", 1.99, "USD/shares", "2025-10-01");
  return {
    facts,
    base: { label: 2025, start: "2025-01-01", end: year, quarterEnds: ["2025-03-31", "2025-06-30", "2025-09-30"] },
    current: { label: 2026, start: "2026-01-01", end: null, quarterEnds: ["2026-03-31", "2026-06-30", "2026-09-30"] },
  };
}
