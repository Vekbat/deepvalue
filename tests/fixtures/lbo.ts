import {
  generateDefaultExit,
  generateDefaultOperating,
  generateDefaultScenarios,
  generateDefaultTransaction,
} from "@/engines/lbo/defaults";
import type { ExitAssumptions, OperatingAssumptions } from "@/engines/lbo/types/assumptions";
import type {
  BalanceSheet,
  CashFlowStatement,
  HistoricalFinancials,
  IncomeStatement,
} from "@/engines/lbo/types/financial";
import type { TransactionStructure } from "@/engines/lbo/types/transaction";

/**
 * Inputs for the LBO engine.
 *
 * "sample" and "private sample" reproduce the worked cases that shipped with
 * the original LBO app. The hospital operator is an illustrative public
 * company at large-cap scale, in dollars: rounded, made-up figures, not
 * reported data for any real company. Real companies enter the tests with the
 * SEC data layer.
 */

// ── Row shapes used by the fixtures ─────────────────────────────────────────

interface IncomeRow {
  year: number;
  period: "FY" | "LTM";
  revenue: number;
  ebitda: number;
  da: number;
  operatingIncome?: number;
  interestExpense?: number;
  pretaxIncome?: number;
  incomeTaxExpense?: number;
  netIncome?: number;
  shares: number;
  epsDiluted?: number;
}

interface BalanceRow {
  year: number;
  period: "FY" | "LTM";
  cash: number;
  shortTermDebt: number | null;
  longTermDebt: number | null;
  totalDebt: number;
  netDebt: number;
}

interface CashFlowRow {
  year: number;
  period: "FY" | "LTM";
  netIncome?: number;
  da: number;
  sbc: number;
  changeInWorkingCapital: number;
  capex: number;
}

interface CompanyFixture {
  symbol: string;
  income: IncomeRow[];
  balance: BalanceRow[];
  cashFlow: CashFlowRow[];
  ltmIncome: IncomeRow | null;
  ltmBalance: BalanceRow | null;
  ltmCashFlow: CashFlowRow | null;
}

const orNull = (value: number | undefined): number | null => value ?? null;

function toIncomeStatement(symbol: string, row: IncomeRow): IncomeStatement {
  return {
    symbol,
    date: `${row.year}-12-31`,
    calendarYear: row.year,
    period: row.period,
    revenue: row.revenue,
    costOfRevenue: null,
    grossProfit: null,
    operatingExpenses: null,
    ebitda: row.ebitda,
    depreciationAndAmortization: row.da,
    operatingIncome: orNull(row.operatingIncome),
    interestExpense: orNull(row.interestExpense),
    pretaxIncome: orNull(row.pretaxIncome),
    incomeTaxExpense: orNull(row.incomeTaxExpense),
    netIncome: orNull(row.netIncome),
    weightedAverageShsOut: row.shares,
    weightedAverageShsOutDil: row.shares,
    eps: null,
    epsDiluted: orNull(row.epsDiluted),
  };
}

function toBalanceSheet(symbol: string, row: BalanceRow): BalanceSheet {
  return {
    symbol,
    date: `${row.year}-12-31`,
    calendarYear: row.year,
    period: row.period,
    cashAndCashEquivalents: row.cash,
    accountsReceivable: null,
    inventory: null,
    totalCurrentAssets: null,
    propertyPlantEquipmentNet: null,
    goodwillAndIntangibleAssets: null,
    totalAssets: null,
    accountsPayable: null,
    totalCurrentLiabilities: null,
    shortTermDebt: row.shortTermDebt,
    longTermDebt: row.longTermDebt,
    totalDebt: row.totalDebt,
    totalLiabilities: null,
    totalStockholdersEquity: null,
    netDebt: row.netDebt,
  };
}

function toCashFlowStatement(symbol: string, row: CashFlowRow): CashFlowStatement {
  return {
    symbol,
    date: `${row.year}-12-31`,
    calendarYear: row.year,
    period: row.period,
    netIncome: orNull(row.netIncome),
    depreciationAndAmortization: row.da,
    stockBasedCompensation: row.sbc,
    changeInWorkingCapital: row.changeInWorkingCapital,
    netCashProvidedByOperatingActivities: null,
    capitalExpenditure: row.capex,
    acquisitionsNet: null,
    netCashUsedForInvestingActivities: null,
    debtRepayment: null,
    debtIssued: null,
    dividendsPaid: null,
    netCashUsedProvidedByFinancingActivities: null,
    freeCashFlow: null,
  };
}

