import { ExitAssumptions, OperatingAssumptions } from "./types/assumptions";
import { solveIrr } from "../shared/financialMath";
import { latest, type HistoricalFinancials } from "../shared/financials";
import { projectRevenueDrivenLines } from "../shared/projections";
import {
  CashFlowWaterfall,
  CircularityIterationSnapshot,
  CreditMetrics,
  DebtScheduleOutput,
  EntryExitMultipleSensitivityCell,
  ExitAnalysisOutput,
  ExitMultipleYearSensitivityCell,
  GrowthMarginSensitivityCell,
  LBOOutput,
  ProjectedFinancialYear,
  ReturnsOutput,
  SensitivityOutputs,
  SourcesAndUsesOutput,
  ValueCreationBridgeItem,
} from "./types/output";
import { DebtTranche, TransactionStructure } from "./types/transaction";

type EngineInputs = {
  historicals: HistoricalFinancials;
  transaction: TransactionStructure;
  operating: OperatingAssumptions;
  exit: ExitAssumptions;
};

type EntryValuationInternal = {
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
  totalDebtAtEntry: number;
};

type DebtRow = {
  year: number;
  beginningBalance: number;
  pikInterest: number;
  mandatoryAmortization: number;
  cashSweepRepayment: number;
  revolverDraw: number;
  endingBalance: number;
  cashInterest: number;
  cashRate: number;
};

type DebtIterationOutput = {
  debtByTranche: DebtScheduleOutput[];
  yearlyInterest: number[];
  yearlyMandatory: number[];
  yearlySweep: number[];
  yearlyDividendRecap: number[];
  yearlyDrawOrRepay: number[];
  yearlyCashBuild: number[];
  yearlyLiquidityShortfall: number[];
  /** Operating and debt-service cash the facilities could not fund, which the sponsor puts in as further equity. */
  yearlyEquityCure: number[];
  yearlyEndingCash: number[];
  yearlyDebtEnding: number[];
  yearlySeniorDebtEnding: number[];
};

type CoreOutput = Omit<LBOOutput, "sensitivity">;

// Model values are in dollars; this is a $0.1M balance tolerance.
const SOURCES_USES_TOLERANCE = 100_000;
const CIRCULARITY_REL_TOLERANCE = 0.01;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

const safe = (value: number | null | undefined, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const ratio = (numerator: number, denominator: number): number | null => {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return null;
  }
  return numerator / denominator;
};

const arrAt = (values: number[], idx: number): number => {
  if (!values.length) return 0;
  return idx < values.length ? values[idx] : values[values.length - 1] ?? 0;
};

const sum = (values: number[]): number => values.reduce((acc, value) => acc + value, 0);
const oneTimeCostForYear = (oneTimeCosts: number, yearIdx: number): number =>
  yearIdx === 0 ? oneTimeCosts : 0;

const getEntryReferenceValues = (historicals: HistoricalFinancials) => {
  const latestAnnualIS = latest(historicals.annual.incomeStatements);
  const ltmIS = historicals.ltm.incomeStatement;
  const latestAnnualBS = latest(historicals.annual.balanceSheets);
  const ltmBS = historicals.ltm.balanceSheet;

  const entryEbitda = safe(ltmIS?.ebitda, safe(latestAnnualIS?.ebitda, 0));
  const entryRevenue = safe(ltmIS?.revenue, safe(latestAnnualIS?.revenue, 0));
  const dilutedShares = safe(
    ltmIS?.weightedAverageSharesOutDiluted,
    safe(latestAnnualIS?.weightedAverageSharesOutDiluted, 0),
  );
  const netDebtAtEntry = safe(
    ltmBS?.netDebt,
    safe(
      latestAnnualBS?.netDebt,
      safe(latestAnnualBS?.totalDebt, 0) - safe(latestAnnualBS?.cashAndCashEquivalents, 0),
    ),
  );
  const totalDebtAtEntry = safe(ltmBS?.totalDebt, safe(latestAnnualBS?.totalDebt, 0));

  return {
    entryEbitda,
    entryRevenue,
    dilutedShares,
    netDebtAtEntry,
    totalDebtAtEntry,
  };
};

const classifySourceBuckets = (transaction: TransactionStructure) => {
  let managementRollover = 0;
  let otherSources = 0;

  for (const source of transaction.sourcesAndUses.sources) {
    const name = source.name.toLowerCase();
    const amount = safe(source.amount, 0);
    if (name.includes("management") || name.includes("rollover")) {
      managementRollover += amount;
      continue;
    }
    if (
      name.includes("debt") ||
      name.includes("loan") ||
      name.includes("note") ||
      name.includes("revolver") ||
      name.includes("mezz") ||
      name.includes("subordinat") ||
      name.includes("seller financ")
    ) {
      continue;
    }
    if (name.includes("equity") || name.includes("sponsor")) {
      continue;
    }
    otherSources += amount;
  }

  return { managementRollover, otherSources };
};

