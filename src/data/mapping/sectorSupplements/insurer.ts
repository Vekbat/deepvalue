// =============================================================================
// THE INSURERS' CITED RULES
// Where an insurer's figure carries a dimension (a line of business, a component
// of equity, the company's own entities) or a company tag, the SEC's company
// facts leave it out. Each rule below reads it from the filings' own XBRL, naming
// the concept, the dimensions and the filing that shows it, and why.
// Owned by the insurer data builder.
// =============================================================================

import type { ConceptRead, SupplementRule } from "../supplements";

const read = (concept: string | string[], dimensions?: Record<string, string>, extra: Pick<ConceptRead, "sign" | "optional"> = {}): ConceptRead => ({
  concept,
  ...(dimensions ? { dimensions } : {}),
  ...extra,
});

const PRODUCT = "srt:ProductOrServiceAxis";
const EQUITY_COMPONENT = "us-gaap:StatementEquityComponentsAxis";
const CONSOLIDATION_ITEMS = "srt:ConsolidationItemsAxis";
const ENTITIES = "srt:ConsolidatedEntitiesAxis";
const PROPERTY_LIABILITY = "us-gaap:PropertyLiabilityAndCasualtyInsuranceSegmentMember";

const COMPANY_TAG = "The SEC's company facts leave out a company's own (extension) tags";
const DIMENSION = "The SEC's company facts leave out every figure with a dimension";

/** One cited rule for one sector line, filled where the company facts have no figure. */
function line(
  ticker: string,
  name: string,
  reads: ConceptRead[],
  label: string,
  why: string,
  options: Pick<SupplementRule, "combine" | "unit"> = { combine: "first" },
): SupplementRule {
  return { ticker, line: `sector:${name}`, read: reads, combine: options.combine, mode: "fill", label, why, ...(options.unit ? { unit: options.unit } : {}) };
}

