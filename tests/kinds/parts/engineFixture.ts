// Blackstone's parts lines for fiscal 2023 to 2025, entered by hand from its fiscal 2025 10-K, for the parts engine's
// tests until the parts mapping fills them. The base statements are the saved fixture (tests/fixtures/kinds/BX.json).
// Every amount names the tag it was read from (us-gaap unless named) and its dimensions in the source note; derived
// lines carry their formula. Amounts in dollars, shares in shares.
//
// Filing (index into the fixture's `filings`):
//   6  0001193125-26-082531  10-K for fiscal 2025, filed 2026-02-27 (its segment note gives 2023 to 2025)
//
// Segments: the segment note's four segments, each with bx:FeeRelatedEarnings (the segment measure) and
// bx:ManagementAndAdvisoryFeesNet, in contexts srt:ConsolidationItemsAxis = us-gaap:OperatingSegmentsMember and
// us-gaap:StatementBusinessSegmentsAxis = the segment's member. The total is the same concept without the segment axis.
//
// Net accrued performance revenues are not tagged as one figure: the MD&A table "reconciliation of Total GAAP
// Investments to Net Accrued Performance Revenues" builds them from tagged pieces, and this fixture derives them the
// same way. Balance-sheet investments are Blackstone's own: partnership investments, other investments and corporate
// treasury investments (note 4, us-gaap:Investments by us-gaap:InvestmentTypeAxis or bx:InvestmentsIssuerAxis); the
// consolidated funds' investments ($5,180.9m) and the accrued performance allocations (in the line above) are left out.
//
// The bridge: corporate debt is the senior notes (us-gaap:DebtInstrumentCarryingAmount, us-gaap:LongtermDebtTypeAxis =
// us-gaap:SeniorNotesMember), not the loans payable that include the consolidated funds' borrowings ($126.4m); corporate
// cash is cash and equivalents, without cash held by the funds. Shares are those eligible for dividends and
// distributions: the common shares with unvested participating shares, and the Blackstone Holdings partnership units
// exchangeable for them one for one (bx:SharesEligibleForDividendsAndDistributions totals the two, 1,228,769,322).

import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { SectorBlockOf, SectorStatement, SegmentLine } from "@/data/sector";
import type { ExtraPartsLine } from "@/workspace/kinds/parts";
import base from "../../fixtures/kinds/BX.json";

export const FY2025_10K = 6;
const SEGMENT_CONTEXT = (member: string) => `srt:ConsolidationItemsAxis=us-gaap:OperatingSegmentsMember; us-gaap:StatementBusinessSegmentsAxis=${member}`;

const flow = (year: number, taxonomy: string, tag: string, value: number, note?: string): SourcedValue => ({
  value,
  source: { kind: "reported", taxonomy, tag, filing: FY2025_10K, start: `${year}-01-01`, end: `${year}-12-31`, ...(note ? { note } : {}) },
});
const point = (taxonomy: string, tag: string, value: number, note?: string): SourcedValue => ({
  value,
  source: { kind: "reported", taxonomy, tag, filing: FY2025_10K, end: "2025-12-31", ...(note ? { note } : {}) },
});
const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });

export interface BxSegment {
  id: string;
  name: string;
  member: string;
  /** bx:FeeRelatedEarnings by fiscal year. */
  fre: Record<number, number>;
  /** bx:ManagementAndAdvisoryFeesNet by fiscal year. */
  fees: Record<number, number>;
}

export const BX_SEGMENTS: BxSegment[] = [
  {
    id: "realEstate",
    name: "Real Estate",
    member: "bx:RealEstateSegmentMember",
    fre: { 2023: 2_136_668_000, 2024: 2_023_416_000, 2025: 2_211_279_000 },
    fees: { 2023: 2_843_358_000, 2024: 2_875_277_000, 2025: 2_781_924_000 },
  },
  {
    id: "privateEquity",
    name: "Private Equity",
    member: "bx:PrivateEquitySegmentMember",
    fre: { 2023: 1_058_693_000, 2024: 1_828_162_000, 2025: 1_875_834_000 },
    fees: { 2023: 2_007_592_000, 2024: 2_198_280_000, 2025: 2_771_609_000 },
  },
  {
    id: "creditAndInsurance",
    name: "Credit & Insurance",
    member: "bx:CreditAndInsuranceMember",
    fre: { 2023: 950_491_000, 2024: 1_201_925_000, 2025: 1_397_350_000 },
    fees: { 2023: 1_338_041_000, 2024: 1_581_807_000, 2025: 1_929_592_000 },
  },
  {
    id: "multiAssetInvesting",
    name: "Multi-Asset Investing",
    member: "bx:MultiAssetsInvestingMember",
    fre: { 2023: 203_476_000, 2024: 228_562_000, 2025: 253_074_000 },
    fees: { 2023: 474_253_000, 2024: 478_170_000, 2025: 532_924_000 },
  },
];

/** bx:FeeRelatedEarnings, OperatingSegmentsMember, no segment axis. */
export const BX_FRE_TOTAL: Record<number, number> = { 2023: 4_349_328_000, 2024: 5_282_065_000, 2025: 5_737_537_000 };
/** us-gaap:NetIncomeLoss (attributable to Blackstone Inc.). */
const NET_INCOME: Record<number, number> = { 2023: 1_390_880_000, 2024: 2_776_508_000, 2025: 3_019_214_000 };
/** us-gaap:CommonStockDividendsPerShareDeclared. */
const DPS: Record<number, number> = { 2023: 3.32, 2024: 3.45, 2025: 4.69 };
/** us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest, fiscal 2025: the figure the segment note reconciles total segment distributable earnings ($7,882.2m) to. */
const PRE_TAX_INCOME_2025 = 7_171_646_000;