const computeEntryValuation = (
  historicals: HistoricalFinancials,
  transaction: TransactionStructure,
): EntryValuationInternal => {
  const reference = getEntryReferenceValues(historicals);

  const premiumPct = transaction.entry.premiumPct;
  const sharePrice = transaction.entry.offerPrice;
  const dilutedShares = safe(transaction.entry.dilutedShares, reference.dilutedShares);
  const netDebtAtEntry = safe(transaction.entry.existingNetDebt, reference.netDebtAtEntry);
  const totalDebtAtEntry = Math.max(reference.totalDebtAtEntry, 0);
  const otherClaims = transaction.entry.otherClaims ?? 0;
  const hasPublicInputs = premiumPct !== null && sharePrice !== null && dilutedShares > 0;
  const entryMethod = transaction.entry.entryMethod;
  const usePublicPremium = entryMethod === "publicPremium";
  const usePublicMultiple = entryMethod === "publicMultiple";

  let entryEnterpriseValue = 0;
  let mode: "public" | "private" = "private";

  if (usePublicPremium || usePublicMultiple) {
    mode = "public";
    if (usePublicMultiple) {
      const publicMultiple = transaction.entry.entryEbitdaMultiple;
      if (publicMultiple !== null && publicMultiple !== undefined) {
        entryEnterpriseValue = safe(publicMultiple, 0) * reference.entryEbitda;
      } else {
        entryEnterpriseValue = safe(transaction.entry.entryEnterpriseValue, 0);
      }
    } else {
      entryEnterpriseValue =
        safe(sharePrice, 0) * (1 + safe(premiumPct, 0)) * dilutedShares + netDebtAtEntry + otherClaims;
    }
  } else if (hasPublicInputs) {
    mode = "public";
    entryEnterpriseValue =
      safe(sharePrice, 0) * (1 + safe(premiumPct, 0)) * dilutedShares + netDebtAtEntry + otherClaims;
  } else {
    const useDirect = transaction.entry.entryMethod === "direct";
    const directEv = transaction.entry.entryEnterpriseValue;
    if (useDirect && directEv !== null) {
      entryEnterpriseValue = directEv;
    } else {
      entryEnterpriseValue = safe(transaction.entry.entryEbitdaMultiple, 0) * reference.entryEbitda;
    }
  }

  const entryMultiple = ratio(entryEnterpriseValue, reference.entryEbitda) ?? 0;
  const entryEquityValue = entryEnterpriseValue - netDebtAtEntry - otherClaims;

  return {
    mode,
    entryEnterpriseValue,
    entryEquityValue,
    entryEbitda: reference.entryEbitda,
    entryMultiple,
    sharePrice,
    premiumPct,
    offerPrice: transaction.entry.offerPrice,
    dilutedShares: dilutedShares || null,
    netDebtAtEntry,
    totalDebtAtEntry,
  };
};

const computeSourcesAndUses = (
  transaction: TransactionStructure,
  entry: EntryValuationInternal,
): SourcesAndUsesOutput => {
  const uses = transaction.sourcesAndUses.uses;
  const debtTotal = sum(
    transaction.debtTranches.map((tranche) => safe(tranche.initialBalance, 0)),
  );
  const classified = classifySourceBuckets(transaction);

  const refinancedDebt = uses
    .filter((item) => item.name.toLowerCase().includes("refinanc"))
    .reduce((acc, item) => acc + safe(item.amount), 0);

  const fees = uses
    .filter((item) => item.name.toLowerCase().includes("fee"))
    .reduce((acc, item) => acc + safe(item.amount), 0);

  const explicitUsesTotal = uses.reduce((acc, item) => acc + safe(item.amount), 0);
  const totalUses =
    explicitUsesTotal > 0
      ? explicitUsesTotal
      : entry.entryEquityValue + (refinancedDebt || entry.totalDebtAtEntry) + fees;

  const sponsorEquityPlug =
    totalUses - debtTotal - classified.managementRollover - classified.otherSources;

  const explicitSourcesTotal = transaction.sourcesAndUses.sources.reduce(
    (acc, item) => acc + safe(item.amount),
    0,
  );
  const totalSources =
    explicitSourcesTotal > 0
      ? explicitSourcesTotal
      :
          debtTotal +
          classified.managementRollover +
          classified.otherSources +
          sponsorEquityPlug;

  const excessOrShortfall = totalSources - totalUses;

  if (Math.abs(excessOrShortfall) > SOURCES_USES_TOLERANCE) {
    throw new Error(
      `Sources/Uses mismatch: sources ${totalSources.toFixed(2)} vs uses ${totalUses.toFixed(2)} (diff ${excessOrShortfall.toFixed(2)} > ${SOURCES_USES_TOLERANCE.toFixed(2)}).`,
    );
  }

  return {
    totalUses,
    totalSources,
    totalDebt: debtTotal,
    managementRollover: classified.managementRollover,
    otherSources: classified.otherSources,
    sponsorEquity: sponsorEquityPlug,
    fees,
    refinancedDebt: refinancedDebt || entry.totalDebtAtEntry,
    excessOrShortfall,
  };
};

const claimsPayout = (operating: OperatingAssumptions): number =>
  Math.max(operating.claimsPayout ?? 0, 0);

// Use one cash identity both for debt sizing during the interest loop and for
// the final waterfall. Minority distributions are after-tax cash outflows.
function cashBeforeSweep(
  p: ProjectedFinancialYear, operating: OperatingAssumptions,
  yearIndex: number, cashInterest: number, mandatory: number,
): number {
  return p.ebitda - cashInterest - p.cashTaxes - p.capex - p.changeInNwc - mandatory -
    operating.managementFee - claimsPayout(operating) - oneTimeCostForYear(operating.oneTimeCosts, yearIndex);
}

const projectFinancials = (
  operating: OperatingAssumptions,
  entryRevenue: number,
  interestForTaxes: number[],
): ProjectedFinancialYear[] => {
  const years = operating.projectionYears;
  const projected: ProjectedFinancialYear[] = [];

  // Revenue, D&A, SBC, capex and the change in working capital come from the
  // projection core shared with the DCF engine.
  const drivenLines = projectRevenueDrivenLines(entryRevenue, years, {
    growthRate: (i) => arrAt(operating.revenueGrowth, i),
    daPercent: (i) => arrAt(operating.daPercent, i),
    sbcPercent: (i) => arrAt(operating.sbcPercent, i),
    capexPercent: (i) => arrAt(operating.capexPercent, i),
    nwcPercent: (i) => arrAt(operating.nwcPercent, i),
  });

  for (let i = 0; i < years; i += 1) {
    const line = drivenLines[i]!;
    const marginFromArray = arrAt(operating.ebitdaMargin, i);
    const detailed = operating.detailedCostBuild;
    const ebitdaMargin =
      detailed?.enabled
        ? arrAt(detailed.grossMargin, i) -
          arrAt(detailed.sgnaPercent, i) -
          arrAt(detailed.rdPercent, i) -
          arrAt(detailed.otherOpExPercent, i)
        : marginFromArray;
    const synergyPct = arrAt(operating.synergies.phaseInPct, i);

    const revenue = line.revenue;
    const synergies = operating.synergies.total * synergyPct;
    const ebitda = revenue * ebitdaMargin + synergies;
    const depreciationAndAmortization = line.depreciationAndAmortization;
    const ebit = ebitda - depreciationAndAmortization;
    const sbc = line.stockBasedCompensation;

    const taxInterest = i === 0 ? safe(interestForTaxes[0], 0) : safe(interestForTaxes[i], 0);
    const ebt = ebit - taxInterest;
    const cap = operating.interestDeductionCap;
    const deductible = cap !== null && cap !== undefined && cap >= 0 ? Math.min(taxInterest, Math.max(ebitda, 0) * cap) : taxInterest;
    const cashTaxes = Math.max((ebit - deductible) * operating.taxRate, 0);
    const netIncome = ebt - cashTaxes;

    const capex = line.capex;
    const changeInNwc = line.changeInNwc;
    const unleveredFreeCashFlow =
      ebit * (1 - operating.taxRate) +
      depreciationAndAmortization -
      capex -
      changeInNwc;
    const leveredFreeCashFlow =
      netIncome +
      depreciationAndAmortization -
      capex -
      changeInNwc +
      sbc -
      operating.managementFee -
      claimsPayout(operating) -
      oneTimeCostForYear(operating.oneTimeCosts, i);

    projected.push({
      year: i + 1,
      revenue,
      ebitda,
      synergies,
      depreciationAndAmortization,
      ebit,
      sbc,
      interestExpense: safe(interestForTaxes[i], 0),
      ebt,
      cashTaxes,
      netIncome,
      capex,
      changeInNwc,
      unleveredFreeCashFlow,
      leveredFreeCashFlow,
    });
  }

  return projected;
};

