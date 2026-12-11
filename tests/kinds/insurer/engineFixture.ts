// Progressive's insurer lines for fiscal 2021 to 2025, entered by hand from its 10-K filings' XBRL, for the insurer
// engine's tests until the insurer mapping fills them. The base statements are the saved fixture
// (tests/fixtures/kinds/PGR.json). Every amount here names the filing and the tag it was read from (us-gaap unless
// named); derived lines carry their formula. Amounts in dollars. Each year is read from its own 10-K.
//
// Filings (indexes into the fixture's `filings`):
//   1  0000080661-22-000046  10-K for fiscal 2021, filed 2022-02-28
//   3  0000080661-23-000006  10-K for fiscal 2022, filed 2023-02-27
//   0  0000080661-24-000007  10-K for fiscal 2023, filed 2024-02-26
//   2  0000080661-25-000007  10-K for fiscal 2024, filed 2025-03-03
//   4  0000080661-26-000086  10-K for fiscal 2025, filed 2026-03-02
//
// The combined ratio: Progressive tags us-gaap:CombinedRatio only by segment, in its "underwriting margins and combined
// ratios" table. The total for its underwriting operations is the context srt:ConsolidationItemsAxis =
// us-gaap:OperatingSegmentsMember, srt:ProductOrServiceAxis = pgr:UnderwritingOperationsMember (87.4% for 2025, 88.8%
// for 2024, 94.9% for 2023, all three in the fiscal 2025 10-K); the 87.5% the runbook cites is the Personal Lines
// segment's (us-gaap:StatementBusinessSegmentsAxis = pgr:PersonalLinesSegmentMember). Progressive's own ratio nets its
// fees and other revenues against its expenses and adds the policyholder credit expense, which ours does not; see the
// golden test. Fiscal 2021 and 2022 carry no tagged ratio here and are derived.
//
// Preferred stock: $493.9m of Serial Preferred Shares, Series B, outstanding to 2023 and tagged 0 at the 2024 year end; common equity is total
// stockholders' equity less them. Shares outstanding: issued less treasury, as the balance sheet states them.

import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { SectorBlockOf, SectorStatement } from "@/data/sector";
import base from "../../fixtures/kinds/PGR.json";

const M = 1e6;
/** The filing each fiscal year's figures were read from. */
const FILING: Record<number, number> = { 2021: 1, 2022: 3, 2023: 0, 2024: 2, 2025: 4 };
const FY2025_10K = 4;
const UNDERWRITING_OPERATIONS = "srt:ConsolidationItemsAxis=us-gaap:OperatingSegmentsMember; srt:ProductOrServiceAxis=pgr:UnderwritingOperationsMember";

const flow = (year: number, tag: string, millions: number): SourcedValue => ({
  value: millions * M,
  source: { kind: "reported", taxonomy: "us-gaap", tag, filing: FILING[year]!, start: `${year}-01-01`, end: `${year}-12-31` },
});
const point = (year: number, tag: string, value: number): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: FILING[year]!, end: `${year}-12-31` } });
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });

export interface PgrYear {
  fy: number;
  /** All in $ millions unless named. */
  premiums: number;
  premiumsTag: string;
  claims: number;
  claimsTag: string;
  acquisition: number;
  otherUnderwriting: number;
  priorYearDevelopment: number;
  netInvestmentIncome: number;
  niCommon: number;
  /** Dollars a share. */
  dps: number;
  investments: number;
  reserves: number;
  aoci: number;
  equity: number;
  /** Null where no preferred is tagged (none outstanding from 2024). */
  preferred: number | null;
  /** Shares, in millions. */
  issued: number;
  treasury: number;
  treasuryTag: string;
  /** us-gaap:CombinedRatio for the underwriting operations, as tagged in the fiscal 2025 10-K; null where not read. */
  taggedCombinedRatio: number | null;
}

