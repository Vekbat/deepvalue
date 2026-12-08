// =============================================================================
// WORKSPACE MODEL
// Everything between a company's financials and the numbers on screen: the
// starting inputs for each model, and the function that turns a set of inputs
// into results for every case.
//
// Pure. The store holds a WorkspaceInputs value; `evaluate` is run on it after
// every edit. Nothing here touches React, the network or the clock.
// =============================================================================

import type { MarketQuote } from "@/data/providers/types";
import {
  calculateDCF,
  type DCFAssumptions,
  type DCFOutput,
  type DcfHistoricals,
} from "@/engines/dcf";
import { projectionBaseRevenue } from "@/engines/dcf/engine";
import { toDcfHistoricals } from "@/engines/dcf/fromFinancials";
import { applySharedOperating as applySharedToDcf } from "@/engines/dcf/fromShared";
import { solveAbilityToPay } from "@/engines/football/engine";
import type { Deal } from "@/engines/precedents/engine";
import {
  calculateLBO,
  calculateLBOCore,
  type DebtTrancheType,
  type ExitAssumptions,
  type LBOOutput,
  type OperatingAssumptions,
  type TransactionStructure,
} from "@/engines/lbo";
import { applySharedOperating as applySharedToLbo } from "@/engines/lbo/fromShared";
import {
  applyCase,
  generateSharedOperatingDefaults,
  VALUATION_CASES,
  type FieldNote,
  type ValuationCase,
} from "@/engines/shared/defaults";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import {
  resolveOperatingAssumptions,
  type OperatingField,
  type OperatingOverrides,
  type SharedOperatingAssumptions,
} from "@/engines/shared/projections";

import { startingPeers } from "./peers";

const MILLION = 1_000_000;

// ── Inputs ──────────────────────────────────────────────────────────────────

/** Market-wide and industry inputs to the cost of capital, with where each came from. */
export interface CostOfCapitalReference {
  riskFreeRate: number;
  equityRiskPremium: number;
  industryBeta: number;
  /** Industry debt-to-equity ratio, used when the company has no market value to weigh. */
  industryDebtToEquity: number;
}

/** DCF inputs other than the operating assumptions. Amounts in $ millions, shares in millions. */
export interface DcfSettings {
  riskFreeRate: number;
  beta: number;
  equityRiskPremium: number;
  sizePremium: number;
  companySpecificPremium: number;
  preTaxCostOfDebt: number;
  equityWeight: number;
  debtWeight: number;
  /** When set, replaces the built-up WACC. */
  waccOverride: number | null;
  terminalGrowthRate: number;
  exitMultiple: number;
  terminalValueMethod: "perpetuity" | "exitMultiple" | "blended";
  /** Weight on the perpetuity method when blended. */
  blendWeight: number;
  useMidYearConvention: boolean;
  addBackSBC: boolean;
  netDebt: number;
  minorityInterest: number;
  preferredEquity: number;
  otherAdjustments: number;
  dilutedShares: number;
}

export interface DealTranche {
  name: string;
  type: DebtTrancheType;
  /** Amount drawn at close, as a multiple of LTM EBITDA. */
  multipleOfEbitda: number;
  /** Revolver only: the size of the facility, as a multiple of LTM EBITDA. */
  commitmentMultiple: number | null;
  rateType: "fixed" | "floating";
  /** Fixed tranches: the coupon. */
  fixedRate: number | null;
  /** Floating tranches: the margin over the base rate. */
  spread: number | null;
  /** Yearly required repayment, as a share of the opening amount. */
  amortizationPct: number;
  /** Share of excess cash this tranche may take each year. */
  cashSweepPct: number;
  cashSweepPriority: number;
  maturityYears: number;
  callProtectionYears: number;
  prepaymentPenaltyPct: number;
  /** Interest added to principal instead of paid in cash. */
  pikRate: number | null;
  commitmentFeePct: number | null;
}