function toHistoricals(company: CompanyFixture): HistoricalFinancials {
  const { symbol } = company;
  return {
    symbol,
    annualIncomeStatements: company.income.map((row) => toIncomeStatement(symbol, row)),
    annualBalanceSheets: company.balance.map((row) => toBalanceSheet(symbol, row)),
    annualCashFlows: company.cashFlow.map((row) => toCashFlowStatement(symbol, row)),
    quarterlyIncomeStatements: [],
    quarterlyBalanceSheets: [],
    quarterlyCashFlows: [],
    ltmIncomeStatement: company.ltmIncome ? toIncomeStatement(symbol, company.ltmIncome) : null,
    ltmBalanceSheet: company.ltmBalance ? toBalanceSheet(symbol, company.ltmBalance) : null,
    ltmCashFlow: company.ltmCashFlow ? toCashFlowStatement(symbol, company.ltmCashFlow) : null,
  };
}

// ── Sample company (from the original runSampleLbo script) ──────────────────

export const sampleHistoricals = toHistoricals({
  symbol: "SAMPLE",
  income: [
    { year: 2021, period: "FY", revenue: 430, ebitda: 86, da: 9, shares: 100 },
    { year: 2022, period: "FY", revenue: 450, ebitda: 90, da: 9, shares: 100 },
    { year: 2023, period: "FY", revenue: 470, ebitda: 94, da: 9, shares: 100 },
    { year: 2024, period: "FY", revenue: 490, ebitda: 98, da: 10, shares: 100 },
    { year: 2025, period: "FY", revenue: 500, ebitda: 100, da: 10, shares: 100 },
  ],
  balance: [
    { year: 2025, period: "FY", cash: 0, shortTermDebt: 0, longTermDebt: 0, totalDebt: 0, netDebt: 0 },
  ],
  cashFlow: [
    { year: 2023, period: "FY", da: 9, sbc: 0, changeInWorkingCapital: 4.7, capex: -10 },
    { year: 2024, period: "FY", da: 10, sbc: 0, changeInWorkingCapital: 4.9, capex: -10 },
    { year: 2025, period: "FY", da: 10, sbc: 0, changeInWorkingCapital: 5, capex: -10 },
  ],
  ltmIncome: { year: 2025, period: "LTM", revenue: 500, ebitda: 100, da: 10, shares: 100 },
  ltmBalance: {
    year: 2025,
    period: "LTM",
    cash: 0,
    shortTermDebt: 0,
    longTermDebt: 0,
    totalDebt: 0,
    netDebt: 0,
  },
  ltmCashFlow: null,
});

const sampleTransaction: TransactionStructure = {
  entry: {
    premiumPct: null,
    offerPrice: null,
    entryEnterpriseValue: 1000,
    entryEbitdaMultiple: 10,
  },
  debtTranches: [
    {
      name: "Term Loan B",
      type: "TLB",
      initialBalance: 400,
      interestRateType: "floating",
      fixedRate: null,
      baseRate: 0.05,
      spread: 0.03,
      mandatoryAmortPct: 0.01,
      cashSweepPct: 0.5,
      cashSweepPriority: 1,
      maturityYears: 7,
      callProtectionYears: 0,
      prepaymentPenaltyPct: 0,
      isPIK: false,
      pikRate: null,
      commitmentFeePct: null,
    },
    {
      name: "Senior Notes",
      type: "seniorUnsecured",
      initialBalance: 200,
      interestRateType: "fixed",
      fixedRate: 0.08,
      baseRate: null,
      spread: null,
      mandatoryAmortPct: 0,
      cashSweepPct: 0,
      cashSweepPriority: 99,
      maturityYears: 8,
      callProtectionYears: 2,
      prepaymentPenaltyPct: 0,
      isPIK: false,
      pikRate: null,
      commitmentFeePct: null,
    },
  ],
  sourcesAndUses: {
    uses: [
      { name: "Equity Purchase Price", amount: 1000 },
      { name: "Refinanced Debt", amount: 0 },
      { name: "Transaction Fees", amount: 20 },
    ],
    sources: [
      { name: "Term Loan B", amount: 400 },
      { name: "Senior Notes", amount: 200 },
      { name: "Sponsor Equity", amount: 420 },
    ],
    totalSources: 1020,
    totalUses: 1020,
    excessOrShortfall: 0,
  },
  equityContribution: 420,
};

