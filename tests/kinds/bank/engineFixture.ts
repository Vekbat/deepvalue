// JPMorgan Chase's bank lines for fiscal 2021 to 2025, entered by hand from its 10-K filings' XBRL, for the bank
// engine's tests until the bank mapping fills them. The base statements are the saved fixture
// (tests/fixtures/kinds/JPM.json). Every amount here names the filing, the tag and, for a dimensional fact, the
// dimension it was read from; derived lines carry their formula. Amounts in dollars.
//
// Filings (indexes into the fixture's `filings`):
//   4  0000019617-22-000272  10-K for fiscal 2021, filed 2022-02-22
//   3  0000019617-23-000231  10-K for fiscal 2022, filed 2023-02-21
//   0  0000019617-24-000225  10-K for fiscal 2023, filed 2024-02-16
//   6  0001628280-26-008131  10-K for fiscal 2025, filed 2026-02-13 (fiscal 2024 read from its comparative columns)
//
// Capital is the parent company on the standardised approach: dimensions srt:ConsolidatedEntitiesAxis =
// srt:ParentCompanyMember and us-gaap:RiskWeightedAssetsCalculationMethodologyAxis = jpm:BaselIIIStandardizedMember.
// The requirement is us-gaap:BankingRegulationCommonEquityTierOneRiskBasedCapitalRatioCapitalAdequacyMinimum for
// dei:LegalEntityAxis = jpm:BankHoldingCompaniesMember on the standardised approach (4.5% minimum + stress capital
// buffer + G-SIB surcharge), read for 2024 and 2025 only.
//
// Other intangible assets are not tagged apart: JPM tags goodwill, mortgage servicing rights and other intangibles as
// one line (jpm:GoodwillServicingAssetsAtFairValueAndOtherIntangibleAssets), so other intangibles are that line less
// us-gaap:Goodwill less us-gaap:ServicingAssetAtFairValueAmount (MSRs stay in tangible equity, as JPM's own does).
// JPM's reported tangible book also adds back the deferred tax liability on goodwill and intangibles (about $2.9bn at
// 2025 year end, giving its $107.56); the plan's formula does not, so ours is about $1.08 a share lower.

import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { SectorBlockOf, SectorStatement } from "@/data/sector";
import base from "../../fixtures/kinds/JPM.json";

const M = 1e6;
const PARENT_STANDARDISED = "srt:ConsolidatedEntitiesAxis=srt:ParentCompanyMember; us-gaap:RiskWeightedAssetsCalculationMethodologyAxis=jpm:BaselIIIStandardizedMember";
const BHC_STANDARDISED = "dei:LegalEntityAxis=jpm:BankHoldingCompaniesMember; us-gaap:RiskWeightedAssetsCalculationMethodologyAxis=jpm:BaselIIIStandardizedMember";

/** The filing each fiscal year's figures were read from. */
const FILING: Record<number, number> = { 2021: 4, 2022: 3, 2023: 0, 2024: 6, 2025: 6 };

const flow = (year: number, taxonomy: string, tag: string, millions: number, note?: string): SourcedValue => ({
  value: millions * M,
  source: { kind: "reported", taxonomy, tag, filing: FILING[year]!, start: `${year}-01-01`, end: `${year}-12-31`, ...(note ? { note } : {}) },
});
const point = (year: number, taxonomy: string, tag: string, value: number, note?: string): SourcedValue => ({
  value,
  source: { kind: "reported", taxonomy, tag, filing: FILING[year]!, end: `${year}-12-31`, ...(note ? { note } : {}) },
});
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });

interface Year {
  fy: number;
  /** All in $ millions unless named. */
  nii: number;
  nonII: number;
  nonIE: number;
  provision: number;
  niCommon: number;
  nco: number;
  loans: number;
  allowance: number;
  deposits: number;
  depositInterest: number;
  interestExpense: number | null;
  equity: number;
  preferred: number;
  goodwill: number;
  goodwillMsrIntangibles: number;
  msr: number;
  cet1: number;
  rwa: number;
  /** As filed, rounded to a tenth of a point. */
  cet1Ratio: number;
  required: number | null;
  /** Shares, in millions. */
  shares: number;
  /** Dollars a share. */
  dps: number;
}

// Each figure as the 10-K's XBRL gives it (us-gaap tags unless named).
export const JPM_YEARS: Year[] = [
  { fy: 2021, nii: 52_311, nonII: 69_338, nonIE: 71_343, provision: -9_256, niCommon: 46_503, nco: 2_865, loans: 1_010_206, allowance: 16_386, deposits: 2_462_303, depositInterest: 531, interestExpense: null, equity: 294_127, preferred: 34_838, goodwill: 50_315, goodwillMsrIntangibles: 56_691, msr: 5_494, cet1: 213_942, rwa: 1_638_900, cet1Ratio: 0.131, required: null, shares: 2_944.1, dps: 3.8 },
  { fy: 2022, nii: 66_710, nonII: 61_985, nonIE: 76_140, provision: 6_389, niCommon: 35_892, nco: 2_853, loans: 1_089_598, allowance: 19_726, deposits: 2_340_179, depositInterest: 10_082, interestExpense: null, equity: 292_332, preferred: 27_404, goodwill: 51_662, goodwillMsrIntangibles: 60_859, msr: 7_973, cet1: 218_934, rwa: 1_653_538, cet1Ratio: 0.132, required: null, shares: 2_934.2, dps: 4.0 },
  { fy: 2023, nii: 89_267, nonII: 68_837, nonIE: 87_172, provision: 9_320, niCommon: 47_760, nco: 6_209, loans: 1_280_870, allowance: 22_420, deposits: 2_400_688, depositInterest: 40_016, interestExpense: 81_321, equity: 327_878, preferred: 27_404, goodwill: 52_634, goodwillMsrIntangibles: 64_381, msr: 8_522, cet1: 250_585, rwa: 1_671_995, cet1Ratio: 0.15, required: null, shares: 2_876.6, dps: 4.1 },
  { fy: 2024, nii: 92_583, nonII: 84_973, nonIE: 91_797, provision: 10_678, niCommon: 56_868, nco: 8_638, loans: 1_299_590, allowance: 24_345, deposits: 2_406_032, depositInterest: 49_559, interestExpense: 101_350, equity: 344_758, preferred: 20_050, goodwill: 52_565, goodwillMsrIntangibles: 64_560, msr: 9_121, cet1: 275_513, rwa: 1_757_460, cet1Ratio: 0.157, required: 0.123, shares: 2_797.6, dps: 4.8 },
  { fy: 2025, nii: 95_443, nonII: 87_004, nonIE: 95_640, provision: 14_212, niCommon: 55_681, nco: 9_849, loans: 1_408_905, allowance: 25_765, deposits: 2_559_320, depositInterest: 45_112, interestExpense: 97_898, equity: 362_438, preferred: 20_045, goodwill: 52_731, goodwillMsrIntangibles: 64_458, msr: 9_167, cet1: 288_469, rwa: 1_981_692, cet1Ratio: 0.146, required: 0.115, shares: 2_696.2, dps: 5.8 },
];

