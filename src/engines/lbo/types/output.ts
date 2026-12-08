export interface EntryValuationOutput {
  mode: "public" | "private";
  entryEnterpriseValue: number;
  entryEquityValue: number;
  entryEbitda: number;
  entryMultiple: number;
  sharePrice: number | null;
  premiumPct: number | null;
  offerPrice: number | null;
  dilutedShares: number | null;
  netDebtAtEntry: number;
}

export interface SourcesAndUsesOutput {
  totalUses: number;
  totalSources: number;
  totalDebt: number;
  managementRollover: number;
  otherSources: number;
  sponsorEquity: number;
  fees: number;
  refinancedDebt: number;
  excessOrShortfall: number;
}

export interface ProjectedFinancialYear {
  year: number;
  revenue: number;
  ebitda: number;
  synergies: number;
  depreciationAndAmortization: number;
  ebit: number;
  sbc: number;
  interestExpense: number;
  ebt: number;
  cashTaxes: number;
  netIncome: number;
  capex: number;
  changeInNwc: number;
  unleveredFreeCashFlow: number;
  leveredFreeCashFlow: number;
}

export interface ProjectedFinancials {
  years: ProjectedFinancialYear[];
}

export interface DebtScheduleYear {
  year: number;
  beginningBalance: number;
  pikInterest: number;
  mandatoryAmortization: number;
  cashSweepRepayment: number;
  revolverDraw: number;
  endingBalance: number;
  cashInterest: number;
  cashRate: number;
}

export interface DebtScheduleOutput {
  trancheName: string;
  trancheType: string;
  years: DebtScheduleYear[];
}

export interface CashFlowWaterfallYear {
  year: number;
  ebitda: number;
  lessCashInterest: number;
  lessCashTaxes: number;
  lessCapex: number;
  lessChangeInNwc: number;
  lessMandatoryAmortization: number;
  lessManagementFee: number;
  lessOneTimeCosts: number;
  preSweepCashFlow: number;
  totalCashSweep: number;
  dividendRecap: number;
  revolverDrawOrRepayment: number;
  cashBuild: number;
  liquidityShortfall: number;
  endingCashBalance: number;
}

export interface CashFlowWaterfall {
  years: CashFlowWaterfallYear[];
}

export interface CreditMetricsYear {
  year: number;
  totalDebt: number;
  seniorDebt: number;
  netDebt: number;
  ebitda: number;
  totalLeverage: number | null;
  seniorLeverage: number | null;
  netLeverage: number | null;
  cashInterestCoverage: number | null;
  ebitdaLessCapexCoverage: number | null;
  fixedChargeCoverage: number | null;
  /** DSCR = (EBITDA - CapEx - Cash Taxes) / Total Debt Service */
  dscr: number | null;
  cumulativeDebtPaydownPct: number | null;
}

export interface CreditMetrics {
  years: CreditMetricsYear[];
}

export interface ExitAnalysisOutput {
  exitYear: number;
  exitEbitda: number;
  exitMultiple: number;
  exitEnterpriseValue: number;
  exitCosts: number;
  managementDilution: number;
  debtAtExit: number;
  cashAtExit: number;
  netDebtAtExit: number;
  exitEquityValue: number;
  sponsorOwnershipPct: number;
  sponsorExitEquity: number;
}

export interface ValueCreationBridgeItem {
  label: string;
  value: number;
  /** Percentage of total equity value change (exitEquity - entryEquity) */
  pct: number | null;
}

export interface GPEconomicsOutput {
  /** Total management fees paid over holding period */
  totalManagementFees: number;
  /** Carried interest paid to GP */
  carryPaid: number;
  /** Preferred return threshold (accrued over holding period) */
  preferredReturnAccrued: number;
  /** GP IRR on carry + fees */
  gpIrr: number | null;
  /** LP net IRR after fees and carry */
  lpNetIrr: number | null;
  /** LP net MOIC after fees and carry */
  lpNetMoic: number | null;
}

export interface ReturnsOutput {
  cashFlows: number[];
  totalDividends: number;
  grossIrr: number | null;
  netIrr: number | null;
  grossMoic: number | null;
  netMoic: number | null;
  entryEquityValue: number;
  exitEquityValue: number;
  sponsorEquityInvested: number;
  sponsorExitEquity: number;
  valueCreationBridge: ValueCreationBridgeItem[];
  gpEconomics: GPEconomicsOutput;
}

export interface ExitMultipleYearSensitivityCell {
  exitMultiple: number;
  exitYear: number;
  irr: number | null;
  moic: number | null;
}

export interface EntryExitMultipleSensitivityCell {
  entryMultiple: number;
  exitMultiple: number;
  irr: number | null;
  moic: number | null;
}

export interface GrowthMarginSensitivityCell {
  revenueGrowth: number;
  exitEbitdaMargin: number;
  irr: number | null;
  moic: number | null;
}

export interface SensitivityOutputs {
  exitMultipleByYear: ExitMultipleYearSensitivityCell[];
  entryByExitMultiple: EntryExitMultipleSensitivityCell[];
  growthByExitMargin: GrowthMarginSensitivityCell[];
}

export interface CircularityIterationSnapshot {
  iteration: number;
  year1Interest: number;
  year1CashTaxes: number;
  year1Lfcf: number;
  maxInterestDelta: number;
}

export interface LboDiagnostics {
  warnings: string[];
  circularity: {
    converged: boolean;
    tolerance: number;
    iterations: CircularityIterationSnapshot[];
  };
}

export interface LBOOutput {
  entryValuation: EntryValuationOutput;
  sourcesAndUses: SourcesAndUsesOutput;
  projectedFinancials: ProjectedFinancials;
  debtSchedule: DebtScheduleOutput[];
  cashFlowWaterfall: CashFlowWaterfall;
  creditMetrics: CreditMetrics;
  exitAnalysis: ExitAnalysisOutput;
  returns: ReturnsOutput;
  sensitivity: SensitivityOutputs;
  diagnostics: LboDiagnostics;
}
