// =============================================================================
// THE REIT LINES
// Each line's candidate tags in priority order, as lineItems.ts lists the base
// lines. A line a cited rule supplies (sectorSupplements/reit.ts) is filed under
// DeepValueSector_<line>, read first. Lines no filing tags are derived here with
// their formula: net operating income where the filing does not tag it, Nareit
// funds from operations, and adjusted funds from operations (approximate).
//
// The company facts the base lines and these rules read leave out every fact
// with a dimension, so in a combined REIT and operating-partnership 10-K they
// are the REIT's own figures (the partnership's carry the legal-entity axis).
// Pure: no I/O.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import type { SectorBlockOf, SectorHeader, SectorStatement } from "@/data/sector";
import { REIT_LINES, type ReitLines } from "@/data/sector/reit";
import { universeEntry } from "@/data/universe";
import { sectorTag } from "../applySupplements";
import type { LineRule, StatementKind, TagCandidate } from "../lineItems";
import type { SectorContext, SectorLinesRead } from "./context";

/** A rule whose first candidate is the line's own tag, where a cited rule files its figure. */
function rule(statement: StatementKind, line: string, tags: (string | TagCandidate)[], extra: Partial<LineRule> = {}): LineRule {
  return {
    line,
    statement,
    unit: "USD",
    additive: statement !== "balance",
    candidates: [{ tag: sectorTag(line) }, ...tags.map((tag) => (typeof tag === "string" ? { tag } : tag))],
    ...extra,
  };
}

/**
 * Rental revenue: rent from operating leases, as the income statement tags it. A REIT that tags no rental line apart
 * (a hotel, data-centre or tower REIT reporting one revenue figure) takes its total revenue (see reitLines below).
 */
// LeaseIncome first: it carries variable lease income as well, which some filers tag apart from OperatingLeaseLeaseIncome (REG).
const RENTAL_REVENUE = ["LeaseIncome", "OperatingLeaseLeaseIncome", "OperatingLeasesIncomeStatementLeaseRevenue"];

/**
 * Property operating costs: the costs of running the properties, before depreciation, corporate overhead and
 * interest. These are the tags a single "property operating" or "cost of revenue" line uses; a REIT that splits the
 * costs over several lines (operating, real estate taxes, repairs) has a cited rule that adds up its own lines.
 */
const PROPERTY_OPERATING_COSTS: (string | TagCandidate)[] = [
  "DirectCostsOfLeasedAndRentedPropertyOrEquipment",
  "CostOfRevenue",
  "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization",
  { tag: "CostOfGoodsAndServicesSold", note: "cost of sales, which may include depletion (a timber REIT)" },
];

/**
 * Depreciation and amortization as the income statement shows it. Nareit adds back the real estate's alone; the
 * statement's line also carries the little corporate equipment a REIT owns, so it is a close upper bound.
 */
const DEPRECIATION = [
  "DepreciationAndAmortization",
  "DepreciationDepletionAndAmortization",
  "DepreciationAmortizationAndAccretionNet",
  "Depreciation",
  "DepreciationNonproduction",
];

/** Gains on selling real estate, positive for a gain. */
const GAINS_ON_SALE = [
  "GainLossOnSaleOfProperties",
  "GainsLossesOnSalesOfInvestmentRealEstate",
  "GainLossOnDispositionOfRealEstate",
  "GainLossOnSaleOfRealEstate",
  "GainLossOnSaleOfPropertyPlantEquipment",
  "GainLossOnDispositionOfAssets",
  "GainLossOnDispositionOfAssets1",
];

/** Impairments: of real estate where tagged so; every asset impairment only where nothing narrower is. */
const IMPAIRMENTS: (string | TagCandidate)[] = [
  "ImpairmentOfRealEstate",
  "ImpairmentOfLongLivedAssetsHeldForUse",
  { tag: "AssetImpairmentCharges", note: "all asset impairments, not real estate alone" },
];