export const INSURER_SUPPLEMENTS: SupplementRule[] = [
  // ── Property and casualty ─────────────────────────────────────────────────
  line(
    "PGR",
    "combinedRatio",
    [
      read("us-gaap:CombinedRatio", { [PRODUCT]: "pgr:UnderwritingOperationsMember" }),
      read("us-gaap:CombinedRatio", { [PRODUCT]: "pgr:UnderwritingOperationsMember", [CONSOLIDATION_ITEMS]: "us-gaap:OperatingSegmentsMember" }),
    ],
    "Combined ratio of the underwriting operations, as Progressive reports it",
    `${DIMENSION}, and Progressive tags its combined ratio by product line (its underwriting operations, against its service businesses) and by segment; the 10-K adds the operating-segments dimension, the 10-Qs do not. 10-K filed 2026-03-02 (0000080661-26-000086): underwriting operations 87.4% in 2025, 88.8% in 2024, 94.9% in 2023 (the 87.5% for 2025 is Personal Lines alone, not used); 10-Q filed 2026-11-02 (0000080661-26-000379): 88.7% for the third quarter of 2026, 87.5% for the nine months.`,
    { combine: "first", unit: "pure" },
  ),
  line(
    "PGR",
    "_underwritingCharges",
    [read("pgr:PolicyholderCreditExpenseProfitLimit")],
    "Policyholder credit expense (Florida's excess-profit refund to auto policyholders)",
    `${COMPANY_TAG}: Progressive shows the credit it owes Florida auto policyholders under the state's excess-profit law as its own expense line, part of its combined ratio. 10-K filed 2026-03-02 (0000080661-26-000086): 1,224m in 2025, 0 in 2024 and 2023; 10-Q filed 2026-11-02 (0000080661-26-000379): 950m in the third quarter of 2025.`,
  ),
  line(
    "PGR",
    "_underwritingFeesNetted",
    [read("pgr:FeesAndOtherRevenues")],
    "Fees and other revenues, netted against underwriting expenses in the combined ratio",
    `${COMPANY_TAG}: Progressive's expense ratio is stated net of its fees and other revenues. 10-K filed 2026-03-02 (0000080661-26-000086): 1,196m in 2025, 1,064m in 2024, 889m in 2023; with these, (losses 53,959m + acquisition 6,096m + other underwriting 11,329m + policyholder credit 1,224m − fees 1,196m) ÷ premiums 81,661m = 87.4%, its tagged ratio; the third quarter of 2025 gives 89.5%, as tagged.`,
  ),
  line(
    "ALL",
    "_premiumsByLine",
    [read("us-gaap:PremiumsEarnedNet", { [PRODUCT]: PROPERTY_LIABILITY }), read("us-gaap:PremiumsEarnedNet", { [PRODUCT]: "all:AccidentHealthAndLifeInsuranceProductLineMember" }, { optional: true })],
    "Premiums earned: property-liability plus accident, health and life",
    `${DIMENSION}, and Allstate's 10-Qs tag premiums earned only by line (property-liability, and accident, health and life), with no consolidated figure. 10-K filed 2026-02-20 (0000899051-26-000031): property-liability 60,503m + accident, health and life 946m = 61,449m, the consolidated premiums; 10-Q filed 2026-11-04 (0000899051-26-000157): 15,856m + 136m for the third quarter of 2026.`,
    { combine: "sum" },
  ),
  line(
    "ALL",
    "_claimsByLine",
    [
      read("us-gaap:PolicyholderBenefitsAndClaimsIncurredNet", { [PRODUCT]: PROPERTY_LIABILITY }),
      read("all:AccidentAndHealthInsuranceContractBenefitsNetOfReinsuranceRecoveries", undefined, { optional: true }),
    ],
    "Claims: property and casualty claims and claims expense plus accident, health and other policy benefits",
    `${DIMENSION} and every company tag: Allstate tags its property and casualty claims and claims expense on the property-liability line only, and its accident and health benefits under its own concept. 10-K filed 2026-02-20 (0000899051-26-000031): 37,454m in 2025 + 656m = 38,110m; 10-Q filed 2026-11-04 (0000899051-26-000157): 9,943m of property-liability claims for the third quarter of 2026.`,
    { combine: "sum" },
  ),
  line(
    "CINF",
    "underwritingExpenses",
    [read("cinf:UnderwritingAcquisitionAndInsuranceExpenses")],
    "Underwriting, acquisition and insurance expenses (one line)",
    `${COMPANY_TAG}: Cincinnati Financial shows its acquisition costs and other underwriting expenses as one line under its own concept; its only standard other-operating tag is a 34m line of non-insurance costs. 10-K filed 2026-02-23 (0000020286-26-000008): 2,924m in 2025 (Schedule III: 1,851m of acquisition costs + 1,073m of other operating expenses), 2,657m in 2024.`,
  ),
  line(
    "WRB",
    "underwritingExpenses",
    [read("wrb:PolicyAcquisitionAndInsuranceOperatingExpenses")],
    "Policy acquisition and insurance operating expenses",
    `${COMPANY_TAG}: W. R. Berkley's quarterly reports tag only their total other operating costs (which include its non-insurance businesses), and its underwriting expenses under its own concept. 10-K filed 2026-02-27 (0000011544-26-000005): 3,516.5m in 2025 (acquisition costs 1,384.7m + other underwriting expense 2,131.8m), 3,294.9m in 2024; 10-Q filed 2026-11-02 (0000011544-26-000048): 919.1m for the third quarter of 2026.`,
  ),
  line(
    "TRV",
    "priorYearDevelopment",
    [read("trv:NetFavorablePriorYearReserveDevelopmentImpactingResultsOfOperations", { [CONSOLIDATION_ITEMS]: "us-gaap:OperatingSegmentsMember" }, { sign: -1 })],
    "Prior-year reserve development (net favourable shown negative)",
    `${COMPANY_TAG}: Travelers tags its net favourable prior-year reserve development under its own concept, favourable positive, for its operating segments together. 10-K filed 2026-02-12 (0000086312-26-000065): 1,036m favourable in 2025, 709m in 2024 (filed here as −1,036m and −709m, adverse positive as the line is defined).`,
    { combine: "sum" },
  ),

  line(
    "ACGL",
    "realizedGains",
    [read("acgl:NetRealizedGainsLosses")],
    "Net realized gains or losses on investments",
    `${COMPANY_TAG}: Arch tags its net realized gains and losses under its own concept. 10-K filed 2026-02-26 (0000947484-26-000017): 464m in 2025, 197m in 2024, −165m in 2023; 10-Q filed 2026-11-04 (0000947484-26-000152): −99m for the third quarter of 2026.`,
  ),

  // ── Multi-line ────────────────────────────────────────────────────────────
  line(
    "AIZ",
    "underwritingExpenses",
    [read("aiz:UnderwritingSellingGeneralAndAdministrativeExpense")],
    "Underwriting, selling, general and administrative expenses (one line, acquisition costs included)",
    `${COMPANY_TAG}: Assurant shows its acquisition costs and other expenses as one line under its own concept. 10-K filed 2026-02-19 (0001267238-26-000010): 8,688.1m in 2025 (its policyholder benefits of 2,927.8m, this line and interest of 109.7m make its total benefits, losses and expenses of 11,726.9m).`,
  ),

  // ── Life ──────────────────────────────────────────────────────────────────
  line(
    "AFL",
    "aoci",
    [read("us-gaap:StockholdersEquity", { [EQUITY_COMPONENT]: "us-gaap:AccumulatedOtherComprehensiveIncomeMember" })],
    "Accumulated other comprehensive income, from the statement of changes in equity",
    `${DIMENSION}: Aflac's balance sheet shows its accumulated other comprehensive income by component only, and the total appears in the statement of changes in equity, as a component of equity. 10-K filed 2026-02-25 (0001628280-26-011402): 1,452m at the end of 2025, −2,978m at the end of 2024.`,
  ),

  // ── Ameriprise ────────────────────────────────────────────────────────────
  line(
    "AMP",
    "investments",
    [read("us-gaap:Investments", { [ENTITIES]: "srt:ConsolidatedEntityExcludingVariableInterestEntitiesVIEMember" })],
    "Investments of Ameriprise, excluding its consolidated investment entities",
    `${DIMENSION}: Ameriprise's balance sheet shows its own investments apart from those of the investment entities it consolidates (which belong to their investors), tagged with the consolidated-entities dimension. 10-K filed 2026-02-19 (0000820027-26-000011): 58,406m at the end of 2025; separate account assets (80,044m) are not investments of the company.`,
  ),
  line(
    "AMP",
    "reserves",
    [
      read([
        "amp:PolicyholderAccountBalancesFuturePolicyBenefitsAndClaimsAndEmbeddedDerivativeFairValueOfEmbeddedDerivativeNet",
        "amp:PolicyholderAccountBalanceLiabilityForFuturePolicyBenefitsAndUnpaidClaimsAndClaimsAdjustmentExpense",
      ]),
    ],
    "Policyholder account balances, future policy benefits and claims (one line)",
    `${COMPANY_TAG}: Ameriprise shows its insurance and annuity liabilities as one balance-sheet line under its own concept. 10-K filed 2026-02-19 (0000820027-26-000011): 46,498m at the end of 2025 (future policy benefits alone, 9,309m, are part of it).`,
  ),
  line(
    "AMP",
    "acquisitionCosts",
    [read("us-gaap:AmortizationOfDeferredCharges")],
    "Amortization of deferred acquisition costs, as Ameriprise's income statement shows it",
    `Ameriprise tags its income statement's "Amortization of deferred acquisition costs" as the general amortisation of deferred charges, not the policy acquisition ` +
      `costs tag (which it uses only for the 2024 column of its 10-K filed 2025-02-20, and by product line); the amortisation tag also appears elsewhere for ` +
      `other filers, so it is read for Ameriprise alone. 10-K filed 2026-02-19 (0000820027-26-000011): 242m in 2025, 242m in 2024, 246m in 2023; 10-Q filed ` +
      `2026-10-30 (0000820027-26-000054): 62m for the third quarter of 2026, 184m for the nine months.`,
  ),
  line(
    "AMP",
    "netInvestmentIncome",
    [read("amp:NetInvestmentIncomeAndGainLossOnInvestments")],
    "Net investment income, as Ameriprise's income statement shows it (its small realized gains included)",
    `${COMPANY_TAG}: Ameriprise's income statement shows net investment income under its own concept, with its net realized investment gains inside it (3m in 2025). 10-K filed 2026-02-19 (0000820027-26-000011): 3,570m in 2025.`,
  ),
];
