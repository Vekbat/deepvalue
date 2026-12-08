import {
  ExitAssumptions,
  OperatingAssumptions,
  ScenarioAssumptions,
} from "./types/assumptions";
import type { HistoricalFinancials } from "../shared/financials";
import { CompanyMode, TransactionStructure } from "./types/transaction";

const safe = (value: number | null | undefined, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const avg = (values: number[]): number => {
  if (!values.length) return 0;
  return values.reduce((acc, value) => acc + value, 0) / values.length;
};

const weightedAvg = (values: number[]): number => {
  if (!values.length) return 0;
  let weightSum = 0;
  let valueSum = 0;
  values.forEach((value, idx) => {
    const weight = idx + 1;
    weightSum += weight;
    valueSum += value * weight;
  });
  return weightSum ? valueSum / weightSum : 0;
};

const getLtmEbitda = (historicals: HistoricalFinancials): number => {
  return safe(
    historicals.ltm.incomeStatement?.ebitda,
    safe(historicals.annual.incomeStatements[historicals.annual.incomeStatements.length - 1]?.ebitda, 0),
  );
};

const getLtmRevenue = (historicals: HistoricalFinancials): number => {
  return safe(
    historicals.ltm.incomeStatement?.revenue,
    safe(historicals.annual.incomeStatements[historicals.annual.incomeStatements.length - 1]?.revenue, 0),
  );
};

const getEntryNetDebt = (historicals: HistoricalFinancials): number => {
  const latestBS = historicals.annual.balanceSheets[historicals.annual.balanceSheets.length - 1];
  return safe(
    historicals.ltm.balanceSheet?.netDebt,
    safe(latestBS?.netDebt, safe(latestBS?.totalDebt, 0) - safe(latestBS?.cashAndCashEquivalents, 0)),
  );
};

const getEntryTotalDebt = (historicals: HistoricalFinancials): number => {
  const latestBS = historicals.annual.balanceSheets[historicals.annual.balanceSheets.length - 1];
  return safe(
    historicals.ltm.balanceSheet?.totalDebt,
    safe(latestBS?.totalDebt, 0),
  );
};

const getEntryCashBalance = (historicals: HistoricalFinancials): number => {
  const latestBS = historicals.annual.balanceSheets[historicals.annual.balanceSheets.length - 1];
  return safe(
    historicals.ltm.balanceSheet?.cashAndCashEquivalents,
    safe(latestBS?.cashAndCashEquivalents, 0),
  );
};

const getDilutedShares = (historicals: HistoricalFinancials): number => {
  return safe(
    historicals.ltm.incomeStatement?.weightedAverageSharesOutDiluted,
    safe(
      historicals.annual.incomeStatements[historicals.annual.incomeStatements.length - 1]
        ?.weightedAverageSharesOutDiluted,
      0,
    ),
  );
};

const taperTo = (start: number, end: number, years: number): number[] => {
  if (years <= 1) return [end];
  const step = (end - start) / (years - 1);
  return Array.from({ length: years }, (_, i) => start + step * i);
};

const trailingAnnual = <T>(arr: T[], n: number): T[] => arr.slice(Math.max(0, arr.length - n));

export const generateDefaultTransaction = (
  historicals: HistoricalFinancials,
  mode: CompanyMode,
): TransactionStructure => {
  const ltmEbitda = Math.max(getLtmEbitda(historicals), 1);
  const netDebt = getEntryNetDebt(historicals);
  const totalDebtAtEntry = getEntryTotalDebt(historicals);
  const targetCashBalance = getEntryCashBalance(historicals);
  const dilutedShares = getDilutedShares(historicals);

  const privateEntryMultiple = 10;
  const privateEntryEv = privateEntryMultiple * ltmEbitda;

  const publicSharePriceProxy =
    safe(historicals.ltm.incomeStatement?.epsDiluted, 0) > 0
      ? safe(historicals.ltm.incomeStatement?.epsDiluted, 0) * 15
      : 20;
  const publicPremium = 0.3;
  const publicEntryEv =
    publicSharePriceProxy * (1 + publicPremium) * Math.max(dilutedShares, 1) + netDebt;

  const entryEv = mode === "public" ? publicEntryEv : privateEntryEv;
  const transactionFees = entryEv * 0.02;
  const equityPurchasePrice = entryEv - netDebt;
  const totalUses = equityPurchasePrice + totalDebtAtEntry + transactionFees;

  const tlbBalance = ltmEbitda * 4;
  const notesBalance = ltmEbitda * 2;
  const totalDebt = tlbBalance + notesBalance;
  const sponsorEquity = totalUses - totalDebt;

  return {
    entry: {
      premiumPct: mode === "public" ? publicPremium : null,
      offerPrice: mode === "public" ? publicSharePriceProxy : null,
      entryEnterpriseValue: entryEv,
      entryEbitdaMultiple: ltmEbitda > 0 ? entryEv / ltmEbitda : null,
      entryMethod: mode === "public" ? "publicPremium" : "multiple",
      dilutedShares: mode === "public" ? dilutedShares : null,
      existingNetDebt: netDebt,
      transactionFees: mode === "public" ? null : transactionFees,
      targetCashBalance,
      cashUsedAtClose: 0,
    },
    debtTranches: [
      {
        name: "Revolver (Undrawn at Close)",
        type: "revolver",
        initialBalance: 0,
        revolverCommitment: ltmEbitda * 0.5,
        interestRateType: "floating",
        fixedRate: null,
        baseRate: 0.05,
        spread: 0.025,
        mandatoryAmortPct: 0,
        cashSweepPct: 0,
        cashSweepPriority: 0,
        maturityYears: 5,
        callProtectionYears: 0,
        prepaymentPenaltyPct: 0,
        isPIK: false,
        pikRate: null,
        commitmentFeePct: 0.004,
      },
      {
        name: "Term Loan B",
        type: "TLB",
        initialBalance: tlbBalance,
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
        initialBalance: notesBalance,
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
        { name: "Equity Purchase Price", amount: equityPurchasePrice },
        { name: "Refinance Existing Debt", amount: totalDebtAtEntry },
        { name: "Transaction Fees", amount: transactionFees },
      ],
      sources: [
        { name: "Revolver (Drawn at Close)", amount: 0 },
        { name: "Term Loan B", amount: tlbBalance },
        { name: "Senior Notes", amount: notesBalance },
        { name: "Sponsor Equity", amount: sponsorEquity },
      ],
      totalSources: totalUses,
      totalUses,
      excessOrShortfall: 0,
    },
    equityContribution: sponsorEquity,
  };
};

export const generateDefaultOperating = (
  historicals: HistoricalFinancials,
): OperatingAssumptions => {
  const years = 5;
  const annualIS = historicals.annual.incomeStatements;
  const annualCF = historicals.annual.cashFlowStatements;

  const hasHistory = annualIS.length >= 2;
  const latestRevenue = getLtmRevenue(historicals) || safe(annualIS[annualIS.length - 1]?.revenue, 0);

  let startGrowth = 0.05;
  if (hasHistory) {
    const firstRev = safe(annualIS[0]?.revenue, 0);
    const lastRev = safe(annualIS[annualIS.length - 1]?.revenue, latestRevenue);
    if (firstRev > 0 && lastRev > 0) {
      const cagr = (lastRev / firstRev) ** (1 / Math.max(annualIS.length - 1, 1)) - 1;
      startGrowth = Math.max(Math.min(cagr, 0.15), -0.05);
    }
  }

  const revenueGrowth = taperTo(startGrowth, 0.03, years);

  const trailingIS = trailingAnnual(annualIS, 3);
  const trailingCF = trailingAnnual(annualCF, 3);

  const ebitdaMargins = trailingIS
    .map((row) => ratio(safe(row.ebitda, 0), safe(row.revenue, 0)))
    .filter((v): v is number => v !== null);
  const daPercents = trailingIS
    .map((row) => ratio(safe(row.depreciationAndAmortization, 0), safe(row.revenue, 0)))
    .filter((v): v is number => v !== null);
  const capexPercents = trailingCF
    .map((row, idx) => {
      const rev = safe(trailingIS[idx]?.revenue, latestRevenue);
      return ratio(Math.abs(safe(row.capitalExpenditure, 0)), rev);
    })
    .filter((v): v is number => v !== null);
  const nwcPercents = trailingCF
    .map((row, idx) => {
      const rev = safe(trailingIS[idx]?.revenue, latestRevenue);
      return ratio(safe(row.changeInWorkingCapital, 0), rev);
    })
    .filter((v): v is number => v !== null);
  const sbcPercents = trailingCF
    .map((row, idx) => {
      const rev = safe(trailingIS[idx]?.revenue, latestRevenue);
      return ratio(safe(row.stockBasedCompensation, 0), rev);
    })
    .filter((v): v is number => v !== null);

  const baseEbitdaMargin = ebitdaMargins.length ? weightedAvg(ebitdaMargins) : 0.2;
  const baseDa = daPercents.length ? avg(daPercents) : 0.03;
  const baseCapex = capexPercents.length ? avg(capexPercents) : 0.03;
  const baseNwc = nwcPercents.length ? avg(nwcPercents) : 0.01;
  const baseSbc = sbcPercents.length ? avg(sbcPercents) : 0;

  return {
    projectionYears: years,
    revenueGrowth,
    ebitdaMargin: new Array<number>(years).fill(baseEbitdaMargin),
    daPercent: new Array<number>(years).fill(baseDa),
    sbcPercent: new Array<number>(years).fill(baseSbc),
    detailedCostBuild: {
      enabled: false,
      grossMargin: new Array<number>(years).fill(Math.min(baseEbitdaMargin + 0.2, 0.8)),
      sgnaPercent: new Array<number>(years).fill(0.15),
      rdPercent: new Array<number>(years).fill(0),
      otherOpExPercent: new Array<number>(years).fill(0.05),
    },
    taxRate: 0.25,
    capexPercent: new Array<number>(years).fill(baseCapex),
    nwcPercent: new Array<number>(years).fill(baseNwc),
    sofrForecast: new Array<number>(years).fill(0.045),
    sofrFlat: true,
    managementFee: 0,
    synergies: {
      total: 0,
      phaseInPct: new Array<number>(years).fill(0),
    },
    oneTimeCosts: 0,
  };
};

const ratio = (num: number, den: number): number | null => {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
  return num / den;
};

export const generateDefaultExit = (entryMultiple = 10): ExitAssumptions => {
  return {
    exitYear: 5,
    exitMultiple: entryMultiple,
    exitCostsPct: 0.02,
    mgmtDilutionPct: 0,
    dividendRecaps: [0, 0, 0, 0, 0],
  };
};

export const generateDefaultScenarios = (
  historicals: HistoricalFinancials,
): ScenarioAssumptions => {
  const baseOperating = generateDefaultOperating(historicals);
  const baseExit = generateDefaultExit();

  return {
    downside: {
      operating: {
        ...baseOperating,
        revenueGrowth: baseOperating.revenueGrowth.map((g) => g - 0.02),
        ebitdaMargin: baseOperating.ebitdaMargin.map((m) => m - 0.02),
      },
      exit: {
        ...baseExit,
        exitMultiple: baseExit.exitMultiple - 1,
        exitYear: 5,
      },
    },
    base: {
      operating: baseOperating,
      exit: baseExit,
    },
    upside: {
      operating: {
        ...baseOperating,
        revenueGrowth: baseOperating.revenueGrowth.map((g) => g + 0.02),
        ebitdaMargin: baseOperating.ebitdaMargin.map((m) => m + 0.02),
      },
      exit: {
        ...baseExit,
        exitMultiple: baseExit.exitMultiple + 1,
        exitYear: 5,
      },
    },
  };
};
