// =============================================================================
// THE BANKS' CITED RULES
// Regulatory capital is reported for several entities (the holding company and
// its banks) and approaches (standardised, advanced), so the figure the valuation
// needs, the holding company's on the standardised approach, carries dimensions
// the SEC's company facts leave out. Each rule below reads it from the filings'
// own XBRL, naming the concept, the dimensions and the filing that shows it.
// Owned by the bank data builder.
// =============================================================================

import type { ConceptRead, SupplementRule } from "../supplements";
import { CONSOLIDATED_ENTITIES_AXIS as ENTITY, CONSOLIDATED_ENTITY_AXIS as LEGAL, PARENT_MEMBER as PARENT, RWA_METHOD_AXIS as METHOD } from "./entity";

const STANDARDISED = "us-gaap:StandardizedApproachMember";

/** The holding company on the standardised approach, as most large filers mark it. */
const PARENT_STANDARDISED = { [ENTITY]: PARENT, [METHOD]: STANDARDISED };

/** The required CET1 ratio's standard concept, before and after the 2025 taxonomy renamed it. */
const MINIMUM = ["us-gaap:BankingRegulationCommonEquityTierOneRiskBasedCapitalRatioCapitalAdequacyMinimum", "us-gaap:CommonEquityTierOneRiskBasedCapitalRatioCapitalAdequacyMinimum"];
const CET1 = ["us-gaap:CommonEquityTierOneCapital", "us-gaap:BankingRegulationCommonEquityTierOneCapital"];
const RATIO = ["us-gaap:CommonEquityTierOneCapitalRatio", "us-gaap:BankingRegulationCommonEquityTierOneCapitalRatio"];
const RWA = "us-gaap:RiskWeightedAssets";

type CapitalLine = "cet1Capital" | "riskWeightedAssets" | "cet1Ratio" | "requiredCet1Ratio";

const LABELS: Record<CapitalLine, string> = {
  cet1Capital: "Common equity tier 1 capital, the holding company on the standardised approach",
  riskWeightedAssets: "Risk-weighted assets, the holding company on the standardised approach",
  cet1Ratio: "Common equity tier 1 ratio, the holding company on the standardised approach",
  requiredCet1Ratio: "Required common equity tier 1 ratio: the minimum plus the buffers the regulator sets",
};

const read = (concept: string | string[], dimensions?: Record<string, string>): ConceptRead => ({ concept, ...(dimensions ? { dimensions } : {}) });

/**
 * The capital lines one company's filings give, each read for the holding company. Options: read the annual reports
 * only, or periods to a date; and the approach, where a filer's binding ratio is the advanced one (the label says so).
 */
function capital(
  ticker: string,
  reads: Partial<Record<CapitalLine, ConceptRead[]>>,
  why: string,
  options: Pick<SupplementRule, "annualOnly" | "through"> & { approach?: "advanced" } = {},
): SupplementRule[] {
  const { approach, ...limits } = options;
  return (Object.entries(reads) as [CapitalLine, ConceptRead[]][]).map(([line, concepts]) => ({
    ticker,
    line: `sector:${line}` as const,
    read: concepts,
    combine: "first" as const,
    mode: "fill" as const,
    label: approach === "advanced" ? LABELS[line].replace("on the standardised approach", "on the advanced approach, the one that binds") : LABELS[line],
    why,
    ...limits,
    ...(line === "cet1Ratio" || line === "requiredCet1Ratio" ? { unit: "pure" as const } : {}),
  }));
}

/** Preferred stock at carrying value (par plus paid-in capital), where the balance sheet's own tag shows par alone or nothing. */
function preferred(ticker: string, reads: ConceptRead[], why: string): SupplementRule {
  return {
    ticker,
    line: "sector:preferredStock",
    read: reads,
    combine: "first",
    mode: "fill",
    label: "Preferred stock at carrying value, from the statement of changes in equity",
    why,
  };
}

const EQUITY_COMPONENT = "us-gaap:StatementEquityComponentsAxis";
const PREFERRED_IN_EQUITY = read("us-gaap:StockholdersEquity", { [EQUITY_COMPONENT]: "us-gaap:PreferredStockMember" });

const SHARES = "us-gaap:CommonStockSharesOutstanding";
const SHARE_CLASS = "us-gaap:StatementClassOfStockAxis";
const LOAN_CLASS ="us-gaap:FinancingReceivableRecordedInvestmentByClassOfFinancingReceivableAxis";
const SEGMENT = "us-gaap:FinancingReceivablePortfolioSegmentAxis";
const WRITE_OFFS = "us-gaap:FinancingReceivableAllowanceForCreditLossesWriteOffs";
const RECOVERIES = ["us-gaap:FinancingReceivableExcludingAccruedInterestAllowanceForCreditLossRecovery", "us-gaap:FinancingReceivableAllowanceForCreditLossesRecovery"];
/** American Express's axis splitting its net write-offs into principal and interest and fees. */
const NET_WRITE_OFFS = "axp:NetWriteOffsAxis";
/** The label of American Express's loans; the bank spec shows its note where the loans carry it. */
export const CARD_BALANCES = "Loans: card balances (card member loans and card member receivables) and other loans, before reserves";

const ENTITY_AXIS_NOTE ="The SEC's company facts leave out every figure with a dimension, and the holding company's capital carries one";

/** JPMorgan's capital lines on one approach: its own CET1 concepts by entity and approach, its requirement for the holding company. */
const jpmCapital = (approach: string): Partial<Record<CapitalLine, ConceptRead[]>> => ({
  cet1Capital: [read("jpm:CommonEquityTier1Capital", { [ENTITY]: PARENT, [METHOD]: approach })],
  riskWeightedAssets: [read(RWA, { [ENTITY]: PARENT, [METHOD]: approach })],
  cet1Ratio: [read("jpm:CommonEquityTier1CapitaltoRiskWeightedAssets", { [ENTITY]: PARENT, [METHOD]: approach })],
  requiredCet1Ratio: [read(MINIMUM, { [METHOD]: approach, [LEGAL]: "jpm:BankHoldingCompaniesMember" })],
});
const JPM_CAPITAL_NOTE = `${ENTITY_AXIS_NOTE}: JPMorgan tags CET1 under its own concept, by entity (ParentCompanyMember, JPMorgan Chase Bank) and approach (its BaselIIIStandardizedMember, BaselIIIAdvancedMember).`;

/** Synchrony Financial's capital, on an axis of its own (Basel III); the bank's figures add the subsidiaries member. */
const SYF_BASEL = ["syf:RegulatoryCapitalRequirementsUnderBankingRegulationsByMeasurementAxis", "syf:RegulatoryCapitalRequirementsUndersByMeasurementAxis"];
const SYF_CAPITAL: Partial<Record<CapitalLine, ConceptRead[]>> = {
  cet1Capital: SYF_BASEL.map((axis) => read(CET1, { [axis]: "syf:BaselIIIMember" })),
  cet1Ratio: SYF_BASEL.map((axis) => read(RATIO, { [axis]: "syf:BaselIIIMember" })),
};
const SYF_CAPITAL_NOTE = `${ENTITY_AXIS_NOTE}: Synchrony tags it on an axis of its own (Basel III), the bank's figures adding the subsidiaries member. 10-K filed 2026-02-06 (0001601712-26-000006): Synchrony Financial's CET1 13,242m, 12.6% (Synchrony Bank's 13.7% not used). Risk-weighted assets are not tagged, so they are worked out from the two; the requirement is tagged only as the 4.5% minimum.`;

