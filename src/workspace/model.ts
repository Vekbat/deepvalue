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
import { creditInterest, investmentDefaults } from "@/engines/shared/investment";
import { CREDIT_RATINGS, ratingForInterestCover } from "@/data/reference";
import { TARGET_DEBT_WEIGHT_CAP, type PeerBeta, type PeerDebtWeight } from "@/data/reference/betas";
import { buildWACC, projectionBaseRevenue } from "@/engines/dcf/engine";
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
  baseRevenue,
  effectiveTaxRate,
  FIRST_YEAR_EBITDA_MULTIPLE,
  generateSharedOperatingDefaults,
  VALUATION_CASES,
  type SharedDefaultOptions,
  type FieldNote,
  type ValuationCase,
} from "@/engines/shared/defaults";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import {
  ebitdaMarginForYear,
  resolveOperatingAssumptions,
  type OperatingField,
  type OperatingOverrides,
  type SharedOperatingAssumptions,
} from "@/engines/shared/projections";

import { adjustedFinancials, classificationFinancials, defaultEbitdaAdjustments, type EbitdaAdjustments } from "./adjustments";
import { industrialDebt, minorityClaim, shareCount, strategicHoldings, type ShareCount } from "./capital";
import { armContribution, armInBridge, captiveDcf, captiveFiguresFor, possessive, type CaptiveFigures, type LensFiledFigure, type LensWorkedFigure } from "./kinds/operating";
import { CAPTIVE_LBO_REASON, isCaptiveFinance, isConsolidatedCaptive } from "./lens";
import { claimsAhead, startingPeers, type PeerFigures } from "./peers";
import { tape, term, type Term, type TermForm } from "./terms";

const MILLION = 1_000_000;

// ── Inputs ──────────────────────────────────────────────────────────────────

/** Market-wide and industry inputs to the cost of capital, with where each came from. */
export interface CostOfCapitalReference {
  riskFreeRate: number;
  equityRiskPremium: number;
  industryBeta: number;
  /** Industry debt-to-equity ratio, used when the company has no market value to weigh. */
  industryDebtToEquity: number;
  /** The industry's beta with debt and cash taken out, relevered at the company's own debt. */
  industryUnleveredBeta?: number;
  /** Tax rate the industry beta was unlevered at. */
  industryTaxRate?: number;
  /** What companies in the industry trade at, EV ÷ EBITDA: the exit multiple's starting value. */
  industryEvToEbitda?: number;
  /** Damodaran's industry the beta and multiple come from, for the words that say so. */
  industryName?: string;
  /** What the whole market (without financials) trades at, EV ÷ EBITDA: the most an exit multiple starts at. */
  marketEvToEbitda?: number;
  /** The median of the peers' regression betas, unlevered, Blume-adjusted and floored: the beta's starting point when set. */
  peerBeta?: PeerBeta | null;
  /** The median of the peers' debt ÷ capital at market value, held at no more than half: the target capital structure when set. */
  peerDebtWeight?: PeerDebtWeight | null;
}

/** DCF inputs other than the operating assumptions. Amounts in $ millions, shares in millions. */
export interface DcfSettings {
  riskFreeRate: number;
  beta: number;
  equityRiskPremium: number;
  sizePremium: number;
  companySpecificPremium: number;
  preTaxCostOfDebt: number;
  /**
   * The least the cost of equity is, above the pre-tax cost of debt: equity ranks behind debt. Absent in sessions
   * saved before it existed, which take the starting spread.
   */
  costOfEquityFloorSpread?: number;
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
  /** How the noncontrolling interests were valued, in words. */
  minorityBasis?: string;
  /** Their share of the last twelve months' profit: what a buyout pays out to them each year while their claim stays in place. */
  minorityProfit?: number;
  preferredEquity: number;
  /** What the preferred figure includes, in words. */
  preferredBasis?: string;
  /** Long-term investments: counted as cash when the workspace treats investments as cash, else left out. */
  otherAdjustments: number;
  /** Equity-method stakes (associates, joint ventures): their earnings are outside EBITDA, so they add to equity value. */
  equityInvestments: number;
  /** Separate estimate for illiquid investments outside cash and EBITDA. */
  strategicInvestments?: number;
  strategicBasis?: string;
  /** Pension and retiree medical deficit: a debt-like claim, taken off equity value. */
  pensionDeficit: number;
  /** Lease liabilities outside debt. */
  leaseLiabilities: number;
  /** Take the lease liabilities off equity value: right only when EBITDA is before rent (IFRS 16 as reported). */
  includeLeases: boolean;
  dilutedShares: number;
  /** How the starting share count was built. */
  shareBasis: string;
  /** Grow a normalised final year into the perpetuity: capex equal to depreciation. */
  normaliseTerminalYear: boolean;
  /** Net fixed assets as a share of revenue: the normalised final year reinvests growth × these, on top of depreciation. */
  terminalFixedAssetPercent: number;
  /**
   * Share of D&A that is amortization of intangibles: the normalised final year reinvests only the rest,
   * depreciation, as acquired intangibles are not replaced. Absent in sessions saved before it existed.
   */
  terminalAmortizationShare?: number;
  /** Share of the first projection year already passed at the valuation date. */
  stubFraction: number;
  /** The date the company is valued at, ISO: the share price's date, else the latest period end. */
  valuationDate: string | null;
  /** End of the period the projection starts from, ISO. */
  periodEnd: string | null;
  /** The credit rating the cost of debt was read from, and the interest cover that gave it. */
  creditRating: {
    rating: string;
    /** The median of the periods' covers; null when no period has interest to cover (rated on operating profit alone). */
    interestCover: number | null;
    netCash?: boolean;
    cappedAtEquity?: boolean;
    /** The periods the median was taken over, newest first, each with its own cover (null: no interest). */
    periods?: { label: string; cover: number | null }[];
    /** The rating the cover earned when its spread was held at the most a single B pays (B3/B−), or at BBB's for net cash. */
    cappedFrom?: string;
    /** True when the rating was held at Baa2/BBB because the company holds more cash than debt. */
    heldForCash?: boolean;
    /** Set when the rating was held at Baa2/BBB because EBITDA covers interest more than four times: the cover. */
    ebitdaCover?: number;
    /** With ebitdaCover: the period whose cover it is, when the latest period's alone was above four times. */
    ebitdaCoverPeriod?: string;
    /** Set when the rating was held at Baa2/BBB because net debt is under 2.5 times the last twelve months' EBITDA. */
    leverage?: number;
    /**
     * Set when the rating is below investment grade and the forecast's year-one EBITDA is at least 1.5 times the last
     * twelve months': that EBITDA (dollars), the twelve months', and net debt ÷ it and it ÷ interest. Shown, not applied.
     */
    yearOne?: { ebitda: number; ltmEbitda: number; leverage: number; ebitdaCover: number | null; applied: boolean; floorsHeld?: number };
  } | null;
  /**
   * Where the debt weight and the beta's leverage came from: the peers' median at market value (a target structure),
   * the company's own market value of equity, its net cash, or the industry.
   */
  capitalBasis?: "peers" | "market" | "netCash" | "industry";
  /** How the starting debt weight was reached, in words. */
  debtWeightBasis?: string;
  /** How the starting beta was reached, in words. Absent in sessions saved before it existed. */
  betaBasis?: string;
  /** How the starting exit multiple was chosen, in words. */
  exitMultipleBasis?: string;
  /** How the starting net debt was reached, when it is not simply debt less cash, in words. */
  netDebtBasis?: string;
  /**
   * A consolidated captive finance company's finance arm (Deere, GM, Caterpillar): the DCF values the industrial
   * business alone, the arm's EBITDA and D&A taken out of each projected year at their share of the last twelve months'
   * revenue, and adds the arm at its price to book in the bridge (kinds/operating.ts: the lens's saved figures).
   * bookMultiple null: the arm's justified price to book at the DCF's cost of equity and terminal growth.
   */
  financeArm?: { ticker: string; bookMultiple: number | null };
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
  /** Fees for arranging the debt, as a share of the debt raised. */
  financingFeesPct: number;
  /** How the starting debt was sized, in words. */
  sizingNote: string | null;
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
  /** The most interest deductible for tax in a year, as a share of EBITDA; null for no limit. */
  interestDeductionCap?: number | null;
  /** How the starting exit multiple was chosen, in words. */
  exitNote?: string;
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
  /** Long-term investments count as cash in net debt (true), or are treated as part of the business (false). */
  investmentsAsCash: boolean;
  /** Reported to adjusted EBITDA for the last twelve months. */
  ebitdaAdjustments: EbitdaAdjustments;
  /**
   * Trading multiples on EBITDA before stock-based compensation, for the company and every peer
   * alike: the basis software and other share-paying sectors are quoted on. Off, both are after it.
   */
  ebitdaBeforeStockComp?: boolean;
}

// ── Reading the financials ──────────────────────────────────────────────────

export interface EntryFigures {
  ltmRevenue: number;
  ltmEbitda: number;
  /** Total debt less cash, short-term investments and, when they count as cash, long-term investments. */
  netDebt: number;
  totalDebt: number;
  /** Cash and cash equivalents plus short-term investments, plus long-term investments when they count as cash. */
  cash: number;
  /** Long-term investments: marketable securities held outside the business's cash flow. */
  longTermInvestments: number;
  /** Equity-method stakes. */
  equityInvestments: number;
  pensionDeficit: number;
  leaseLiabilities: number;
  /** Capital expenditure over the last twelve months, positive. */
  ltmCapex: number;
  dilutedShares: number;
  shareCount: ShareCount;
  /**
   * Claims that rank ahead of the common equity and stay in place through a buyout: noncontrolling
   * interests, preferred stock and the pension deficit, less equity-method stakes. In dollars.
   */
  otherClaims: number;
}

export interface EntryOptions {
  /** The share price options are valued at, for the treasury stock method. */
  price?: number | null;
  /** Long-term investments count as cash in net debt. Default true. */
  investmentsAsCash?: boolean;
  /** Claims ahead of the common equity other than net debt, in dollars. Default none. */
  otherClaims?: number;
}

