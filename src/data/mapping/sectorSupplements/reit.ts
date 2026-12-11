// =============================================================================
// THE REITS' CITED RULES
// Each names the filing, the concept, the dimension and why (owned by the reit data builder). Most supply a line the
// SEC's company facts leave out because the filer tags it with its own extension (spg:NetOperatingIncome) or only
// on a dimension (Public Storage's costs by product line, a partnership's unit count on the legal-entity axis).
// The rest add up a REIT's own lines where its income statement splits one figure (property operating costs) over
// several. Every figure is checked against the 10-K cited, its fiscal 2025 column, in millions.
// =============================================================================

import type { ConceptRead, SupplementRule } from "../supplements";
import { CONSOLIDATED_ENTITIES_AXIS, CONSOLIDATED_ENTITY_AXIS, forEntity } from "./entity";

/** The 10-K each rule was checked against: its filing date and accession number. */
const TEN_K: Record<string, string> = {
  AMT: "10-K filed 2026-02-24 (0001053507-26-000035)",
  ARE: "10-K filed 2026-01-26 (0001035443-26-000013)",
  BXP: "10-K filed 2026-02-27 (0001037540-26-000006)",
  CCI: "10-K filed 2026-02-23 (0001051470-26-000016)",
  CPT: "10-K filed 2026-02-12 (0001628280-26-007697)",
  DLR: "10-K filed 2026-02-13 (0001104659-26-015365)",
  DOC: "10-K filed 2026-02-03 (0001628280-26-005044)",
  EQIX: "10-K filed 2026-02-11 (0001101239-26-000032)",
  ESS: "10-K filed 2026-02-20 (0000920522-26-000003)",
  EXR: "10-K filed 2026-02-20 (0001289490-26-000011)",
  FRT: "10-K filed 2026-02-12 (0000034903-26-000017)",
  HST: "10-K filed 2026-02-25 (0001070750-26-000054)",
  INVH: "10-K filed 2026-02-19 (0001687229-26-000016)",
  IRM: "10-K filed 2026-02-12 (0001020569-26-000013)",
  KIM: "10-K filed 2026-02-20 (0001193125-26-060760)",
  MAA: "10-K filed 2026-02-06 (0001193125-26-041208)",
  O: "10-K filed 2026-02-25 (0000726728-26-000011)",
  PLD: "10-K filed 2026-02-13 (0001193125-26-051453)",
  PSA: "10-K filed 2026-02-12 (0001628280-26-007696)",
  REG: "10-K filed 2026-02-13 (0001193125-26-051668)",
  SBAC: "10-K filed 2026-02-27 (0001034054-26-000002)",
  SPG: "10-K filed 2026-02-25 (0001104659-26-019419)",
  UDR: "10-K filed 2026-02-17 (0000074208-26-000013)",
  VICI: "10-K filed 2026-02-25 (0001705696-26-000034)",
  // A reverse acquisition (providers/edgar/provider.ts, REVERSE_ACQUISITIONS): the history is AvalonBay's.
  VMRK: "AvalonBay's 10-K filed 2026-02-27 (0000915912-26-000004) and the company's 10-Q filed 2026-11-09 (0001193125-26-453735)",
  VTR: "10-K filed 2026-02-06 (0000740260-26-000006)",
  WELL: "10-K filed 2026-02-12 (0000766704-26-000010)",
  WY: "10-K filed 2026-02-13 (0001193125-26-051422)",
};

type Line =
  | "rentalRevenue"
  | "propertyOperatingCosts"
  | "netOperatingIncome"
  | "gainsOnSale"
  | "netIncomeToUnits"
  | "recurringCapex"
  | "straightLineRent"
  | "debtMaturingYear1"
  | "debtMaturingYear2"
  | "debtMaturingYear3"
  | "debtMaturingYear4"
  | "debtMaturingYear5"
  | "debtMaturingAfter"
  | "operatingPartnershipUnits"
  | "realEstateAtCost"
  | "realEstateDepreciation"
  | "dividendsDeclaredPerShare"
  | "preferredStock"
  | "incomeInvestments"
  | "sharesOutstanding"
  | "_unitsOwnership";

const read = (concept: string, dimensions?: Record<string, string>, extra: Partial<ConceptRead> = {}): ConceptRead => ({
  concept,
  ...(dimensions ? { dimensions } : {}),
  ...extra,
});

/** A rule for the base balance sheet's long-term debt, the REIT's debt lines added up (none is current apart). */
function debtRule(ticker: string, reads: ConceptRead[], mode: SupplementRule["mode"], label: string, why: string): SupplementRule {
  return { ticker, line: "longTermDebt", read: reads, combine: "sum", mode, label, why: `${why}: ${TEN_K[ticker]}.` };
}

/** A rule for one REIT's sector line, its reason ending with the 10-K that shows it. */
function rule(ticker: string, line: Line, reads: ConceptRead[], combine: SupplementRule["combine"], label: string, why: string): SupplementRule {
  return {
    ticker,
    line: `sector:${line}`,
    read: reads,
    combine,
    mode: "fill",
    label,
    why: `${why}: ${TEN_K[ticker]}.`,
    ...(line === "operatingPartnershipUnits" || line === "sharesOutstanding"
      ? { unit: "shares" as const }
      : line === "_unitsOwnership"
        ? { unit: "pure" as const }
        : line === "dividendsDeclaredPerShare"
          ? { unit: "USD/shares" as const }
          : {}),
  };
}

const PRODUCT = "srt:ProductOrServiceAxis";