const flat = (value: number, years: number): number[] => new Array<number>(years).fill(value);

const sampleOperating: OperatingAssumptions = {
  projectionYears: 5,
  revenueGrowth: flat(0.05, 5),
  ebitdaMargin: flat(0.2, 5),
  daPercent: flat(0.02, 5),
  sbcPercent: flat(0, 5),
  detailedCostBuild: {
    enabled: false,
    grossMargin: flat(0.4, 5),
    sgnaPercent: flat(0.15, 5),
    rdPercent: flat(0, 5),
    otherOpExPercent: flat(0.05, 5),
  },
  taxRate: 0.25,
  capexPercent: flat(0.02, 5),
  nwcPercent: flat(0.01, 5),
  sofrForecast: flat(0.045, 5),
  sofrFlat: true,
  managementFee: 0,
  synergies: { total: 0, phaseInPct: flat(0, 5) },
  oneTimeCosts: 0,
};

const sampleExit: ExitAssumptions = {
  exitYear: 5,
  exitMultiple: 10,
  exitCostsPct: 0.02,
  mgmtDilutionPct: 0,
  dividendRecaps: flat(0, 5),
};

// ── Sample company under stress: every optional path in the engine ──────────

const stressTransaction: TransactionStructure = {
  entry: {
    premiumPct: null,
    offerPrice: null,
    entryEnterpriseValue: 1000,
    entryEbitdaMultiple: 10,
    entryMethod: "direct",
    targetCashBalance: 30,
    cashUsedAtClose: 10,
    minimumCashBalance: 15,
  },
  debtTranches: [
    {
      name: "Revolver",
      type: "revolver",
      initialBalance: 0,
      revolverCommitment: 60,
      interestRateType: "floating",
      fixedRate: null,
      baseRate: null,
      spread: 0.03,
      mandatoryAmortPct: 0,
      cashSweepPct: 0,
      cashSweepPriority: 0,
      maturityYears: 5,
      callProtectionYears: 0,
      prepaymentPenaltyPct: 0,
      isPIK: false,
      pikRate: null,
      commitmentFeePct: 0.005,
    },
    {
      name: "Term Loan B",
      type: "TLB",
      initialBalance: 450,
      interestRateType: "floating",
      fixedRate: null,
      baseRate: null,
      spread: 0.035,
      mandatoryAmortPct: 0.01,
      cashSweepPct: 1,
      cashSweepPriority: 1,
      maturityYears: 7,
      callProtectionYears: 1,
      prepaymentPenaltyPct: 0.01,
      isPIK: false,
      pikRate: null,
      commitmentFeePct: null,
    },
    {
      name: "Senior Notes",
      type: "seniorUnsecured",
      initialBalance: 150,
      interestRateType: "fixed",
      fixedRate: 0.09,
      baseRate: null,
      spread: null,
      mandatoryAmortPct: 0,
      cashSweepPct: 0.5,
      cashSweepPriority: 2,
      maturityYears: 6,
      callProtectionYears: 2,
      prepaymentPenaltyPct: 0,
      isPIK: false,
      pikRate: null,
      commitmentFeePct: null,
    },
    {
      name: "Mezzanine",
      type: "mezzanine",
      initialBalance: 80,
      interestRateType: "fixed",
      fixedRate: 0.1,
      baseRate: null,
      spread: null,
      mandatoryAmortPct: 0,
      cashSweepPct: 0,
      cashSweepPriority: 100,
      maturityYears: 8,
      callProtectionYears: 0,
      prepaymentPenaltyPct: 0,
      isPIK: true,
      pikRate: 0.04,
      commitmentFeePct: null,
    },
  ],
  sourcesAndUses: {
    uses: [
      { name: "Equity Purchase Price", amount: 1000 },
      { name: "Refinanced Debt", amount: 0 },
      { name: "Transaction Fees", amount: 25 },
    ],
    sources: [
      { name: "Revolver", amount: 0 },
      { name: "Term Loan B", amount: 450 },
      { name: "Senior Notes", amount: 150 },
      { name: "Mezzanine Debt", amount: 80 },
      { name: "Management Rollover", amount: 40 },
      { name: "Balance Sheet Cash", amount: 10 },
      { name: "Sponsor Equity", amount: 295 },
    ],
    totalSources: 1025,
    totalUses: 1025,
    excessOrShortfall: 0,
  },
  equityContribution: 295,
  gpEconomics: {
    managementFeePct: 0.015,
    carriedInterestPct: 0.2,
    preferredReturnPct: 0.08,
    catchUpPct: 1,
  },
};