export const REIT_RULES: LineRule[] = [
  rule("income", "rentalRevenue", RENTAL_REVENUE),
  rule("income", "propertyOperatingCosts", PROPERTY_OPERATING_COSTS),
  // Net operating income is not a GAAP line: only a cited rule reads it, from the filings that tag it.
  rule("income", "netOperatingIncome", []),
  rule("income", "realEstateDepreciation", DEPRECIATION),
  rule("income", "gainsOnSale", GAINS_ON_SALE),
  rule("income", "impairments", IMPAIRMENTS),
  // The corporate overhead NOI is struck before: the NAV capitalises it as a claim on the properties.
  rule("income", "generalAndAdministrative", [
    "GeneralAndAdministrativeExpense",
    { tag: "SellingGeneralAndAdministrativeExpense", note: "selling, general and administrative: the filing tags no general and administrative line apart" },
  ]),
  // The share of joint ventures' income: EBITDA leaves it out, as EV leaves out their debt.
  rule("income", "equityMethodIncome", ["IncomeLossFromEquityMethodInvestments"]),
  rule("income", "netIncomeToCommon", ["NetIncomeLossAvailableToCommonStockholdersBasic"]),
  rule("income", "_netIncomeToParent", ["NetIncomeLoss"]),
  rule("income", "_preferredDividends", ["PreferredStockDividendsIncomeStatementImpact", "DividendsPreferredStock", "PreferredStockDividendsAndOtherAdjustments"]),
  // The common units of the operating partnership held by others: their share of net income.
  rule("income", "netIncomeToUnits", [
    "NoncontrollingInterestInNetIncomeLossOperatingPartnershipsRedeemable",
    "NoncontrollingInterestInNetIncomeLossOperatingPartnershipsNonredeemable",
  ]),
  // FFO as the company reports it: not a GAAP line, so only a cited rule reads it where a filing tags it.
  rule("income", "reportedFfo", []),
  rule("income", "reportedFfoPerShare", [], { unit: "USD/shares" }),
  // Rent recognised above the cash received in the period (positive), which the cash flow statement takes off net income.
  rule("cashFlow", "straightLineRent", ["StraightLineRent"]),
  // Recurring (maintenance) capital expenditure: no standard tag says recurring, so only a cited rule supplies it.
  rule("cashFlow", "recurringCapex", []),
  // Per share; the quarters add up to the year. The larger of the two tags, as a filing may also tag a small figure
  // (a prorated or special dividend) under one of them with no class.
  rule("income", "dividendsDeclaredPerShare", ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], { unit: "USD/shares", pick: "largest" }),
  rule("balance", "realEstateAtCost", [
    "RealEstateInvestmentPropertyAtCost",
    "RealEstateGrossAtCarryingValue",
    { tag: "PropertyPlantAndEquipmentGross", note: "property, plant and equipment at cost: a REIT whose assets are leases or timber carries little else" },
  ]),
  rule("balance", "accumulatedDepreciation", [
    "RealEstateInvestmentPropertyAccumulatedDepreciation",
    "RealEstateAccumulatedDepreciation",
    "AccumulatedDepreciationDepletionAndAmortizationPropertyPlantAndEquipment",
  ]),
  // Net real estate as the balance sheet states it, at the period's date. Property and equipment net is the net line of
  // a REIT whose real estate is property and equipment (hotels, towers, data centres, timber); a REIT that tags its
  // real estate as such also carries a little corporate equipment under it, which is not taken (reitSector).
  rule("balance", "realEstateNet", [
    "RealEstateInvestmentPropertyNet",
    { tag: "PropertyPlantAndEquipmentNet", note: "property and equipment net of depreciation: the REIT carries its real estate as property and equipment" },
  ]),
  rule("balance", "developmentAtCost", ["DevelopmentInProcess", "RealEstateUnderDevelopmentNoncurrent", "ConstructionInProgressGross"]),
  // Lease investments whose income is in revenue: sales-type and direct-financing leases, net of the allowance. A REIT
  // whose loans or timberland also earn its NOI has a cited rule that adds them (VICI, WELL, WY).
  rule("balance", "incomeInvestments", [
    "NetInvestmentInLeaseExcludingAccruedInterestAfterAllowanceForCreditLoss",
    "SalesTypeLeaseNetInvestmentInLeaseAfterAllowanceForCreditLoss",
    "DirectFinancingLeaseNetInvestmentInLease",
  ]),
  // A count of units held by others. LimitedPartnersCapitalAccountUnitsOutstanding is not a candidate: a combined filing
  // may tag under it, with no dimension, the units the REIT itself holds as a limited partner (BXP: 156.8m, its whole
  // share count), so each REIT's count is a cited rule.
  rule("balance", "operatingPartnershipUnits", [], { unit: "shares" }),
  // The share of the operating partnership others hold, where the filing gives that and no count (Welltower).
  rule("balance", "_unitsOwnership", [], { unit: "pure" }),
  rule("balance", "operatingPartnershipInterest", ["MinorityInterestInOperatingPartnerships"]),
  rule("balance", "preferredStock", ["PreferredStockLiquidationPreferenceValue", "PreferredStockValue", "PreferredStockValueOutstanding"]),
  // The REIT's common shares outstanding: the base balance sheet's, unless a cited rule supplies it (a share count tagged only by class).
  rule("balance", "sharesOutstanding", [], { unit: "shares" }),
  rule("balance", "debtMaturingYear1", ["LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths", "LongTermDebtMaturitiesRepaymentsOfPrincipalInNextRollingTwelveMonths"]),
  rule("balance", "debtMaturingYear2", ["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearTwo", "LongTermDebtMaturitiesRepaymentsOfPrincipalInRollingYearTwo"]),
  rule("balance", "debtMaturingYear3", ["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearThree", "LongTermDebtMaturitiesRepaymentsOfPrincipalInRollingYearThree"]),
  rule("balance", "debtMaturingYear4", ["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFour", "LongTermDebtMaturitiesRepaymentsOfPrincipalInRollingYearFour"]),
  rule("balance", "debtMaturingYear5", ["LongTermDebtMaturitiesRepaymentsOfPrincipalInYearFive", "LongTermDebtMaturitiesRepaymentsOfPrincipalInRollingYearFive"]),
  rule("balance", "debtMaturingAfter", ["LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFive", "LongTermDebtMaturitiesRepaymentsOfPrincipalInRollingAfterYearFive"]),
];