/** Share counts a REIT tags only by class or as shares issued: the REIT line's, and (below) the base balance sheet's. */
const REIT_SHARE_COUNTS: SupplementRule[] = [
  rule("SPG", "sharesOutstanding", [
    read("us-gaap:CommonStockSharesOutstanding", { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassAMember" }),
    read("us-gaap:TreasuryStockCommonShares", undefined, { sign: -1 }),
    read("us-gaap:CommonStockSharesOutstanding", { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassBMember" }, { optional: true }),
  ], "sum", "Common shares outstanding: Class A issued less treasury, plus Class B",
    "Simon tags its share count only by class, and its Class A figure (343,060,687 at 2025-12-31) is the shares issued: less the treasury shares, plus 8,000 Class B, gives the count outstanding, which equals its general partner's units in the operating partnership (325,223,870 at 2025-12-31, as the latest 10-Q states the treasury shares)"),
  rule("PSA", "sharesOutstanding", [read("us-gaap:CommonStockSharesIssued")], "one", "Common shares issued and outstanding",
    "Public Storage holds no treasury shares (shares it buys back are retired), and tags its common share count only as shares issued (175,500,243 at 2025-12-31)"),
];

/** The six maturity lines' rules for a REIT, each year's reads from the function given. */
function maturityRules(
  ticker: string,
  reads: (year: 1 | 2 | 3 | 4 | 5 | "After") => ConceptRead[],
  combine: SupplementRule["combine"],
  label: string,
  why: string,
  options: { annualOnly?: boolean } = {},
): SupplementRule[] {
  const years = [1, 2, 3, 4, 5, "After"] as const;
  return years.map((year) => ({
    ...rule(ticker, year === "After" ? "debtMaturingAfter" : (`debtMaturingYear${year}` as Line), reads(year), combine, `${label}, ${year === "After" ? "after five years" : `year ${year}`}`, why),
    ...(options.annualOnly ? { annualOnly: true } : {}),
  }));
}

export const REIT_SUPPLEMENTS: SupplementRule[] = [
  // ── Net operating income, where the filing tags its own ──────────────────────────────────────────────────────
  rule("SPG", "netOperatingIncome", [read("spg:NetOperatingIncome")], "one", "Net operating income (the company's own figure)",
    "Simon tags its consolidated net operating income with its own extension, 4,914.7m: total revenue 6,364.5m less property costs 1,450.1m"),
  rule("VTR", "netOperatingIncome", [read("vtr:NetOperatingIncome")], "one", "Net operating income (the company's own figure)",
    "Ventas tags its consolidated net operating income with its own extension, 2,393.1m"),
  rule("WELL", "netOperatingIncome", [read("well:NetOperatingIncome")], "one", "Net operating income (the company's own figure)",
    "Welltower tags its consolidated net operating income with its own extension, 4,350.0m: total revenues 10,838.0m less property operating expenses 6,488.1m"),

  // ── Rental revenue, where the rent is an extension tag or the costs cover more than the rent ──────────────────
  rule("PLD", "rentalRevenue", [read("pld:RentalRevenue")], "one", "Rental revenues",
    "Prologis tags its rental revenues (8,158.9m) with its own extension; its total revenue also carries strategic capital and development management fees, which its rental expenses do not cover"),
  rule("CCI", "rentalRevenue", [read("cci:Siterentalrevenues")], "one", "Site rental revenues",
    "Crown Castle tags its site rental revenues (4,049m) with its own extension; its total (4,264m) also carries services revenue, which its site rental costs do not cover"),
  rule("AMT", "rentalRevenue", [read("us-gaap:Revenues", { [PRODUCT]: "amt:PropertyRevenueMember" })], "one", "Property revenue",
    "American Tower tags its property revenue (10,305.0m, against services 339.6m) only on the product axis; its property costs of operations (2,574.1m) are for this revenue"),
  rule("ARE", "rentalRevenue", [
    read("us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax", { [PRODUCT]: "are:IncomeFromRentalsMember" }),
    read("us-gaap:RevenueFromContractWithCustomerIncludingAssessedTax", { [PRODUCT]: "are:IncomefromrentalsMember" }),
  ], "first", "Income from rentals",
    "Alexandria tags its income from rentals (2,945.2m, against other income 81.4m) only on the product axis, under one of two spellings of its member"),
  rule("IRM", "rentalRevenue", [read("us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax", { [PRODUCT]: "irm:StorageRentalMember" })], "one", "Storage rental revenue",
    "Iron Mountain's revenue is storage rental (4,052.5m, records storage and data centre leases) and service (2,849.2m); NOI is built on the storage rental alone, less the facilities costs its 10-K tables (src/data/sector/text/reit-lines.json), since its cost of sales also covers the services"),
  rule("DOC", "rentalRevenue", [read("us-gaap:OperatingLeaseLeaseIncome"), read("us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax")], "sum",
    "Rental and related revenues plus resident fees and services",
    "Healthpeak's operating costs (1,129.1m) cover its senior housing operations as well as its leased properties, so the revenue they are set against is rental (2,156.7m) plus resident fees and services (604.0m)"),
  rule("VTR", "rentalRevenue", [read("us-gaap:Revenues")], "one", "Total revenues",
    "Ventas's property operating costs cover its senior housing operations as well as its leased properties; its net operating income is total revenues (5,834.0m) less those costs"),
  rule("WELL", "rentalRevenue", [read("us-gaap:Revenues")], "one", "Total revenues",
    "Welltower's property operating expenses (6,488.1m) cover its senior housing operations (resident fees 8,453.0m) as well as its rental income (1,967.9m); its net operating income is total revenues less those expenses"),

  // ── Property operating costs, where the income statement splits them over several lines ───────────────────────
  rule("SPG", "propertyOperatingCosts", [
    read("us-gaap:DirectCostsOfLeasedAndRentedPropertyOrEquipment"),
    read("us-gaap:RealEstateTaxExpense"),
    read("us-gaap:CostOfPropertyRepairsAndMaintenance"),
    read("us-gaap:MarketingAndAdvertisingExpense"),
    read("us-gaap:OtherCostAndExpenseOperating"),
  ], "sum", "Property operating, real estate taxes, repairs and maintenance, advertising and promotion, other",
    "Simon's property costs are five lines of its income statement: property operating 581.0m, real estate taxes 451.1m, repairs and maintenance 119.9m, advertising and promotion 155.8m, other 142.2m; 1,450.1m"),
  rule("CPT", "propertyOperatingCosts", [read("us-gaap:DirectCostsOfLeasedAndRentedPropertyOrEquipment"), read("us-gaap:RealEstateTaxExpense")], "sum",
    "Property operating and maintenance plus real estate taxes",
    "Camden's total property expenses are property operating and maintenance (369.9m) plus real estate taxes (196.8m), 566.7m. Its 10-K tags the total as cost of goods and services sold, but its 10-Qs tag only the two lines, so the total alone left the quarters and the twelve months with operating and maintenance only (the taxes, about 49m a quarter, missing); the two lines are tagged in every 10-K and 10-Q"),
  rule("DLR", "propertyOperatingCosts", [read("us-gaap:OperatingLeaseExpense"), read("us-gaap:RealEstateTaxesAndInsurance")], "sum",
    "Rental property operating and maintenance plus property taxes and insurance",
    "Digital Realty tags its rental property operating and maintenance (2,507.0m) as operating lease expense, apart from property taxes and insurance (219.7m)"),
  rule("ESS", "propertyOperatingCosts", [read("ess:CostOfOtherPropertyOperatingExpenseAndRealEstateTaxes")], "one", "Property operating expenses and real estate taxes",
    "Essex tags its property operating expenses including real estate taxes (559.0m: 353.4m plus 205.6m) with its own extension"),
  rule("FRT", "propertyOperatingCosts", [read("us-gaap:OtherCostAndExpenseOperating"), read("us-gaap:RealEstateTaxExpense")], "sum",
    "Rental expenses plus real estate taxes", "Federal Realty's property costs are rental expenses (267.4m) and real estate taxes (151.4m)"),
  rule("HST", "propertyOperatingCosts", [
    read("us-gaap:CostOfGoodsAndServicesSold", { [PRODUCT]: "us-gaap:OccupancyMember" }),
    read("us-gaap:CostOfGoodsAndServicesSold", { [PRODUCT]: "us-gaap:FoodAndBeverageMember" }),
    read("us-gaap:CostOfGoodsAndServicesSold", { [PRODUCT]: "us-gaap:HotelOtherMember" }),
    read("us-gaap:CostOfGoodsAndServicesSold", { [PRODUCT]: "us-gaap:ManagementServiceMember" }),
    read("us-gaap:CostOfGoodsAndServicesSold", { [PRODUCT]: "hst:OtherPropertyLevelExpensesMember" }),
    read("us-gaap:CostOfGoodsAndServicesSold", { [PRODUCT]: "us-gaap:ProductAndServiceOtherMember" }, { optional: true }),
  ], "sum", "Hotel operating costs: rooms, food and beverage, other departmental, management fees, other property-level",
    "Host tags its hotel operating costs only by product line: rooms 906m, food and beverage 1,224m, other departmental and support 1,466m, management fees 262m, other property-level 426m, other 80m; 4,364m"),
  rule("KIM", "propertyOperatingCosts", [read("kim:OperatingExpensesRent"), read("us-gaap:RealEstateTaxExpense"), read("us-gaap:OtherCostAndExpenseOperating")], "sum",
    "Rent, real estate taxes and operating and maintenance", "Kimco's property costs are rent (16.8m), real estate taxes (277.5m) and operating and maintenance (368.1m)"),
  rule("MAA", "propertyOperatingCosts", [
    read("maa:OperatingCostsAndExpensesExcludingDepreciationAndAmortizationAndRealEstateTaxesAndInsurance"),
    read("us-gaap:RealEstateTaxesAndInsurance"),
  ], "sum", "Property operating expenses (before depreciation) plus real estate taxes and insurance",
    "MAA's property operating expenses (maa:PropertyOperatingExpenses, 1,460.1m) include depreciation; the costs before it are operating 518.9m plus real estate taxes and insurance 318.9m"),
  rule("PSA", "propertyOperatingCosts", [
    read("us-gaap:DirectCostsOfLeasedAndRentedPropertyOrEquipment", { [PRODUCT]: "psa:SelfStorageOperationsMember" }),
    read("us-gaap:OtherCostOfOperatingRevenue", { [PRODUCT]: "psa:AncillaryOperationsMember" }),
  ], "sum", "Cost of operations: self-storage plus ancillary",
    "Public Storage tags its cost of operations only by product line: self-storage 1,177.0m and ancillary 132.9m"),
  rule("REG", "propertyOperatingCosts", [read("us-gaap:OperatingCostsAndExpenses"), read("us-gaap:RealEstateTaxExpense")], "sum",
    "Operating and maintenance plus real estate taxes", "Regency's property costs are operating and maintenance (264.9m) and real estate taxes (192.3m)"),
  rule("SBAC", "propertyOperatingCosts", [read("sbac:CostOfGoodsSoldDirectOperatingLease")], "one", "Cost of site leasing",
    "SBA tags its cost of site leasing (492.0m, before depreciation) with its own extension"),
  rule("UDR", "propertyOperatingCosts", [read("us-gaap:DirectCostsOfLeasedAndRentedPropertyOrEquipment"), read("us-gaap:RealEstateTaxesAndInsurance")], "sum",
    "Property operating and maintenance plus real estate taxes and insurance", "UDR's property costs are operating and maintenance (305.0m) and real estate taxes and insurance (233.8m)"),
  // Vivmark's history is AvalonBay's (a reverse acquisition). AvalonBay's operating expenses carry its indirect property
  // management costs, which the company's own statements since the merger show on a line apart, below NOI.
  rule("VMRK", "propertyOperatingCosts", [
    read("us-gaap:CostOfOtherPropertyOperatingExpense"),
    read("us-gaap:RealEstateTaxExpense"),
    read("avb:IndirectOperatingExpensesNetOfCorporateIncome", undefined, { sign: -1, optional: true }),
  ], "sum", "Operating expenses excluding property taxes, plus property taxes, less indirect (property management) costs",
    "The company's property costs are its operating expenses excluding property taxes and its property taxes; property management is a line of its own (third quarter of 2026: 245.3m + 147.5m, management 56.3m apart; NOI 800.8m as the 10-Q tags it). AvalonBay, whose history the company's is, put its indirect operating expenses net of corporate income inside operating expenses (fiscal 2025: 778.2m, of which 147.5m indirect, + 342.7m property taxes), so they are taken off: 973.4m"),
  rule("VICI", "propertyOperatingCosts", [read("us-gaap:OtherExpenses"), read("us-gaap:CostOfGoodsAndServicesSold", undefined, { optional: true })], "sum",
    "Other expenses (property taxes and ground rent paid for tenants) plus golf operations",
    "VICI's property-level costs are other expenses (77.5m) and its golf courses' costs (26.7m)"),
  // VICI's revenue carries income its leases accrue above the cash they pay (sales-type lease accretion, straight-line
  // rent): the cash flow statement takes it off as one line, which stands for straight-line rent here.
  rule("VICI", "straightLineRent", [read("vici:NonCashLeasingAndFinancingAdjustments")], "one", "Non-cash leasing and financing adjustments",
    "VICI's cash flow statement takes its non-cash leasing and financing adjustments (523.9m) off net income: income from sales-type leases and lease financing receivables recognised above the rent paid, tagged with its own extension in every 10-K and 10-Q"),
  rule("DOC", "propertyOperatingCosts", [read("us-gaap:OperatingCostsAndExpenses")], "one", "Operating costs",
    "Healthpeak's property costs are one line, operating costs (1,129.1m), tagged as operating costs and expenses"),
  rule("EQIX", "propertyOperatingCosts", [read("eqix:SegmentCostOfRevenue")], "one", "Cost of revenues before depreciation",
    "Equinix's cost of revenues (4,508m) includes depreciation; it tags the cost before depreciation and stock compensation (2,959m) with its own extension"),

  // ── Real estate depreciation, where the filing separates it from the rest of depreciation and amortization ─────
  rule("UDR", "realEstateDepreciation", [read("us-gaap:DepreciationNonproduction")], "one", "Real estate depreciation and amortization",
    "UDR tags the depreciation and amortization of its real estate (654.1m in 2025, 676.1m in 2024, 676.4m in 2023) apart from its other depreciation and amortization (25.9m in 2025), which its total (680.0m) also holds; for 2023 and 2024 the company facts' DepreciationAndAmortization is a small part (15.4m, 19.4m)"),
  rule("INVH", "realEstateDepreciation", [read("us-gaap:Depreciation", { "us-gaap:PropertyPlantAndEquipmentByTypeAxis": "invh:ComponentsOfPropertiesMember" })], "one",
    "Depreciation of its homes and their components",
    "Invitation Homes tags its depreciation by type: its homes and their components (728.7m in 2025) and its fixed assets (corporate, 18.3m), which its total (746.9m) adds up"),
  rule("EQIX", "realEstateDepreciation", [read("us-gaap:DepreciationDepletionAndAmortization"), read("us-gaap:AmortizationOfIntangibleAssets", undefined, { sign: -1 })], "sum",
    "Depreciation and amortization less the amortization of intangible assets",
    "Equinix's depreciation and amortization (2,050m in 2025) holds the amortization of its acquired intangibles, mostly customer relationships (200m), which is not real estate's; the rest (1,850m) still holds the depreciation of equipment its own FFO reconciliation treats as non-real estate (568m, untagged): its real estate depreciation is 1,282m"),
  rule("IRM", "realEstateDepreciation", [
    read("us-gaap:Depreciation"),
    read("us-gaap:AmortizationOfIntangibleAssets", { "us-gaap:FiniteLivedIntangibleAssetsByMajorClassAxis": "irm:LeasesAcquiredInPlaceandTenantRelationshipsMember" }, { optional: true }),
  ], "sum", "Depreciation plus the amortization of acquired leases",
    "Iron Mountain's depreciation and amortization (1,024.4m in 2025) holds the amortization of its customer relationships, commissions and withdrawal fees, which is not real estate's; its depreciation (730.9m) and the amortization of its acquired data centre leases (7.4m) remain. Its own FFO (Nareit) adds back less, its real estate depreciation alone (421.6m, untagged), as the depreciation of its racking and IT equipment stays in"),

  // ── Gains on sale, where the filing tags them with its own extension ──────────────────────────────────────────
  rule("PLD", "gainsOnSale", [read("pld:GainsOnOtherDispositionsOfInvestmentsInRealEstateNet")], "one", "Gains on other dispositions of investments in real estate",
    "Prologis tags its gains on dispositions of operating properties (685.8m) with its own extension. Its gains on development properties and land (257.7m) it keeps in Nareit FFO, as its own reconciliation does"),
  rule("FRT", "gainsOnSale", [read("frt:GainOnSaleOfRealEstate")], "one", "Gain on sale of real estate", "Federal Realty tags its gain on sale of real estate (150.1m) with its own extension"),
  rule("KIM", "gainsOnSale", [read("kim:GainOnSaleTransferOfOperatingProperties")], "one", "Gain on sale of properties",
    "Kimco tags its gain on sale of operating properties (62.7m) with its own extension"),
  rule("SPG", "gainsOnSale", [read("spg:AcquisitionOfControllingInterestSaleOrDisposalOfOrRecoveryOnAssetsAndInterestsInUnconsolidatedEntitiesGainOrLossAndImpairmentNet")], "one",
    "Gain on acquisition of controlling interest, sale or disposal of assets and interests in unconsolidated entities, and impairment, net",
    "Simon tags its gains on disposals and on taking control of joint ventures, net of impairments (2,887.5m), with its own extension; Nareit FFO leaves out both"),
  rule("VTR", "gainsOnSale", [read("vtr:GainLossOnDispositionOfRealEstate")], "one", "Gain on real estate dispositions", "Ventas tags its gain on real estate dispositions (38.6m) with its own extension"),
  rule("WELL", "gainsOnSale", [read("well:GainLossOnDispositionOfRealEstateAndAssetAcquisitionsNet")], "one", "Gain on real estate dispositions and acquisitions of controlling interests",
    "Welltower tags its gain on real estate dispositions and acquisitions of controlling interests (1,449.0m) with its own extension; Nareit FFO leaves out both"),
  rule("WY", "gainsOnSale", [read("us-gaap:GainLossOnSaleOfProperty")], "one", "Gain on sale of timberlands",
    "Weyerhaeuser's real estate is its timberlands: its income statement's \"Gain on sale of timberlands\" (266m in 2025, none in 2024, 84m in 2023) is tagged GainLossOnSaleOfProperty. The company facts' gain (GainLossOnDispositionOfAssets, 29m in 2025) is on a lumber mill it sold, which Nareit FFO would keep"),
  rule("EXR", "gainsOnSale", [read("exr:GainsLossesOnRealEstateTransactionsNetOfImpairmentOfRealEstate")], "one", "Gain (loss) on real estate transactions, net of impairment",
    "Extra Space tags its loss on real estate transactions net of impairment (−76.3m) with its own extension; Nareit FFO adds back both, so the impairment is in this figure, not the impairments line"),

  // ── The operating partnership units' share of net income, where the filing tags it with its own extension ────
  rule("EXR", "netIncomeToUnits", [read("exr:MinorityInterestInNetIncomeLossOperatingPartnershipsAndOther")], "one", "Net income allocated to operating partnership and other noncontrolling interests",
    "Extra Space tags the net income allocated to its operating partnership's other unitholders and other noncontrolling interests (45.6m) with its own extension"),

  // ── Recurring capital expenditure ─────────────────────────────────────────────────────────────────────────────
  rule("O", "recurringCapex", [read("o:RecurringCapitalExpendituresRealEstateImprovements", { "us-gaap:PropertyPlantAndEquipmentByTypeAxis": "o:RealEstateInvestmentsInExistingPropertiesMember" })],
    "one", "Recurring capital expenditures", "Realty Income tags its recurring capital expenditures on existing properties (0.3m; its tenants pay for upkeep under net leases) on the asset-type axis"),

  // ── Operating partnership units held by others: a count ───────────────────────────────────────────────────────
  rule("DLR", "operatingPartnershipUnits", [read("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding")], "one", "Operating partnership units held by limited partners",
    "Digital Realty tags the common and incentive units of its operating partnership held by limited partners (6,189,000: third parties 4,045,000, employees and directors 2,144,000) without a dimension"),
  rule("INVH", "operatingPartnershipUnits", [read("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding")], "one", "Operating partnership units held by limited partners",
    "Invitation Homes tags the units of its operating partnership held by limited partners (2,099,937) without a dimension"),
  rule("REG", "operatingPartnershipUnits", [read("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding")], "one", "Operating partnership units held by limited partners",
    "Regency tags the units of its operating partnership held by limited partners (3,838,000) without a dimension; the general partner holds 182,902,000, its share count"),
  rule("EXR", "operatingPartnershipUnits", [read("us-gaap:PreferredUnitsOutstanding")], "one", "Operating partnership common units held by others",
    "Extra Space tags its operating partnership's common units held by others (9,432,990, about 4.4% of the partnership, as its noncontrolling interest note says) as PreferredUnitsOutstanding without a dimension; its preferred units carry a series member"),
  rule("VICI", "operatingPartnershipUnits", [
    forEntity("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", "vici:VICIPropertiesLPMember"),
    read("us-gaap:CommonStockSharesOutstanding", undefined, { sign: -1 }),
  ], "sum", "VICI Properties OP units held by others: the partnership's units less the REIT's shares",
    "VICI tags the units of VICI Properties OP (1,081,042,744) on the legal-entity axis, one for each of its own shares (1,068,811,371) plus those held by others: 12,231,373, the 1.1% its noncontrolling interest note gives"),
  rule("WELL", "_unitsOwnership", [
    read("us-gaap:MinorityInterestOwnershipPercentageByNoncontrollingOwners", { "srt:OwnershipAxis": "well:WelltowerOPIncMember", [CONSOLIDATED_ENTITY_AXIS]: "well:OtherInvestorsMember" }),
  ], "one", "Share of Welltower OP held by other investors",
    "Welltower tags no count of the Welltower OP units others hold, only their share of the partnership (1.6%; its 10-K gives its own as 98.378%), from which the count is worked out"),
  rule("SPG", "operatingPartnershipUnits", [forEntity("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", "spg:SimonPropertyGroupLimitedPartnershipMember")], "one",
    "Operating partnership units held by limited partners", "Simon tags the units of its operating partnership held by limited partners (55,689,714) on the legal-entity axis"),
  rule("BXP", "operatingPartnershipUnits", [
    forEntity("bxp:NoncontrollingInterestRedeemablePartnershipUnitsCommonUnitsSharesOutstanding", "bxp:BostonPropertiesLimitedPartnershipMember"),
    forEntity("bxp:NoncontrollingInterestRedeemablePartnershipUnitsCommonUnitsLongTermIncentiveUnitsAtRedemptionValueSharesOutstanding", "bxp:BostonPropertiesLimitedPartnershipMember"),
  ], "sum", "Operating partnership common units and LTIP units held by others",
    "BXP tags the common units (15,590,009) and LTIP units (2,662,140) of its operating partnership held by others with its own extensions on the legal-entity axis. Its LimitedPartnersCapitalAccountUnitsOutstanding without a dimension (156.8m) is the REIT's own holding"),
  rule("MAA", "operatingPartnershipUnits", [read("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding")], "one", "Operating partnership units held by limited partners",
    "MAA tags the units of its operating partnership held by limited partners (2,941,839) without a dimension; its general partner holds the rest (116,878,077, its share count)"),
  rule("ESS", "operatingPartnershipUnits", [forEntity("ess:OperatingPartnershipUnitsOutstanding", "ess:EssexPortfolioL.P.Member")], "one",
    "Operating partnership units held by others", "Essex tags the units of its operating partnership held by others (2,250,339) with its own extension on the legal-entity axis"),
  rule("KIM", "operatingPartnershipUnits", [forEntity("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", "kim:KimcoRealtyOpLlcMember")], "one",
    "Operating company units held by others", "Kimco tags the units of Kimco Realty OP held by others (1,444,722) on the legal-entity axis"),
  rule("PLD", "operatingPartnershipUnits", [
    read("us-gaap:PartnersCapitalAccountUnits", {
      [CONSOLIDATED_ENTITIES_AXIS]: "srt:PartnershipInterestMember",
      "us-gaap:PartnerCapitalComponentsAxis": "pld:CommonCapitalMember",
      "us-gaap:PartnerTypeOfPartnersCapitalAccountAxis": "us-gaap:LimitedPartnerMember",
    }),
    read("us-gaap:PartnersCapitalAccountUnits", {
      [CONSOLIDATED_ENTITIES_AXIS]: "srt:PartnershipInterestMember",
      "us-gaap:PartnerCapitalComponentsAxis": "pld:ClassACapitalMember",
      "us-gaap:PartnerTypeOfPartnersCapitalAccountAxis": "us-gaap:LimitedPartnerMember",
    }, { optional: true }),
  ], "sum", "Operating partnership common and Class A units held by limited partners",
    "Prologis tags the common units of its operating partnership held by limited partners (21,758,000) and Class A units (0) on the partner axes; the general partner holds 929,153,000"),
  rule("UDR", "operatingPartnershipUnits", [
    read("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", { "srt:OwnershipAxis": "udr:UnitedDominionRealityLPMember", [CONSOLIDATED_ENTITY_AXIS]: "udr:NonAffiliatedPartnersMember" }),
    read("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", { "srt:OwnershipAxis": "udr:UDRLighthouseDownREITL.P.Member", [CONSOLIDATED_ENTITY_AXIS]: "udr:NonAffiliatedPartnersMember" }, { optional: true }),
  ], "sum", "Operating partnership and DownREIT units held by others",
    "UDR tags the units held by non-affiliated partners in its operating partnership (13.5m) and its DownREIT partnership (9.1m) on the ownership and legal-entity axes"),
  rule("VTR", "operatingPartnershipUnits", [
    read("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", {
      "us-gaap:CapitalUnitsByClassAxis": "us-gaap:CapitalUnitClassAMember",
      "us-gaap:PartnerTypeOfPartnersCapitalAccountAxis": "us-gaap:LimitedPartnerMember",
      [CONSOLIDATED_ENTITY_AXIS]: "vtr:NhppmblpMember",
    }),
  ], "one", "Partnership units held by limited partners", "Ventas tags the Class A units of its NHP/PMB partnership held by limited partners (3.7m), exchangeable for its shares, on the legal-entity axis"),
  rule("CPT", "operatingPartnershipUnits", [
    forEntity("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", "cpt:CamdenOperatingLPMember"),
    forEntity("us-gaap:LimitedPartnersCapitalAccountUnitsOutstanding", "cpt:CamdenSummitPartnershipLPMember"),
  ], "sum", "Operating partnership units held by others", "Camden tags the units of its two operating partnerships held by others (0.7m and 0.9m) on the legal-entity axis"),
  rule("FRT", "operatingPartnershipUnits", [read("us-gaap:PartnersCapitalAccountUnits", { "frt:ConvertibleUnitTypeAxis": "frt:DownREITOPUnitsMember" })], "one",
    "DownREIT operating partnership units held by others", "Federal Realty tags its DownREIT operating partnership units held by others (526,915) on its own axis"),
  rule("O", "operatingPartnershipUnits", [read("us-gaap:OtherOwnershipInterestsUnitsOutstanding", { [CONSOLIDATED_ENTITIES_AXIS]: "o:RealtyIncomeLPMember" })], "one",
    "Realty Income, L.P. units held by others", "Realty Income tags the units of Realty Income, L.P. held by others (2,681,808) on the consolidated-entities axis"),
  rule("HST", "operatingPartnershipUnits", [
    read("us-gaap:UnitsOfPartnershipInterestAmount", {
      [CONSOLIDATED_ENTITIES_AXIS]: "hst:HostHotelsResortsLimitedPartnershipSubsidiariesMember",
      "us-gaap:PartnerCapitalComponentsAxis": "hst:RedeemableNonControllingInterestsMember",
    }),
  ], "one", "Operating partnership units held by others", "Host tags the units of Host L.P. held by others (9.4m, redeemable non-controlling interests) on the partner-capital axis"),
  rule("DOC", "operatingPartnershipUnits", [read("peak:DownREITUnitsOutstanding")], "one", "DownREIT units held by others",
    "Healthpeak tags the DownREIT units held by others (11.0m) with its own extension"),
  rule("PSA", "operatingPartnershipUnits", [read("psa:ConvertiblePartnershipUnits")], "one", "Convertible partnership units held by others",
    "Public Storage tags the convertible units of its partnerships held by others (470,398) with its own extension"),
  rule("VMRK", "_unitsOwnership", [
    read("us-gaap:MinorityInterestOwnershipPercentageByNoncontrollingOwners", { "srt:OwnershipAxis": "vmrk:LimitedPartnersMember" }),
  ], "one", "Share of ERP Operating Limited Partnership held by limited partners",
    "The company tags no count of the ERP OP units limited partners hold, only their share of the partnership (1.3% at 2026-09-30; its own, 98.7%), from which the count is worked out. AvalonBay, whose history the company's is, had no operating partnership"),

  // ── Dividends per share, where the filing tags them only by dividend ─────────────────────────────────────────
  {
    ...rule("SBAC", "dividendsDeclaredPerShare", ["Q1", "Q2", "Q3", "Q4"].map((quarter) => read("us-gaap:CommonStockDividendsPerShareCashPaid", { "us-gaap:DividendsAxis": `sbac:O2025${quarter}DividendsMember` })),
      "sum", "Dividends per share: the four of 2025",
      "SBA tags its dividends per share only by dividend, on the dividends axis: four of $1.11 in fiscal 2025, $4.44 for the year"),
    annualOnly: true,
  },

  // ── Debt, where the company facts carry no total or a part of it ──────────────────────────────────────────────
  debtRule("DLR", [
    read("us-gaap:LineOfCredit", undefined, { optional: true }),
    read("us-gaap:UnsecuredDebt", undefined, { optional: true }),
    read("us-gaap:SeniorNotes"),
    read("us-gaap:SecuredDebt", undefined, { optional: true }),
  ], "fill", "Credit facilities, unsecured term loans, unsecured senior notes, secured and other debt",
    "Digital Realty's balance sheet states its debt in four lines and no total: global revolving credit facilities 899.1m, unsecured term loans 439.5m, unsecured senior notes 16,194.4m, secured and other debt 869.1m"),
  debtRule("ESS", [
    read("us-gaap:UnsecuredDebt"),
    read("us-gaap:SecuredDebt"),
    read("ess:LinesOfCreditAndCommercialPaper", undefined, { optional: true }),
  ], "replace", "Unsecured debt, mortgage notes payable, lines of credit and commercial paper",
    "Essex's balance sheet states its debt in three lines and no total: unsecured debt 6,015.9m, mortgage notes payable 784.3m, lines of credit and commercial paper 0. The company facts carry, for some years, a part of it only (639m at 2021-12-31)"),
  debtRule("EXR", [
    read("us-gaap:OtherNotesPayable"),
    read("us-gaap:UnsecuredDebt", undefined, { optional: true }),
    read("us-gaap:SeniorNotes"),
    read("us-gaap:LineOfCredit", undefined, { optional: true }),
  ], "fill", "Secured notes, unsecured term loans, unsecured senior notes, lines of credit and commercial paper",
    "Extra Space's balance sheet states its debt in four lines and no total: secured notes payable 1,079.6m, unsecured term loans 1,494.7m, unsecured senior notes 9,432.4m, revolving lines of credit and commercial paper 1,224.0m"),
  debtRule("HST", [read("us-gaap:DebtAndCapitalLeaseObligations")], "replace", "Total debt",
    "Host's balance sheet total debt (5,077m: senior notes 3,986m, credit facility 996m, mortgage and other 95m) is tagged DebtAndCapitalLeaseObligations; its LongTermDebt (1,274m) is a part of it"),
  debtRule("BXP", [
    read("us-gaap:SecuredDebt"),
    read("us-gaap:SeniorNotes"),
    read("us-gaap:ConvertibleDebt", undefined, { optional: true }),
    read("us-gaap:OtherBorrowings", undefined, { optional: true }),
    read("us-gaap:LineOfCredit", undefined, { optional: true }),
  ], "replace", "Mortgage notes, unsecured senior notes, exchangeable notes, term loans, line of credit (commercial paper apart)",
    "BXP's balance sheet states its debt in five lines and no total: mortgage notes payable 4,280.1m, unsecured senior notes 9,806.1m, unsecured exchangeable senior notes 976.3m, unsecured term loans 797.1m, line of credit 0, besides its commercial paper (750m), which the company facts carry as short-term debt"),
  debtRule("FRT", [read("us-gaap:SecuredDebt"), read("us-gaap:NotesPayable"), read("us-gaap:UnsecuredDebt")], "replace",
    "Mortgages payable, notes payable, senior notes and debentures",
    "Federal Realty's balance sheet states its debt in three lines: mortgages payable 521.8m, notes payable 1,057.3m, senior notes and debentures 3,364.0m (4,943.1m). Its 10-Qs tag no total, so the company facts' figure for them is the notes payable alone"),
  // Commercial paper the company facts carry as short-term debt is taken off here, so the total is the balance sheet's
  // once; where a filing does not tag it, the rule gives nothing for the period and the company facts stand.
  debtRule("O", [
    read("us-gaap:NotesPayable"),
    read("us-gaap:LoansPayable", undefined, { optional: true }),
    read("us-gaap:SecuredDebt", undefined, { optional: true }),
    read("o:RevolvingCreditFacilityAndCommercialPaper"),
    read("us-gaap:CommercialPaper", undefined, { sign: -1 }),
  ], "replace", "Notes payable, term loans, mortgages payable, revolving credit facility and commercial paper (commercial paper apart)",
    "Realty Income's balance sheet states its debt in four lines and no total: notes payable 25,031.9m, term loans 1,701.6m, mortgages payable 37.8m, revolving credit facility and commercial paper 2,023.4m (28,794.7m). The company facts' long-term debt is the notes alone; their short-term debt is the commercial paper (516.8m), which is inside the revolving line"),
  debtRule("KIM", [read("us-gaap:NotesPayable"), read("us-gaap:SecuredDebt")], "replace", "Notes payable and mortgages payable",
    "Kimco's balance sheet states its debt in two lines: notes payable 7,718.7m and mortgages payable 467.2m (8,185.9m). The company facts' long-term debt is the notes alone"),
  debtRule("EQIX", [read("us-gaap:SeniorLongTermNotes"), read("us-gaap:LongTermLoansPayable")], "replace", "Senior notes and mortgage and loans payable, less their current portions",
    "Equinix's balance sheet states its long-term debt in two lines, senior notes 16,910m and mortgage and loans payable 686m, besides their current portions (1,316m), which the company facts carry as short-term debt: 18,912m in all. Its finance lease liabilities (2,355m) are left out, as for every REIT: they are lease obligations, not borrowings"),
  debtRule("VMRK", [
    read("us-gaap:LongTermDebt"),
    read("us-gaap:CommercialPaper", undefined, { sign: -1, optional: true }),
  ], "replace", "Total debt (mortgage notes, unsecured notes, credit facility and commercial paper), commercial paper apart",
    "The company's debt is mortgage notes, unsecured notes and its credit facility and commercial paper, tagged as one total (17,002.0m at 2026-09-30: 2,039.4m secured, 13,941.3m unsecured, 1,021.3m credit facility and commercial paper; AvalonBay's 9,328.6m at 2025-12-31). The company facts also carry the commercial paper as short-term debt, so it is taken off here and the total counted once"),

  // ── Base lines the company facts leave out or misstate ─────────────────────────────────────────────────────────
  {
    ticker: "DLR",
    line: "operatingIncome",
    // The extension first, where the filing has it; else OperatingIncomeLoss as each 10-K filed it (gains below it).
    read: [{ concept: ["dlr:OperatingIncomeLossExcludingGainLossOnDispositionOfAssets", "us-gaap:OperatingIncomeLoss"] }],
    combine: "one",
    mode: "replace",
    label: "Operating income before gains on disposition of assets",
    why: `Digital Realty's 2026 10-Qs tag us-gaap:OperatingIncomeLoss including gains on disposition (nine months 2026 1,037.2m; the 2025 comparative 1,498.6m, with 952.7m of gains), while its 10-Ks through fiscal 2025 put the gains below operating income (658.5m = revenues 6,112.7m − operating expenses 5,454.2m). The 10-Q tags the figure before gains with its own extension (nine months 2026 1,019.9m, 2025 545.9m, as first filed), so the last twelve months add like to like: 658.5m + 1,019.9m − 545.9m = 1,132.5m. 10-Q filed 2026-10-30 (0001104659-26-120710); ${TEN_K.DLR}.`,
  },
  // Crown Castle files its currency effect (0, 1, −1m) under the "including exchange rate effect" change-in-cash tag,
  // which the base line reads first, and the change before it as "excluding" (10-Ks filed 2025, 2026) or as
  // NetCashProvidedByUsedInContinuingOperations (10-Ks filed 2022 to 2024). The change is the one plus the other.
  ...(() => {
    const INCLUDING = "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect";
    const why = `Crown Castle tags its currency effect on cash (fiscal 2022 0, 2023 1m, 2024 −1m, 2025 0) as ${INCLUDING.slice(8)}, and the change in cash before it as the 'excluding' tag (fiscal 2023 −47m, 2024 15m, 2025 13m) or, in its 10-Ks filed 2022 to 2024, as NetCashProvidedByUsedInContinuingOperations (fiscal 2021 147m, with −62m from discontinued operations: cash 381m to 466m). The net change is their sum (fiscal 2021 85m, 2022 −139m, 2023 −46m, 2024 14m, 2025 13m): ${TEN_K.CCI}; 10-K filed 2022-02-22 (0001051470-22-000019).`;
    return [
      {
        ticker: "CCI",
        line: "netChangeInCash",
        read: [
          { concept: ["us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect", "us-gaap:NetCashProvidedByUsedInContinuingOperations"] },
          { concept: "us-gaap:NetCashProvidedByUsedInDiscontinuedOperations", optional: true },
          { concept: INCLUDING, optional: true },
        ],
        combine: "sum",
        mode: "replace",
        label: "Net change in cash, all operations and currency",
        why,
      },
      { ticker: "CCI", line: "fxEffectOnCash", read: [{ concept: INCLUDING }], combine: "one", mode: "fill", label: "Effect of exchange rate changes on cash", why },
    ] satisfies SupplementRule[];
  })(),
  // Crown Castle's 10-Ks filed 2025 and 2026 tag its financing payments as negative figures (fiscal 2022 to 2025), where
  // its earlier 10-Ks and all its 10-Qs tag them as positive: the company facts' years from 2023 came out as inflows.
  // The payments are filed positive, as the filing states them. Each year's figure is the one most of its 10-Ks give
  // (build.ts takes a sign most filings agree on): for 2023 to 2025 the two negative 10-Ks, turned, against one; for
  // 2022 and before the positive ones, as tagged. Dividends paid: the company facts file the year under
  // PaymentsOfDividendsCommonStock and the line reads PaymentsOfDividends first, so the 10-Qs' figures, already
  // right, are first copied there, for the fourth quarter and the last twelve months to subtract like from like.
  ...(
    [
      ["debtRepayment", "us-gaap:RepaymentsOfLongTermDebt", "Repayments of long-term debt", "fiscal 2025 1,200m, 2024 750m, 2023 750m, 2022 1,274m"],
      ["commonStockRepurchased", "us-gaap:PaymentsForRepurchaseOfCommonStock", "Purchases of common stock", "fiscal 2025 23m, 2024 33m, 2023 30m, 2022 65m"],
      ["dividendsPaid", "us-gaap:PaymentsOfDividendsCommonStock", "Dividends and distributions paid on common stock", "fiscal 2025 2,080m, 2024 2,729m, 2023 2,723m, 2022 2,602m"],
    ] as const
  ).flatMap(([line, concept, label, figures]): SupplementRule[] => {
    const why = `Crown Castle's 10-Ks filed 2025 and 2026 tag ${concept.slice(8)} as negative figures (${figures}, each as a payment), its earlier 10-Ks and its 10-Qs as positive ones; the payment is filed positive: ${TEN_K.CCI}; 10-K filed 2025-03-14 (0001051470-25-000089); 10-K filed 2024-02-23 (0001051470-24-000062).`;
    return [
      ...(line === "dividendsPaid"
        ? [{ ticker: "CCI", line, read: [read(concept)], combine: "one", mode: "replace", label: `${label} (as the 10-Qs tag it)`, why } satisfies SupplementRule]
        : []),
      { ticker: "CCI", line, read: [read(concept, undefined, { sign: -1 })], combine: "sum", mode: "replace", annualOnly: true, label: `${label} (the 10-K's negative figure, as a payment)`, why },
      { ticker: "CCI", line, read: [read(concept)], combine: "one", mode: "replace", annualOnly: true, through: "2022-12-31", label: `${label} (the 10-K's positive figure)`, why },
    ];
  }),
  {
    ticker: "CPT",
    line: "revenue",
    read: [read("us-gaap:OperatingLeaseLeaseIncome"), read("us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax", undefined, { optional: true })],
    combine: "sum",
    mode: "replace",
    label: "Total revenues: property revenues plus fee and asset management",
    why: `Camden tags its property revenues (1,573.5m) as lease income and only its fee and asset management income (13.0m) as revenue from contracts, so the company facts' revenue is the fees alone; total revenues are 1,586.5m: ${TEN_K.CPT}.`,
  },
  ...(
    [
      ["epsDiluted", "us-gaap:IncomeLossFromContinuingOperationsPerDilutedShare", undefined, "Diluted earnings per share (no discontinued operations)", "diluted earnings per share 2.82"],
      ["weightedAverageSharesOutDiluted", "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding", "us-gaap:SegmentContinuingOperationsMember", "Diluted weighted average shares", "182,234,000 diluted shares"],
      ["weightedAverageSharesOut", "us-gaap:WeightedAverageNumberOfSharesOutstandingBasic", "us-gaap:SegmentContinuingOperationsMember", "Basic weighted average shares", "181,902,000 basic shares"],
    ] as const
  ).map(([line, concept, segment, label, figure]): SupplementRule => ({
    ticker: "REG",
    line,
    read: [read(concept, segment ? { [CONSOLIDATED_ENTITIES_AXIS]: "srt:ParentCompanyMember", "us-gaap:StatementOperatingActivitiesSegmentAxis": segment } : undefined)],
    combine: "one",
    mode: "fill",
    label,
    why: `Regency tags its earnings per share as from continuing operations (it has no discontinued ones) and its share counts only for the REIT (ParentCompanyMember) and the partnership on the continuing-operations axis: ${figure}, against net income to common of 514.3m: ${TEN_K.REG}.`,
  })),

  // ── Balance sheet lines the company facts leave out or misstate ───────────────────────────────────────────────
  {
    ticker: "REG",
    line: "cashAndCashEquivalents",
    read: [read("us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"), read("us-gaap:RestrictedCashAndCashEquivalents", undefined, { sign: -1 })],
    combine: "sum",
    mode: "replace",
    label: "Cash and cash equivalents: cash, cash equivalents and restricted cash less restricted cash",
    why: `Regency tags no cash apart from its restricted cash: only the total (120.7m at 2025-12-31) and the restricted part (16.0m), which its balance sheet states on its own line; its cash and cash equivalents are the difference, 104.7m. Where a filing tags no restricted cash, the company facts' total stands: ${TEN_K.REG}.`,
  },
  rule("DOC", "realEstateAtCost", [read("us-gaap:RealEstateInvestmentPropertyNet"), read("us-gaap:RealEstateInvestmentPropertyAccumulatedDepreciation")], "sum",
    "Real estate at cost: net real estate plus accumulated depreciation",
    "Healthpeak tags its real estate lines (buildings, development, land) only as a net total (16,099.1m) and its accumulated depreciation (4,512.4m); the cost is their sum, 20,611.5m, as the balance sheet's three lines add up to. Its PropertyPlantAndEquipmentGross (45.0m) is corporate equipment"),
  // Preferred stock a REIT tags only on its equity statement's column (or by series), not as one balance.
  rule("FRT", "preferredStock", [read("us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", { "us-gaap:StatementEquityComponentsAxis": "us-gaap:PreferredStockMember" })],
    "one", "Preferred stock (the equity statement's column)",
    "Federal Realty tags its preferred stock only by series (5.0% Series C 150.0m, 5.417% Series 1 convertible 9.8m) and as its equity statement's preferred column, 159.8m at 2025-12-31"),
  rule("UDR", "preferredStock", [read("us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", { "us-gaap:StatementEquityComponentsAxis": "us-gaap:PreferredStockMember" })],
    "one", "Preferred stock (the equity statement's column)",
    "UDR tags its preferred stock only by series (8.00% Series E 43.2m, Series F 1,000 dollars) and as its equity statement's preferred column, 43.2m at 2025-12-31"),
  rule("WY", "realEstateAtCost", [read("wy:TimberAndTimberLandsAtCostLessDepletion")], "one", "Timber and timberlands at cost, less depletion",
    "Weyerhaeuser's real estate is its timberlands, which it carries at cost less depletion (11,533m at 2025-12-31; the balance sheet states no gross figure), apart from its property and equipment (mills and equipment, 6,578m at cost), which the generic tags read"),
  // ── The debt maturity ladder, where a REIT tags it with its own names or only by debt type or borrower ─────────
  ...maturityRules("AMT", (year) => [read(`amt:LongTermDebtAndLeaseObligationMaturity${year === "After" ? "AfterYearFive" : `Year${["", "One", "Two", "Three", "Four", "Five"][year]}`}`)], "one",
    "Long-term debt and finance leases falling due",
    "American Tower tags its maturities of long-term debt, finance leases included, with its own names (3,387.8m in 2026 to 13,099.9m thereafter, 37,434.9m in all at 2025-12-31), not the standard ones"),
  ...maturityRules("DLR", (year) => [
    read(year === "After" ? "dlr:LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFour" : `us-gaap:LongTermDebtMaturitiesRepaymentsOfPrincipal${year === 1 ? "InNextTwelveMonths" : `InYear${["", "", "Two", "Three", "Four", "Five"][year]}`}`, { "dei:LegalEntityAxis": "dlr:DigitalRealtyTrustLPMember" }),
  ], "one", "Debt principal falling due (the operating partnership's, which carries all of it)",
    "Digital Realty tags its maturities only on its operating partnership, the borrower of all its debt (18,556.8m in all at 2025-12-31, the total its 10-K states), and its after-2030 principal (8,163.5m, the table's \"Thereafter\") with its own name, ...AfterYearFour. Read from the 10-K alone: its 10-Qs put the same tags on calendar years after a remainder-of-year line, so year one there is the next calendar year",
    { annualOnly: true }),
  ...maturityRules("KIM", (year) => {
    const concept = `us-gaap:LongTermDebtMaturitiesRepaymentsOfPrincipal${year === "After" ? "AfterYearFive" : year === 1 ? "InNextTwelveMonths" : `InYear${["", "", "Two", "Three", "Four", "Five"][year]}`}`;
    return [read(concept, { "us-gaap:LongtermDebtTypeAxis": "us-gaap:UnsecuredDebtMember" }), read(concept, { "us-gaap:LongtermDebtTypeAxis": "kim:MortgagesPayableAndConstructionLoansMember" })];
  }, "sum", "Notes payable plus mortgages payable falling due",
    "Kimco tags its maturities only by debt type: its notes payable (7,776.3m) and its mortgages payable (469.1m), whose sum is the 8,245.4m of principal its 10-K's table of debt maturities states for 2025-12-31"),
  // ── Income-earning investments whose income is in NOI, so the NAV does not also carry them at book ─────────────
  rule("VICI", "incomeInvestments", [
    read("us-gaap:NetInvestmentInLeaseExcludingAccruedInterestAfterAllowanceForCreditLoss"),
    read("us-gaap:FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss", { "us-gaap:AccountsNotesLoansAndFinancingReceivableByReceivableTypeAxis": "us-gaap:FinanceReceivablesMember" }, { optional: true }),
    read("us-gaap:FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss", { "us-gaap:AccountsNotesLoansAndFinancingReceivableByReceivableTypeAxis": "vici:LoansReceivableAndSecuritiesMember" }, { optional: true }),
  ], "sum", "Investments in leases (sales-type), lease financing receivables, and loans and securities, net of allowances",
    "VICI's properties are almost all leased on sales-type leases or financed as lease financing receivables, and it lends: its revenue is income from sales-type leases (1,642.7m in the nine months to 2026-09-30) and from lease financing receivables, loans and securities (1,413.0m) of 3,142.5m. The investments behind that income are 24,370.6m, 19,235.8m and 2,984.0m (46,590.4m) at 2026-09-30, against 48,064.3m of total assets: 10-Q filed 2026-10-28 (0001705696-26-000120)"),
  rule("WELL", "incomeInvestments", [read("us-gaap:NotesReceivableNet")], "one", "Real estate loans receivable, net of allowance",
    "Welltower's revenue, and the net operating income it tags (well:NetOperatingIncome), include the interest on its real estate loans (InterestAndFeeIncomeLoansAndLeases, 83.3m in the third quarter of 2026); the loans are 3,047.3m at 2026-09-30: 10-Q filed 2026-10-27 (0000766704-26-000046)"),
  rule("WY", "incomeInvestments", [read("wy:TimberAndTimberLandsAtCostLessDepletion")], "one", "Timber and timberlands at cost, less depletion",
    "Weyerhaeuser's earnings from its timberlands (harvests, sold through its revenue and cost of sales) come from timber and timberlands it carries at cost less depletion apart from its property and equipment: 11,337m at 2026-09-30, against 16,380m of total assets: 10-Q filed 2026-10-30 (0001193125-26-441693)"),

  ...REIT_SHARE_COUNTS,
  // The same share counts for the base balance sheet, which reads only CommonStockSharesOutstanding without a class.
  ...REIT_SHARE_COUNTS.map(({ unit, ...rule }): SupplementRule => {
    void unit;
    return { ...rule, line: "sharesOutstanding", label: `${rule.label} (the base balance sheet's count)` };
  }),
];