export const BANK_SUPPLEMENTS: SupplementRule[] = [
  // ── Money-centre banks ─────────────────────────────────────────────────────
  // JPMorgan's binding approach is the standardised one to 30 September 2025 and the advanced one from 31 December 2025,
  // as its 10-K says; each period is read on the approach that binds then.
  ...capital(
    "JPM",
    jpmCapital("jpm:BaselIIIStandardizedMember"),
    `${JPM_CAPITAL_NOTE} To 30 September 2025 the standardised approach binds, so those periods read it (10-K filed 2026-02-13, 0001628280-26-008131: at 31 December 2024 standardised 15.7% on 1,757,460m of risk-weighted assets, advanced 15.8% on 1,740,429m; requirement 12.3%).`,
    { through: "2025-09-30" },
  ),
  ...capital(
    "JPM",
    jpmCapital("jpm:BaselIIIAdvancedMember"),
    `${JPM_CAPITAL_NOTE} Its 10-K filed 2026-02-13 (0001628280-26-008131) says: "As of December 31, 2025, the Advanced risk-based ratios became more binding on the Firm than the Standardized risk-based ratios", from the Apple Card's advanced risk-weighted assets and a lower stress capital buffer, which applies only to the standardised ratios. So from that date the firm's advanced CET1 is read: 288,469m on 2,045,249m of risk-weighted assets, 14.1%, against a requirement of 11.5% (the standardised 14.6% on 1,981,692m, and the bank's 15.3%, not used); 10-Q filed 2026-11-03 (0001628280-26-069523): 304,146m on 2,172,742m, 14.0% (standardised 14.0% on 2,177,516m).`,
    { approach: "advanced" },
  ),
  {
    // JPMorgan's balance sheet combines goodwill, mortgage servicing rights and other intangibles on one line, under its
    // own concept; the other intangibles are that line less the other two, both tagged on their own.
    ticker: "JPM",
    line: "sector:intangibleAssets",
    read: [read("jpm:GoodwillServicingAssetsAtFairValueAndOtherIntangibleAssets"), { concept: "us-gaap:Goodwill", sign: -1 }, { concept: "us-gaap:ServicingAssetAtFairValueAmount", sign: -1 }],
    combine: "sum",
    mode: "fill",
    label: "Other intangible assets: goodwill, servicing assets and other intangibles − goodwill − mortgage servicing rights",
    why: "JPMorgan's balance sheet shows goodwill, mortgage servicing rights and other intangible assets as one line under its own concept, and its notes give the other intangibles only rounded to 100m and only in the 10-K. 10-K filed 2026-02-13 (0001628280-26-008131): 64,458m − goodwill 52,731m − mortgage servicing rights 9,167m = 2,560m.",
  },
  ...capital(
    "BAC",
    {
      cet1Capital: [read(CET1, PARENT_STANDARDISED)],
      riskWeightedAssets: [read(RWA, PARENT_STANDARDISED)],
      cet1Ratio: [read(RATIO, PARENT_STANDARDISED)],
      requiredCet1Ratio: [read("bac:CommonEquityTierOneRequiredForCapitalAdequacyToRiskWeightedAssets", { [ENTITY]: PARENT })],
    },
    `${ENTITY_AXIS_NOTE}: Bank of America tags it by entity (ParentCompanyMember, Bank of America N.A.) and approach. 10-K filed 2026-02-25 (0000070858-26-000157): the corporation's standardised CET1 201,410m on 1,773,000m of risk-weighted assets, 11.4%, against a requirement of 10.0% (the advanced approach's 12.8% and the bank's 12.5% are not used).`,
  ),
  ...capital(
    "C",
    {
      cet1Capital: [read("c:TierOneCommonCapital", { [ENTITY]: PARENT })],
      riskWeightedAssets: [read(RWA, PARENT_STANDARDISED)],
      cet1Ratio: [read("c:TierOneCommonCapitalRatio", { [ENTITY]: PARENT })],
    },
    `${ENTITY_AXIS_NOTE}: Citigroup tags CET1 under its own concepts by entity, and risk-weighted assets by entity and approach. 10-K filed 2026-02-20 (0000831001-26-000011): Citigroup's CET1 157,099m on standardised risk-weighted assets of 1,192,174m, 13.18%, the ratio it reports (Citibank's 14.33% is not used). Its requirement is tagged only as the 4.5% minimum, so none is read.`,
  ),
  ...capital(
    "WFC",
    {
      cet1Capital: [read(CET1, PARENT_STANDARDISED)],
      riskWeightedAssets: [read(RWA, PARENT_STANDARDISED)],
      cet1Ratio: [read(RATIO, PARENT_STANDARDISED)],
    },
    `${ENTITY_AXIS_NOTE}: Wells Fargo tags it by entity (ParentCompanyMember, SubsidiariesMember) and approach. 10-K filed 2026-02-24 (0000072971-26-000133): the company's standardised CET1 137,346m on 1,294,609m of risk-weighted assets, 10.61% (advanced 12.35% and the bank's 12.81% not used).`,
  ),
  ...capital(
    "WFC",
    { requiredCet1Ratio: [read("us-gaap:BankingRegulationCommonEquityTierOneRiskBasedCapitalRatioWellCapitalizedMinimum", PARENT_STANDARDISED)] },
    `${ENTITY_AXIS_NOTE}: Wells Fargo tags its required CET1 ratio for the company on the standardised approach, the binding one, under the well-capitalised concept. 10-K filed 2026-02-24 (0000072971-26-000133), its table of regulatory capital: "Required minimum capital ratios: Common Equity Tier 1 capital 8.50 9.80", the 8.5% at 31 December 2025 being the 4.5% minimum + its 2.5% stress capital buffer (wfc:BankingRegulationStressCapitalBufferSCB) + its 1.5% G-SIB surcharge (BankingRegulationGlobalSystemicallyImportantBankGsibSurcharge), and 9.8% a year before (a 3.8% buffer).`,
  ),

  // ── Regional banks ─────────────────────────────────────────────────────────
  {
    // Fifth Third tags the two parts of its requirement for the holding company, not their sum.
    ticker: "FITB",
    line: "sector:requiredCet1Ratio",
    unit: "pure",
    read: [
      read(RATIO, { [ENTITY]: PARENT, "srt:RangeAxis": "srt:MinimumMember" }),
      read("us-gaap:BankingRegulationCapitalConservationBufferCapitalConservedMinimum", { [ENTITY]: PARENT }),
    ],
    combine: "sum",
    mode: "fill",
    label: LABELS.requiredCet1Ratio,
    why: `${ENTITY_AXIS_NOTE}: Fifth Third tags the holding company's CET1 minimum (4.5%, under RangeAxis = MinimumMember) and its stress capital buffer (BankingRegulationCapitalConservationBufferCapitalConservedMinimum, 3.2%) apart, so the requirement is their sum. 10-K filed 2026-02-24 (0000035527-26-000124): "At both December 31, 2025 and 2024, the Bancorp's stress capital buffer requirement was 3.2 %", so 7.7%.`,
  },
  ...capital(
    "USB",
    {
      cet1Capital: [read(CET1, { [METHOD]: STANDARDISED, [LEGAL]: "usb:USBancorpMember" })],
      riskWeightedAssets: [read(RWA, { [METHOD]: STANDARDISED, [LEGAL]: "usb:USBancorpMember" })],
      cet1Ratio: [read(RATIO, { [METHOD]: STANDARDISED, [LEGAL]: "usb:USBancorpMember" })],
      requiredCet1Ratio: [read(MINIMUM, { [LEGAL]: "usb:USBancorpMember" })],
    },
    `${ENTITY_AXIS_NOTE}: U.S. Bancorp tags it by legal entity (U.S. Bancorp, U.S. Bank N.A.). 10-K filed 2026-02-23 (0000036104-26-000011): U.S. Bancorp's standardised CET1 51,665m on 480,382m of risk-weighted assets, 10.8%, against a requirement of 7.1% (4.5% and its 2.6% stress capital buffer); the bank's 13.0% is not used.`,
  ),
  ...capital(
    "PNC",
    {
      cet1Capital: [read([...CET1, "pnc:Tieroneriskbasedcommonequitycapital"], { "pnc:CapitalStandardRequirementsAxis": "pnc:TransitionalBaselIiiMember", [LEGAL]: "pnc:BankHoldingCompanyMember" })],
      cet1Ratio: [
        read([...RATIO, "pnc:Tieroneriskbasedcommonequitycapitaltoriskweightedassets"], {
          "pnc:CapitalStandardRequirementsAxis": "pnc:TransitionalBaselIiiMember",
          [LEGAL]: "pnc:BankHoldingCompanyMember",
        }),
      ],
    },
    `${ENTITY_AXIS_NOTE}: PNC tags it by legal entity (the bank holding company, PNC Bank) and basis (its TransitionalBaselIiiMember, the standardised approach as phased in). 10-K filed 2026-02-20 (0000713676-26-000020): the holding company's CET1 47,259m, 10.6% (PNC Bank's 11.9% not used); its 10-Ks to 2023 used its own concepts (2023: 41,974m, 9.9%, 0000713676-24-000028). Risk-weighted assets are not tagged, so they are worked out from the two.`,
  ),
  ...capital(
    "TFC",
    {
      cet1Capital: [read(CET1, { [ENTITY]: "tfc:TruistFinancialCorporationMember" })],
      cet1Ratio: [read(RATIO, { [ENTITY]: "tfc:TruistFinancialCorporationMember" })],
    },
    `${ENTITY_AXIS_NOTE}: Truist tags it by entity (Truist Financial Corporation, Truist Bank). 10-K filed 2026-02-24 (0000092230-26-000030): the corporation's CET1 48,027m and 10.8% (Truist Bank's 51,235m and 11.8% not used); the ratio is filed in a unit of its own ("Rate"), read as a pure ratio. Risk-weighted assets are not tagged, so they are worked out from the two; the requirement is tagged only as the 4.5% minimum and is not read. Its 10-Qs tag no capital.`,
  ),
  ...capital(
    "CFG",
    { requiredCet1Ratio: [read("cfg:CommonEquityTier1RequiredForCapitalAdequacyToRiskWeightedAssets")] },
    "Citizens tags its own CET1 requirement under its own concept, which the SEC's company facts leave out (its CET1 capital and ratio are tagged without a dimension and read from the company facts). 10-K filed 2026-02-12 (0000759944-26-000028): 9.0% required against its 10.6%; the bank's 7.0% carries a legal-entity member and is not used.",
  ),
  ...capital(
    "FITB",
    {
      cet1Capital: [read(CET1, { [ENTITY]: PARENT })],
      cet1Ratio: [read(RATIO, { [ENTITY]: PARENT })],
    },
    `${ENTITY_AXIS_NOTE}: Fifth Third tags it by entity (ParentCompanyMember, SubsidiariesMember). 10-K filed 2026-02-24 (0000035527-26-000124): Fifth Third Bancorp's CET1 18,099m, 10.81% (the bank's 13.09% and the 4.5% minimum, under RangeAxis, not used). Risk-weighted assets are not tagged, so they are worked out from the two.`,
  ),
  ...capital(
    "HBAN",
    { requiredCet1Ratio: [read("hban:CommonEquityTierOneRiskBasedCapitalConservationBufferPlusCapitalRequiredForCapitalAdequacyToRiskWeightedAssets")] },
    "Huntington tags its CET1 requirement including its buffer under its own concept, which the SEC's company facts leave out (its CET1 capital and ratio are tagged without a dimension and read from the company facts). 10-K filed 2026-02-13 (0000049196-26-000015): 7.0% required against its 10.4%.",
  ),
  ...capital(
    "KEY",
    {
      cet1Capital: [read(CET1, { [ENTITY]: PARENT })],
      cet1Ratio: [read(RATIO, { [ENTITY]: PARENT })],
    },
    `${ENTITY_AXIS_NOTE}: KeyCorp tags it by entity (ParentCompanyMember, its banking subsidiary). 10-K filed 2026-02-23 (0001628280-26-010546): KeyCorp's CET1 17,195m, 11.78% (KeyBank's 12.75% not used). Risk-weighted assets are not tagged, so they are worked out from the two; the requirement is tagged only as the 4.5% minimum.`,
  ),
  ...capital(
    "MTB",
    {
      cet1Capital: [read(CET1, { [ENTITY]: "mtb:MAndTMember" })],
      riskWeightedAssets: [read(RWA, { [ENTITY]: "mtb:MAndTMember" })],
      cet1Ratio: [read(RATIO, { [ENTITY]: "mtb:MAndTMember" })],
      requiredCet1Ratio: [read("mtb:CommonEquityTierOneCapitalRequirementRatio")],
    },
    `${ENTITY_AXIS_NOTE}: M&T tags it by entity (M&T, M&T Bank, Wilmington Trust N.A.). 10-K filed 2026-02-18 (0000036270-26-000010): M&T Bank Corporation's CET1 17,551m on 161,892m of risk-weighted assets, 10.84%, against a requirement of 7.2% under its own concept (M&T Bank's 12.13% not used).`,
  ),
  ...capital(
    "RF",
    {
      cet1Capital: [read(CET1, { [ENTITY]: PARENT })],
      cet1Ratio: [read(RATIO, { [ENTITY]: PARENT })],
      requiredCet1Ratio: [
        read(["rf:BankingRegulationCommonEquityTier1RiskBasedCapitalRatioCapitalAdequacyMinimumPlusSCB", "rf:CommonEquityTier1RiskBasedCapitalRatioCapitalAdequacyMinimumPlusSCB"], {
          [ENTITY]: PARENT,
          [METHOD]: STANDARDISED,
        }),
      ],
    },
    `${ENTITY_AXIS_NOTE}: Regions tags it by entity (ParentCompanyMember, SubsidiariesMember). 10-K filed 2026-02-24 (0001281761-26-000019): Regions Financial's CET1 13,490m, 10.89%, against a requirement of 7.0% (the minimum plus its stress capital buffer, under its own concept); Regions Bank's 11.72% not used. Risk-weighted assets are not tagged, so they are worked out from the two.`,
  ),

  // ── Custody banks ──────────────────────────────────────────────────────────
  ...capital(
    "BNY",
    { riskWeightedAssets: [read(RWA, { "bk:InvestmentsByTierAxis": STANDARDISED })] },
    "BNY tags its risk-weighted assets by approach on an axis of its own, which the SEC's company facts leave out (its CET1 capital and ratio are tagged without a dimension and read from the company facts). 10-K filed 2026-02-25 (0001390777-26-000033): standardised risk-weighted assets 177,677m (advanced 162,418m not used), against CET1 of 21,086m, 11.9%.",
  ),
  ...capital(
    "NTRS",
    {
      cet1Capital: [read("us-gaap:TierOneRiskBasedCapital", { [ENTITY]: PARENT, "us-gaap:ConcentrationRiskByBenchmarkAxis": STANDARDISED, "us-gaap:StatementEquityComponentsAxis": "us-gaap:CommonStockMember" })],
      cet1Ratio: [
        read("us-gaap:TierOneRiskBasedCapitalToRiskWeightedAssets", { [ENTITY]: PARENT, "us-gaap:ConcentrationRiskByBenchmarkAxis": STANDARDISED, "us-gaap:StatementEquityComponentsAxis": "us-gaap:CommonStockMember" }),
      ],
    },
    `${ENTITY_AXIS_NOTE}: Northern Trust tags common equity tier 1 as tier 1 capital of its common stock (StatementEquityComponentsAxis = CommonStockMember), by entity and approach. 10-K filed 2026-02-24 (0000073124-26-000016): the corporation's standardised CET1 11,193m, 12.6% (advanced 15.0% and the bank's 12.1% not used; tier 1 including preferred is 12,009m). Risk-weighted assets are not tagged, so they are worked out from the two.`,
  ),
  ...capital(
    "STT",
    {
      cet1Capital: [read("stt:TierOneCommonRiskBasedCapital", { "stt:RegulatoryCapitalrequirementsforBankingOrganizationsbyImplementationApproachesAxis": "stt:BaselIIIstandardizedApproachMember" })],
      riskWeightedAssets: [read("stt:TotalRiskWeightedAssets", { "stt:RegulatoryCapitalrequirementsforBankingOrganizationsbyImplementationApproachesAxis": "stt:BaselIIIstandardizedApproachMember" })],
      cet1Ratio: [
        read("stt:TierOneCommonRiskBasedCapitaltoTotalRiskWeightedAssets", { "stt:RegulatoryCapitalrequirementsforBankingOrganizationsbyImplementationApproachesAxis": "stt:BaselIIIstandardizedApproachMember" }),
      ],
      requiredCet1Ratio: [read("stt:TierOneCommonRiskBasedCapitalRequiredforCapitalAdequacytoRiskWeightedAssets")],
    },
    "State Street tags its capital under its own concepts, by approach on an axis of its own (the bank's figures add the subsidiaries member). 10-K filed 2026-02-19 (0000093751-26-000124): State Street Corporation's standardised CET1 14,812m on 127,263m of risk-weighted assets, 11.6%, against a requirement of 8.0% (advanced 13.0% not used).",
  ),

  // ── Card lenders ───────────────────────────────────────────────────────────
  ...capital(
    "AXP",
    {
      cet1Capital: [read([...CET1, "axp:CommonEquityTier1Capital"], { [ENTITY]: PARENT, [LEGAL]: "axp:AmericanExpressCompanyMember" })],
      cet1Ratio: [read([...RATIO, "axp:CommonEquityTier1CapitalRatio"], { [ENTITY]: PARENT, [LEGAL]: "axp:AmericanExpressCompanyMember" })],
      requiredCet1Ratio: [read(MINIMUM, { [ENTITY]: PARENT, [LEGAL]: "axp:AmericanExpressCompanyMember" })],
    },
    `${ENTITY_AXIS_NOTE}: American Express tags it by entity (American Express Company, American Express National Bank). 10-K filed 2026-02-06 (0000004962-26-000080): the company's CET1 27,268m, 10.5%, against a requirement of 7.0% (the bank's 10.9% and the bare 4.5% minimum not used); its 10-Ks to 2022 used its own concepts (2022: 20,030m, 10.3%, 0000004962-23-000006). Risk-weighted assets are not tagged, so they are worked out from the two.`,
  ),
  ...capital(
    "COF",
    { cet1Ratio: [read("cof:CommonEquityTierOneCapitaltoRiskWeightedAssets")] },
    "Capital One tags its CET1 ratio under its own concept, which the SEC's company facts leave out (its CET1 capital is tagged without a dimension and read from the company facts). 10-K filed 2026-02-19 (0000927628-26-000024): the company's 14.3% on 73,048m of CET1 (Capital One N.A.'s 13.4% carries a legal-entity member and is not used). Risk-weighted assets are worked out from the two.",
  ),
  // Synchrony's year-end capital as its 10-K filed it; its 10-Qs from 30 June 2026 recast 31 December 2025 (13.5%), once
  // capitalised software moved out of intangible assets. Every other period as its own filing gives it.
  ...capital("SYF", SYF_CAPITAL, `${SYF_CAPITAL_NOTE} The year-end is read from the 10-K only: its 10-Qs from 30 June 2026 (0001601712-26-000033) recast 31 December 2025 to 14,290m and 13.5% after moving capitalised software out of intangible assets.`, {
    annualOnly: true,
  }),
  ...capital("SYF", SYF_CAPITAL, `${SYF_CAPITAL_NOTE} Quarters as each 10-Q gives them: 10-Q filed 2026-10-22 (0001601712-26-000043): 13,584m, 12.9% at 30 September 2026.`),

  // ── Investment banks and brokers ───────────────────────────────────────────
  ...capital(
    "GS",
    {
      cet1Capital: [read(CET1, PARENT_STANDARDISED)],
      riskWeightedAssets: [read(RWA, PARENT_STANDARDISED)],
      cet1Ratio: [read(RATIO, PARENT_STANDARDISED)],
      requiredCet1Ratio: [read(["gs:BankingRegulationCommonEquityTier1RiskBasedCapitalRatioTotal", "gs:CommonEquityTier1RiskBasedCapitalRatioTotal"], { [METHOD]: STANDARDISED })],
    },
    `${ENTITY_AXIS_NOTE}: Goldman Sachs tags it by entity (ParentCompanyMember, its bank among the reportable legal entities) and approach. 10-K filed 2026-02-25 (0000886982-26-000091): Group Inc.'s standardised CET1 104,297m on 727,338m of risk-weighted assets, 14.3%, against a requirement of 10.9% under its own concept (advanced 15.1% not used).`,
  ),
  ...capital(
    "MS",
    { requiredCet1Ratio: [read("ms:TierOneRiskBasedCommonCapitalRequiredForCapitalAdequacyToRiskWeightedAssets")] },
    "Morgan Stanley tags its standardised CET1 requirement under its own concept, which the SEC's company facts leave out (its CET1 capital, risk-weighted assets and ratio are tagged without a dimension and read from the company facts). 10-K filed 2026-02-19 (0000895421-26-000086): 11.8% required against its 15.0% (the advanced approach's 10.0%, and its banks' 7.0% under a legal-entity member, not used).",
  ),
  ...capital(
    "SCHW",
    {
      cet1Capital: [read(CET1, { [LEGAL]: "schw:CharlesSchwabCorporationMember" })],
      cet1Ratio: [read(RATIO, { [LEGAL]: "schw:CharlesSchwabCorporationMember" })],
    },
    `${ENTITY_AXIS_NOTE}: Schwab tags it by legal entity (The Charles Schwab Corporation, Charles Schwab Bank). 10-K filed 2026-02-25 (0000316709-26-000009): the corporation's CET1 36,081m, 30.4% (the bank's 35.9% not used). Risk-weighted assets are not tagged, so they are worked out from the two; the requirement is tagged only as the 4.5% minimum.`,
  ),
  ...capital(
    "RJF",
    {
      cet1Capital: [read(CET1, { [LEGAL]: "rjf:RaymondJamesFinancialIncMember" })],
      cet1Ratio: [read(RATIO, { [LEGAL]: "rjf:RaymondJamesFinancialIncMember" })],
    },
    `${ENTITY_AXIS_NOTE}: Raymond James tags it by legal entity (Raymond James Financial, Raymond James Bank, TriState Capital Bank). 10-K filed 2026-11-24 (0000720005-26-000086): Raymond James Financial's CET1 11,194m, 23.2%, at 30 September 2026 (its banks' 15.4% and 19.1% not used). Risk-weighted assets are not tagged, so they are worked out from the two.`,
  ),

  // ── Preferred stock ────────────────────────────────────────────────────────
  // Tangible common equity takes preferred stock out of equity, so it must be read at the amount paid in, not at par.
  preferred(
    "BAC",
    [PREFERRED_IN_EQUITY],
    "Bank of America's balance sheet tags its preferred stock in the 10-K but not in its 10-Qs, whose statement of changes in equity carries it as stockholders' equity of the preferred stock component. 10-Q filed 2026-10-30 (0000070858-26-000548): 24,996m at 30 September 2026; the 10-K's 25,992m at 31 December 2025 matches the balance sheet.",
  ),
  preferred(
    "PNC",
    [read("us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", { [EQUITY_COMPONENT]: "us-gaap:PreferredStockIncludingAdditionalPaidInCapitalMember" })],
    "PNC tags its preferred stock at par (PreferredStockValue 0m, 58,000 shares of 100,000 dollars) and carries the rest in capital surplus; its statement of changes in equity gives the total, as equity of the preferred stock including paid-in capital component. 10-K filed 2026-02-20 (0000713676-26-000020): 5,758m; it pays 308m of preferred dividends a year.",
  ),
  preferred(
    "NTRS",
    [PREFERRED_IN_EQUITY],
    "Northern Trust's balance sheet tags its preferred stock by series only; its statement of changes in equity gives the total, as stockholders' equity of the preferred stock component. 10-Q filed 2026 (0000073124-26-000066): 885m (Series D 494m, Series E 391m).",
  ),
  preferred(
    "STT",
    [PREFERRED_IN_EQUITY],
    "State Street's balance sheet tags its preferred stock by series only; its statement of changes in equity gives the total, as stockholders' equity of the preferred stock component. 10-Q filed 2026 (0000093751-26-000600): 4,055m across Series G, I, J, K and L.",
  ),
  preferred(
    "MS",
    [read("ms:PreferredStockCarryingValue")],
    "Morgan Stanley tags its preferred stock's carrying value under its own concept, which the SEC's company facts leave out. 10-K filed 2026-02-19 (0000895421-26-000086): 9,750m, the balance sheet's preferred stock line.",
  ),
  preferred(
    "AXP",
    [
      read("us-gaap:PreferredStockValueOutstanding", { "us-gaap:StatementClassOfStockAxis": "us-gaap:SeriesEPreferredStockMember" }),
      read("us-gaap:PreferredStockValueOutstanding", { "us-gaap:StatementClassOfStockAxis": "us-gaap:SeriesDPreferredStockMember" }),
    ],
    "American Express tags its preferred stock at par (PreferredStockValue 0m) and carries it in additional paid-in capital; its notes tag the amount outstanding of its one series. 10-K filed 2026-02-06 (0000004962-26-000080): Series D 1,584m (1,600 shares); the 10-Q filed in 2026 (0000004962-26-000409) shows Series E at 1,584m. It pays 58m of preferred dividends a year.",
  ),

  // ── Provision for credit losses ────────────────────────────────────────────
  // The provision is the income statement's total for credit losses: on loans, securities, other assets and unfunded
  // commitments. Most banks tag that total under a standard concept, or their net interest income after it; these two
  // tag it, or one of its parts, under their own concepts, which the SEC's company facts leave out.
  {
    ticker: "C",
    line: "sector:provisionForCreditLosses",
    read: [
      read("us-gaap:FinancingReceivableExcludingAccruedInterestCreditLossExpenseReversal"),
      { ...read("us-gaap:DebtSecuritiesHeldToMaturityExcludingAccruedInterestCreditLossExpenseReversal"), optional: true },
      read("c:FinancingReceivableOtherAssetsCreditLossExpenseReversal"),
      { ...read("us-gaap:OffBalanceSheetCreditLossLiabilityCreditLossExpenseReversal"), optional: true },
    ],
    combine: "sum",
    mode: "fill",
    label: "Provisions for credit losses: on loans, held-to-maturity securities, other assets and unfunded lending commitments",
    why: "Citigroup's income statement shows its provisions for credit losses by asset with no total of its own; the line it totals also takes in policyholder benefits and claims (c:ProvisionForCreditLossBenefitsAndClaimsExpenseReversal), and the provision on other assets carries its own concept. 10-K filed 2026-02-20 (0000831001-26-000011): loans 9,497m + held-to-maturity securities 12m + other assets 467m + unfunded lending commitments 202m = 10,178m for 2025 (10,265m with 87m of benefits and claims); 10-Q filed 2026-11-05 (0000831001-26-000056): 7,624m − 23m − 22m + 221m = 7,800m for the nine months to 30 September 2026.",
  },
  {
    ticker: "PNC",
    line: "sector:provisionForCreditLosses",
    read: [read("pnc:FinancingReceivableCreditLossAndOffBalanceSheetCreditLossLiabilityExpenseRecovery")],
    combine: "one",
    mode: "fill",
    label: "Provision for credit losses, the income statement's total",
    why: "PNC tags its income statement's provision for credit losses under its own concept; the credit-loss notes' standard concepts give only the loans' 660m and unfunded commitments' 97m, not the investment securities' 1m and other financial assets' 21m. 10-K filed 2026-02-20 (0000713676-26-000020): 779m for 2025 (789m 2024, 742m 2023); 10-Q filed 2026-11-03 (0001628280-26-069377): 590m for the nine months to 30 September 2026.",
  },

  {
    // Raymond James's ProvisionForLoanLeaseAndOtherLosses is its cash flow statement's line, which adds legal and
    // regulatory matters to the bank loans' provision; its income statement shows the bank loans' provision alone.
    ticker: "RJF",
    line: "sector:provisionForCreditLosses",
    read: [read("us-gaap:ProvisionForLoanLossesExpensed")],
    combine: "one",
    mode: "fill",
    label: "Bank loan provision (benefit) for credit losses, as the income statement shows it",
    why: "Raymond James's income statement shows 'Bank loan provision/(benefit) for credit losses' (ProvisionForLoanLossesExpensed); the standard total it also tags (ProvisionForLoanLeaseAndOtherLosses) is the cash flow statement's 'Provisions/(benefits) for credit losses and legal and regulatory matters'. 10-K filed 2026-11-24 (0000720005-26-000086): a benefit of 32m for the year to 30 September 2026 against the cash flow line's 15m benefit; 37m and 45m in fiscal 2025 and 2024.",
  },

  // ── Loans ──────────────────────────────────────────────────────────────────
  {
    ticker: "WFC",
    line: "sector:loans",
    read: [read("wfc:FinancingReceivableAndNetInvestmentInLeaseExcludingAccruedInterestBeforeAllowanceForCreditLoss")],
    combine: "first",
    mode: "fill",
    label: "Loans, before the allowance for credit losses",
    why: "Wells Fargo tags total loans (with leases) under its own concept, which the SEC's company facts leave out; the standard concept appears only by portfolio segment. 10-K filed 2026-02-24 (0000072971-26-000133): 986,167m; 10-Q filed 2026 (0000072971-26-000327): 1,048,113m at 30 September 2026.",
  },
  // American Express's loans are its card balances (card member loans and charge-card receivables) and other loans, in
  // every period: from 2026 its 10-Qs tag only the combined card balances, so the receivables are counted throughout to
  // keep one series. Its 10-Ks and 2025 10-Qs tag the two parts; the 2026 10-Qs the total. Both rules need the card
  // figures, so a filing with other loans alone gives nothing; where both read a period they agree (224,791m at 2025-12-31).
  {
    ticker: "AXP",
    line: "sector:loans",
    read: [
      read("us-gaap:NotesReceivableGross", { [LOAN_CLASS]: "axp:CardmemberLoansMember" }),
      read("us-gaap:NotesReceivableGross", { [LOAN_CLASS]: "axp:CardMemberReceivablesMember" }),
      { ...read("us-gaap:NotesReceivableGross", { [LOAN_CLASS]: "axp:OtherLoansMember" }), optional: true },
    ],
    combine: "sum",
    mode: "fill",
    label: CARD_BALANCES,
    why: "American Express tags its loans and receivables by class only. 10-K filed 2026-02-06 (0000004962-26-000080): card member loans 151,832m + card member receivables 62,031m (charge-card balances due in full each month) + other loans 10,928m = 224,791m at 31 December 2025, against 162,760m for loans alone; 2024: 139,674m + 59,411m + 9,232m. Its 10-Qs to 2025 tag the same parts (0000004962-25-000222: 216,355m at 30 September 2025). Other loans before reserves are not tagged before 2024, so 2021 to 2023 are card balances alone.",
  },
  {
    ticker: "AXP",
    line: "sector:loans",
    read: [read("us-gaap:NotesReceivableGross", { [LOAN_CLASS]: "axp:CardBalancesMember" }), { ...read("us-gaap:NotesReceivableGross", { [LOAN_CLASS]: "axp:OtherLoansMember" }), optional: true }],
    combine: "sum",
    mode: "fill",
    label: CARD_BALANCES,
    why: "From 2026 American Express's 10-Qs tag card member loans and receivables only as one total, card balances. 10-Q filed 2026 (0000004962-26-000409): card balances 221,074m + other loans 12,079m = 233,153m at 30 September 2026; the first 2026 10-Q (0000004962-26-000192) gives 213,863m at 31 December 2025, the 10-K's 151,832m + 62,031m.",
  },
  {
    ticker: "RJF",
    line: "sector:loans",
    read: [read("us-gaap:FinancingReceivableExcludingAccruedInterestBeforeAllowanceForCreditLoss", { "us-gaap:RelatedPartyTransactionsByRelatedPartyAxis": "us-gaap:NonrelatedPartyMember" })],
    combine: "one",
    mode: "fill",
    label: "Bank loans before the allowance (held for investment and held for sale), without the loans to financial advisors",
    why: "Raymond James tags its bank loans by related and unrelated party only; the related-party loans (rjf:FinancingReceivableCurrentlyAffiliatedBeforeAllowanceForCreditLoss, and no longer affiliated) are its recruiting and retention loans to financial advisors, which are not bank lending. 10-K filed 2026-11-24 (0000720005-26-000086): bank loans 57,845m before the allowance at 30 September 2026 (held for investment 57,749m and held for sale 96m), without 2,243m of loans to advisors (2,234m + 9m); the balance sheet's 59,654m net adds both.",
  },

  // ── Net charge-offs ────────────────────────────────────────────────────────
  // The credit stress takes the worst year's net charge-offs to loans; these three file the year's figure only under
  // their own concept or by class, so the SEC's company facts have none.
  {
    ticker: "AXP",
    line: "sector:netChargeOffs",
    read: [
      read(WRITE_OFFS, { [NET_WRITE_OFFS]: "axp:ProvisionsForFinancingReceivableDeductionsNetWriteOffsPrincipalMember", [LOAN_CLASS]: "axp:CardmemberLoansMember" }),
      read(WRITE_OFFS, { [NET_WRITE_OFFS]: "axp:ProvisionsForFinancingReceivableDeductionsNetWriteOffsInterestAndFeesMember", [LOAN_CLASS]: "axp:CardmemberLoansMember" }),
      read(WRITE_OFFS, { [LOAN_CLASS]: "axp:CardMemberReceivablesMember" }),
      { ...read(WRITE_OFFS, { [NET_WRITE_OFFS]: "axp:ProvisionsForFinancingReceivableDeductionsNetWriteOffsPrincipalMember", [LOAN_CLASS]: "axp:OtherLoansMember" }), optional: true },
      { ...read(WRITE_OFFS, { [NET_WRITE_OFFS]: "axp:ProvisionsForFinancingReceivableDeductionsNetWriteOffsInterestAndFeesMember", [LOAN_CLASS]: "axp:OtherLoansMember" }), optional: true },
    ],
    combine: "sum",
    mode: "fill",
    annualOnly: true,
    label: "Net write-offs on card balances and other loans (principal, interest and fees, less recoveries)",
    why: "American Express tags its net write-offs by class only, in its reserve roll-forwards ('Net write-offs — principal less recoveries', 'interest and fees', and for receivables 'principal and fees less recoveries'), the same balances its loans line counts. 10-K filed 2026-02-06 (0000004962-26-000080): card member loans 3,176m + 692m, card member receivables 745m, other loans 198m + 9m = 4,820m for 2025 (Table 3: 3,868m + 745m + 207m); 2024: 2,894m + 621m + 773m + 180m + 7m. Other loans' net write-offs are tagged from 2023, so 2021 and 2022 are card balances alone, as the loans are.",
  },
  {
    ticker: "WFC",
    line: "sector:netChargeOffs",
    read: [read("wfc:FinancingReceivableAndNetInvestmentInLeaseExcludingAccruedInterestAllowanceForCreditLossWriteoffRecoveryTotal")],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Net loan charge-offs (loans and leases written off, less recoveries)",
    why: "Wells Fargo tags its net loan charge-offs under its own concept, the total of its allowance roll-forward, which the SEC's company facts leave out. 10-K filed 2026-02-24 (0000072971-26-000133): charge-offs 5,195m less recoveries 1,201m = 3,994m for 2025 (0.43% of average loans), 4,772m for 2024 (5,844m less 1,072m). Its earlier 10-Ks tag the same concept: 3,470m for 2023, 1,608m for 2022 and 1,574m for 2021.",
  },
  {
    ticker: "TFC",
    line: "sector:netChargeOffs",
    read: [
      read(WRITE_OFFS),
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:CommercialPortfolioSegmentMember", [LOAN_CLASS]: "tfc:CommercialAndIndustrialMember" }), sign: -1 },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:CommercialPortfolioSegmentMember", [LOAN_CLASS]: "us-gaap:CommercialRealEstateMember" }), sign: -1 },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:CommercialPortfolioSegmentMember", [LOAN_CLASS]: "us-gaap:ConstructionLoansMember" }), sign: -1 },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:ConsumerPortfolioSegmentMember", [LOAN_CLASS]: "us-gaap:ResidentialMortgageMember" }), sign: -1 },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:ConsumerPortfolioSegmentMember", [LOAN_CLASS]: "tfc:HomeEquityLendingMember" }), sign: -1 },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:ConsumerPortfolioSegmentMember", [LOAN_CLASS]: "us-gaap:AutomobileLoanMember" }), sign: -1 },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:ConsumerPortfolioSegmentMember", [LOAN_CLASS]: "tfc:OtherConsumerLendingMember" }), sign: -1 },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:ConsumerPortfolioSegmentMember", [LOAN_CLASS]: "us-gaap:StudentLoanMember" }), sign: -1, optional: true },
      { ...read(RECOVERIES, { [SEGMENT]: "us-gaap:CreditCardReceivablesMember" }), sign: -1 },
    ],
    combine: "sum",
    mode: "fill",
    annualOnly: true,
    label: "Net charge-offs (total charge-offs less recoveries)",
    why: "Truist tags its total charge-offs but its recoveries only by class, so the net figure is the total less each class's recoveries. 10-K filed 2026-02-24 (0000092230-26-000030), the ACL roll-forward: total charge-offs 2,108m less recoveries 403m (commercial and industrial 98m, CRE 18m, construction 2m, residential mortgage 5m, home equity 16m, indirect auto 102m, other consumer 120m, credit card 42m) = net charge-offs 1,705m for 2025; 1,803m for 2024 and 1,595m for 2023, as the table states.",
  },

  // ── Intangibles without mortgage servicing rights ──────────────────────────
  {
    ticker: "USB",
    line: "sector:intangibleAssets",
    read: [read("us-gaap:IntangibleAssetsNetExcludingGoodwill"), { concept: "us-gaap:ServicingAssetAtFairValueAmount", sign: -1 }],
    combine: "sum",
    mode: "fill",
    label: "Other intangible assets: intangibles other than goodwill − mortgage servicing rights",
    why: "U.S. Bancorp's balance sheet line of other intangible assets includes its mortgage servicing rights, which tangible common equity does not take out. 10-K filed 2026-02-23 (0000036104-26-000011): 4,904m − mortgage servicing rights 3,159m = 1,745m (core deposit 1,319m and other 426m intangibles).",
  },

  {
    ticker: "C",
    line: "sector:intangibleAssets",
    read: [read("c:IntangibleAssetsExcludingMortgageServicingRights")],
    combine: "one",
    mode: "fill",
    label: "Other intangible assets, excluding mortgage servicing rights",
    why: "Citigroup's intangible assets other than goodwill (IntangibleAssetsNetExcludingGoodwill) include its mortgage servicing rights, which tangible common equity does not take out; it tags the rest under its own concept. 10-K filed 2026-02-20 (0000831001-26-000011): 3,525m at 31 December 2025 against 4,284m including 759m of MSRs (ServicingAssetAtFairValueAmount); 3,734m at 31 December 2024; 10-Q (0000831001-26-000056): 4,138m at 30 September 2026.",
  },

  // Huntington's balance sheet line holds its mortgage servicing rights with the other intangibles. Its notes tag the
  // other intangibles alone; where a filing does not (its 2025 10-Qs), the line less the mortgage servicing rights.
  {
    ticker: "HBAN",
    line: "sector:intangibleAssets",
    read: [read("us-gaap:FiniteLivedIntangibleAssetsNet")],
    combine: "one",
    mode: "fill",
    label: "Other intangible assets (core deposits and customer relationships), without servicing rights",
    why: "Huntington's balance sheet line 'Servicing rights and other intangible assets' (OtherIntangibleAssetsNet) includes its mortgage servicing rights, which tangible common equity does not take out. 10-K filed 2026-02-13 (0000049196-26-000015): 752m at 31 December 2025, of which mortgage servicing rights 593m and other intangibles 145m (FiniteLivedIntangibleAssetsNet: core deposits 138m, customer relationships 7m), the 6,142m − 5,997m of goodwill its own tangible common equity deducts; 10-Q filed 2026-10-27 (0000049196-26-000090): 866m of 1,728m at 30 September 2026.",
  },
  {
    ticker: "HBAN",
    line: "sector:intangibleAssets",
    read: [read("us-gaap:OtherIntangibleAssetsNet"), { ...read("us-gaap:ServicingAssetAtFairValueAmount", { "us-gaap:FinancialInstrumentAxis": "us-gaap:ResidentialMortgageMember" }), sign: -1 }],
    combine: "sum",
    mode: "fill",
    label: "Servicing rights and other intangible assets − mortgage servicing rights",
    why: "Huntington's 2025 10-Qs do not tag its other intangibles on their own, so for those quarters the balance sheet line less its residential mortgage servicing rights stands in; it keeps its few other servicing rights (at 31 December 2025, 752m − 593m = 159m against the 145m of other intangibles). 10-Q filed 2025-10-28 (0000049196-25-000079): 644m − 576m = 68m at 30 September 2025.",
  },

  {
    ticker: "NTRS",
    line: "sector:intangibleAssets",
    read: [read("us-gaap:FiniteLivedIntangibleAssetsNet", { "us-gaap:FiniteLivedIntangibleAssetsByMajorClassAxis": "us-gaap:OtherIntangibleAssetsMember" })],
    combine: "one",
    mode: "fill",
    label: "Other intangible assets (excluding capitalised software)",
    why: "Northern Trust tags its other intangible assets by class only. 10-K filed 2026 (0000073124-26-000016): 59.6m at 31 December 2025; 10-Q filed 2026-10-29 (0000073124-26-000066): 57.3m at 30 September 2026. Capitalised software (2,352m and 2,201m, ComputerSoftwareIntangibleAssetMember or SoftwareAndSoftwareDevelopmentCostsMember) is not deducted.",
  },

  // Synchrony's intangible assets, net, include its capitalised software, which its own tangible common equity deducts. From
  // 30 June 2026 it presents the software in premises and equipment instead, and its 10-Qs recast 31 December 2025 so;
  // the year-end keeps the line as the 10-K filed it, and every other period the line as its own filing shows it.
  {
    ticker: "SYF",
    line: "sector:intangibleAssets",
    read: [read("us-gaap:FiniteLivedIntangibleAssetsNet")],
    combine: "one",
    mode: "fill",
    annualOnly: true,
    label: "Intangible assets, net (capitalised software and other intangibles), as the 10-K presents them",
    why: "Synchrony's balance sheet line 'Intangible assets, net' is its capitalised software and other intangibles, all of which its own tangible common equity deducts. 10-K filed 2026-02-06 (0001601712-26-000006): 1,255m at 31 December 2025 (software 1,151m, other 104m), so tangible common equity 15,544m − 1,363m − 1,255m = 12,926m. Its 10-Qs from 30 June 2026 (0001601712-26-000033) move the software to premises and equipment and recast 31 December 2025 to 104m; the 10-K's figure is kept for the year-end.",
  },
  {
    ticker: "SYF",
    line: "sector:intangibleAssets",
    read: [read("us-gaap:FiniteLivedIntangibleAssetsNet")],
    combine: "one",
    mode: "fill",
    label: "Intangible assets, net, as the period's filing presents them",
    why: "Synchrony's quarters take the balance sheet's intangible assets, net, as each 10-Q shows them: with the capitalised software to 31 March 2026 (10-Q filed 2025-10-22, 0001601712-25-000259: 909m at 30 September 2025), without it from 30 June 2026, when it moved to premises and equipment (10-Q filed 2026-10-22, 0001601712-26-000043: 147m at 30 September 2026, with about 1.2bn of software, net, in premises).",
  },

  // ── Share counts of multi-class filers ─────────────────────────────────────
  // The count that matches the equity and the earnings to common: the classes that share in earnings, not those that
  // carry votes alone. Tagged by class only, so the SEC's company facts have no total.
  {
    ticker: "RKT",
    line: "sector:sharesOutstanding",
    unit: "shares",
    read: [read(SHARES, { [SHARE_CLASS]: "us-gaap:CommonClassAMember" }), read(SHARES, { [SHARE_CLASS]: "rkt:CommonClassLMember" })],
    combine: "sum",
    mode: "fill",
    label: "Common shares outstanding: Class A and Class L",
    why: "Rocket tags its share count by class only, so the company facts have none. 10-Q filed 2026-10-30 (0001628280-26-068434): Class A 1,912,084,674 + Class L 924,439,745 = 2,836,524,419 at 30 September 2026; 10-K filed 2026-03-02 (0001628280-26-013283): 969,277,991 + 1,848,879,455 at 31 December 2025. Class L (Dan Gilbert's former Class D, exchanged when the Up-C was collapsed in 2025) shares in earnings like Class A; at 31 December 2024 Class L is 0 and Class D (1,848,879,483, votes only) is left out.",
  },

  {
    ticker: "IBKR",
    line: "sector:sharesOutstanding",
    unit: "shares",
    read: [read(SHARES, { [SHARE_CLASS]: "us-gaap:CommonClassAMember" })],
    combine: "one",
    mode: "fill",
    label: "Class A common shares outstanding",
    why: "Interactive Brokers tags its share count by class only. 10-Q filed 2026-11-05 (0001381197-26-000163): 453,095,018 Class A at 30 September 2026; Class B (400 shares, IBG Holdings' voting share) is left out. IBG, Inc. owns 26.6% of IBG LLC (ibkr:OwnershipPercentage); the 73.4% held by IBG Holdings is a noncontrolling interest (17,036m), outside both its equity (6,215m) and its net income to common.",
  },

  {
    ticker: "HOOD",
    line: "sector:sharesOutstanding",
    unit: "shares",
    read: [
      read(SHARES, { [SHARE_CLASS]: "us-gaap:CommonClassAMember" }),
      read(SHARES, { [SHARE_CLASS]: "us-gaap:CommonClassBMember" }),
      { ...read(SHARES, { [SHARE_CLASS]: "us-gaap:CommonClassCMember" }), optional: true },
    ],
    combine: "sum",
    mode: "fill",
    label: "Common shares outstanding: Class A and Class B",
    why: "Robinhood tags its share count by class only; Class A and Class B share in earnings alike (EPS is tagged equal for both), Class C has none outstanding. 10-Q filed 2026-10-28 (0001783879-26-000167): 793m Class A + 108m Class B = 901m at 30 September 2026 (also tagged as the total under StatementEquityComponentsAxis = CommonStockMember); cover page 2026-10-21: 793,425,151 + 107,066,126.",
  },

  // ── Retailer share arrangements ────────────────────────────────────────────
  {
    ticker: "SYF",
    line: "sector:nonInterestIncome",
    read: [read("us-gaap:NoninterestIncome"), { concept: "syf:RetailerShareArrangements", sign: -1 }],
    combine: "sum",
    mode: "fill",
    label: "Other income less retailer share arrangements",
    why: "Synchrony pays its retail partners a share of the program's economics, a reduction of revenue it shows on its own line under its own concept between net interest income and the provision; left out, pre-tax income would not add up. 10-K filed 2026-02-06 (0001601712-26-000006): other income 520m − retailer share arrangements 4,005m = −3,485m, so that 18,466m − 3,485m − 5,225m − 5,135m = 4,621m, the pre-tax income it reports (its 9,236m after retailer share arrangements and the provision checks the parts).",
  },
];