/**
 * Balance lines a 10-Q often leaves out: carried from the annual report. Real estate at cost and its accumulated
 * depreciation are carried as a pair (PAIRED), and net real estate only where the quarter gives neither it nor a
 * same-date pair, so a cost of one date never meets the depreciation of another. The debt maturity lines are not
 * carried: the mapping reads them whole from one filing (the 10-K's where no 10-Q since states them), so a carry could
 * only put one filing's years beside another's.
 */
export const CARRIED_FORWARD: (keyof ReitLines)[] = ["developmentAtCost", "incomeInvestments", "operatingPartnershipUnits", "operatingPartnershipInterest", "preferredStock"];

/**
 * Recurring capital expenditure as a share of net operating income where no filing tags it, by GICS sub-industry: the
 * default an analyst may edit (runbook section 9).
 */
export const RECURRING_CAPEX_SHARE: { match: RegExp; share: number; family: string }[] = [
  { match: /self-storage/i, share: 0.05, family: "self-storage" },
  { match: /net lease/i, share: 0.02, family: "net lease" },
  { match: /industrial/i, share: 0.08, family: "industrial" },
  { match: /residential|multi-family|single-family/i, share: 0.1, family: "residential" },
  { match: /health care/i, share: 0.1, family: "health care" },
  { match: /retail/i, share: 0.12, family: "retail" },
  { match: /office/i, share: 0.2, family: "office" },
];
export const OTHER_RECURRING_CAPEX_SHARE = 0.12;

