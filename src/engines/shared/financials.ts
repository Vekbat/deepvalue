// =============================================================================
// HISTORICAL FINANCIALS
// The one statement model every valuation method reads.
//
// Conventions
//   - Amounts are in whole units of the reporting currency (dollars, not
//     millions). Share counts are whole shares.
//   - A value that was not reported and could not be derived is `null`. It is
//     never stored as zero, so a missing line cannot pass for a real one.
//   - Every list of statements is in chronological order, oldest first. The
//     latest period is the last element.
//   - Cash outflows keep the sign they have on the cash flow statement:
//     capital expenditure is negative.
//
// This type carries plain numbers only. Where each number came from (filing,
// tag, period) is tracked by the data layer, which produces this shape.
// =============================================================================

export type Amount = number | null;

/** "FY" for a fiscal year, "Q1".."Q4" for a quarter, "LTM" for last twelve months. */
export type StatementPeriod = "FY" | "Q1" | "Q2" | "Q3" | "Q4" | "LTM";

interface StatementHeader {
  /** Period end date, ISO format (YYYY-MM-DD). */
  date: string;
  period: StatementPeriod;
  fiscalYear: number;
}

export interface IncomeStatement extends StatementHeader {
  revenue: Amount;
  costOfRevenue: Amount;
  grossProfit: Amount;
  researchAndDevelopmentExpenses: Amount;
  sellingGeneralAndAdministrativeExpenses: Amount;
  operatingExpenses: Amount;
  /** EBIT. */
  operatingIncome: Amount;
  depreciationAndAmortization: Amount;
  ebitda: Amount;
  interestExpense: Amount;
  interestIncome: Amount;
  incomeBeforeTax: Amount;
  incomeTaxExpense: Amount;
  netIncome: Amount;
  /** Net income attributable to noncontrolling interests: outside net income above. */
  minorityShareOfProfit: Amount;
  /** One-off items inside operating income: positive when a charge. */
  restructuringCharges: Amount;
  impairmentCharges: Amount;
  /**
   * The asset write-downs inside the restructuring charges, as the filing splits them: an impairment, though filed as
   * restructuring. Where the filing's impairment line carries them too, they are restructuringWriteDownsInImpairment.
   */
  restructuringWriteDowns?: Amount;
  /** Asset write-downs inside the restructuring charges that the impairment line as filed also carries. */
  restructuringWriteDownsInImpairment?: Amount;
  /** Gains on selling assets, inside operating income: positive when a gain. */
  gainOnDisposal: Amount;
  /** Acquired in-process research and development expensed on an asset acquisition, inside operating income. */
  acquiredResearchAndDevelopment?: Amount;
  /** IFRS 16: depreciation of right-of-use (leased) assets, inside D&A. */
  rightOfUseDepreciation: Amount;
  /** Amortization of intangible assets, inside D&A: mostly what acquisitions brought, which is never replaced. */
  amortizationOfIntangibles: Amount;
  /** IFRS 16: interest on lease liabilities, inside interest expense. */
  leaseInterest: Amount;
  /**
   * Set where interest expense was filled from a net interest figure, which has interest income in it already: interest
   * income is then not taken off it a second time.
   */
  interestExpenseNet?: boolean;
  eps: Amount;
  epsDiluted: Amount;
  weightedAverageSharesOut: Amount;
  weightedAverageSharesOutDiluted: Amount;
}

export interface BalanceSheet extends StatementHeader {
  // Current assets
  cashAndCashEquivalents: Amount;
  shortTermInvestments: Amount;
  accountsReceivable: Amount;
  inventory: Amount;
  otherCurrentAssets: Amount;
  totalCurrentAssets: Amount;

  // Non-current assets
  propertyPlantEquipmentNet: Amount;
  goodwill: Amount;
  intangibleAssets: Amount;
  longTermInvestments: Amount;
  /** Stakes accounted for by the equity method (associates and joint ventures). */
  equityMethodInvestments: Amount;
  otherNonCurrentAssets: Amount;
  totalNonCurrentAssets: Amount;
  totalAssets: Amount;

