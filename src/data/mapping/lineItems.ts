// =============================================================================
// SEC TAG → CANONICAL LINE ITEM
// Companies report the same concept under different XBRL tags. This file is
// the mapping, kept as data: for each line, the tags to try, in order. The
// first tag that has a value for the period wins.
//
// Lines whose name starts with "_" are inputs to derivations and checks only;
// they are not part of the statements the app shows.
//
// To support a company whose line comes back missing, find the tag it uses on
// its filing and add it to the list here. Nothing else needs to change.
// =============================================================================

export type StatementKind = "income" | "balance" | "cashFlow";

export interface TagCandidate {
  /** us-gaap tag name. */
  tag: string;
  /** -1 when the tag reports the opposite sign to the canonical line (e.g. payments). */
  sign?: -1;
  /** Shown with the value when the tag is a near match, not an exact one. */
  note?: string;
  /** Read only when no other tag of the line has a value for the period (a gross figure, say). */
  fallback?: true;
}

export interface LineRule {
  line: string;
  statement: StatementKind;
  /** "pure" for a ratio (a sector line such as the CET1 ratio). */
  unit: "USD" | "shares" | "USD/shares" | "pure";
  /**
   * True when a quarter can be found by subtracting cumulative periods
   * (full year less nine months). False for averages and per-share figures.
   */
  additive: boolean;
  candidates: TagCandidate[];
  /**
   * For lines a company may report only in its annual report (one-off charges):
   * when the quarterly filings carry no year-to-date figure, last twelve months
   * is the fiscal year's figure plus nothing for the quarters since.
   */
  annualOnly?: boolean;
  /**
   * For one-off charges the year in progress may bring when the last annual report had none: with no
   * fiscal-year figure, last twelve months is the year-to-date figure, nothing counted for the rest of last year.
   */
  fromQuarters?: boolean;
  /**
   * "first" (the default) takes the first tag in the list that has a value.
   * "largest" takes the biggest, for lines where a company may use one tag for
   * the whole amount and another for a small part of it.
   * "total" is for a total that other lines add up to (revenue): the tag that the
   * filing's own figures tie to (see totalOf), else the largest when the first is
   * plainly a part of it, else the first.
   */
  pick?: "first" | "largest" | "total";
  /**
   * For pick "total": sums that equal the total, each a list of parts, each part
   * the tags that may carry it (the first with a value counts).
   */
  totalOf?: string[][][];
  /** For pick "total": tags the total is not below (the cost of revenue, short of a gross loss). */
  atLeast?: string[];
}

const usd = (
  statement: StatementKind,
  line: string,
  tags: (string | TagCandidate)[],
): LineRule => ({
  line,
  statement,
  unit: "USD",
  additive: true,
  candidates: tags.map((tag) => (typeof tag === "string" ? { tag } : tag)),
});

const outflow = (tag: string): TagCandidate => ({ tag, sign: -1 });

/**
 * Depreciation and amortization: both statements read the cash flow statement's add-back, which is what
 * the valuation and EBITDA need. A company may tag the income statement's line (often only part of it, as
 * McDonald's 457M against a 2,199M add-back) with one of these tags and the add-back with another, so the
 * largest is taken; the parts (depreciation, amortization) are checked against it in build.ts.
 */
const DEPRECIATION_AND_AMORTIZATION = [
  "DepreciationDepletionAndAmortization",
  "DepreciationAndAmortization",
  "DepreciationAmortizationAndAccretionNet",
  "DepreciationAmortizationAndOther",
  // D&A "not separately disclosed": some companies' only D&A tag (Veeva).
  "OtherDepreciationAndAmortization",
];
const daRule = (statement: StatementKind): LineRule => ({
  ...usd(statement, "depreciationAndAmortization", DEPRECIATION_AND_AMORTIZATION),
  pick: "largest",
});

/**
 * Amortization of intangibles: the note's figure (AmortizationOfIntangibleAssets) or the cash flow
 * statement's add-back (AdjustmentForAmortization), whichever is larger. The add-back can include more than
 * the note (Garmin 36.1M against 32.4M, Tyson 231M against 207M, Intuit 659M against 485M).
 */
