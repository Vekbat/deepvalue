// =============================================================================
// THE SUM-OF-THE-PARTS COMPANIES' CITED RULES
// Each part is a reported segment, and its figures carry the segment axis
// (us-gaap:StatementBusinessSegmentsAxis), which the SEC's company facts leave
// out; so do the parent's own debt, cash and investments where the filer splits
// them from its consolidated funds or its insurer. Each rule reads them from the
// filings' own XBRL, naming the filing, the concept and the member, and why.
// The segments each company reports, in the order the filing shows them, are
// laid out here too (PARTS_SEGMENTS): the mapping lists them from it.
// Owned by the parts data builder.
// =============================================================================

import type { SegmentRole } from "@/data/sector/parts";
import type { ConceptRead, SupplementRule } from "../supplements";
import { CONSOLIDATED_ENTITIES_AXIS as ENTITIES, CONSOLIDATED_ENTITY_AXIS as LEGAL, PARENT_MEMBER as PARENT } from "./entity";

const SEGMENT = "us-gaap:StatementBusinessSegmentsAxis";
const CONSOLIDATION = "srt:ConsolidationItemsAxis";
const OPERATING = "us-gaap:OperatingSegmentsMember";
const PRODUCT = "srt:ProductOrServiceAxis";
const CLASS = "us-gaap:StatementClassOfStockAxis";
const VIE = "us-gaap:VariableInterestEntityPrimaryBeneficiaryMember";

const read = (concept: string | string[], dimensions?: Record<string, string>, sign?: -1): ConceptRead => ({
  concept,
  ...(dimensions ? { dimensions } : {}),
  ...(sign ? { sign } : {}),
});
/** A segment's figure in the segment note: the operating segments' column, one segment's row. */
const inSegment = (concept: string | string[], member: string, extra: Record<string, string> = {}, sign?: -1): ConceptRead =>
  read(concept, { [CONSOLIDATION]: OPERATING, [SEGMENT]: member, ...extra }, sign);
/** The segment note's total over the operating segments. */
const segmentsTotal = (concept: string, extra: Record<string, string> = {}): ConceptRead => read(concept, { [CONSOLIDATION]: OPERATING, ...extra });

/** One figure of a segment: what to read, and how the parts combine. */
interface SegmentFigure {
  read: ConceptRead[];
  combine?: "one" | "first" | "sum";
  label: string;
}

/** One reported segment: how the filing names it, its measure, how it is valued, and where each of its figures is tagged. */
export interface PartsSegment {
  id: string;
  name: string;
  measure: string;
  role: SegmentRole;
  earnings: SegmentFigure;
  revenue?: SegmentFigure;
  interestExpense?: SegmentFigure;
  depreciation?: SegmentFigure;
  /** The segment's own debt (a balance at the period end). */
  debt?: SegmentFigure;
}

export type SegmentFigureName = "earnings" | "revenue" | "interestExpense" | "depreciation" | "debt";
export const SEGMENT_FIGURES: readonly SegmentFigureName[] = ["earnings", "revenue", "interestExpense", "depreciation", "debt"];

/** The sector line a segment's figure is filed under: segment_<id>_<figure>. */
export const segmentLine = (id: string, figure: SegmentFigureName): string => `segment_${id}_${figure}`;

interface Layout {
  ticker: string;
  /** Why the segments are read as they are, citing the filing. */
  why: string;
  segments: PartsSegment[];
}

// ── Blackstone ────────────────────────────────────────────────────────────────
const BX_10K = "10-K filed 2026-02-27 (0001193125-26-082531)";
const bxSegment = (id: string, name: string, member: string): PartsSegment => ({
  id,
  name,
  measure: "Fee-related earnings",
  role: "feeEarnings",
  earnings: { read: [inSegment("bx:FeeRelatedEarnings", member)], label: `${name}: fee-related earnings` },
  revenue: { read: [inSegment("bx:ManagementAndAdvisoryFeesNet", member)], label: `${name}: management and advisory fees, net` },
});

// ── KKR ───────────────────────────────────────────────────────────────────────
const KKR_10K = "10-K filed 2026-02-27 (0001404912-26-000007)";
const KKR_AM = "kkr:AssetManagementSegmentMember";
const KKR_OPERATING_EARNINGS = "kkr:OperatingIncomeLossNetOfTaxAndNoncontrollingInterest";
/** The balance sheet's column for asset management and strategic holdings (Global Atlantic's is the other). */
const KKR_AM_SH = { [SEGMENT]: "kkr:AssetManagementAndStrategicHoldingsSegmentsMember" };