const finite = (value: number | null | undefined, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** The figures a buyout is sized from, in dollars and whole shares. */
export function entryFigures(financials: HistoricalFinancials, options: EntryOptions = {}): EntryFigures {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const annualIncome = latest(financials.annual.incomeStatements);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const cashFlow = financials.ltm.cashFlowStatement ?? latest(financials.annual.cashFlowStatements);
  // A captive finance arm's borrowing is matched by its lending: Deere's, GM's and Caterpillar's debt less its receivables.
  const totalDebt = industrialDebt(financials, finite(sheet?.totalDebt)).debt;
  const longTermInvestments = Math.max(0, finite(sheet?.longTermInvestments));
  // Short-term investments are as good as cash: bankers net them against debt. Long-term ones too, by default.
  const cash =
    finite(sheet?.cashAndCashEquivalents) +
    finite(sheet?.shortTermInvestments) +
    (options.investmentsAsCash === false ? 0 : longTermInvestments);
  const count = shareCount(financials, options.price ?? null);
  return {
    ltmRevenue: finite(income?.revenue, finite(annualIncome?.revenue)),
    ltmEbitda: finite(income?.ebitda, finite(annualIncome?.ebitda)),
    netDebt: totalDebt - cash,
    totalDebt,
    cash,
    longTermInvestments,
    equityInvestments: Math.max(0, finite(sheet?.equityMethodInvestments)),
    pensionDeficit: finite(sheet?.pensionDeficit),
    leaseLiabilities: Math.max(0, finite(sheet?.leaseLiabilities)),
    ltmCapex: Math.abs(finite(cashFlow?.capitalExpenditure)),
    dilutedShares: count.shares,
    shareCount: count,
    otherClaims: options.otherClaims ?? 0,
  };
}

/**
 * Claims ahead of the common equity other than net debt, in dollars, as the DCF's equity bridge
 * states them: the buyout prices and exits on the same claims, so its multiples tie to the comps.
 */
export const otherClaimsOf = (inputs: Partial<Pick<WorkspaceInputs, "dcf">>): number => {
  const dcf = inputs.dcf;
  if (!dcf) return 0;
  const claims =
    finite(dcf.minorityInterest) + finite(dcf.preferredEquity) + finite(dcf.pensionDeficit) - finite(dcf.equityInvestments) - finite(dcf.strategicInvestments) + (dcf.includeLeases ? finite(dcf.leaseLiabilities) : 0);
  return claims * MILLION;
};

/** The options entryFigures takes, from the inputs and the share price in use. */
export const entryOptions = (inputs: Pick<WorkspaceInputs, "investmentsAsCash"> & Partial<Pick<WorkspaceInputs, "dcf">>, price: number | null): EntryOptions => ({
  price,
  investmentsAsCash: inputs.investmentsAsCash,
  otherClaims: otherClaimsOf(inputs),
});

// ── Defaults ────────────────────────────────────────────────────────────────

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Long-run nominal growth, never above the risk-free rate of the company's currency: no business outgrows its economy for ever. */
export const LONG_RUN_GROWTH = 0.025;
export const defaultTerminalGrowth = (riskFreeRate: number): number =>
  Math.round(clamp(Math.min(LONG_RUN_GROWTH, riskFreeRate), 0, LONG_RUN_GROWTH) * 10000) / 10000;

/**
 * Amortization of intangibles ÷ D&A, from the latest fiscal year: the part of D&A a business at a standstill
 * need not spend again, as what acquisitions brought (customer lists, technology) is not replaced. The fiscal
 * year rather than the last twelve months, as quarterly filings often tag only part of the amortization.
 * Zero when the filings do not state it.
 */
export function amortizationShareOfDa(financials: HistoricalFinancials): number {
  const income = latest(financials.annual.incomeStatements);
  const cashFlow = financials.annual.cashFlowStatements.find((statement) => statement.date === income?.date);
  const amortization = finite(income?.amortizationOfIntangibles);
  const da = finite(cashFlow?.depreciationAndAmortization, finite(income?.depreciationAndAmortization));
  if (!(amortization > 0) || !(da > 0)) return 0;
  return Math.round(clamp(amortization / da, 0, 1) * 1000) / 1000;
}

/** Net property, plant and equipment ÷ last-twelve-months revenue, from the latest balance sheet. */
export function fixedAssetPercent(financials: HistoricalFinancials): number {
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const revenue = finite(income?.revenue);
  const assets = finite(sheet?.propertyPlantEquipmentNet);
  if (!(revenue > 0) || !(assets > 0)) return 0;
  return Math.round(assets / revenue * 1000) / 1000;
}

export function defaultDcfSettings(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  reference: CostOfCapitalReference,
  /** The starting operating assumptions, when set: the rating's floors are tested on their year-one EBITDA as well. */
  shared?: SharedOperatingAssumptions,
): DcfSettings {
  // Net debt here is before long-term investments; they are their own line, counted as cash or not by a switch.
  const entry = entryFigures(financials, { price: quote?.price ?? null, investmentsAsCash: false });
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const annualIncome = latest(financials.annual.incomeStatements);
  const income = financials.ltm.incomeStatement ?? annualIncome;

  // Cost of debt: the risk-free rate plus the default spread for the rating the company's interest cover implies,
  // not the coupon on debt raised years ago. The cover is the median of three years' (rated on adjusted EBIT: the
  // statements here already have the one-off items out), so one year's charge or gain does not set the rating, and
  // the spread is held at no more than a single B's (creditRatingFor).
  // A company holding more cash than debt is rated on its interest net of what its cash earns:
  // lenders look through gross interest to a borrower that could repay them from the bank.
  const netCash = entry.totalDebt > 0 && entry.netDebt + entry.longTermInvestments < 0;
  // Held at no lower than investment grade when cash and short-term investments alone exceed the debt.
  // Leverage on the latest balance sheet and the last twelve months' EBITDA (one-offs out), before long-term investments.
  const netDebtToEbitda = entry.ltmEbitda > 0 ? entry.netDebt / entry.ltmEbitda : null;
  const rating = creditRatingFor(financials, { netCash, hasDebt: entry.totalDebt > 0, holdsNetCash: entry.netDebt < 0, netDebtToEbitda });
  let grade = { rating: rating.rating, spread: rating.spread };
  const interestCover = rating.interestCover;
  // A rating below investment grade, while the forecast's year-one EBITDA is well above the twelve months' (costs the
  // filings do not tag as one-off, which the starting margin leaves out and the filed covers keep: Solventum's
  // separation costs in SG&A). The floors' tests are rerun on the EBITDA the DCF values: where year one's leverage is
  // under 2.5 times or its EBITDA covers interest more than four times, the rating is held at Baa2/BBB, as it is for
  // the twelve months' (creditRatingFor), so the cost of debt matches the cash flows it discounts; where only one of
  // them holds, at Ba1/BB+.
  const investmentGrade = CREDIT_RATINGS.grades.find((g) => g.rating === NET_CASH_RATING)!;
  const latestInterest = creditInterest(financials, income?.date ?? "", Math.max(finite(income?.interestExpense), 0));
  const yearOneEbitda = shared ? baseRevenue(financials) * (1 + (shared.revenueGrowth[0] ?? 0)) * ebitdaMarginForYear(shared, 0) : 0;
  const yearOne =
    shared && !netCash && entry.netDebt > 0 && entry.ltmEbitda > 0 && grade.spread > investmentGrade.spread && yearOneEbitda >= entry.ltmEbitda * FIRST_YEAR_EBITDA_MULTIPLE
      ? {
          ebitda: yearOneEbitda,
          ltmEbitda: entry.ltmEbitda,
          leverage: entry.netDebt / yearOneEbitda,
          ebitdaCover: latestInterest > 0 ? yearOneEbitda / latestInterest : null,
        }
      : null;
  // A forecast is not a filed figure, so it earns less than the filed floors do: both floors held on year one's EBITDA
  // hold the rating at Baa2/BBB; one alone, at Ba1/BB+, a notch below (Solventum: 6.7x cover, but 2.8x leverage).
  const yearOneTests = yearOne === null ? 0 : Number(yearOne.leverage < LOW_LEVERAGE) + Number(yearOne.ebitdaCover !== null && yearOne.ebitdaCover > EBITDA_COVER_FLOOR);
  const belowInvestmentGrade = CREDIT_RATINGS.grades.filter((g) => g.spread > investmentGrade.spread).sort((a, b) => a.spread - b.spread)[0]!;
  const yearOneGrade = yearOneTests === 2 ? investmentGrade : yearOneTests === 1 ? belowInvestmentGrade : null;
  const yearOneHolds = yearOneGrade !== null && grade.spread > yearOneGrade.spread;
  const yearOneFrom = yearOneHolds ? (rating.cappedFrom ?? grade.rating) : null;
  if (yearOneHolds) grade = { rating: yearOneGrade.rating, spread: yearOneGrade.spread };
  const ratedCostOfDebt = clamp(reference.riskFreeRate + grade.spread, reference.riskFreeRate, 0.25);

  // Capital structure: a target, as bankers weigh a WACC, not one day's leverage. With a share price, the peers' median
  // debt ÷ capital at market value (failing three peers with one, the industry's), held at no more than half. Without
  // one, a company holding more cash than debt is financed by its equity, and anything else takes the industry's.
  const marketValue = quote && entry.dilutedShares > 0 ? quote.price * entry.dilutedShares : null;
  const minorities = minorityClaim(financials, marketValue);
  const strategic = strategicHoldings(financials);
  const holdsNetCash = entry.netDebt + entry.longTermInvestments < 0;
  const peerWeight = reference.peerDebtWeight ?? null;
  const capitalBasis: "peers" | "market" | "netCash" | "industry" =
    marketValue !== null && marketValue > 0 && peerWeight ? "peers" : marketValue === null && holdsNetCash ? "netCash" : "industry";
  const industryWeight = reference.industryDebtToEquity / (1 + reference.industryDebtToEquity);
  const ownWeight = marketValue !== null && marketValue > 0 ? entry.totalDebt / (entry.totalDebt + marketValue) : null;
  // The peers' median, but no more than this company's own debt weight plus fifteen points: peers whose shares have
  // fallen (PayPal's, at 49% against its own 22%) carry a weight the company does not, and would lend it leverage.
  const ownCeiling = ownWeight !== null ? Math.round((ownWeight + OWN_WEIGHT_HEADROOM) * 1000) / 1000 : null;
  const peerTarget = peerWeight ? (ownCeiling !== null ? Math.min(peerWeight.value, ownCeiling) : peerWeight.value) : null;
  const debtWeight =
    capitalBasis === "peers" ? peerTarget! : capitalBasis === "netCash" ? 0 : Math.min(industryWeight, TARGET_DEBT_WEIGHT_CAP);
  const debtToEquity = debtWeight / (1 - debtWeight);
  const debtWeightBasis = targetWeightBasis(capitalBasis, debtWeight, peerWeight, industryWeight, ownWeight, isCaptiveFinance(financials.symbol));

  // Beta: the peers' business risk (their regression betas, unlevered), relevered at the target debt and this
  // company's tax rate; failing enough peers with one, the industry's from Damodaran's table.
  const { beta, basis: betaBasis } = startingBeta(financials, reference, debtToEquity, capitalBasis, shared?.taxRate);
  // Debt ranks ahead of the shares, so the cost of equity is held at no less than the cost of debt plus two points
  // (DcfSettings.costOfEquityFloorSpread): a low measured beta on a heavily indebted company would otherwise price its
  // equity below its own bonds.
  const preTaxCostOfDebt = ratedCostOfDebt;

  // Exit multiple: what the industry trades at, but no more than the whole market does. The company's own multiple
  // would make the terminal value assume today's price is right.
  const exit = exitMultipleFor(reference);
  const exitMultiple = exit.value;

  // A consolidated captive: net debt is the industrial business's own debt less its own cash (the lens's figures).
  const captiveFigures = isConsolidatedCaptive(financials.symbol) ? captiveFiguresFor(financials.symbol) : null;
  const captive = captiveFigures
    ? captiveDcf(captiveFigures, { cash: finite(sheet?.cashAndCashEquivalents), shortTermInvestments: sheet?.shortTermInvestments ?? null, date: sheet?.date ?? null })
    : null;

  // Valuation date: the share price's date, else the end of the latest period.
  // The projection's first year starts at that period end; the part already passed is the stub.
  const periodEnd = income?.date ?? null;
  const valuationDate = quote?.asOf ?? periodEnd;
  const stubDays =
    periodEnd && valuationDate ? (Date.parse(valuationDate) - Date.parse(periodEnd)) / 86_400_000 : 0;
  const stubFraction = Number.isFinite(stubDays) ? clamp(stubDays / 365, 0, 0.99) : 0;

  return {
    riskFreeRate: reference.riskFreeRate,
    beta,
    equityRiskPremium: reference.equityRiskPremium,
    sizePremium: 0,
    companySpecificPremium: 0,
    preTaxCostOfDebt,
    costOfEquityFloorSpread: COST_OF_EQUITY_FLOOR_SPREAD,
    equityWeight: 1 - debtWeight,
    debtWeight,
    waccOverride: null,
    terminalGrowthRate: defaultTerminalGrowth(reference.riskFreeRate),
    exitMultiple,
    // The perpetuity method leads; the exit multiple is its cross-check.
    terminalValueMethod: "perpetuity",
    blendWeight: 0.5,
    useMidYearConvention: true,
    addBackSBC: false,
    netDebt: (captive ? captive.netDebt : entry.netDebt) / MILLION,
    minorityInterest: minorities.value / MILLION,
    minorityBasis: minorities.basis,
    minorityProfit: minorities.shareOfProfit / MILLION,
    // Redeemable preferred and other temporary equity rank ahead of the common shares, like preferred stock.
    preferredEquity: (finite(sheet?.preferredStock) + finite(sheet?.temporaryEquity)) / MILLION,
    preferredBasis: financials.symbol === "SMCI" && sheet?.date === "2026-09-30" && sheet.preferredStock === 4_226_258_000
      ? "Estimated at the carrying value of the mandatory convertible preferred including paid-in capital (September 2026 10-Q). Common shares are measured before conversion to avoid a double deduction."
      : finite(sheet?.temporaryEquity)
      ? "From the latest balance sheet: preferred stock plus redeemable preferred and other temporary equity, which sits between liabilities and equity."
      : "From the latest balance sheet.",
    // Long-term investments earn nothing in the projected cash flows, so they count as cash.
    otherAdjustments: entry.longTermInvestments / MILLION,
    equityInvestments: entry.equityInvestments / MILLION,
    ...(strategic ? { strategicInvestments: strategic.value / MILLION, strategicBasis: strategic.basis } : {}),
    pensionDeficit: entry.pensionDeficit / MILLION,
    leaseLiabilities: entry.leaseLiabilities / MILLION,
    // US GAAP EBITDA is after operating lease rent, so the liability is not taken off as well.
    // IFRS 16 rent is taken out of EBITDA by the adjustments, which puts the company on the same footing.
    includeLeases: false,
    dilutedShares: entry.dilutedShares / MILLION,
    shareBasis: entry.shareCount.basis,
    // Do not pretend missing fixed assets imply costless growth. Without the
    // reinvestment basis, continue the final forecast FCFF instead.
    normaliseTerminalYear: sheet?.propertyPlantEquipmentNet != null && finite(income?.revenue) > 0,
    terminalFixedAssetPercent: fixedAssetPercent(financials),
    terminalAmortizationShare: amortizationShareOfDa(financials),
    stubFraction: Math.round(stubFraction * 1000) / 1000,
    valuationDate,
    periodEnd,
    creditRating: {
      rating: grade.rating,
      interestCover,
      netCash,
      periods: rating.periods,
      ...(rating.cappedFrom ? { cappedFrom: rating.cappedFrom } : {}),
      ...(rating.heldForCash ? { heldForCash: true } : {}),
      ...(rating.ebitdaCover !== undefined ? { ebitdaCover: rating.ebitdaCover } : {}),
      ...(rating.ebitdaCoverPeriod !== undefined ? { ebitdaCoverPeriod: rating.ebitdaCoverPeriod } : {}),
      ...(rating.leverage !== undefined ? { leverage: rating.leverage } : {}),
      ...(yearOne ? { yearOne: { ...yearOne, applied: yearOneHolds, floorsHeld: yearOneTests } } : {}),
      ...(yearOneFrom ? { cappedFrom: yearOneFrom } : {}),
    },
    capitalBasis,
    debtWeightBasis,
    betaBasis,
    exitMultipleBasis: exit.basis,
    ...(captive ? { netDebtBasis: captive.netDebtBasis } : netDebtBasisFor(financials) ? { netDebtBasis: netDebtBasisFor(financials)! } : {}),
    ...(captiveFigures ? { financeArm: { ticker: captiveFigures.ticker, bookMultiple: null } } : {}),
  };
}

const round2 = (x: number): string => x.toFixed(2);

/** The years of interest cover the synthetic rating takes the median of. */
export const RATING_YEARS = 3;

/**
 * The weakest grade a starting cost of debt is rated at: B3/B−, the last single-B grade of Damodaran's table before
 * CCC. An S&P 500 member is a going concern by the index's own rule (it must have earned a profit over its last four
 * quarters to join), and the index's weakest credits are rated single B; a CCC or lower spread (8.9% to 19% over
 * Treasuries) prices a default the market expects, which is a distressed bond's yield, not what such a company pays
 * to borrow. A cover below B's (1.25x) says the year's EBIT is depressed, not that the company cannot borrow.
 */
export const WEAKEST_RATING = "B3/B-";
/** The weakest grade for a company holding more cash than debt: Baa2/BBB, the lowest investment grade in the table. */
export const NET_CASH_RATING = "Baa2/BBB";
/** EBITDA ÷ interest above which a company is rated no lower than NET_CASH_RATING, whatever its EBIT cover. */
export const EBITDA_COVER_FLOOR = 4;
/**
 * Net debt ÷ the last twelve months' EBITDA below which a company is rated no lower than NET_CASH_RATING, whatever its
 * interest cover. S&P's corporate method calls debt of 2 to 3 times EBITDA "intermediate" financial risk, which for a
 * business of satisfactory risk anchors at bbb/bbb−; 2.5 times is the middle of that band. Interest cover alone reads a
 * company that has just repaid debt, or pays a high coupon on a little of it, as a junk credit its balance sheet is not.
 */
export const LOW_LEVERAGE = 2.5;

/**
 * The synthetic credit rating: the median of three years' interest cover (EBIT ÷ interest), each on the statements as
 * given (adjusted EBIT when the caller has taken the one-off items out), read against Damodaran's table, with the
 * spread held at no more than a B3/B−'s. The years are the last twelve months, when they run past the latest fiscal
 * year, and the fiscal years before them, newest first; a year whose interest the filings do not give is passed over
 * for an older one while the company has debt. A company holding more cash than debt is rated on net interest, and on
 * EBIT plus interest income against gross interest once its interest income covers its interest.
 */
export function creditRatingFor(
  financials: HistoricalFinancials,
  options: { netCash: boolean; hasDebt: boolean; holdsNetCash?: boolean; netDebtToEbitda?: number | null },
): {
  rating: string;
  spread: number;
  interestCover: number | null;
  periods: { label: string; cover: number | null }[];
  cappedFrom?: string;
  heldForCash?: boolean;
  /** Set when the rating was held at Baa2/BBB because EBITDA covers interest more than four times: that cover. */
  ebitdaCover?: number;
  /** With ebitdaCover: the latest period's cover, when it alone was above four times (the median of the three was not). */
  ebitdaCoverPeriod?: string;
  /** Set when the rating was held at Baa2/BBB because net debt is under 2.5 times EBITDA: that multiple. */
  leverage?: number;
} {
  const annual = financials.annual.incomeStatements;
  const latestYear = annual.at(-1);
  const ltm = financials.ltm.incomeStatement;
  const candidates: { label: string; income: (typeof annual)[number] }[] = [
    ...(ltm && (!latestYear || ltm.date > latestYear.date) ? [{ label: "the last twelve months", income: ltm }] : []),
    ...[...annual].reverse().map((income) => ({ label: `FY${income.fiscalYear}`, income })),
  ];
  const periods: { label: string; cover: number | null; profit: number; ebitdaCover: number | null }[] = [];
  // Interest the filings do not give, at a company with debt, in a year beside others of the three that do give it
  // (Genuine Parts' twelve months, its quarterly filings untagged): that year cannot be rated, so an older one is taken.
  // A company that gives interest in none of its years is rated as one with none to pay.
  const withEbit = candidates.filter(({ income }) => typeof income.operatingIncome === "number" && Number.isFinite(income.operatingIncome));
  const reports = (income: (typeof annual)[number]): boolean => typeof income.interestExpense === "number" && Number.isFinite(income.interestExpense);
  const anyInterest = withEbit.slice(0, RATING_YEARS).some(({ income }) => reports(income));
  // None of the three gives interest, but an older year does, at a company with debt (Apple's 3.9bn in FY2023, untagged
  // since; News Corp's): the latest interest the filings give is carried against each recent year's EBIT, rather than
  // the years being rated as if there were no interest to pay. The recent years stay the ones rated: an older year's
  // EBIT is not the business as it stands (DoorDash's losses before its zero-coupon notes).
  const carried = options.hasDebt && !anyInterest ? withEbit.slice(RATING_YEARS).find(({ income }) => reports(income) && income.interestExpense! > 0) : undefined;
  // Carried at the debt as it stands: the older year's interest scaled by today's debt against that year's, where both
  // are filed, so a company that has since repaid most of its debt is not rated on interest it no longer pays.
  const debtIn = (sheet: { totalDebt: number | null } | null | undefined): number | null =>
    sheet && typeof sheet.totalDebt === "number" && Number.isFinite(sheet.totalDebt) && sheet.totalDebt > 0 ? sheet.totalDebt : null;
  const debtThen = carried ? debtIn(financials.annual.balanceSheets.find((sheet) => sheet.fiscalYear === carried.income.fiscalYear)) : null;
  const debtNow = debtIn(financials.ltm.balanceSheet ?? financials.annual.balanceSheets.at(-1));
  const carriedScale = debtThen !== null && debtNow !== null ? debtNow / debtThen : 1;
  const carriedLabel = carried
    ? carriedScale === 1
      ? `against ${carried.label}'s interest, the latest the filings give`
      : `against ${carried.label}'s interest, the latest the filings give, scaled to today's debt (${(carriedScale * 100).toFixed(0)}% of that year's)`
    : "";
  for (const { label: periodLabel, income } of withEbit) {
    if (periods.length >= RATING_YEARS) break;
    const ebit = income.operatingIncome!;
    const reported = reports(income);
    if (!reported && options.hasDebt && anyInterest) continue;
    const expense = Math.max(reported ? finite(income.interestExpense) : finite(carried?.income.interestExpense) * carriedScale, 0);
    const gross = creditInterest(financials, income.date, expense);
    const label = gross !== expense ? periodLabel + " including capitalized interest" : !reported && carried ? `${periodLabel}, ${carriedLabel}` : periodLabel;
    const earned = Math.max(finite(income.interestIncome), 0);
    let cover: number | null;
    const interest = options.netCash ? gross - earned : gross;
    if (options.netCash && earned >= gross && gross > 0) cover = (ebit + earned) / gross;
    else cover = interest > 0 ? ebit / interest : null;
    const ebitda = typeof income.ebitda === "number" && Number.isFinite(income.ebitda) ? income.ebitda : null;
    periods.push({ label, cover, profit: options.netCash ? ebit + earned : ebit, ebitdaCover: ebitda !== null && interest > 0 ? ebitda / interest : null });
  }
  // A period with no interest to cover counts as the top grade if it made an operating profit, the bottom if not.
  const effective = periods.map((p) => p.cover ?? (p.profit > 0 ? Number.POSITIVE_INFINITY : 0));
  const sorted = [...effective].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const grade = ratingForInterestCover(median);
  // A company holding more cash than debt could repay its lenders from the bank: its debt is no junk credit whatever a
  // dip in its earnings says, so it is rated no lower than Baa2/BBB, the table's lowest investment grade. Any other is
  // held at no lower than B3/B−.
  const cashCovers = options.holdsNetCash ?? options.netCash;
  // EBIT is after depreciation and the amortisation of acquired intangibles, neither paid out in cash in the year: a
  // company whose EBITDA covers its interest more than four times over the same periods (Viatris' 6.0x, its EBIT almost all
  // amortisation of the Mylan and Upjohn intangibles; Baxter's 4.6x; International Paper's 5.0x) services its debt like
  // an investment-grade borrower, and is rated no lower than Baa2/BBB, the table's lowest investment grade.
  const ebitdaCovers = periods.map((p) => p.ebitdaCover).filter((c): c is number => c !== null).sort((a, b) => a - b);
  const ebitdaMid = Math.floor(ebitdaCovers.length / 2);
  const ebitdaCover =
    ebitdaCovers.length === periods.length && ebitdaCovers.length > 0
      ? ebitdaCovers.length % 2 ? ebitdaCovers[ebitdaMid]! : (ebitdaCovers[ebitdaMid - 1]! + ebitdaCovers[ebitdaMid]!) / 2
      : null;
  // The latest period's cover as well as the median: it carries the interest on the debt as it stands now, where the
  // fiscal years' carry debt since repaid (DuPont's 7.2bn before the Qnity spin-off, 3.1bn after: 1.7x in FY2025, 8.3x
  // over the last twelve months). Both are on EBITDA with the one-off items out (the statements here are adjusted).
  const latestCover = periods[0]?.ebitdaCover ?? null;
  const medianEarns = ebitdaCover !== null && ebitdaCover > EBITDA_COVER_FLOOR;
  const latestEarns = !medianEarns && latestCover !== null && latestCover > EBITDA_COVER_FLOOR;
  const earnsInvestmentGrade = medianEarns || latestEarns;
  // Low leverage: net debt under 2.5 times EBITDA is an investment-grade balance sheet whatever the interest cover says.
  const leverage = options.netDebtToEbitda ?? null;
  const lowLeverage = !earnsInvestmentGrade && leverage !== null && leverage > 0 && leverage < LOW_LEVERAGE;
  const floor = CREDIT_RATINGS.grades.find((g) => g.rating === (cashCovers || earnsInvestmentGrade || lowLeverage ? NET_CASH_RATING : WEAKEST_RATING))!;
  const capped = grade.spread > floor.spread;
  const allNull = periods.length > 0 && periods.every((p) => p.cover === null);
  return {
    rating: capped ? floor.rating : grade.rating,
    spread: capped ? floor.spread : grade.spread,
    interestCover: allNull || !Number.isFinite(median) ? null : median,
    periods: periods.map(({ label, cover }) => ({ label, cover })),
    ...(capped ? { cappedFrom: grade.rating } : {}),
    ...(capped && cashCovers ? { heldForCash: true } : {}),
    ...(capped && !cashCovers && medianEarns ? { ebitdaCover: ebitdaCover! } : {}),
    ...(capped && !cashCovers && latestEarns ? { ebitdaCover: latestCover!, ebitdaCoverPeriod: periods[0]!.label } : {}),
    ...(capped && !cashCovers && lowLeverage ? { leverage } : {}),
  };
}

/**
 * The most the peers' target debt weight may sit above the company's own, in points of capital: a target is a structure
 * the company could carry over time, and fifteen points is about two turns of EBITDA more debt for a typical member,
 * more than a recapitalisation usually adds.
 */
export const OWN_WEIGHT_HEADROOM = 0.15;

/** The cost of equity starts at no less than the pre-tax cost of debt plus this. */
export const COST_OF_EQUITY_FLOOR_SPREAD = 0.02;

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

/** How the target debt weight was reached, in words. */
function targetWeightBasis(
  capitalBasis: "peers" | "market" | "netCash" | "industry",
  weight: number,
  peers: PeerDebtWeight | null,
  industryWeight: number,
  ownWeight: number | null,
  captive: boolean,
): string {
  const own =
    ownWeight !== null
      ? ` This company's own debt is ${pct(ownWeight)} of its capital at today's price${captive ? " (the industrial business's debt only: the finance arm's borrowing is matched by its lending)" : ""}; a WACC is weighed at the structure the business carries over time, not at one day's leverage.`
      : "";
  const cap = ` held at no more than ${pct(TARGET_DEBT_WEIGHT_CAP)}`;
  switch (capitalBasis) {
    case "peers": {
      const median = `the median debt ÷ (debt + market value of equity) of ${peers!.peers.length} peers (${peers!.peers.map((p) => `${p.ticker} ${pct(p.weight)}`).join(", ")}), ${pct(peers!.median)}${peers!.capped ? `,${cap}` : ""}`;
      if (ownWeight !== null && weight < peers!.value - 1e-9) {
        return `Starting value: a target capital structure, ${median}, held at this company's own debt weight plus ${Math.round(OWN_WEIGHT_HEADROOM * 100)} points: ${pct(weight)}. Its own debt is ${pct(ownWeight)} of its capital at today's price${captive ? " (the industrial business's debt only)" : ""}; peers whose shares have fallen carry more debt for their size than this company does, and a target is a structure it could carry over time.`;
      }
      return `Starting value: a target capital structure, ${median}: ${pct(weight)}.${own}`;
    }
    case "netCash":
      return "Starting value: none. There is no share price to weigh debt against, and the company holds more cash than debt, so it is taken as financed by its equity rather than at the industry's borrowing.";
    case "industry":
      return `Starting value: a target capital structure, the industry's debt as a share of capital from Damodaran (${pct(industryWeight)})${industryWeight > TARGET_DEBT_WEIGHT_CAP ? `,${cap}` : ""}, as fewer than three peers have a measured one.${own}`;
    default:
      return "Starting value: total debt ÷ (total debt + market value of equity).";
  }
}

/**
 * The starting beta and how it was reached. From the peers' regression betas when at least three have one: their
 * median unlevered beta, Blume-adjusted and floored (src/data/reference/betas.ts), relevered at this company's own
 * debt ÷ equity and tax rate (Hamada). Otherwise Damodaran's industry beta, unlevered and relevered the same way.
 */
export function startingBeta(
  financials: HistoricalFinancials,
  reference: CostOfCapitalReference,
  debtToEquity: number,
  capitalBasis: "peers" | "market" | "netCash" | "industry",
  /** The DCF's starting tax rate, when set, so the beta is relevered at the rate the cash flows are taxed at. */
  taxRate?: number,
): { beta: number; basis: string } {
  const leverage =
    capitalBasis === "peers"
      ? `the target debt ÷ equity (${round2(debtToEquity)})`
      : capitalBasis === "market"
        ? `this company's debt ÷ market value of equity (${round2(debtToEquity)}${isCaptiveFinance(financials.symbol) ? ", the industrial business's debt only: the finance arm's borrowing is matched by its lending" : ""})`
        : capitalBasis === "netCash"
          ? "no debt: with no share price, a company holding more cash than debt is taken as financed by its equity"
          : `the industry's debt ÷ equity (${round2(debtToEquity)})`;
  const industryName = reference.industryName ? `the ${reference.industryName} industry's` : "the industry's";
  const fallback = `Damodaran's ${industryName.replace(/^the /, "")} beta, ${round2(reference.industryBeta)}${reference.industryUnleveredBeta !== undefined ? ` (${round2(reference.industryUnleveredBeta)} unlevered)` : ""}`;
  const peers = reference.peerBeta;
  if (peers) {
    const tax = taxRate ?? effectiveTaxRate(financials).rate;
    const beta = clamp(peers.value * (1 + (1 - tax) * debtToEquity), 0.3, 3);
    const list = peers.peers.map((peer) => `${peer.ticker} ${round2(peer.unlevered)}`).join(", ");
    const window = peers.windowEnd ? ` to the week of ${longDay(peers.windowEnd)}` : "";
    const blend =
      peers.withMonthly !== undefined && peers.withMonthly > 0
        ? `each the average of a regression on two years of weekly returns${window} and one on five years of monthly returns against the S&P 500${peers.withMonthly < peers.peers.length ? ` (weekly alone for the ${peers.peers.length - peers.withMonthly} listed for under three years)` : ""}, unlevered at its own debt`
        : `each regressed on two years of weekly returns against the S&P 500${window} and unlevered at its own debt`;
    const floor = peers.floored
      ? ` That is held at ${round2(peers.value)}, the floor for an operating business: below it the business's own cost of capital would sit within about two points of the risk-free rate, under the returns regulators allow even utilities, so a lower measured beta says the stock had two quiet years against the index rather than that the business is nearly riskless.`
      : "";
    return {
      beta,
      basis: `Starting value: the median unlevered beta of ${peers.peers.length} peers (${list}), ${blend}, is ${round2(peers.median)}; Blume-adjusted toward 1 (0.67 × β + 0.33), ${round2(peers.adjusted)}.${floor} Relevered at ${leverage} and a ${Math.round(tax * 100)}% tax rate: ${round2(beta)}. The fallback, without enough peer betas, is ${fallback}.`,
    };
  }
  const beta =
    reference.industryUnleveredBeta !== undefined
      ? clamp(reference.industryUnleveredBeta * (1 + (1 - (reference.industryTaxRate ?? 0.25)) * debtToEquity), 0.3, 3)
      : reference.industryBeta;
  return {
    beta,
    basis: `Starting value: ${fallback}, with debt and cash taken out, relevered at ${leverage}: ${round2(beta)}. Fewer than three of the peers have a regression beta to take a median of.`,
  };
}

/** "2026-12-07" as "Dec 7, 2026". */
const longDay = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The most an exit multiple starts at when there is no market figure: about what the US market without financials trades at. */
const DEFAULT_EXIT_CAP = 17;

/**
 * The starting exit multiple: what the industry trades at (Damodaran, EV ÷ EBITDA for firms with positive EBITDA),
 * held at no more than what the whole market without financials trades at, and between 4x and 30x. The exit comes
 * after five years in which growth has faded to the long-run rate, so the business sold then is a mature one: an
 * industry priced above the market as a whole (semiconductors at 35x, Auto & Truck at 48x on a year of thin EBITDA)
 * carries growth or a trough the terminal year has left behind.
 */
export function exitMultipleFor(reference: Pick<CostOfCapitalReference, "industryEvToEbitda" | "marketEvToEbitda" | "industryName">): { value: number; basis: string } {
  const industry = reference.industryEvToEbitda ?? 12;
  const cap = reference.marketEvToEbitda ?? DEFAULT_EXIT_CAP;
  const value = clamp(Math.min(industry, cap), 4, 30);
  const name = reference.industryName ? `${reference.industryName} companies` : "companies in the industry";
  const basis =
    industry > cap
      ? `Starting value: ${value.toFixed(1)}x, what the whole US market without financials trades at (Damodaran), in place of the ${industry.toFixed(1)}x ${name} trade at. The exit comes once growth has faded to the long-run rate, so a mature business is sold then, and an industry priced above the market carries growth or a trough in EBITDA the final year has left behind. Not the company's own multiple, which would take today's price as right.`
      : `Starting value: what ${name} trade at, EV ÷ EBITDA for those with positive EBITDA, from Damodaran (${industry.toFixed(1)}x). Not the company's own multiple, which would take today's price as right.`;
  return { value, basis };
}

/** Use the same date check as peerFigures for every description of the market bridge. */
function captiveReceivables(financials: HistoricalFinancials, arm: string) {
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const { receivables } = industrialDebt(financials, finite(sheet?.totalDebt));
  const name = possessive(arm);
  return {
    receivables,
    deduction: receivables ? ` less ${name} receivables` : "",
    caveat: receivables ? "" : ` ${name} receivables are not taken off because they are unavailable at this balance sheet's date.`,
  };
}

/**
 * Net debt as the DCF's equity bridge takes it off enterprise value, in millions: total debt less cash and short-term
 * investments, and less long-term investments where they count as cash. With the arithmetic from the latest balance
 * sheet or, for a captive, the amounts entered in place of the filed figures.
 *
 * For a consolidated captive (`arm`, the finance arm's name) it is the industrial business's own debt less its own cash,
 * and the enterprise value at the market price adds a different figure: the comparables' consolidated net debt less the
 * arm's receivables (captiveMarketClaims). For every other company the market's enterprise value adds this same net debt.
 */
export function netDebtAsValued(
  financials: HistoricalFinancials,
  inputs: Pick<WorkspaceInputs, "investmentsAsCash"> & { dcf: Pick<DcfSettings, "netDebt" | "otherAdjustments" | "financeArm"> },
): { value: number; formula: string; terms?: Term[]; arm?: string } {
  const value = inputs.dcf.netDebt - (inputs.investmentsAsCash ? inputs.dcf.otherAdjustments : 0);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  // A consolidated captive: the industrial business's own debt less its own cash, the arm's left out.
  const captiveFigures = inputs.dcf.financeArm ? captiveFiguresFor(inputs.dcf.financeArm.ticker) : null;
  if (captiveFigures) {
    const own = captiveDcf(captiveFigures, { cash: finite(sheet?.cashAndCashEquivalents), shortTermInvestments: sheet?.shortTermInvestments ?? null, date: sheet?.date ?? null });
    const investments = inputs.investmentsAsCash ? inputs.dcf.otherAdjustments : 0;
    const edited = inputs.dcf.netDebt !== own.netDebt / MILLION;
    const investmentsEdited = investments !== Math.max(0, finite(sheet?.longTermInvestments)) / MILLION;
    const arm = own.arm;
    const { deduction, caveat } = captiveReceivables(financials, arm);
    const basis = edited
      ? "The DCF uses the net debt you entered. The filed starting value is the industrial business's own debt less its own cash."
      : "The DCF uses the industrial business's own debt less its own cash.";
    const adjustment = investments ? ` It also deducts ${investmentsEdited ? "your assumption for " : ""}long-term investments counted as cash.` : "";
    return {
      value,
      arm,
      formula: `${basis}${adjustment} The DCF adds ${arm} at its price to book. The comparables and the enterprise value at the market price use consolidated net debt${deduction}.${caveat}`,
      terms: tape(
        ...(edited
          ? [term("Net debt entered", inputs.dcf.netDebt, "millions", "input")]
          : [term("Industrial debt", own.debt / MILLION, "millions", "derived"), term("Industrial cash", own.cash / MILLION, "millions", "derived", "−")]),
        ...(investments ? [term("Long-term investments", investments, "millions", investmentsEdited ? "input" : "reported", "−")] : []),
      ),
    };
  }
  const filedDebt = finite(sheet?.totalDebt);
  const { debt, receivables } = industrialDebt(financials, filedDebt);
  const cash = finite(sheet?.cashAndCashEquivalents) + finite(sheet?.shortTermInvestments);
  const investments = inputs.investmentsAsCash ? inputs.dcf.otherAdjustments : 0;
  const counted = Math.abs(investments) > 0.05;
  const formula = `Total debt${receivables ? " less the finance arm's receivables" : ""} less cash and short-term investments${counted ? ", and long-term investments counted as cash" : inputs.investmentsAsCash ? "" : " (long-term investments are not counted as cash)"}, from the latest balance sheet: the net debt the DCF's equity bridge takes off and the enterprise value below adds.`;
  const ties = Math.abs((debt - cash) / MILLION - investments - value) < 0.5;
  const terms = ties
    ? tape(
        term("Total debt", filedDebt / MILLION, "millions", "reported"),
        ...(receivables ? [term("Finance receivables", receivables.total / MILLION, "millions", "reported", "−")] : []),
        term("Cash and short-term investments", cash / MILLION, "millions", "reported", "−"),
        ...(counted ? [term("Long-term investments", investments, "millions", "reported", "−")] : []),
      )
    : undefined;
  return { value, formula, ...(terms ? { terms } : {}) };
}

/**
 * For a consolidated captive, what the enterprise value at the market price adds to equity market value: the
 * comparables' claims ahead of the common equity (peerFigures, claimsAhead), which value the consolidated company.
 * Consolidated debt less the finance arm's receivables (industrialDebt), less cash and short-term investments, and less
 * long-term investments where they count as cash; plus noncontrolling interests, preferred stock and the pension
 * deficit, less equity-method stakes. Not the DCF's net debt (netDebtAsValued), which is the industrial business's own.
 * `receivables` says whether the arm's receivables came off: only when they were read at the balance sheet's own date.
 * The arithmetic, from the latest balance sheet, is given only when it adds up to the comparables' figure. Null for every
 * other company.
 */
export function captiveMarketClaims(
  financials: HistoricalFinancials,
  inputs: Pick<WorkspaceInputs, "investmentsAsCash"> & { dcf: Pick<DcfSettings, "financeArm"> },
  subject: PeerFigures,
  marketValue: number | null,
): { arm: string; receivables: boolean; formula: string; terms?: Term[] } | null {
  const figures = inputs.dcf.financeArm ? captiveFiguresFor(inputs.dcf.financeArm.ticker) : null;
  if (!figures) return null;
  const arm = figures.arm.short;
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const filedDebt = sheet?.totalDebt;
  const { receivables, deduction, caveat } = captiveReceivables(financials, arm);
  const cash = finite(sheet?.cashAndCashEquivalents) + finite(sheet?.shortTermInvestments);
  const longTerm = inputs.investmentsAsCash ? finite(subject.longTermInvestments) : 0;
  const counted = Math.abs(longTerm) > 0.05 * MILLION;
  const investments = counted ? ", and long-term investments counted as cash" : inputs.investmentsAsCash ? "" : " (long-term investments are not counted as cash)";
  const formula = `Consolidated debt${deduction}, less cash and short-term investments${investments}, plus noncontrolling interests, preferred stock, temporary equity and the pension deficit, less equity-method stakes.${caveat}`;

  // Each claim beside the debt, signed as it is added; only those with an amount are listed.
  const listed: { label: string; amount: number; form: TermForm; op: "+" | "−" }[] = [
    { label: "Noncontrolling interests", amount: minorityClaim(financials, marketValue).value, form: "derived", op: "+" },
    { label: "Preferred stock and temporary equity", amount: finite(sheet?.preferredStock) + finite(sheet?.temporaryEquity), form: "reported", op: "+" },
    { label: "Pension deficit", amount: finite(sheet?.pensionDeficit), form: "reported", op: "+" },
    { label: "Equity-method stakes", amount: Math.max(finite(sheet?.equityMethodInvestments), 0), form: "reported", op: "−" },
    { label: "Private holdings, estimated", amount: strategicHoldings(financials)?.value ?? 0, form: "estimated", op: "−" },
  ];
  const others = listed.filter((claim) => Math.abs(claim.amount) > 0.05 * MILLION);
  const claims = claimsAhead(subject, inputs.investmentsAsCash);
  const sum = finite(filedDebt) - (receivables?.total ?? 0) - cash - longTerm + others.reduce((total, claim) => total + (claim.op === "+" ? claim.amount : -claim.amount), 0);
  const ties = typeof filedDebt === "number" && Number.isFinite(filedDebt) && claims !== null && Math.abs(sum - claims) < 0.5 * MILLION;
  const terms = ties
    ? tape(
        term("Consolidated debt", finite(filedDebt) / MILLION, "millions", "reported"),
        ...(receivables ? [term(`${possessive(arm)} receivables`, receivables.total / MILLION, "millions", "reported", "−")] : []),
        term("Cash and short-term investments", cash / MILLION, "millions", "reported", "−"),
        ...(counted ? [term("Long-term investments", longTerm / MILLION, "millions", "reported", "−")] : []),
        ...others.map((claim) => term(claim.label, claim.amount / MILLION, "millions", claim.form, claim.op)),
      )
    : undefined;
  return { arm, receivables: receivables !== null, formula, ...(terms ? { terms } : {}) };
}

/** A whole number of millions from dollars, with a true minus sign: "10,650", "−7,575". */
const wholeMillions = (dollars: number): string => {
  const shown = Math.round(dollars / MILLION);
  return (shown < 0 ? "−" : "") + Math.abs(shown).toLocaleString("en-US");
};

/** Which filing a lens figure is from, for a reader: "10-Q filed Nov 4, 2026", or the arm's own where it files on its own. */
const filingOf = (figure: LensFiledFigure, figures: CaptiveFigures): string =>
  `${figure.cik === figures.arm.cik ? `${possessive(figures.arm.short)} ` : ""}${figure.form} filed ${longDay(figure.filed)}`;
const filingsOf = (figure: LensWorkedFigure, figures: CaptiveFigures): string =>
  [...new Set(figure.terms.map((t) => filingOf(t.figure, figures)))].join(" and ");

/**
 * The note on the net debt the default DCF's equity bridge takes off, written from the figures it takes. For a
 * consolidated captive: the industrial business's own debt less its own cash (captiveDcf, the DcfSettings.netDebt it
 * starts at), each with its filing, the finance arm's debt and cash taken out. For any other company whose finance
 * arm's receivables come off its debt, that arithmetic (netDebtBasisFor). Null for every other company. "Default": an
 * analyst may edit the figure in use, and the note stays true of the starting one.
 */
export function netDebtNote(
  financials: HistoricalFinancials,
  inputs: Pick<WorkspaceInputs, "investmentsAsCash"> & { dcf: Pick<DcfSettings, "netDebt" | "otherAdjustments" | "financeArm"> },
): string | null {
  const figures = inputs.dcf.financeArm ? captiveFiguresFor(inputs.dcf.financeArm.ticker) : null;
  if (!figures) return netDebtBasisFor(financials)?.replace(/^Starting value: /, "Net debt is ") ?? null;
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const onSheet = { cash: finite(sheet?.cashAndCashEquivalents), shortTermInvestments: sheet?.shortTermInvestments ?? null, date: sheet?.date ?? null };
  const own = captiveDcf(figures, onSheet);
  // The DCF's own figure: what its bridge takes off (netDebtAsValued), long-term investments counted as cash with it.
  const { value } = netDebtAsValued(financials, inputs);
  const investments = inputs.investmentsAsCash ? inputs.dcf.otherAdjustments : 0;
  const counted = Math.abs(investments) > 0.05;
  const ties = Math.abs(own.netDebt / MILLION - investments - value) < 0.5;
  const arm = figures.arm.short;
  const debt = `debt of ${wholeMillions(own.debt)} million (${figures.industrialDebt.label}, ${filingsOf(figures.industrialDebt, figures)})`;
  const sti = finite(onSheet.shortTermInvestments);
  const cash = figures.industrialCash
    ? `cash of ${wholeMillions(own.cash)} million (${figures.industrialCash.label}, ${filingsOf(figures.industrialCash, figures)})`
    : `cash of ${wholeMillions(own.cash)} million (cash of ${wholeMillions(onSheet.cash)} million${sti ? ` and short-term investments of ${wholeMillions(sti)} million` : ""}${
        onSheet.date ? ` on the ${longDay(onSheet.date)} balance sheet` : ""
      }, less ${possessive(arm)} own ${wholeMillions(figures.armCash?.value ?? 0)} million${
        figures.armCash ? ` from ${figures.armCash.cik === figures.arm.cik ? "its" : "the"} ${figures.armCash.form} filed ${longDay(figures.armCash.filed)}` : ""
      })`;
  // Worked out only while the figures give the DCF's: at the starting assumptions they always do.
  const worked = ties
    ? `the industrial business's own ${debt} less its own ${cash}${counted ? `, and long-term investments of ${wholeMillions(investments * MILLION)} million counted as cash` : ""}`
    : "the industrial business's own debt less its own cash";
  return `Net debt in the default DCF is ${wholeMillions(value * MILLION)} million${Math.round(value) < 0 ? " (net cash)" : ""}: ${worked}. ${possessive(arm)} debt and cash are taken out: its borrowing funds its lending, and the DCF adds ${arm} at its price to book below enterprise value instead.`;
}

/** For a company whose finance arm's receivables are taken off its debt: how, in words. Null otherwise. */
export function netDebtBasisFor(financials: HistoricalFinancials): string | null {
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const { receivables } = industrialDebt(financials, finite(sheet?.totalDebt));
  if (!receivables) return null;
  const m = (x: number): string => Math.round(x / MILLION).toLocaleString("en-US");
  return `Starting value: consolidated debt of ${m(finite(sheet?.totalDebt))} million less the finance arm's receivables of ${m(receivables.total)} million (${receivables.label}, ${receivables.form} filed ${longDay(receivables.filed)}), less cash and short-term investments. The finance arm's borrowing funds its lending, and its interest is already inside operating costs, so, as a banker would, only the industrial business's debt counts.`;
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

// Same lower bound for initial financing and repricing. A modeling assumption,
// expressed as a fraction of funded debt rather than a fraction of total uses.
const MIN_SPONSOR_TO_DEBT = 0.1;

export function defaultDeal(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  reference: CostOfCapitalReference,
  projectionYears: number,
  options: EntryOptions = {},
): LboDeal {
  const premiumPct = 0.3;
  const entry = entryFigures(financials, { ...options, price: quote ? quote.price * (1 + premiumPct) : null });
  const hasPrice = quote !== null && entry.dilutedShares > 0;
  const impliedMultiple =
    hasPrice && entry.ltmEbitda > 0
      ? (quote.price * (1 + premiumPct) * entry.dilutedShares + entry.netDebt + entry.otherClaims) / entry.ltmEbitda
      : null;
  const entryMultiple = impliedMultiple ?? 10;
  // Short rates sit a little under the ten-year yield.
  const baseRate = Math.max(reference.riskFreeRate - 0.005, 0.01);
  const feesPct = 0.02;
  const financingFeesPct = 0.025;
  // Uses before financing fees = EV + cash - continuing claims + advisory fees.
  // Debt plus the sponsor contribution must fit these uses and financing fees.
  const maxTurns = entry.ltmEbitda > 0
    ? (entryMultiple * (1 + feesPct) + (entry.cash - entry.otherClaims) / entry.ltmEbitda) /
      (1 + MIN_SPONSOR_TO_DEBT - financingFeesPct)
    : 0;
  const sizing = debtCapacity(entry, baseRate, maxTurns);
  const pricing = debtPricing(sizing.termLoan + sizing.notes);
  // Exit: no higher than the industry trades at (held at the whole market's, as for the DCF's exit), so the return
  // does not rest on selling at a takeover price.
  const industry = reference.industryEvToEbitda !== undefined && reference.industryEvToEbitda > 0 ? exitMultipleFor(reference).value : undefined;
  const exitMultiple = industry !== undefined ? Math.min(entryMultiple, industry) : entryMultiple;
  const exitNote =
    industry !== undefined && industry < entryMultiple
      ? `Starting value: ${industry.toFixed(1)}x, what the industry trades at (Damodaran, held at no more than the whole market's multiple), below the ${entryMultiple.toFixed(1)}x paid at entry: the entry price carries a takeover premium a later buyer need not pay.`
      : "Starting value: the same multiple as at entry, which is no higher than the industry trades at, so returns do not depend on a re-rating.";

  return {
    entryMode: hasPrice ? "premium" : "multiple",
    sharePrice: quote?.price ?? null,
    premiumPct,
    entryMultiple,
    feesPct,
    financingFeesPct,
    sizingNote: sizing.note,
    // Cash a business needs to run: about 2% of revenue, kept back from early repayment.
    minimumCash: Math.round(Math.max(entry.ltmRevenue, 0) * 0.02),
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
        multipleOfEbitda: sizing.termLoan,
        spread: pricing.termLoanSpread,
        amortizationPct: 0.01,
        cashSweepPct: 1,
        cashSweepPriority: 1,
        maturityYears: 7,
      }),
      tranche({
        name: "Senior notes",
        type: "seniorUnsecured",
        multipleOfEbitda: sizing.notes,
        rateType: "fixed",
        fixedRate: Math.round((baseRate + pricing.notesSpread) * 10000) / 10000,
        maturityYears: 8,
        callProtectionYears: 2,
      }),
    ],
    exitYear: Math.min(5, projectionYears),
    exitMultiple,
    exitNote,
    interestDeductionCap: INTEREST_DEDUCTION_CAP,
    exitCostsPct: 0.02,
    managementDilutionPct: 0,
    baseRateForecast: new Array<number>(projectionYears).fill(baseRate),
    managementFee: 0,
  };
}