const stressOperating: OperatingAssumptions = {
  projectionYears: 7,
  revenueGrowth: [0.06, 0.02, -0.08, 0.03, 0.05, 0.05, 0.04],
  ebitdaMargin: flat(0.2, 7),
  daPercent: flat(0.03, 7),
  sbcPercent: flat(0.01, 7),
  detailedCostBuild: {
    enabled: true,
    grossMargin: flat(0.42, 7),
    sgnaPercent: flat(0.17, 7),
    rdPercent: flat(0.02, 7),
    otherOpExPercent: flat(0.05, 7),
  },
  taxRate: 0.26,
  capexPercent: flat(0.04, 7),
  nwcPercent: flat(0.1, 7),
  sofrForecast: [0.05, 0.048, 0.045, 0.04, 0.038, 0.035, 0.035],
  sofrFlat: false,
  managementFee: 2,
  synergies: { total: 12, phaseInPct: [0.25, 0.5, 1, 1, 1, 1, 1] },
  oneTimeCosts: 18,
};

const stressExit: ExitAssumptions = {
  exitYear: 6,
  exitMultiple: 9.5,
  exitCostsPct: 0.015,
  mgmtDilutionPct: 0.05,
  dividendRecaps: [0, 0, 40, 0, 0, 0, 0],
};

// ── Private sample (from the original verifyCircularity script) ─────────────

export const privateSampleHistoricals = toHistoricals({
  symbol: "PRIVATE",
  income: [
    {
      year: 2025,
      period: "FY",
      revenue: 500,
      ebitda: 100,
      da: 20,
      operatingIncome: 80,
      interestExpense: 30,
      pretaxIncome: 50,
      incomeTaxExpense: 12.5,
      netIncome: 37.5,
      shares: 100,
    },
  ],
  balance: [
    {
      year: 2025,
      period: "FY",
      cash: 50,
      shortTermDebt: null,
      longTermDebt: null,
      totalDebt: 300,
      netDebt: 250,
    },
  ],
  cashFlow: [
    {
      year: 2025,
      period: "FY",
      netIncome: 37.5,
      da: 20,
      sbc: 0,
      changeInWorkingCapital: 5,
      capex: -15,
    },
  ],
  ltmIncome: {
    year: 2025,
    period: "LTM",
    revenue: 500,
    ebitda: 100,
    da: 20,
    operatingIncome: 80,
    interestExpense: 30,
    pretaxIncome: 50,
    incomeTaxExpense: 12.5,
    netIncome: 37.5,
    shares: 100,
  },
  ltmBalance: {
    year: 2025,
    period: "LTM",
    cash: 50,
    shortTermDebt: null,
    longTermDebt: null,
    totalDebt: 300,
    netDebt: 250,
  },
  ltmCashFlow: {
    year: 2025,
    period: "LTM",
    netIncome: 37.5,
    da: 20,
    sbc: 0,
    changeInWorkingCapital: 5,
    capex: -15,
  },
});

// ── Hospital operator: illustrative public company, in dollars ──────────────

const BN = 1_000_000_000;
const MM = 1_000_000;

function hospitalIncome(
  year: number,
  period: "FY" | "LTM",
  revenueBn: number,
  ebitdaBn: number,
  daBn: number,
  interestBn: number,
  sharesMm: number,
): IncomeRow {
  const revenue = revenueBn * BN;
  const ebitda = ebitdaBn * BN;
  const da = daBn * BN;
  const interestExpense = interestBn * BN;
  const operatingIncome = ebitda - da;
  const pretaxIncome = operatingIncome - interestExpense;
  const incomeTaxExpense = Math.round(pretaxIncome * 0.22);
  const netIncome = pretaxIncome - incomeTaxExpense;
  const shares = sharesMm * MM;
  return {
    year,
    period,
    revenue,
    ebitda,
    da,
    operatingIncome,
    interestExpense,
    pretaxIncome,
    incomeTaxExpense,
    netIncome,
    shares,
    epsDiluted: Math.round((netIncome / shares) * 100) / 100,
  };
}