// ── Requirements stated in the 10-K's text, not tagged ───────────────────────

/** A bank's required CET1 ratio as its 10-K states it in text or a table its XBRL does not tag, with the words quoted. */
export interface StatedRequirement {
  ticker: string;
  /** The date the requirement applies at (the 10-K's balance sheet date). */
  asOf: string;
  /** The required CET1 ratio: the 4.5% minimum + the stress capital buffer (or the 2.5% conservation buffer) + any G-SIB surcharge. */
  ratio: number;
  parts: { minimum: number; buffer: number; surcharge: number };
  form: "10-K";
  filed: string;
  accession: string;
  /** The filing's own words, as they appear in its text (whitespace collapsed). */
  quote: string;
}

/**
 * Required CET1 ratios the filings state but do not tag for the holding company (each tags at most the 4.5% minimum, or
 * the bank's ratio, or nothing): read from the 10-K's text, the quote checked against the filing. The bank spec uses
 * one where no requirement line is filed for the latest period at or after its date.
 */
export const STATED_CET1_REQUIREMENTS: StatedRequirement[] = [
  {
    ticker: "BNY",
    asOf: "2025-12-31",
    ratio: 0.085,
    parts: { minimum: 0.045, buffer: 0.025, surcharge: 0.015 },
    form: "10-K",
    filed: "2026-02-25",
    accession: "0001390777-26-000033",
    quote: 'Standardized Approach: CET1 ratio N/A (c) 8.5 % 11.9 % [...] The stress capital buffer ("SCB") requirement is 2.5% [...] The G-SIB surcharge applicable to BNY for 2025 was 1.5%.',
  },
  {
    ticker: "C",
    asOf: "2025-12-31",
    ratio: 0.116,
    parts: { minimum: 0.045, buffer: 0.036, surcharge: 0.035 },
    form: "10-K",
    filed: "2026-02-20",
    accession: "0000831001-26-000011",
    quote: "GSIB surcharge 3.5 % 3.5 % 3.5 % SCB 3.6 4.1 N/A [...] CET1 Capital ratio requirement 11.6 %",
  },
  {
    ticker: "COF",
    asOf: "2025-12-31",
    ratio: 0.09,
    parts: { minimum: 0.045, buffer: 0.045, surcharge: 0 },
    form: "10-K",
    filed: "2026-02-19",
    accession: "0000927628-26-000024",
    quote:
      "for CET1 capital, Tier 1 capital and total capital ratios under the stress capital buffer framework are 9.0%, 10.5% and 12.5%, respectively, for the period from October 1, 2025 through September 30, 2027",
  },
  {
    ticker: "KEY",
    asOf: "2025-12-31",
    ratio: 0.077,
    parts: { minimum: 0.045, buffer: 0.032, surcharge: 0 },
    form: "10-K",
    filed: "2026-02-23",
    accession: "0001628280-26-010546",
    quote: "Common Equity Tier 1 4.50 % 3.20 % 7.70 %",
  },
  {
    ticker: "NTRS",
    asOf: "2025-12-31",
    ratio: 0.07,
    parts: { minimum: 0.045, buffer: 0.025, surcharge: 0 },
    form: "10-K",
    filed: "2026-02-24",
    accession: "0000073124-26-000016",
    quote: "resulted in Northern Trust's stress capital buffer and effective Common Equity Tier 1 capital ratio minimum requirement remaining constant at 2.5% and 7.0%, respectively",
  },
  {
    ticker: "PNC",
    asOf: "2025-12-31",
    ratio: 0.07,
    parts: { minimum: 0.045, buffer: 0.025, surcharge: 0 },
    form: "10-K",
    filed: "2026-02-20",
    accession: "0000713676-26-000020",
    quote: "PNC's SCB for the four-quarter period beginning October 1, 2025 is 2.5%. [...] PNC and PNC Bank must maintain a CET1 capital ratio of at least 7.0%",
  },
  {
    ticker: "SYF",
    asOf: "2025-12-31",
    ratio: 0.07,
    parts: { minimum: 0.045, buffer: 0.025, surcharge: 0 },
    form: "10-K",
    filed: "2026-02-06",
    accession: "0001601712-26-000006",
    quote: "a common equity Tier 1 capital to risk-weighted assets ratio of at least 7% (the minimum of 4.5% plus a stress capital buffer of 2.5%)",
  },
  {
    ticker: "TFC",
    asOf: "2025-12-31",
    ratio: 0.07,
    parts: { minimum: 0.045, buffer: 0.025, surcharge: 0 },
    form: "10-K",
    filed: "2026-02-24",
    accession: "0000092230-26-000030",
    quote: "CET1 4.5 % NA 6.5 % 7.0 % [...] Reflects an SCB requirement of 2.5%",
  },
];