// Each figure as the 10-K's XBRL gives it.
export const PGR_YEARS: PgrYear[] = [
  {
    fy: 2021, premiums: 44_368.7, premiumsTag: "PremiumsEarnedNetPropertyAndCasualty", claims: 33_627.6, claimsTag: "IncurredClaimsPropertyCasualtyAndLiability", acquisition: 3_712.8,
    otherUnderwriting: 5_654.7, priorYearDevelopment: -4.7, netInvestmentIncome: 835.4, niCommon: 3_324.0, dps: 1.9, investments: 51_514.1, reserves: 26_164.1, aoci: 40.7,
    equity: 18_231.6, preferred: 493.9, issued: 797.6, treasury: 213.2, treasuryTag: "TreasuryStockShares", taggedCombinedRatio: null,
  },
  {
    fy: 2022, premiums: 49_241.2, premiumsTag: "PremiumsEarnedNetPropertyAndCasualty", claims: 38_122.7, claimsTag: "IncurredClaimsPropertyCasualtyAndLiability", acquisition: 3_917.0,
    otherUnderwriting: 5_859.6, priorYearDevelopment: -86.3, netInvestmentIncome: 1_236.0, niCommon: 694.6, dps: 0.4, investments: 53_548.3, reserves: 30_359.3, aoci: -2_802.0,
    equity: 15_891.0, preferred: 493.9, issued: 797.6, treasury: 212.7, treasuryTag: "TreasuryStockShares", taggedCombinedRatio: null,
  },
  {
    fy: 2023, premiums: 58_664.4, premiumsTag: "PremiumsEarnedNetPropertyAndCasualty", claims: 45_654.6, claimsTag: "IncurredClaimsPropertyCasualtyAndLiability", acquisition: 4_665.1,
    otherUnderwriting: 6_241.5, priorYearDevelopment: 1_094.0, netInvestmentIncome: 1_865.6, niCommon: 3_864.8, dps: 1.15, investments: 65_998.6, reserves: 34_389.2, aoci: -1_615.7,
    equity: 20_277.1, preferred: 493.9, issued: 797.6, treasury: 212.3, treasuryTag: "TreasuryStockCommonShares", taggedCombinedRatio: 0.949,
  },
  {
    fy: 2024, premiums: 70_799, premiumsTag: "PremiumsEarnedNetPropertyAndCasualty", claims: 49_060, claimsTag: "PolicyholderBenefitsAndClaimsIncurredNet", acquisition: 5_383,
    otherUnderwriting: 9_462, priorYearDevelopment: -416, netInvestmentIncome: 2_803, niCommon: 8_463, dps: 4.9, investments: 80_250, reserves: 39_057, aoci: -1_423,
    equity: 25_591, preferred: 0, issued: 798.0, treasury: 212.0, treasuryTag: "TreasuryStockCommonShares", taggedCombinedRatio: 0.888,
  },
  {
    fy: 2025, premiums: 81_661, premiumsTag: "PremiumsEarnedNet", claims: 53_959, claimsTag: "PolicyholderBenefitsAndClaimsIncurredNet", acquisition: 6_096,
    otherUnderwriting: 11_329, priorYearDevelopment: -1_394, netInvestmentIncome: 3_549, niCommon: 11_308, dps: 13.9, investments: 97_373, reserves: 43_310, aoci: 103,
    equity: 30_323, preferred: null, issued: 798.0, treasury: 212.0, treasuryTag: "TreasuryStockCommonShares", taggedCombinedRatio: 0.874,
  },
];

export const commonEquity = (y: PgrYear): number => y.equity - (y.preferred ?? 0);
export const bookExAoci = (y: PgrYear): number => commonEquity(y) - y.aoci;
export const sharesOutstanding = (y: PgrYear): number => y.issued - y.treasury;
export const derivedCombinedRatio = (y: PgrYear): number => (y.claims + y.acquisition + y.otherUnderwriting) / y.premiums;

function statement(y: PgrYear): SectorStatement<"insurer"> {
  const f = y.fy;
  return {
    date: `${f}-12-31`,
    period: "FY",
    fiscalYear: f,
    premiumsEarned: flow(f, y.premiumsTag, y.premiums),
    underwritingExpenses: null,
    realizedGains: null,
    claimsIncurred: flow(f, y.claimsTag, y.claims),
    acquisitionCosts: flow(f, "DeferredPolicyAcquisitionCostAmortizationExpense", y.acquisition),
    otherUnderwritingExpense: flow(f, "OtherUnderwritingExpense", y.otherUnderwriting),
    priorYearDevelopment: flow(f, "SupplementalInformationForPropertyCasualtyInsuranceUnderwritersPriorYearClaimsAndClaimsAdjustmentExpense", y.priorYearDevelopment),
    netInvestmentIncome: flow(f, "NetInvestmentIncome", y.netInvestmentIncome),
    netIncomeToCommon: flow(f, "NetIncomeLossAvailableToCommonStockholdersBasic", y.niCommon),
    dividendsDeclaredPerShare: { value: y.dps, source: { kind: "reported", taxonomy: "us-gaap", tag: "CommonStockDividendsPerShareDeclared", filing: FILING[f]!, start: `${f}-01-01`, end: `${f}-12-31` } },
    investments: point(f, "Investments", y.investments * M),
    reserves: point(f, "LiabilityForClaimsAndClaimsAdjustmentExpense", y.reserves * M),
    aoci: point(f, "AccumulatedOtherComprehensiveIncomeLossNetOfTax", y.aoci * M),
    commonEquity:
      y.preferred === null ? point(f, "StockholdersEquity", y.equity * M) : derived(commonEquity(y) * M, "StockholdersEquity − PreferredStockValueOutstanding"),
    preferredStock: y.preferred === null ? null : point(f, "PreferredStockValueOutstanding", y.preferred * M),
    bookValueExcludingAoci: derived(bookExAoci(y) * M, "Common equity − AccumulatedOtherComprehensiveIncomeLossNetOfTax"),
    combinedRatio:
      y.taggedCombinedRatio !== null
        ? { value: y.taggedCombinedRatio, source: { kind: "reported", taxonomy: "us-gaap", tag: "CombinedRatio", filing: FY2025_10K, start: `${f}-01-01`, end: `${f}-12-31`, note: UNDERWRITING_OPERATIONS } }
        : derived(derivedCombinedRatio(y), "(Claims + acquisition costs + other underwriting expense) ÷ premiums earned"),
    separateAccountAssets: null,
    sharesOutstanding: derived(sharesOutstanding(y) * M, `CommonStockSharesIssued − ${y.treasuryTag}`),
  };
}

export function pgrSector(): SectorBlockOf<"insurer"> {
  return { kind: "insurer", annual: PGR_YEARS.map(statement), quarterly: [], ltm: null };
}

/** The saved base statements with the hand-entered insurer lines attached. */
export function pgrCompany(): CompanyFinancials {
  const company = structuredClone(base) as unknown as CompanyFinancials;
  return { ...company, kind: "insurer", sector: pgrSector() };
}