// ── Apollo ────────────────────────────────────────────────────────────────────
const APO_10K = "10-K filed 2026-02-25 (0001858681-26-000013)";
const APO_AM = "apo:AssetManagementSegmentMember";
/** Apollo's own entities, not the funds and vehicles it consolidates. */
const APO_OWN = { [ENTITIES]: "srt:ConsolidatedEntityExcludingVariableInterestEntitiesVIEMember", [SEGMENT]: APO_AM };
/** Athene Holding, Apollo's retirement services subsidiary, files its own 10-K and 10-Qs. */
const ATHENE = { cik: "0001527469", name: "Athene Holding", relation: "subsidiary" } as const;
const ATHENE_10K = "Athene Holding's 10-K filed 2026-02-25 (0001527469-26-000013)";
const APO_OWN_INVESTMENTS = { [ENTITIES]: "us-gaap:ConsolidatedEntityExcludingVieMember", [SEGMENT]: APO_AM };
const apoSegment = (id: string, name: string, member: string, measure: string, role: SegmentRole): PartsSegment => ({
  id,
  name,
  measure,
  role,
  earnings: { read: [inSegment("apo:AdjustedSegmentIncomeLoss", member)], label: `${name}: ${measure.toLowerCase()}` },
  revenue: { read: [inSegment("us-gaap:Revenues", member)], label: `${name}: segment revenues` },
});

// ── Ares ──────────────────────────────────────────────────────────────────────
const ARES_10K = "10-K filed 2026-02-25 (0001628280-26-011413)";
/** Ares's own entities (the "Consolidated Company Entities"), not the funds it consolidates. */
const ARES_OWN = { [ENTITIES]: PARENT };
const ARES_REVENUE = "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax";
/** Ares's accrued carried interest, in the investments note's equity-method table. */
const ARES_CARRY = { ...ARES_OWN, "srt:ScheduleOfEquityMethodInvestmentEquityMethodInvesteeNameAxis": "ares:CarriedInterestMember" };
const aresSegment = (id: string, name: string, member: string): PartsSegment => ({
  id,
  name,
  measure: "Fee-related earnings",
  role: "feeEarnings",
  earnings: { read: [inSegment("us-gaap:OperatingIncomeLoss", member, ARES_OWN)], label: `${name}: fee-related earnings` },
  // Fee-related revenues: management fees, fee-related performance revenues and other fees.
  revenue: {
    read: [
      inSegment(ARES_REVENUE, member, { ...ARES_OWN, [PRODUCT]: "us-gaap:ManagementServiceMember" }),
      { ...inSegment(ARES_REVENUE, member, { ...ARES_OWN, [PRODUCT]: "ares:FeeRelatedPerformanceRevenuesMember" }), optional: true },
      { ...inSegment(ARES_REVENUE, member, { ...ARES_OWN, [PRODUCT]: "us-gaap:ServiceOtherMember" }), optional: true },
    ],
    combine: "sum",
    label: `${name}: fee-related revenues (management fees, fee-related performance revenues and other fees)`,
  },
});

// ── Berkshire Hathaway ────────────────────────────────────────────────────────
const BRK_10K = "10-K filed 2026-03-02 (0001193125-26-083899)";
const BRK_PRETAX = "us-gaap:IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest";
const BRK_DA = ["us-gaap:DepreciationDepletionAndAmortization", "us-gaap:DepreciationAndAmortization"];
const INSURANCE_AND_OTHER = { [PRODUCT]: "brka:InsuranceAndOtherMember" };
const RAIL_UTILITIES = { [PRODUCT]: "brka:RailroadUtilitiesAndEnergyMember" };
/** BNSF's debt in the debt note: the legal entity's member was renamed in 2026 (BNSF LLC), so both are read. */
const BNSF_DEBT = ["brka:BurlingtonNorthernSantaFeAndSubsidiariesMember", "brka:BurlingtonNorthernSantaFeLLCAndSubsidiariesMember"].map((member) =>
  read("us-gaap:DebtAndCapitalLeaseObligations", { [ENTITIES]: "srt:SubsidiariesMember", ...RAIL_UTILITIES, [LEGAL]: member }),
);
const brkSegment = (id: string, name: string, member: string, role: SegmentRole, figures: { interest?: true; depreciation?: true } = {}): PartsSegment => ({
  id,
  name,
  measure: "Pre-tax earnings",
  role,
  earnings: { read: [inSegment(BRK_PRETAX, member)], label: `${name}: earnings before income taxes` },
  revenue: { read: [inSegment("us-gaap:Revenues", member)], label: `${name}: revenues` },
  ...(figures.interest ? { interestExpense: { read: [inSegment("us-gaap:InterestExpense", member)], label: `${name}: interest expense` } } : {}),
  ...(figures.depreciation ? { depreciation: { read: [inSegment(BRK_DA, member)], combine: "first" as const, label: `${name}: depreciation and amortization` } } : {}),
});

