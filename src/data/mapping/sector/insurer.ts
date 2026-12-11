// =============================================================================
// THE INSURER LINES
// A property and casualty insurer's, reinsurer's, life insurer's or multi-line
// insurer's own lines (data/sector/insurer.ts), read for every period the base
// statements show, through the same resolver. Each line lists its tags in
// priority order, its own filed tag (DeepValueSector_<line>, where a cited rule
// in sectorSupplements/insurer.ts supplies it) first. Lines no tag gives are
// derived where an insurance analyst would derive them, each with its formula:
// the combined ratio, book value excluding AOCI, common equity, and reserves
// where a filer tags its loss reserves and policy benefits apart.
// Owned by the insurer data builder.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import { INSURER_LINES, NO_COMBINED_RATIO_WARNING, type InsurerLines } from "@/data/sector/insurer";
import type { SectorBlockOf, SectorHeader, SectorLines, SectorStatement } from "@/data/sector";
import { universeEntry } from "@/data/universe";
import { sectorTag } from "../applySupplements";
import type { LineRule, StatementKind, TagCandidate } from "../lineItems";
import type { SectorContext, SectorLinesRead } from "./context";

type Unit = LineRule["unit"];

/** A rule whose first tag is the line's own, where a cited rule files its figure. */
function rule(statement: StatementKind, line: string, tags: (string | TagCandidate)[], options: { unit?: Unit; additive?: boolean; pick?: LineRule["pick"] } = {}): LineRule {
  return {
    line,
    statement,
    unit: options.unit ?? "USD",
    additive: options.additive ?? statement !== "balance",
    candidates: [{ tag: sectorTag(line) }, ...tags.map((tag) => (typeof tag === "string" ? { tag } : tag))],
    ...(options.pick ? { pick: options.pick } : {}),
  };
}

/** A helper line, read only to derive an insurer line (never shown); like a line, its own filed tag comes first. */
const helper = (statement: StatementKind, line: string, tags: (string | TagCandidate)[], unit: Unit = "USD"): LineRule => rule(statement, line, tags, { unit });

// ── Families ──────────────────────────────────────────────────────────────────
// The runbook's families (section 5, "S4 Insurers"), from the index's GICS sub-industry: P&C, reinsurer, multi-line,
// life, and Ameriprise alone (an asset manager with a life insurer, filed under asset management).

export type InsurerFamily = "pc" | "reinsurer" | "multiline" | "life" | "assetManager";

export function insurerFamily(group: string | null | undefined): InsurerFamily {
  if (!group) return "pc";
  if (/reinsurance/i.test(group)) return "reinsurer";
  if (/multi-line/i.test(group)) return "multiline";
  if (/life/i.test(group)) return "life";
  if (/property|casualty/i.test(group)) return "pc";
  return "assetManager";
}

/**
 * The families whose results are read as underwriting: losses and expenses against premiums earned. A life insurer's
 * benefits are set by long-duration contracts priced with investment income, and Ameriprise earns mostly fees, so a
 * combined ratio would not measure either; theirs is left empty.
 */
export const UNDERWRITING_FAMILIES: readonly InsurerFamily[] = ["pc", "reinsurer", "multiline"];