/** The most debt lenders put on a buyout, in turns of EBITDA, however strong the cash flow. */
export const LEVERAGE_CAP = 6;
/** EBITDA must cover cash interest at least this many times. */
const MIN_INTEREST_COVER = 2;
/** EBITDA less capital spending must cover cash interest at least this many times. */
const MIN_CASH_COVER = 1.5;
/** The most interest deductible for tax, as a share of EBITDA: the US, UK and EU limit. */
export const INTEREST_DEDUCTION_CAP = 0.3;

/**
 * What buyout debt costs at a given total leverage, over the base rate: a rough grid of leveraged
 * loan margins and high-yield spreads, which widen as a borrower carries more debt (BB-type credit
 * up to 4x, single B to 6x, weaker beyond). A starting point, not a quote.
 */
export function debtPricing(totalTurns: number): { termLoanSpread: number; notesSpread: number; grade: string } {
  if (totalTurns <= 4) return { termLoanSpread: 0.025, notesSpread: 0.025, grade: "BB" };
  if (totalTurns <= 5) return { termLoanSpread: 0.03, notesSpread: 0.035, grade: "B+" };
  if (totalTurns <= 6) return { termLoanSpread: 0.035, notesSpread: 0.045, grade: "B" };
  return { termLoanSpread: 0.045, notesSpread: 0.06, grade: "B− or below" };
}