const BHE_DEBT_LABEL = "Berkshire Hathaway Energy: debt (the railroad, utilities and energy group's less BNSF's)";
const BHE_DEBT_WHY =
  `BHE's debt is the railroad, utilities and energy group's (83,318m) less BNSF's (24,062m): its parent's senior notes (11,461m), its subsidiaries' debt (45,798m) ` +
  `and short-term borrowings (1,997m), which the notes tag under different concepts: ${BRK_10K}.`;

const LAYOUTS: Layout[] = [
  {
    ticker: "BX",
    why: `Blackstone's segment note gives each segment's fee-related earnings and fees on the segment axis, in the operating segments' column: ${BX_10K}, FRE 5,737.5m in all.`,
    segments: [
      bxSegment("realEstate", "Real Estate", "bx:RealEstateSegmentMember"),
      bxSegment("privateEquity", "Private Equity", "bx:PrivateEquitySegmentMember"),
      bxSegment("creditInsurance", "Credit & Insurance", "bx:CreditAndInsuranceMember"),
      bxSegment("multiAsset", "Multi-Asset Investing", "bx:MultiAssetsInvestingMember"),
    ],
  },
  {
    ticker: "KKR",
    why:
      `KKR's segment note gives operating earnings for Asset Management, Insurance (Global Atlantic) and Strategic Holdings, and Asset Management's fee-related ` +
      `earnings inside them; the rest of Asset Management's (realized performance and investment income, net) is its operating earnings less FRE: ${KKR_10K}.`,
    segments: [
      {
        id: "assetManagementFre",
        name: "Asset Management: fee-related earnings",
        measure: "Fee-related earnings",
        role: "feeEarnings",
        earnings: { read: [inSegment("kkr:FeeRelatedIncomeLoss", KKR_AM)], label: "Asset Management: fee-related earnings" },
      },
      {
        id: "assetManagementRealized",
        name: "Asset Management: realized performance and investment income, net",
        measure: "Operating earnings less fee-related earnings",
        role: "principal",
        earnings: {
          read: [inSegment(KKR_OPERATING_EARNINGS, KKR_AM), inSegment("kkr:FeeRelatedIncomeLoss", KKR_AM, {}, -1)],
          combine: "sum",
          label: "Asset Management: operating earnings less fee-related earnings",
        },
      },
      {
        id: "insurance",
        name: "Insurance (Global Atlantic)",
        measure: "Insurance operating earnings",
        role: "ownedInsurer",
        earnings: { read: [inSegment(KKR_OPERATING_EARNINGS, "kkr:InsuranceSegmentMember")], label: "Insurance: operating earnings" },
      },
      {
        id: "strategicHoldings",
        name: "Strategic Holdings",
        measure: "Strategic Holdings operating earnings",
        role: "principal",
        earnings: { read: [inSegment(KKR_OPERATING_EARNINGS, "kkr:StrategicHoldingsSegmentMember")], label: "Strategic Holdings: operating earnings" },
      },
    ],
  },
  {
    ticker: "APO",
    why: `Apollo's segment note gives each segment's income (fee-related, spread-related, principal investing) as apo:AdjustedSegmentIncomeLoss: ${APO_10K}.`,
    segments: [
      apoSegment("assetManagement", "Asset Management", APO_AM, "Fee-related earnings", "feeEarnings"),
      apoSegment("retirementServices", "Retirement Services (Athene)", "apo:RetirementServicesSegmentMember", "Spread-related earnings", "ownedInsurer"),
      apoSegment("principalInvesting", "Principal Investing", "apo:PrincipalInvestingSegmentMember", "Principal investing income", "principal"),
    ],
  },
  {
    ticker: "ARES",
    why: `Ares's segment note gives each segment's fee-related earnings as operating income of its own entities, in the operating segments' column: ${ARES_10K}.`,
    segments: [
      aresSegment("credit", "Credit Group", "ares:CreditGroupSegmentMember"),
      aresSegment("realAssets", "Real Assets Group", "ares:RealAssetsGroupSegmentMember"),
      aresSegment("secondaries", "Secondaries Group", "ares:SecondariesGroupSegmentMember"),
      aresSegment("privateEquity", "Private Equity Group", "ares:PrivateEquityGroupSegmentMember"),
      aresSegment("other", "Other", "us-gaap:AllOtherSegmentsMember"),
    ],
  },
  {
    ticker: "BRK-B",
    why:
      `Berkshire's segment note gives each operating segment's pre-tax earnings, revenues, interest expense and depreciation in the operating segments' ` +
      `column: ${BRK_10K}, 51,714m in all; BNSF's and BHE's debt is in the notes payable note by legal entity.`,
    segments: [
      brkSegment("insurance", "Insurance (underwriting and investment income)", "brka:BerkshireHathawayInsuranceGroupMember", "insurance", { depreciation: true }),
      {
        ...brkSegment("bnsf", "BNSF", "brka:BurlingtonNorthernSantaFeCorporationMember", "rail", { interest: true, depreciation: true }),
        debt: { read: BNSF_DEBT, combine: "first", label: "BNSF and subsidiaries: notes payable and other borrowings" },
      },
      {
        ...brkSegment("bhe", "Berkshire Hathaway Energy", "brka:BerkshireHathawayEnergyCompanyMember", "utility", { interest: true, depreciation: true }),
        // The second spelling of BNSF's member is read by a rule of its own below (a sum takes one spelling per part).
        debt: { read: [read("us-gaap:DebtAndCapitalLeaseObligations", RAIL_UTILITIES), { ...BNSF_DEBT[0]!, sign: -1 }], combine: "sum", label: BHE_DEBT_LABEL },
      },
      brkSegment("manufacturing", "Manufacturing", "brka:ManufacturingBusinessesMember", "manufacturing", { interest: true, depreciation: true }),
      brkSegment("mclane", "McLane", "brka:McLaneCompanyMember", "serviceRetail", { interest: true, depreciation: true }),
      brkSegment("pilot", "Pilot Travel Centers", "brka:PilotTravelCentersLLCMember", "serviceRetail", { interest: true, depreciation: true }),
      brkSegment("serviceRetailing", "Service and retailing", "brka:ServiceAndRetailingBusinessesMember", "serviceRetail", { interest: true, depreciation: true }),
    ],
  },
];

