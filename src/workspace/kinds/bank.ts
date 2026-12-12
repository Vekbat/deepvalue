// =============================================================================
// THE BANK SPEC
// A bank, lender or broker-dealer is valued on its tangible common equity and
// the return it earns on it (runbook section 9, "Banks"): excess return on
// tangible book with a dividend discount beside it, P/TBV against ROTCE and
// P/E against peers, and the Capital tab's excess capital, buyback capacity
// and credit stress. The figures are read from the bank lines (data/sector/
// bank.ts); the arithmetic is the equity engine's (engines/equity). Pure.
// =============================================================================

import { rateRisk, type RateRisk } from "./rateRisk";
import type { CompanyFinancials, SourcedIncomeStatement, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import { amount, sectorOf, type SectorBlockOf, type SectorStatement } from "@/data/sector";
import {
  capitalAdded,
  capitalAgainstTarget,
  capitalTarget,
  chargeOffHistory,
  costOfEquityByTerminalReturn,
  creditStress,
  efficiencyRatio,
  impliedFlatReturn,
  median,
  multipleOnLine,
  payoutCapacity,
  peerRange,
  returnOnAverageBook,
  returnsOnAverageBook,
  startingReturn as startingReturnOf,
  stepsAround,
  valueExcessReturn,
  type CapitalPosition,
  type CapitalTarget,
  type ChargeOffHistory,
  type CreditStressCase,
  type ExcessReturnInputs,
  type ExcessReturnResult,
  type MultipleOnLine,
  type PayoutCapacity,
  type PeerPoint,
  type PeerRange,
  type ReturnOnBook,
  type StartingReturn,
  type ValueGrid,
} from "@/engines/equity";
import type { ValuationRange } from "@/engines/football/engine";
import type { Statistics } from "@/engines/shared/statistics";
import { CARD_BALANCES, STATED_CET1_REQUIREMENTS, STATED_DEFERRED_TAX, type StatedDeferredTax } from "@/data/mapping/sectorSupplements/bank";
import { figureSource } from "@/workspace/tables/statements";
import { costOfEquity as capm, ratioText } from "./shared";
import type { KindCheck, KindContext, KindDefaults, KindFilingFigure, KindHeadline, KindMemoFact, KindMultiple, KindShareFigures, KindSpec } from "./types";

// ── Families and the method each leads with ─────────────────────────────────

export type BankFamily = "moneyCentre" | "regional" | "custody" | "card" | "broker" | "mortgage";
export type BankHeadlineMethod = "excessReturn" | "priceEarnings" | "priceToTangibleBook";

export const FAMILY_LABEL: Record<BankFamily, string> = {
  moneyCentre: "Money-centre banks",
  regional: "Regional banks",
  custody: "Custody banks",
  card: "Card lenders",
  broker: "Investment banks and brokers",
  mortgage: "Mortgage lender",
};

/** Runbook section 5, "S2 Banks": the families for peers and defaults. */
const FAMILY_BY_TICKER: Record<string, BankFamily> = {
  JPM: "moneyCentre", BAC: "moneyCentre", C: "moneyCentre", WFC: "moneyCentre",
  USB: "regional", PNC: "regional", TFC: "regional", CFG: "regional", FITB: "regional", HBAN: "regional", KEY: "regional", MTB: "regional", RF: "regional",
  BNY: "custody", NTRS: "custody", STT: "custody",
  AXP: "card", COF: "card", SYF: "card",
  GS: "broker", MS: "broker", SCHW: "broker", RJF: "broker", IBKR: "broker", HOOD: "broker",
  RKT: "mortgage",
};

/** A company the runbook does not name (a new member, an upload) takes its family from its GICS sub-industry. */
const FAMILY_BY_GROUP: Record<string, BankFamily> = {
  "diversified banks": "moneyCentre",
  "regional banks": "regional",
  "asset management & custody banks": "custody",
  "consumer finance": "card",
  "investment banking & brokerage": "broker",
  "commercial & residential mortgage finance": "mortgage",
};

export function bankFamily(ticker: string, group: string | null): BankFamily {
  return FAMILY_BY_TICKER[ticker.toUpperCase()] ?? (group ? FAMILY_BY_GROUP[group.trim().toLowerCase()] : undefined) ?? "regional";
}

/**
 * Brokers and investment banks, and the card lenders (AXP, COF, SYF), lead with P/E against peers; RKT with P/TBV; every
 * other bank with the excess return. A card lender's credit cost is cyclical, so a ten-year fade from today's return
 * leans on the current charge-off rate: it is valued on earnings, with P/TBV on the peers' ROTCE line beside it.
 */
export function headlineMethodFor(ticker: string, family: BankFamily): BankHeadlineMethod {
  void ticker;
  if (family === "broker" || family === "card") return "priceEarnings";
  if (family === "mortgage") return "priceToTangibleBook";
  return "excessReturn";
}

/**
 * Companies with no like-for-like peer among the banks: American Express earns a 40%-plus ROTCE on a card network the
 * lenders it is compared with do not have, and the networks it resembles are not banks. Its P/E headline stays the
 * peers' median on its earnings, with this caveat beside it, and its own multiple and the gap shown (K10 fix 2).
 */
const NO_LIKE_FOR_LIKE_PEER = new Set(["AXP"]);

export const METHOD_LABEL: Record<BankHeadlineMethod, string> = {
  excessReturn: "excess return on tangible book",
  priceEarnings: "P/E against peers",
  priceToTangibleBook: "P/TBV against peers",
};

/** The first page's word or two for the method that leads: "Excess return", "P/E", "P/TBV". */
const SHORT_LABEL: Record<BankHeadlineMethod, string> = { excessReturn: "Excess return", priceEarnings: "P/E", priceToTangibleBook: "P/TBV" };
export const bankShortMethod = (method: string): string | undefined =>
  (Object.keys(METHOD_LABEL) as BankHeadlineMethod[]).map((k) => (METHOD_LABEL[k] === method ? SHORT_LABEL[k] : undefined)).find(Boolean);

// ── Settings ─────────────────────────────────────────────────────────────────

export interface BankSettings {
  family: BankFamily;
  headline: BankHeadlineMethod;
  costOfEquity: number;
  /** ROTCE in years 1 to holdYears. */
  startingReturn: number;
  /** ROTCE from fadeEndYear on. */
  terminalReturn: number;
  holdYears: number;
  fadeEndYear: number;
  /** Growth of tangible book (and risk-weighted assets) through the forecast, at a constant CET1 ratio. */
  growth: number;
  terminalGrowth: number;
  /** The CET1 ratio the payout holds; null where the bank files no CET1. */
  capitalTarget: number | null;
  /** Add CET1 above the target to the value (and take a shortfall off it). */
  addExcessCapital: boolean;
  /** Multiples of the five-year peak charge-off rate the credit stress shows. */
  stressMultiples: number[];
}

/** Runbook section 9: years 1 to 5 at the starting return, a straight fade to the terminal return by year 10. */
export const HOLD_YEARS = 5;
export const FADE_END_YEAR = 10;
/** The app's terminal growth (the DCF's default). */
export const TERMINAL_GROWTH = 0.025;
/** The terminal return is the cost of equity plus half the starting gap, at most this far above the cost of equity. */
export const TERMINAL_SPREAD_CAP = 0.05;
/**
 * The cap for a franchise whose return has held above it: where the lowest of the last three fiscal years' ROTCE is
 * above the cost of equity plus this, the cap rises to it (K10 fix 4). Set from the filed history alone, never the price.
 */
export const TERMINAL_SPREAD_CAP_HELD = 0.07;
export const TERMINAL_CAP_YEARS = 3;
export const STRESS_MULTIPLES = [1, 2, 3];
/** The starting return averages the latest twelve months with the median of this many fiscal years. */
export const STARTING_YEARS = 3;
/**
 * A fiscal year in which tangible common equity rose by more than this is an acquisition's (K10 fix 5): the bought
 * equity sits in the average for the year while its earnings are in for only part of it, so the year is left out of
 * the starting return's median. Goodwill with other intangibles must have risen by as much in the year: a rise in
 * tangible equity without it is a share issue or a recovery in unrealised losses (KeyCorp's 2024, Schwab's 2023 and
 * 2024), not an acquisition.
 */
export const ACQUISITION_GROWTH = 0.3;
/** Grid: the cost of equity a point either side, twice; the terminal return two points either side, twice. */
export const GRID_COST_STEP = 0.01;
export const GRID_RETURN_STEP = 0.02;
export const GRID_STEPS = 2;
/**
 * A bank's cost of equity is at least this (K10 fix 11): the app's premium on a regional bank's beta of about 1.0 gives
 * 9.3%, below the 10 to 11% bank desks use, and a bank's leverage and size argue for a floor above the app's 8%.
 */
export const BANK_COST_OF_EQUITY_FLOOR = 0.095;
/**
 * Brokers whose binding capital limit is leverage, not CET1 (K10 fix 3): Schwab and Raymond James are bank holding
 * companies held well above their CET1 requirement by the Tier 1 leverage ratio; Interactive Brokers and Robinhood are
 * broker-dealers under net capital rules. Their CET1 target is the 10% floor.
 */
const LEVERAGE_BINDS = new Set(["SCHW", "RJF", "IBKR", "HOOD"]);

/**
 * Companies whose earnings rest on fees, custody, brokerage or mortgage origination rather than a loan book: the credit
 * stress (net charge-offs at multiples of their peak) is not run for them, and the Capital tab says so. Their loans,
 * where they hold any, are mainly secured by securities or cash, or held for sale.
 */
export const NOT_A_LENDER = new Set(["BNY", "STT", "RJF", "HOOD", "IBKR", "RKT"]);
export const NOT_A_LENDER_NOTE =
  "Not a lender: no credit stress. Its earnings rest on fees, custody, brokerage or mortgage origination rather than a loan book, so net charge-offs are not stressed.";
/**
 * Companies whose tangible book, ROTCE and P/TBV are on one class of a wider ownership, and why they stay so: their
 * multiples of tangible book are shown labelled and kept out of the peers' P/TBV line and quartiles. Interactive Brokers:
 * IBG, Inc. (the Class A shares) owns about 26.3% of IBG LLC; Holdings owns the other 73.7% as a noncontrolling interest
 * (20,472m of equity with it at 31 December 2025, against 5,363m without). Total equity cannot stand in: IBG LLC is a
 * partnership not subject to U.S. federal income tax, so the noncontrolling interest's earnings are before the tax its
 * members pay and a return on the whole would set untaxed earnings against taxed peers'. 10-K filed 2026-02-27
 * (0001381197-26-000062), Item 1 and the structure section.
 */
export const CLASS_A_ONLY: Record<string, string> = {
  IBKR: "Class A only: not comparable. Interactive Brokers' tangible book, ROTCE and P/TBV are IBG, Inc.'s, the Class A shares' 26.3% of IBG LLC (5,363m of equity at 31 December 2025, against 20,472m with Holdings' 73.7%). The whole cannot stand in: IBG LLC is a partnership not subject to U.S. federal income tax, so Holdings' share of its earnings is before tax. Its P/TBV is kept out of the peers' line and quartiles; its P/E, on the Class A shares' taxed earnings, is comparable.",
};

/** Whether a company's tangible book multiples can sit with its peers' (the P/TBV line and quartiles). */
export const tangibleBookComparable = (ticker: string): boolean => !(ticker.toUpperCase() in CLASS_A_ONLY);

/** The peers' points for the line of P/TBV on ROTCE: those with both figures, a positive P/TBV, and a comparable tangible book. */
export function tangibleBookPoints(peers: { ticker: string; figures: Record<string, number | null> }[]): PeerPoint[] {
  return peers
    .filter((peer) => tangibleBookComparable(peer.ticker))
    .map((peer) => ({ ticker: peer.ticker, x: peer.figures.rotce ?? Number.NaN, y: peer.figures.priceToTangibleBook ?? Number.NaN }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y) && point.y > 0);
}

/** Fewer peers than this, and a quartile range says how many there are and the highest and lowest multiple. */
export const SMALL_PEER_SET = 7;

/** "Lower to upper quartile of N peers"; with fewer than SMALL_PEER_SET, the count, the highest and the lowest as well. */
export function peerQuartileBasis(stats: Statistics, decimals: number): string {
  const base = `Lower to upper quartile of ${stats.count} peers`;
  return stats.count < SMALL_PEER_SET ? `${base}; only ${stats.count} peers, high ${stats.max.toFixed(decimals)}x and low ${stats.min.toFixed(decimals)}x` : base;
}

/** Statutory federal rate, where the filings give no effective rate. */
const DEFAULT_TAX_RATE = 0.21;

/**
 * Notes on what a company's loans are, keyed by the label of the cited rule that reads them (sectorSupplements/bank.ts):
 * shown with the defaults wherever the latest loans carry that label.
 */
const LOANS_BASIS_NOTES: Record<string, string> = {
  [CARD_BALANCES]:
    "American Express's loans here are its card balances: card member loans, card member receivables (charge-card balances due in full each month) and other loans, before reserves. From 2026 its 10-Qs tag only the combined card balances, so the receivables are counted in every period to keep one series: 224,791m at 31 December 2025 (151,832m card member loans + 62,031m receivables + 10,928m other loans), against 162,760m for loans alone. Credit cost and charge-off rates on this base are lower than on loans alone.",
};

/** The note on the latest loans' basis, where a cited rule reads them on a basis of its own. */
function loansBasisNote(company: CompanyFinancials): string | null {
  const block = sectorOf(company.sector, "bank");
  const source = (block?.ltm ?? block?.annual.at(-1))?.loans?.source;
  if (source?.kind !== "reported" || !source.note) return null;
  return Object.entries(LOANS_BASIS_NOTES).find(([label]) => source.note!.endsWith(label))?.[1] ?? null;
}

// ── Figures read from the bank lines ─────────────────────────────────────────

type BankStatement = SectorStatement<"bank">;

export interface BankPeriodFigures {
  date: string;
  fiscalYear: number;
  label: string;
  netIncomeToCommon: number | null;
  commonEquity: number | null;
  tangibleCommonEquity: number | null;
  cet1Ratio: number | null;
  netChargeOffs: number | null;
  loans: number | null;
  /** Goodwill + other intangible assets at the period end, where either is filed. */
  goodwillAndIntangibles: number | null;
  cet1Capital: number | null;
  riskWeightedAssets: number | null;
}

export interface WithDeferredTax {
  /** The deferred tax liability on goodwill and intangibles at the latest date, and at the opening one where known. */
  deferredTax: number;
  openingDeferredTax: number | null;
  tangibleCommonEquity: number;
  rotce: number | null;
  /** Where the deferred tax comes from: its tag, or the 10-K's reconciliation with the company's words. */
  source: string;
  /** The company's own figures for the last year it states them, where it does (BNY). */
  stated: { asOf: string; tangibleCommonEquity: number | null; rotce: number | null } | null;
}

export interface BankFigures {
  /** The period the value starts from: the last twelve months where filed, else the last fiscal year. */
  latest: { date: string; label: string; isLtm: boolean };
  commonEquity: number | null;
  preferredStock: number | null;
  goodwill: number | null;
  intangibleAssets: number | null;
  tangibleCommonEquity: number | null;
  /** How tangible common equity was found: as filed, or the formula that derived it. */
  tangibleCommonEquityBasis: string | null;
  shares: number | null;
  dilutedShares: number | null;
  tangibleBookPerShare: number | null;
  bookPerShare: number | null;
  netIncomeToCommon: number | null;
  earningsPerShare: number | null;
  dividendsPerShare: number | null;
  /** Dividends at today's rate on today's shares. */
  dividends: number | null;
  /** ROTCE over the latest twelve months on average tangible common equity, and each fiscal year's. */
  rotce: ReturnOnBook;
  rotceYears: ReturnOnBook[];
  /** ROE on average common equity, latest twelve months. */
  roe: ReturnOnBook;
  starting: StartingReturn;
  /**
   * Tangible common equity and ROTCE with the deferred tax liability on goodwill and intangibles added back, as many banks'
   * own definitions do; shown beside the model's, which stays its basis. Null where the filings neither tag nor state it.
   */
  withDeferredTax: WithDeferredTax | null;
  /** The periods the returns are read on: each fiscal year, the latest and the one a year before it. */
  returnPeriods: { annual: BankPeriodFigures[]; latest: BankPeriodFigures; opening: BankPeriodFigures | null };
  /**
   * Fiscal years among the last three left out of the starting return's median because tangible common equity rose by
   * more than a third in them (an acquisition), with the rise; and whether that left too few years, so the latest stands alone.
   */
  startingExcluded: { fiscalYear: number; growth: number }[];
  startingLatestAlone: boolean;
  netInterestIncome: number | null;
  nonInterestIncome: number | null;
  nonInterestExpense: number | null;
  provision: number | null;
  efficiency: number | null;
  /** Provision over average loans, latest twelve months. */
  creditCost: number | null;
  /** Net interest income over average earning assets, where tagged. */
  netInterestMargin: number | null;
  loans: number | null;
  deposits: number | null;
  totalAssets: number | null;
  cet1Capital: number | null;
  riskWeightedAssets: number | null;
  cet1Ratio: number | null;
  requiredCet1Ratio: number | null;
  /** Where the requirement comes from: the filings' XBRL (the rule's tag), or the 10-K's words where only stated. */
  requiredCet1Source: string | null;
  /** Each fiscal year's CET1 ratio, oldest first. */
  cet1Years: { fiscalYear: number; ratio: number | null }[];
  chargeOffs: ChargeOffHistory;
  taxRate: number;
  taxRateBasis: string;
  periods: BankPeriodFigures[];
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const v = (value: SourcedValue | null | undefined): number | null => amount(value);
const positive = (value: number | null): number | null => (value !== null && value > 0 ? value : null);
const labelOf = (statement: { period: string; fiscalYear: number }): string => (statement.period === "LTM" ? "LTM" : `${statement.period} ${statement.fiscalYear}`);

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

/** Common equity: the line, else total equity less preferred from the base balance sheet at the same date. */
function commonEquityOf(statement: BankStatement, company: CompanyFinancials): number | null {
  const line = v(statement.commonEquity);
  if (line !== null) return line;
  const sheet = [...company.annual.balanceSheets, ...company.quarterly.balanceSheets, company.ltm.balanceSheet].find((s) => s && s.date === statement.date);
  const total = sheet ? v(sheet.totalStockholdersEquity) : null;
  if (total === null) return null;
  const preferred = v(statement.preferredStock) ?? (sheet ? v(sheet.preferredStock) : null) ?? 0;
  return total - preferred;
}

/** Tangible common equity: the line (filed, or derived by the mapping), else common equity − goodwill − other intangibles. */
function tangibleOf(statement: BankStatement, company: CompanyFinancials): { value: number | null; basis: string | null } {
  const line = statement.tangibleCommonEquity;
  if (line) return { value: line.value, basis: line.source.kind === "derived" ? line.source.formula : "As filed" };
  const common = commonEquityOf(statement, company);
  if (common === null) return { value: null, basis: null };
  return { value: common - (v(statement.goodwill) ?? 0) - (v(statement.intangibleAssets) ?? 0), basis: "Common equity − goodwill − other intangible assets" };
}

function periodFigures(statement: BankStatement, company: CompanyFinancials): BankPeriodFigures {
  const cet1 = v(statement.cet1Capital);
  const rwa = v(statement.riskWeightedAssets);
  return {
    date: statement.date,
    fiscalYear: statement.fiscalYear,
    label: labelOf(statement),
    netIncomeToCommon: v(statement.netIncomeToCommon),
    commonEquity: commonEquityOf(statement, company),
    tangibleCommonEquity: tangibleOf(statement, company).value,
    // Capital ÷ risk-weighted assets where both are filed: the filed ratio is rounded to a tenth of a point.
    cet1Ratio: cet1 !== null && rwa !== null && rwa > 0 ? cet1 / rwa : v(statement.cet1Ratio),
    netChargeOffs: v(statement.netChargeOffs),
    loans: v(statement.loans),
    goodwillAndIntangibles: statement.goodwill || statement.intangibleAssets ? (v(statement.goodwill) ?? 0) + (v(statement.intangibleAssets) ?? 0) : null,
    cet1Capital: cet1,
    riskWeightedAssets: rwa,
  };
}

/** The base income statement for the same period as the bank period, else the latest the base statements have. */
function baseIncomeAt(company: CompanyFinancials, date: string, isLtm: boolean): SourcedIncomeStatement | null {
  if (isLtm && company.ltm.incomeStatement?.date === date) return company.ltm.incomeStatement;
  return company.annual.incomeStatements.find((s) => s.date === date) ?? company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
}

/** The period a year before a date, among the fiscal years and quarters (within ten days). */
function yearEarlier(block: SectorBlockOf<"bank">, date: string): BankStatement | null {
  const target = new Date(Date.parse(date));
  target.setUTCFullYear(target.getUTCFullYear() - 1);
  const iso = target.toISOString().slice(0, 10);
  return [...block.annual, ...block.quarterly].find((s) => daysBetween(s.date, iso) <= 10) ?? null;
}

/**
 * The latest period's required CET1 ratio: the line where the filings tag it (a rule in sectorSupplements/bank.ts reads
 * it), else the requirement the 10-K states in words, quoted, where it applies at or before the period.
 */
function requirementOf(company: CompanyFinancials, latest: BankStatement): { requiredCet1Ratio: number | null; requiredCet1Source: string | null } {
  const line = latest.requiredCet1Ratio;
  if (line) {
    const source = line.source;
    const how =
      source.kind === "reported"
        ? // The tag names are long and unbroken: they sit in the figure's own source, not in the sentence.
          "tagged in its filings (select the CET1 requirement for its tags)"
        : source.kind === "derived"
          ? `from its filings (${source.formula})`
          : "from its filings";
    return { requiredCet1Ratio: line.value, requiredCet1Source: how };
  }
  const ticker = company.identity.ticker.toUpperCase();
  const stated = STATED_CET1_REQUIREMENTS.filter((r) => r.ticker === ticker && r.asOf <= latest.date).sort((a, b) => a.asOf.localeCompare(b.asOf)).at(-1);
  if (!stated) return { requiredCet1Ratio: null, requiredCet1Source: null };
  const { minimum, buffer, surcharge } = stated.parts;
  const parts = `${pct(minimum)} minimum + ${pct(buffer)} stress capital buffer${surcharge > 0 ? ` + ${pct(surcharge)} G-SIB surcharge` : ""}`;
  return {
    requiredCet1Ratio: stated.ratio,
    requiredCet1Source: `stated in its ${stated.form} filed ${stated.filed} (${stated.accession}), not tagged: ${parts}, at ${stated.asOf}; "${stated.quote}"`,
  };
}

/**
 * The deferred tax on goodwill and intangibles at a date: the period's own line (tagged, or carried from the annual
 * report), else the latest a 10-K states at or before the date (STATED_DEFERRED_TAX).
 */
function deferredTaxAt(ticker: string, statement: SectorStatement<"bank"> | null, annual: SectorStatement<"bank">[]): { value: number; source: string; stated: StatedDeferredTax | null } | null {
  if (!statement) return null;
  const line = v(statement.deferredTaxOnIntangibles);
  if (line !== null) {
    const how = statement.deferredTaxOnIntangibles!.source;
    return { value: line, source: how.kind === "reported" ? `tagged in its filings (${how.tag})` : how.kind === "derived" ? how.formula : "from its filings", stated: null };
  }
  // A quarter that does not tag it: the latest annual report's at or before the date.
  const year = annual.filter((y) => y.date <= statement.date && v(y.deferredTaxOnIntangibles) !== null).at(-1);
  if (year) return { value: v(year.deferredTaxOnIntangibles)!, source: `as at ${year.date}, from the annual report; the quarterly filing does not state it`, stated: null };
  const stated = STATED_DEFERRED_TAX.filter((r) => r.ticker === ticker && r.asOf <= statement.date).sort((a, b) => a.asOf.localeCompare(b.asOf)).at(-1);
  if (!stated) return null;
  return {
    value: stated.value,
    source: `stated in its ${stated.form} filed ${stated.filed} (${stated.accession}), not tagged, at ${stated.asOf}${stated.asOf === statement.date ? "" : ", the latest it states"}; "${stated.quote}"`,
    stated,
  };
}

/** The starting return, its history and the latest return, read on tangible equity held at the CET1 target. */
export interface ReturnsAtTarget {
  /** The latest twelve months' return on the average of opening and closing tangible equity held at the target. */
  rotce: ReturnOnBook;
  rotceYears: ReturnOnBook[];
  starting: StartingReturn;
  /** Whether the target changed the base: false where there is no target or no capital, so it is all TCE. */
  atTarget: boolean;
  /**
   * Whether every return the starting ROTCE and the cap read is on tangible equity held at the target. Only then is the
   * excess or shortfall added at face (bankDefaults, evaluateBank): the book valued and the return read on it share a basis.
   */
  onTarget: boolean;
  /** Returns the starting return or the cap reads on all TCE: no CET1 capital or risk-weighted assets at an end, or no positive equity at the target. */
  allTce: string[];
  /** Returns whose opening date files no CET1 capital: the closing date's capital added at face is taken off the opening TCE too. */
  closingOnly: string[];
  /**
   * The latest period's capital added at face, averaged over the year (negative for a shortfall), and its own after-tax
   * yield taken out of the earnings (added back for a shortfall's funding cost); null where the return is on all TCE.
   */
  excessYield: { averageAdded: number; afterTax: number } | null;
}

/** The excess's own yield, after tax: the risk-free rate the cost of equity uses × (1 − the statutory 21%). */
export const excessYieldRate = (riskFreeRate: number): number => riskFreeRate * (1 - DEFAULT_TAX_RATE);

/**
 * Tangible equity held at the CET1 target at a period end: TCE less the capital the value adds at face (capitalAdded:
 * an excess in full; a shortfall only as far as CET1 is below the requirement), so the return is read on the capital
 * that earns it and the excess is not counted twice. A shortfall raises the base. All TCE where capital is not filed.
 */
export function bookAtTarget(period: Pick<BankPeriodFigures, "tangibleCommonEquity" | "cet1Capital" | "riskWeightedAssets">, target: number | null, required: number | null): { book: number | null; atTarget: boolean } {
  const tce = period.tangibleCommonEquity;
  const cet1 = period.cet1Capital;
  const rwa = period.riskWeightedAssets;
  if (tce === null || target === null || cet1 === null || rwa === null || !(rwa > 0)) return { book: tce, atTarget: false };
  return { book: tce - capitalAdded(cet1 - target * rwa, cet1, rwa, required), atTarget: true };
}

/**
 * The returns the excess return starts from, on tangible equity held at the target where the excess or shortfall is
 * added at face (BankSettings.addExcessCapital): the latest twelve months, each fiscal year, and the starting return as
 * bankFigures builds it (the latest and the median of the last three years, less any acquisition year it left out).
 */
export function returnsAtTarget(figures: BankFigures, target: number | null, required: number | null, yieldRate = 0): ReturnsAtTarget {
  const { annual, latest, opening } = figures.returnPeriods;
  const allTce: string[] = [];
  const closingOnly: string[] = [];
  let atTarget = false;
  let excessYield: ReturnsAtTarget["excessYield"] = null;
  // The capital added at face earns its own yield, which is in the filed earnings: it comes out, so the excess is not
  // valued twice (once at face, once in the return). A shortfall's funding cost is added back at the same rate.
  const onHeld = (closing: BankPeriodFigures, closingAdded: number, openingAdded: number | null, book: number | null, openingBook: number | null): ReturnOnBook => {
    const averageAdded = openingAdded === null ? closingAdded : (openingAdded + closingAdded) / 2;
    const afterTax = averageAdded * yieldRate;
    if (closing === latest) excessYield = { averageAdded, afterTax };
    const earnings = closing.netIncomeToCommon === null ? null : closing.netIncomeToCommon - afterTax;
    return returnOnAverageBook({ date: closing.date, fiscalYear: closing.fiscalYear, earnings, book }, openingBook);
  };
  // One return on one basis: at the target where both ends have CET1 capital and risk-weighted assets and the equity held
  // at the target is positive at both; otherwise on all TCE at both ends, and the period is named in the note.
  const returnOn = (closing: BankPeriodFigures, before: BankPeriodFigures | null): ReturnOnBook => {
    const period = { date: closing.date, fiscalYear: closing.fiscalYear, earnings: closing.netIncomeToCommon };
    const end = bookAtTarget(closing, target, required);
    const start = before ? bookAtTarget(before, target, required) : null;
    const usable = (b: { book: number | null; atTarget: boolean } | null) => b === null || (b.atTarget && b.book !== null && b.book > 0);
    if (target !== null && end.atTarget && usable(end) && usable(start)) {
      atTarget = true;
      const closingAdded = closing.tangibleCommonEquity! - end.book!;
      return onHeld(closing, closingAdded, before && start ? before.tangibleCommonEquity! - start.book! : null, end.book, start?.book ?? null);
    }
    // No capital filed at the opening end (a quarter whose 10-Q tags none): the closing date's capital added at face is
    // taken off the opening TCE too, so the base stays an average across the year.
    if (target !== null && end.atTarget && usable(end) && before && start !== null && !start.atTarget && before.tangibleCommonEquity !== null && closing.tangibleCommonEquity !== null) {
      const closingAdded = closing.tangibleCommonEquity - end.book!;
      const opening = before.tangibleCommonEquity - closingAdded;
      if (opening > 0) {
        atTarget = true;
        closingOnly.push(closing.label);
        return onHeld(closing, closingAdded, closingAdded, end.book, opening);
      }
    }
    if (target !== null && closing.tangibleCommonEquity !== null) allTce.push(closing.label);
    return returnOnAverageBook({ ...period, book: closing.tangibleCommonEquity }, before?.tangibleCommonEquity ?? null);
  };
  const rotceYears = annual.map((p, i) => returnOn(p, i > 0 ? annual[i - 1]! : null));
  const rotce = returnOn(latest, opening);
  const kept = rotceYears
    .filter((y) => y.returnOnBook !== null)
    .slice(-STARTING_YEARS)
    .filter((y) => !figures.startingExcluded.some((x) => x.fiscalYear === y.fiscalYear));
  const starting = startingReturnOf(rotce.returnOnBook, figures.startingLatestAlone ? [] : kept.map((y) => y.returnOnBook), STARTING_YEARS);
  // Only the periods the starting return and the cap read are named.
  const read = new Set([latest.label, ...rotceYears.slice(-STARTING_YEARS).map((y) => annual.find((p) => p.date === y.date)?.label ?? "")]);
  const allTceRead = [...new Set(allTce)].filter((label) => read.has(label));
  return {
    rotce,
    rotceYears,
    starting,
    atTarget,
    onTarget: atTarget && allTceRead.length === 0,
    allTce: allTceRead,
    closingOnly: [...new Set(closingOnly)].filter((label) => read.has(label)),
    excessYield: atTarget ? excessYield : null,
  };
}

export function bankFigures(company: CompanyFinancials): BankFigures | null {
  const block = sectorOf(company.sector, "bank");
  if (!block) return null;
  const latestStatement = block.ltm ?? block.annual.at(-1) ?? null;
  if (!latestStatement) return null;
  const isLtm = block.ltm !== null;
  const annual = block.annual.map((s) => periodFigures(s, company));
  const latest = periodFigures(latestStatement, company);
  const lastYear = block.annual.at(-1) ?? null;

  // Returns on average tangible common equity, and on average common equity.
  const rotceYears = returnsOnAverageBook(annual.map((p) => ({ date: p.date, fiscalYear: p.fiscalYear, earnings: p.netIncomeToCommon, book: p.tangibleCommonEquity })));
  const opening = isLtm ? yearEarlier(block, latestStatement.date) : (block.annual.at(-2) ?? null);
  const openingFigures = opening ? periodFigures(opening, company) : null;
  const rotce = returnOnAverageBook({ date: latest.date, fiscalYear: latest.fiscalYear, earnings: latest.netIncomeToCommon, book: latest.tangibleCommonEquity }, openingFigures?.tangibleCommonEquity ?? null);
  const roe = returnOnAverageBook({ date: latest.date, fiscalYear: latest.fiscalYear, earnings: latest.netIncomeToCommon, book: latest.commonEquity }, openingFigures?.commonEquity ?? null);
  // The starting return's fiscal years: the last three with a return, less any in which tangible common equity and
  // goodwill with intangibles both rose by more than ACQUISITION_GROWTH (an acquisition's equity, earning for part of the
  // year); fewer than two left, the latest alone.
  const rose = (opening: number | null | undefined, closing: number | null | undefined): number | null =>
    opening !== null && opening !== undefined && opening > 0 && closing !== null && closing !== undefined ? closing / opening - 1 : null;
  const measured = rotceYears.filter((y) => y.returnOnBook !== null).slice(-STARTING_YEARS);
  const startingExcluded = measured
    .map((y) => {
      const i = annual.findIndex((p) => p.fiscalYear === y.fiscalYear && p.date === y.date);
      const intangibles = i > 0 ? rose(annual[i - 1]!.goodwillAndIntangibles, annual[i]!.goodwillAndIntangibles) : null;
      return { fiscalYear: y.fiscalYear, growth: rose(y.openingBook, y.closingBook), intangibles };
    })
    .filter((y): y is { fiscalYear: number; growth: number; intangibles: number } => y.growth !== null && y.growth > ACQUISITION_GROWTH && y.intangibles !== null && y.intangibles > ACQUISITION_GROWTH)
    .map(({ fiscalYear, growth }) => ({ fiscalYear, growth }));
  const kept = measured.filter((y) => !startingExcluded.some((x) => x.fiscalYear === y.fiscalYear));
  const startingLatestAlone = startingExcluded.length > 0 && kept.length < 2 && rotce.returnOnBook !== null;
  const starting = startingReturnOf(rotce.returnOnBook, startingLatestAlone ? [] : kept.map((y) => y.returnOnBook), STARTING_YEARS);

  // The company's definition beside the model's: the deferred tax on goodwill and intangibles added back.
  const deferred = deferredTaxAt(company.identity.ticker.toUpperCase(), latestStatement, block.annual);
  const openingDeferred = deferredTaxAt(company.identity.ticker.toUpperCase(), opening, block.annual);
  let withDeferredTax: WithDeferredTax | null = null;
  if (deferred && rotce.closingBook !== null) {
    const closing = rotce.closingBook + deferred.value;
    const openingBook = rotce.basis === "average" && rotce.openingBook !== null && openingDeferred ? rotce.openingBook + openingDeferred.value : null;
    const average = openingBook !== null ? (openingBook + closing) / 2 : rotce.basis === "closing" ? closing : null;
    withDeferredTax = {
      deferredTax: deferred.value,
      openingDeferredTax: openingDeferred?.value ?? null,
      tangibleCommonEquity: closing,
      rotce: rotce.earnings !== null && average !== null && average > 0 ? rotce.earnings / average : null,
      source: deferred.source,
      stated: deferred.stated ? { asOf: deferred.stated.asOf, tangibleCommonEquity: deferred.stated.ownTangibleCommonEquity, rotce: deferred.stated.ownRotce } : null,
    };
  }

  const base = baseIncomeAt(company, latestStatement.date, isLtm);
  const sheet = company.ltm.balanceSheet?.date === latestStatement.date ? company.ltm.balanceSheet : (company.annual.balanceSheets.find((s) => s.date === latestStatement.date) ?? null);
  const shares = positive(v(latestStatement.sharesOutstanding) ?? (sheet ? v(sheet.sharesOutstanding) : null));
  const dilutedShares = positive((base ? v(base.weightedAverageSharesOutDiluted) : null) ?? shares);
  const tbv = tangibleOf(latestStatement, company);
  const dps = v(latestStatement.dividendsDeclaredPerShare) ?? (lastYear ? v(lastYear.dividendsDeclaredPerShare) : null);

  const pretax = base ? v(base.incomeBeforeTax) : null;
  const tax = base ? v(base.incomeTaxExpense) : null;
  const effective = pretax !== null && tax !== null && pretax > 0 ? tax / pretax : null;
  const taxUsable = effective !== null && effective >= 0 && effective <= 0.4;

  const loans = v(latestStatement.loans);
  const openingLoans = opening ? v(opening.loans) : null;
  const averageLoans = loans !== null ? (openingLoans !== null ? (loans + openingLoans) / 2 : loans) : null;
  const provision = v(latestStatement.provisionForCreditLosses);
  const nii = v(latestStatement.netInterestIncome);
  const earning = v(latestStatement.averageEarningAssets);

  return {
    latest: { date: latestStatement.date, label: labelOf(latestStatement), isLtm },
    commonEquity: latest.commonEquity,
    preferredStock: v(latestStatement.preferredStock),
    goodwill: v(latestStatement.goodwill),
    intangibleAssets: v(latestStatement.intangibleAssets),
    tangibleCommonEquity: tbv.value,
    tangibleCommonEquityBasis: tbv.basis,
    shares,
    dilutedShares,
    tangibleBookPerShare: tbv.value !== null && shares ? tbv.value / shares : null,
    bookPerShare: latest.commonEquity !== null && shares ? latest.commonEquity / shares : null,
    netIncomeToCommon: latest.netIncomeToCommon,
    earningsPerShare: latest.netIncomeToCommon !== null && dilutedShares ? latest.netIncomeToCommon / dilutedShares : null,
    dividendsPerShare: dps,
    dividends: dps !== null && shares ? dps * shares : null,
    rotce,
    rotceYears,
    roe,
    starting,
    withDeferredTax,
    returnPeriods: { annual, latest, opening: openingFigures },
    startingExcluded,
    startingLatestAlone,
    netInterestIncome: nii,
    nonInterestIncome: v(latestStatement.nonInterestIncome),
    nonInterestExpense: v(latestStatement.nonInterestExpense),
    provision,
    efficiency: efficiencyRatio(v(latestStatement.nonInterestExpense), nii, v(latestStatement.nonInterestIncome)),
    creditCost: provision !== null && averageLoans !== null && averageLoans > 0 ? provision / averageLoans : null,
    netInterestMargin: nii !== null && earning !== null && earning > 0 ? nii / earning : null,
    loans,
    deposits: v(latestStatement.deposits),
    totalAssets: sheet ? v(sheet.totalAssets) : null,
    cet1Capital: v(latestStatement.cet1Capital),
    riskWeightedAssets: v(latestStatement.riskWeightedAssets),
    cet1Ratio: latest.cet1Ratio,
    ...requirementOf(company, latestStatement),
    cet1Years: annual.map((p) => ({ fiscalYear: p.fiscalYear, ratio: p.cet1Ratio })),
    chargeOffs: chargeOffHistory(annual.map((p) => ({ fiscalYear: p.fiscalYear, netChargeOffs: p.netChargeOffs, loans: p.loans }))),
    taxRate: taxUsable ? effective! : DEFAULT_TAX_RATE,
    taxRateBasis: taxUsable && base ? `Effective rate, ${labelOf(base)}` : "No usable effective rate filed: the 21% federal rate",
    periods: annual,
  };
}

// ── Defaults ─────────────────────────────────────────────────────────────────

const pct = (value: number | null | undefined, digits = 1): string => (finite(value) ? `${(value * 100).toFixed(digits)}%` : "n/a");

export interface TerminalReturn {
  value: number;
  capped: boolean;
  /** Points above the cost of equity the cap allows: 5, or 7 where the last three fiscal years' ROTCE all held above that. */
  spreadCap: number;
  /** The last three fiscal years' ROTCE the cap was judged on (fewer where fewer are measured). */
  years: { fiscalYear: number; returnOnBook: number }[];
}

/**
 * Runbook section 9: the cost of equity plus half the gap to the starting return, at most five points above the cost of
 * equity; at most seven where the lowest of the last three fiscal years' ROTCE is above the cost of equity plus seven.
 */
export function terminalReturnFor(starting: number, costOfEquity: number, fiscalYears: Pick<ReturnOnBook, "fiscalYear" | "returnOnBook">[] = []): TerminalReturn {
  const years = fiscalYears
    .filter((y): y is { fiscalYear: number; returnOnBook: number } => finite(y.returnOnBook))
    .map((y) => ({ fiscalYear: y.fiscalYear, returnOnBook: y.returnOnBook }))
    .slice(-TERMINAL_CAP_YEARS);
  const held = years.length === TERMINAL_CAP_YEARS && Math.min(...years.map((y) => y.returnOnBook)) > costOfEquity + TERMINAL_SPREAD_CAP_HELD;
  const spreadCap = held ? TERMINAL_SPREAD_CAP_HELD : TERMINAL_SPREAD_CAP;
  const half = costOfEquity + 0.5 * (starting - costOfEquity);
  const cap = costOfEquity + spreadCap;
  return half > cap ? { value: cap, capped: true, spreadCap, years } : { value: half, capped: false, spreadCap, years };
}

/** The field note's sentence on the excess's own yield taken out of the earnings, with the figure. */
function excessYieldText(y: ReturnsAtTarget["excessYield"], riskFreeRate: number, period: string): string {
  if (!y || y.averageAdded === 0) return "";
  const terms = `${pct(riskFreeRate, 2)} risk-free (the rate the cost of equity uses) × (1 − ${pct(DEFAULT_TAX_RATE, 0)})`;
  return y.averageAdded > 0
    ? ` The excess's own yield is taken out of the earnings, so it is not counted twice: ${money(y.afterTax)} after tax over ${period} (${money(y.averageAdded)} average excess × ${terms}); each fiscal year's likewise.`
    : ` The shortfall's funding cost is added back to the earnings, as raising it would save that cost: ${money(-y.afterTax)} after tax over ${period} (${money(-y.averageAdded)} average shortfall × ${terms}); each fiscal year's likewise.`;
}

function bankDefaults(company: CompanyFinancials, quote: MarketQuote | null, context: KindContext): KindDefaults<BankSettings> {
  void quote; // Never tuned toward the price.
  const notes: string[] = [];
  const fieldNotes: Record<string, string> = {};
  /**
   * A note shown above the assumptions and beside the setting it explains. Where it has arithmetic behind it, the list
   * gives its point and the setting's own note (opened from the sources panel) the arithmetic as well.
   */
  const note = (key: keyof BankSettings | null, text: string, detail = ""): void => {
    notes.push(text);
    if (key) fieldNotes[key] = `${fieldNotes[key] ? `${fieldNotes[key]} ` : ""}${text}${detail}`;
  };
  const ticker = context.ticker || company.identity.ticker;
  const family = bankFamily(ticker, context.group);
  const headline = headlineMethodFor(ticker, family);
  const figures = bankFigures(company);
  const { riskFreeRate, equityRiskPremium, peerBeta, peerBetaBasis } = context.reference;

  const beta = peerBeta ?? 1;
  const capmCoe = capm(riskFreeRate, beta, equityRiskPremium);
  const bankFloor = capmCoe.value < BANK_COST_OF_EQUITY_FLOOR;
  const coe = bankFloor ? { value: BANK_COST_OF_EQUITY_FLOOR, bound: "floor" as const } : capmCoe;
  note(
    "costOfEquity",
    `Cost of equity ${pct(coe.value, 2)}: CAPM, ${pct(riskFreeRate, 2)} risk-free + ${beta.toFixed(2)} × ${pct(equityRiskPremium, 2)} premium, on ${peerBeta === null ? "an assumed market beta" : "the peers' levered beta"} (${peerBetaBasis})` +
      (bankFloor
        ? `, gives ${pct(riskFreeRate + beta * equityRiskPremium, 2)}; floor ${pct(BANK_COST_OF_EQUITY_FLOOR)}, applied: a policy assumption for bank leverage. Compare the unbounded CAPM case in Sensitivity.`
        : capmCoe.bound === "cap"
          ? "; held at the 14% cap."
          : "."),
  );

  const classA = CLASS_A_ONLY[ticker.toUpperCase()];
  if (classA) note(null, classA);

  // The CET1 target first: the excess or shortfall to it is added at face, so the returns are read on the tangible
  // equity held at it (returnsAtTarget).
  const leverageBinds = LEVERAGE_BINDS.has(ticker.toUpperCase());
  const capitalRule: CapitalTarget | null =
    figures && (figures.cet1Ratio !== null || figures.cet1Years.some((y) => y.ratio !== null))
      ? capitalTarget(figures.cet1Years.map((y) => y.ratio), figures.requiredCet1Ratio, { leverageBinds })
      : null;
  // A broker whose leverage ratio binds has no CET1 target: the floor is not its capital need, so nothing is added at face.
  const target: number | null = leverageBinds ? null : (capitalRule?.target ?? null);
  const yieldRate = excessYieldRate(riskFreeRate);
  const held = figures ? returnsAtTarget(figures, target, figures.requiredCet1Ratio, yieldRate) : null;
  // One basis for the book and the return: at the target only where every return read is (returnsAtTarget.onTarget).
  const onTarget = held !== null && held.onTarget;
  const startingFigures = onTarget ? held.starting : (figures?.starting ?? null);

  const starting = startingFigures?.value ?? null;
  const startingReturn = starting ?? coe.value;
  if (figures && startingFigures && starting !== null) {
    const latestText = figures.latest.isLtm
      ? `the last twelve months' ${pct(startingFigures.latest)}`
      : `${figures.latest.label}'s ${pct(startingFigures.latest)} (no quarter is filed after it, so the fiscal year stands for the last twelve months)`;
    const { latest, median: mid, years } = startingFigures;
    const yearsText = `the median of the last ${years} fiscal year${years === 1 ? "'s" : "s'"} ${pct(mid)}`;
    // A year whose tangible equity was not positive at both ends has no return to read (engines/equity/history.ts).
    const noYears = "no recent fiscal year has a return to read, as its tangible common equity was not positive at both ends";
    const excluded = figures.startingExcluded.map((x) => `${x.fiscalYear} (tangible common equity up ${pct(x.growth, 0)})`).join(", ");
    const acquisition = figures.startingLatestAlone
      ? `${latestText} alone: ${excluded} ${figures.startingExcluded.length === 1 ? "is" : "are"} left out as an acquisition's, which leaves fewer than two of the last ${STARTING_YEARS} fiscal years`
      : null;
    const basis = acquisition
      ? acquisition
      : latest !== null && mid !== null
        ? `the average of ${latestText} and ${yearsText}${excluded ? ` (${excluded} left out: tangible common equity rose by more than ${pct(ACQUISITION_GROWTH, 0)} with goodwill and intangibles, an acquisition's)` : ""}`
        : latest !== null
          ? `${latestText} alone (${noYears})`
          : `${yearsText} alone (no return for the latest period)`;
    // The list says what the start is and on which equity; the setting's note adds why that equity and the arithmetic.
    const base = onTarget
      ? `, on average tangible common equity held at the ${pct(target, 2)} CET1 target. On all tangible common equity it would be ${pct(figures.starting.value)} (the last twelve months' ${pct(figures.rotce.returnOnBook)}).`
      : held && held.allTce.length
        ? `, on average tangible common equity: the return for ${held.allTce.join(", ")} cannot be read on equity held at the ${pct(target, 2)} target (CET1 capital or risk-weighted assets are not filed, or the equity held at it is not positive), so every return and the book are on all of it and no excess is added at face.`
        : ", on average tangible common equity.";
    const detail = onTarget
      ? ` The capital above the target (or the shortfall to it) is added at face, so the return is read on the equity that earns it.${held.closingOnly.length ? ` For ${held.closingOnly.join(", ")} no CET1 capital is filed at the opening date, so the closing date's capital added at face is taken off the opening TCE too.` : ""}${excessYieldText(held.excessYield, riskFreeRate, figures.latest.isLtm ? "the last twelve months" : figures.latest.label)}`
      : "";
    note("startingReturn", `Starting ROTCE ${pct(startingReturn)}: ${basis}${base}${onTarget ? " Select the setting on the Excess return tab for the arithmetic." : ""}`, detail);
  } else {
    note("startingReturn", "No ROTCE can be measured from the filings: the starting return is set at the cost of equity, so the value is tangible book.");
  }
  const terminal = terminalReturnFor(startingReturn, coe.value, (onTarget ? held.rotceYears : figures?.rotceYears) ?? []);
  const capYears = terminal.years.length ? terminal.years.map((y) => `${y.fiscalYear} ${pct(y.returnOnBook)}`).join(", ") : "none measured";
  // Each year's ROTCE is named with its basis, as the memo and the overview read ROTCE on all tangible common equity.
  const yearsBasis = onTarget ? "on tangible equity held at the CET1 target" : "on all tangible common equity";
  const capRule =
    terminal.spreadCap === TERMINAL_SPREAD_CAP_HELD
      ? `the cost of equity plus ${Math.round(TERMINAL_SPREAD_CAP_HELD * 100)} points, as the lowest of the last ${TERMINAL_CAP_YEARS} fiscal years' ROTCE ${yearsBasis} (${capYears}) is above ${pct(coe.value + TERMINAL_SPREAD_CAP_HELD)}`
      : `the cost of equity plus ${Math.round(TERMINAL_SPREAD_CAP * 100)} points (plus ${Math.round(TERMINAL_SPREAD_CAP_HELD * 100)} only where the lowest of the last ${TERMINAL_CAP_YEARS} fiscal years' ROTCE is above ${pct(coe.value + TERMINAL_SPREAD_CAP_HELD)}; ${yearsBasis}, ${capYears})`;
  note(
    "terminalReturn",
    `Terminal ROTCE ${pct(terminal.value)}: the cost of equity plus half the gap to the starting return, ${terminal.capped ? "capped at" : "within the cap of"} ${capRule}.` +
      (terminal.spreadCap === TERMINAL_SPREAD_CAP_HELD ? " The wider cap is set by the record of the last three fiscal years alone, not by a view of the years ahead." : ""),
  );
  note("fadeEndYear", `ROTCE holds for years 1 to ${HOLD_YEARS} and fades in a straight line to the terminal return by year ${FADE_END_YEAR}; growth ${pct(TERMINAL_GROWTH)} throughout, the app's terminal growth.`);
  note(
    "growth",
    `Tangible book grows with risk-weighted assets at a constant CET1 ratio; earnings above what that growth needs are paid out as dividends and buybacks. ${onTarget ? "The return is earned on tangible equity held at the target; capital above it is valued once, at face." : "The return is earned on all tangible common equity; no capital is added at face."}`,
  );

  if (figures && capitalRule && leverageBinds) {
    const requirement = figures.requiredCet1Ratio !== null ? ` (${pct(figures.requiredCet1Ratio, 1)} is required, ${figures.requiredCet1Source})` : "";
    const own = capitalRule.ownAverage !== null ? ` Its own ${capitalRule.ratios.length}-year average CET1 ratio is ${pct(capitalRule.ownAverage, 2)}.` : "";
    note(
      "capitalTarget",
      `No CET1 target: ${ticker} is a broker whose binding capital limit is its leverage ratio, not CET1${requirement}. Leverage, not CET1, limits what it can pay out, so no excess is added at face and the return and the book are both on all tangible common equity.${own}`,
    );
  } else if (figures && capitalRule && target !== null) {
    const rule = capitalRule;
    const own = rule.ownAverage !== null ? ` Its own ${rule.ratios.length}-year average CET1 ratio, ${pct(rule.ownAverage, 2)}, is shown beside it, not used.` : "";
    const requirement = figures.requiredCet1Ratio !== null ? `the ${pct(figures.requiredCet1Ratio, 1)} the regulator requires, ${figures.requiredCet1Source}` : null;
    const text =
      rule.setBy === "required"
        ? `CET1 target ${pct(target, 2)}: ${requirement} plus a ${pct(rule.buffer, 1)} management buffer, never below ${pct(rule.floor, 0)}. A shortfall is taken off the value only as far as CET1 is below the requirement itself.`
        : requirement
          ? `CET1 target ${pct(target, 2)}, the floor: ${requirement}, plus a ${pct(rule.buffer, 1)} buffer, is below it. A shortfall is taken off the value only as far as CET1 is below the requirement itself.`
          : `CET1 target ${pct(target, 2)}, the floor: no required CET1 ratio is tagged or stated in the filings, so the requirement is not known and no shortfall is taken off the value.`;
    note("capitalTarget", `${text}${own}`);
  } else {
    note("capitalTarget", "No CET1 ratio is filed: there is no capital target, so no excess capital is added and tangible book is valued as it stands.");
  }
  const loansNote = loansBasisNote(company);
  if (loansNote) note(null, loansNote);
  if (headline !== "excessReturn") {
    note(
      "headline",
      headline === "priceEarnings"
        ? `${ticker} leads with P/E against its peers: ${family === "broker" ? "a broker's or investment bank's value rests on fee earnings more than on its book; the excess return is shown beside it" : "a card lender's credit cost is cyclical, so a ten-year fade from today's return would lean on the current charge-off rate; P/TBV on the peers' ROTCE line and the excess return are shown beside it"}.`
        : `${ticker} leads with P/TBV against its peers: a mortgage lender's earnings swing with origination volumes; the excess return is shown beside it.`,
    );
  }

  return {
    settings: {
      family,
      headline,
      costOfEquity: coe.value,
      startingReturn,
      terminalReturn: terminal.value,
      holdYears: HOLD_YEARS,
      fadeEndYear: FADE_END_YEAR,
      growth: TERMINAL_GROWTH,
      terminalGrowth: TERMINAL_GROWTH,
      capitalTarget: target,
      addExcessCapital: target !== null && onTarget,
      stressMultiples: [...STRESS_MULTIPLES],
    },
    notes,
    fieldNotes,
  };
}

// ── Comparables ──────────────────────────────────────────────────────────────

export const BANK_MULTIPLES: KindMultiple[] = [
  { id: "priceToTangibleBook", label: "P / TBV", unit: "x", lowerIsCheaper: true },
  { id: "priceEarnings", label: "P / E", unit: "x", lowerIsCheaper: true },
  { id: "priceToBook", label: "P / B", unit: "x", lowerIsCheaper: true },
  { id: "dividendYield", label: "Dividend yield", unit: "%", lowerIsCheaper: false },
];

/** A company's own comparables figures at a price; also the drivers the regression reads (ROTCE) and the first page's (ROE). */
export function figuresAtPrice(figures: BankFigures | null, price: number | null): Record<string, number | null> {
  const p = finite(price) && price > 0 ? price : null;
  const ratio = (top: number | null, bottom: number | null): number | null => (top !== null && bottom !== null && bottom > 0 ? top / bottom : null);
  return {
    priceToTangibleBook: p !== null && figures ? ratio(p, figures.tangibleBookPerShare) : null,
    priceEarnings: p !== null && figures ? ratio(p, figures.earningsPerShare) : null,
    priceToBook: p !== null && figures ? ratio(p, figures.bookPerShare) : null,
    dividendYield: p !== null && figures && figures.dividendsPerShare !== null ? figures.dividendsPerShare / p : null,
    rotce: figures?.rotce.returnOnBook ?? null,
    roe: figures?.roe.returnOnBook ?? null,
  };
}

// ── Results ──────────────────────────────────────────────────────────────────

export interface BankComps {
  /** The company's own figures at its price, keyed as the multiples. */
  own: Record<string, number | null>;
  peers: { ticker: string; name: string; figures: Record<string, number | null> }[];
  /** P/TBV on ROTCE across the peers, at the company's ROTCE; with the value per share it gives. */
  ptbvOnRotce: (MultipleOnLine & { perShare: { low: number; mid: number; high: number } | null }) | null;
  priceToTangibleBook: PeerRange | null;
  priceEarnings: PeerRange | null;
  priceToBook: PeerRange | null;
  dividendYield: { median: number | null; count: number };
}

export interface BankCapital {
  /** The rule's target from the filings (the settings may have been edited away from it). */
  rule: CapitalTarget | null;
  /** CET1 against the target in the settings. */
  position: CapitalPosition | null;
  /** Excess CET1 added to the value (zero where not added), in dollars and per share. */
  excessAdded: number;
  excessPerShare: number | null;
  payout: PayoutCapacity | null;
}

export interface BankStress {
  history: ChargeOffHistory;
  taxRate: number;
  taxRateBasis: string;
  cases: CreditStressCase[];
  /** Always false: the stress is shown beside the value, never in it. */
  changesValue: false;
  /** Why the stress could not be run, where it could not. */
  missing: string | null;
  /** False for a company whose earnings do not rest on a loan book (custody, brokerage, mortgage origination): no stress is run. */
  lender: boolean;
}

export interface BankResults {
  ticker: string;
  family: BankFamily;
  settings: BankSettings;
  figures: BankFigures | null;
  price: number | null;
  marketValue: number | null;
  inputs: ExcessReturnInputs | null;
  rateRisk: RateRisk;
  /** The excess return, with the dividend discount on the same forecast inside it. */
  excessReturn: ExcessReturnResult;
  /** Value per share by cost of equity (rows) and terminal ROTCE (columns). */
  grid: ValueGrid | null;
  /** The flat ROTCE at which the excess-return value equals the market value. */
  impliedRotce: number | null;
  capital: BankCapital;
  stress: BankStress;
  comps: BankComps;
  /** Bank deals' P/TBV and P/E applied to the company; empty until the bank deal library is built. */
  precedents: ReturnType<typeof bankPrecedents>;
  /**
   * fellBack: why the lead method could not be used and the excess return leads instead. caveat: what the reader must
   * know about the lead method's figure (a peer set with no like-for-like company).
   */
  headline: KindHeadline & { fellBack: string | null; caveat: string | null };
  notes: string[];
}

function evaluateBank(company: CompanyFinancials, quote: MarketQuote | null, settings: BankSettings, context: KindContext): BankResults {
  const notes: string[] = [];
  const ticker = context.ticker || company.identity.ticker;
  const figures = bankFigures(company);
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const shares = figures?.shares ?? null;
  const marketValue = price !== null && shares !== null ? price * shares : null;
  if (!figures) notes.push("The filings give no bank lines: nothing can be valued.");

  // Capital: CET1 against the target, and what is above it.
  const position = figures ? capitalAgainstTarget(figures.cet1Capital, figures.riskWeightedAssets, settings.capitalTarget) : null;
  const leverageBinds = LEVERAGE_BINDS.has(ticker.toUpperCase());
  const rule = figures && figures.cet1Years.some((y) => y.ratio !== null) ? capitalTarget(figures.cet1Years.map((y) => y.ratio), figures.requiredCet1Ratio, { leverageBinds }) : null;
  if (figures && settings.capitalTarget !== null && !position) notes.push("CET1 capital or risk-weighted assets are not filed: no excess capital is measured.");
  // Capital above the target is added in full; a shortfall is taken off only as far as CET1 is below the requirement. Only
  // where the returns can be read on equity held at that target, so the book valued and its return share a basis.
  const sameBasis = figures !== null && settings.capitalTarget !== null && returnsAtTarget(figures, settings.capitalTarget, figures.requiredCet1Ratio).onTarget;
  if (settings.addExcessCapital && position && !sameBasis) notes.push("The returns cannot be read on tangible equity held at this target, so no excess is added at face and the book is all tangible common equity.");
  const excessAdded = settings.addExcessCapital && position && sameBasis ? capitalAdded(position.excess, position.held, position.base, figures?.requiredCet1Ratio ?? null) : 0;

  // The excess return on tangible equity held at the target.
  const tce = figures?.tangibleCommonEquity ?? null;
  const inputs: ExcessReturnInputs | null =
    tce !== null
      ? {
          book: tce - excessAdded,
          excessCapital: excessAdded,
          shares,
          costOfEquity: settings.costOfEquity,
          startingReturn: settings.startingReturn,
          terminalReturn: settings.terminalReturn,
          holdYears: settings.holdYears,
          fadeEndYear: settings.fadeEndYear,
          growth: settings.growth,
          terminalGrowth: settings.terminalGrowth,
        }
      : null;
  const excessReturn: ExcessReturnResult = inputs ? valueExcessReturn(inputs) : { ok: false, reason: "No tangible common equity is filed to value on." };
  const grid = inputs
    ? costOfEquityByTerminalReturn(inputs, stepsAround(settings.costOfEquity, GRID_COST_STEP, GRID_STEPS), stepsAround(settings.terminalReturn, GRID_RETURN_STEP, GRID_STEPS))
    : null;
  const impliedRotce = inputs && marketValue !== null ? impliedFlatReturn(inputs, marketValue) : null;

  const first = excessReturn.ok ? excessReturn.years[0]! : null;
  const payout = figures && first ? payoutCapacity({ excess: position?.excess ?? 0, distributableNextYear: first.distributions, dividends: figures.dividends ?? 0, marketValue, price }) : null;
  const capital: BankCapital = { rule, position, excessAdded, excessPerShare: shares ? excessAdded / shares : null, payout };

  // Credit stress: shown beside the value, never in it.
  let missing: string | null = null;
  let cases: CreditStressCase[] = [];
  const lender = !NOT_A_LENDER.has(ticker.toUpperCase());
  if (!figures) missing = "No bank lines are filed.";
  else if (!lender) missing = NOT_A_LENDER_NOTE;
  else if (!figures.chargeOffs.peak) missing = "Net charge-offs or loans are not filed for any fiscal year.";
  else if (figures.loans === null || figures.netIncomeToCommon === null) missing = "Loans or net income to common are not filed for the latest period.";
  else {
    cases = creditStress({
      peakRate: figures.chargeOffs.peak.rate,
      loans: figures.loans,
      provision: figures.provision ?? 0,
      netIncomeToCommon: figures.netIncomeToCommon,
      taxRate: figures.taxRate,
      cet1Capital: figures.cet1Capital,
      riskWeightedAssets: figures.riskWeightedAssets,
      targetRatio: settings.capitalTarget,
      requiredRatio: figures.requiredCet1Ratio,
      multiples: settings.stressMultiples,
    });
  }
  const stress: BankStress = {
    history: figures?.chargeOffs ?? { rates: [], peak: null, years: 0 },
    taxRate: figures?.taxRate ?? DEFAULT_TAX_RATE,
    taxRateBasis: figures?.taxRateBasis ?? "",
    cases,
    changesValue: false,
    missing,
    lender,
  };

  const comps = bankComps(ticker, figures, price, context);
  const headline = headlineOf(ticker, settings, excessReturn, grid, comps, figures);
  const precedents = bankPrecedents(context.deals ?? [], figures);
  return { ticker, family: settings.family, settings, figures, price, marketValue, inputs, rateRisk: rateRisk(inputs, context.reference, BANK_COST_OF_EQUITY_FLOOR), excessReturn, grid, impliedRotce, capital, stress, comps, precedents, headline, notes };
}

function bankComps(ticker: string, figures: BankFigures | null, price: number | null, context: KindContext): BankComps {
  const own = figuresAtPrice(figures, price);
  const peers = Object.values(context.reference.peerFigures)
    .filter((peer) => peer.ticker.toUpperCase() !== ticker.toUpperCase())
    .map((peer) => ({ ticker: peer.ticker, name: peer.name, figures: peer.figures }));
  const column = (id: string): (number | null)[] => peers.map((peer) => peer.figures[id] ?? null);
  const points = tangibleBookPoints(peers);
  const line = multipleOnLine(points, figures?.rotce.returnOnBook ?? null, own.priceToTangibleBook ?? null);
  const tbvps = figures?.tangibleBookPerShare ?? null;
  const tangible = peers.map((peer) => (tangibleBookComparable(peer.ticker) ? (peer.figures.priceToTangibleBook ?? null) : null));
  const yields = column("dividendYield").filter(finite);
  return {
    own,
    peers,
    ptbvOnRotce: line ? { ...line, perShare: tbvps !== null && tbvps > 0 ? { low: line.low * tbvps, mid: Math.max(line.fitted, 0) * tbvps, high: line.high * tbvps } : null } : null,
    priceToTangibleBook: peerRange(tangible, tbvps),
    priceEarnings: peerRange(column("priceEarnings"), figures?.earningsPerShare ?? null),
    priceToBook: peerRange(column("priceToBook"), figures?.bookPerShare ?? null),
    dividendYield: { median: median(yields), count: yields.length },
  };
}

/** The grid one step in from its edges: a point dearer and two points lower, and a point cheaper and two points higher. */
export function excessReturnRange(grid: ValueGrid | null): { low: number | null; high: number | null } {
  if (!grid) return { low: null, high: null };
  const mid = GRID_STEPS;
  return { low: grid.perShare[mid + 1]?.[mid - 1] ?? null, high: grid.perShare[mid - 1]?.[mid + 1] ?? null };
}

/** The caveat on a P/E headline for a company with no like-for-like peer: its return, its own multiple and the gap. */
export function noLikePeerCaveat(ticker: string, family: BankFamily, figures: BankFigures | null, comps: BankComps): string | null {
  if (!NO_LIKE_FOR_LIKE_PEER.has(ticker.toUpperCase()) || !comps.priceEarnings) return null;
  const rotce = figures?.rotce.returnOnBook ?? null;
  const own = comps.own.priceEarnings ?? null;
  const peers = comps.priceEarnings.statistics.median;
  return (
    `No like-for-like peer in this universe: the ${FAMILY_LABEL[family].toLowerCase()}' median applies to ${rotce !== null ? `a ${pct(rotce, 0)}` : "an unmeasured"} ROTCE franchise.` +
    (own !== null ? ` ${ticker.toUpperCase()} trades at ${own.toFixed(1)}x earnings against the peers' median of ${peers.toFixed(1)}x, ${((own / peers - 1) * 100).toFixed(0)}% above it.` : "")
  );
}

function headlineOf(ticker: string, settings: BankSettings, excessReturn: ExcessReturnResult, grid: ValueGrid | null, comps: BankComps, figures: BankFigures | null): BankResults["headline"] {
  const er = excessReturn.ok ? excessReturn.perShare : null;
  const range = excessReturnRange(grid);
  const fromExcess = (fellBack: string | null): BankResults["headline"] => ({ perShare: er, method: METHOD_LABEL.excessReturn, low: range.low, high: range.high, fellBack, caveat: null });
  if (settings.headline === "priceEarnings") {
    const r = comps.priceEarnings;
    if (r) return { perShare: r.mid, method: METHOD_LABEL.priceEarnings, low: r.low, high: r.high, fellBack: null, caveat: noLikePeerCaveat(ticker, settings.family, figures, comps) };
    const eps = figures?.earningsPerShare ?? null;
    return fromExcess(
      eps === null
        ? `No earnings per share (${figures?.dilutedShares ? "no earnings to common" : "no share count"} filed): the excess return leads.`
        : eps <= 0
          ? "Earnings are not positive, so P/E cannot value the shares: the excess return leads."
          : "Too few peers have a P/E: the excess return leads.",
    );
  }
  if (settings.headline === "priceToTangibleBook") {
    const r = comps.priceToTangibleBook;
    if (r) return { perShare: r.mid, method: METHOD_LABEL.priceToTangibleBook, low: r.low, high: r.high, fellBack: null, caveat: null };
    // The peers' range needs the company's own tangible book per share: without it, say that rather than blame the peers.
    return fromExcess(
      (figures?.tangibleBookPerShare ?? null) === null
        ? `No tangible book per share (${figures?.shares ? "no tangible common equity" : "shares outstanding not"} filed): the excess return leads.`
        : "Too few peers have a P/TBV: the excess return leads.",
    );
  }
  return fromExcess(null);
}

// ── The page's other figures ─────────────────────────────────────────────────

function bankFootballRows(results: BankResults, context: KindContext, quote: MarketQuote | null): ValuationRange[] {
  void context;
  const rows: ValuationRange[] = [];
  const ok = (low: number | null | undefined, high: number | null | undefined): boolean => finite(low) && finite(high) && high > 0;
  if (quote && ok(quote.yearLow, quote.yearHigh)) {
    rows.push({ id: "market", method: "market", label: "52-week trading range", basis: "Low to high", low: quote.yearLow!, mid: null, high: quote.yearHigh! });
  }
  const er = results.excessReturn.ok ? results.excessReturn.perShare : null;
  const range = excessReturnRange(results.grid);
  if (finite(er) && ok(range.low, range.high)) {
    const { costOfEquity, terminalReturn } = results.settings;
    rows.push({
      id: "excessReturn",
      method: "dcf",
      label: "Excess return on tangible book",
      basis: `Cost of equity ${pct(costOfEquity + GRID_COST_STEP)} and terminal ROTCE ${pct(terminalReturn - GRID_RETURN_STEP)}, to ${pct(costOfEquity - GRID_COST_STEP)} and ${pct(terminalReturn + GRID_RETURN_STEP)}`,
      low: range.low!,
      mid: er,
      high: range.high!,
    });
  }
  const line = results.comps.ptbvOnRotce;
  if (line?.perShare && ok(line.perShare.low, line.perShare.high)) {
    rows.push({
      id: "ptbvOnRotce",
      method: "comps",
      label: "P/TBV against ROTCE",
      basis: `The line through ${line.fit.points.length} peers at a ROTCE of ${pct(line.x)}, one standard error either side`,
      low: line.perShare.low,
      mid: line.perShare.mid,
      high: line.perShare.high,
    });
  } else if (results.comps.priceToTangibleBook) {
    const r = results.comps.priceToTangibleBook;
    rows.push({ id: "priceToTangibleBook", method: "comps", label: "P / TBV", basis: peerQuartileBasis(r.statistics, 2), low: r.low, mid: r.mid, high: r.high });
  }
  if (results.comps.priceEarnings) {
    const r = results.comps.priceEarnings;
    rows.push({ id: "priceEarnings", method: "comps", label: "P / E", basis: peerQuartileBasis(r.statistics, 1), low: r.low, mid: r.mid, high: r.high });
  }
  // Bank deals, where the library has at least three with the multiple; no bar otherwise.
  const deals = results.precedents;
  if (deals.priceToTangibleBook) {
    const r = deals.priceToTangibleBook;
    rows.push({ id: "dealPriceToTangibleBook", method: "precedents", label: "Deal P / TBV", basis: `Lower to upper quartile of ${r.statistics.count} bank deals`, low: r.low, mid: r.mid, high: r.high });
  }
  if (deals.priceEarnings) {
    const r = deals.priceEarnings;
    rows.push({ id: "dealPriceEarnings", method: "precedents", label: "Deal P / E", basis: `Lower to upper quartile of ${r.statistics.count} bank deals`, low: r.low, mid: r.mid, high: r.high });
  }
  return rows;
}

/**
 * Outside this band the default is reviewed. Narrower than the DCF's 0.33x to 3x: a value anchored on tangible book
 * that sits more than twice or less than half the price means a return or capital input is off.
 */
export const VALUE_TO_PRICE_RANGE = { low: 0.5, high: 2 } as const;

function bankOutputChecks(results: BankResults, quote: MarketQuote | null): KindCheck[] {
  const checks: KindCheck[] = [];
  const { figures, settings } = results;
  const value = results.headline.perShare;
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  if (price !== null && finite(value)) {
    const ratio = value / price;
    const far = ratio < VALUE_TO_PRICE_RANGE.low || ratio > VALUE_TO_PRICE_RANGE.high;
    let driver = "";
    const ownPe = results.comps.own.priceEarnings ?? null;
    if (far && results.headline.method === METHOD_LABEL.excessReturn && results.impliedRotce !== null) {
      driver = `: the default ROTCE of ${pct(settings.startingReturn)} fading to ${pct(settings.terminalReturn)} against the ${pct(results.impliedRotce)} the price implies at a ${pct(settings.costOfEquity)} cost of equity`;
    } else if (far && results.headline.method === METHOD_LABEL.priceEarnings && results.comps.priceEarnings && ownPe !== null) {
      // A P/E headline is the peers' median multiple on the company's earnings: its own multiple against theirs is the driver.
      driver = `: the shares trade at ${ownPe.toFixed(1)}x earnings against the peers' median of ${results.comps.priceEarnings.statistics.median.toFixed(1)}x`;
      if (results.headline.caveat) driver += `, and there is no like-for-like peer in this universe (the peers' median applies to a ${pct(figures?.rotce.returnOnBook ?? null, 0)} ROTCE franchise)`;
    } else if (far && results.comps.own.priceToTangibleBook !== null && results.comps.own.priceToTangibleBook !== undefined) {
      driver = `: the shares trade at ${results.comps.own.priceToTangibleBook.toFixed(2)}x tangible book`;
    }
    checks.push({
      id: "valueToPrice",
      ok: !far,
      message: far
        ? `The default value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price, outside ${VALUE_TO_PRICE_RANGE.low}x to ${VALUE_TO_PRICE_RANGE.high}x${driver}.`
        : `The default value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price.`,
    });
  }
  // A P/E headline on peers that are not like the company (NO_LIKE_FOR_LIKE_PEER) stays under review, with that driver,
  // wherever the value falls against the price.
  if (results.headline.caveat) {
    const against = price !== null && finite(value) ? `The default value is ${(value / price).toFixed(2)}x the share price on the peers' median P/E. ` : "";
    checks.push({ id: "likeForLikePeer", ok: false, message: `${against}${results.headline.caveat}` });
  }
  if (!results.excessReturn.ok) checks.push({ id: "excessReturn", ok: false, message: `The excess return cannot be valued: ${results.excessReturn.reason}` });
  if (figures) {
    const tce = figures.tangibleCommonEquity;
    const positiveTce = tce !== null && tce > 0;
    checks.push({ id: "tangibleBook", ok: positiveTce, message: positiveTce ? "Tangible common equity is positive." : "Tangible common equity is missing or not positive: goodwill and intangibles exceed common equity." });
    const rotce = figures.rotce.returnOnBook;
    const plausible = rotce !== null && rotce > -0.2 && rotce < 0.6;
    checks.push({
      id: "rotce",
      ok: plausible,
      message: plausible ? `ROTCE of ${pct(rotce)} is in the range a bank earns.` : `ROTCE of ${pct(rotce)} is outside −20% to 60%: check net income to common and tangible common equity.`,
    });
    // Brokers outside a bank holding company and the mortgage lender file no CET1.
    if (settings.family !== "broker" && settings.family !== "mortgage") {
      checks.push({
        id: "cet1",
        ok: figures.cet1Ratio !== null,
        message: figures.cet1Ratio !== null ? `CET1 ratio ${pct(figures.cet1Ratio)} against a target of ${pct(settings.capitalTarget)}.` : "No CET1 ratio is filed for a bank that reports one: excess capital is not measured.",
      });
    }
  }
  if (results.excessReturn.ok) {
    const er = results.excessReturn;
    const gap = Math.abs(er.dividendDiscount.equityValue - er.equityValue) / Math.max(Math.abs(er.equityValue), 1);
    checks.push({
      id: "dividendDiscount",
      ok: gap < 1e-6,
      message: gap < 1e-6 ? "The dividend discount on the same forecast agrees with the excess return." : "The dividend discount and the excess return disagree: the forecast does not hold clean surplus.",
    });
  }
  return checks;
}

const money = (value: number | null | undefined): string => {
  if (!finite(value)) return "n/a";
  const abs = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  return abs >= 1e9 ? `${sign}$${(abs / 1e9).toFixed(1)}bn` : abs >= 1e6 ? `${sign}$${(abs / 1e6).toFixed(0)}m` : `${sign}$${abs.toFixed(2)}`;
};
const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const perShare = (value: number | null | undefined): string => (finite(value) ? `$${value.toFixed(2)}` : "n/a");

function bankMemoFacts(results: BankResults, company: CompanyFinancials): KindMemoFact[] {
  const { figures, settings, capital, stress, comps } = results;
  const block = sectorOf(company.sector, "bank");
  const latest = block ? (block.ltm ?? block.annual.at(-1) ?? null) : null;
  const filed = (line: SourcedValue | null | undefined, what: string) => figureSource(company, line ?? null, `${what} is not filed for the latest period.`);
  const model = (formula: string) => ({ kind: "model" as const, formula });
  const derived = (formula: string) => ({ kind: "derived" as const, formula });
  // The model's returns are read on the tangible equity held at the CET1 target where the excess is added at face; the
  // ROTCE as filed is on all of it. Each fact names its basis, so the two do not seem to disagree.
  const heldAtTarget = capital.excessAdded !== 0;
  const facts: KindMemoFact[] = [
    { group: "Valuation", label: "Method", value: `${capitalise(results.headline.method)}${results.headline.fellBack ? ` (${results.headline.fellBack})` : ""}${results.headline.caveat ? `. ${results.headline.caveat}` : ""}` },
    { group: "Valuation", label: "Value per share", value: `${perShare(results.headline.perShare)} (${perShare(results.headline.low)} to ${perShare(results.headline.high)})`, source: model(`${capitalise(results.headline.method)}, at the settings shown`) },
  ];
  if (results.excessReturn.ok && results.headline.method !== METHOD_LABEL.excessReturn) {
    facts.push({ group: "Valuation", label: "Excess return on tangible book", value: perShare(results.excessReturn.perShare), source: model("Tangible book + present value of (ROTCE − cost of equity) × tangible book, with the justified multiple at year 10") });
  }
  if (figures) {
    const years = figures.rotceYears.filter((y) => y.returnOnBook !== null).map((y) => `${y.fiscalYear} ${pct(y.returnOnBook)}`);
    facts.push(
      { group: "Returns", label: "Tangible book per share", value: `${perShare(figures.tangibleBookPerShare)} (${figures.latest.label})`, source: derived(`Tangible common equity (${figures.tangibleCommonEquityBasis ?? "n/a"}) ÷ shares outstanding`) },
      { group: "Returns", label: "ROTCE on all tangible common equity", value: `${pct(figures.rotce.returnOnBook)} ${figures.latest.label}${years.length ? `; fiscal years ${years.join(", ")}` : ""}`, source: derived("Net income to common ÷ average tangible common equity (opening and closing)") },
      { group: "Returns", label: "Efficiency ratio", value: pct(figures.efficiency), source: derived("Non-interest expense ÷ (net interest income + non-interest income)") },
      { group: "Capital", label: "CET1 ratio", value: `${pct(figures.cet1Ratio)} against a ${pct(settings.capitalTarget)} target${figures.requiredCet1Ratio !== null ? ` and a ${pct(figures.requiredCet1Ratio)} requirement` : ""}`, source: latest?.cet1Capital && latest.riskWeightedAssets ? derived("CET1 capital ÷ risk-weighted assets, standardised approach") : filed(latest?.cet1Ratio, "The CET1 ratio") },
    );
  }
  facts.push(
    { group: "Assumptions", label: "Cost of equity", value: pct(settings.costOfEquity, 2) },
    { group: "Assumptions", label: `Starting and terminal ROTCE, ${heldAtTarget ? "on tangible equity held at the CET1 target" : "on all tangible common equity"}`, value: `${pct(settings.startingReturn)} to ${pct(settings.terminalReturn)} by year ${settings.fadeEndYear}` },
  );
  if (results.impliedRotce !== null) facts.push({ group: "Valuation", label: `ROTCE the price implies, ${heldAtTarget ? "on equity held at the target" : "on all tangible equity"}`, value: pct(results.impliedRotce), source: model("The flat ROTCE at which the excess-return value equals the market value") });
  const ptbv = comps.own.priceToTangibleBook;
  if (ptbv !== null && ptbv !== undefined) facts.push({ group: "Valuation", label: "Price to tangible book", value: `${ptbv.toFixed(2)}x`, source: derived("Share price ÷ tangible book per share") });
  if (capital.position) facts.push({ group: "Capital", label: "Excess CET1 over target", value: `${money(capital.position.excess)} (${perShare(capital.excessPerShare)} a share in the value)`, source: derived("CET1 capital − target ratio × risk-weighted assets") });
  if (capital.payout) {
    facts.push({
      group: "Capital",
      label: "Buyback capacity, next year",
      value: `${money(capital.payout.buybacks)}${capital.payout.shareOfMarketValue !== null ? `, ${pct(capital.payout.shareOfMarketValue)} of the market value` : ""}`,
      source: model("Excess CET1 today + next year's earnings above what growth at the target needs − dividends at today's rate"),
    });
  }
  const twice = stress.cases.find((c) => c.multiple === 2);
  if (twice && stress.history.peak) {
    facts.push({
      group: "Capital",
      label: "Credit stress at twice the peak charge-off rate",
      value: `${pct(twice.chargeOffRate, 2)} of loans (peak ${pct(stress.history.peak.rate, 2)} in ${stress.history.peak.fiscalYear}): earnings ${pct(twice.earningsChange)}, CET1 ${twice.cet1RatioChange !== null ? `${(twice.cet1RatioChange * 100).toFixed(2)} points` : "n/a"}; the value is unchanged`,
      source: model("2 × peak net charge-off rate × loans, above the latest provision, after tax; taken from earnings and from CET1 capital"),
    });
  }
  return facts;
}

// ── The filing check's 13 figures (runbook section 5, "S2 Banks"), from the last fiscal year ──

const lastYearOf = (company: CompanyFinancials): BankStatement | null => sectorOf(company.sector, "bank")?.annual.at(-1) ?? null;
type BankLineKey = Exclude<keyof BankStatement, "date" | "period" | "fiscalYear">;
const lineOfLastYear = (id: BankLineKey, label: string): KindFilingFigure => ({
  id,
  label,
  read: (company) => lastYearOf(company)?.[id] ?? null,
});
const asDerived = (value: number | null, formula: string | null): SourcedValue | null => (value === null ? null : { value, source: { kind: "derived", formula: formula ?? "Derived" } });

export const BANK_FILING_FIGURES: KindFilingFigure[] = [
  lineOfLastYear("netInterestIncome", "Net interest income"),
  lineOfLastYear("nonInterestIncome", "Non-interest income"),
  lineOfLastYear("nonInterestExpense", "Non-interest expense"),
  lineOfLastYear("provisionForCreditLosses", "Provision for credit losses"),
  lineOfLastYear("netIncomeToCommon", "Net income to common"),
  { id: "dilutedShares", label: "Diluted shares", read: (company) => company.annual.incomeStatements.at(-1)?.weightedAverageSharesOutDiluted ?? null },
  { id: "dilutedEps", label: "Diluted EPS", read: (company) => company.annual.incomeStatements.at(-1)?.epsDiluted ?? null },
  { id: "totalAssets", label: "Total assets", read: (company) => company.annual.balanceSheets.at(-1)?.totalAssets ?? null },
  lineOfLastYear("loans", "Loans"),
  lineOfLastYear("deposits", "Deposits"),
  {
    id: "commonEquity",
    label: "Common equity",
    read: (company) => {
      const statement = lastYearOf(company);
      if (!statement) return null;
      return statement.commonEquity ?? asDerived(commonEquityOf(statement, company), "Total stockholders' equity − preferred stock");
    },
  },
  {
    id: "tangibleCommonEquity",
    label: "Tangible common equity",
    read: (company) => {
      const statement = lastYearOf(company);
      if (!statement) return null;
      const tce = tangibleOf(statement, company);
      return statement.tangibleCommonEquity ?? asDerived(tce.value, tce.basis);
    },
  },
  lineOfLastYear("cet1Ratio", "CET1 ratio"),
];

// ── Precedents ───────────────────────────────────────────────────────────────

/** Bank deals' P/TBV and P/E quartiles applied to the company's own tangible book and earnings per share. */
export function bankPrecedents(deals: KindDeal[], figures: BankFigures | null): { deals: number; priceToTangibleBook: PeerRange | null; priceEarnings: PeerRange | null } {
  const bank = deals.filter((deal) => deal.kind === "bank");
  return {
    deals: bank.length,
    priceToTangibleBook: peerRange(bank.map((deal) => deal.multiples.priceToTangibleBook ?? null), figures?.tangibleBookPerShare ?? null),
    priceEarnings: peerRange(bank.map((deal) => deal.multiples.priceEarnings ?? null), figures?.earningsPerShare ?? null),
  };
}

// ── The spec ─────────────────────────────────────────────────────────────────

/**
 * Statement lines the bank model does not use: the generic checks on them (current assets and liabilities, cost of
 * revenue, revenue's quarters, operating income, debt, capital expenditure) describe a non-financial company's
 * statements, so the bank overview leaves them out and says how many it left out (kindWarnings).
 */
export const NOT_USED_BY_BANKS = [
  "totalCurrentAssets",
  "totalCurrentLiabilities",
  "costOfRevenue",
  "revenue",
  "operatingIncome",
  "totalDebt",
  "stockBasedCompensation",
  "depreciationAndAmortization",
  "capitalExpenditure",
] as const;

export const bankSpec: KindSpec<BankSettings, BankResults> = {
  kind: "bank",
  tabs: { value: "Excess return", fourth: "Capital" },
  built: true,
  hiddenWarningLines: NOT_USED_BY_BANKS,
  defaults: bankDefaults,
  evaluate: evaluateBank,
  headline: (results) => ({ perShare: results.headline.perShare, method: results.headline.method, short: bankShortMethod(results.headline.method), low: results.headline.low, high: results.headline.high }),
  footballRows: bankFootballRows,
  compsMultiples: BANK_MULTIPLES,
  peerFigures: (company, price) => figuresAtPrice(bankFigures(company), price),
  outputChecks: bankOutputChecks,
  filingCheckFigures: BANK_FILING_FIGURES,
  memoFacts: (results, company) => bankMemoFacts(results, company),
  shareFigures: (company, results, quote): KindShareFigures => {
    void company;
    void quote;
    const own = results.comps.own;
    return { priceEarnings: own.priceEarnings ?? null, priceToBook: own.priceToBook ?? null, dividendYield: own.dividendYield ?? null, returnOnEquity: results.figures?.roe.returnOnBook ?? null };
  },
};