/**
 * How much debt the company can carry at entry, in turns of LTM EBITDA: the
 * least of the cap lenders apply, the debt EBITDA covers twice in interest, and
 * the debt EBITDA less capital spending covers one and a half times. Two thirds
 * is term loan and one third notes, rounded to a quarter turn.
 */
export function debtCapacity(entry: Pick<EntryFigures, "ltmEbitda" | "ltmCapex">, baseRate: number, maxTurns = LEVERAGE_CAP): {
  termLoan: number;
  notes: number;
  note: string;
} {
  if (!(entry.ltmEbitda > 0)) {
    return { termLoan: 0, notes: 0, note: "No debt: EBITDA is not positive, so no lender would lend against it." };
  }
  const capexShare = Math.min(Math.max(entry.ltmCapex / entry.ltmEbitda, 0), 1);
  // Pricing jumps at rating boundaries. Test the actual rounded tranches at their own coupons.
  const cashLimit = (1 - capexShare) / MIN_CASH_COVER;
  const interestLimit = 1 / MIN_INTEREST_COVER;
  const why = cashLimit < interestLimit
    ? `EBITDA less capital spending (${Math.round(capexShare * 100)}% of EBITDA) covering interest ${MIN_CASH_COVER} times`
    : `EBITDA covering interest ${MIN_INTEREST_COVER} times`;
  for (let total = LEVERAGE_CAP; total > 0; total -= 0.25) {
    const termLoan = Math.round(total * 8 / 3) / 4;
    const notes = total - termLoan;
    const pricing = debtPricing(total);
    const coupon = Math.round((baseRate + pricing.notesSpread) * 10000) / 10000;
    const interest = termLoan * (baseRate + pricing.termLoanSpread) + notes * coupon;
    if (interest > Math.min(interestLimit, cashLimit)) continue;
    if (total > maxTurns) continue;
    const limit = total === LEVERAGE_CAP ? `the ${LEVERAGE_CAP}x leverage cap` : total + 0.25 > maxTurns
      ? "the assumed minimum sponsor contribution of 10% of funded debt"
      : why;
    return {
      termLoan, notes,
      note: `Starting value: ${total.toFixed(2)}x EBITDA in all, limited by ${limit}, at about ${(interest / total * 100).toFixed(1)}% interest, the cost of ${pricing.grade}-type debt at that leverage.`,
    };
  }
  return { termLoan: 0, notes: 0, note: maxTurns < 0.25
    ? "No funded debt fits the purchase while reserving the assumed minimum sponsor contribution."
    : `No debt available after testing ${why}.` };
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
  "No share price is available from a market data source. The buyout is priced off an EBITDA multiple, the capital structure and beta use the industry's debt (none for a company holding more cash than debt), and the company is valued at its latest balance sheet date. Enter a price in the bar at the top to compare the results with it.";

/** The same note once the analyst has entered a price. */
export const ENTERED_PRICE_NOTE =
  "The share price was entered by hand; no market data source supplied one. The starting assumptions were set without it: the buyout opens priced off an EBITDA multiple, and the capital structure and beta use the industry's debt (none for a company holding more cash than debt).";

export interface DefaultOptions {
  /** Long-term investments count as cash. Default true; false for a managed care insurer, whose investments back its reserves. */
  investmentsAsCash?: boolean;
  /** How the operating defaults read the history: a commodity company, no upward reversion, a pandemic-hit base. */
  operating?: Pick<SharedDefaultOptions, "commodity" | "noUpwardReversion" | "semiconductorCycle" | "prePandemic" | "restatedFrom">;
}

export function defaultInputs(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  reference: CostOfCapitalReference,
  options: DefaultOptions = {},
): DefaultInputs {
  // Every starting value is set on adjusted EBITDA: one-off items out, and IFRS 16 rent back in.
  const ebitdaAdjustments = defaultEbitdaAdjustments(financials);
  const adjusted = adjustedFinancials(financials, ebitdaAdjustments);
  const usdPerUnit = ROUGH_USD[financials.currency.toUpperCase()] ?? null;
  // The classification tests read the history with every charge added back in full (classificationFinancials).
  const classification = classificationFinancials(financials);
  const { assumptions: shared, notes, fieldNotes } = generateSharedOperatingDefaults(adjusted, { usdPerUnit, ...(options.operating ?? {}), classification });
  if (!quote) {
    notes.push(NO_PRICE_NOTE);
  }
  investmentDefaults(adjusted, shared, notes, fieldNotes);
  const dcf = defaultDcfSettings(adjusted, quote, reference, shared);
  if (!dcf.normaliseTerminalYear) {
    notes.unshift("Net fixed assets or sales are unavailable. Terminal cash flow continues the final forecast year. Enter a supported replacement investment basis before normalizing.");
  }
  const investmentsAsCash = options.investmentsAsCash ?? true;
  const inputs: WorkspaceInputs = {
    shared,
    overrides: { dcf: {}, lbo: {} },
    dcf,
    deal: defaultDeal(adjusted, quote, reference, shared.projectionYears, { investmentsAsCash, otherClaims: otherClaimsOf({ dcf }) }),
    activeCase: "base",
    sharePrice: null,
    peers: startingPeers(financials.symbol).tickers,
    peerPrices: {},
    deals: [],
    investmentsAsCash,
    ebitdaAdjustments,
    ebitdaBeforeStockComp: false,
  };
  inputs.deal = sizeForForecast(adjusted, inputs);
  // A consolidated captive's DCF takes its finance arm's EBITDA out of every projected year: the margin notes, written on
  // the consolidated cost assumptions, are given the margins the default DCF itself projects (captiveMarginNotes).
  if (dcf.financeArm) {
    const { historicals } = dcfHistoricalsFor(adjusted, quote, inputs);
    const assumptions = dcfAssumptionsFor(inputs, historicals, "base");
    const arm = financeArmDcf(inputs.dcf, historicals, assumptions);
    if (arm) captiveMarginNotes(notes, fieldNotes, calculateDCF(historicals, assumptions), arm);
  }
  return { inputs, notes, fieldNotes };
}

/** "Margins start at" → "margins start at"; a name such as "FY2022" or "EBITDA" keeps its capitals. */
const lowerFirstWord = (text: string): string => text.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());