export function recurringCapexShare(group: string | null | undefined): { share: number; family: string } {
  const found = group ? RECURRING_CAPEX_SHARE.find((entry) => entry.match.test(group)) : undefined;
  return found ? { share: found.share, family: found.family } : { share: OTHER_RECURRING_CAPEX_SHARE, family: "other" };
}

const money = (value: number): string => `${(value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m`;
const count = (value: number): string => `${(value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}m`;
const pct = (share: number): string => `${Math.round(share * 100)}%`;
const val = (value: SourcedValue | null | undefined): number | null => value?.value ?? null;

const CARRIED = "from the annual report; the latest quarterly filing does not state it";
/** The date a balance figure is at: a reported figure's end, or the annual report's date a carried figure names. */
export function dateOf(value: SourcedValue | null | undefined): string | null {
  if (!value) return null;
  if (value.source.kind === "reported") return value.source.end;
  if (value.source.kind === "derived") return /^As at (\d{4}-\d{2}-\d{2}),/.exec(value.source.formula)?.[1] ?? null;
  return null;
}

/**
 * The accumulated depreciation filed beside each cost: the balance sheet's real estate, Schedule III's, or property and
 * equipment's. A cited cost (a REIT's own lines added up) is the balance sheet's.
 */
const DEPRECIATION_OF: Record<string, string> = {
  RealEstateInvestmentPropertyAtCost: "RealEstateInvestmentPropertyAccumulatedDepreciation",
  RealEstateGrossAtCarryingValue: "RealEstateAccumulatedDepreciation",
  PropertyPlantAndEquipmentGross: "AccumulatedDepreciationDepletionAndAmortizationPropertyPlantAndEquipment",
};
function sameStatement(cost: SourcedValue, depreciation: SourcedValue): boolean {
  if (cost.source.kind !== "reported" || depreciation.source.kind !== "reported") return false;
  const costTag = cost.source.taxonomy === "filing" ? "RealEstateInvestmentPropertyAtCost" : cost.source.tag;
  return DEPRECIATION_OF[costTag] === depreciation.source.tag;
}

/** A REIT that tags its real estate as real estate: its PropertyPlantAndEquipmentNet is corporate equipment, not its properties. */
const REAL_ESTATE_TAGS = new Set(["RealEstateInvestmentPropertyAtCost", "RealEstateInvestmentPropertyNet"]);
const realEstateTagged = (lines: SectorLinesRead): boolean =>
  [lines.realEstateAtCost, lines.realEstateNet].some((line) => line?.source.kind === "reported" && line.source.taxonomy === "us-gaap" && REAL_ESTATE_TAGS.has(line.source.tag));
const isPpeNet = (line: SourcedValue | null | undefined): boolean => line?.source.kind === "reported" && line.source.tag === "PropertyPlantAndEquipmentNet";

type Lines = Record<string, SourcedValue | null>;
/** The base statements of one period: its income statement and balance sheet. */
export interface BasePeriod {
  income: Lines | null;
  balance: Lines | null;
}

function basePeriod(base: SectorContext["base"], header: SectorHeader): BasePeriod {
  if (header.period === "LTM") return { income: base.ltm.incomeStatement as Lines | null, balance: base.ltm.balanceSheet as Lines | null };
  const set = header.period === "FY" ? base.annual : base.quarterly;
  const same = (s: { date: string; period: string }) => s.date === header.date && s.period === header.period;
  return { income: (set.incomeStatements.find(same) as Lines | undefined) ?? null, balance: (set.balanceSheets.find(same) as Lines | undefined) ?? null };
}

export interface ReitPeriodInput {
  lines: SectorLinesRead;
  base: BasePeriod;
  derived: SectorContext["derived"];
  /** The company's GICS sub-industry, for the recurring capital expenditure default. */
  group: string | null;
}