/** The segments each company reports, keyed by ticker. */
export const PARTS_SEGMENTS: Record<string, PartsSegment[]> = Object.fromEntries(LAYOUTS.map((layout) => [layout.ticker, layout.segments]));

/** The rules that file each segment's figures under segment_<id>_<figure>. */
function segmentRules(layout: Layout): SupplementRule[] {
  return layout.segments.flatMap((segment) =>
    SEGMENT_FIGURES.flatMap((figure) => {
      const spec = segment[figure];
      if (!spec) return [];
      const name = `sector:${segmentLine(segment.id, figure)}` as const;
      return [{ ticker: layout.ticker, line: name, read: spec.read, combine: spec.combine ?? "one", mode: "fill" as const, label: spec.label, why: layout.why }];
    }),
  );
}

/** A parts line read for one company: a sector line, filled where no other tag gives it. */
type LineOptions = { combine?: SupplementRule["combine"]; unit?: SupplementRule["unit"]; from?: SupplementRule["from"]; through?: string };
const line = (ticker: string, name: string, reads: ConceptRead[], label: string, why: string, options: LineOptions = {}): SupplementRule => ({
  ticker,
  line: `sector:${name}`,
  read: reads,
  combine: options.combine ?? (reads.length > 1 ? "sum" : "one"),
  mode: "fill",
  label,
  why,
  ...(options.unit ? { unit: options.unit } : {}),
  ...(options.from ? { from: options.from } : {}),
  ...(options.through ? { through: options.through } : {}),
});