/**
 * A consolidated captive's margin notes, as its DCF uses them. The operating defaults write them on the consolidated cost
 * assumptions; the DCF takes the finance arm's EBITDA out of every projected year (withFinanceArm), so the margins it
 * projects are lower by the arm's share of revenue. The first margin note opens with the default DCF's own margins, read
 * from its base-case projection, and says the arm is taken out; every margin note then gives its figures as the
 * consolidated company's. Every one of these margins divides by consolidated revenue, the arm's included, so none is the
 * industrial business's own margin. "Default": an analyst may edit the assumptions in use, and the note stays true of
 * the starting ones. Rewritten in place, in the notes and the field notes alike.
 */
export function captiveMarginNotes(notes: string[], fieldNotes: FieldNote[], dcf: DCFOutput, arm: FinanceArmDcf): void {
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  const years = dcf.projectedFinancials;
  const first = years[0] ? pct(years[0].ebitdaMargin) : null;
  const path = first === null ? null
    : years.every((year) => pct(year.ebitdaMargin) === first) ? `is ${first} in every year`
    : `runs from ${first} in year one to ${pct(years.at(-1)!.ebitdaMargin)} in the final year`;
  const margin = path ? `The default DCF's EBITDA margin ${path}, measured against consolidated revenue. ` : "";
  const lead = `${margin}The default DCF estimates industrial cash flow by removing ${possessive(arm.arm)} EBITDA (${pct(arm.ebitdaShare)} of consolidated revenue) and D&A from each projected year. Capital spending and working capital use consolidated ratios.`;
  const margins = fieldNotes.filter((note) => note.field === "margins");
  if (!margins.length) {
    notes.push(lead);
    fieldNotes.push({ field: "margins", message: lead });
    return;
  }
  margins.forEach((note, i) => {
    const message = `${i === 0 ? `${lead} ` : ""}For the consolidated company, ${lowerFirstWord(note.message)}`;
    const at = notes.indexOf(note.message);
    if (at >= 0) notes[at] = message;
    fieldNotes[fieldNotes.indexOf(note)] = { ...note, message };
  });
}