/**
 * The revolver draw needed to net `cashNeeded` after paying the draw's own
 * interest for the year, taken on half the amount as it is drawn through the year.
 */
const grossUpForDrawInterest = (cashNeeded: number, cashRate: number): number => {
  const halfYearRate = cashRate * 0.5;
  return halfYearRate > 0 && halfYearRate < 1 ? cashNeeded / (1 - halfYearRate) : cashNeeded;
};

const getCashRate = (
  tranche: DebtTranche,
  operating: OperatingAssumptions,
  yearIdx: number,
): number => {
  if (tranche.interestRateType === "fixed") {
    return safe(tranche.fixedRate, 0);
  }
  const modeledBaseRate = arrAt(operating.sofrForecast, yearIdx);
  const fallbackBaseRate = safe(tranche.baseRate, modeledBaseRate);
  return fallbackBaseRate + safe(tranche.spread, 0);
};

const runDebtSchedule = (
  transaction: TransactionStructure,
  operating: OperatingAssumptions,
  exit: ExitAssumptions,
  projected: ProjectedFinancialYear[],
  openingCash: number,
): DebtIterationOutput => {
  const years = operating.projectionYears;
  const effectiveExitYear = clamp(exit.exitYear, 1, years);
  const tranches = transaction.debtTranches;
  const sortedSweepIndexes = tranches
    .map((_, idx) => idx)
    .sort((a, b) => tranches[a]!.cashSweepPriority - tranches[b]!.cashSweepPriority);

  const revolverIndex = tranches.findIndex((tranche) => tranche.type === "revolver");

  const rowsByTranche: DebtRow[][] = tranches.map(() => []);
  const yearlyInterest = new Array<number>(years).fill(0);
  const yearlyMandatory = new Array<number>(years).fill(0);
  const yearlySweep = new Array<number>(years).fill(0);
  const yearlyDividendRecap = new Array<number>(years).fill(0);
  const yearlyDrawOrRepay = new Array<number>(years).fill(0);
  const yearlyCashBuild = new Array<number>(years).fill(0);
  const yearlyLiquidityShortfall = new Array<number>(years).fill(0);
  const yearlyEquityCure = new Array<number>(years).fill(0);
  const yearlyEndingCash = new Array<number>(years).fill(0);
  const yearlyDebtEnding = new Array<number>(years).fill(0);
  const yearlySeniorDebtEnding = new Array<number>(years).fill(0);

  let cumulativeCash = Math.max(openingCash, 0);

  for (let yearIdx = 0; yearIdx < years; yearIdx += 1) {
    const year = yearIdx + 1;
    const beginningCash = cumulativeCash;

    for (let trancheIdx = 0; trancheIdx < tranches.length; trancheIdx += 1) {
      const tranche = tranches[trancheIdx]!;
      const prevEnding =
        yearIdx === 0
          ? safe(tranche.initialBalance, 0)
          : rowsByTranche[trancheIdx]![yearIdx - 1]!.endingBalance;

      const pikInterest = tranche.isPIK ? prevEnding * safe(tranche.pikRate, 0) : 0;
      const balanceAfterPik = prevEnding + pikInterest;
      const mandatoryAmortization = Math.min(
        safe(tranche.initialBalance, 0) * safe(tranche.mandatoryAmortPct, 0),
        Math.max(balanceAfterPik, 0),
      );
      const balanceAfterMandatory = balanceAfterPik - mandatoryAmortization;
      const cashRate = getCashRate(tranche, operating, yearIdx);

      const averageBalance = (prevEnding + balanceAfterMandatory) / 2;
      let cashInterest = averageBalance * cashRate;

      if (tranche.type === "revolver" && safe(tranche.commitmentFeePct, 0) > 0) {
        const commitment = safe(tranche.revolverCommitment, safe(tranche.initialBalance, 0));
        const undrawn = Math.max(commitment - prevEnding, 0);
        cashInterest += undrawn * safe(tranche.commitmentFeePct, 0);
      }

      rowsByTranche[trancheIdx]!.push({
        year,
        beginningBalance: prevEnding,
        pikInterest,
        mandatoryAmortization,
        cashSweepRepayment: 0,
        revolverDraw: 0,
        endingBalance: balanceAfterMandatory,
        cashInterest,
        cashRate,
      });

      yearlyInterest[yearIdx] += cashInterest;
      yearlyMandatory[yearIdx] += mandatoryAmortization;
    }

    const p = projected[yearIdx]!;
    let preSweepCashFlow = cashBeforeSweep(p, operating, yearIdx, yearlyInterest[yearIdx]!, yearlyMandatory[yearIdx]!);

    if (revolverIndex >= 0) {
      const revolver = tranches[revolverIndex]!;
      const revolverRow = rowsByTranche[revolverIndex]![yearIdx]!;
      const commitment = safe(revolver.revolverCommitment, safe(revolver.initialBalance, 0));

      // Draw only for true liquidity deficit after applying beginning cash.
      // A draw is outstanding for half the year on average, and that interest
      // is paid in cash, so the draw is sized to cover the deficit and its own
      // interest.
      const deficitBeforeDraw = Math.max(-(cumulativeCash + preSweepCashFlow), 0);
      if (deficitBeforeDraw > 0) {
        const availableToDraw = Math.max(commitment - revolverRow.endingBalance, 0);
        const draw = Math.min(
          grossUpForDrawInterest(deficitBeforeDraw, revolverRow.cashRate),
          availableToDraw,
        );

        if (draw > 0) {
          revolverRow.revolverDraw = draw;
          revolverRow.endingBalance += draw;
          const drawInterestAdj = draw * revolverRow.cashRate * 0.5;
          revolverRow.cashInterest += drawInterestAdj;
          yearlyInterest[yearIdx] += drawInterestAdj;
          preSweepCashFlow += draw - drawInterestAdj;
          yearlyDrawOrRepay[yearIdx] += draw;
        }
      }
    }

    // Cash available after core operating flows and mandatory debt service.
    let cashAvailable = cumulativeCash + preSweepCashFlow;
    let liquidityShortfall = 0;
    if (cashAvailable < 0) {
      // Operations and debt service the cash and the revolver cannot meet: the sponsor funds the gap (an equity cure),
      // and the returns count it as money put in. An unfunded optional dividend below is not a cure: it is not paid.
      liquidityShortfall += -cashAvailable;
      yearlyEquityCure[yearIdx] = -cashAvailable;
      cashAvailable = 0;
    }

    // Dividend recap is processed before optional cash sweep/repayment.
    // Recaps only apply during the hold period through exit year.
    const requestedRecap =
      yearIdx < effectiveExitYear
        ? Math.max(safe(exit.dividendRecaps[yearIdx], 0), 0)
        : 0;
    let recapPaid = 0;
    if (requestedRecap > 0) {
      const cashFunding = Math.min(cashAvailable, requestedRecap);
      recapPaid += cashFunding;
      cashAvailable -= cashFunding;

      let remaining = requestedRecap - cashFunding;
      if (remaining > 0 && revolverIndex >= 0) {
        const revolver = tranches[revolverIndex]!;
        const revolverRow = rowsByTranche[revolverIndex]![yearIdx]!;
        const commitment = safe(revolver.revolverCommitment, safe(revolver.initialBalance, 0));
        const availableToDraw = Math.max(commitment - revolverRow.endingBalance, 0);
        // The draw pays its own half-year of interest; the rest goes to the recap.
        const drawTotal = Math.min(
          grossUpForDrawInterest(remaining, revolverRow.cashRate),
          availableToDraw,
        );

        if (drawTotal > 0) {
          const drawInterestAdj = drawTotal * revolverRow.cashRate * 0.5;
          const drawForRecap = drawTotal - drawInterestAdj;
          revolverRow.revolverDraw += drawTotal;
          revolverRow.endingBalance += drawTotal;
          revolverRow.cashInterest += drawInterestAdj;
          yearlyInterest[yearIdx] += drawInterestAdj;
          yearlyDrawOrRepay[yearIdx] += drawTotal;
          recapPaid += drawForRecap;
          remaining -= drawForRecap;
        }
      }

      // Unfunded recap is not paid; track it as liquidity shortfall only.
      if (remaining > 0) {
        liquidityShortfall += remaining;
      }
    }
    yearlyDividendRecap[yearIdx] = recapPaid;

    // Optional debt paydown (revolver repayment + cash sweep) from remaining cash only.
    // 3B: Reserve minimum cash balance before sweeping
    const minCashReserve = Math.max(safe(transaction.entry.minimumCashBalance, 0), 0);
    const reservedCash = Math.min(cashAvailable, minCashReserve);
    let remainingOptionalCash = cashAvailable - reservedCash;

    if (revolverIndex >= 0 && remainingOptionalCash > 0) {
      const revolverRow = rowsByTranche[revolverIndex]![yearIdx]!;
      if (revolverRow.endingBalance > 0) {
        const repay = Math.min(remainingOptionalCash, revolverRow.endingBalance);
        if (repay > 0) {
          revolverRow.cashSweepRepayment += repay;
          revolverRow.endingBalance -= repay;
          remainingOptionalCash -= repay;
          yearlyDrawOrRepay[yearIdx] -= repay;
          yearlySweep[yearIdx] += repay;
        }
      }
    }

    if (remainingOptionalCash > 0) {
      let remainingSweep = remainingOptionalCash;
      const baseSweep = remainingOptionalCash;

      for (const trancheIdx of sortedSweepIndexes) {
        const tranche = tranches[trancheIdx]!;
        if (tranche.type === "revolver") continue;

        // 2A: Enforce call protection — skip tranche if still within call protection period
        const currentYear = yearIdx + 1; // yearIdx is 0-based, callProtectionYears is count from close
        if (tranche.callProtectionYears > 0 && currentYear <= tranche.callProtectionYears) continue;

        const row = rowsByTranche[trancheIdx]![yearIdx]!;
        if (row.endingBalance <= 0) continue;

        const trancheBudget = baseSweep * safe(tranche.cashSweepPct, 0);
        let allocation = Math.min(remainingSweep, trancheBudget, row.endingBalance);
        if (allocation <= 0) continue;

        // 2B: Apply prepayment penalty — deduct penalty from available cash
        const penaltyRate = safe(tranche.prepaymentPenaltyPct, 0);
        if (penaltyRate > 0) {
          const penaltyCost = allocation * penaltyRate;
          // If penalty + principal exceeds budget, reduce allocation
          if (allocation + penaltyCost > trancheBudget) {
            allocation = trancheBudget / (1 + penaltyRate);
          }
          allocation = Math.min(allocation, row.endingBalance);
          const actualPenalty = allocation * penaltyRate;
          remainingSweep -= actualPenalty;
          row.cashInterest += actualPenalty; // penalty treated as additional interest cost
          yearlyInterest[yearIdx] += actualPenalty;
        }

        row.cashSweepRepayment += allocation;
        row.endingBalance -= allocation;
        remainingSweep -= allocation;
        yearlySweep[yearIdx] += allocation;
      }

      remainingOptionalCash = remainingSweep;
    }

    // Cash carried forward: whatever the sweep left, plus the reserve it could not touch.
    cumulativeCash = remainingOptionalCash + reservedCash;
    yearlyLiquidityShortfall[yearIdx] = liquidityShortfall;
    yearlyCashBuild[yearIdx] = cumulativeCash - beginningCash;

    yearlyEndingCash[yearIdx] = cumulativeCash;

    let debtEnding = 0;
    let seniorDebtEnding = 0;

    for (let trancheIdx = 0; trancheIdx < tranches.length; trancheIdx += 1) {
      const tranche = tranches[trancheIdx]!;
      const row = rowsByTranche[trancheIdx]![yearIdx]!;
      debtEnding += row.endingBalance;
      if (
        tranche.type === "revolver" ||
        tranche.type === "TLA" ||
        tranche.type === "TLB" ||
        tranche.type === "seniorSecured"
      ) {
        seniorDebtEnding += row.endingBalance;
      }
    }

    yearlyDebtEnding[yearIdx] = debtEnding;
    yearlySeniorDebtEnding[yearIdx] = seniorDebtEnding;
  }

  const debtByTranche: DebtScheduleOutput[] = tranches.map((tranche, trancheIdx) => ({
    trancheName: tranche.name,
    trancheType: tranche.type,
    years: rowsByTranche[trancheIdx]!,
  }));

  return {
    debtByTranche,
    yearlyInterest,
    yearlyMandatory,
    yearlySweep,
    yearlyDividendRecap,
    yearlyDrawOrRepay,
    yearlyCashBuild,
    yearlyLiquidityShortfall,
    yearlyEquityCure,
    yearlyEndingCash,
    yearlyDebtEnding,
    yearlySeniorDebtEnding,
  };
};