function hospitalBalance(
  year: number,
  period: "FY" | "LTM",
  cashBn: number,
  shortTermDebtBn: number,
  totalDebtBn: number,
): BalanceRow {
  const cash = cashBn * BN;
  const shortTermDebt = shortTermDebtBn * BN;
  const totalDebt = totalDebtBn * BN;
  return {
    year,
    period,
    cash,
    shortTermDebt,
    longTermDebt: totalDebt - shortTermDebt,
    totalDebt,
    netDebt: totalDebt - cash,
  };
}

function hospitalCashFlow(
  year: number,
  period: "FY" | "LTM",
  daBn: number,
  sbcBn: number,
  changeInWorkingCapitalBn: number,
  capexBn: number,
): CashFlowRow {
  return {
    year,
    period,
    da: daBn * BN,
    sbc: sbcBn * BN,
    changeInWorkingCapital: changeInWorkingCapitalBn * BN,
    capex: capexBn * BN,
  };
}

export const hospitalOperatorHistoricals = toHistoricals({
  symbol: "HOSP",
  income: [
    hospitalIncome(2021, "FY", 58.75, 12.6, 2.85, 1.57, 330),
    hospitalIncome(2022, "FY", 60.23, 12.05, 2.97, 1.74, 295),
    hospitalIncome(2023, "FY", 64.97, 12.7, 3.08, 1.94, 275),
    hospitalIncome(2024, "FY", 70.6, 13.9, 3.31, 2.06, 262),
    hospitalIncome(2025, "FY", 75.2, 15.0, 3.45, 2.15, 245),
  ],
  balance: [
    hospitalBalance(2021, "FY", 1.45, 0.24, 34.6),
    hospitalBalance(2022, "FY", 0.91, 0.37, 38.1),
    hospitalBalance(2023, "FY", 0.94, 2.42, 39.8),
    hospitalBalance(2024, "FY", 1.93, 4.7, 43.0),
    hospitalBalance(2025, "FY", 1.1, 3.9, 44.5),
  ],
  cashFlow: [
    hospitalCashFlow(2021, "FY", 2.85, 0.44, -0.52, -3.58),
    hospitalCashFlow(2022, "FY", 2.97, 0.34, -0.83, -4.4),
    hospitalCashFlow(2023, "FY", 3.08, 0.35, -0.95, -4.74),
    hospitalCashFlow(2024, "FY", 3.31, 0.37, -0.41, -4.88),
    hospitalCashFlow(2025, "FY", 3.45, 0.39, -0.6, -5.0),
  ],
  ltmIncome: hospitalIncome(2025, "LTM", 76.0, 15.3, 3.5, 2.18, 243),
  ltmBalance: hospitalBalance(2025, "LTM", 1.05, 3.6, 44.9),
  ltmCashFlow: hospitalCashFlow(2025, "LTM", 3.5, 0.4, -0.55, -5.1),
});

const HOSPITAL_QUOTE_PRICE = 430;