/** Test only the initial base case. Do not resize on edits or refinance a
 * downside case into a more flattering capital structure. LTM sizing and
 * minimum sponsor equity impose the upper bound before this test. */
function sizeForForecast(f: HistoricalFinancials, inputs: WorkspaceInputs): LboDeal {
  const initial = inputs.deal;
  const turns = initial.tranches.reduce((n, t) => n + t.multipleOfEbitda, 0);
  if (turns <= 0 || isConsolidatedCaptive(f.symbol)) return initial;
  const { operating, exit } = lboInputsFor(inputs, "base");
  const other = otherClaimsOf(inputs);
  const baseRate = initial.baseRateForecast[0]!;
  let firstFailure = "";
  for (let total = turns; total >= 0; total -= 0.25) {
    const termLoan = Math.round(total * 8 / 3) / 4;
    const pricing = debtPricing(total);
    const candidate = total === turns ? initial : {
      ...initial,
      tranches: initial.tranches.map(t => {
        if (t.type === "TLB") return { ...t, multipleOfEbitda: termLoan, spread: pricing.termLoanSpread };
        if (t.type === "seniorUnsecured") return { ...t, multipleOfEbitda: total - termLoan,
          fixedRate: Math.round((baseRate + pricing.notesSpread) * 10000) / 10000 };
        return t;
      }),
    };
    let failure = "";
    try {
      const transaction = transactionFor(candidate, f, inputs.investmentsAsCash, other);
      const run = calculateLBOCore(f, transaction, operating, exit);
      if (!run.diagnostics.circularity.converged) failure = "interest did not converge";
      for (const year of run.cashFlowWaterfall.years.slice(0, exit.exitYear)) {
        const interest = year.lessCashInterest;
        if (failure) break;
        if (year.liquidityShortfall > 1) failure = "a funding shortfall";
        else if (year.endingCashBalance + 1 < initial.minimumCash) failure = "cash below the reserve";
        else if (interest > 1 && year.ebitda < MIN_INTEREST_COVER * interest) failure = "interest cover below 2×";
        else if (interest > 1 && year.ebitda - year.lessCapex < MIN_CASH_COVER * interest) failure = "interest cover after capex below 1.5×";
        if (failure) failure += " in year " + year.year;
      }
    } catch {
      failure = "a financing schedule that could not be calculated";
    }
    if (!failure && total === turns) return initial;
    firstFailure ||= failure;
    if (!failure || total === 0) {
      const limit = total > 0 ? "The revised structure passes each base year through exit."
        : "No funded borrowing passes in quarter-turn steps. The revolver remains available. Review funding needs and any equity cures separately.";
      return { ...candidate, sizingNote: "Starting debt reduced from " + turns.toFixed(2) + "× to " + total.toFixed(2)
        + "× EBITDA. The original financing produced " + firstFailure + ". " + limit };
    }
  }
  return initial;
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
    costOfEquityFloorSpread: settings.costOfEquityFloorSpread ?? COST_OF_EQUITY_FLOOR_SPREAD,
    equityWeight: settings.equityWeight,
    debtWeight: settings.debtWeight,
    ...(settings.waccOverride !== null ? { waccOverride: settings.waccOverride } : {}),
    terminalGrowthRate: settings.terminalGrowthRate,
    exitMultiple: settings.exitMultiple,
    terminalValueMethod: settings.terminalValueMethod,
    blendWeight: settings.blendWeight,
    normaliseTerminalYear: settings.normaliseTerminalYear,
    terminalFixedAssetPercent: settings.terminalFixedAssetPercent,
    terminalAmortizationShare: settings.terminalAmortizationShare ?? 0,
    stubFraction: settings.stubFraction,
    // Long-term investments count as cash, or are left in the business.
    netDebt: settings.netDebt - (inputs.investmentsAsCash ? settings.otherAdjustments : 0),
    minorityInterest: settings.minorityInterest,
    preferredEquity: settings.preferredEquity,
    otherAdjustments: bridgeAdjustments(settings),
    dilutedShares: settings.dilutedShares,
  };
  const { assumptions } = operatingFor(inputs, "dcf", valuationCase);
  const applied = applySharedToDcf(assumptions, base, projectionBaseRevenue(historicals));
  const arm = financeArmDcf(settings, historicals, applied);
  return arm ? withFinanceArm(applied, arm, projectionBaseRevenue(historicals)) : applied;
}