const buildWaterfall = (
  operating: OperatingAssumptions,
  projected: ProjectedFinancialYear[],
  debt: DebtIterationOutput,
): CashFlowWaterfall => {
  return {
    years: projected.map((p, idx) => ({
      year: p.year,
      ebitda: p.ebitda,
      lessCashInterest: debt.yearlyInterest[idx]!,
      lessCashTaxes: p.cashTaxes,
      lessCapex: p.capex,
      lessChangeInNwc: p.changeInNwc,
      lessMandatoryAmortization: debt.yearlyMandatory[idx]!,
      lessManagementFee: operating.managementFee,
      ...(claimsPayout(operating) > 0 ? { lessClaimsPayout: claimsPayout(operating) } : {}),
      lessOneTimeCosts: oneTimeCostForYear(operating.oneTimeCosts, idx),
      preSweepCashFlow: cashBeforeSweep(p, operating, idx, debt.yearlyInterest[idx]!, debt.yearlyMandatory[idx]!),
      totalCashSweep: debt.yearlySweep[idx]!,
      dividendRecap: debt.yearlyDividendRecap[idx]!,
      revolverDrawOrRepayment: debt.yearlyDrawOrRepay[idx]!,
      cashBuild: debt.yearlyCashBuild[idx]!,
      liquidityShortfall: debt.yearlyLiquidityShortfall[idx]!,
      endingCashBalance: debt.yearlyEndingCash[idx]!,
    })),
  };
};