/** The buyout as an analyst states it. The engine's transaction structure is derived from this. */
export interface LboDeal {
  /** "premium" prices the offer off the share price; "multiple" off LTM EBITDA. */
  entryMode: "premium" | "multiple";
  sharePrice: number | null;
  premiumPct: number;
  entryMultiple: number;
  /** Transaction fees as a share of enterprise value. */
  feesPct: number;
  /** Cash kept on the balance sheet before any debt is repaid early, in dollars. */
  minimumCash: number;
  /** Share of the equity that existing management rolls over. */
  managementRolloverPct: number;
  tranches: DealTranche[];
  exitYear: number;
  exitMultiple: number;
  exitCostsPct: number;
  managementDilutionPct: number;
  /** Base rate forecast for floating debt, one value per year. */
  baseRateForecast: number[];
  /** Yearly sponsor monitoring fee, in dollars. */
  managementFee: number;
}

export interface WorkspaceInputs {
  /** Base-case operating assumptions shared by every model. */
  shared: SharedOperatingAssumptions;
  /** Operating inputs a model has replaced with its own value. */
  overrides: { dcf: OperatingOverrides; lbo: OperatingOverrides };
  dcf: DcfSettings;
  deal: LboDeal;
  activeCase: ValuationCase;
  /** A share price the analyst entered, used when no market data source supplies one. */
  sharePrice: number | null;
  /** Tickers of the companies the comparables are drawn from, in the order chosen. */
  peers: string[];
  /** Share prices the analyst entered for peers no market data source has a price for, by ticker. */
  peerPrices: Record<string, number>;
  /** The precedent transactions, amounts in $ millions. */
  deals: Deal[];
}

// ── Reading the financials ──────────────────────────────────────────────────

export interface EntryFigures {
  ltmRevenue: number;
  ltmEbitda: number;
  netDebt: number;
  totalDebt: number;
  cash: number;
  dilutedShares: number;
}