/** A consolidated captive's finance arm in its DCF: what comes out of each projected year, and its value in the bridge, in $ millions. */
export interface FinanceArmDcf {
  arm: string;
  /** The arm's EBITDA and D&A over the last twelve months, and each as a share of the revenue the projection grows from. */
  ebitda: number;
  da: number;
  ebitdaShare: number;
  daShare: number;
  /** Its book equity, the price to book it is taken at, and the two multiplied. */
  equity: number;
  multiple: number;
  value: number;
  ebitdaBasis: string;
  basis: string;
}

/**
 * The finance arm of a consolidated captive (DcfSettings.financeArm), from the lens's saved figures and functions: its
 * EBITDA and D&A, and its book equity at the justified price to book, at the cost of equity the DCF's build-up gives (a
 * WACC set by hand leaves it) and the DCF's terminal growth. Null for any other company.
 */
export function financeArmDcf(settings: DcfSettings, historicals: DcfHistoricals, assumptions: DCFAssumptions): FinanceArmDcf | null {
  const figures = settings.financeArm ? captiveFiguresFor(settings.financeArm.ticker) : null;
  const base = projectionBaseRevenue(historicals);
  if (!figures || !(base > 0)) return null;
  const { ebitda, da } = armContribution(figures);
  const costOfEquity = buildWACC({ ...assumptions, waccOverride: undefined }).costOfEquity;
  const bridge = armInBridge(figures, costOfEquity, assumptions.terminalGrowthRate, settings.financeArm!.bookMultiple);
  const words = captiveDcf(figures, { cash: 0, shortTermInvestments: null, date: null }).ebitdaBasis;
  return {
    arm: figures.arm.short,
    ebitda: ebitda / MILLION,
    da: da / MILLION,
    ebitdaShare: ebitda / MILLION / base,
    daShare: da / MILLION / base,
    equity: bridge.equity / MILLION,
    multiple: bridge.multiple,
    value: bridge.value / MILLION,
    ebitdaBasis: words,
    basis: bridge.basis,
  };
}

/** The DCF's assumptions with the finance arm's EBITDA and D&A out of each year, and the arm added in the bridge. */
function withFinanceArm(assumptions: DCFAssumptions, arm: FinanceArmDcf, baseRevenue: number): DCFAssumptions {
  let revenue = baseRevenue;
  const revenues = assumptions.revenueGrowthRates.map((growth) => (revenue *= 1 + growth));
  const otherPercent = assumptions.otherExpensesPercent ?? revenues.map((value, i) => (value !== 0 ? (assumptions.otherExpenses[i] ?? 0) / value : 0));
  return {
    ...assumptions,
    otherExpensesPercent: otherPercent.map((share) => share + arm.ebitdaShare),
    otherExpenses: revenues.map((value, i) => value * ((otherPercent[i] ?? 0) + arm.ebitdaShare)),
    daPercent: assumptions.daPercent.map((share) => Math.max(share - arm.daShare, 0)),
    otherAdjustments: assumptions.otherAdjustments + arm.value,
  };
}

/** Equity-method stakes, less the pension deficit and, when taken, the lease liabilities: in $ millions. */
export function bridgeAdjustments(settings: DcfSettings): number {
  return settings.equityInvestments + finite(settings.strategicInvestments) - settings.pensionDeficit - (settings.includeLeases ? settings.leaseLiabilities : 0);
}

const SENIOR_TYPES: readonly DebtTrancheType[] = ["revolver", "TLA", "TLB", "seniorSecured"];
export const isSenior = (type: DebtTrancheType): boolean => SENIOR_TYPES.includes(type);

/** Enterprise value the deal implies at entry, in dollars. */
export function entryEnterpriseValue(deal: LboDeal, entry: EntryFigures): number {
  if (deal.entryMode === "premium" && deal.sharePrice !== null) {
    return deal.sharePrice * (1 + deal.premiumPct) * entry.dilutedShares + entry.netDebt + entry.otherClaims;
  }
  return deal.entryMultiple * entry.ltmEbitda;
}

/** The price a buyer's share count is taken at: options are valued at the offer. */
export const offerPrice = (deal: LboDeal): number | null =>
  deal.sharePrice !== null ? deal.sharePrice * (1 + (deal.entryMode === "premium" ? deal.premiumPct : 0)) : null;