/** The pieces of net accrued performance revenues, 2025-12-31, as the MD&A reconciliation gives them. */
export const BX_NET_ACCRUED = {
  /** us-gaap:Investments [us-gaap:InvestmentTypeAxis = bx:AccruedPerformanceAllocationsMember]. */
  accruedPerformanceAllocations: 12_980_356_000,
  /** GAAP due from affiliates: accrued performance revenues. */
  dueFromAffiliates: 577_467_000,
  /** Net realized performance revenues not yet distributed. */
  netRealized: 1_081_738_000,
  /** Accrued performance compensation. */
  accruedCompensation: 5_733_563_000,
};
export const netAccruedPerformanceRevenues = (): number =>
  BX_NET_ACCRUED.accruedPerformanceAllocations + BX_NET_ACCRUED.dueFromAffiliates - BX_NET_ACCRUED.netRealized - BX_NET_ACCRUED.accruedCompensation;

/** Blackstone's own investments, 2025-12-31 (note 4). */
export const BX_INVESTMENTS = { partnership: 6_546_190_000, other: 7_145_029_000, corporateTreasury: 359_657_000 };
export const balanceSheetInvestments = (): number => BX_INVESTMENTS.partnership + BX_INVESTMENTS.other + BX_INVESTMENTS.corporateTreasury;

export const BX_BRIDGE = {
  /** us-gaap:DebtInstrumentCarryingAmount [us-gaap:LongtermDebtTypeAxis = us-gaap:SeniorNotesMember]. */
  seniorNotes: 12_318_723_000,
  /** us-gaap:CashAndCashEquivalentsAtCarryingValue. */
  cash: 2_631_241_000,
  /** bx:CommonStockEligibleForDividendsAndDistributions (common 748,688,068 + unvested participating 34,494,942). */
  commonShares: 783_183_010,
  /** bx:PartnershipUnitsEligibleForDividendsAndDistributions [us-gaap:StatementClassOfStockAxis = bx:ParticipatingPartnershipUnitsMember]. */
  holdingsUnits: 445_586_312,
};

function segments(year: number): SegmentLine[] {
  return BX_SEGMENTS.map((s) => ({
    id: s.id,
    name: s.name,
    measure: "Fee-related earnings",
    revenue: flow(year, "bx", "ManagementAndAdvisoryFeesNet", s.fees[year]!, SEGMENT_CONTEXT(s.member)),
    earnings: flow(year, "bx", "FeeRelatedEarnings", s.fre[year]!, SEGMENT_CONTEXT(s.member)),
  }));
}

type PartsStatementWithExtras = SectorStatement<"parts"> & Partial<Record<ExtraPartsLine, SourcedValue | null>>;

function statement(year: number): PartsStatementWithExtras {
  const last = year === 2025;
  return {
    date: `${year}-12-31`,
    period: "FY",
    fiscalYear: year,
    segments: segments(year),
    netIncomeToCommon: flow(year, "us-gaap", "NetIncomeLoss", NET_INCOME[year]!),
    dividendsDeclaredPerShare: flow(year, "us-gaap", "CommonStockDividendsPerShareDeclared", DPS[year]!),
    accruedPerformanceFees: last
      ? derived(
          netAccruedPerformanceRevenues(),
          "Investments [AccruedPerformanceAllocationsMember] + due from affiliates (performance revenues) − net realized performance revenues − accrued performance compensation (10-K, MD&A: reconciliation of Total GAAP Investments to Net Accrued Performance Revenues)",
        )
      : null,
    balanceSheetInvestments: last
      ? derived(balanceSheetInvestments(), "Investments [PartnershipInvestmentsMember] + Investments [InvestmentAssetOtherMember] + Investments [CorporateTreasuryInvestmentsMember] (note 4)")
      : null,
    listedHoldings: null,
    insuranceFloat: null,
    sharesOutstanding: last ? point("bx", "CommonStockEligibleForDividendsAndDistributions", BX_BRIDGE.commonShares) : null,
    segmentEarningsTotal: flow(year, "bx", "FeeRelatedEarnings", BX_FRE_TOTAL[year]!, "srt:ConsolidationItemsAxis=us-gaap:OperatingSegmentsMember"),
    reconciledTo: last
      ? flow(year, "us-gaap", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", PRE_TAX_INCOME_2025, "The segment note reconciles total segment distributable earnings ($7,882.2m: fee-related earnings + net realizations) to income before taxes")
      : null,
    ...(last
      ? {
          corporateDebt: point("us-gaap", "DebtInstrumentCarryingAmount", BX_BRIDGE.seniorNotes, "us-gaap:LongtermDebtTypeAxis=us-gaap:SeniorNotesMember"),
          corporateCash: point("us-gaap", "CashAndCashEquivalentsAtCarryingValue", BX_BRIDGE.cash),
          exchangeableUnits: point("bx", "PartnershipUnitsEligibleForDividendsAndDistributions", BX_BRIDGE.holdingsUnits, "us-gaap:StatementClassOfStockAxis=bx:ParticipatingPartnershipUnitsMember"),
        }
      : {}),
  };
}

export function bxSector(): SectorBlockOf<"parts"> {
  return { kind: "parts", annual: [2023, 2024, 2025].map(statement), quarterly: [], ltm: null };
}

/** The saved base statements with the hand-entered parts lines attached. */
export function bxCompany(): CompanyFinancials {
  const company = structuredClone(base) as unknown as CompanyFinancials;
  return { ...company, kind: "parts", sector: bxSector() };
}