const buildCreditMetrics = (
  projected: ProjectedFinancialYear[],
  debt: DebtIterationOutput,
): CreditMetrics => {
  const initialDebt = projected.length
    ? debt.debtByTranche.reduce(
        (acc, tranche) => acc + tranche.years[0]!.beginningBalance,
        0,
      )
    : 0;

  return {
    years: projected.map((p, idx) => {
      const totalDebt = debt.yearlyDebtEnding[idx]!;
      const seniorDebt = debt.yearlySeniorDebtEnding[idx]!;
      const cash = debt.yearlyEndingCash[idx]!;
      const netDebt = totalDebt - cash;
      const interest = debt.yearlyInterest[idx]!;
      const mandatory = debt.yearlyMandatory[idx]!;

      return {
        year: p.year,
        totalDebt,
        seniorDebt,
        netDebt,
        ebitda: p.ebitda,
        totalLeverage: ratio(totalDebt, p.ebitda),
        seniorLeverage: ratio(seniorDebt, p.ebitda),
        netLeverage: ratio(netDebt, p.ebitda),
        cashInterestCoverage: ratio(p.ebitda, interest),
        ebitdaLessCapexCoverage: ratio(p.ebitda - p.capex, interest),
        fixedChargeCoverage: ratio(
          p.ebitda - p.capex - p.cashTaxes,
          interest + mandatory,
        ),
        dscr: ratio(p.ebitda - p.capex - p.cashTaxes, interest + mandatory + debt.yearlySweep[idx]!),
        cumulativeDebtPaydownPct: ratio(initialDebt - totalDebt, initialDebt),
      };
    }),
  };
};

const buildExitAnalysis = (
  exit: ExitAssumptions,
  sourcesUses: SourcesAndUsesOutput,
  projected: ProjectedFinancialYear[],
  debt: DebtIterationOutput,
): ExitAnalysisOutput => {
  const exitYear = clamp(exit.exitYear, 1, projected.length);
  const idx = exitYear - 1;
  const exitEbitda = projected[idx]!.ebitda;
  const exitEnterpriseValue = exitEbitda * exit.exitMultiple;
  const debtAtExit = debt.yearlyDebtEnding[idx]!;
  const cashAtExit = debt.yearlyEndingCash[idx]!;
  const netDebtAtExit = debtAtExit - cashAtExit;
  const exitCosts = exitEnterpriseValue * exit.exitCostsPct;

  // Claims that stayed in place through the buyout (minorities, preferred stock, pension deficit) are paid out of the exit value.
  const preDilutionEquity = exitEnterpriseValue - netDebtAtExit - (exit.otherClaims ?? 0) - exitCosts;
  const managementDilution = Math.max(preDilutionEquity, 0) * exit.mgmtDilutionPct;
  const exitEquityValue = preDilutionEquity - managementDilution;

  const totalEntryEquity = sourcesUses.sponsorEquity + sourcesUses.managementRollover;
  const sponsorOwnershipPct =
    totalEntryEquity > 0 ? sourcesUses.sponsorEquity / totalEntryEquity : 1;
  // Equity is a residual claim: at an exit worth less than the debt and claims ahead of it, the shareholders receive
  // nothing and the creditors bear the rest. The sponsor guarantees no debt, so it never pays in at exit.
  const sponsorExitEquity = Math.max(exitEquityValue, 0) * sponsorOwnershipPct;

  return {
    exitYear,
    exitEbitda,
    exitMultiple: exit.exitMultiple,
    exitEnterpriseValue,
    exitCosts,
    managementDilution,
    debtAtExit,
    cashAtExit,
    netDebtAtExit,
    exitEquityValue,
    sponsorOwnershipPct,
    sponsorExitEquity,
  };
};