export function transactionFor(
  deal: LboDeal,
  financials: HistoricalFinancials,
  investmentsAsCash = true,
  otherClaims = 0,
): TransactionStructure {
  const entry = entryFigures(financials, { price: offerPrice(deal), investmentsAsCash, otherClaims });
  const ebitda = Math.max(entry.ltmEbitda, 0);
  const enterpriseValue = entryEnterpriseValue(deal, entry);
  // Minorities, preferred stock and the pension deficit stay in place: the buyer pays for the common equity.
  const equityPurchasePrice = enterpriseValue - entry.netDebt - entry.otherClaims;
  const debtRaised = deal.tranches.reduce((acc, t) => acc + t.multipleOfEbitda * ebitda, 0);
  const advisoryFees = enterpriseValue * deal.feesPct;
  const financingFees = debtRaised * (deal.financingFeesPct ?? 0);
  const fees = advisoryFees + financingFees;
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
      otherClaims: entry.otherClaims,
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
        { name: "Transaction fees", amount: advisoryFees },
        ...(financingFees > 0 ? [{ name: "Financing fees", amount: financingFees }] : []),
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
    interestDeductionCap: deal.interestDeductionCap ?? null,
    claimsPayout: Math.max(inputs.dcf.minorityProfit ?? 0, 0) * MILLION,
  };
  return {
    operating: applySharedToLbo(assumptions, template),
    exit: {
      exitYear: Math.min(Math.max(deal.exitYear, 1), years),
      exitMultiple: Math.max(deal.exitMultiple + CASE_EXIT_MULTIPLE_STEP[valuationCase], 1),
      exitCostsPct: deal.exitCostsPct,
      mgmtDilutionPct: deal.managementDilutionPct,
      dividendRecaps: new Array<number>(years).fill(0),
      otherClaims: otherClaimsOf(inputs),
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

/**
 * The largest enterprise value, in US dollars, a sponsor range is shown for.
 * The biggest buyouts agreed so far have been around $55 billion; well beyond
 * that no group of funds and lenders could write the cheques, so a sponsor's
 * price says nothing about the company's value.
 */
export const LARGEST_BUYOUT_USD = 75e9;

/** Rough US dollars per unit of each reporting currency, enough to judge size and no more. */
const ROUGH_USD: Record<string, number> = { USD: 1, EUR: 1.1, GBP: 1.3, CHF: 1.15, CAD: 0.72, AUD: 0.66, JPY: 0.0067 };

/** Too large for a buyout: the reason no sponsor range is shown, or null. */
export function tooLargeForBuyout(financials: HistoricalFinancials, deal: LboDeal, investmentsAsCash = true, otherClaims = 0): string | null {
  const entry = entryFigures(financials, { price: offerPrice(deal), investmentsAsCash, otherClaims });
  const usdPerUnit = ROUGH_USD[financials.currency.toUpperCase()];
  if (usdPerUnit === undefined || !(entry.ltmEbitda > 0)) return null;
  const enterpriseValueUsd = entryEnterpriseValue(deal, entry) * usdPerUnit;
  if (enterpriseValueUsd <= LARGEST_BUYOUT_USD) return null;
  return `At about $${Math.round(enterpriseValueUsd / 1e9).toLocaleString("en-US")} billion of enterprise value on these terms, this would be far larger than any buyout done so far (the largest have been around $55 billion), so what a sponsor could pay is for reference only and is not weighed with the other methods.`;
}

export interface SponsorPrice {
  /** Value per share at which the buyout earns the demanding return: the least a sponsor would stretch to. */
  atDemandingReturn: number | null;
  /** Value per share at which the buyout earns the minimum return: the most a sponsor could pay. */
  atMinimumReturn: number | null;
  /** A lower hurdle may be attainable on its own. */
  demandingReason?: string | null;
  /** Why there is no range, in plain words. */
  reason: string | null;
  /** Set when the company is too large for any sponsor: the range is then for reference only, and says why. */
  tooLarge: string | null;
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
  const none = (reason: string): SponsorPrice => ({ atDemandingReturn: null, atMinimumReturn: null, reason, tooLarge: null });
  if (isConsolidatedCaptive(financials.symbol)) return none(CAPTIVE_LBO_REASON);
  const entry = entryFigures(financials, entryOptions(inputs, inputs.deal.sharePrice));
  if (!(entry.ltmEbitda > 0)) return none("EBITDA is not positive, so a buyout cannot be sized.");
  if (!(entry.dilutedShares > 0)) return none("The diluted share count is not available, so no value per share can be stated.");
  const { deal } = inputs;
  const { operating, exit } = lboInputsFor(inputs, valuationCase);
  const debtRaised = deal.tranches.reduce((acc, t) => acc + t.multipleOfEbitda * entry.ltmEbitda, 0);
  // Search from the price at which the sponsor's cheque is a tenth of the debt raised, up to 80x EBITDA.
  const lowest = Math.max(
    ((debtRaised * (1 + MIN_SPONSOR_TO_DEBT / (1 - deal.managementRolloverPct) - (deal.financingFeesPct ?? 0)) - entry.cash + entry.otherClaims) / (1 + deal.feesPct)),
    entry.ltmEbitda,
    entry.netDebt + entry.otherClaims > 0 ? (entry.netDebt + entry.otherClaims) * 1.02 : 0,
  );
  const highest = entry.ltmEbitda * 80;

  const returnAt = (enterpriseValue: number): number | null => {
    try {
      const priced: LboDeal = { ...deal, entryMode: "multiple", entryMultiple: enterpriseValue / entry.ltmEbitda };
      return calculateLBOCore(financials, transactionFor(priced, financials, inputs.investmentsAsCash, entry.otherClaims), operating, exit).returns.grossIrr;
    } catch {
      return null;
    }
  };
  const perShare = (enterpriseValue: number | null): number | null =>
    enterpriseValue === null ? null : (enterpriseValue - entry.netDebt - entry.otherClaims) / entry.dilutedShares;

  const demanding = solveAbilityToPay({ returnAt, targetReturn: SPONSOR_RETURN_BAND.demanding, low: lowest, high: highest });
  const minimum = solveAbilityToPay({ returnAt, targetReturn: SPONSOR_RETURN_BAND.minimum, low: lowest, high: highest });
  if (minimum.value === null) return none(minimum.reason ?? "The buyout does not reach the target return.");
  return {
    atDemandingReturn: perShare(demanding.value),
    demandingReason: demanding.reason === null ? null : `No ${SPONSOR_RETURN_BAND.demanding * 100}% price on these financing terms. ${demanding.reason}`,
    atMinimumReturn: perShare(minimum.value),
    reason: null,
    tooLarge: tooLargeForBuyout(financials, inputs.deal, inputs.investmentsAsCash, entry.otherClaims),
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
  const entry = entryFigures(financials, entryOptions(inputs, inputs.deal.sharePrice));
  if (!(entry.ltmEbitda > 0)) return [];
  const { operating, exit } = lboInputsFor(inputs, valuationCase);
  const steps = [-1, -0.5, 0, 0.5, 1];
  const cells: { entryMultiple: number; exitMultiple: number; irr: number | null }[] = [];
  for (const entryStep of steps) {
    const entryMultiple = entryMultipleInUse + entryStep;
    // At the entry in use the deal is priced exactly as it is; elsewhere at the multiple.
    const priced: LboDeal = entryStep === 0 ? inputs.deal : { ...inputs.deal, entryMode: "multiple", entryMultiple };
    const transaction = transactionFor(priced, financials, inputs.investmentsAsCash, entry.otherClaims);
    for (const exitStep of steps) {
      const exitMultiple = exit.exitMultiple + exitStep;
      let irr: number | null = null;
      try {
        if (transaction.equityContribution > 0) {
          irr = calculateLBOCore(financials, transaction, operating, { ...exit, exitMultiple }).returns.grossIrr;
        }
      } catch {
        irr = null;
      }
      cells.push({ entryMultiple, exitMultiple, irr });
    }
  }
  return cells;
}

// ── The DCF's range ─────────────────────────────────────────────────────────

/** Whether the DCF's range moves the exit multiple (the case is priced on one) rather than terminal growth. */
const rangeOnMultiple = (output: DCFOutput): boolean =>
  output.terminalValue.method === "exitMultiple" || output.terminalValue.perpetuityGrowthTV === null;

/** What the DCF's bar on the football field moves, for its label. */
export function dcfRangeBasis(output: DCFOutput, caseLabel = "Base case"): string {
  return rangeOnMultiple(output) ? `${caseLabel}, WACC ±0.5% and the exit multiple ±1×` : `${caseLabel}, WACC and terminal growth each ±0.5%`;
}

/** How far either side of the base case the football field's DCF bar reaches, in WACC and in terminal growth. */
export const DCF_RANGE_STEP = 0.005;

/**
 * The DCF's range as bankers draw it: the base case at WACC half a point either side and terminal
 * growth half a point either side, read from the base case's own sensitivity grid. Null when the grid
 * has no finite value near its centre.
 */
export function dcfRange(output: DCFOutput): { low: number; high: number } | null {
  // The grid is built in half-point steps around the base case, so its centre and the cells beside it are the range.
  // The grid of the method that priced the case: on an exit multiple, or when the perpetuity could not be priced (WACC
  // at or below growth) and the exit multiple stood in for it, WACC against the multiple; growth would move nothing.
  const grid = rangeOnMultiple(output) ? output.sensitivityWACCvsExitMultiple : output.sensitivityWACCvsTerminalGrowth;
  const around = (length: number): number[] => {
    const centre = Math.floor(length / 2);
    return [centre - 1, centre, centre + 1].filter((i) => i >= 0 && i < length);
  };
  const cells = around(grid.rowValues.length)
    .flatMap((r) => around(grid.colValues.length).map((c) => grid.matrix[r]?.[c]))
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (cells.length === 0) return null;
  return { low: Math.min(...cells), high: Math.max(...cells) };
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
  /** A consolidated captive's finance arm, as the DCF takes it out of the cash flows and adds it in the bridge (base case). */
  financeArm?: FinanceArmDcf | null;
}

const forEachCase = <T>(build: (valuationCase: ValuationCase) => T): Record<ValuationCase, T> =>
  Object.fromEntries(VALUATION_CASES.map((c) => [c, build(c)])) as Record<ValuationCase, T>;

/** The DCF engine's view of the history, as `evaluate` reads it. */
function dcfHistoricalsFor(financials: HistoricalFinancials, quote: MarketQuote | null, inputs: WorkspaceInputs): ReturnType<typeof toDcfHistoricals> {
  const entry = entryFigures(financials, entryOptions(inputs, quote?.price ?? null));
  const marketValue = quote ? quote.price * entry.dilutedShares : null;
  return toDcfHistoricals(financials, {
    price: quote?.price ?? 0,
    marketCap: quote?.marketCap ?? marketValue,
    enterpriseValue: marketValue !== null ? marketValue + entry.netDebt : null,
  });
}

/** The base case DCF alone, on statements already adjusted: for choosing a lens without running every model. */
export function baseCaseDcf(financials: HistoricalFinancials, quote: MarketQuote | null, inputs: WorkspaceInputs): DCFOutput {
  const { historicals } = dcfHistoricalsFor(financials, quote, inputs);
  return calculateDCF(historicals, dcfAssumptionsFor(inputs, historicals, "base"));
}

export function evaluate(
  financials: HistoricalFinancials,
  quote: MarketQuote | null,
  inputs: WorkspaceInputs,
): WorkspaceResults {
  const { historicals, warnings } = dcfHistoricalsFor(financials, quote, inputs);

  const dcfAssumptions = forEachCase((c) => dcfAssumptionsFor(inputs, historicals, c));
  const transaction = transactionFor(inputs.deal, financials, inputs.investmentsAsCash, otherClaimsOf(inputs));
  const lboInputs = forEachCase((c) => lboInputsFor(inputs, c));

  return {
    dcfHistoricals: historicals,
    dcfAssumptions,
    dcf: forEachCase((c) => calculateDCF(historicals, dcfAssumptions[c])),
    transaction,
    lboOperating: forEachCase((c) => lboInputs[c].operating),
    lbo: forEachCase((c): LboResult => {
      // A captive finance company's buyout is not modelled: its finance arm's debt cannot be refinanced on EBITDA.
      if (isConsolidatedCaptive(financials.symbol)) return { ok: false, error: CAPTIVE_LBO_REASON };
      if (!(transaction.equityContribution > 0)) {
        return { ok: false, error: "The deal leaves no positive sponsor contribution. Reduce funded debt or review the entry price." };
      }
      try {
        // The app shows the exit grid from the engine and builds its own entry grid (entryExitGrid), so the engine's
        // entry and growth grids are not built: fifty full runs a case saved on every edit.
        const output = calculateLBO(financials, transaction, lboInputs[c].operating, lboInputs[c].exit, { entryByExit: false, growthByMargin: false });
        const hold = output.cashFlowWaterfall.years.slice(0, output.exitAnalysis.exitYear);
        const firstBreach = hold.find((year) => year.endingCashBalance + 1 < inputs.deal.minimumCash);
        if (firstBreach) {
          output.diagnostics.warnings.push(`Cash falls below the early repayment reserve in year ${firstBreach.year}. The reserve limits voluntary debt payments. It does not guarantee a minimum cash balance.`);
        }
        const cover = output.creditMetrics.years[0]?.ebitdaLessCapexCoverage;
        if (cover != null && cover < MIN_CASH_COVER && output.sourcesAndUses.totalDebt > 0) {
          output.diagnostics.warnings.push(`Year 1 EBITDA less capital spending covers cash interest ${cover.toFixed(2)}×, below the ${MIN_CASH_COVER}× entry sizing assumption. Review forecast cash needs and leverage.`);
        }
        return { ok: true, output };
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
    // The cost of equity and terminal growth it reads are the same before and after the arm is taken out.
    financeArm: financeArmDcf(inputs.dcf, historicals, dcfAssumptions.base),
  };
}