const amortizationRule = (statement: StatementKind): LineRule => ({
  ...usd(statement, "_amortizationOfIntangibles", ["AmortizationOfIntangibleAssets", "AdjustmentForAmortization"]),
  pick: "largest",
});

const COST_OF_REVENUE = ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfServices"];

export const LINE_RULES: LineRule[] = [
  // ── Income statement ──────────────────────────────────────────────────────
  {
    ...usd("income", "revenue", [
      "Revenues",
      // Utilities that split regulated and unregulated revenue tag their total operating revenues so. Ahead of
      // the contract-revenue tags, which leave out revenue not from contracts (Duke: 31,741M of 32,237M).
      "RegulatedAndUnregulatedOperatingRevenue",
      "RevenueFromContractWithCustomerExcludingAssessedTax",
      // Revenue before excise taxes (Philip Morris 82bn against 31bn net): only when nothing else is tagged.
      { tag: "RevenueFromContractWithCustomerIncludingAssessedTax", fallback: true },
      "SalesRevenueNet",
    ]),
    // A company may tag a part of its revenue with one of these and the total with another (General Mills'
    // Revenues of 2.1bn against 19bn of contract revenue; NetApp, Emerson). The total is the one its cost of
    // revenue and gross profit, or its operating income and total costs, add up to. Without those, the largest
    // when the first is under half of it or below the cost of revenue; else the first. Contract revenue can
    // exceed the total when the total takes off hedging losses or rebates (EQT, Mastercard), so the largest
    // is not taken on its own.
    pick: "total",
    totalOf: [
      [["GrossProfit"], COST_OF_REVENUE],
      [["OperatingIncomeLoss"], ["CostsAndExpenses"]],
      [["OperatingIncomeLoss"], ["OperatingExpenses"]],
    ],
    atLeast: COST_OF_REVENUE,
  },
  usd("income", "costOfRevenue", COST_OF_REVENUE),
  usd("income", "grossProfit", ["GrossProfit"]),
  {
    ...usd("income", "researchAndDevelopmentExpenses", [
      "ResearchAndDevelopmentExpense",
      "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost",
    ]),
    pick: "largest",
  },
  usd("income", "sellingGeneralAndAdministrativeExpenses", ["SellingGeneralAndAdministrativeExpense"]),
  usd("income", "_generalAndAdministrative", ["GeneralAndAdministrativeExpense"]),
  usd("income", "_sellingAndMarketing", ["SellingAndMarketingExpense", "MarketingExpense"]),
  usd("income", "operatingExpenses", ["OperatingExpenses"]),
  usd("income", "operatingIncome", ["OperatingIncomeLoss"]),
  daRule("income"),
  usd("income", "_depreciation", ["Depreciation"]),
  amortizationRule("income"),
  // Depreciation charged in cost of sales, which a rental company tags apart from the rest (United Rentals' fleet).
  usd("income", "_depreciationInCostOfSales", ["CostOfGoodsAndServicesSoldDepreciationAndAmortization"]),
  usd("income", "interestExpense", [
    "InterestExpense",
    "InterestExpenseNonoperating",
    "InterestExpenseDebt",
    "InterestAndDebtExpense",
    // Exelon's utilities tag the interest on their borrowings under this one alone.
    "InterestExpenseBorrowings",
  ]),
  // Interest paid in cash, from the cash flow statement's supplemental lines: stands in for interest expense where the
  // filing tags none (GE Aerospace, NextEra, Caterpillar and GM print interest on the income statement under their own
  // tags, which the SEC's company facts do not carry). Net of interest capitalised, so close to the expense.
  // Annual only: most companies tag interest paid in the 10-K's cash flow statement and not in the 10-Qs (GE), so the
  // last twelve months carry the fiscal year's figure rather than none, and LTM sits on the same basis as the years.
  { ...usd("income", "_interestPaid", ["InterestPaidNet", "InterestPaid"]), annualOnly: true },
  // Positive when interest income exceeds interest expense.
  usd("income", "_netInterestIncome", [
    "InterestIncomeExpenseNonoperatingNet",
    "InterestIncomeExpenseNet",
  ]),
  // Other non-operating income (expense), net: positive when income. Below operating income on the face of the
  // statement (Johnson & Johnson's 7,209m of other income in 2025), so taken out when operating income is worked
  // back from pre-tax income.
  usd("income", "_otherNonoperatingIncome", ["OtherNonoperatingIncomeExpense"]),
  // Gains (positive) or losses on equity securities held at fair value through net income: below operating income on
  // the face of the statement (GE's 5,846m in 2023, mostly its retained GE HealthCare and AerCap stakes), and never
  // the business's own earnings, so taken out when operating income is worked back from pre-tax income.
  usd("income", "_equitySecuritiesGain", ["EquitySecuritiesFvNiGainLoss"]),
  usd("income", "interestIncome", [
    "InvestmentIncomeInterest",
    "InvestmentIncomeInterestAndDividend",
    "InterestAndOtherIncome",
  ]),
  usd("income", "incomeBeforeTax", [
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
    "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments",
  ]),
  usd("income", "incomeTaxExpense", ["IncomeTaxExpenseBenefit"]),
  usd("income", "netIncome", [
    "NetIncomeLoss",
    "NetIncomeLossAvailableToCommonStockholdersBasic",
    { tag: "ProfitLoss", note: "includes income attributable to noncontrolling interests" },
  ]),
  usd("income", "_profitLoss", ["ProfitLoss"]),
  // Preferred dividends taken off profit to reach net income to common (Occidental).
  usd("income", "_preferredDividends", ["PreferredStockDividendsAndOtherAdjustments", "PreferredStockDividendsIncomeStatementImpact"]),
  // The numerator of earnings per share, where it differs from net income (preferred dividends,
  // accretion of redeemable noncontrolling interests, if-converted add-backs). Used by the share checks.
  usd("income", "_netIncomeToCommonDiluted", ["NetIncomeLossAvailableToCommonStockholdersDiluted"]),
  usd("income", "_netIncomeToCommonBasic", ["NetIncomeLossAvailableToCommonStockholdersBasic"]),
  // The minority holders' share of profit: what their stake is valued from.
  usd("income", "minorityShareOfProfit", ["NetIncomeLossAttributableToNoncontrollingInterest"]),
  // One-off items inside operating income, taken out of adjusted EBITDA.
  // Each is positive when it reduced profit (a charge) or, for disposals, a gain.
  {
    ...usd("income", "restructuringCharges", [
      "RestructuringCharges",
      "RestructuringCosts",
      { tag: "RestructuringCostsAndAssetImpairmentCharges", note: "includes asset impairment" },
    ]),
    annualOnly: true,
    fromQuarters: true,
  },
  {
    ...usd("income", "impairmentCharges", [
      "AssetImpairmentCharges",
      "GoodwillAndIntangibleAssetImpairment",
      "GoodwillImpairmentLoss",
      "ImpairmentOfLongLivedAssetsHeldForUse",
      "ImpairmentOfIntangibleAssetsExcludingGoodwill",
      // Write-downs of indefinite-lived licences and franchises (Charter's 6.3bn in 2026), and of finite-lived ones.
      "ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill",
      "ImpairmentOfIntangibleAssetsFinitelived",
      "OtherAssetImpairmentCharges",
    ]),
    // Companies tag the total and its parts differently; the largest is the total.
    pick: "largest",
    annualOnly: true,
    fromQuarters: true,
  },
  // The asset write-downs inside the restructuring charges, as a filing splits them: by a tagged type of cost
  // (supplements.ts) or in its notes' words (stated-write-downs.json). Fiscal years only: the last twelve months carry
  // them only where they are a fiscal year. The second is the part the impairment line as filed also carries.
  usd("income", "restructuringWriteDowns", ["DeepValueRestructuringWriteDowns"]),
  usd("income", "restructuringWriteDownsInImpairment", ["DeepValueRestructuringWriteDownsInImpairment"]),
  {
    ...usd("income", "gainOnDisposal", [
      "GainLossOnDispositionOfAssets",
      "GainLossOnSaleOfPropertyPlantEquipment",
      "GainLossOnDispositionOfAssets1",
      // The gain on selling a business that is not a discontinued operation, inside operating income (General Mills'
      // 1,049m on its North American yogurt business in fiscal 2026, 1,054m of it in the first quarter).
      "GainLossOnSaleOfBusiness",
      "DisposalGroupNotDiscontinuedOperationGainLossOnDisposal",
    ]),
    // A company may tag its gains on equipment and on a business sold apart; the larger is the one a year's EBITDA
    // must not carry, and a total tagged beside its parts is the largest.
    pick: "largest",
    annualOnly: true,
    // A gain in the year in progress under a tag the last annual report did not use (Yum! Brands' 1,683m in the third
    // quarter of 2026): the twelve months take the year to date.
    fromQuarters: true,
  },
  // Acquired in-process R&D expensed on an asset acquisition, an operating line (Gilead's "acquired in-process research
  // and development expenses", 1,024m in 2025): added back to EBITDA in full (workspace/adjustments.ts, NOT_EBITDA). Not
  // the older ResearchAndDevelopmentInProcess, which some filers use for impairments of acquired R&D (Johnson & Johnson's
  // 783m in 2022, beside its asset impairment charges).
  {
    ...usd("income", "acquiredResearchAndDevelopment", ["ResearchAndDevelopmentAssetAcquiredOtherThanThroughBusinessCombinationWrittenOff"]),
    annualOnly: true,
    fromQuarters: true,
  },
  // The gain on selling a discontinued business: inside the cash flow statement's gain on disposals, but never in
  // operating income, so it is not taken out of EBITDA (Martin Marietta's 1,962M in 2026).
  { ...usd("income", "_discontinuedDisposalGain", ["DiscontinuedOperationGainLossFromDisposalOfDiscontinuedOperationBeforeIncomeTax"]), annualOnly: true, fromQuarters: true },
  {
    line: "eps",
    statement: "income",
    unit: "USD/shares",
    additive: false,
    candidates: [{ tag: "EarningsPerShareBasic" }],
  },
  {
    line: "epsDiluted",
    statement: "income",
    unit: "USD/shares",
    additive: false,
    candidates: [{ tag: "EarningsPerShareDiluted" }],
  },
  {
    line: "weightedAverageSharesOut",
    statement: "income",
    unit: "shares",
    additive: false,
    candidates: [
      { tag: "WeightedAverageNumberOfSharesOutstandingBasic" },
      { tag: "WeightedAverageNumberOfShareOutstandingBasicAndDiluted" },
    ],
  },
  {
    line: "weightedAverageSharesOutDiluted",
    statement: "income",
    unit: "shares",
    additive: false,
    candidates: [
      { tag: "WeightedAverageNumberOfDilutedSharesOutstanding" },
      { tag: "WeightedAverageNumberOfShareOutstandingBasicAndDiluted" },
    ],
  },

  // ── Balance sheet ─────────────────────────────────────────────────────────
  usd("balance", "cashAndCashEquivalents", [
    "CashAndCashEquivalentsAtCarryingValue",
    // Cash and equivalents as the balance sheet shows them, before restricted cash (Mondelez).
    "CashAndCashEquivalentsAtCarryingValueIncludingDiscontinuedOperations",
    {
      tag: "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
      note: "includes restricted cash",
    },
    "Cash",
    {
      tag: "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations",
      note: "includes restricted cash and cash of businesses held for sale",
    },
  ]),
  usd("balance", "shortTermInvestments", [
    "ShortTermInvestments",
    "MarketableSecuritiesCurrent",
    "AvailableForSaleSecuritiesDebtSecuritiesCurrent",
    "OtherShortTermInvestments",
    // Marketable debt securities on their own line, where no investments total is tagged (NVIDIA's $34bn).
    "DebtSecuritiesCurrent",
  ]),
  usd("balance", "accountsReceivable", [
    "AccountsReceivableNetCurrent",
    "ReceivablesNetCurrent",
    "AccountsNotesAndLoansReceivableNetCurrent",
    "AccountsAndOtherReceivablesNetCurrent",
    { tag: "AccountsReceivableNet", note: "balance sheet is not split into current and non-current" },
  ]),
  usd("balance", "inventory", ["InventoryNet"]),
  usd("balance", "totalCurrentAssets", ["AssetsCurrent"]),
  usd("balance", "propertyPlantEquipmentNet", [
    "PropertyPlantAndEquipmentNet",
    {
      tag: "PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization",
      note: "includes finance lease right-of-use assets",
    },
  ]),
  usd("balance", "goodwill", ["Goodwill"]),
  usd("balance", "intangibleAssets", [
    "IntangibleAssetsNetExcludingGoodwill",
    "FiniteLivedIntangibleAssetsNet",
    { tag: "IntangibleAssetsNetIncludingGoodwill", note: "includes goodwill" },
  ]),
  usd("balance", "longTermInvestments", [
    "LongTermInvestments",
    "MarketableSecuritiesNoncurrent",
    "AvailableForSaleSecuritiesDebtSecuritiesNoncurrent",
    "OtherLongTermInvestments",
  ]),
  usd("balance", "equityMethodInvestments", ["EquityMethodInvestments"]),
  usd("balance", "totalAssets", ["Assets"]),
  usd("balance", "accountsPayable", [
    "AccountsPayableCurrent",
    "AccountsPayableTradeCurrent",
    { tag: "AccountsPayableAndAccruedLiabilitiesCurrent", note: "includes accrued liabilities" },
    {
      tag: "AccountsPayableAndOtherAccruedLiabilitiesCurrent",
      note: "includes accrued liabilities",
    },
    {
      tag: "AccountsPayableAndAccruedLiabilitiesCurrentAndNoncurrent",
      note: "includes accrued liabilities; balance sheet is not split into current and non-current",
    },
  ]),
  usd("balance", "_debtCurrent", ["DebtCurrent"]),
  usd("balance", "_shortTermBorrowings", ["ShortTermBorrowings"]),
  usd("balance", "_commercialPaper", ["CommercialPaper"]),
  // Notes payable within a year (Consolidated Edison's commercial paper, Waters' notes).
  { ...usd("balance", "_notesPayableCurrent", ["NotesPayableCurrent", "NotesAndLoansPayableCurrent"]), pick: "largest" },
  // Bank loans and credit lines some companies tag on their own (Dow, Consolidated Edison's term loan).
  { ...usd("balance", "_otherShortTermBorrowings", ["ShortTermBankLoansAndNotesPayable", "LoansPayableToBankCurrent", "LinesOfCreditCurrent"]), pick: "largest" },
  {
    // The larger, as the second includes finance leases where the balance sheet shows them with debt (Generac).
    ...usd("balance", "_longTermDebtCurrent", [
    "LongTermDebtCurrent",
    {
      tag: "LongTermDebtAndCapitalLeaseObligationsCurrent",
      note: "includes finance lease obligations",
    },
    "ConvertibleNotesPayableCurrent",
    "ConvertibleDebtCurrent",
  ]),
    pick: "largest",
  },
  // The non-current figure including finance leases, taken when larger (Generac's balance sheet shows them so).
  usd("balance", "_longTermDebtAndLeasesNoncurrent", ["LongTermDebtAndCapitalLeaseObligations"]),
  usd("balance", "longTermDebt", [
    "LongTermDebtNoncurrent",
    {
      tag: "LongTermDebtAndCapitalLeaseObligations",
      note: "includes finance lease obligations",
    },
    // Companies whose only borrowing is notes, often convertible, tag them on their own.
    "ConvertibleDebtNoncurrent",
    "ConvertibleLongTermNotesPayable",
    "ConvertibleNotesPayable",
    "SeniorLongTermNotes",
    "LongTermNotesPayable",
  ]),
  // Long-term debt including the portion due within a year.
  usd("balance", "_longTermDebtTotal", [
    "LongTermDebt",
    "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities",
    // All notes payable, current and non-current: the only debt line of homebuilders' unclassified balance
    // sheets. Last, so it is read only by a company that has no other long-term debt tag.
    "NotesPayable",
  ]),
  usd("balance", "_debtCombined", [
    "DebtLongtermAndShorttermCombinedAmount",
    "DebtAndCapitalLeaseObligations",
  ]),
  usd("balance", "deferredRevenue", [
    "ContractWithCustomerLiabilityCurrent",
    "DeferredRevenueCurrent",
  ]),
  usd("balance", "totalCurrentLiabilities", ["LiabilitiesCurrent"]),
  usd("balance", "totalLiabilities", ["Liabilities"]),
  usd("balance", "_liabilitiesNoncurrent", ["LiabilitiesNoncurrent"]),
  // Utilities that present long-term debt with equity as "capitalization" tag the other non-current liabilities so.
  usd("balance", "_liabilitiesNoncurrentOtherThanDebt", ["LiabilitiesOtherThanLongtermDebtNoncurrent"]),
  usd("balance", "_liabilitiesAndEquity", ["LiabilitiesAndStockholdersEquity"]),
  usd("balance", "totalStockholdersEquity", ["StockholdersEquity"]),
  usd("balance", "_equityIncludingNci", [
    "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
  ]),
  usd("balance", "minorityInterest", ["MinorityInterest", "OtherMinorityInterests"]),
  // Interests in subsidiaries that the holder can require the company to buy.
  // They sit between liabilities and equity on the balance sheet and are
  // counted with noncontrolling interests here.
  usd("balance", "_redeemableNoncontrollingInterest", [
    "RedeemableNoncontrollingInterestEquityCarryingAmount",
    "RedeemableNoncontrollingInterestEquityCommonCarryingAmount",
    "RedeemableNoncontrollingInterestEquityPreferredCarryingAmount",
    "RedeemableNoncontrollingInterestEquityOtherCarryingAmount",
    "RedeemableNoncontrollingInterestEquityFairValue",
    "RedeemableNoncontrollingInterestEquityOtherFairValue",
    "RedeemableNoncontrollingInterestEquityRedemptionValue",
  ]),
  // Temporary (mezzanine) equity: redeemable preferred stock and the like, outside shareholders' equity.
  usd("balance", "_temporaryEquity", ["TemporaryEquityCarryingAmountAttributableToParent"]),
  // All temporary equity, redeemable noncontrolling interests included.
  usd("balance", "_temporaryEquityTotal", ["TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests"]),
  usd("balance", "preferredStock", ["PreferredStockValue"]),
  // For the cash flow check: cash including, and cash inside, businesses held for sale, and their assets.
  usd("balance", "_cashIncludingDisposalGroup", [
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations",
  ]),
  usd("balance", "_cashInDisposalGroup", [
    "DisposalGroupIncludingDiscontinuedOperationCashAndCashEquivalents",
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsDisposalGroupIncludingDiscontinuedOperations",
  ]),
  usd("balance", "_disposalGroupAssets", ["AssetsOfDisposalGroupIncludingDiscontinuedOperation"]),
  usd("balance", "_disposalGroupAssetsCurrent", ["AssetsOfDisposalGroupIncludingDiscontinuedOperationCurrent"]),
  usd("balance", "_disposalGroupAssetsNoncurrent", ["DisposalGroupIncludingDiscontinuedOperationAssetsNoncurrent"]),
  // The current assets and liabilities of a business held for sale: inside current assets and liabilities, but not the
  // working capital of the business that stays (DuPont's Qnity, 16.4bn of current assets at the end of 2024).
  usd("balance", "assetsHeldForSale", ["AssetsOfDisposalGroupIncludingDiscontinuedOperationCurrent"]),
  usd("balance", "liabilitiesHeldForSale", ["LiabilitiesOfDisposalGroupIncludingDiscontinuedOperationCurrent"]),
  // Insurance reserves an industrial company carries for an insurance business it runs off (GE Aerospace's long-term care
  // and life reinsurance, 34.1bn in 2026): the investments held against them are not cash. The total where it is tagged.
  {
    ...usd("balance", "insuranceReserves", [
      "LiabilityForFuturePolicyBenefitsAndUnpaidClaimsAndClaimsAdjustmentExpense",
      "LiabilityForFuturePolicyBenefits",
      "LiabilityForUnpaidClaimsAndClaimsAdjustmentExpense",
    ]),
    pick: "largest",
  },
  usd("balance", "retainedEarnings", ["RetainedEarningsAccumulatedDeficit"]),
  // Pension and retiree medical plans: the amount by which the obligation exceeds the plan's assets.
  usd("balance", "pensionDeficit", [
    "LiabilityDefinedBenefitPlanNoncurrent",
    "DefinedBenefitPensionPlanLiabilitiesNoncurrent",
    { tag: "DefinedBenefitPlanFundedStatusOfPlan", sign: -1, note: "the plans' funded status; a surplus shows as a negative deficit" },
  ]),
  // Operating leases: a liability on the balance sheet since 2019, but the rent is already inside EBITDA.
  usd("balance", "leaseLiabilities", ["OperatingLeaseLiability"]),
  usd("balance", "_leaseLiabilitiesCurrent", ["OperatingLeaseLiabilityCurrent"]),
  usd("balance", "_leaseLiabilitiesNoncurrent", ["OperatingLeaseLiabilityNoncurrent"]),
  // Shares and share awards, for the share count by the treasury stock method.
  {
    line: "sharesOutstanding",
    statement: "balance",
    unit: "shares",
    additive: false,
    candidates: [{ tag: "CommonStockSharesOutstanding" }],
  },
  {
    line: "optionsOutstanding",
    statement: "balance",
    unit: "shares",
    additive: false,
    candidates: [{ tag: "ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingNumber" }],
  },
  {
    line: "optionsExercisePrice",
    statement: "balance",
    unit: "USD/shares",
    additive: false,
    candidates: [{ tag: "ShareBasedCompensationArrangementByShareBasedPaymentAwardOptionsOutstandingWeightedAverageExercisePrice" }],
  },
  {
    line: "unvestedShareAwards",
    statement: "balance",
    unit: "shares",
    additive: false,
    candidates: [{ tag: "ShareBasedCompensationArrangementByShareBasedPaymentAwardEquityInstrumentsOtherThanOptionsNonvestedNumber" }],
  },

  // ── Cash flow statement ───────────────────────────────────────────────────
  // The cash flow statement starts from profit including noncontrolling interests. When the filing
  // does not tag that total, it is rebuilt from the parent's net income and the minority holders' share.
  usd("cashFlow", "netIncome", ["ProfitLoss"]),
  usd("cashFlow", "_netIncomeParent", ["NetIncomeLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"]),
  usd("cashFlow", "_netIncomeNci", ["NetIncomeLossAttributableToNoncontrollingInterest"]),
  daRule("cashFlow"),
  usd("cashFlow", "_depreciation", ["Depreciation"]),
  amortizationRule("cashFlow"),
  usd("cashFlow", "_depreciationInCostOfSales", ["CostOfGoodsAndServicesSoldDepreciationAndAmortization"]),
  usd("cashFlow", "stockBasedCompensation", [
    "ShareBasedCompensation",
    "AllocatedShareBasedCompensationExpense",
  ]),
  // The tag is positive when working capital grew, which is a use of cash.
  usd("cashFlow", "changeInWorkingCapital", [outflow("IncreaseDecreaseInOperatingCapital")]),
  // Section totals on a continuing-operations basis, like revenue and operating income after a recast:
  // a business sold or held for sale will not produce these cash flows again.
  usd("cashFlow", "operatingCashFlow", [
    "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
    "NetCashProvidedByUsedInOperatingActivities",
  ]),
  usd("cashFlow", "capitalExpenditure", [
    outflow("PaymentsToAcquirePropertyPlantAndEquipment"),
    outflow("PaymentsToAcquireProductiveAssets"),
    outflow("PaymentsToAcquireOtherPropertyPlantAndEquipment"),
    // Other names for the same line: Corning, Consolidated Edison's utility construction, Incyte.
    outflow("PaymentsForCapitalImprovements"),
    outflow("PaymentsForConstructionInProcess"),
    outflow("PaymentsToAcquireOtherProductiveAssets"),
    // Oil and gas producers' drilling and development spending (Diamondback), and its broader name.
    outflow("PaymentsToExploreAndDevelopOilAndGasProperties"),
    outflow("PaymentsToAcquireOilAndGasPropertyAndEquipment"),
    // Equipment bought (Ralph Lauren's capital expenditure since 2025).
    outflow("PaymentsToAcquireMachineryAndEquipment"),
    // Plant additions net of the little sold, a utility's construction line (Dominion since 2023).
    { tag: "PaymentsForProceedsFromProductiveAssets", sign: -1, note: "net of proceeds from assets sold" },
  ]),
  // An oil and gas producer's additions to its oil and gas properties, read beside "other property, plant and
  // equipment" (EOG files the two as separate lines; see deriveCashFlow).
  usd("cashFlow", "_oilAndGasPropertyAdditions", [
    outflow("PaymentsToAcquireOilAndGasPropertyAndEquipment"),
    outflow("PaymentsToExploreAndDevelopOilAndGasProperties"),
  ]),
  usd("cashFlow", "acquisitionsNet", [outflow("PaymentsToAcquireBusinessesNetOfCashAcquired")]),
  // Cash paid for in-process R&D bought outside a business combination, an investing line of its own (Eli Lilly's
  // 3,008m in 2025): counted with acquisitions (deriveCashFlow).
  usd("cashFlow", "_acquiredResearchPaid", [outflow("PaymentsToAcquireInProcessResearchAndDevelopment")]),
  usd("cashFlow", "investingCashFlow", [
    "NetCashProvidedByUsedInInvestingActivitiesContinuingOperations",
    "NetCashProvidedByUsedInInvestingActivities",
  ]),
  usd("cashFlow", "debtIssued", [
    "ProceedsFromIssuanceOfLongTermDebt",
    "ProceedsFromIssuanceOfDebt",
    "ProceedsFromIssuanceOfSeniorLongTermDebt",
    "ProceedsFromDebtNetOfIssuanceCosts",
  ]),
  usd("cashFlow", "debtRepayment", [
    outflow("RepaymentsOfLongTermDebt"),
    outflow("RepaymentsOfDebt"),
    outflow("RepaymentsOfSeniorDebt"),
  ]),
  usd("cashFlow", "commonStockIssued", [
    "ProceedsFromIssuanceOfCommonStock",
    "ProceedsFromStockOptionsExercised",
  ]),
  usd("cashFlow", "commonStockRepurchased", [outflow("PaymentsForRepurchaseOfCommonStock")]),
  usd("cashFlow", "dividendsPaid", [
    outflow("PaymentsOfDividends"),
    outflow("PaymentsOfDividendsCommonStock"),
    outflow("PaymentsOfOrdinaryDividends"),
  ]),
  usd("cashFlow", "financingCashFlow", [
    "NetCashProvidedByUsedInFinancingActivitiesContinuingOperations",
    "NetCashProvidedByUsedInFinancingActivities",
  ]),
  // For the cash flow check only: the totals including discontinued operations, and the discontinued parts.
  usd("cashFlow", "_operatingCashFlowTotal", ["NetCashProvidedByUsedInOperatingActivities"]),
  usd("cashFlow", "_investingCashFlowTotal", ["NetCashProvidedByUsedInInvestingActivities"]),
  usd("cashFlow", "_financingCashFlowTotal", ["NetCashProvidedByUsedInFinancingActivities"]),
  usd("cashFlow", "_discontinuedCashFlow", ["NetCashProvidedByUsedInDiscontinuedOperations"]),
  usd("cashFlow", "_discontinuedOperating", ["CashProvidedByUsedInOperatingActivitiesDiscontinuedOperations"]),
  usd("cashFlow", "_discontinuedInvesting", ["CashProvidedByUsedInInvestingActivitiesDiscontinuedOperations"]),
  usd("cashFlow", "_discontinuedFinancing", ["CashProvidedByUsedInFinancingActivitiesDiscontinuedOperations"]),
  usd("cashFlow", "netChangeInCash", [
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect",
    "CashAndCashEquivalentsPeriodIncreaseDecrease",
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect",
  ]),
  // Some companies report the change in cash including cash held in businesses
  // being sold; the cash flow check accepts either total.
  usd("cashFlow", "_netChangeInCashWithDisposalGroups", [
    "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffectDisposalGroupIncludingDiscontinuedOperations",
  ]),
  usd("cashFlow", "_fxEffectOnCash", [
    "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
    "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations",
    // Some filers tag the whole currency effect with this; others, only the discontinued operations' part.
    "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsDisposalGroupIncludingDiscontinuedOperations",
    "EffectOfExchangeRateOnCashAndCashEquivalents",
  ]),
  usd("cashFlow", "_fxEffectOnCashDisposalGroup", [
    "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsDisposalGroupIncludingDiscontinuedOperations",
  ]),
];

/** Tags that every filer reports, used to find a company's fiscal years and quarters. */
export const CALENDAR_ANCHOR_TAGS = [
  "NetIncomeLoss",
  "ProfitLoss",
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RegulatedAndUnregulatedOperatingRevenue",
  "IncomeTaxExpenseBenefit",
  "NetCashProvidedByUsedInOperatingActivities",
];

export const rulesFor = (statement: StatementKind): LineRule[] =>
  LINE_RULES.filter((rule) => rule.statement === statement);