  // Current liabilities
  accountsPayable: Amount;
  shortTermDebt: Amount;
  deferredRevenue: Amount;
  otherCurrentLiabilities: Amount;
  totalCurrentLiabilities: Amount;

  // Non-current liabilities
  longTermDebt: Amount;
  otherNonCurrentLiabilities: Amount;
  totalNonCurrentLiabilities: Amount;
  totalLiabilities: Amount;

  /**
   * Redeemable preferred stock and other temporary (mezzanine) equity, between liabilities and
   * equity; a claim ahead of the common shareholders. Redeemable noncontrolling interests are
   * counted in minorityInterest instead.
   */
  temporaryEquity: Amount;

  // Equity
  preferredStock: Amount;
  retainedEarnings: Amount;
  totalStockholdersEquity: Amount;
  minorityInterest: Amount;

  // Debt summary
  totalDebt: Amount;
  /** Total debt less cash and cash equivalents. */
  netDebt: Amount;

  // Other claims and the share count
  /** Pension and retiree medical obligations in excess of plan assets. */
  pensionDeficit: Amount;
  /** Lease liabilities not counted in debt: US GAAP operating leases, IFRS 16 leases. */
  leaseLiabilities: Amount;
  /** Current assets of a business held for sale or discontinued, inside total current assets. */
  assetsHeldForSale: Amount;
  /** Current liabilities of a business held for sale or discontinued, inside total current liabilities. */
  liabilitiesHeldForSale: Amount;
  /** Insurance reserves (future policy benefits, unpaid claims) that investments on the balance sheet are held against. */
  insuranceReserves: Amount;
  /** Common shares outstanding at the date stated, whole shares. */
  sharesOutstanding: Amount;
  /** Employee share options outstanding, whole shares. */
  optionsOutstanding: Amount;
  /** Their weighted average exercise price, per share. */
  optionsExercisePrice: Amount;
  /** Restricted stock units and other share awards not yet vested, whole shares. */
  unvestedShareAwards: Amount;
  /** Optional filing disclosures. Memo amounts are already within the balance totals. */
  unrecognizedAwardCost?: Amount;
  developmentMinorityInterest?: Amount;
  privateCompanyEquity?: Amount;
  nonMarketableSecurities?: Amount;
  privateConvertibleNotes?: Amount;
  privateNoteGain?: Amount;
  privateEquityGainYtd?: Amount;
}

export interface CashFlowStatement extends StatementHeader {
  // Operating
  netIncome: Amount;
  depreciationAndAmortization: Amount;
  stockBasedCompensation: Amount;
  changeInWorkingCapital: Amount;
  otherOperatingActivities: Amount;
  operatingCashFlow: Amount;

  // Investing
  /** Negative: a cash outflow. */
  capitalExpenditure: Amount;
  acquisitionsNet: Amount;
  otherInvestingActivities: Amount;
  investingCashFlow: Amount;

  // Financing
  debtIssued: Amount;
  debtRepayment: Amount;
  commonStockIssued: Amount;
  commonStockRepurchased: Amount;
  dividendsPaid: Amount;
  otherFinancingActivities: Amount;
  financingCashFlow: Amount;

  /** Operating cash flow plus capital expenditure. */
  freeCashFlow: Amount;
  netChangeInCash: Amount;
}

/** One frequency's worth of statements, each list oldest first. */
export interface StatementSet {
  incomeStatements: IncomeStatement[];
  balanceSheets: BalanceSheet[];
  cashFlowStatements: CashFlowStatement[];
}

export interface LtmStatements {
  incomeStatement: IncomeStatement | null;
  balanceSheet: BalanceSheet | null;
  cashFlowStatement: CashFlowStatement | null;
}