export const PARTS_SUPPLEMENTS: SupplementRule[] = [
  ...LAYOUTS.flatMap(segmentRules),

  // ── Blackstone ──────────────────────────────────────────────────────────────
  line("BX", "segmentEarningsTotal", [segmentsTotal("bx:FeeRelatedEarnings")], "Fee-related earnings, all segments", `The segment note's total: ${BX_10K}, 5,737,537,000.`),
  line(
    "BX",
    "accruedPerformanceFees",
    [
      read("us-gaap:Investments", { "us-gaap:InvestmentTypeAxis": "bx:AccruedPerformanceAllocationsMember" }),
      read("us-gaap:EmployeeRelatedLiabilitiesCurrentAndNoncurrent", undefined, -1),
    ],
    "Accrued performance allocations less accrued compensation and benefits",
    `The investments note tags accrued performance allocations (12,980m); the performance compensation owed on them (5,734m in the MD&A) is not tagged, so all accrued ` +
      `compensation (6,411m) is deducted, which understates the net by about 170m: ${BX_10K}.`,
  ),
  line(
    "BX",
    "balanceSheetInvestments",
    [
      read("us-gaap:Investments", { "us-gaap:InvestmentTypeAxis": "bx:PartnershipInvestmentsMember" }),
      read("us-gaap:Investments", { "us-gaap:InvestmentTypeAxis": "bx:InvestmentAssetOtherMember" }),
      read("us-gaap:Investments", { "bx:InvestmentsIssuerAxis": "bx:CorporateTreasuryInvestmentsMember" }),
    ],
    "Partnership investments + other investments + corporate treasury investments",
    `Blackstone's own investments in the investments note, leaving out accrued performance allocations (a part of their own) and the consolidated funds': ${BX_10K}, 14,050.9m.`,
  ),
  line(
    "BX",
    "realizedPerformanceFees",
    [segmentsTotal("bx:PerformanceRevenueRealized"), { ...segmentsTotal("bx:RealizedPerformanceCompensation"), sign: -1 }],
    "Realized performance revenues less realized performance compensation, all segments",
    `The segment note's realized performance revenues (2,815.5m) less the compensation on them (1,090.6m) in FY2025, the operating segments' column: ${BX_10K}.`,
  ),
  line(
    "BX",
    "corporateDebt",
    [
      read("us-gaap:DebtInstrumentCarryingAmount", { "us-gaap:LongtermDebtTypeAxis": "us-gaap:SeniorNotesMember" }),
      read("bx:DueToCertainNonControllingInterestHoldersInConnectionWithTaxReceivableAgreements"),
    ],
    "Senior notes at carrying value + the tax receivable agreements' liability",
    `Blackstone's own borrowings are its senior notes (12,318.7m); loans payable (12,445.1m) adds the consolidated funds' borrowings. The amount due to holders ` +
      `of Blackstone Holdings units under the tax receivable agreements (2,076.2m, a liability on the balance sheet, undiscounted; its after-tax present value is ` +
      `699.3m) is a claim ahead of the shareholders and is deducted with the debt: ${BX_10K}.`,
  ),
  line(
    "BX",
    "corporateDebt",
    [read("us-gaap:DebtInstrumentCarryingAmount"), read("bx:DueToCertainNonControllingInterestHoldersInConnectionWithTaxReceivableAgreements")],
    "Senior notes at carrying value (the debt note's total, before the senior notes were tagged as such) + the tax receivable agreements' liability",
    `Where the senior notes carry no senior notes member (the 10-Ks for 2021 and 2022), the debt note's total without a member is the senior notes': 10,899.6m at ` +
      `2022-12-31 and 7,498.1m at 2021-12-31, each the sum of the notes listed (10-K filed 2023-02-24, 0001193125-23-048733), with the tax receivable ` +
      `agreements' liability on the same balance sheets, 1,602.9m and 1,558.4m. Only to 2022: the 10-K for 2023 gives the same total for 2022 with the ` +
      `consolidated funds' 1,450m borrowings in it.`,
    { through: "2022-12-31" },
  ),
  line(
    "BX",
    "corporateCash",
    [read("us-gaap:CashAndCashEquivalentsAtCarryingValue")],
    "Cash and cash equivalents (not the Blackstone funds')",
    `The balance sheet shows the funds' cash on a line of its own: ${BX_10K}, 2,631.2m.`,
  ),
  line(
    "BX",
    "sharesOutstanding",
    [read("bx:CommonStockEligibleForDividendsAndDistributions")],
    "Common shares eligible for dividends and distributions",
    `The 10-K's share count: ${BX_10K}, 783,183,010.`,
    { unit: "shares" },
  ),
  line(
    "BX",
    "exchangeableUnits",
    [read("bx:PartnershipUnitsEligibleForDividendsAndDistributions", { [CLASS]: "bx:ParticipatingPartnershipUnitsMember" })],
    "Blackstone Holdings partnership units",
    `Blackstone Holdings units exchange one for one into common shares: ${BX_10K}, 445,586,312.`,
    { unit: "shares" },
  ),

  // ── KKR ─────────────────────────────────────────────────────────────────────
  line("KKR", "segmentEarningsTotal", [segmentsTotal(KKR_OPERATING_EARNINGS)], "Total operating earnings, all segments", `The segment note's total: ${KKR_10K}, 5,890,336,000.`),
  line(
    "KKR",
    "balanceSheetInvestments",
    [read("us-gaap:Investments", KKR_AM_SH), read("us-gaap:Investments", { [ENTITIES]: VIE, ...KKR_AM_SH }, -1)],
    "Investments of asset management and strategic holdings less those of the consolidated VIEs",
    `KKR's own investments (19,946.8m), including the carried interest it holds as equity-method investments, which it does not tag apart: ${KKR_10K}. ` +
      "The mapping takes out the gross accrued carried interest its MD&A fund tables state (10,065m at 2025-12-31), a part of its own (parts-text.json).",
  ),
  line(
    "KKR",
    "investmentsConsolidated",
    [read("us-gaap:Investments", KKR_AM_SH)],
    "Investments of asset management and strategic holdings, with the consolidated VIEs'",
    `The balance sheet's line (127,948.3m at 2025-12-31), the first line of the bridge to the MD&A's Investments - Asset Management Segment: ${KKR_10K}.`,
  ),
  line(
    "KKR",
    "investmentsOfConsolidatedFunds",
    [read("us-gaap:Investments", { [ENTITIES]: VIE, ...KKR_AM_SH })],
    "Investments of the consolidated VIEs (CFEs, funds and other vehicles), asset management and strategic holdings",
    `The consolidated VIEs' investments, the fund investors' and noteholders' and not KKR's own (108,001.5m at 2025-12-31): ${KKR_10K}.`,
  ),
  line(
    "KKR",
    "corporateDebt",
    [read("us-gaap:DebtInstrumentCarryingAmount", { "us-gaap:LongtermDebtTypeAxis": "kkr:SeniorNotesAndSubordinatedNotesMember", ...KKR_AM_SH })],
    "KKR's senior and subordinated notes",
    `The debt note's notes of asset management and strategic holdings (9,371.0m), not the CLOs' and funds' or Global Atlantic's: ${KKR_10K}.`,
  ),
  line(
    "KKR",
    "corporateCash",
    [read("us-gaap:CashAndCashEquivalentsAtCarryingValue", KKR_AM_SH), read("us-gaap:CashAndCashEquivalentsAtCarryingValue", { [ENTITIES]: VIE, ...KKR_AM_SH }, -1)],
    "Cash of asset management and strategic holdings less the consolidated VIEs'",
    `KKR's own cash (5,218.9m), not Global Atlantic's or the consolidated CLOs' and funds': ${KKR_10K}.`,
  ),
  line(
    "KKR",
    "preferredStock",
    [read("us-gaap:PreferredStockValue", { [CLASS]: "us-gaap:SeriesDPreferredStockMember" })],
    "Series D mandatory convertible preferred stock",
    `The only preferred stock outstanding, tagged by series: ${KKR_10K}, 2,543.4m.`,
  ),

  // ── Apollo ──────────────────────────────────────────────────────────────────
  line("APO", "segmentEarningsTotal", [segmentsTotal("apo:AdjustedSegmentIncomeLoss")], "Segment income, all segments", `The segment note's total: ${APO_10K}, 6,227m.`),
  line(
    "APO",
    "accruedPerformanceFees",
    [read("apo:PerformanceAllocations"), read("apo:ProfitSharingPayable", undefined, -1)],
    "Performance allocations less profit sharing payable",
    `The balance sheet's performance allocations (3,554m) and the profit sharing owed on them: ${APO_10K}.`,
  ),
  line(
    "APO",
    "ownedInsurerBook",
    [read("us-gaap:StockholdersEquity"), read("us-gaap:AccumulatedOtherComprehensiveIncomeLossNetOfTax", undefined, -1)],
    "Athene's shareholders' equity less its accumulated other comprehensive income",
    `Apollo's filings give Retirement Services only as segment assets and liabilities, so Athene's book is read from ${ATHENE_10K}: ` +
      "total Athene Holding Ltd. shareholders' equity 20,492m less AOCI of −2,641m = 23,133m at 2025-12-31, the noncontrolling interests (ACRA's " +
      "other investors) left out. Athene's preferred stock is within that equity; the spec takes it off at its liquidation " +
      "preference (2,283m at 2025-12-31, stated by series on the face of the balance sheet, not tagged; parts-text.json).",
    { from: ATHENE },
  ),
  line(
    "APO",
    "balanceSheetInvestments",
    [read("us-gaap:Investments", APO_OWN_INVESTMENTS), read("apo:PerformanceAllocations", APO_OWN_INVESTMENTS, -1)],
    "Asset Management's investments less the performance allocations they include",
    `Apollo's own investments outside Athene and the consolidated VIEs (6,226m), of which performance allocations (3,240m) are a part of their own: ${APO_10K}.`,
  ),
  line(
    "APO",
    "corporateDebt",
    [read("us-gaap:LongTermDebt", { [SEGMENT]: APO_AM })],
    "Asset Management's senior and subordinated notes",
    `Apollo's own debt, not Athene's: ${APO_10K}, 5,516m.`,
  ),
  line(
    "APO",
    "corporateCash",
    [read("us-gaap:CashAndCashEquivalentsAtCarryingValue", APO_OWN)],
    "Asset Management's cash, outside the consolidated VIEs",
    `Apollo's own cash, not Athene's: ${APO_10K}, 3,350m.`,
  ),

  // ── Ares ────────────────────────────────────────────────────────────────────
  line(
    "ARES",
    "segmentEarningsTotal",
    [segmentsTotal("us-gaap:OperatingIncomeLoss", ARES_OWN)],
    "Fee-related earnings, all segments",
    `The segment note's total: ${ARES_10K}, 2,583,501,000.`,
  ),
  line(
    "ARES",
    "accruedPerformanceFees",
    [
      read("us-gaap:EquityMethodInvestmentsFairValueDisclosure", ARES_CARRY),
      read("ares:PerformanceFeeCompensationPayable", ARES_OWN, -1),
    ],
    "Accrued carried interest less performance-related compensation payable",
    `The investments note's carried interest (3,972.7m) less the compensation owed on it (2,951.3m): ${ARES_10K}.`,
  ),
  line(
    "ARES",
    "balanceSheetInvestments",
    [
      read("us-gaap:Investments", ARES_OWN),
      read("us-gaap:EquityMethodInvestmentsFairValueDisclosure", ARES_CARRY, -1),
    ],
    "Investments of Ares's own entities less the accrued carried interest they include",
    `The balance sheet's investments (5,508.4m) include accrued carried interest (3,972.7m), a part of its own: ${ARES_10K}.`,
  ),
  line("ARES", "corporateDebt", [read("us-gaap:LongTermDebt", ARES_OWN)], "Debt of Ares's own entities", `Not the consolidated funds': ${ARES_10K}, 3,941.4m.`),
  line(
    "ARES",
    "corporateCash",
    [read("us-gaap:CashAndCashEquivalentsAtCarryingValue", ARES_OWN)],
    "Cash of Ares's own entities",
    `Not the consolidated funds': ${ARES_10K}, 488.9m.`,
  ),
  line(
    "ARES",
    "preferredStock",
    [read("us-gaap:PreferredStockValue", { [CLASS]: "ares:SeriesBMandatoryConvertiblePreferredStockMember" })],
    "Series B mandatory convertible preferred stock",
    `Tagged by series only: ${ARES_10K}, 1,460.0m.`,
  ),
  line(
    "ARES",
    "_convertiblePreferredOutstanding",
    [read("us-gaap:PreferredStockSharesOutstanding", { [CLASS]: "ares:SeriesBMandatoryConvertiblePreferredStockMember" })],
    "Series B mandatory convertible preferred shares outstanding",
    `30,000,000 at 2025-12-31 and 2026-09-30: ${ARES_10K} and the 10-Q for 2026-09-30 (0001628280-26-071628).`,
    { unit: "shares" },
  ),
  line(
    "ARES",
    "_convertiblePreferredRate",
    [read("us-gaap:PreferredStockConvertibleConversionRatio", { [CLASS]: "ares:SeriesBMandatoryConvertiblePreferredStockMember", "srt:RangeAxis": "srt:MaximumMember" })],
    "Series B maximum conversion rate (Class A shares per preferred share)",
    `Each converts into between 0.2717 and 0.3260 Class A shares on October 1, 2027, as the price then sets; the filing states no single count, so the ` +
      `maximum is read, the most it can add: the 10-Q for 2026-09-30 (0001628280-26-071628).`,
    { unit: "pure" },
  ),
  line(
    "ARES",
    "sharesOutstanding",
    [
      read("us-gaap:CommonStockSharesOutstanding", { [CLASS]: "us-gaap:CommonClassAMember" }),
      read("us-gaap:CommonStockSharesOutstanding", { [CLASS]: "us-gaap:NonvotingCommonStockMember" }),
    ],
    "Class A and non-voting common shares",
    `The economic common shares, tagged by class: ${ARES_10K}, 218,465,429 + 3,489,911.`,
    { unit: "shares" },
  ),
  line(
    "ARES",
    "exchangeableUnits",
    [read("us-gaap:CommonStockSharesOutstanding", { [CLASS]: "us-gaap:CommonClassCMember" })],
    "Ares Operating Group units held by Ares Owners Holdings (one Class C share each)",
    `Each AOG unit Ares Owners Holdings holds carries one Class C voting share and exchanges for a Class A share: ${ARES_10K}, 105,079,121, its 32.13% of the AOG.`,
    { unit: "shares" },
  ),

  // ── Berkshire Hathaway ──────────────────────────────────────────────────────
  line("BRK-B", "segmentEarningsTotal", [segmentsTotal(BRK_PRETAX)], "Pre-tax earnings, all operating segments", `The segment note's total: ${BRK_10K}, 51,714m.`),
  line(
    "BRK-B",
    "segment_bhe_debt",
    [read("us-gaap:DebtAndCapitalLeaseObligations", RAIL_UTILITIES), { ...BNSF_DEBT[1]!, sign: -1 }],
    BHE_DEBT_LABEL,
    BHE_DEBT_WHY,
  ),
  line(
    "BRK-B",
    "insuranceFloat",
    [
      read("us-gaap:LiabilityForClaimsAndClaimsAdjustmentExpense", INSURANCE_AND_OTHER),
      read("brka:LiabilityForUnpaidClaimsAndClaimAdjustmentExpenseRetroactiveReinsurance", INSURANCE_AND_OTHER),
      read("us-gaap:UnearnedPremiums", INSURANCE_AND_OTHER),
      read("us-gaap:LiabilityForFuturePolicyBenefits", INSURANCE_AND_OTHER),
      read("us-gaap:PremiumsReceivableGross", INSURANCE_AND_OTHER, -1),
      read("us-gaap:ReinsuranceRecoverablesGross", INSURANCE_AND_OTHER, -1),
      read("brka:UnamortizedDeferredChargesOnReinsuranceAssumed", INSURANCE_AND_OTHER, -1),
      read("us-gaap:DeferredPolicyAcquisitionCosts", { "us-gaap:BalanceSheetLocationAxis": "us-gaap:OtherAssetsMember" }, -1),
    ],
    "Float: unpaid losses (incl. retroactive), unearned premiums and life, annuity and health benefits, less premiums and reinsurance receivable, deferred charges and DAC",
    `Float as Berkshire defines it, from the lines the balance sheet and its notes tag (164,455m); other policyholder liabilities sit in payables ` +
      `and are not tagged apart: ${BRK_10K}.`,
  ),
  line(
    "BRK-B",
    "insuranceOtherInvestments",
    [read("us-gaap:AvailableForSaleSecuritiesDebtSecurities", INSURANCE_AND_OTHER), read("us-gaap:EquityMethodInvestments", INSURANCE_AND_OTHER)],
    "Fixed maturity securities + equity-method investments (Kraft Heinz, Occidental), insurance and other",
    `Investments other than listed equities and cash, at the balance sheet's carrying values: ${BRK_10K}, 17,816m + 19,978m.`,
  ),
  line(
    "BRK-B",
    "cashAndTreasuries",
    [read("us-gaap:CashAndCashEquivalentsAtCarryingValue", INSURANCE_AND_OTHER), read("brka:USTreasuryBills", INSURANCE_AND_OTHER)],
    "Cash and cash equivalents + U.S. Treasury bills, insurance and other",
    `The parent's and insurers' cash (47,719m) and Treasury bills (321,434m); the railroad's and utilities' cash stays with their businesses: ${BRK_10K}.`,
  ),
  line(
    "BRK-B",
    "corporateDebt",
    [read("us-gaap:DebtAndCapitalLeaseObligations", INSURANCE_AND_OTHER)],
    "Notes payable and other borrowings, insurance and other",
    `The parent's, Berkshire Hathaway Finance's and the other businesses' debt (45,763m); BNSF's and BHE's are their segments' own: ${BRK_10K}.`,
  ),
  line(
    "BRK-B",
    "listedGainDeferredTax",
    [read("brka:DeferredTaxLiabilitiesUnrealizedGainsLossesOnAvailableForSaleSecuritiesAndOtherComprehensiveIncome")],
    "Deferred tax liability: investments, including unrealized appreciation",
    `The income tax note's deferred tax liability on investments, including unrealized appreciation (48,411m at 2025-12-31, 47,158m a year before): ` +
      `${BRK_10K}. It covers all investments, of which the listed equities' gain is nearly all; the 10-Qs do not tag it.`,
  ),
  line("BRK-B", "noncontrollingInterests", [read("us-gaap:MinorityInterest")], "Noncontrolling interests", `The balance sheet's noncontrolling interests: ${BRK_10K}, 2,284m.`),
  line(
    "BRK-B",
    "_classAShares",
    [read("us-gaap:CommonStockSharesOutstanding", { [CLASS]: "us-gaap:CommonClassAMember" })],
    "Class A shares outstanding",
    `Tagged by class only: ${BRK_10K}, 515,835.`,
    { unit: "shares" },
  ),
  line(
    "BRK-B",
    "_classBShares",
    [read("us-gaap:CommonStockSharesOutstanding", { [CLASS]: "us-gaap:CommonClassBMember" })],
    "Class B shares outstanding",
    `Tagged by class only: ${BRK_10K}, 1,383,582,639.`,
    { unit: "shares" },
  ),
];