/** One period's lines: the rules' values, then the derivations, each with its formula. */
export function reitLines({ lines, base, derived, group }: ReitPeriodInput): Record<keyof ReitLines, SourcedValue | null> {
  const out = Object.fromEntries(REIT_LINES.map((line) => [line, lines[line] ?? null])) as Record<keyof ReitLines, SourcedValue | null>;
  const revenue = base.income?.revenue ?? null;

  // Rental revenue: where no rental line is tagged apart, the total (a hotel's or a data centre's one revenue figure).
  if (!out.rentalRevenue && revenue) out.rentalRevenue = derived(revenue.value, `Total revenue ${money(revenue.value)}; the filing tags no rental revenue apart`);

  // Net real estate: tagged at the period's date, else cost less accumulated depreciation filed at one date in one statement.
  if (!out.realEstateNet && out.realEstateAtCost && out.accumulatedDepreciation) {
    const costDate = dateOf(out.realEstateAtCost);
    if (costDate !== null && costDate === dateOf(out.accumulatedDepreciation) && sameStatement(out.realEstateAtCost, out.accumulatedDepreciation)) {
      const cost = out.realEstateAtCost.value;
      const depreciation = out.accumulatedDepreciation.value;
      out.realEstateNet = derived(cost - depreciation, `Real estate at cost ${money(cost)} − accumulated depreciation ${money(depreciation)}, both at ${costDate}`);
    }
  }

  // Net operating income: the filing's own figure where a cited rule reads it, else rental revenue less property costs.
  if (!out.netOperatingIncome && out.rentalRevenue && out.propertyOperatingCosts) {
    const rent = out.rentalRevenue.value;
    const costs = out.propertyOperatingCosts.value;
    out.netOperatingIncome = derived(rent - costs, `Rental revenue ${money(rent)} − property operating costs ${money(costs)}`);
  }

  // Net income to common: the tagged figure, else net income to the REIT less preferred dividends.
  if (!out.netIncomeToCommon) {
    const parent = lines._netIncomeToParent ?? base.income?.netIncome ?? null;
    const preferred = lines._preferredDividends ?? null;
    if (parent) {
      out.netIncomeToCommon = preferred
        ? derived(parent.value - preferred.value, `Net income attributable to the REIT ${money(parent.value)} − preferred dividends ${money(preferred.value)}`)
        : parent;
    }
  }

  // The units' share of net income, where the filing does not state it apart from other noncontrolling interests:
  // pro rata to the units, as the partnership agreement allocates it.
  const unitCount = val(out.operatingPartnershipUnits);
  out.sharesOutstanding = lines.sharesOutstanding ?? base.balance?.sharesOutstanding ?? null;
  const shareCount = val(out.sharesOutstanding);

  // Units held by others where the filing gives only their share of the partnership: shares × share ÷ (1 − share).
  const ownership = val(lines._unitsOwnership);
  if (!out.operatingPartnershipUnits && ownership !== null && ownership > 0 && ownership < 0.5 && shareCount) {
    out.operatingPartnershipUnits = derived(
      (shareCount * ownership) / (1 - ownership),
      `Approximate: ${count(shareCount)} shares × ${(ownership * 100).toFixed(2)}% held by others ÷ ${((1 - ownership) * 100).toFixed(2)}% held by the REIT`,
    );
  }
  if (!out.netIncomeToUnits && out.netIncomeToCommon && unitCount !== null && unitCount > 0 && shareCount) {
    const common = out.netIncomeToCommon.value;
    out.netIncomeToUnits = derived(
      (common * unitCount) / shareCount,
      `Pro rata to the operating partnership's units: net income to common ${money(common)} × ${count(unitCount)} units ÷ ${count(shareCount)} shares`,
    );
  }

  // Nareit FFO: net income to common + real estate depreciation − gains on sale + impairments + the units' share.
  const common = out.netIncomeToCommon;
  const depreciation = out.realEstateDepreciation;
  if (common && depreciation) {
    const gains = val(out.gainsOnSale);
    const impairments = val(out.impairments);
    const units = val(out.netIncomeToUnits);
    const parts = [
      `net income to common ${money(common.value)}`,
      `+ real estate depreciation and amortization ${money(depreciation.value)}`,
      gains === null ? "− gains on sale (none tagged)" : `− gains on sale ${money(gains)}`,
      impairments === null ? "+ impairments (none tagged)" : `+ impairments ${money(impairments)}`,
      units === null ? "+ the operating partnership units' share (none tagged)" : `+ the operating partnership units' share ${money(units)}`,
    ];
    out.ffo = derived(common.value + depreciation.value - (gains ?? 0) + (impairments ?? 0) + (units ?? 0), `Nareit FFO: ${parts.join(" ")}`);
  }

  // AFFO, approximate: FFO − straight-line rent − recurring capital expenditure; where no filing tags the capital
  // expenditure, a share of net operating income by sub-industry (the analyst's default).
  if (out.ffo) {
    const straightLine = val(out.straightLineRent);
    const tagged = val(out.recurringCapex);
    const noi = val(out.netOperatingIncome);
    const { share, family } = recurringCapexShare(group);
    const capex = tagged ?? (noi !== null ? noi * share : null);
    if (capex !== null) {
      const capexText =
        tagged !== null
          ? `recurring capital expenditure ${money(tagged)}`
          : `recurring capital expenditure ${money(capex)} (not tagged: ${pct(share)} of net operating income, the ${family} default)`;
      const straightLineText = straightLine === null ? "straight-line rent (none tagged)" : `straight-line rent ${money(straightLine)}`;
      out.affo = derived(out.ffo.value - (straightLine ?? 0) - capex, `Approximate AFFO: FFO ${money(out.ffo.value)} − ${straightLineText} − ${capexText}`);
    }
  }

  return out;
}