export interface HistoricalFinancials {
  symbol: string;
  /** Filing supporting the latest non-marketable securities mark, when reported. */
  nonMarketableSecuritiesAccession?: string;
  /** ISO 4217 code of the reporting currency, e.g. "USD". */
  currency: string;
  annual: StatementSet;
  quarterly: StatementSet;
  ltm: LtmStatements;
}

// ── Builders ────────────────────────────────────────────────────────────────
// A statement lists every line, so a caller that knows only some of them
// passes those and the rest are filled with null.

type Lines<T extends StatementHeader> = StatementHeader & Partial<Omit<T, keyof StatementHeader>>;

export function incomeStatement(lines: Lines<IncomeStatement>): IncomeStatement {
  return {
    revenue: null,
    costOfRevenue: null,
    grossProfit: null,
    researchAndDevelopmentExpenses: null,
    sellingGeneralAndAdministrativeExpenses: null,
    operatingExpenses: null,
    operatingIncome: null,
    depreciationAndAmortization: null,
    ebitda: null,
    interestExpense: null,
    interestIncome: null,
    incomeBeforeTax: null,
    incomeTaxExpense: null,
    netIncome: null,
    minorityShareOfProfit: null,
    restructuringCharges: null,
    impairmentCharges: null,
    restructuringWriteDowns: null,
    restructuringWriteDownsInImpairment: null,
    gainOnDisposal: null,
    acquiredResearchAndDevelopment: null,
    rightOfUseDepreciation: null,
    amortizationOfIntangibles: null,
    leaseInterest: null,
    eps: null,
    epsDiluted: null,
    weightedAverageSharesOut: null,
    weightedAverageSharesOutDiluted: null,
    ...lines,
  };
}

export function balanceSheet(lines: Lines<BalanceSheet>): BalanceSheet {
  return {
    cashAndCashEquivalents: null,
    shortTermInvestments: null,
    accountsReceivable: null,
    inventory: null,
    otherCurrentAssets: null,
    totalCurrentAssets: null,
    propertyPlantEquipmentNet: null,
    goodwill: null,
    intangibleAssets: null,
    longTermInvestments: null,
    equityMethodInvestments: null,
    otherNonCurrentAssets: null,
    totalNonCurrentAssets: null,
    totalAssets: null,
    accountsPayable: null,
    shortTermDebt: null,
    deferredRevenue: null,
    otherCurrentLiabilities: null,
    totalCurrentLiabilities: null,
    longTermDebt: null,
    otherNonCurrentLiabilities: null,
    totalNonCurrentLiabilities: null,
    totalLiabilities: null,
    temporaryEquity: null,
    preferredStock: null,
    retainedEarnings: null,
    totalStockholdersEquity: null,
    minorityInterest: null,
    totalDebt: null,
    netDebt: null,
    pensionDeficit: null,
    leaseLiabilities: null,
    assetsHeldForSale: null,
    liabilitiesHeldForSale: null,
    insuranceReserves: null,
    sharesOutstanding: null,
    optionsOutstanding: null,
    optionsExercisePrice: null,
    unvestedShareAwards: null,
    ...lines,
  };
}

export function cashFlowStatement(lines: Lines<CashFlowStatement>): CashFlowStatement {
  return {
    netIncome: null,
    depreciationAndAmortization: null,
    stockBasedCompensation: null,
    changeInWorkingCapital: null,
    otherOperatingActivities: null,
    operatingCashFlow: null,
    capitalExpenditure: null,
    acquisitionsNet: null,
    otherInvestingActivities: null,
    investingCashFlow: null,
    debtIssued: null,
    debtRepayment: null,
    commonStockIssued: null,
    commonStockRepurchased: null,
    dividendsPaid: null,
    otherFinancingActivities: null,
    financingCashFlow: null,
    freeCashFlow: null,
    netChangeInCash: null,
    ...lines,
  };
}

export function emptyStatementSet(): StatementSet {
  return { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] };
}

/** The most recent statement in a chronological list, if there is one. */
export function latest<T>(statements: T[]): T | undefined {
  return statements[statements.length - 1];
}