export const otherIntangibles = (y: Year): number => y.goodwillMsrIntangibles - y.goodwill - y.msr;
export const commonEquity = (y: Year): number => y.equity - y.preferred;
export const tangibleCommonEquity = (y: Year): number => commonEquity(y) - y.goodwill - otherIntangibles(y);

function statement(y: Year): SectorStatement<"bank"> {
  const f = y.fy;
  const other = otherIntangibles(y);
  return {
    date: `${f}-12-31`,
    period: "FY",
    fiscalYear: f,
    interestIncome: y.interestExpense !== null ? derived((y.nii + y.interestExpense) * M, "Net interest income + interest expense") : null,
    interestExpense: y.interestExpense !== null ? flow(f, "us-gaap", "InterestExpenseOperating", y.interestExpense) : null,
    netInterestIncome: flow(f, "us-gaap", "InterestIncomeExpenseNet", y.nii),
    nonInterestIncome: flow(f, "us-gaap", "NoninterestIncome", y.nonII),
    nonInterestExpense: flow(f, "us-gaap", "NoninterestExpense", y.nonIE),
    provisionForCreditLosses: flow(f, "us-gaap", "ProvisionForLoanLeaseAndOtherLosses", y.provision),
    netChargeOffs: flow(f, "us-gaap", "FinancingReceivableExcludingAccruedInterestAllowanceForCreditLossWriteoffAfterRecovery", y.nco),
    netIncomeToCommon: flow(f, "us-gaap", "NetIncomeLossAvailableToCommonStockholdersBasic", y.niCommon),
    dividendsDeclaredPerShare: { value: y.dps, source: { kind: "reported", taxonomy: "us-gaap", tag: "CommonStockDividendsPerShareDeclared", filing: FILING[f]!, start: `${f}-01-01`, end: `${f}-12-31` } },
    loans: point(f, "us-gaap", "FinancingReceivableExcludingAccruedInterestBeforeAllowanceForCreditLoss", y.loans * M),
    allowanceForCreditLosses: point(f, "us-gaap", "FinancingReceivableAllowanceForCreditLossExcludingAccruedInterest", y.allowance * M),
    deposits: point(f, "us-gaap", "Deposits", y.deposits * M),
    interestOnDeposits: flow(f, "us-gaap", "InterestExpenseDeposits", y.depositInterest),
    averageEarningAssets: null,
    commonEquity: derived(commonEquity(y) * M, "StockholdersEquity − PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount"),
    preferredStock: point(f, "us-gaap", "PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount", y.preferred * M),
    goodwill: point(f, "us-gaap", "Goodwill", y.goodwill * M),
    intangibleAssets: derived(other * M, "jpm:GoodwillServicingAssetsAtFairValueAndOtherIntangibleAssets − Goodwill − ServicingAssetAtFairValueAmount"),
    tangibleCommonEquity: derived(tangibleCommonEquity(y) * M, "Common equity − goodwill − other intangible assets"),
    cet1Capital: point(f, "filing", "jpm:CommonEquityTier1Capital", y.cet1 * M, PARENT_STANDARDISED),
    riskWeightedAssets: point(f, "us-gaap", "RiskWeightedAssets", y.rwa * M, PARENT_STANDARDISED),
    cet1Ratio: point(f, "filing", "jpm:CommonEquityTier1CapitaltoRiskWeightedAssets", y.cet1Ratio, PARENT_STANDARDISED),
    requiredCet1Ratio: y.required !== null ? point(f, "us-gaap", "BankingRegulationCommonEquityTierOneRiskBasedCapitalRatioCapitalAdequacyMinimum", y.required, BHC_STANDARDISED) : null,
    sharesOutstanding: point(f, "us-gaap", "CommonStockSharesOutstanding", y.shares * M),
    deferredTaxOnIntangibles: null,
  };
}

export function jpmSector(): SectorBlockOf<"bank"> {
  return { kind: "bank", annual: JPM_YEARS.map(statement), quarterly: [], ltm: null };
}

/** The saved base statements with the hand-entered bank lines attached. */
export function jpmCompany(): CompanyFinancials {
  const company = structuredClone(base) as unknown as CompanyFinancials;
  return { ...company, kind: "bank", sector: jpmSector() };
}