const buildReturns = (
  entry: EntryValuationInternal,
  sourcesUses: SourcesAndUsesOutput,
  exitAnalysis: ExitAnalysisOutput,
  debt: DebtIterationOutput,
): ReturnsOutput => {
  const entryEquity = sourcesUses.sponsorEquity;
  const cashFlows: number[] = [-entryEquity];
  const exitYear = exitAnalysis.exitYear;
  // The sponsor holds its share of the equity beside management's rollover: it receives that share of each dividend
  // and funds that share of each cure, as shareholders funding a shortfall pro rata keep their stakes.
  const share = exitAnalysis.sponsorOwnershipPct;
  const dividendsThroughExit = debt.yearlyDividendRecap.slice(0, exitYear).map((value) => value * share);
  const totalDividends = sum(dividendsThroughExit);
  // Cures before the exit year are equity put in after the close, invested as surely as the entry cheque. A shortfall
  // in the exit year itself is not paid in and then taken out again: it is settled from the sale, so it comes off the
  // exit proceeds, and never below nothing (the sponsor guarantees no debt).
  const curesBeforeExit = debt.yearlyEquityCure.slice(0, Math.max(exitYear - 1, 0)).map((value) => value * share);
  const exitYearCure = safe(debt.yearlyEquityCure[exitYear - 1], 0) * share;
  const sponsorEquity = entryEquity + sum(curesBeforeExit);
  const sponsorExitEquity = Math.max(exitAnalysis.sponsorExitEquity - exitYearCure, 0);

  for (let year = 1; year <= exitYear; year += 1) {
    const recap = safe(dividendsThroughExit[year - 1], 0);
    cashFlows.push(recap - safe(curesBeforeExit[year - 1], 0));
  }

  cashFlows[exitYear]! += sponsorExitEquity;

  const grossMoic = sponsorEquity > 0 ? (sponsorExitEquity + totalDividends) / sponsorEquity : null;
  const grossIrr = solveIrr(cashFlows);

  return {
    cashFlows,
    totalDividends,
    grossIrr,
    grossMoic,
    entryEquityValue: entry.entryEquityValue,
    exitEquityValue: exitAnalysis.exitEquityValue,
    sponsorEquityInvested: sponsorEquity,
    sponsorExitEquity,
    valueCreationBridge: [],
  };
};

const buildValueCreationBridge = (
  entry: EntryValuationInternal,
  sourcesUses: SourcesAndUsesOutput,
  exitAnalysis: ExitAnalysisOutput,
  debt: DebtIterationOutput,
  returns: ReturnsOutput,
): ValueCreationBridgeItem[] => {
  const openingDebt = debt.debtByTranche.reduce(
    (acc, tranche) => acc + tranche.years[0]!.beginningBalance,
    0,
  );
  // The sponsor's gain: what it takes out (exit proceeds and its share of dividends) less all it put in.
  const totalEquityChange = returns.sponsorExitEquity + returns.totalDividends - returns.sponsorEquityInvested;
  const pctOf = (v: number) => (totalEquityChange !== 0 ? v / totalEquityChange : null);

  // The operating items, on the whole equity: enterprise value at exit against at entry, less the debt and costs
  // between them. With fees and the claims left in place, they sum exactly to the equity's change in value.
  const totalEntryEquity = sourcesUses.sponsorEquity + sourcesUses.managementRollover;
  const growth = (exitAnalysis.exitEbitda - entry.entryEbitda) * entry.entryMultiple;
  const expansion = (exitAnalysis.exitMultiple - entry.entryMultiple) * exitAnalysis.exitEbitda;
  const paydown = openingDebt - exitAnalysis.debtAtExit;
  const operating = growth + expansion + paydown + exitAnalysis.cashAtExit - exitAnalysis.exitCosts - exitAnalysis.managementDilution;
  const feesAndClaims = exitAnalysis.exitEquityValue - totalEntryEquity - operating;
  // The equity's change, from there to the sponsor's gain: the part of an underwater exit the creditors bear; the
  // management rollover's share; a shortfall in the exit year settled from the sale; dividends; and equity put in after
  // the close.
  const flooredExit = Math.max(exitAnalysis.exitEquityValue, 0);
  const share = exitAnalysis.sponsorOwnershipPct;
  const creditors = flooredExit - exitAnalysis.exitEquityValue;
  const rollover = -(1 - share) * (flooredExit - totalEntryEquity);
  const settlement = returns.sponsorExitEquity - share * flooredExit;
  const cures = returns.sponsorEquityInvested - sourcesUses.sponsorEquity;

  const items: { label: string; value: number }[] = [
    { label: "EBITDA Growth", value: growth },
    { label: "Multiple Expansion", value: expansion },
    { label: "Debt Paydown", value: paydown },
    { label: "Cash Generation", value: exitAnalysis.cashAtExit },
    { label: "Fees and Other Claims", value: feesAndClaims },
    { label: "Costs of Sale", value: -exitAnalysis.exitCosts },
    { label: "Management Incentive Pool", value: -exitAnalysis.managementDilution },
    { label: "Loss Borne by Creditors", value: creditors },
    { label: "Management Rollover's Share", value: rollover },
    { label: "Exit-Year Shortfall Settled", value: settlement },
    { label: "Dividends", value: returns.totalDividends },
    { label: "Equity Cures", value: -cures },
  ];
  // The first four always show; the rest only where they carry an amount. All of them sum to the sponsor's gain.
  return items
    .filter((item, index) => index < 4 || Math.abs(item.value) > 1)
    .map((item) => ({ ...item, pct: pctOf(item.value) }));
};