export const INSURER_RULES: LineRule[] = [
  // ── Income statement ──────────────────────────────────────────────────────
  // Net premiums earned. Ameriprise tags none: its "premiums, policy and contract charges" are read in their place.
  rule("income", "premiumsEarned", [
    "PremiumsEarnedNet",
    "PremiumsEarnedNetPropertyAndCasualty",
    { tag: "InsuranceServicesRevenue", fallback: true, note: "premiums, policy and contract charges: the filer tags no premiums earned apart" },
  ]),
  // Losses and loss adjustment expenses, or policyholder benefits and claims: the income statement's line, net of
  // reinsurance. A filer with a life book may tag its long-duration benefits apart (Chubb's policy benefits): those are
  // added below.
  rule("income", "claimsIncurred", ["PolicyholderBenefitsAndClaimsIncurredNet", "IncurredClaimsPropertyCasualtyAndLiability"]),
  helper("income", "_policyBenefits", ["LiabilityForFuturePolicyBenefitsPeriodExpense"]),
  // Premiums and claims a filer's quarterly reports tag only by line of business (Allstate): a cited rule adds the lines
  // up under these, read where the plain tag has no figure for the period.
  helper("income", "_premiumsByLine", []),
  helper("income", "_claimsByLine", []),
  // A filer's own underwriting charges outside its expense lines (Progressive's Florida policyholder credit expense) and
  // the fees it nets against its expenses in its combined ratio (Progressive's fees and other revenues): cited rules.
  helper("income", "_underwritingCharges", []),
  helper("income", "_underwritingFeesNetted", []),
  // Amortisation of deferred acquisition costs. Schedule III's figure stands in where the income statement's carries a
  // company tag (W. R. Berkley from 2025).
  // Everest tags its commission, brokerage, taxes and fees as selling expense (3,461m in 2025, Schedule III's figure).
  rule("income", "acquisitionCosts", [
    "DeferredPolicyAcquisitionCostAmortizationExpense",
    "AmortizationOfDeferredPolicyAcquisitionCosts",
    { tag: "SellingAndMarketingExpense", note: "commission, brokerage, taxes and fees: the reinsurer's acquisition costs" },
    "SupplementaryInsuranceInformationAmortizationOfDeferredPolicyAcquisitionCosts",
  ]),
  // Other underwriting expense: the filer's own underwriting line first; then its other operating costs (Arch, Allstate),
  // its administrative expenses (Chubb), or its general and administrative expenses (Travelers, Hartford, AIG). Some of
  // those carry costs outside underwriting, which a cited rule corrects where the filing gives the underwriting part.
  rule("income", "otherUnderwritingExpense", [
    "OtherUnderwritingExpense",
    "OtherCostAndExpenseOperating",
    "GeneralAndAdministrativeExpense",
    "SellingGeneralAndAdministrativeExpense",
  ]),
  // Acquisition costs and other underwriting expense filed as one line, where a filer does (only a cited rule fills it).
  rule("income", "underwritingExpenses", []),
  // Prior-year reserve development: the reserve roll-forward's incurred losses for prior years, else Schedule VI's.
  // Positive is adverse, negative favourable, as filed.
  rule("income", "priorYearDevelopment", [
    "LiabilityForUnpaidClaimsAndClaimsAdjustmentExpenseIncurredClaimsPriorYears",
    "SupplementalInformationForPropertyCasualtyInsuranceUnderwritersPriorYearClaimsAndClaimsAdjustmentExpense",
    "SecSchedule1218SupplementalInformationPropertyCasualtyInsuranceUnderwritersPriorYearClaimAndClaimAdjustmentExpense",
  ]),
  // Net investment income, after investment expenses. InvestmentIncomeNet comes last: Progressive uses it for net
  // investment income plus its realized gains (4,276m against 3,549m in 2025).
  rule("income", "netInvestmentIncome", ["NetInvestmentIncome", { tag: "InvestmentIncomeNet", fallback: true }]),
  // Realized and unrealized investment gains through net income.
  rule("income", "realizedGains", ["RealizedInvestmentGainsLosses", "GainLossOnInvestments", "DebtAndEquitySecuritiesGainLoss", "GainLossOnSaleOfInvestments"]),
  rule("income", "netIncomeToCommon", ["NetIncomeLossAvailableToCommonStockholdersBasic"]),
  // Discontinued operations, net of tax, the parent's share first: inside net income to common. Read so the return on
  // book can leave out the result of the year a business is sold (Allstate 2021: a 3,612m loss on selling Allstate Life
  // and Allstate Life of New York, IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity, 10-K
  // 0000899051-24-000013; Assurant 2021: 758.9m, mostly the gain on Global Preneed, 10-K 0001267238-22-000006).
  rule("income", "discontinuedOperations", ["IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity", "IncomeLossFromDiscontinuedOperationsNetOfTax"]),
  helper("income", "_preferredDividends", ["PreferredStockDividendsIncomeStatementImpact", "DividendsPreferredStock", "PreferredStockDividendsAndOtherAdjustments"]),
  // Per share, added up over a period like an amount (the year is the sum of its quarters' dividends).
  rule("income", "dividendsDeclaredPerShare", ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"], { unit: "USD/shares", additive: true }),
  // The filer's own combined ratio, where it tags one (Progressive, for its underwriting operations, by a cited rule).
  rule("income", "combinedRatio", ["CombinedRatio"], { unit: "pure", additive: false }),

  // ── Balance sheet ─────────────────────────────────────────────────────────
  // Total investments as the balance sheet shows them. Separate account assets are not among them (they are tagged
  // apart and belong to the contract holders). Aflac and Everest tag only investments and cash together.
  rule("balance", "investments", ["Investments"]),
  helper("balance", "_investmentsAndCash", ["InvestmentsAndCash"]),
  // Reserves: the balance sheet's loss and loss adjustment expense reserves, and its future policy benefits, added up
  // where a filer tags both (a P&C insurer with a life book, or a life insurer's claim liabilities); or the filer's one
  // line for both where it is the larger.
  rule("balance", "reserves", []),
  helper("balance", "_lossReserves", ["LiabilityForClaimsAndClaimsAdjustmentExpense", "LiabilityForUnpaidClaimsAndClaimsAdjustmentExpenseGross"]),
  helper("balance", "_futurePolicyBenefits", ["LiabilityForFuturePolicyBenefits"]),
  helper("balance", "_benefitsAndClaims", ["LiabilityForFuturePolicyBenefitsAndUnpaidClaimsAndClaimsAdjustmentExpense"]),
  rule("balance", "aoci", ["AccumulatedOtherComprehensiveIncomeLossNetOfTax"]),
  // The balance sheet's preferred stock at its carrying amount (with its paid-in capital where the filer shows it so).
  rule(
    "balance",
    "preferredStock",
    ["PreferredStockIncludingAdditionalPaidInCapitalNetOfDiscount", "PreferredStockIncludingAdditionalPaidInCapital", "PreferredStockValue", "PreferredStockValueOutstanding"],
    { pick: "largest" },
  ),
  helper("balance", "_preferredShares", ["PreferredStockSharesOutstanding"], "shares"),
  helper("balance", "_preferredLiquidation", ["PreferredStockLiquidationPreferenceValue"]),
  rule("balance", "separateAccountAssets", ["SeparateAccountAssets"]),
  rule("balance", "sharesOutstanding", ["CommonStockSharesOutstanding"], { unit: "shares" }),
  helper("balance", "_sharesIssued", ["CommonStockSharesIssued"], "shares"),
  helper("balance", "_treasuryShares", ["TreasuryStockCommonShares", "TreasuryStockShares"], "shares"),
];

/**
 * Companies whose combined ratio is left empty, and why: their consolidated premiums and expenses are not one
 * underwriting business's. Shown with the company's statements as a note.
 */
export const NO_COMBINED_RATIO: Readonly<Record<string, string>> = {
  L: "Loews consolidates CNA, Boardwalk Pipelines and Loews Hotels: its claims include CNA's long-term care benefits and its expenses the other businesses', so no combined ratio is worked out from the consolidated figures. Loews is valued as an insurer, with this note.",
  AIZ: "Assurant's underwriting, selling, general and administrative expenses (one line) also serve its fee income (1.9bn of 12.8bn of revenue in 2025), so a combined ratio on premiums alone would overstate its costs; none is worked out.",
};

/**
 * Families whose combined ratio is left empty, and why (UNDERWRITING_FAMILIES leaves them out): the note goes with the
 * company's statements, as NO_COMBINED_RATIO's does, so the views and the filing check follow the data. None of the
 * five life insurers' or Ameriprise's FY2025 10-Ks states a combined ratio (the filing check, K7).
 */
export const NO_COMBINED_RATIO_FAMILY: Readonly<Partial<Record<InsurerFamily, string>>> = {
  life: "A life insurer's benefits include the build of its long-duration policy reserves, priced with the investment income on the assets behind them, so losses and expenses against premiums do not measure its underwriting: no combined ratio is worked out, and its 10-K states none.",
  assetManager:
    "Ameriprise earns mostly advice and asset-management fees, and its general and administrative expenses serve them rather than the small insurance book its premiums come from: no combined ratio is worked out, and its 10-K states none.",
};

/** Why the combined ratio is left empty for a company, or null where it is worked out. */
export const noCombinedRatioReason = (ticker: string, family: InsurerFamily): string | null => NO_COMBINED_RATIO[ticker] ?? NO_COMBINED_RATIO_FAMILY[family] ?? null;

/**
 * Filers whose liability for unpaid claims (LiabilityForClaimsAndClaimsAdjustmentExpense) already sits inside their
 * future policy benefits, so adding the two counts the claims twice: their reserves are the future policy benefits
 * line alone, as Aflac's and Prudential's are, from the balance sheet date given (null: every period). Each cites the
 * filing that says so. Prudential and Principal tag the one line for both (LiabilityForFuturePolicyBenefitsAndUnpaid
 * ClaimsAndClaimsAdjustmentExpense, read as is); Globe Life's policy claims are a balance sheet line of their own
 * (540.8m at the end of 2025 beside future policy benefits of 19,169.7m), so its two are added.
 */
export const CLAIMS_INSIDE_POLICY_BENEFITS: Readonly<Record<string, { from: string | null; why: string }>> = {
  MET: {
    from: null,
    why:
      "MetLife's balance sheet has no unpaid-claims line: its 10-K filed 2026-02-19 (0001099219-26-000013, note 4) states the total liability for unpaid claims " +
      "and claim adjustment expense, 17,130m at the end of 2025, \"includes $ 8.3 billion of FPBs and $ 8.8 billion of other policy-related balances\". " +
      "Its reserves are the future policy benefits line (208,855m), not that plus the 17,130m.",
  },
  AFL: {
    from: "2022-12-31",
    why:
      "Aflac's future policy benefits on the long-duration targeted improvements (from the balances restated at 2022-12-31) are \"an integrated LFPB reserve that " +
      "represents all payments under the contract including future expected claims, unpaid policy claims and related expenses\" (10-K filed 2026-02-25, " +
      "0001628280-26-011402). The only unpaid claims tagged at 2022-12-31 (4,561m, 10-K filed 2023-02-24, 0000004977-23-000055) are on the earlier basis, " +
      "so they are not added to the restated 88,241m. Before then the two were separate lines of the same balance sheet, and are added.",
  },
};

/** Lines the mapping works out from others; never read from a tag. */
export const DERIVED_ONLY: ReadonlySet<keyof InsurerLines> = new Set<keyof InsurerLines>(["commonEquity", "bookValueExcludingAoci"]);

const tagOf = (value: SourcedValue): string => (value.source.kind === "reported" ? value.source.tag : "derived");
const pct = (ratio: number): string => `${(ratio * 100).toFixed(1)}%`;
const millions = (n: number): string => `${Math.round(n / 1e6).toLocaleString("en-US")}m`;

/** One period: the tags read for it and the base statements of the same period. */
export interface InsurerPeriod {
  header: SectorHeader;
  lines: SectorLinesRead;
  family: InsurerFamily;
  /** The combined ratio is left empty for this company (NO_COMBINED_RATIO says why). */
  noCombinedRatio?: boolean;
  /** The unpaid claims sit inside the future policy benefits at this date (CLAIMS_INSIDE_POLICY_BENEFITS says why). */
  claimsInsideBenefits?: boolean;
  income: { netIncome?: SourcedValue | null; weightedAverageSharesOutDiluted?: SourcedValue | null } | null;
  balance: { totalStockholdersEquity?: SourcedValue | null; sharesOutstanding?: SourcedValue | null; cashAndCashEquivalents?: SourcedValue | null } | null;
}

/** The combined ratio worked out from its parts: (claims + underwriting expenses) ÷ premiums earned. Null where a part is missing. */
export function derivedCombinedRatio(
  out: Pick<SectorLines<InsurerLines>, "claimsIncurred" | "underwritingExpenses" | "premiumsEarned">,
  context: Pick<SectorContext, "derived">,
): SourcedValue | null {
  const [claims, expenses, premiums] = [out.claimsIncurred, out.underwritingExpenses, out.premiumsEarned];
  if (!claims || !expenses || !premiums || !(premiums.value > 0)) return null;
  const ratio = (claims.value + expenses.value) / premiums.value;
  return context.derived(
    ratio,
    `(Claims ${millions(claims.value)} + underwriting expenses ${millions(expenses.value)}) ÷ premiums earned ${millions(premiums.value)} = ${pct(ratio)}`,
  );
}

/**
 * Shares issued less treasury shares, or null where either is untagged, treasury is not below issued, or the result is
 * more than a fifth away from the period's diluted share count (where one is given).
 */
export function issuedLessTreasury(issued: number | null, treasury: number | null, diluted: number | null): number | null {
  if (issued === null || treasury === null || !(issued > 0) || treasury < 0 || treasury >= issued) return null;
  const net = issued - treasury;
  if (diluted && diluted > 0 && Math.abs(net - diluted) > diluted * 0.2) return null;
  return net;
}

/**
 * One period's insurer lines from the tags read and the base statements: each line as read, else derived as an
 * insurance analyst would, with its formula. Pure.
 */
export function insurerLines(period: InsurerPeriod, context: Pick<SectorContext, "derived">): SectorLines<InsurerLines> {
  const { lines, income, balance, family } = period;
  const get = (line: string): SourcedValue | null => lines[line] ?? null;
  const val = (line: string): number | null => get(line)?.value ?? null;
  const d = context.derived;
  const out = Object.fromEntries(INSURER_LINES.map((line) => [line, DERIVED_ONLY.has(line) ? null : get(line)])) as SectorLines<InsurerLines>;

  // Premiums and claims tagged only by line of business, where the plain tag has no figure (Allstate's 10-Qs).
  if (!out.premiumsEarned) out.premiumsEarned = get("_premiumsByLine");
  if (!out.claimsIncurred) out.claimsIncurred = get("_claimsByLine");

  // Claims: a life book's policy benefits, tagged apart from the losses, are part of them (Chubb).
  const benefits = get("_policyBenefits");
  if (out.claimsIncurred && benefits && tagOf(out.claimsIncurred) !== sectorTag("claimsIncurred")) {
    out.claimsIncurred = d(
      out.claimsIncurred.value + benefits.value,
      `Losses and loss expenses (${tagOf(out.claimsIncurred)}) + policy benefits on long-duration contracts (LiabilityForFuturePolicyBenefitsPeriodExpense)`,
    );
  }

  // Underwriting expenses: the filer's one line, else acquisition costs plus other underwriting expense.
  if (!out.underwritingExpenses && out.acquisitionCosts && out.otherUnderwritingExpense) {
    // Plus the filer's own underwriting charges, less the fees it nets against its expenses, where a cited rule reads them.
    const [charges, fees] = [get("_underwritingCharges"), get("_underwritingFeesNetted")];
    out.underwritingExpenses = d(
      out.acquisitionCosts.value + out.otherUnderwritingExpense.value + (charges?.value ?? 0) - (fees?.value ?? 0),
      `Acquisition costs (${tagOf(out.acquisitionCosts)}) + other underwriting expense (${tagOf(out.otherUnderwritingExpense)})` +
        (charges ? ` + ${tagOf(charges)}` : "") +
        (fees ? ` − fees netted against expenses (${tagOf(fees)})` : ""),
    );
  } else if (out.underwritingExpenses && out.underwritingExpenses.source.kind === "reported") {
    // The filer's one line stands; a general other-expense tag that does not fit inside it (Berkley's quarterly
    // operating costs, Cincinnati's non-insurance costs) is replaced by the line less acquisition costs, or dropped.
    const [total, acquisition, other] = [out.underwritingExpenses.value, out.acquisitionCosts?.value ?? null, out.otherUnderwritingExpense?.value ?? null];
    const fits = acquisition !== null && other !== null && Math.abs(acquisition + other - total) <= Math.abs(total) * 0.02;
    if (!fits) {
      out.otherUnderwritingExpense =
        acquisition !== null && acquisition < total
          ? d(total - acquisition, `Underwriting expenses (${tagOf(out.underwritingExpenses)}) − acquisition costs (${tagOf(out.acquisitionCosts!)})`)
          : null;
    }
  }

  // The combined ratio: the filer's own where tagged (a year or a quarter), else derived; the last twelve months always
  // derived from their sums (a tagged ratio is a quarter's or a year's, not the twelve months'). None for a life insurer
  // or Ameriprise.
  if (!UNDERWRITING_FAMILIES.includes(family) || period.noCombinedRatio) out.combinedRatio = null;
  else if (period.header.period === "LTM" || !out.combinedRatio) out.combinedRatio = derivedCombinedRatio(out, context);

  // Investments: investments and cash less cash, where the filer tags no investments total (Aflac, Everest).
  const cash = balance?.cashAndCashEquivalents ?? null;
  const both = get("_investmentsAndCash");
  if (!out.investments && both && cash) {
    out.investments = d(both.value - cash.value, `Investments and cash (InvestmentsAndCash) − cash and cash equivalents (${tagOf(cash)})`);
  }

  // Reserves: loss reserves + future policy benefits, or the filer's one line for both where that is larger; the future
  // policy benefits alone where the unpaid claims sit inside them (MetLife; Aflac from its restated 2022 balances).
  if (!out.reserves) {
    const [loss, fpb, combined] = [get("_lossReserves"), get("_futurePolicyBenefits"), get("_benefitsAndClaims")];
    const sum = (loss?.value ?? 0) + (fpb?.value ?? 0);
    if (period.claimsInsideBenefits && fpb && !combined) out.reserves = fpb;
    else if (combined && combined.value >= sum) out.reserves = combined;
    else if (loss && fpb && fpb.value > 0 && loss.value > 0) {
      out.reserves = d(sum, `Loss and loss adjustment expense reserves (${tagOf(loss)}) + future policy benefits (${tagOf(fpb)})`);
    } else out.reserves = loss ?? fpb ?? combined;
  }

  // Preferred stock: a filer that carries its preferred in paid-in capital tags a par of nil (MetLife): its liquidation
  // value stands instead where shares are outstanding. None, where no preferred is tagged and none was paid a dividend.
  const preferredDividends = get("_preferredDividends");
  if (out.preferredStock?.value === 0 && (val("_preferredShares") ?? 0) > 0 && (val("_preferredLiquidation") ?? 0) > 0) {
    out.preferredStock = d(
      val("_preferredLiquidation")!,
      "Preferred stock at its liquidation preference (PreferredStockLiquidationPreferenceValue): the balance sheet carries it in paid-in capital at a par of nil",
    );
  }
  if (!out.preferredStock && (!preferredDividends || preferredDividends.value === 0)) {
    out.preferredStock = d(0, "No preferred stock tagged and no preferred dividends in the period: taken as none");
  }

  // Net income to common: net income less preferred dividends where the filer tags no available-to-common figure.
  const netIncome = income?.netIncome ?? null;
  if (!out.netIncomeToCommon && netIncome) {
    if (preferredDividends) out.netIncomeToCommon = d(netIncome.value - preferredDividends.value, `Net income − preferred dividends (${tagOf(preferredDividends)})`);
    else if (out.preferredStock?.value === 0) out.netIncomeToCommon = d(netIncome.value, "Net income: no preferred stock");
  }

  // Common equity, and book value excluding AOCI (the life insurers' measure: unrealised losses on bonds held to match
  // long liabilities, and the discount-rate effect on those liabilities, are left out).
  const equity = balance?.totalStockholdersEquity ?? null;
  if (equity && out.preferredStock) {
    out.commonEquity =
      out.preferredStock.value === 0 ? d(equity.value, "Shareholders' equity: no preferred stock") : d(equity.value - out.preferredStock.value, "Shareholders' equity − preferred stock");
  }
  if (out.commonEquity && out.aoci) {
    out.bookValueExcludingAoci = d(out.commonEquity.value - out.aoci.value, `Common equity − accumulated other comprehensive income (${tagOf(out.aoci)})`);
  }

  // Discontinued operations: kept only for a fiscal year or the last twelve months (the periods a return on book is
  // measured over) with a result, so a filer that tags a nil figure, or none, carries no such line. A quarter is left
  // out: later 10-Qs restate earlier quarters for a business classified as held for sale after the year's 10-K, which
  // then shows none for the year (Hartford's 2025 quarters, restated in its 2026 10-Qs).
  const periodic = period.header.period === "FY" || period.header.period === "LTM";
  if (!periodic || !out.discontinuedOperations || out.discontinuedOperations.value === 0) delete out.discontinuedOperations;

  // Shares outstanding: the base statements' count (the cover page's for the last twelve months).
  const baseShares = balance?.sharesOutstanding ?? null;
  if (baseShares && (period.header.period === "LTM" || !out.sharesOutstanding)) out.sharesOutstanding = baseShares;
  // Shares issued less treasury shares, where both are tagged and the difference is a plausible count (within a fifth
  // of the period's diluted shares, where stated): for filers that tag no count outstanding at the year end (Hartford,
  // Cincinnati), and for those that tag their shares issued as outstanding (Everest: 74.4m issued, 33.7m in treasury,
  // at the end of 2025; Globe Life). Berkley tags its count outstanding as issued, with more in treasury: left alone.
  if (period.header.period !== "LTM") {
    const net = issuedLessTreasury(val("_sharesIssued"), val("_treasuryShares"), income?.weightedAverageSharesOutDiluted?.value ?? null);
    const shares = out.sharesOutstanding;
    const issued = val("_sharesIssued");
    const treasuryTag = get("_treasuryShares") ? tagOf(get("_treasuryShares")!) : "";
    if (net !== null && !shares) {
      out.sharesOutstanding = d(net, `Common shares issued (CommonStockSharesIssued) − shares in treasury (${treasuryTag}); no count outstanding is tagged at the date`);
    } else if (shares) {
      // The count tagged as outstanding is the shares issued: it equals the issued count, or (with no issued count
      // tagged) it is more than a fifth above the diluted shares while it less treasury is within a fifth of them.
      const diluted = income?.weightedAverageSharesOutDiluted?.value ?? null;
      const sameAsIssued = issued !== null && Math.abs(shares.value - issued) <= issued * 0.001;
      const farFromDiluted = issued === null && diluted !== null && diluted > 0 && Math.abs(shares.value - diluted) > diluted * 0.2;
      const fixed = sameAsIssued || farFromDiluted ? issuedLessTreasury(shares.value, val("_treasuryShares"), diluted) : null;
      if (fixed !== null && fixed !== shares.value && (sameAsIssued ? true : diluted !== null)) {
        out.sharesOutstanding = d(
          fixed,
          `Common shares issued (${tagOf(shares)}, tagged as outstanding) − shares in treasury (${treasuryTag}): the filer tags its shares issued as outstanding`,
        );
      }
    }
  }
  return out;
}

/**
 * A year's dividends declared per share as the sum of its four quarters', where the filer tags only quarterly figures.
 * Only where all four quarters of the fiscal year are shown with a figure. Fills the year's statement in place.
 */
export function yearDividendsFromQuarters(year: SectorStatement<"insurer">, quarters: SectorStatement<"insurer">[], context: Pick<SectorContext, "derived">): void {
  if (year.dividendsDeclaredPerShare || year.period !== "FY") return;
  const parts = (["Q1", "Q2", "Q3", "Q4"] as const).map((q) => quarters.find((s) => s.fiscalYear === year.fiscalYear && s.period === q && s.date <= year.date)?.dividendsDeclaredPerShare ?? null);
  if (parts.some((part) => part === null)) return;
  const values = parts.map((part) => part!.value);
  year.dividendsDeclaredPerShare = context.derived(
    values.reduce((a, b) => a + b, 0),
    `Dividends declared per share, the sum of the four quarters' (${values.map((v, i) => `Q${i + 1} ${v.toFixed(2)}`).join(" + ")}): the filer tags no figure for the year`,
  );
}

const DAY_MS = 86_400_000;

/**
 * The last twelve months' dividends declared per share where neither they nor the last fiscal year's can be read, for
 * a filer that tags them in its quarters but not for the year (Travelers: CommonStockDividendsPerShareDeclared in its
 * 10-Qs, none in its 10-K for 2025, so the fourth quarter of 2025 and the twelve months cannot be formed). The four
 * quarters ending at the twelve months' date where all four are tagged; else the twelve months' dividends paid to common
 * shareholders over the weighted average shares, marked as paid rather than declared. Fills the statement in place.
 */
export function ltmDividendsFallback(
  ltm: SectorStatement<"insurer">,
  lastYear: SectorStatement<"insurer"> | null,
  quarterly: SectorStatement<"insurer">[],
  base: { dividendsPaid?: SourcedValue | null; weightedAverageSharesOut?: SourcedValue | null },
  context: Pick<SectorContext, "derived">,
): void {
  if (ltm.dividendsDeclaredPerShare || lastYear?.dividendsDeclaredPerShare || !quarterly.some((q) => q.dividendsDeclaredPerShare)) return;
  const end = Date.parse(ltm.date);
  const quarters = quarterly.filter((q) => Date.parse(q.date) <= end && Date.parse(q.date) > end - 355 * DAY_MS);
  if (quarters.length === 4 && quarters.every((q) => q.dividendsDeclaredPerShare)) {
    const values = quarters.map((q) => q.dividendsDeclaredPerShare!.value);
    ltm.dividendsDeclaredPerShare = context.derived(
      values.reduce((a, b) => a + b, 0),
      `Dividends declared per share, the sum of the four quarters to ${ltm.date} (${quarters.map((q, i) => `${q.period} ${q.fiscalYear} ${values[i]!.toFixed(2)}`).join(" + ")}): the twelve months cannot be rolled from the fiscal year, which is not tagged`,
    );
    return;
  }
  const [paid, shares] = [base.dividendsPaid ?? null, base.weightedAverageSharesOut ?? null];
  if (!paid || !shares || !(shares.value > 0) || paid.value === 0) return;
  const missing = quarters.length === 4 ? quarters.filter((q) => !q.dividendsDeclaredPerShare).map((q) => `${q.period} ${q.fiscalYear}`) : [];
  ltm.dividendsDeclaredPerShare = context.derived(
    Math.abs(paid.value) / shares.value,
    `Dividends paid to common shareholders over the last twelve months (${millions(Math.abs(paid.value))}: ${paid.source.kind === "derived" ? paid.source.formula : tagOf(paid)}) ` +
      `÷ weighted average shares (${tagOf(shares)}, ${(shares.value / 1e6).toFixed(1)}m): ` +
      `paid, not declared. The filer tags no dividends per share for the fiscal year${missing.length ? ` or for ${missing.join(", ")}` : ""}, so neither the twelve months nor the four quarters can be summed`,
  );
}

/** Balance lines a quarterly filing often leaves out: the last twelve months take the latest annual figure, marked so. */
const CARRIED = ["_lossReserves", "_futurePolicyBenefits", "_benefitsAndClaims", "reserves", "separateAccountAssets", "preferredStock", "_preferredShares", "_preferredLiquidation"] as const;

export function insurerSector(context: SectorContext): SectorBlockOf<"insurer"> {
  const read = context.read(INSURER_RULES);
  const { base } = context;
  const family = insurerFamily(universeEntry(context.ticker)?.group);
  const noCombinedRatio = context.ticker in NO_COMBINED_RATIO;
  const claimsInside = CLAIMS_INSIDE_POLICY_BENEFITS[context.ticker] ?? null;
  const claimsInsideBenefits = (date: string): boolean => claimsInside !== null && (claimsInside.from === null || date >= claimsInside.from);
  const at = <T extends { date: string }>(list: T[], date: string): T | null => list.find((s) => s.date === date) ?? null;
  const statement = (header: SectorHeader, lines: SectorLines<InsurerLines>): SectorStatement<"insurer"> => ({ ...header, ...lines });

  const annual = read.annual.map(({ header, lines }) =>
    statement(header, insurerLines({ header, lines, family, noCombinedRatio, claimsInsideBenefits: claimsInsideBenefits(header.date), income: at(base.annual.incomeStatements, header.date), balance: at(base.annual.balanceSheets, header.date) }, context)),
  );
  const quarterly = read.quarterly.map(({ header, lines }) =>
    statement(header, insurerLines({ header, lines, family, noCombinedRatio, claimsInsideBenefits: claimsInsideBenefits(header.date), income: at(base.quarterly.incomeStatements, header.date), balance: at(base.quarterly.balanceSheets, header.date) }, context)),
  );
  for (const year of annual) yearDividendsFromQuarters(year, quarterly, context);

  let ltm: SectorStatement<"insurer"> | null = null;
  if (read.ltm) {
    const { header } = read.ltm;
    // Some filers state their reserves by kind, their separate accounts or their preferred stock only in the 10-K:
    // where the latest quarterly filing does not, the twelve months carry the latest annual figure, marked so. A part
    // of the reserves is carried only where the quarter states no reserves line at all (else the parts would mix dates).
    const lastYear = read.annual.filter((year) => year.header.date <= header.date).at(-1) ?? null;
    const lines: SectorLinesRead = { ...read.ltm.lines };
    const quarterReserves = (["reserves", "_lossReserves", "_futurePolicyBenefits", "_benefitsAndClaims"] as const).some((line) => lines[line]);
    const carried: string[] = [];
    for (const line of CARRIED) {
      const prior = lastYear?.lines[line] ?? null;
      if (lines[line] || !prior || lastYear!.header.date === header.date) continue;
      if (quarterReserves && (line === "reserves" || line === "_lossReserves" || line === "_futurePolicyBenefits" || line === "_benefitsAndClaims")) continue;
      lines[line] = context.derived(prior.value, `As at ${lastYear!.header.date}, from the annual report; the latest quarterly filing does not state it`);
      carried.push(line.replace(/^_/, ""));
    }
    ltm = statement(header, insurerLines({ header, lines, family, noCombinedRatio, claimsInsideBenefits: claimsInsideBenefits(header.date), income: base.ltm.incomeStatement, balance: base.ltm.balanceSheet }, context));
    const lastAnnual = annual.filter((year) => year.date <= header.date).at(-1) ?? null;
    ltmDividendsFallback(
      ltm,
      lastAnnual,
      quarterly,
      { dividendsPaid: base.ltm.cashFlowStatement?.dividendsPaid ?? null, weightedAverageSharesOut: base.ltm.incomeStatement?.weightedAverageSharesOut ?? null },
      context,
    );
    if (carried.length) {
      context.warn({
        code: "insurer-lines-carried-forward",
        severity: "info",
        period: "LTM",
        message: `The latest quarterly filing does not state ${carried.join(", ")}: the last twelve months carry the figures of the annual report to ${lastYear!.header.date}.`,
      });
    }
  }
  if (claimsInside) {
    context.warn({ code: "insurer-claims-inside-policy-benefits", severity: "info", line: "reserves", message: `Reserves are the future policy benefits alone: ${claimsInside.why}` });
  }
  const noRatioReason = noCombinedRatioReason(context.ticker, family);
  if (noRatioReason) context.warn({ code: NO_COMBINED_RATIO_WARNING, severity: "info", line: "combinedRatio", message: noRatioReason });
  return { kind: "insurer", annual, quarterly, ltm };
}