const finite = (value: number | null | undefined, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** The figures a buyout is sized from, in dollars and whole shares. */
export function entryFigures(financials: HistoricalFinancials): EntryFigures {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const annualIncome = latest(financials.annual.incomeStatements);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const totalDebt = finite(sheet?.totalDebt);
  const cash = finite(sheet?.cashAndCashEquivalents);
  return {
    ltmRevenue: finite(income?.revenue, finite(annualIncome?.revenue)),
    ltmEbitda: finite(income?.ebitda, finite(annualIncome?.ebitda)),
    netDebt: finite(sheet?.netDebt, totalDebt - cash),
    totalDebt,
    cash,
    dilutedShares: finite(
      income?.weightedAverageSharesOutDiluted,
      finite(annualIncome?.weightedAverageSharesOutDiluted),
    ),
  };
}

// ── Defaults ────────────────────────────────────────────────────────────────

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function defaultDcfSettings(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  reference: CostOfCapitalReference,
): DcfSettings {
  const entry = entryFigures(financials);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const annualIncome = latest(financials.annual.incomeStatements);

  // Cost of debt: what the company actually pays, within sensible bounds.
  const interest = finite(annualIncome?.interestExpense);
  const impliedCostOfDebt = entry.totalDebt > 0 && interest > 0 ? interest / entry.totalDebt : null;
  const preTaxCostOfDebt = clamp(
    impliedCostOfDebt ?? reference.riskFreeRate + 0.02,
    reference.riskFreeRate + 0.005,
    0.12,
  );

  // Capital structure at market value when there is a price, else the industry's.
  const marketValue = quote && entry.dilutedShares > 0 ? quote.price * entry.dilutedShares : null;
  const debtWeight =
    marketValue !== null && marketValue + entry.totalDebt > 0
      ? entry.totalDebt / (marketValue + entry.totalDebt)
      : reference.industryDebtToEquity / (1 + reference.industryDebtToEquity);

  // Exit multiple: where the company trades today when known, else a generic 12x.
  const enterpriseValue = marketValue !== null ? marketValue + entry.netDebt : null;
  const tradingMultiple =
    enterpriseValue !== null && entry.ltmEbitda > 0 ? enterpriseValue / entry.ltmEbitda : null;

  return {
    riskFreeRate: reference.riskFreeRate,
    beta: reference.industryBeta,
    equityRiskPremium: reference.equityRiskPremium,
    sizePremium: 0,
    companySpecificPremium: 0,
    preTaxCostOfDebt,
    equityWeight: 1 - debtWeight,
    debtWeight,
    waccOverride: null,
    terminalGrowthRate: 0.025,
    exitMultiple: tradingMultiple !== null ? clamp(tradingMultiple, 4, 30) : 12,
    terminalValueMethod: "blended",
    blendWeight: 0.5,
    useMidYearConvention: true,
    addBackSBC: false,
    netDebt: entry.netDebt / MILLION,
    minorityInterest: finite(sheet?.minorityInterest) / MILLION,
    preferredEquity: finite(sheet?.preferredStock) / MILLION,
    otherAdjustments: 0,
    dilutedShares: entry.dilutedShares / MILLION,
  };
}

const tranche = (fields: Partial<DealTranche> & Pick<DealTranche, "name" | "type">): DealTranche => ({
  multipleOfEbitda: 0,
  commitmentMultiple: null,
  rateType: "floating",
  fixedRate: null,
  spread: null,
  amortizationPct: 0,
  cashSweepPct: 0,
  cashSweepPriority: 99,
  maturityYears: 7,
  callProtectionYears: 0,
  prepaymentPenaltyPct: 0,
  pikRate: null,
  commitmentFeePct: null,
  ...fields,
});

export function defaultDeal(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  reference: CostOfCapitalReference,
  projectionYears: number,
): LboDeal {
  const entry = entryFigures(financials);
  const hasPrice = quote !== null && entry.dilutedShares > 0;
  const premiumPct = 0.3;
  const impliedMultiple =
    hasPrice && entry.ltmEbitda > 0
      ? (quote.price * (1 + premiumPct) * entry.dilutedShares + entry.netDebt) / entry.ltmEbitda
      : null;
  const entryMultiple = impliedMultiple ?? 10;
  // Short rates sit a little under the ten-year yield.
  const baseRate = Math.max(reference.riskFreeRate - 0.005, 0.01);

  return {
    entryMode: hasPrice ? "premium" : "multiple",
    sharePrice: quote?.price ?? null,
    premiumPct,
    entryMultiple,
    feesPct: 0.02,
    minimumCash: 0,
    managementRolloverPct: 0,
    tranches: [
      tranche({
        name: "Revolver",
        type: "revolver",
        commitmentMultiple: 0.5,
        spread: 0.025,
        cashSweepPriority: 0,
        maturityYears: 5,
        commitmentFeePct: 0.004,
      }),
      tranche({
        name: "Term loan B",
        type: "TLB",
        multipleOfEbitda: 4,
        spread: 0.03,
        amortizationPct: 0.01,
        cashSweepPct: 1,
        cashSweepPriority: 1,
        maturityYears: 7,
      }),
      tranche({
        name: "Senior notes",
        type: "seniorUnsecured",
        multipleOfEbitda: 2,
        rateType: "fixed",
        fixedRate: 0.08,
        maturityYears: 8,
        callProtectionYears: 2,
      }),
    ],
    exitYear: Math.min(5, projectionYears),
    exitMultiple: entryMultiple,
    exitCostsPct: 0.02,
    managementDilutionPct: 0,
    baseRateForecast: new Array<number>(projectionYears).fill(baseRate),
    managementFee: 0,
  };
}

export interface DefaultInputs {
  inputs: WorkspaceInputs;
  /** Anything that had to be assumed for want of data. */
  notes: string[];
  /** The notes that are about one operating assumption, each with the assumption it is about. */
  fieldNotes: FieldNote[];
}

/** The note a company opens with when no market data source has a price for it. */
export const NO_PRICE_NOTE =
  "No share price is available from a market data source. The buyout is priced off an EBITDA multiple, the DCF exit multiple is a generic 12x, and the capital structure uses the industry's. Enter a price in the bar at the top to compare the results with it.";

/** The same note once the analyst has entered a price. */
export const ENTERED_PRICE_NOTE =
  "The share price was entered by hand; no market data source supplied one. The starting assumptions were set without it: the buyout opens priced off an EBITDA multiple, the DCF exit multiple is a generic 12x, and the capital structure is the industry's.";

export function defaultInputs(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  reference: CostOfCapitalReference,
): DefaultInputs {
  const { assumptions: shared, notes, fieldNotes } = generateSharedOperatingDefaults(financials);
  if (!quote) {
    notes.push(NO_PRICE_NOTE);
  }
  return {
    inputs: {
      shared,
      overrides: { dcf: {}, lbo: {} },
      dcf: defaultDcfSettings(financials, quote, reference),
      deal: defaultDeal(financials, quote, reference, shared.projectionYears),
      activeCase: "base",
      sharePrice: null,
      peers: startingPeers(financials.symbol).tickers,
      peerPrices: {},
      deals: [],
    },
    notes,
    fieldNotes,
  };
}

// ── From inputs to engine inputs ────────────────────────────────────────────

/** The operating assumptions a model actually runs on, for one case. */
export function operatingFor(
  inputs: WorkspaceInputs,
  model: "dcf" | "lbo",
  valuationCase: ValuationCase,
): { assumptions: SharedOperatingAssumptions; overridden: OperatingField[] } {
  const { assumptions, overridden } = resolveOperatingAssumptions(inputs.shared, inputs.overrides[model]);
  return { assumptions: applyCase(assumptions, valuationCase), overridden };
}

export function dcfAssumptionsFor(
  inputs: WorkspaceInputs,
  historicals: DcfHistoricals,
  valuationCase: ValuationCase,
): DCFAssumptions {
  const settings = inputs.dcf;
  const years = inputs.shared.projectionYears;
  const base: DCFAssumptions = {
    projectionYears: years,
    revenueGrowthRates: [],
    cogsPercent: [],
    sgaPercent: [],
    rndPercent: [],
    daPercent: [],
    sbcPercent: [],
    otherExpenses: [],
    taxRate: [],
    nwcPercent: [],
    capexPercent: [],
    addBackSBC: settings.addBackSBC,
    useMidYearConvention: settings.useMidYearConvention,
    riskFreeRate: settings.riskFreeRate,
    beta: settings.beta,
    erp: settings.equityRiskPremium,
    sizePremium: settings.sizePremium,
    companySpecificPremium: settings.companySpecificPremium,
    presTaxCostOfDebt: settings.preTaxCostOfDebt,
    equityWeight: settings.equityWeight,
    debtWeight: settings.debtWeight,
    ...(settings.waccOverride !== null ? { waccOverride: settings.waccOverride } : {}),
    terminalGrowthRate: settings.terminalGrowthRate,
    exitMultiple: settings.exitMultiple,
    terminalValueMethod: settings.terminalValueMethod,
    blendWeight: settings.blendWeight,
    netDebt: settings.netDebt,
    minorityInterest: settings.minorityInterest,
    preferredEquity: settings.preferredEquity,
    otherAdjustments: settings.otherAdjustments,
    dilutedShares: settings.dilutedShares,
  };
  const { assumptions } = operatingFor(inputs, "dcf", valuationCase);
  return applySharedToDcf(assumptions, base, projectionBaseRevenue(historicals));
}

const SENIOR_TYPES: readonly DebtTrancheType[] = ["revolver", "TLA", "TLB", "seniorSecured"];
export const isSenior = (type: DebtTrancheType): boolean => SENIOR_TYPES.includes(type);

/** Enterprise value the deal implies at entry, in dollars. */
export function entryEnterpriseValue(deal: LboDeal, entry: EntryFigures): number {
  if (deal.entryMode === "premium" && deal.sharePrice !== null) {
    return deal.sharePrice * (1 + deal.premiumPct) * entry.dilutedShares + entry.netDebt;
  }
  return deal.entryMultiple * entry.ltmEbitda;
}

export function transactionFor(deal: LboDeal, financials: HistoricalFinancials): TransactionStructure {
  const entry = entryFigures(financials);
  const ebitda = Math.max(entry.ltmEbitda, 0);
  const enterpriseValue = entryEnterpriseValue(deal, entry);
  const equityPurchasePrice = enterpriseValue - entry.netDebt;
  const fees = enterpriseValue * deal.feesPct;
  const totalUses = equityPurchasePrice + entry.totalDebt + fees;

  const debtTranches = deal.tranches.map((t) => ({
    name: t.name,
    type: t.type,
    initialBalance: t.multipleOfEbitda * ebitda,
    revolverCommitment: t.commitmentMultiple !== null ? t.commitmentMultiple * ebitda : null,
    interestRateType: t.rateType,
    fixedRate: t.fixedRate,
    // Floating debt reads the base-rate forecast, so no fixed base rate is set here.
    baseRate: null,
    spread: t.spread,
    mandatoryAmortPct: t.amortizationPct,
    cashSweepPct: t.cashSweepPct,
    cashSweepPriority: t.cashSweepPriority,
    maturityYears: t.maturityYears,
    callProtectionYears: t.callProtectionYears,
    prepaymentPenaltyPct: t.prepaymentPenaltyPct,
    isPIK: t.pikRate !== null && t.pikRate > 0,
    pikRate: t.pikRate,
    commitmentFeePct: t.commitmentFeePct,
  }));
  const totalDebt = debtTranches.reduce((acc, t) => acc + t.initialBalance, 0);
  const equity = totalUses - totalDebt;
  const rollover = Math.max(equity, 0) * deal.managementRolloverPct;
  const sponsorEquity = equity - rollover;

  return {
    entry: {
      premiumPct: deal.entryMode === "premium" ? deal.premiumPct : null,
      offerPrice: deal.entryMode === "premium" ? deal.sharePrice : null,
      entryEnterpriseValue: enterpriseValue,
      entryEbitdaMultiple: ebitda > 0 ? enterpriseValue / ebitda : null,
      entryMethod: deal.entryMode === "premium" ? "publicPremium" : "direct",
      dilutedShares: deal.entryMode === "premium" ? entry.dilutedShares : null,
      existingNetDebt: entry.netDebt,
      transactionFees: fees,
      targetCashBalance: entry.cash,
      cashUsedAtClose: 0,
      minimumCashBalance: deal.minimumCash,
    },
    debtTranches,
    sourcesAndUses: {
      uses: [
        { name: "Equity purchase price", amount: equityPurchasePrice },
        { name: "Refinance existing debt", amount: entry.totalDebt },
        { name: "Transaction fees", amount: fees },
      ],
      sources: [
        ...debtTranches.map((t) => ({ name: `${t.name} (debt)`, amount: t.initialBalance })),
        ...(rollover > 0 ? [{ name: "Management rollover", amount: rollover }] : []),
        { name: "Sponsor equity", amount: sponsorEquity },
      ],
      totalSources: totalUses,
      totalUses,
      excessOrShortfall: 0,
    },
    equityContribution: sponsorEquity,
  };
}

/** Exit multiple moves one turn with the case, as a buyer's downside and upside usually assume. */
const CASE_EXIT_MULTIPLE_STEP: Record<ValuationCase, number> = { downside: -1, base: 0, upside: 1 };

export function lboInputsFor(
  inputs: WorkspaceInputs,
  valuationCase: ValuationCase,
): { operating: OperatingAssumptions; exit: ExitAssumptions } {
  const { deal } = inputs;
  const { assumptions } = operatingFor(inputs, "lbo", valuationCase);
  const years = assumptions.projectionYears;
  const template: OperatingAssumptions = {
    projectionYears: years,
    revenueGrowth: [],
    ebitdaMargin: [],
    daPercent: [],
    sbcPercent: [],
    taxRate: assumptions.taxRate,
    capexPercent: [],
    nwcPercent: [],
    sofrForecast: deal.baseRateForecast,
    sofrFlat: deal.baseRateForecast.every((rate) => rate === deal.baseRateForecast[0]),
    managementFee: deal.managementFee,
    synergies: { total: 0, phaseInPct: [0] },
    oneTimeCosts: 0,
  };
  return {
    operating: applySharedToLbo(assumptions, template),
    exit: {
      exitYear: Math.min(Math.max(deal.exitYear, 1), years),
      exitMultiple: Math.max(deal.exitMultiple + CASE_EXIT_MULTIPLE_STEP[valuationCase], 1),
      exitCostsPct: deal.exitCostsPct,
      mgmtDilutionPct: deal.managementDilutionPct,
      dividendRecaps: new Array<number>(years).fill(0),
    },
  };
}

// ── The share price in use ──────────────────────────────────────────────────

/** The market quote when there is one; otherwise the price the analyst typed, if any. */
export function quoteInUse(quote: MarketQuote | null, inputs: WorkspaceInputs, ticker: string): MarketQuote | null {
  if (quote) return quote;
  if (inputs.sharePrice === null || !(inputs.sharePrice > 0)) return null;
  return {
    ticker,
    price: inputs.sharePrice,
    marketCap: null,
    yearHigh: null,
    yearLow: null,
    asOf: "",
    source: "entered by hand",
    manual: true,
  };
}

// ── What a financial buyer could pay ────────────────────────────────────────

/** The yearly returns a buyout fund typically underwrites to. */
export const SPONSOR_RETURN_BAND = { demanding: 0.25, minimum: 0.2 } as const;

export interface SponsorPrice {
  /** Value per share at which the buyout earns the demanding return: the least a sponsor would stretch to. */
  atDemandingReturn: number | null;
  /** Value per share at which the buyout earns the minimum return: the most a sponsor could pay. */
  atMinimumReturn: number | null;
  /** Why there is no range, in plain words. */
  reason: string | null;
}

/**
 * The price per share a sponsor could pay and still earn its target return,
 * for one case, with the debt package and exit terms as entered.
 */
export function sponsorPrice(
  financials: HistoricalFinancials,
  inputs: WorkspaceInputs,
  valuationCase: ValuationCase = "base",
): SponsorPrice {
  const none = (reason: string): SponsorPrice => ({ atDemandingReturn: null, atMinimumReturn: null, reason });
  const entry = entryFigures(financials);
  if (!(entry.ltmEbitda > 0)) return none("EBITDA is not positive, so a buyout cannot be sized.");
  if (!(entry.dilutedShares > 0)) return none("The diluted share count is not available, so no value per share can be stated.");

  const { deal } = inputs;
  const { operating, exit } = lboInputsFor(inputs, valuationCase);
  const debtRaised = deal.tranches.reduce((acc, t) => acc + t.multipleOfEbitda * entry.ltmEbitda, 0);
  // Search from the price at which the sponsor's cheque is a tenth of the debt raised, up to 80x EBITDA.
  const lowest = Math.max(
    ((debtRaised * 1.1 - entry.cash) / (1 + deal.feesPct)),
    entry.ltmEbitda,
    entry.netDebt > 0 ? entry.netDebt * 1.02 : 0,
  );
  const highest = entry.ltmEbitda * 80;

  const returnAt = (enterpriseValue: number): number | null => {
    try {
      const priced: LboDeal = { ...deal, entryMode: "multiple", entryMultiple: enterpriseValue / entry.ltmEbitda };
      return calculateLBOCore(financials, transactionFor(priced, financials), operating, exit).returns.grossIrr;
    } catch {
      return null;
    }
  };
  const perShare = (enterpriseValue: number | null): number | null =>
    enterpriseValue === null ? null : (enterpriseValue - entry.netDebt) / entry.dilutedShares;

  const demanding = solveAbilityToPay({ returnAt, targetReturn: SPONSOR_RETURN_BAND.demanding, low: lowest, high: highest });
  const minimum = solveAbilityToPay({ returnAt, targetReturn: SPONSOR_RETURN_BAND.minimum, low: lowest, high: highest });
  if (minimum.value === null) return none(minimum.reason ?? "The buyout does not reach the target return.");
  return {
    // When even the cheapest deal searched misses the demanding return, the range starts there.
    atDemandingReturn: perShare(demanding.value ?? lowest),
    atMinimumReturn: perShare(minimum.value),
    reason: null,
  };
}

/**
 * Sponsor IRR by entry and exit multiple, built the way the deal in use is
 * built (the same sources and uses, fees and refinancing), so the cell at the
 * entry and exit multiples in use equals the headline IRR exactly. The engine's
 * own grid rebuilds the purchase on a simpler basis and does not.
 */
export function entryExitGrid(
  financials: HistoricalFinancials,
  inputs: WorkspaceInputs,
  valuationCase: ValuationCase,
  entryMultipleInUse: number,
): { entryMultiple: number; exitMultiple: number; irr: number | null }[] {
  const entry = entryFigures(financials);
  if (!(entry.ltmEbitda > 0)) return [];
  const { operating, exit } = lboInputsFor(inputs, valuationCase);
  const steps = [-1, -0.5, 0, 0.5, 1];
  const cells: { entryMultiple: number; exitMultiple: number; irr: number | null }[] = [];
  for (const entryStep of steps) {
    const entryMultiple = entryMultipleInUse + entryStep;
    // At the entry in use the deal is priced exactly as it is; elsewhere at the multiple.
    const priced: LboDeal = entryStep === 0 ? inputs.deal : { ...inputs.deal, entryMode: "multiple", entryMultiple };
    const transaction = transactionFor(priced, financials);
    for (const exitStep of steps) {
      const exitMultiple = exit.exitMultiple + exitStep;
      let irr: number | null = null;
      try {
        irr = calculateLBOCore(financials, transaction, operating, { ...exit, exitMultiple }).returns.grossIrr;
      } catch {
        irr = null;
      }
      cells.push({ entryMultiple, exitMultiple, irr });
    }
  }
  return cells;
}

// ── Results ─────────────────────────────────────────────────────────────────

export type LboResult = { ok: true; output: LBOOutput } | { ok: false; error: string };

export interface WorkspaceResults {
  /** The DCF engine's view of the history, in $ millions. */
  dcfHistoricals: DcfHistoricals;
  dcfAssumptions: Record<ValuationCase, DCFAssumptions>;
  dcf: Record<ValuationCase, DCFOutput>;
  transaction: TransactionStructure;
  lboOperating: Record<ValuationCase, OperatingAssumptions>;
  lbo: Record<ValuationCase, LboResult>;
  /** What a sponsor could pay per share for its target return. */
  sponsorPrice: Record<ValuationCase, SponsorPrice>;
  /** Operating inputs each model has replaced with its own value. */
  overridden: { dcf: OperatingField[]; lbo: OperatingField[] };
  /** Lines the DCF had to treat as zero because the filings do not carry them. */
  dataWarnings: string[];
}

const forEachCase = <T>(build: (valuationCase: ValuationCase) => T): Record<ValuationCase, T> =>
  Object.fromEntries(VALUATION_CASES.map((c) => [c, build(c)])) as Record<ValuationCase, T>;

export function evaluate(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  inputs: WorkspaceInputs,
): WorkspaceResults {
  const entry = entryFigures(financials);
  const marketValue = quote ? quote.price * entry.dilutedShares : null;
  const { historicals, warnings } = toDcfHistoricals(financials, {
    price: quote?.price ?? 0,
    marketCap: quote?.marketCap ?? marketValue,
    enterpriseValue: marketValue !== null ? marketValue + entry.netDebt : null,
  });

  const dcfAssumptions = forEachCase((c) => dcfAssumptionsFor(inputs, historicals, c));
  const transaction = transactionFor(inputs.deal, financials);
  const lboInputs = forEachCase((c) => lboInputsFor(inputs, c));

  return {
    dcfHistoricals: historicals,
    dcfAssumptions,
    dcf: forEachCase((c) => calculateDCF(historicals, dcfAssumptions[c])),
    transaction,
    lboOperating: forEachCase((c) => lboInputs[c].operating),
    lbo: forEachCase((c): LboResult => {
      try {
        // The app shows the exit grid from the engine and builds its own entry grid (entryExitGrid), so the engine's
        // entry and growth grids are not built: fifty full runs a case saved on every edit.
        return { ok: true, output: calculateLBO(financials, transaction, lboInputs[c].operating, lboInputs[c].exit, { entryByExit: false, growthByMargin: false }) };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "The buyout model could not be computed." };
      }
    }),
    sponsorPrice: forEachCase((c) => sponsorPrice(financials, inputs, c)),
    overridden: {
      dcf: operatingFor(inputs, "dcf", "base").overridden,
      lbo: operatingFor(inputs, "lbo", "base").overridden,
    },
    dataWarnings: warnings,
  };
}