/** The reit block: the rules read for every period, the derivations applied, balance lines carried to the last twelve months. */
export function reitSector(context: SectorContext): SectorBlockOf<"reit"> | undefined {
  const read = context.read(REIT_RULES);
  if (read.annual.length === 0) return undefined;
  // A REIT that tags its real estate as real estate in any period: property and equipment net is not its properties.
  const periods = [...read.annual, ...read.quarterly, ...(read.ltm ? [read.ltm] : [])];
  if (periods.some(({ lines }) => realEstateTagged(lines))) {
    for (const { lines } of periods) if (isPpeNet(lines.realEstateNet)) lines.realEstateNet = null;
  }
  const group = universeEntry(context.ticker)?.group ?? null;
  const build = ({ header, lines }: { header: SectorHeader; lines: SectorLinesRead }): SectorStatement<"reit"> => ({
    ...header,
    ...reitLines({ lines, base: basePeriod(context.base, header), derived: context.derived, group }),
  });
  const annual = read.annual.map(build);
  const quarterly = read.quarterly.map(build);
  // Balance lines the latest 10-Q leaves out are carried from the annual report before the derivations run, so the
  // units' share of income and the rest see them.
  let ltm: SectorStatement<"reit"> | null = null;
  if (read.ltm) {
    const lastYear = annual.at(-1)!;
    const lines: SectorLinesRead = { ...read.ltm.lines };
    const carry = (key: keyof ReitLines): void => {
      const yearValue = lastYear[key];
      if (yearValue) lines[key] = context.derived(yearValue.value, `As at ${lastYear.date}, ${CARRIED}`);
    };
    for (const key of CARRIED_FORWARD) if (!lines[key]) carry(key);
    // Cost and accumulated depreciation as a pair: where the quarter lacks either, both are the annual report's.
    const pairAtQuarter = lines.realEstateAtCost && lines.accumulatedDepreciation && dateOf(lines.realEstateAtCost) === dateOf(lines.accumulatedDepreciation);
    if (!pairAtQuarter) {
      lines.realEstateAtCost = null;
      lines.accumulatedDepreciation = null;
      carry("realEstateAtCost");
      carry("accumulatedDepreciation");
    }
    // Net real estate: the quarter's, else (no tag and no same-date pair at the quarter) the annual report's.
    if (!lines.realEstateNet && !pairAtQuarter) carry("realEstateNet");
    ltm = build({ header: read.ltm.header, lines });
  }
  return { kind: "reit", annual, quarterly, ltm };
}
