export type CompanyMode = "public" | "private";

export interface IncomeStatement {
  symbol: string;
  date: string;
  calendarYear: number;
  period: string;
  revenue: number | null;
  costOfRevenue: number | null;
  grossProfit: number | null;
  operatingExpenses: number | null;
  ebitda: number | null;
  depreciationAndAmortization: number | null;
  operatingIncome: number | null;
  interestExpense: number | null;
  pretaxIncome: number | null;
  incomeTaxExpense: number | null;
  netIncome: number | null;
  weightedAverageShsOut: number | null;
  weightedAverageShsOutDil: number | null;
  eps: number | null;
  epsDiluted: number | null;
}

export interface BalanceSheet {
  symbol: string;
  date: string;
  calendarYear: number;
  period: string;
  cashAndCashEquivalents: number | null;
  accountsReceivable: number | null;
  inventory: number | null;
  totalCurrentAssets: number | null;
  propertyPlantEquipmentNet: number | null;
  goodwillAndIntangibleAssets: number | null;
  totalAssets: number | null;
  accountsPayable: number | null;
  totalCurrentLiabilities: number | null;
  shortTermDebt: number | null;
  longTermDebt: number | null;
  totalDebt: number | null;
  totalLiabilities: number | null;
  totalStockholdersEquity: number | null;
  netDebt: number | null;
}

export interface CashFlowStatement {
  symbol: string;
  date: string;
  calendarYear: number;
  period: string;
  netIncome: number | null;
  depreciationAndAmortization: number | null;
  stockBasedCompensation: number | null;
  changeInWorkingCapital: number | null;
  netCashProvidedByOperatingActivities: number | null;
  capitalExpenditure: number | null;
  acquisitionsNet: number | null;
  netCashUsedForInvestingActivities: number | null;
  debtRepayment: number | null;
  debtIssued: number | null;
  dividendsPaid: number | null;
  netCashUsedProvidedByFinancingActivities: number | null;
  freeCashFlow: number | null;
}

export interface CompanyProfile {
  symbol: string;
  companyName: string | null;
  exchange: string | null;
  industry: string | null;
  sector: string | null;
  description: string | null;
  ceo: string | null;
  website: string | null;
  image: string | null;
  mktCap: number | null;
  currency: string | null;
  country: string | null;
  fullTimeEmployees: number | null;
  ipoDate: string | null;
}

export interface Quote {
  symbol: string;
  price: number | null;
  changesPercentage: number | null;
  marketCap: number | null;
  volume: number | null;
  avgVolume: number | null;
  pe: number | null;
  eps: number | null;
  previousClose: number | null;
  yearHigh: number | null;
  yearLow: number | null;
}

export interface KeyMetrics {
  symbol: string;
  date: string;
  enterpriseValue: number | null;
  evToRevenue: number | null;
  evToEbitda: number | null;
  peRatio: number | null;
  netDebtToEbitda: number | null;
  currentRatio: number | null;
  roe: number | null;
  roic: number | null;
}

export interface CompanySearchResult {
  symbol: string;
  name: string;
  exchangeShortName: string | null;
  stockExchange: string | null;
  sector?: string | null;
  type: string | null;
  currency: string | null;
}

export interface HistoricalFinancials {
  symbol: string;
  annualIncomeStatements: IncomeStatement[];
  annualBalanceSheets: BalanceSheet[];
  annualCashFlows: CashFlowStatement[];
  quarterlyIncomeStatements: IncomeStatement[];
  quarterlyBalanceSheets: BalanceSheet[];
  quarterlyCashFlows: CashFlowStatement[];
  ltmIncomeStatement: IncomeStatement | null;
  ltmBalanceSheet: BalanceSheet | null;
  ltmCashFlow: CashFlowStatement | null;
}