const runCore = (inputs: EngineInputs): CoreOutput => {
  const warnings: string[] = [];
  const entry = computeEntryValuation(inputs.historicals, inputs.transaction);
  const sourcesUses = computeSourcesAndUses(inputs.transaction, entry);
  const reference = getEntryReferenceValues(inputs.historicals);
  const targetCash = safe(inputs.transaction.entry.targetCashBalance, 0);
  const cashUsed = Math.min(
    Math.max(safe(inputs.transaction.entry.cashUsedAtClose, 0), 0),
    Math.max(targetCash, 0),
  );
  const openingCashRollover = Math.max(targetCash - cashUsed, 0);

  const projectionYears = inputs.operating.projectionYears;
  let interestGuess = new Array<number>(projectionYears).fill(0);
  let projected = projectFinancials(inputs.operating, reference.entryRevenue, interestGuess);
  let debt = runDebtSchedule(
    inputs.transaction,
    inputs.operating,
    inputs.exit,
    projected,
    openingCashRollover,
  );
  const circularityIterations: CircularityIterationSnapshot[] = [];
  const recordIteration = (iteration: number, previousInterest: number[]) => {
    const year1 = projected[0];
    const maxInterestDelta = debt.yearlyInterest.reduce((acc, value, idx) => {
      const delta = Math.abs(value - safe(previousInterest[idx], 0));
      return Math.max(acc, delta);
    }, 0);
    circularityIterations.push({
      iteration,
      year1Interest: safe(debt.yearlyInterest[0], 0),
      year1CashTaxes: safe(year1?.cashTaxes, 0),
      year1Lfcf: safe(year1?.leveredFreeCashFlow, 0),
      maxInterestDelta,
    });
  };

  recordIteration(0, interestGuess);

  for (let i = 0; i < 3; i += 1) {
    const previousInterest = [...interestGuess];
    interestGuess = [...debt.yearlyInterest];
    projected = projectFinancials(inputs.operating, reference.entryRevenue, interestGuess).map(
      (row, idx) => ({ ...row, interestExpense: interestGuess[idx] ?? 0 }),
    );
    debt = runDebtSchedule(
      inputs.transaction,
      inputs.operating,
      inputs.exit,
      projected,
      openingCashRollover,
    );
    recordIteration(i + 1, previousInterest);
  }
  const lastIteration = circularityIterations[circularityIterations.length - 1];
  const avgInterest =
    debt.yearlyInterest.length > 0
      ? sum(debt.yearlyInterest) / debt.yearlyInterest.length
      : 0;
  const circularityTolerance = Math.max(avgInterest * CIRCULARITY_REL_TOLERANCE, 1);
  const converged = safe(lastIteration?.maxInterestDelta, Infinity) <= circularityTolerance;
  if (!converged) {
    warnings.push(
      `Circularity convergence not reached after 3 iterations (max interest delta ${safe(lastIteration?.maxInterestDelta, 0).toFixed(2)} vs tolerance ${circularityTolerance.toFixed(2)}). Using latest iteration values.`,
    );
  }
  if (entry.entryEbitda <= 0 || projected.some((row) => row.ebitda <= 0)) {
    warnings.push(
      "Negative EBITDA detected in one or more periods. Returns and leverage metrics may not be meaningful.",
    );
  }
  const effectiveExitYear = clamp(inputs.exit.exitYear, 1, projectionYears);
  // Over the hold only, and above rounding: a shortfall after the exit is no one's, and a fraction of a dollar is none.
  const maxLiquidityShortfall = Math.max(...debt.yearlyLiquidityShortfall.slice(0, effectiveExitYear), 0);
  if (maxLiquidityShortfall > 1) {
    warnings.push(
      `Liquidity shortfall detected (max ${maxLiquidityShortfall.toFixed(2)}). Operating and debt-service shortfalls before the exit year are funded by further equity, shared with management pro rata (${sum(debt.yearlyEquityCure.slice(0, effectiveExitYear)).toFixed(2)} in all through the exit, the exit year's settled from the sale), counted in the returns; an optional dividend the cash cannot fund is not paid.`,
    );
  }
  const requestedDividendsThroughExit = sum(
    inputs.exit.dividendRecaps
      .slice(0, effectiveExitYear)
      .map((value) => Math.max(safe(value, 0), 0)),
  );
  const fundedDividendsThroughExit = sum(
    debt.yearlyDividendRecap.slice(0, effectiveExitYear),
  );
  const unfundedDividends = requestedDividendsThroughExit - fundedDividendsThroughExit;
  if (unfundedDividends > 1) {
    warnings.push(
      `Dividend recap assumptions exceed available funding by ${unfundedDividends.toFixed(2)} through exit. Unfunded recap is excluded from sponsor cash flows.`,
    );
  }
  if (sourcesUses.sponsorEquity <= 0) {
    warnings.push(
      `Sponsor equity is non-positive (${sourcesUses.sponsorEquity.toFixed(2)}). Returns are unlikely to be meaningful for a PE buyout case.`,
    );
  }
  inputs.transaction.debtTranches.forEach((tranche, trancheIdx) => {
    const maturityYear = Math.max(Math.round(safe(tranche.maturityYears, projectionYears)), 1);
    if (maturityYear > projectionYears) return;
    const row = debt.debtByTranche[trancheIdx]?.years[maturityYear - 1];
    if (!row) return;
    if (row.endingBalance > 1) {
      warnings.push(
        `Tranche "${tranche.name}" matures in Year ${maturityYear} with ${row.endingBalance.toFixed(2)} outstanding. Add refinancing or assume repayment at maturity.`,
      );
    }
  });

  const waterfall = buildWaterfall(inputs.operating, projected, debt);
  const creditMetrics = buildCreditMetrics(projected, debt);
  const exitAnalysis = buildExitAnalysis(inputs.exit, sourcesUses, projected, debt);
  const returns = buildReturns(entry, sourcesUses, exitAnalysis, debt);
  returns.valueCreationBridge = buildValueCreationBridge(entry, sourcesUses, exitAnalysis, debt, returns);

  return {
    entryValuation: entry,
    sourcesAndUses: sourcesUses,
    projectedFinancials: { years: projected },
    debtSchedule: debt.debtByTranche,
    cashFlowWaterfall: waterfall,
    creditMetrics,
    exitAnalysis,
    returns,
    diagnostics: {
      warnings,
      circularity: {
        converged,
        tolerance: circularityTolerance,
        iterations: circularityIterations,
      },
    },
  };
};