const safe = (value: number | null | undefined, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const ensureLength = (values: number[], length: number): number[] => {
  if (values.length === length) return values;
  if (values.length > length) return values.slice(0, length);
  const fill = values.length ? (values[values.length - 1] ?? 0) : 0;
  return [...values, ...new Array<number>(length - values.length).fill(fill)];
};

const ramp = (start: number, end: number, years: number): number[] => {
  if (years <= 1) return [end];
  const step = (end - start) / (years - 1);
  return Array.from({ length: years }, (_, i) => start + step * i);
};

/** Entry figures the two buyout structures below are sized from. */
function entryFigures(historicals: HistoricalFinancials, quotePrice: number) {
  const ltmIs = historicals.ltmIncomeStatement;
  const ltmBs = historicals.ltmBalanceSheet;
  const annualIs =
    historicals.annualIncomeStatements[historicals.annualIncomeStatements.length - 1];
  const annualBs = historicals.annualBalanceSheets[historicals.annualBalanceSheets.length - 1];

  const ltmEbitda = Math.max(safe(ltmIs?.ebitda, safe(annualIs?.ebitda, 0)), 1);
  const dilutedShares = safe(
    ltmIs?.weightedAverageShsOutDil,
    safe(annualIs?.weightedAverageShsOutDil, 0),
  );
  const netDebt = safe(
    ltmBs?.netDebt,
    safe(
      annualBs?.netDebt,
      safe(annualBs?.totalDebt, 0) - safe(annualBs?.cashAndCashEquivalents, 0),
    ),
  );
  const totalDebtAtEntry = safe(ltmBs?.totalDebt, safe(annualBs?.totalDebt, 0));
  const cashAtEntry = safe(
    ltmBs?.cashAndCashEquivalents,
    safe(annualBs?.cashAndCashEquivalents, 0),
  );

  const premium = 0.15;
  const offerPrice = quotePrice * (1 + premium);
  const entryEv = offerPrice * dilutedShares + netDebt;
  const equityPurchasePrice = Math.max(entryEv - netDebt, 0);
  const fees = entryEv * 0.02;
  const totalUses = equityPurchasePrice + totalDebtAtEntry + fees;

  return {
    ltmEbitda,
    dilutedShares,
    netDebt,
    totalDebtAtEntry,
    cashAtEntry,
    premium,
    entryEv,
    equityPurchasePrice,
    fees,
    totalUses,
  };
}

/** 15% premium, 60% debt: revolver, term loan A, term loan B, senior notes. */
function moderateTransaction(
  historicals: HistoricalFinancials,
  quotePrice: number,
): TransactionStructure {
  const f = entryFigures(historicals, quotePrice);
  const targetDebt = f.totalUses * 0.6;
  const tla = targetDebt * (1 / 12);
  const tlb = targetDebt * (7 / 12);
  const seniorUnsecured = targetDebt * (4 / 12);
  const revolverCommitment = Math.max(f.ltmEbitda * 0.5, f.totalUses * 0.03);
  const sponsorEquity = f.totalUses - targetDebt;

  return {
    entry: {
      premiumPct: f.premium,
      offerPrice: quotePrice,
      entryEnterpriseValue: null,
      entryEbitdaMultiple: f.entryEv / f.ltmEbitda,
      entryMethod: undefined,
      dilutedShares: f.dilutedShares,
      existingNetDebt: f.netDebt,
      transactionFees: f.fees,
      targetCashBalance: f.cashAtEntry,
      cashUsedAtClose: 0,
    },
    debtTranches: [
      {
        name: "Revolver (Undrawn at Close)",
        type: "revolver",
        initialBalance: 0,
        revolverCommitment,
        interestRateType: "floating",
        fixedRate: null,
        baseRate: 0.045,
        spread: 0.025,
        mandatoryAmortPct: 0,
        cashSweepPct: 0,
        cashSweepPriority: 0,
        maturityYears: 5,
        callProtectionYears: 0,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: 0.0035,
      },
      {
        name: "Term Loan A",
        type: "TLA",
        initialBalance: tla,
        interestRateType: "floating",
        fixedRate: null,
        baseRate: 0.045,
        spread: 0.025,
        mandatoryAmortPct: 0.1,
        cashSweepPct: 0.5,
        cashSweepPriority: 1,
        maturityYears: 5,
        callProtectionYears: 0,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: null,
      },
      {
        name: "Term Loan B",
        type: "TLB",
        initialBalance: tlb,
        interestRateType: "floating",
        fixedRate: null,
        baseRate: 0.045,
        spread: 0.03,
        mandatoryAmortPct: 0.01,
        cashSweepPct: 0.5,
        cashSweepPriority: 2,
        maturityYears: 7,
        callProtectionYears: 0,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: null,
      },
      {
        name: "Senior Unsecured Notes",
        type: "seniorUnsecured",
        initialBalance: seniorUnsecured,
        interestRateType: "fixed",
        fixedRate: 0.08,
        baseRate: null,
        spread: null,
        mandatoryAmortPct: 0,
        cashSweepPct: 0,
        cashSweepPriority: 99,
        maturityYears: 8,
        callProtectionYears: 2,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: null,
      },
    ],
    sourcesAndUses: {
      uses: [
        { name: "Equity Purchase Price", amount: f.equityPurchasePrice },
        { name: "Refinance Existing Debt", amount: f.totalDebtAtEntry },
        { name: "Transaction Fees", amount: f.fees },
        { name: "Other Uses", amount: 0 },
      ],
      sources: [
        { name: "Revolver (Drawn at Close)", amount: 0 },
        { name: "Term Loan A", amount: tla },
        { name: "Term Loan B", amount: tlb },
        { name: "Senior Unsecured Notes", amount: seniorUnsecured },
        { name: "Sponsor Equity", amount: sponsorEquity },
      ],
      totalSources: f.totalUses,
      totalUses: f.totalUses,
      excessOrShortfall: 0,
    },
    equityContribution: sponsorEquity,
  };
}

/** 15% premium, 75% debt: revolver, term loan B, senior notes, PIK mezzanine. */
function aggressiveTransaction(
  historicals: HistoricalFinancials,
  quotePrice: number,
): TransactionStructure {
  const f = entryFigures(historicals, quotePrice);
  const targetDebt = f.totalUses * 0.75;
  const tlb = targetDebt * (8 / 15);
  const notes = targetDebt * (4 / 15);
  const mezz = targetDebt * (3 / 15);
  const revolverCommitment = Math.max(f.ltmEbitda * 0.5, f.totalUses * 0.03);
  const sponsorEquity = f.totalUses - targetDebt;

  return {
    entry: {
      premiumPct: f.premium,
      offerPrice: quotePrice,
      entryEnterpriseValue: null,
      entryEbitdaMultiple: f.entryEv / f.ltmEbitda,
      entryMethod: undefined,
      dilutedShares: f.dilutedShares,
      existingNetDebt: f.netDebt,
      transactionFees: f.fees,
      targetCashBalance: f.cashAtEntry,
      cashUsedAtClose: 0,
    },
    debtTranches: [
      {
        name: "Revolver (Undrawn at Close)",
        type: "revolver",
        initialBalance: 0,
        revolverCommitment,
        interestRateType: "floating",
        fixedRate: null,
        baseRate: 0.045,
        spread: 0.025,
        mandatoryAmortPct: 0,
        cashSweepPct: 0,
        cashSweepPriority: 0,
        maturityYears: 5,
        callProtectionYears: 0,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: 0.0035,
      },
      {
        name: "Term Loan B",
        type: "TLB",
        initialBalance: tlb,
        interestRateType: "floating",
        fixedRate: null,
        baseRate: 0.045,
        spread: 0.03,
        mandatoryAmortPct: 0.01,
        cashSweepPct: 0.5,
        cashSweepPriority: 1,
        maturityYears: 7,
        callProtectionYears: 0,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: null,
      },
      {
        name: "Senior Unsecured Notes",
        type: "seniorUnsecured",
        initialBalance: notes,
        interestRateType: "fixed",
        fixedRate: 0.08,
        baseRate: null,
        spread: null,
        mandatoryAmortPct: 0,
        cashSweepPct: 0,
        cashSweepPriority: 99,
        maturityYears: 8,
        callProtectionYears: 2,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: null,
      },
      {
        name: "Subordinated / Mezzanine",
        type: "mezzanine",
        initialBalance: mezz,
        interestRateType: "fixed",
        fixedRate: 0.12,
        baseRate: null,
        spread: null,
        mandatoryAmortPct: 0,
        cashSweepPct: 0,
        cashSweepPriority: 100,
        maturityYears: 8,
        callProtectionYears: 0,
        prepaymentPenaltyPct: 0,
        isPIK: true,
        pikRate: 0.03,
        commitmentFeePct: null,
      },
    ],
    sourcesAndUses: {
      uses: [
        { name: "Equity Purchase Price", amount: f.equityPurchasePrice },
        { name: "Refinance Existing Debt", amount: f.totalDebtAtEntry },
        { name: "Transaction Fees", amount: f.fees },
        { name: "Other Uses", amount: 0 },
      ],
      sources: [
        { name: "Revolver (Drawn at Close)", amount: 0 },
        { name: "Term Loan B", amount: tlb },
        { name: "Senior Unsecured Notes", amount: notes },
        { name: "Subordinated / Mezzanine", amount: mezz },
        { name: "Sponsor Equity", amount: sponsorEquity },
      ],
      totalSources: f.totalUses,
      totalUses: f.totalUses,
      excessOrShortfall: 0,
    },
    equityContribution: sponsorEquity,
  };
}

/** Default operating case stretched to seven years, as the original case scripts did. */
function sevenYearOperating(
  historicals: HistoricalFinancials,
  ebitdaMargin?: (start: number) => number[],
): OperatingAssumptions {
  const years = 7;
  const baseOp = generateDefaultOperating(historicals);
  const stretchedMargin = ensureLength(baseOp.ebitdaMargin, years);
  return {
    ...baseOp,
    projectionYears: years,
    revenueGrowth: ensureLength(baseOp.revenueGrowth, years),
    ebitdaMargin: ebitdaMargin ? ebitdaMargin(stretchedMargin[0] ?? 0.2) : stretchedMargin,
    daPercent: ensureLength(baseOp.daPercent, years),
    sbcPercent: ensureLength(baseOp.sbcPercent, years),
    capexPercent: ensureLength(baseOp.capexPercent, years),
    nwcPercent: ensureLength(baseOp.nwcPercent, years),
    sofrForecast: ensureLength(baseOp.sofrForecast, years),
    detailedCostBuild: {
      enabled: baseOp.detailedCostBuild?.enabled ?? false,
      grossMargin: ensureLength(baseOp.detailedCostBuild?.grossMargin ?? [0.4], years),
      sgnaPercent: ensureLength(baseOp.detailedCostBuild?.sgnaPercent ?? [0.15], years),
      rdPercent: ensureLength(baseOp.detailedCostBuild?.rdPercent ?? [0], years),
      otherOpExPercent: ensureLength(baseOp.detailedCostBuild?.otherOpExPercent ?? [0.05], years),
    },
    synergies: {
      ...baseOp.synergies,
      phaseInPct: ensureLength(baseOp.synergies.phaseInPct, years),
    },
  };
}

const sevenYearExit: ExitAssumptions = {
  exitYear: 7,
  exitMultiple: 13,
  exitCostsPct: 0.02,
  mgmtDilutionPct: 0,
  dividendRecaps: flat(0, 7),
};

// ── Cases ───────────────────────────────────────────────────────────────────

export interface LboCase {
  name: string;
  historicals: HistoricalFinancials;
  transaction: TransactionStructure;
  operating: OperatingAssumptions;
  exit: ExitAssumptions;
}

function defaultsCase(
  name: string,
  historicals: HistoricalFinancials,
  mode: "public" | "private",
): LboCase {
  const transaction = generateDefaultTransaction(historicals, mode);
  return {
    name,
    historicals,
    transaction,
    operating: generateDefaultOperating(historicals),
    exit: generateDefaultExit(transaction.entry.entryEbitdaMultiple ?? 10),
  };
}

const hospitalDefaults = defaultsCase(
  "hospital-operator-public-defaults",
  hospitalOperatorHistoricals,
  "public",
);
const hospitalScenarios = generateDefaultScenarios(hospitalOperatorHistoricals);

/** Every case below has its full engine output held in tests/golden/lbo/. */
export const lboCases: LboCase[] = [
  {
    name: "sample",
    historicals: sampleHistoricals,
    transaction: sampleTransaction,
    operating: sampleOperating,
    exit: sampleExit,
  },
  {
    name: "sample-stress",
    historicals: sampleHistoricals,
    transaction: stressTransaction,
    operating: stressOperating,
    exit: stressExit,
  },
  {
    name: "sample-liquidity-crunch",
    historicals: sampleHistoricals,
    transaction: stressTransaction,
    operating: {
      ...stressOperating,
      detailedCostBuild: { ...stressOperating.detailedCostBuild!, enabled: false },
      ebitdaMargin: flat(0.11, 7),
    },
    exit: stressExit,
  },
  defaultsCase("private-sample-defaults", privateSampleHistoricals, "private"),
  hospitalDefaults,
  {
    ...hospitalDefaults,
    name: "hospital-operator-downside",
    operating: hospitalScenarios.downside.operating,
    exit: hospitalScenarios.downside.exit,
  },
  {
    ...hospitalDefaults,
    name: "hospital-operator-upside",
    operating: hospitalScenarios.upside.operating,
    exit: hospitalScenarios.upside.exit,
  },
  {
    name: "hospital-operator-moderate",
    historicals: hospitalOperatorHistoricals,
    transaction: moderateTransaction(hospitalOperatorHistoricals, HOSPITAL_QUOTE_PRICE),
    operating: sevenYearOperating(hospitalOperatorHistoricals),
    exit: sevenYearExit,
  },
  {
    name: "hospital-operator-aggressive",
    historicals: hospitalOperatorHistoricals,
    transaction: aggressiveTransaction(hospitalOperatorHistoricals, HOSPITAL_QUOTE_PRICE),
    operating: sevenYearOperating(hospitalOperatorHistoricals, (start) => ramp(start, 0.23, 7)),
    exit: sevenYearExit,
  },
];