/** A deferred tax liability on goodwill and intangibles a filing states in its text but does not tag. */
export interface StatedDeferredTax {
  ticker: string;
  /** The balance sheet date it is at. */
  asOf: string;
  /** Deferred tax liability on tax-deductible goodwill and on intangible assets, dollars. */
  value: number;
  /** The company's own tangible common equity and ROTCE for the year ending then, as it states them, where it does. */
  ownTangibleCommonEquity: number | null;
  ownRotce: number | null;
  form: "10-K";
  filed: string;
  accession: string;
  /** The filing's own words on its definition, as they appear in its text (whitespace collapsed). */
  quote: string;
}

const BNY_DEFERRED_TAX = {
  ticker: "BNY",
  form: "10-K" as const,
  filed: "2026-02-25",
  accession: "0001390777-26-000033",
  quote: "Return on tangible common shareholders' equity and tangible book value per common share, both Non-GAAP measures, exclude goodwill and intangible assets, net of deferred tax liabilities.",
};

/**
 * Deferred tax on goodwill and intangibles that a bank's own tangible common equity adds back, stated in its 10-K's
 * reconciliation and not tagged: the bank spec shows the company's definition of TCE and ROTCE beside its own (which stays
 * the model's basis). BNY's annual report (exhibit 13 of the 10-K, "Book value and tangible book value per common share
 * reconciliation"): "Add: Deferred tax liability – tax deductible goodwill 1,227 1,221 1,205; Deferred tax liability –
 * intangible assets 662 665 657" at the 2025, 2024 and 2023 year ends, giving tangible common shareholders' equity of
 * 21,777m, 19,412m and 19,174m; ROTCE (on earnings before the amortisation of intangibles) 26.1%, 22.8% and 16.8%.
 */
export const STATED_DEFERRED_TAX: StatedDeferredTax[] = [
  { ...BNY_DEFERRED_TAX, asOf: "2023-12-31", value: 1_862e6, ownTangibleCommonEquity: 19_174e6, ownRotce: 0.168 },
  { ...BNY_DEFERRED_TAX, asOf: "2024-12-31", value: 1_886e6, ownTangibleCommonEquity: 19_412e6, ownRotce: 0.228 },
  { ...BNY_DEFERRED_TAX, asOf: "2025-12-31", value: 1_889e6, ownTangibleCommonEquity: 21_777e6, ownRotce: 0.261 },
];