const multiplesAround = (base: number): number[] => {
  return [base - 1, base - 0.5, base, base + 0.5, base + 1];
};

const growthAround = (base: number): number[] => {
  return [base - 0.02, base - 0.01, base, base + 0.01, base + 0.02];
};

const marginAround = (base: number): number[] => {
  return [base - 0.02, base - 0.01, base, base + 0.01, base + 0.02];
};

/** Which sensitivity grids to build. Each grid is many full runs; a caller that shows one need not pay for three. */
export interface SensitivityChoice {
  entryByExit?: boolean;
  growthByMargin?: boolean;
}

const buildSensitivity = (inputs: EngineInputs, baseCore: CoreOutput, choice: SensitivityChoice = {}): SensitivityOutputs => {
  const wantEntryByExit = choice.entryByExit ?? true;
  const wantGrowthByMargin = choice.growthByMargin ?? true;
  const baseExitMultiple = inputs.exit.exitMultiple;
  const baseEntryMultiple = baseCore.entryValuation.entryMultiple;

  const exitMultiples = multiplesAround(baseExitMultiple);
  const entryMultiples = multiplesAround(baseEntryMultiple);
  const exitYears = [3, 4, 5, 6, 7];

  const growthBase = arrAt(inputs.operating.revenueGrowth, 0);
  const exitMarginBase = arrAt(
    inputs.operating.ebitdaMargin,
    inputs.operating.projectionYears - 1,
  );

  const matrix1: ExitMultipleYearSensitivityCell[] = [];
  for (const m of exitMultiples) {
    for (const y of exitYears) {
      const sensitivityOperating: OperatingAssumptions = {
        ...inputs.operating,
        projectionYears: Math.max(inputs.operating.projectionYears, y) as 5 | 7 | 10,
      };
      const cellCore = runCore({
        historicals: inputs.historicals,
        transaction: inputs.transaction,
        operating: sensitivityOperating,
        exit: { ...inputs.exit, exitMultiple: m, exitYear: y },
      });
      matrix1.push({
        exitMultiple: m,
        exitYear: y,
        irr: cellCore.returns.grossIrr,
        moic: cellCore.returns.grossMoic,
      });
    }
  }

  const matrix2: EntryExitMultipleSensitivityCell[] = [];
  for (const em of wantEntryByExit ? entryMultiples : []) {
    for (const xm of exitMultiples) {
      const entryEbitda = baseCore.entryValuation.entryEbitda;
      const modifiedTransaction: TransactionStructure = {
        ...inputs.transaction,
        entry: {
          ...inputs.transaction.entry,
          premiumPct: null,
          offerPrice: null,
          entryMethod: "multiple",
          entryEnterpriseValue: entryEbitda * em,
          entryEbitdaMultiple: em,
        },
        sourcesAndUses: {
          ...inputs.transaction.sourcesAndUses,
          uses: [],
          sources: [],
          totalUses: 0,
          totalSources: 0,
          excessOrShortfall: 0,
        },
      };

      const cellCore = runCore({
        historicals: inputs.historicals,
        transaction: modifiedTransaction,
        operating: inputs.operating,
        exit: {
          ...inputs.exit,
          exitMultiple: xm,
          exitYear: inputs.exit.exitYear,
        },
      });

      matrix2.push({
        entryMultiple: em,
        exitMultiple: xm,
        irr: cellCore.returns.grossIrr,
        moic: cellCore.returns.grossMoic,
      });
    }
  }

  const matrix3: GrowthMarginSensitivityCell[] = [];
  for (const growth of wantGrowthByMargin ? growthAround(growthBase) : []) {
    for (const margin of marginAround(exitMarginBase)) {
      const years = inputs.operating.projectionYears;
      const growthArray = new Array<number>(years).fill(growth);
      const marginArray = inputs.operating.ebitdaMargin.map((m, idx, arr) => {
        const baseEnd = arr[arr.length - 1] ?? m;
        const delta = margin - baseEnd;
        return m + delta;
      });

      const modifiedOperating: OperatingAssumptions = {
        ...inputs.operating,
        revenueGrowth: growthArray,
        ebitdaMargin: marginArray,
      };

      const cellCore = runCore({
        ...inputs,
        operating: modifiedOperating,
      });

      matrix3.push({
        revenueGrowth: growth,
        exitEbitdaMargin: margin,
        irr: cellCore.returns.grossIrr,
        moic: cellCore.returns.grossMoic,
      });
    }
  }

  return {
    exitMultipleByYear: matrix1,
    entryByExitMultiple: matrix2,
    growthByExitMargin: matrix3,
  };
};

export type LBOCoreOutput = CoreOutput;

/**
 * The model without its sensitivity tables: a small fraction of the work.
 * For callers that run it many times, such as solving for the price a buyer can pay.
 */
export const calculateLBOCore = (
  historicals: HistoricalFinancials,
  transaction: TransactionStructure,
  operating: OperatingAssumptions,
  exit: ExitAssumptions,
): LBOCoreOutput => runCore({ historicals, transaction, operating, exit });

export const calculateLBO = (
  historicals: HistoricalFinancials,
  transaction: TransactionStructure,
  operating: OperatingAssumptions,
  exit: ExitAssumptions,
  /** Grids to leave out; every grid is built when omitted, as before. */
  sensitivityChoice?: SensitivityChoice,
): LBOOutput => {
  const core = runCore({ historicals, transaction, operating, exit });
  const sensitivity = buildSensitivity({ historicals, transaction, operating, exit }, core, sensitivityChoice);

  return {
    ...core,
    sensitivity,
  };
};
