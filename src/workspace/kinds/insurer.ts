// =============================================================================
// THE INSURER SPEC
// An insurer is valued on the book its owners have in it and the return it
// earns on that book (runbook section 9, "Insurers"): property and casualty
// insurers and reinsurers on book value, life insurers on book value
// excluding AOCI, Ameriprise on P/E against its peers with the excess return
// beside it. The starting return is the five-year median, the last twelve
// months shown beside it; the fade and the terminal return are the bank's
// (workspace/kinds/bank.ts), so the two kinds cannot drift apart; the cost of
// equity is CAPM held at the insurer floor of 9%. Capital is premiums to
// equity (P&C) or equity to assets (life) held at the median of the five
// years with positive net income to common; equity above it adds to the
// value at face, and a shortfall is shown, not deducted. The Underwriting tab's
// figures are all worked here. The arithmetic is the equity engine's
// (engines/equity and engines/equity/insurer). Pure.
// =============================================================================

import type { CompanyKind } from "@/data/kinds";
import type { CompanyFinancials, SourcedBalanceSheet, SourcedIncomeStatement, SourcedValue } from "@/data/model";
import type { KindDeal } from "@/data/precedents/kinds";
import type { MarketQuote } from "@/data/providers/types";
import { amount, sectorOf, type SectorBlockOf, type SectorStatement } from "@/data/sector";
import { NO_COMBINED_RATIO_WARNING } from "@/data/sector/insurer";
import { statedCombinedRatios, type StatedCombinedRatio } from "@/data/sector/text/insurerCombinedRatio";
import type { FigureSource } from "@/workspace/store";
import {
  costOfEquityByTerminalReturn,
  impliedFlatReturn,
  median,
  multipleOnLine,
  payoutCapacity,
  peerRange,
  returnOnAverageBook,
  returnsOnAverageBook,
  stepsAround,
  valueExcessReturn,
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
import {
  insurerCapitalPosition,
  insurerCapitalRule,
  normalisedReturn,
  underwritingSummary,
  type InsurerCapitalBasis,
  type InsurerCapitalPosition,
  type InsurerCapitalRule,
  type NormalisedReturn,
  type UnderwritingPeriodInput,
  type UnderwritingSummary,
} from "@/engines/equity/insurer";
import type { ValuationRange } from "@/engines/football/engine";
import { figureSource } from "@/workspace/tables/statements";
import {
  FADE_END_YEAR,
  GRID_COST_STEP,
  GRID_RETURN_STEP,
  GRID_STEPS,
  HOLD_YEARS,
  TERMINAL_GROWTH,
  TERMINAL_SPREAD_CAP,
  VALUE_TO_PRICE_RANGE,
  excessReturnRange,
  terminalReturnFor,
} from "./bank";
import { COST_OF_EQUITY_CAP, costOfEquity as capm, ratioText } from "./shared";
import type { KindCheck, KindContext, KindDefaults, KindFilingFigure, KindHeadline, KindMemoFact, KindMultiple, KindShareFigures, KindSpec } from "./types";

// ── Families and the method each is valued with ─────────────────────────────

export type InsurerFamily = "pc" | "reinsurer" | "multiLine" | "life" | "amp";
export type InsurerHeadlineMethod = "excessReturn" | "priceEarnings";
/** book: common equity as filed. bookExAoci: common equity less accumulated other comprehensive income. */
export type InsurerEquityBasis = "book" | "bookExAoci";

export const FAMILY_LABEL: Record<InsurerFamily, string> = {
  pc: "Property and casualty insurers",
  reinsurer: "Reinsurers",
  multiLine: "Multi-line insurers",
  life: "Life insurers",
  amp: "Ameriprise",
};

/** Runbook section 5, "S4 Insurers": the families for peers and defaults. */
const FAMILY_BY_TICKER: Record<string, InsurerFamily> = {
  ACGL: "pc", ALL: "pc", CB: "pc", CINF: "pc", HIG: "pc", PGR: "pc", TRV: "pc", WRB: "pc",
  EG: "reinsurer",
  AIG: "multiLine", AIZ: "multiLine", L: "multiLine",
  AFL: "life", GL: "life", MET: "life", PFG: "life", PRU: "life",
  AMP: "amp",
};

/** A company the runbook does not name (a new member, an upload) takes its family from its GICS sub-industry. */
const FAMILY_BY_GROUP: Record<string, InsurerFamily> = {
  "property & casualty insurance": "pc",
  reinsurance: "reinsurer",
  "multi-line insurance": "multiLine",
  "life & health insurance": "life",
};

export function insurerFamily(ticker: string, group: string | null): InsurerFamily {
  return FAMILY_BY_TICKER[ticker.toUpperCase()] ?? (group ? FAMILY_BY_GROUP[group.trim().toLowerCase()] : undefined) ?? "pc";
}

/** Life insurers and Ameriprise on book excluding AOCI; everyone else on book as filed. */
export const equityBasisFor = (family: InsurerFamily): InsurerEquityBasis => (family === "life" || family === "amp" ? "bookExAoci" : "book");
/** Life insurers and Ameriprise hold equity to assets; everyone else premiums to equity. */
export const capitalBasisFor = (family: InsurerFamily): InsurerCapitalBasis => (family === "life" || family === "amp" ? "equityToAssets" : "premiumsToEquity");
/**
 * Insurers whose earnings are mostly fees and services rather than a return on book, so they lead with P/E against
 * their peers and keep the excess return beside it (decision K10 round 1, point 3): Assurant, whose Global Lifestyle
 * service contracts and fees are much of its earnings, with their costs in the same expense line as its premiums'.
 * Ameriprise leads on P/E as a family.
 */
export const PRICE_EARNINGS_LEADS: Readonly<Record<string, string>> = {
  AIZ: "a large share of its earnings is Global Lifestyle service contracts and fees, whose costs sit in one expense line with its premiums', so a return on its book does not measure the business",
};
/** Ameriprise, and the insurers named above, lead with P/E against their peers; every other insurer with the excess return. */
export const headlineMethodFor = (family: InsurerFamily, ticker?: string): InsurerHeadlineMethod =>
  family === "amp" || (ticker !== undefined && PRICE_EARNINGS_LEADS[ticker.toUpperCase()] !== undefined) ? "priceEarnings" : "excessReturn";
/** The combined ratio measures a property and casualty book; a life insurer's benefits include the build of its policy reserves. */
export const combinedRatioApplies = (family: InsurerFamily): boolean => family !== "life" && family !== "amp";
/**
 * Why the data leaves a company's combined ratio empty, where it does (Loews: CNA plus pipelines and hotels; Assurant:
 * fee costs in its one expense line): the mapping's own note, which the views and checks follow.
 */
export const noCombinedRatioNote = (company: Pick<CompanyFinancials, "warnings">): string | null =>
  company.warnings?.find((w) => w.code === NO_COMBINED_RATIO_WARNING)?.message ?? null;
/** The combined ratio is the measure for this company: its family underwrites, and the data does not mark the ratio as not meaningful. */
export const combinedRatioAppliesTo = (family: InsurerFamily, company: Pick<CompanyFinancials, "warnings">): boolean =>
  combinedRatioApplies(family) && noCombinedRatioNote(company) === null;

export const METHOD_LABEL = {
  book: "excess return on book value",
  bookExAoci: "excess return on book value excluding AOCI",
  priceEarnings: "P/E against peers",
} as const;

/** The first page's word or two for the method that leads: "Excess return", "P/E". */
export const insurerShortMethod = (method: string): string | undefined =>
  method.startsWith(METHOD_LABEL.book) ? "Excess return" : method.startsWith(METHOD_LABEL.priceEarnings) ? "P/E" : undefined;

const BASIS_LABEL: Record<InsurerEquityBasis, string> = { book: "book value", bookExAoci: "book value excluding AOCI" };
const RETURN_LABEL: Record<InsurerEquityBasis, string> = { book: "ROE", bookExAoci: "ROE excluding AOCI" };

// ── Settings ─────────────────────────────────────────────────────────────────

export interface InsurerSettings {
  family: InsurerFamily;
  headline: InsurerHeadlineMethod;
  /** The equity the return is earned on and the value is built from. */
  equityBasis: InsurerEquityBasis;
  costOfEquity: number;
  /** Return on the equity basis in years 1 to holdYears. */
  startingReturn: number;
  /** Return on the equity basis from fadeEndYear on. */
  terminalReturn: number;
  holdYears: number;
  fadeEndYear: number;
  /** Growth of book (and of premiums or assets) through the forecast, at a constant capital ratio. */
  growth: number;
  terminalGrowth: number;
  capitalBasis: InsurerCapitalBasis;
  /** The ratio the payout holds, as stated for the basis: premiums ÷ equity (2.8 for 2.8x), or equity ÷ assets (0.08); null with no history to set it. */
  capitalTarget: number | null;
  /** Add equity above the target to the value at face. A shortfall against the target is shown, never taken off: the target is the company's own history, not a regulatory requirement. */
  addExcessCapital: boolean;
}

// ── Figures read from the insurer lines ──────────────────────────────────────

type InsurerStatement = SectorStatement<"insurer">;

export interface InsurerPeriodFigures {
  date: string;
  fiscalYear: number;
  label: string;
  netIncomeToCommon: number | null;
  /** Discontinued operations' result inside net income to common, where the period has one. */
  discontinuedOperations: number | null;
  premiumsEarned: number | null;
  commonEquity: number | null;
  aoci: number | null;
  bookExAoci: number | null;
  totalAssets: number | null;
  separateAccountAssets: number | null;
  /** Total assets less separate account assets (the policyholders' money, not the insurer's): the life capital base. */
  assetsNetOfSeparateAccounts: number | null;
  investments: number | null;
}

export interface InsurerFigures {
  /** The period the value starts from: the last twelve months where filed, else the last fiscal year. */
  latest: { date: string; label: string; isLtm: boolean };
  current: InsurerPeriodFigures;
  commonEquity: number | null;
  preferredStock: number | null;
  aoci: number | null;
  bookExAoci: number | null;
  /** How book excluding AOCI was found: as the line gives it, or the formula. */
  bookExAociBasis: string | null;
  shares: number | null;
  dilutedShares: number | null;
  bookPerShare: number | null;
  bookExAociPerShare: number | null;
  netIncomeToCommon: number | null;
  /**
   * The period whose discontinued result the returns leave out: the last fiscal year or twelve months with one (the year
   * the business was sold), and the amount. Null where no period has one.
   */
  discontinuedLeftOut: { date: string; label: string; amount: number } | null;
  earningsPerShare: number | null;
  dividendsPerShare: number | null;
  /** Dividends at today's rate on today's shares. */
  dividends: number | null;
  /** Return on average common equity, latest, and each fiscal year's (oldest first). */
  roe: ReturnOnBook;
  roeYears: ReturnOnBook[];
  /** Return on average book excluding AOCI, latest and by fiscal year. */
  roeExAoci: ReturnOnBook;
  roeExAociYears: ReturnOnBook[];
  premiumsEarned: number | null;
  investments: number | null;
  reserves: number | null;
  totalAssets: number | null;
  separateAccountAssets: number | null;
  /** The fiscal years, oldest first. */
  periods: InsurerPeriodFigures[];
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const v = (value: SourcedValue | null | undefined): number | null => amount(value);
const positive = (value: number | null): number | null => (value !== null && value > 0 ? value : null);
const labelOf = (statement: { period: string; fiscalYear: number }): string => (statement.period === "LTM" ? "LTM" : `${statement.period} ${statement.fiscalYear}`);

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;
const yearsBefore = (date: string, years: number): string => {
  const target = new Date(Date.parse(date));
  target.setUTCFullYear(target.getUTCFullYear() - years);
  return target.toISOString().slice(0, 10);
};

/** The base balance sheet at a date: the last twelve months', a fiscal year's or a quarter's. */
function sheetAt(company: CompanyFinancials, date: string): SourcedBalanceSheet | null {
  if (company.ltm.balanceSheet?.date === date) return company.ltm.balanceSheet;
  return [...company.annual.balanceSheets, ...company.quarterly.balanceSheets].find((s) => s.date === date) ?? null;
}

/** The base income statement for the same period, else the latest the base statements have. */
function baseIncomeAt(company: CompanyFinancials, date: string, isLtm: boolean): SourcedIncomeStatement | null {
  if (isLtm && company.ltm.incomeStatement?.date === date) return company.ltm.incomeStatement;
  return company.annual.incomeStatements.find((s) => s.date === date) ?? company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
}

/** Common equity: the line, else total equity less preferred from the base balance sheet at the same date. */
function commonEquityOf(statement: InsurerStatement, company: CompanyFinancials): number | null {
  const line = v(statement.commonEquity);
  if (line !== null) return line;
  const sheet = sheetAt(company, statement.date);
  const total = sheet ? v(sheet.totalStockholdersEquity) : null;
  if (total === null) return null;
  return total - (v(statement.preferredStock) ?? (sheet ? v(sheet.preferredStock) : null) ?? 0);
}

/** Book excluding AOCI: the line (as the mapping gives it), else common equity − AOCI where AOCI is filed. */
function bookExAociOf(statement: InsurerStatement, company: CompanyFinancials): { value: number | null; basis: string | null } {
  const line = statement.bookValueExcludingAoci;
  if (line) return { value: line.value, basis: line.source.kind === "derived" ? line.source.formula : "As filed" };
  const common = commonEquityOf(statement, company);
  const aoci = v(statement.aoci);
  if (common === null || aoci === null) return { value: null, basis: null };
  return { value: common - aoci, basis: "Common equity − accumulated other comprehensive income" };
}

function periodFigures(statement: InsurerStatement, company: CompanyFinancials): InsurerPeriodFigures {
  const sheet = sheetAt(company, statement.date);
  const totalAssets = sheet ? v(sheet.totalAssets) : null;
  const separate = v(statement.separateAccountAssets);
  return {
    date: statement.date,
    fiscalYear: statement.fiscalYear,
    label: labelOf(statement),
    netIncomeToCommon: v(statement.netIncomeToCommon),
    discontinuedOperations: v(statement.discontinuedOperations),
    premiumsEarned: v(statement.premiumsEarned),
    commonEquity: commonEquityOf(statement, company),
    aoci: v(statement.aoci),
    bookExAoci: bookExAociOf(statement, company).value,
    totalAssets,
    separateAccountAssets: separate,
    assetsNetOfSeparateAccounts: totalAssets !== null ? totalAssets - (separate ?? 0) : null,
    investments: v(statement.investments),
  };
}

/** The period a year before a date, among the fiscal years and quarters (within ten days). */
function yearEarlier(block: SectorBlockOf<"insurer">, date: string): InsurerStatement | null {
  const iso = yearsBefore(date, 1);
  return [...block.annual, ...block.quarterly].find((s) => daysBetween(s.date, iso) <= 10) ?? null;
}

/** Premiums earned over the twelve months ending a year before a date: a fiscal year ending then, else four quarters. */
function premiumsYearEarlier(block: SectorBlockOf<"insurer">, date: string): number | null {
  const end = yearsBefore(date, 1);
  const year = block.annual.find((s) => daysBetween(s.date, end) <= 10);
  if (year) return v(year.premiumsEarned);
  const start = Date.parse(yearsBefore(end, 1)) + 10 * DAY_MS;
  const quarters = block.quarterly.filter((q) => Date.parse(q.date) > start && Date.parse(q.date) <= Date.parse(end) + 10 * DAY_MS);
  const values = quarters.map((q) => v(q.premiumsEarned));
  return quarters.length === 4 && values.every(finite) ? values.reduce((sum, x) => sum + x, 0) : null;
}

/**
 * The period whose discontinued result a return on book leaves out: the last fiscal year or twelve months with a
 * result, when no later one has any (periods oldest first; the twelve months last). Earlier periods keep theirs: the
 * business's equity was still in the book. In the period it leaves, the result is mostly the gain or loss on selling
 * it, and the book that remains will not earn it again (Allstate 2021, its life business; AIG 2024, Corebridge).
 * A fiscal year and twelve months ending on the same date are the same period.
 */
export function discontinuedLeftOut(periods: InsurerPeriodFigures[]): InsurerFigures["discontinuedLeftOut"] {
  const last = periods.filter((p) => finite(p.discontinuedOperations) && p.discontinuedOperations !== 0).at(-1);
  return last ? { date: last.date, label: last.label === "LTM" ? "the last twelve months" : String(last.fiscalYear), amount: last.discontinuedOperations! } : null;
}

/** Earnings a return on book is measured on: net income to common, less the discontinued result in the period a business is sold. */
export function earningsForReturn(period: InsurerPeriodFigures, leftOut: InsurerFigures["discontinuedLeftOut"]): number | null {
  if (period.netIncomeToCommon === null) return null;
  return leftOut && period.date === leftOut.date ? period.netIncomeToCommon - leftOut.amount : period.netIncomeToCommon;
}

export function insurerFigures(company: CompanyFinancials): InsurerFigures | null {
  const block = sectorOf(company.sector, "insurer");
  if (!block) return null;
  const latestStatement = block.ltm ?? block.annual.at(-1) ?? null;
  if (!latestStatement) return null;
  const isLtm = block.ltm !== null;
  const annual = block.annual.map((s) => periodFigures(s, company));
  const current = periodFigures(latestStatement, company);
  const lastYear = block.annual.at(-1) ?? null;

  const opening = isLtm ? yearEarlier(block, latestStatement.date) : (block.annual.at(-2) ?? null);
  const openingFigures = opening ? periodFigures(opening, company) : null;
  const leftOut = discontinuedLeftOut([...annual, ...(isLtm ? [current] : [])]);
  const latestReturn = (book: (p: InsurerPeriodFigures) => number | null): ReturnOnBook =>
    returnOnAverageBook({ date: current.date, fiscalYear: current.fiscalYear, earnings: earningsForReturn(current, leftOut), book: book(current) }, openingFigures ? book(openingFigures) : null);
  const yearly = (book: (p: InsurerPeriodFigures) => number | null): ReturnOnBook[] =>
    returnsOnAverageBook(annual.map((p) => ({ date: p.date, fiscalYear: p.fiscalYear, earnings: earningsForReturn(p, leftOut), book: book(p) })));

  const base = baseIncomeAt(company, latestStatement.date, isLtm);
  const sheet = sheetAt(company, latestStatement.date);
  const shares = positive(v(latestStatement.sharesOutstanding) ?? (sheet ? v(sheet.sharesOutstanding) : null));
  const dilutedShares = positive((base ? v(base.weightedAverageSharesOutDiluted) : null) ?? shares);
  const exAoci = bookExAociOf(latestStatement, company);
  const dps = v(latestStatement.dividendsDeclaredPerShare) ?? (lastYear ? v(lastYear.dividendsDeclaredPerShare) : null);

  return {
    latest: { date: latestStatement.date, label: labelOf(latestStatement), isLtm },
    current,
    commonEquity: current.commonEquity,
    preferredStock: v(latestStatement.preferredStock),
    aoci: current.aoci,
    bookExAoci: exAoci.value,
    bookExAociBasis: exAoci.basis,
    shares,
    dilutedShares,
    bookPerShare: current.commonEquity !== null && shares ? current.commonEquity / shares : null,
    bookExAociPerShare: exAoci.value !== null && shares ? exAoci.value / shares : null,
    netIncomeToCommon: current.netIncomeToCommon,
    discontinuedLeftOut: leftOut,
    earningsPerShare: current.netIncomeToCommon !== null && dilutedShares ? current.netIncomeToCommon / dilutedShares : null,
    dividendsPerShare: dps,
    dividends: dps !== null && shares ? dps * shares : null,
    roe: latestReturn((p) => p.commonEquity),
    roeYears: yearly((p) => p.commonEquity),
    roeExAoci: latestReturn((p) => p.bookExAoci),
    roeExAociYears: yearly((p) => p.bookExAoci),
    premiumsEarned: current.premiumsEarned,
    investments: current.investments,
    reserves: v(latestStatement.reserves),
    totalAssets: current.totalAssets,
    separateAccountAssets: current.separateAccountAssets,
    periods: annual,
  };
}

/** The equity a basis values, in a period. */
export const equityOf = (period: InsurerPeriodFigures, basis: InsurerEquityBasis): number | null => (basis === "book" ? period.commonEquity : period.bookExAoci);
/** The capital base of a basis, in a period: premiums earned, or assets net of separate accounts. */
export const capitalBaseOf = (period: InsurerPeriodFigures, basis: InsurerCapitalBasis): number | null =>
  basis === "premiumsToEquity" ? period.premiumsEarned : period.assetsNetOfSeparateAccounts;

const returnsFor = (figures: InsurerFigures, basis: InsurerEquityBasis): { latest: ReturnOnBook; years: ReturnOnBook[] } =>
  basis === "book" ? { latest: figures.roe, years: figures.roeYears } : { latest: figures.roeExAoci, years: figures.roeExAociYears };

/** Runbook section 9: the starting return is the median of the last five fiscal years'; the latest is shown beside it, not averaged in (life insurers average the two). */
export const STARTING_RETURN_YEARS = 5;
/**
 * The families whose starting return is the average of the latest and the five-year median, as the bank's
 * (decision K10 round 1, point 2): a life insurer's GAAP earnings carry reinsurance, derivative and reserve marks, so
 * a five-year median alone holds the transaction and post-pandemic years and sits under today's return.
 */
export const AVERAGED_FAMILIES: readonly InsurerFamily[] = ["life"];

/** The families whose starting return is the latest with underwriting at its five-year median combined ratio. */
export const NORMALISED_FAMILIES: readonly InsurerFamily[] = ["pc", "reinsurer"];
/** The tax on the change in underwriting result: the US federal rate (the cause investigation's figures use it). */
export const NORMALISED_TAX_RATE = 0.21;

export interface InsurerStartingReturn extends StartingReturn {
  /** The latest earnings with underwriting at the five-year median combined ratio, where it can be measured (P&C and reinsurers). */
  normalised: NormalisedReturn | null;
  /** What `value` is: the normalised return, the average of the latest and the median (life), the five-year median, or the latest where no year can be measured. */
  method: "normalised" | "average" | "median" | "latest" | null;
}

/**
 * The starting return. P&C insurers and reinsurers: the latest earnings with the underwriting margin restated to the
 * five-year median combined ratio, after tax, on the latest average book; investment income stays at the latest twelve
 * months', today's yield. Underwriting is cyclical (catastrophe years, reserve releases, pricing) and is taken through
 * the cycle as the runbook intends; the bond books have re-priced since 2021-22, which a median of past returns would
 * not see. Life, multi-line (whose combined ratios carry fee and non-insurance costs) and Ameriprise: the five-year
 * median. Either way the plain median and the latest are kept beside it; the median stands where the underwriting
 * cannot be restated (no latest combined ratio, or fewer than three fiscal years').
 */
export function insurerStartingReturn(figures: InsurerFigures, basis: InsurerEquityBasis, family?: InsurerFamily, underwriting?: UnderwritingSummary | null): InsurerStartingReturn {
  const { latest, years } = returnsFor(figures, basis);
  const recent = years.map((y) => y.returnOnBook).filter(finite).slice(-STARTING_RETURN_YEARS);
  const mid = median(recent);
  const now = latest.returnOnBook;
  const year = underwriting?.latest ?? null;
  const normalised =
    family && NORMALISED_FAMILIES.includes(family) && underwriting && year && year.date === latest.date && latest.returnOnBook !== null
      ? normalisedReturn({
          earnings: latest.earnings,
          averageBook: latest.averageBook,
          premiumsEarned: year.premiumsEarned,
          combinedRatio: year.combinedRatio,
          medianCombinedRatio: underwriting.medianCombinedRatio,
          medianYears: underwriting.medianYears,
          taxRate: NORMALISED_TAX_RATE,
        })
      : null;
  const averaged = !normalised && family !== undefined && AVERAGED_FAMILIES.includes(family) && mid !== null && now !== null ? (now + mid) / 2 : null;
  const value = normalised?.value ?? averaged ?? mid ?? now;
  const method = normalised ? "normalised" : averaged !== null ? "average" : mid !== null ? "median" : now !== null ? "latest" : null;
  return { latest: now, median: mid, years: recent.length, value, normalised, method };
}

/**
 * Book and book excluding AOCI side by side (decision K10 round 1, point 7): P/B and ROE on each, the latest and the
 * five-year median, whichever basis the value is built on. A P&C insurer is valued on book as filed, AOCI included;
 * a banker quotes it ex-AOCI too, so both are shown.
 */
export function bookBeside(figures: InsurerFigures | null, price: number | null): {
  priceToBook: number | null;
  priceToBookExAoci: number | null;
  roe: number | null;
  roeExAoci: number | null;
  roeMedian: number | null;
  roeExAociMedian: number | null;
  years: number;
} {
  const own = figuresAtPrice(figures, price);
  const recent = (years: ReturnOnBook[]) => years.map((y) => y.returnOnBook).filter(finite).slice(-STARTING_RETURN_YEARS);
  const book = figures ? recent(figures.roeYears) : [];
  const ex = figures ? recent(figures.roeExAociYears) : [];
  return {
    priceToBook: own.priceToBook ?? null,
    priceToBookExAoci: own.priceToBookExAoci ?? null,
    roe: own.roe ?? null,
    roeExAoci: own.roeExAoci ?? null,
    roeMedian: median(book),
    roeExAociMedian: median(ex),
    years: Math.max(book.length, ex.length),
  };
}

/** The capital rule on the fiscal years: the median of the stated ratio over the five years, those with positive net income to common. */
export function capitalRuleFor(figures: InsurerFigures, equityBasis: InsurerEquityBasis, capitalBasis: InsurerCapitalBasis): InsurerCapitalRule {
  return insurerCapitalRule(
    capitalBasis,
    figures.periods.map((p) => ({ fiscalYear: p.fiscalYear, equity: equityOf(p, equityBasis), base: capitalBaseOf(p, capitalBasis), netIncomeToCommon: p.netIncomeToCommon })),
  );
}

/** Equity above the target is added at face; a shortfall is not taken off (decision K10 round 1, point 1). */
export const excessToAdd = (position: InsurerCapitalPosition | null, add: boolean): number => (add && position ? Math.max(position.excess, 0) : 0);

// ── Defaults ─────────────────────────────────────────────────────────────────

/**
 * The floor on an insurer's cost of equity (decision K10 round 1, point 4): 9.0% for the whole kind, not the 8% of
 * runbook section 9. At 8% the floor bound for 12 of the 13 non-life insurers, so CAPM did no work: their peers'
 * regression betas (0.3 to 0.4 raw) measure how the shares move with the market, not catastrophe and reserve risk.
 * 9.0% is about the rate at a market beta of one; banks hold 9.5%. One floor for the kind; the 14% cap is the app's.
 */
export const INSURER_COST_OF_EQUITY_FLOOR = 0.09;

/** CAPM held between the insurer floor and the app's cap; the CAPM figure is kept beside it for the note. */
export function insurerCostOfEquity(riskFreeRate: number, beta: number, equityRiskPremium: number): { value: number; capm: number; bound: "floor" | "cap" | null } {
  const raw = riskFreeRate + beta * equityRiskPremium;
  const capped = capm(riskFreeRate, beta, equityRiskPremium);
  if (capped.bound === "cap") return { value: capped.value, capm: raw, bound: "cap" };
  if (raw < INSURER_COST_OF_EQUITY_FLOOR) return { value: INSURER_COST_OF_EQUITY_FLOOR, capm: raw, bound: "floor" };
  return { value: raw, capm: raw, bound: null };
}

const pct = (value: number | null | undefined, digits = 1): string => (finite(value) ? `${(value * 100).toFixed(digits)}%` : "n/a");
const times = (value: number | null | undefined, digits = 2): string => (finite(value) ? `${value.toFixed(digits)}x` : "n/a");
/** A capital ratio as its basis states it. */
const stated = (basis: InsurerCapitalBasis, value: number | null | undefined): string => (basis === "premiumsToEquity" ? times(value) : pct(value, 2));
const CAPITAL_LABEL: Record<InsurerCapitalBasis, string> = { premiumsToEquity: "Premiums to equity", equityToAssets: "Equity to assets" };
const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** "A", "A and B", "A, B and C". */
export const andList = (items: string[]): string => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : (items[0] ?? ""));
/** Where a peer of another kind has its P/E saved: an operating company's in the operating multiples, a bank's in the banks' figures. */
export const savedFrom = (kind: string): string =>
  kind === "operating" ? "the operating companies' saved multiples" : kind === "bank" ? "the banks' saved figures" : `the saved ${kind} figures`;
/** Where peers of other kinds have their P/E saved, by kind when they differ. */
function savedFromWords(peers: { ticker: string; kind: string }[]): string {
  const kinds = [...new Set(peers.map((peer) => peer.kind))];
  if (kinds.length === 1) return savedFrom(kinds[0]!);
  return andList(kinds.map((kind) => `${savedFrom(kind)} (${andList(peers.filter((peer) => peer.kind === kind).map((peer) => peer.ticker))})`));
}
const millions = (value: number): string => `${value < 0 ? "−" : ""}${Math.round(Math.abs(value) / 1e6).toLocaleString("en-US")}m`;

/** The years the capital rule leaves out, in a sentence: "2022 (3.08x; net income to common −1,467m) and 2023 (…) are left out: a loss depletes equity…". */
function leftOutWords(rule: InsurerCapitalRule, basis: InsurerCapitalBasis): string {
  const each = rule.leftOut.map((y) => `${y.fiscalYear} (${stated(basis, y.ratio)}; net income to common ${y.netIncomeToCommon === null ? "not filed" : millions(y.netIncomeToCommon)})`);
  const list = each.length > 1 ? `${each.slice(0, -1).join(", ")} and ${each.at(-1)}` : each[0]!;
  return `${list} ${each.length > 1 ? "are" : "is"} left out: a loss depletes equity, so a loss year's ratio is not the capital the business runs on.`;
}

function insurerDefaults(company: CompanyFinancials, quote: MarketQuote | null, context: KindContext): KindDefaults<InsurerSettings> {
  void quote; // Never tuned toward the price.
  const notes: string[] = [];
  const fieldNotes: Record<string, string> = {};
  /** A note shown above the assumptions and beside the setting it explains. */
  const note = (key: keyof InsurerSettings | null, text: string): void => {
    notes.push(text);
    if (key) fieldNotes[key] = fieldNotes[key] ? `${fieldNotes[key]} ${text}` : text;
  };
  const ticker = (context.ticker || company.identity.ticker).toUpperCase();
  const family = insurerFamily(ticker, context.group);
  const equityBasis = equityBasisFor(family);
  const capitalBasis = capitalBasisFor(family);
  const headline = headlineMethodFor(family, ticker);
  const figures = insurerFigures(company);
  const { riskFreeRate, equityRiskPremium, peerBeta, peerBetaBasis } = context.reference;
  const returnLabel = RETURN_LABEL[equityBasis];

  if (ticker === "L") {
    note(
      "family",
      "Loews is valued as an insurer: CNA Financial, the property and casualty insurer it controls, is most of its earnings and book; its hotels, pipelines and packaging business sit in the book at carrying value. A sum-of-the-parts view may follow.",
    );
  }
  if (family === "multiLine") note("equityBasis", "Multi-line insurers are valued as property and casualty insurers, on book value with premiums to equity: most of their premiums are property and casualty.");
  if (equityBasis === "book") {
    note(
      "equityBasis",
      "Valued on book value as filed, AOCI included (runbook section 9): at constant earnings the basis moves the value little, and the capital target and today's ratio are on the same basis. P/B and ROE excluding AOCI are shown beside the book figures, as P&C bankers quote them.",
    );
  }
  if (equityBasis === "bookExAoci") {
    note(
      "equityBasis",
      "Valued on book excluding AOCI: a life insurer's AOCI moves with interest rates on its bonds and, since the 2023 accounting change, on its policy reserves; it is not capital the business earns a return on or pays out.",
    );
  }

  const beta = peerBeta ?? 1;
  const coe = insurerCostOfEquity(riskFreeRate, beta, equityRiskPremium);
  note(
    "costOfEquity",
    `Cost of equity ${pct(coe.value, 2)}: CAPM, ${pct(riskFreeRate, 2)} risk-free + ${beta.toFixed(2)} × ${pct(equityRiskPremium, 2)} premium, on the peers' levered beta (${peerBetaBasis})` +
      (coe.bound === "floor"
        ? `, gives ${pct(coe.capm, 2)}; held at the ${pct(INSURER_COST_OF_EQUITY_FLOOR)} floor for insurers: the peers' betas measure how their shares move with the market, not catastrophe and reserve risk, and the floor is about the rate at a market beta of one (${pct(riskFreeRate + equityRiskPremium, 2)}). The floor binds for nearly every insurer, so the rate is a stated assumption; the CAPM figure is shown beside it.`
        : coe.bound === "cap"
          ? `; held at the ${pct(COST_OF_EQUITY_CAP, 0)} cap.`
          : "."),
  );

  const underwriting = figures ? underwritingOf(company, figures, { family, equityBasis }, ticker) : null;
  const starting = figures ? insurerStartingReturn(figures, equityBasis, family, underwriting) : null;
  const startingReturn = starting?.value ?? coe.value;
  const normalised = starting?.normalised ?? null;
  if (figures && starting && normalised) {
    const years = returnsFor(figures, equityBasis)
      .years.filter((y) => y.returnOnBook !== null)
      .slice(-STARTING_RETURN_YEARS)
      .map((y) => `${y.fiscalYear} ${pct(y.returnOnBook)}`);
    const period = figures.latest.isLtm ? "the last twelve months'" : `${figures.latest.label}'s`;
    const sign = normalised.adjustment < 0 ? "−" : "+";
    note(
      "startingReturn",
      `Starting ${returnLabel} ${pct(startingReturn)}: ${period} earnings${figures.latest.isLtm ? "" : " (they stand for the last twelve months: no quarter is filed after it)"} with underwriting at the ${normalised.medianYears}-year median ${COMBINED_RATIO_LABEL}. ` +
        `Net income to common ${millions(normalised.earnings)} ${sign} ${millions(Math.abs(normalised.adjustment))} (premiums earned ${millions(normalised.premiumsEarned)} × the ` +
        `${(Math.abs(normalised.medianCombinedRatio - normalised.combinedRatio) * 100).toFixed(1)}-point gap between the ${pct(normalised.medianCombinedRatio)} median and ${period} ${pct(normalised.combinedRatio)}, ` +
        `after ${pct(normalised.taxRate, 0)} tax) = ${millions(normalised.normalisedEarnings)}, ` +
        `on average ${BASIS_LABEL[equityBasis]} of ${millions(normalised.averageBook)}. Underwriting is cyclical (catastrophe years, reserve releases, pricing), so it is taken through the cycle; ` +
        `investment income stays at ${period}, the yield the bond book earns today, which a median of past returns does not see. ` +
        `Beside it: the ${starting.years}-year median ${returnLabel} ${pct(starting.median)} (${years.join(", ")}) and ${period} ${pct(starting.latest)} as filed.` +
        (underwriting?.stated.length ? ` The 10-K states its own ${statedClause(underwriting.stated)}; it is shown beside ours, never used.` : "") +
        (underwriting?.approximate ? ` ${underwriting.approximate}` : ""),
    );
  } else if (figures && starting && starting.method === "average") {
    const years = returnsFor(figures, equityBasis)
      .years.filter((y) => y.returnOnBook !== null)
      .slice(-STARTING_RETURN_YEARS)
      .map((y) => `${y.fiscalYear} ${pct(y.returnOnBook)}`);
    const period = figures.latest.isLtm ? "the last twelve months'" : `${figures.latest.label}'s (no quarter is filed after it)`;
    note(
      "startingReturn",
      `Starting ${returnLabel} ${pct(startingReturn)}: the average of ${period} ${pct(starting.latest)} and the median of the last ${starting.years} fiscal years' ${pct(starting.median)} (${years.join(", ")}) on average ${BASIS_LABEL[equityBasis]}, as for banks. ` +
        "A life insurer's GAAP earnings carry reinsurance, derivative and reserve marks, so the median alone holds the transaction and post-pandemic years and sits under today's return; the average weighs the two equally.",
    );
  } else if (figures && starting && starting.median !== null) {
    const years = returnsFor(figures, equityBasis)
      .years.filter((y) => y.returnOnBook !== null)
      .slice(-STARTING_RETURN_YEARS)
      .map((y) => `${y.fiscalYear} ${pct(y.returnOnBook)}`);
    const latestText = figures.latest.isLtm
      ? `the last twelve months' ${pct(starting.latest)} is shown beside it`
      : `${figures.latest.label}'s ${pct(starting.latest)} stands for the last twelve months (no quarter is filed after it) and is shown beside it`;
    const noRestate = NORMALISED_FAMILIES.includes(family)
      ? " The underwriting cannot be restated to a median combined ratio (the latest ratio, or three fiscal years', cannot be derived), so the median stands."
      : "";
    note(
      "startingReturn",
      `Starting ${returnLabel} ${pct(startingReturn)}: the median of the last ${starting.years} fiscal years' (${years.join(", ")}) on average ${BASIS_LABEL[equityBasis]}; ${latestText}, not averaged in.${noRestate}`,
    );
  } else if (starting && starting.latest !== null) {
    note("startingReturn", `Starting ${returnLabel} ${pct(startingReturn)}: no fiscal year's return can be measured, so the latest stands in.`);
  } else {
    note("startingReturn", `No ${returnLabel} can be measured from the filings: the starting return is set at the cost of equity, so the value is ${BASIS_LABEL[equityBasis]}.`);
  }
  const leftOut = figures?.discontinuedLeftOut ?? null;
  if (leftOut) {
    const size = `${Math.round(Math.abs(leftOut.amount) / 1e6).toLocaleString("en-US")}m`;
    note(
      "startingReturn",
      `${capitalise(leftOut.label)}: ${size} ${leftOut.amount < 0 ? "loss" : "gain"} on discontinued operations (a business sold) left out of the return, as the book that remains will not earn it again; earlier years keep theirs, as the business was still in the book. Net income to common is shown as filed.`,
    );
  }
  const terminal = terminalReturnFor(startingReturn, coe.value);
  const terminalMultiple = (terminal.value - TERMINAL_GROWTH) / (coe.value - TERMINAL_GROWTH);
  note(
    "terminalReturn",
    `Terminal ${returnLabel} ${pct(terminal.value)}: the cost of equity plus half the gap to the starting return${terminal.capped ? `, capped at the cost of equity plus ${TERMINAL_SPREAD_CAP * 100} points` : ""}, as for banks.` +
      (terminal.capped
        ? ` Here the cap, not the franchise, sets the terminal value: every insurer whose starting return reaches it shares one terminal multiple, (${pct(terminal.value)} − ${pct(TERMINAL_GROWTH)}) ÷ (${pct(coe.value)} − ${pct(TERMINAL_GROWTH)}) = ${times(terminalMultiple)} ${BASIS_LABEL[equityBasis]}.`
        : ""),
  );
  note("fadeEndYear", `${returnLabel} holds for years 1 to ${HOLD_YEARS} and fades in a straight line to the terminal return by year ${FADE_END_YEAR}; growth ${pct(TERMINAL_GROWTH)} throughout, the app's terminal growth.`);
  note(
    "growth",
    capitalBasis === "premiumsToEquity"
      ? "Book grows with premiums at a constant premiums-to-equity ratio; earnings above what that growth needs are paid out as dividends and buybacks. The return is earned on the equity the premiums need; equity above it is valued once, at face."
      : "Book excluding AOCI grows with assets at a constant equity-to-assets ratio; earnings above what that growth needs are paid out as dividends and buybacks. The return is earned on the equity the assets need; equity above it is valued once, at face.",
  );

  const rule = figures ? capitalRuleFor(figures, equityBasis, capitalBasis) : null;
  const target = rule?.target ?? null;
  if (rule && target !== null) {
    const history = rule.ratios.map((r) => `${r.fiscalYear} ${stated(capitalBasis, r.ratio)}`).join(", ");
    const span = rule.leftOut.length ? `the ${rule.years} of the last ${rule.years + rule.leftOut.length} fiscal years with positive net income to common` : `the last ${rule.years} fiscal years`;
    note(
      "capitalTarget",
      (capitalBasis === "premiumsToEquity"
        ? `Premiums to equity held at ${times(target)}, the median of ${span} (${history}): premiums earned over ${BASIS_LABEL[equityBasis]} at each year end.`
        : `Equity to assets held at ${pct(target, 2)}, the median of ${span} (${history}): ${BASIS_LABEL[equityBasis]} over total assets less separate account assets, which are the policyholders' money and carry no capital of the insurer's.`) +
        (rule.leftOut.length ? ` ${leftOutWords(rule, capitalBasis)}` : "") +
        " Equity above the target is added to the value at face; a shortfall against it is shown, not taken off: the target is the company's own history, not a regulatory requirement (risk-based capital is not read).",
    );
  } else if (rule && rule.leftOut.length) {
    note("capitalTarget", `No capital target: ${leftOutWords(rule, capitalBasis)} No year of the last ${rule.leftOut.length} is left to take a median of, so no excess capital is added and book is valued as it stands.`);
  } else {
    note("capitalTarget", `No ${CAPITAL_LABEL[capitalBasis].toLowerCase()} can be measured for any fiscal year: there is no capital target, so no excess capital is added and book is valued as it stands.`);
  }
  if (headline === "priceEarnings") {
    const why = PRICE_EARNINGS_LEADS[ticker] ?? "most of its earnings come from asset management and advice fees, not from the book";
    note("headline", `${ticker} leads with P/E against its peers: ${why}; the excess return on ${BASIS_LABEL[equityBasis]} is shown beside it as the cross-check.`);
    if (family !== "amp") {
      note(
        "headline",
        `Its P/E peers are insurers only: the service-contract, fee and broker companies it also competes with are another kind, not yet read by the comparables. The property and casualty peers' multiples are on last-twelve-month earnings, a peak in this cycle, which pulls the range down.`,
      );
    }
    if (family === "amp" && terminal.capped) {
      note(
        "headline",
        `The excess return understates a fee business by design: its terminal ${returnLabel} is capped at ${pct(terminal.value)} (the cost of equity plus ${TERMINAL_SPREAD_CAP * 100} points) against a starting ${pct(startingReturn)}, a return earned on fees rather than on the book.`,
      );
    }
    // A peer of another kind (an asset manager among an insurer's peers) counts in the beta, which is measured for
    // every company, but its P/E is not among the saved insurer figures the comparables read.
    const withoutFigures = context.reference.peers.filter((peer) => !context.reference.peerFigures[peer.toUpperCase()]);
    if (withoutFigures.length) {
      const withFigures = context.reference.peers.filter((peer) => context.reference.peerFigures[peer.toUpperCase()]);
      note(
        "headline",
        `P/E comes from the ${withFigures.length} peers whose figures an insurer's comparables read (${withFigures.join(", ") || "none"}); ${andList(withoutFigures)} ${withoutFigures.length === 1 ? "is a company" : "are companies"} of another kind, counted in the beta only until ${withoutFigures.length === 1 ? "its" : "their"} P/E reaches the comparables, so the P/E range is indicative.`,
      );
    }
    // A peer of another kind whose P/E the operating companies' saved multiples carry (Ameriprise's asset managers).
    const others = context.reference.peers.filter((peer) => {
      const saved = context.reference.peerFigures[peer.toUpperCase()];
      return saved !== undefined && saved.kind !== "insurer";
    });
    if (others.length) {
      const one = others.length === 1;
      const noPe = others.filter((peer) => !finite(context.reference.peerFigures[peer.toUpperCase()]!.figures.priceEarnings));
      note(
        "headline",
        `${andList(others)} ${one ? "is a company" : "are companies"} of another kind: ${one ? "its" : "their"} P/E is read from ${savedFromWords(others.map((peer) => ({ ticker: peer, kind: context.reference.peerFigures[peer.toUpperCase()]!.kind })))} and counts in the P/E range${noPe.length ? ` (${andList(noPe)} ${noPe.length === 1 ? "has" : "have"} none in them)` : ""}. ${one ? "Its" : "Their"} book and dividend yield are not set beside insurers': the P/B and yield figures are the insurer peers' alone.`,
      );
    }
  }

  return {
    settings: {
      family,
      headline,
      equityBasis,
      costOfEquity: coe.value,
      startingReturn,
      terminalReturn: terminal.value,
      holdYears: HOLD_YEARS,
      fadeEndYear: FADE_END_YEAR,
      growth: TERMINAL_GROWTH,
      terminalGrowth: TERMINAL_GROWTH,
      capitalBasis,
      capitalTarget: target,
      addExcessCapital: target !== null,
    },
    notes,
    fieldNotes,
  };
}

// ── Comparables ──────────────────────────────────────────────────────────────

export const INSURER_MULTIPLES: KindMultiple[] = [
  { id: "priceToBook", label: "P / B", unit: "x", lowerIsCheaper: true },
  { id: "priceToBookExAoci", label: "P / B ex-AOCI", unit: "x", lowerIsCheaper: true },
  { id: "priceEarnings", label: "P / E", unit: "x", lowerIsCheaper: true },
  { id: "dividendYield", label: "Dividend yield", unit: "%", lowerIsCheaper: false },
];

/** A company's own comparables figures at a price; also the drivers the line reads (ROE, ROE excluding AOCI). */
export function figuresAtPrice(figures: InsurerFigures | null, price: number | null): Record<string, number | null> {
  const p = finite(price) && price > 0 ? price : null;
  const ratio = (top: number | null, bottom: number | null): number | null => (top !== null && bottom !== null && bottom > 0 ? top / bottom : null);
  return {
    priceToBook: p !== null && figures ? ratio(p, figures.bookPerShare) : null,
    priceToBookExAoci: p !== null && figures ? ratio(p, figures.bookExAociPerShare) : null,
    priceEarnings: p !== null && figures ? ratio(p, figures.earningsPerShare) : null,
    dividendYield: p !== null && figures && figures.dividendsPerShare !== null ? figures.dividendsPerShare / p : null,
    roe: figures?.roe.returnOnBook ?? null,
    roeExAoci: figures?.roeExAoci.returnOnBook ?? null,
  };
}

/** Which multiple and driver the line reads for an equity basis. */
const LINE_KEYS: Record<InsurerEquityBasis, { multiple: "priceToBook" | "priceToBookExAoci"; driver: "roe" | "roeExAoci"; label: string }> = {
  book: { multiple: "priceToBook", driver: "roe", label: "P/B against ROE" },
  bookExAoci: { multiple: "priceToBookExAoci", driver: "roeExAoci", label: "P/B ex-AOCI against ROE ex-AOCI" },
};

// ── Results ──────────────────────────────────────────────────────────────────

export interface InsurerComps {
  /** The company's own figures at its price, keyed as the multiples. */
  own: Record<string, number | null>;
  /** Every peer in use. A peer of another kind (an asset manager among Ameriprise's) brings its P/E only: see insurerComps. */
  peers: { ticker: string; name: string; kind: CompanyKind; figures: Record<string, number | null> }[];
  /** P/B on ROE across the peers (ex-AOCI on both axes for a life insurer), at the company's return; with the value per share it gives. */
  pbOnRoe: (MultipleOnLine & { basis: InsurerEquityBasis; label: string; perShare: { low: number; mid: number; high: number } | null }) | null;
  priceToBook: PeerRange | null;
  priceToBookExAoci: PeerRange | null;
  priceEarnings: PeerRange | null;
  dividendYield: { median: number | null; count: number };
}

export interface InsurerCapital {
  basis: InsurerCapitalBasis;
  /** The rule from the filings on the equity basis in use (the settings may have been edited away from its target). */
  rule: InsurerCapitalRule | null;
  /** Equity against the target in the settings, on today's premiums or assets. */
  position: InsurerCapitalPosition | null;
  /** Excess added to the value (zero where not added), in dollars and per share. */
  excessAdded: number;
  excessPerShare: number | null;
  payout: PayoutCapacity | null;
}

/**
 * A combined ratio the company states in its 10-K (src/data/sector/text), beside ours for the same fiscal year. Ours is
 * worked on the whole company's statements and stays the model's: it is the same formula every year and for every
 * peer, and drives the normalised starting return. The stated one may cover property and casualty only, or one
 * segment, and may net fees or leave out costs ours keeps; it is shown, never used.
 */
export interface InsurerStatedRatio extends StatedCombinedRatio {
  /** Our combined ratio for the same fiscal year; null where we work none out (Loews) or the year is not filed. */
  ours: number | null;
  /** Ours less stated, in ratio points (0.01 is one point); null without both. */
  gap: number | null;
}

/** What the Underwriting tab shows: the years' underwriting and investment figures, and whether the combined ratio is the measure. */
export interface InsurerUnderwriting extends UnderwritingSummary {
  combinedRatioApplies: boolean;
  /** Why the combined ratio is not the measure, where it is not. */
  note: string | null;
  /** The combined ratios the company's latest 10-K states (one, or one per segment), with ours beside each. */
  stated: InsurerStatedRatio[];
  /**
   * Why ours, and the normalisation it drives, are approximate, where they are: the stated ratio covers part of the
   * company and ours is more than APPROXIMATE_GAP above it, so ours carries other business whose mix moves the gap from
   * year to year (Hartford's group benefits, AIG's and Allstate's other segments). Null where ours tracks the stated one.
   */
  approximate: string | null;
}

/** Ours more than this above a ratio stated for part of the company is approximate (three points). */
export const APPROXIMATE_GAP = 0.03;

/** The label ours carries wherever it is printed: it is worked on the whole company's statements. */
export const COMBINED_RATIO_LABEL = "whole-company combined ratio (derived)";

/** The stated ratios in a clause, with the gap to ours: "for FY2025: Business Insurance 88.3% (ours 8.8 points higher), Personal Insurance 91.9% (ours 5.2 points higher)". */
export function statedClause(stated: readonly InsurerStatedRatio[]): string {
  if (!stated.length) return "";
  const years = [...new Set(stated.map((e) => e.fiscalYear))];
  const gap = (e: InsurerStatedRatio): string =>
    e.gap === null ? "" : Math.abs(e.gap) < 0.0005 ? " (ours the same)" : ` (ours ${(Math.abs(e.gap) * 100).toFixed(1)} points ${e.gap > 0 ? "higher" : "lower"})`;
  return `for FY${years.join(", FY")}: ${stated.map((e) => `${e.scope} ${pct(e.value)}${gap(e)}`).join(", ")}`;
}

/** Why ours is approximate, or null: a ratio stated for part of the company more than three points under ours. */
export function approximateNote(stated: readonly InsurerStatedRatio[]): string | null {
  const wide = stated.filter((e) => e.basis !== "consolidated" && e.gap !== null && e.gap > APPROXIMATE_GAP);
  if (!wide.length) return null;
  const gaps = wide.map((e) => `${(e.gap! * 100).toFixed(1)} points above ${e.scope}'s ${pct(e.value)}`).join(" and ");
  return (
    `Our ${COMBINED_RATIO_LABEL} for ${wide[0]!.fiscalYear} is ${gaps}: ours includes business the stated ratio leaves out, whose mix moves the gap from year to year, ` +
    "so ours, and the normalisation of underwriting it drives, are approximate."
  );
}

/** Where a stated ratio comes from: the 10-K's own words (it is not tagged), with the document to open. */
export const statedRatioSource = (entry: StatedCombinedRatio): FigureSource => ({
  kind: "reported",
  tag: `text: "${entry.quote}" (under "${entry.basisQuote}")`,
  form: entry.form,
  filed: entry.filed,
  accession: entry.accession,
  url: entry.document,
  start: `${entry.fiscalYear}-01-01`,
  end: entry.periodEnd,
});

/** One stated ratio in words: "89.9% for 2025 (whole company); ours 92.5% on the whole company, 2.6 points higher". */
export function statedRatioWords(entry: InsurerStatedRatio): string {
  const what = `${pct(entry.value)} for ${entry.fiscalYear} (${entry.scope})`;
  if (entry.ours === null || entry.gap === null) return `${what}; none is worked out from the consolidated statements`;
  const points = Math.abs(entry.gap * 100);
  return `${what}; ours ${pct(entry.ours)} on the whole company, ${points < 0.05 ? "the same" : `${points.toFixed(1)} points ${entry.gap > 0 ? "higher" : "lower"}`}`;
}

/** The stated ratios against ours for the same fiscal year (ours only where the combined ratio is the measure). */
export function statedAgainstOurs(stated: StatedCombinedRatio[], summary: Pick<UnderwritingSummary, "years">, applies: boolean): InsurerStatedRatio[] {
  return stated.map((entry) => {
    const year = summary.years.find((y) => y.fiscalYear === entry.fiscalYear && y.label !== "LTM" && y.date === entry.periodEnd) ?? null;
    const ours = applies && year && finite(year.combinedRatio) ? year.combinedRatio : null;
    return { ...entry, ours, gap: ours !== null ? ours - entry.value : null };
  });
}

export interface InsurerResults {
  ticker: string;
  family: InsurerFamily;
  settings: InsurerSettings;
  figures: InsurerFigures | null;
  price: number | null;
  marketValue: number | null;
  /** The equity the value is built from (common equity, or book excluding AOCI), today. */
  equity: number | null;
  equityPerShare: number | null;
  /** The starting return as the defaults measure it (normalised for P&C and reinsurers), with the five-year median and the latest beside it. */
  starting: InsurerStartingReturn | null;
  inputs: ExcessReturnInputs | null;
  /** The excess return, with the dividend discount on the same forecast inside it. */
  excessReturn: ExcessReturnResult;
  /** Value per share by cost of equity (rows) and terminal return (columns). */
  grid: ValueGrid | null;
  /** The flat return on the equity basis at which the excess-return value equals the market value. */
  impliedReturn: number | null;
  capital: InsurerCapital;
  underwriting: InsurerUnderwriting;
  comps: InsurerComps;
  /** The deals of the insurer's own line (life, or property and casualty) and their P/B and P/E applied to the company. */
  precedents: ReturnType<typeof insurerPrecedents>;
  headline: KindHeadline & { fellBack: string | null };
  notes: string[];
}

function underwritingOf(company: CompanyFinancials, figures: InsurerFigures | null, settings: Pick<InsurerSettings, "family" | "equityBasis">, ticker: string): InsurerUnderwriting {
  const flagged = combinedRatioApplies(settings.family) ? noCombinedRatioNote(company) : null;
  const applies = combinedRatioApplies(settings.family) && flagged === null;
  const note = applies
    ? null
    : (flagged ?? "A life insurer's benefits include the build of its policy reserves, so the combined ratio is not the measure of its underwriting: the ratios are shown for reference.");
  const block = sectorOf(company.sector, "insurer");
  const stated = statedCombinedRatios(ticker);
  if (!block || !figures) {
    const none = statedAgainstOurs(stated, { years: [] }, applies);
    return { years: [], latest: null, medianCombinedRatio: null, medianYears: 0, cumulativeDevelopmentRatio: null, combinedRatioApplies: applies, note, stated: none, approximate: approximateNote(none) };
  }
  // Only a ratio the company tags counts as reported; one the mapping derives is the same formula as ours.
  const reported = (line: SourcedValue | null): number | null => (line && line.source.kind !== "derived" ? line.value : null);
  const input = (statement: InsurerStatement, prior: InsurerStatement | null, priorPremiums: number | null): UnderwritingPeriodInput => ({
    date: statement.date,
    fiscalYear: statement.fiscalYear,
    label: labelOf(statement),
    premiumsEarned: v(statement.premiumsEarned),
    claimsIncurred: v(statement.claimsIncurred),
    acquisitionCosts: v(statement.acquisitionCosts),
    otherUnderwritingExpense: v(statement.otherUnderwritingExpense),
    underwritingExpenses: v(statement.underwritingExpenses),
    priorYearDevelopment: v(statement.priorYearDevelopment),
    netInvestmentIncome: v(statement.netInvestmentIncome),
    investments: v(statement.investments),
    openingInvestments: prior ? v(prior.investments) : null,
    reserves: v(statement.reserves),
    equity: equityOf(periodFigures(statement, company), settings.equityBasis),
    reportedCombinedRatio: reported(statement.combinedRatio),
    priorPremiumsEarned: priorPremiums,
  });
  const annual = block.annual.map((statement, i) => {
    const prior = i > 0 && block.annual[i - 1]!.fiscalYear === statement.fiscalYear - 1 ? block.annual[i - 1]! : null;
    return input(statement, prior, prior ? v(prior.premiumsEarned) : null);
  });
  const ltm = block.ltm ? input(block.ltm, yearEarlier(block, block.ltm.date), premiumsYearEarlier(block, block.ltm.date)) : null;
  const summary = underwritingSummary(annual, ltm);
  const against = statedAgainstOurs(stated, summary, applies);
  return { ...summary, combinedRatioApplies: applies, note, stated: against, approximate: approximateNote(against) };
}

function evaluateInsurer(company: CompanyFinancials, quote: MarketQuote | null, settings: InsurerSettings, context: KindContext): InsurerResults {
  const notes: string[] = [];
  const ticker = context.ticker || company.identity.ticker;
  const figures = insurerFigures(company);
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const shares = figures?.shares ?? null;
  const marketValue = price !== null && shares !== null ? price * shares : null;
  if (!figures) notes.push("The filings give no insurer lines: nothing can be valued.");
  const equity = figures ? equityOf(figures.current, settings.equityBasis) : null;
  if (figures && equity === null) notes.push(`No ${BASIS_LABEL[settings.equityBasis]} is filed for the latest period: nothing can be valued.`);

  // Capital: equity against what the target ratio needs on today's premiums or assets.
  const rule = figures ? capitalRuleFor(figures, settings.equityBasis, settings.capitalBasis) : null;
  const base = figures ? capitalBaseOf(figures.current, settings.capitalBasis) : null;
  const position = insurerCapitalPosition(settings.capitalBasis, equity, base, settings.capitalTarget);
  if (figures && settings.capitalTarget !== null && !position) {
    notes.push(`${settings.capitalBasis === "premiumsToEquity" ? "Premiums earned" : "Total assets"} or ${BASIS_LABEL[settings.equityBasis]} are not filed for the latest period: no excess capital is measured.`);
  }
  const excessAdded = excessToAdd(position, settings.addExcessCapital);
  if (position && position.excess < 0) {
    notes.push(
      `${capitalise(BASIS_LABEL[settings.equityBasis])} is ${millions(-position.excess)} below what the ${stated(settings.capitalBasis, position.statedTarget)} target needs on today's ${settings.capitalBasis === "premiumsToEquity" ? "premiums" : "assets"}: shown, not taken off the value. The target is the company's own history, not a regulatory requirement (risk-based capital is not read), and a ratio below it is a choice management made, such as buybacks.`,
    );
  }

  // The excess return on the equity the target needs.
  const inputs: ExcessReturnInputs | null =
    equity !== null
      ? {
          book: equity - excessAdded,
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
  const excessReturn: ExcessReturnResult = inputs ? valueExcessReturn(inputs) : { ok: false, reason: `No ${BASIS_LABEL[settings.equityBasis]} is filed to value on.` };
  const grid = inputs
    ? costOfEquityByTerminalReturn(inputs, stepsAround(settings.costOfEquity, GRID_COST_STEP, GRID_STEPS), stepsAround(settings.terminalReturn, GRID_RETURN_STEP, GRID_STEPS))
    : null;
  const impliedReturn = inputs && marketValue !== null ? impliedFlatReturn(inputs, marketValue) : null;

  const first = excessReturn.ok ? excessReturn.years[0]! : null;
  const payout = figures && first ? payoutCapacity({ excess: position?.excess ?? 0, distributableNextYear: first.distributions, dividends: figures.dividends ?? 0, marketValue, price }) : null;
  const capital: InsurerCapital = { basis: settings.capitalBasis, rule, position, excessAdded, excessPerShare: shares ? excessAdded / shares : null, payout };

  const comps = insurerComps(ticker, figures, price, settings.equityBasis, context);
  const headline = headlineOf(settings, excessReturn, grid, comps, figures);
  const underwriting = underwritingOf(company, figures, settings, ticker);
  return {
    ticker,
    family: settings.family,
    settings,
    figures,
    price,
    marketValue,
    equity,
    equityPerShare: equity !== null && shares ? equity / shares : null,
    starting: figures ? insurerStartingReturn(figures, settings.equityBasis, settings.family, underwriting) : null,
    inputs,
    excessReturn,
    grid,
    impliedReturn,
    capital,
    underwriting,
    comps,
    precedents: insurerPrecedents(context.deals ?? [], figures, settings.family),
    headline,
    notes,
  };
}

function insurerComps(ticker: string, figures: InsurerFigures | null, price: number | null, basis: InsurerEquityBasis, context: KindContext): InsurerComps {
  const own = figuresAtPrice(figures, price);
  const peers = Object.values(context.reference.peerFigures)
    .filter((peer) => peer.ticker.toUpperCase() !== ticker.toUpperCase())
    .map((peer) => ({ ticker: peer.ticker, name: peer.name, kind: peer.kind, figures: peer.figures }));
  // A peer of another kind counts in the P/E only (an earnings multiple reads the same for any company). Its book is not
  // an insurer's capital, and its saved yield is dividends paid over market value rather than dividends declared per
  // share over price, so the book multiples, the line and the yield are the insurer peers' alone.
  const insurers = peers.filter((peer) => peer.kind === "insurer");
  const column = (id: string, among = insurers): (number | null)[] => among.map((peer) => peer.figures[id] ?? null);
  const keys = LINE_KEYS[basis];
  const points: PeerPoint[] = insurers
    .map((peer) => ({ ticker: peer.ticker, x: peer.figures[keys.driver] ?? Number.NaN, y: peer.figures[keys.multiple] ?? Number.NaN }))
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y) && point.y > 0);
  const line = multipleOnLine(points, own[keys.driver] ?? null, own[keys.multiple] ?? null);
  const perShareBase = basis === "book" ? (figures?.bookPerShare ?? null) : (figures?.bookExAociPerShare ?? null);
  const yields = column("dividendYield").filter(finite);
  return {
    own,
    peers,
    pbOnRoe: line
      ? { ...line, basis, label: keys.label, perShare: perShareBase !== null && perShareBase > 0 ? { low: line.low * perShareBase, mid: line.fitted * perShareBase, high: line.high * perShareBase } : null }
      : null,
    priceToBook: peerRange(column("priceToBook"), figures?.bookPerShare ?? null),
    priceToBookExAoci: peerRange(column("priceToBookExAoci"), figures?.bookExAociPerShare ?? null),
    priceEarnings: peerRange(column("priceEarnings", peers), figures?.earningsPerShare ?? null),
    dividendYield: { median: median(yields), count: yields.length },
  };
}

function headlineOf(settings: InsurerSettings, excessReturn: ExcessReturnResult, grid: ValueGrid | null, comps: InsurerComps, figures: InsurerFigures | null): InsurerResults["headline"] {
  const er = excessReturn.ok ? excessReturn.perShare : null;
  const range = excessReturnRange(grid);
  const fromExcess = (fellBack: string | null): InsurerResults["headline"] => ({ perShare: er, method: METHOD_LABEL[settings.equityBasis], low: range.low, high: range.high, fellBack });
  if (settings.headline === "priceEarnings") {
    const r = comps.priceEarnings;
    if (r) return { perShare: r.mid, method: METHOD_LABEL.priceEarnings, low: r.low, high: r.high, fellBack: null };
    const eps = figures?.earningsPerShare ?? null;
    return fromExcess(eps !== null && eps <= 0 ? "Earnings are not positive, so P/E cannot value the shares: the excess return leads." : "Too few peers have a P/E: the excess return leads.");
  }
  return fromExcess(null);
}

// ── The page's other figures ─────────────────────────────────────────────────

function insurerFootballRows(results: InsurerResults, context: KindContext, quote: MarketQuote | null): ValuationRange[] {
  void context;
  const rows: ValuationRange[] = [];
  const ok = (low: number | null | undefined, high: number | null | undefined): boolean => finite(low) && finite(high) && high > 0;
  if (quote && ok(quote.yearLow, quote.yearHigh)) {
    rows.push({ id: "market", method: "market", label: "52-week trading range", basis: "Low to high", low: quote.yearLow!, mid: null, high: quote.yearHigh! });
  }
  const { equityBasis, costOfEquity, terminalReturn } = results.settings;
  const er = results.excessReturn.ok ? results.excessReturn.perShare : null;
  const range = excessReturnRange(results.grid);
  if (finite(er) && ok(range.low, range.high)) {
    rows.push({
      id: "excessReturn",
      method: "dcf",
      label: equityBasis === "book" ? "Excess return on book" : "Excess return on book ex-AOCI",
      basis: `Cost of equity ${pct(costOfEquity + GRID_COST_STEP)} and terminal ${RETURN_LABEL[equityBasis]} ${pct(terminalReturn - GRID_RETURN_STEP)}, to ${pct(costOfEquity - GRID_COST_STEP)} and ${pct(terminalReturn + GRID_RETURN_STEP)}`,
      low: range.low!,
      mid: er,
      high: range.high!,
    });
  }
  const line = results.comps.pbOnRoe;
  const quartiles = equityBasis === "book" ? results.comps.priceToBook : results.comps.priceToBookExAoci;
  // Property and casualty peers' earnings and returns are at a peak in this cycle: their bars say so (banker fix 1).
  const peak = combinedRatioApplies(results.family) ? "; peers on last-twelve-month earnings, a peak for P&C" : "";
  if (line?.perShare && ok(line.perShare.low, line.perShare.high)) {
    rows.push({
      id: "pbOnRoe",
      method: "comps",
      label: line.label,
      basis: `The line through ${line.fit.points.length} peers at ${equityBasis === "book" ? "an ROE" : "an ROE ex-AOCI"} of ${pct(line.x)} (last twelve months), one standard error either side${peak}`,
      low: line.perShare.low,
      mid: line.perShare.mid,
      high: line.perShare.high,
    });
  } else if (quartiles) {
    rows.push({
      id: equityBasis === "book" ? "priceToBook" : "priceToBookExAoci",
      method: "comps",
      label: equityBasis === "book" ? "P / B" : "P / B ex-AOCI",
      basis: `Lower to upper quartile of ${quartiles.statistics.count} peers`,
      low: quartiles.low,
      mid: quartiles.mid,
      high: quartiles.high,
    });
  }
  if (results.comps.priceEarnings) {
    const r = results.comps.priceEarnings;
    rows.push({ id: "priceEarnings", method: "comps", label: "P / E", basis: `Lower to upper quartile of ${r.statistics.count} peers${peak}`, low: r.low, mid: r.mid, high: r.high });
  }
  // The deals of the insurer's own line (K10 round 3, point 2). The deals' P/B is on the same book as the peers'
  // (excluding AOCI for life insurers and Ameriprise), as the advisers state it; with fewer than three deals of the
  // line it is drawn as indicative. The deals' P/E is always indicative (point 4): most are on forward operating or
  // adjusted earnings, applied here to trailing GAAP earnings; it never leads.
  const deals = results.precedents;
  const dealBook = equityBasis === "book" ? deals.priceToBook : deals.priceToBookExAoci;
  if (dealBook) {
    const counted = dealsCounted(dealBook, deals.family);
    rows.push({
      id: equityBasis === "book" ? "dealPriceToBook" : "dealPriceToBookExAoci",
      method: "precedents",
      label: equityBasis === "book" ? "Deal P / B" : "Deal P / B ex-AOCI",
      basis: dealBook.few ? `Indicative: only ${counted}; fewer than ${DEAL_MINIMUM} deals of the line state it` : `Lower to upper quartile of ${counted}`,
      low: dealBook.low,
      mid: dealBook.mid,
      high: dealBook.high,
      ...(dealBook.few ? { illustrative: true } : {}),
    });
  }
  if (deals.priceEarnings) {
    const r = deals.priceEarnings;
    rows.push({
      id: "dealPriceEarnings",
      method: "precedents",
      label: "Deal P / E",
      basis: `Indicative: ${r.few ? "" : "lower to upper quartile of "}${dealsCounted(r, deals.family)}, mostly on forward operating or adjusted earnings, applied to trailing GAAP earnings`,
      low: r.low,
      mid: r.mid,
      high: r.high,
      illustrative: true,
    });
  }
  return rows;
}

/**
 * The return on book excluding AOCI an insurer earns through the cycle, by family (decision K10 round 1, point 8):
 * above it the latest return is a peak year's (a release of reserves, a light catastrophe year, a price cycle); the
 * check fails only when the starting return the value is built from is above it too. Property and casualty, reinsurers and multi-line 20%, life
 * 15%. Ameriprise earns on fees, not on its book, so its return has no such range and its check says so.
 */
export const RETURN_RANGE_HIGH: Record<InsurerFamily, number | null> = { pc: 0.2, reinsurer: 0.2, multiLine: 0.2, life: 0.15, amp: null };
/** Below this a return on book points at a figure to check, whatever the family. */
export const RETURN_RANGE_LOW = -0.2;

const STARTING_WORDS: Record<NonNullable<InsurerStartingReturn["method"]>, string> = {
  normalised: "the latest earnings with underwriting at its median combined ratio",
  average: "the average of the latest return and the five-year median",
  median: "the five-year median",
  latest: "the latest return",
};

/** The check on the latest return on book excluding AOCI against the range the family earns. */
export function returnRangeCheck(results: Pick<InsurerResults, "figures" | "family" | "settings" | "starting">): KindCheck | null {
  const latest = results.figures?.roeExAoci.returnOnBook ?? null;
  if (!results.figures) return null;
  const label = results.figures.latest.isLtm ? "the last twelve months" : results.figures.latest.label;
  const high = RETURN_RANGE_HIGH[results.family];
  if (latest === null) return { id: "returnOnEquity", ok: false, message: "ROE excluding AOCI cannot be measured: check net income to common and book excluding AOCI." };
  if (latest <= RETURN_RANGE_LOW) {
    return { id: "returnOnEquity", ok: false, message: `ROE excluding AOCI of ${pct(latest)} over ${label} is below ${pct(RETURN_RANGE_LOW, 0)}: check net income to common and book excluding AOCI.` };
  }
  if (high === null) {
    return {
      id: "returnOnEquity",
      ok: true,
      message: `ROE excluding AOCI of ${pct(latest)} over ${label} is a fee business's, not a return on a book of insurance: it has no range an insurer earns, and the value leads on P/E.`,
    };
  }
  const family = results.family === "life" ? "a life insurer" : "a property and casualty insurer";
  if (latest > high) {
    const startValue = results.settings.startingReturn;
    const start = results.starting?.method ? `${STARTING_WORDS[results.starting.method]}, ${pct(startValue)}` : pct(startValue);
    // The check is on the return the value is built from (decision after K10 round 1): a peak year above the range is
    // real in a hard market and the starting return already takes it out, so only a starting return above it fails.
    const startInRange = Number.isFinite(startValue) && startValue <= high;
    const over = Number.isFinite(startValue) ? (startValue - high) * 100 : null;
    const taken = results.starting?.method && results.starting.method !== "latest";
    // Within a point of the line the start is at the top of the range; further out, above it.
    const edge = over !== null && over <= 1;
    return {
      id: "returnOnEquity",
      ok: startInRange,
      message: startInRange
        ? `ROE excluding AOCI of ${pct(latest)} over ${label} is above the ${pct(high, 0)} ${family} earns through the cycle: a peak year's return. The value does not start from it: the starting return uses ${start}, within the range.`
        : `The starting return the value is built from (${start}) is ${edge ? "at the top of" : "above"} the ${pct(high, 0)} ${family} earns through the cycle, ${over !== null ? `${over.toFixed(1)} ${Math.abs(over - 1) < 0.05 ? "point" : "points"} above it` : "above it"}. ${taken ? `It already takes the peak out of ROE excluding AOCI of ${pct(latest)} over ${label}; what is left is still ${edge ? "at the range's edge" : "above the range"}.` : `It is the latest return, ROE excluding AOCI of ${pct(latest)} over ${label}, a peak year's.`}`,
    };
  }
  return { id: "returnOnEquity", ok: true, message: `ROE excluding AOCI of ${pct(latest)} over ${label} is within the ${pct(RETURN_RANGE_LOW, 0)} to ${pct(high, 0)} ${family} earns.` };
}

/** A derived combined ratio within this of the one the company tags agrees (one point). */
export const COMBINED_RATIO_TOLERANCE = 0.01;

function insurerOutputChecks(results: InsurerResults, quote: MarketQuote | null): KindCheck[] {
  const checks: KindCheck[] = [];
  const { figures, settings } = results;
  const returnLabel = RETURN_LABEL[settings.equityBasis];
  const value = results.headline.perShare;
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  if (price !== null && finite(value)) {
    const ratio = value / price;
    const far = ratio < VALUE_TO_PRICE_RANGE.low || ratio > VALUE_TO_PRICE_RANGE.high;
    let driver = "";
    const multiple = settings.equityBasis === "book" ? results.comps.own.priceToBook : results.comps.own.priceToBookExAoci;
    if (far && results.headline.method !== METHOD_LABEL.priceEarnings && results.impliedReturn !== null) {
      driver = `: the default ${returnLabel} of ${pct(settings.startingReturn)} fading to ${pct(settings.terminalReturn)} against the ${pct(results.impliedReturn)} the price implies at a ${pct(settings.costOfEquity)} cost of equity`;
      // The drivers a banker names first: the starting return's restated underwriting, and a cost of equity at the floor.
      const n = results.starting?.method === "normalised" ? results.starting.normalised : null;
      if (n) {
        driver += `. The starting ${returnLabel} puts underwriting at the ${n.medianYears}-year median combined ratio of ${pct(n.medianCombinedRatio)} against ${pct(n.combinedRatio)} now, which ${n.adjustment <= 0 ? "takes" : "adds"} ${money(Math.abs(n.adjustment))} after tax ${n.adjustment <= 0 ? "off" : "to"} ${money(n.earnings)} of earnings`;
      }
      if (Math.abs(settings.costOfEquity - INSURER_COST_OF_EQUITY_FLOOR) < 1e-9) driver += `${n ? ", and the" : ". The"} cost of equity is held at the ${pct(INSURER_COST_OF_EQUITY_FLOOR)} floor for insurers`;
    } else if (far && finite(multiple)) {
      driver = `: the shares trade at ${multiple.toFixed(2)}x ${BASIS_LABEL[settings.equityBasis]}`;
    }
    checks.push({
      id: "valueToPrice",
      ok: !far,
      message: far
        ? `The default value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price, outside ${VALUE_TO_PRICE_RANGE.low}x to ${VALUE_TO_PRICE_RANGE.high}x${driver}.`
        : `The default value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price.`,
    });
  }
  if (!results.excessReturn.ok) checks.push({ id: "excessReturn", ok: false, message: `The excess return cannot be valued: ${results.excessReturn.reason}` });
  if (figures) {
    const positiveBook = results.equity !== null && results.equity > 0;
    checks.push({ id: "book", ok: positiveBook, message: positiveBook ? `${capitalise(BASIS_LABEL[settings.equityBasis])} is positive.` : `${capitalise(BASIS_LABEL[settings.equityBasis])} is missing or not positive.` });
    const range = returnRangeCheck(results);
    if (range) checks.push(range);
    if (results.underwriting.combinedRatioApplies) {
      const year = results.underwriting.latest;
      const derived = year?.combinedRatio ?? null;
      const gap = year?.combinedRatioGap ?? null;
      const agrees = derived !== null && (gap === null || Math.abs(gap) <= COMBINED_RATIO_TOLERANCE);
      checks.push({
        id: "combinedRatio",
        ok: agrees,
        message:
          derived === null
            ? "No combined ratio can be derived: premiums, claims or underwriting expenses are not filed."
            : (gap === null
                ? `Whole-company combined ratio ${pct(derived)} (${year!.label}), derived from claims and underwriting expenses over premiums earned.`
                : agrees
                  ? `Whole-company combined ratio ${pct(derived)} (${year!.label}), derived, agrees with the ${pct(year!.reportedCombinedRatio)} the company tags.`
                  : `Whole-company combined ratio ${pct(derived)} (${year!.label}), derived, differs from the ${pct(year!.reportedCombinedRatio)} the company tags by ${signed(gap * 100, 1)} points: check the expense lines.`) +
              (results.underwriting.stated.length ? ` The 10-K states its own ${statedClause(results.underwriting.stated)}.` : "") +
              (results.underwriting.approximate ? ` ${results.underwriting.approximate}` : ""),
      });
    }
    checks.push({
      id: "capital",
      ok: results.capital.position !== null,
      message: results.capital.position
        ? `${CAPITAL_LABEL[settings.capitalBasis]} ${stated(settings.capitalBasis, results.capital.position.stated)} against a target of ${stated(settings.capitalBasis, results.capital.position.statedTarget)}.`
        : `${CAPITAL_LABEL[settings.capitalBasis]} cannot be measured: excess capital is not measured.`,
    });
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
const perShare = (value: number | null | undefined): string => (finite(value) ? `$${value.toFixed(2)}` : "n/a");
/** A number with a true minus sign. */
const signed = (value: number, digits: number): string => `${value < 0 ? "−" : ""}${Math.abs(value).toFixed(digits)}`;

function insurerMemoFacts(results: InsurerResults, company: CompanyFinancials): KindMemoFact[] {
  const { figures, settings, capital, comps, underwriting } = results;
  const block = sectorOf(company.sector, "insurer");
  const latest = block ? (block.ltm ?? block.annual.at(-1) ?? null) : null;
  const filed = (line: SourcedValue | null | undefined, what: string) => figureSource(company, line ?? null, `${what} is not filed for the latest period.`);
  const model = (formula: string) => ({ kind: "model" as const, formula });
  const derived = (formula: string) => ({ kind: "derived" as const, formula });
  const returnLabel = RETURN_LABEL[settings.equityBasis];
  const basisLabel = BASIS_LABEL[settings.equityBasis];
  const facts: KindMemoFact[] = [
    { group: "Valuation", label: "Method", value: `${capitalise(results.headline.method)}${results.headline.fellBack ? ` (${results.headline.fellBack})` : ""}` },
    { group: "Valuation", label: "Value per share", value: `${perShare(results.headline.perShare)} (${perShare(results.headline.low)} to ${perShare(results.headline.high)})`, source: model(`${capitalise(results.headline.method)}, at the settings shown`) },
  ];
  if (results.excessReturn.ok && results.headline.method === METHOD_LABEL.priceEarnings) {
    facts.push({
      group: "Valuation",
      label: `Excess return on ${basisLabel}`,
      value: perShare(results.excessReturn.perShare),
      source: model(`${capitalise(basisLabel)} + present value of (${returnLabel} − cost of equity) × ${basisLabel}, with the justified multiple at year ${settings.fadeEndYear}`),
    });
  }
  if (figures) {
    const returns = returnsFor(figures, settings.equityBasis);
    const years = returns.years.filter((y) => y.returnOnBook !== null).map((y) => `${y.fiscalYear} ${pct(y.returnOnBook)}`);
    facts.push(
      { group: "Returns", label: "Book value per share", value: `${perShare(figures.bookPerShare)} (${figures.latest.label})`, source: derived("Common equity ÷ shares outstanding") },
      { group: "Returns", label: "Book value per share excluding AOCI", value: perShare(figures.bookExAociPerShare), source: derived(`Book excluding AOCI (${figures.bookExAociBasis ?? "n/a"}) ÷ shares outstanding`) },
      {
        group: "Returns",
        label: `${returnLabel}, on average ${basisLabel}`,
        value: `${pct(returns.latest.returnOnBook)} ${figures.latest.label}${years.length ? `; fiscal years ${years.join(", ")}` : ""}`,
        source: derived(`Net income to common ÷ average ${basisLabel} (opening and closing)`),
      },
      { group: "Returns", label: "AOCI", value: money(figures.aoci), source: filed(latest?.aoci, "AOCI") },
    );
  }
  const year = underwriting.latest;
  if (year) {
    if (underwriting.combinedRatioApplies && year.combinedRatio !== null) {
      facts.push({
        group: "Underwriting",
        label: "Combined ratio, whole company (derived)",
        value:
          `${pct(year.combinedRatio)} ${year.label}: losses ${pct(year.lossRatio)}, expenses ${pct(year.expenseRatio)}${underwriting.medianCombinedRatio !== null ? `; ${underwriting.medianYears}-year median ${pct(underwriting.medianCombinedRatio)}` : ""}` +
          (underwriting.approximate ? `. ${underwriting.approximate}` : ""),
        source: derived("(Claims + acquisition costs + other underwriting expense) ÷ premiums earned"),
      });
      if (year.priorYearDevelopmentRatio !== null) {
        facts.push({
          group: "Underwriting",
          label: "Prior-year reserve development",
          value: `${signed(year.priorYearDevelopmentRatio * 100, 1)} points of premium (${year.priorYearDevelopmentRatio <= 0 ? "favourable" : "adverse"}); accident-year combined ratio ${pct(year.accidentYearCombinedRatio)}`,
          source: derived("Prior-year claims and claim adjustment expense ÷ premiums earned"),
        });
      }
    }
    for (const entry of underwriting.stated) {
      facts.push({ group: "Underwriting", label: `Combined ratio the 10-K states${entry.segment ? `, ${entry.segment}` : ""}`, value: statedRatioWords(entry), source: statedRatioSource(entry) });
    }
    if (year.premiumsGrowth !== null) facts.push({ group: "Underwriting", label: "Premiums earned growth", value: `${pct(year.premiumsGrowth)} ${year.label}`, source: derived("Premiums earned ÷ the same twelve months a year earlier − 1") });
    if (year.netInvestmentYield !== null) facts.push({ group: "Underwriting", label: "Net investment yield", value: pct(year.netInvestmentYield, 2), source: derived("Net investment income ÷ average investments") });
    if (year.investmentLeverage !== null) facts.push({ group: "Underwriting", label: "Investments to equity", value: times(year.investmentLeverage, 1), source: derived(`Investments ÷ ${basisLabel}`) });
  }
  facts.push(
    { group: "Assumptions", label: "Cost of equity", value: pct(settings.costOfEquity, 2) },
    { group: "Assumptions", label: `Starting and terminal ${returnLabel}`, value: `${pct(settings.startingReturn)} to ${pct(settings.terminalReturn)} by year ${settings.fadeEndYear}` },
  );
  if (results.impliedReturn !== null) facts.push({ group: "Valuation", label: `${returnLabel} the price implies`, value: pct(results.impliedReturn), source: model(`The flat ${returnLabel} at which the excess-return value equals the market value`) });
  const pb = comps.own.priceToBook;
  if (finite(pb)) facts.push({ group: "Valuation", label: "Price to book", value: times(pb), source: derived("Share price ÷ book value per share") });
  if (settings.equityBasis === "book") {
    const beside = bookBeside(figures, results.price);
    if (finite(beside.priceToBookExAoci)) facts.push({ group: "Valuation", label: "Price to book excluding AOCI", value: times(beside.priceToBookExAoci), source: derived("Share price ÷ book value per share excluding AOCI") });
    if (finite(beside.roeExAoci)) {
      facts.push({
        group: "Returns",
        label: "ROE excluding AOCI",
        value: `${pct(beside.roeExAoci)} ${figures!.latest.label}${finite(beside.roeExAociMedian) ? `; ${beside.years}-year median ${pct(beside.roeExAociMedian)}` : ""}`,
        source: derived("Net income to common ÷ average book excluding AOCI (opening and closing)"),
      });
    }
  }
  if (capital.position) {
    facts.push({
      group: "Capital",
      label: `${CAPITAL_LABEL[capital.basis]} against target`,
      value:
        `${stated(capital.basis, capital.position.stated)} against ${stated(capital.basis, capital.position.statedTarget)}: ` +
        (capital.position.excess >= 0
          ? `${money(capital.position.excess)} excess (${perShare(capital.excessPerShare)} a share in the value)`
          : `${money(-capital.position.excess)} shortfall, shown, not taken off the value (the target is the company's own history, not a regulatory requirement)`),
      source: derived(capital.basis === "premiumsToEquity" ? "Equity − premiums earned ÷ target premiums to equity" : "Equity − target equity to assets × (total assets − separate account assets)"),
    });
  }
  if (capital.payout) {
    facts.push({
      group: "Capital",
      label: "Buyback capacity, next year",
      value: `${money(capital.payout.buybacks)}${capital.payout.shareOfMarketValue !== null ? `, ${pct(capital.payout.shareOfMarketValue)} of the market value` : ""}`,
      source: model("Excess equity today + next year's earnings above what growth at the target needs − dividends at today's rate"),
    });
  }
  return facts;
}

// ── The filing check's 13 figures (runbook section 5, "S4 Insurers"), from the last fiscal year ──

const lastYearOf = (company: CompanyFinancials): InsurerStatement | null => sectorOf(company.sector, "insurer")?.annual.at(-1) ?? null;
type InsurerLineKey = Exclude<keyof InsurerStatement, "date" | "period" | "fiscalYear">;
const lineOfLastYear = (id: InsurerLineKey, label: string): KindFilingFigure => ({ id, label, read: (company) => lastYearOf(company)?.[id] ?? null });
const asDerived = (value: number | null, formula: string): SourcedValue | null => (value === null ? null : { value, source: { kind: "derived", formula } });

export const INSURER_FILING_FIGURES: KindFilingFigure[] = [
  lineOfLastYear("premiumsEarned", "Premiums earned"),
  lineOfLastYear("claimsIncurred", "Claims incurred"),
  lineOfLastYear("acquisitionCosts", "Acquisition costs"),
  lineOfLastYear("netInvestmentIncome", "Net investment income"),
  lineOfLastYear("netIncomeToCommon", "Net income to common"),
  { id: "dilutedShares", label: "Diluted shares", read: (company) => company.annual.incomeStatements.at(-1)?.weightedAverageSharesOutDiluted ?? null },
  { id: "dilutedEps", label: "Diluted EPS", read: (company) => company.annual.incomeStatements.at(-1)?.epsDiluted ?? null },
  { id: "totalAssets", label: "Total assets", read: (company) => company.annual.balanceSheets.at(-1)?.totalAssets ?? null },
  lineOfLastYear("investments", "Investments"),
  lineOfLastYear("reserves", "Reserves"),
  {
    id: "commonEquity",
    label: "Common equity",
    read: (company) => {
      const statement = lastYearOf(company);
      if (!statement) return null;
      return statement.commonEquity ?? asDerived(commonEquityOf(statement, company), "Total stockholders' equity − preferred stock");
    },
  },
  lineOfLastYear("aoci", "AOCI"),
  {
    id: "combinedRatio",
    label: "Combined ratio",
    read: (company) => {
      const statement = lastYearOf(company);
      // None for a life insurer or Ameriprise, and none where the data marks the combined ratio as not meaningful
      // (Loews, Assurant; the mapping marks the life insurers and Ameriprise too).
      if (!statement || !combinedRatioAppliesTo(insurerFamily(company.identity.ticker, null), company)) return null;
      if (statement.combinedRatio) return statement.combinedRatio;
      const premiums = v(statement.premiumsEarned);
      const claims = v(statement.claimsIncurred);
      const acquisition = v(statement.acquisitionCosts);
      const other = v(statement.otherUnderwritingExpense);
      if (premiums === null || premiums <= 0 || claims === null || (acquisition === null && other === null)) return null;
      return asDerived((claims + (acquisition ?? 0) + (other ?? 0)) / premiums, "(Claims + acquisition costs + other underwriting expense) ÷ premiums earned");
    },
  },
];

// ── Precedents ───────────────────────────────────────────────────────────────

/** The line of business a deal's target wrote, as the builder records it from the proxy: life, or property and casualty (specialty and reinsurance with it). */
export type InsurerDealFamily = "life" | "pc";

/** An insurer deal as its builder saves it: the shared deal, with the target's line, what its P/E's earnings are, and a flag where a figure needs one. */
export interface InsurerDeal extends KindDeal {
  family?: InsurerDealFamily;
  /** What the adviser's P/E is on (whose estimate, which year, operating or adjusted), with the filing's words. */
  earningsOn?: { label: string; words: string };
  /** A note a multiple needs on its face (a distressed sale), with the filing's words. */
  flag?: { metric: string; label: string; words: string };
}
export const insurerDeal = (deal: KindDeal): InsurerDeal => deal as InsurerDeal;

/** Life insurers (and Ameriprise, for reference) read life deals; property and casualty, specialty, reinsurers and multi-line insurers read property and casualty deals. */
export const dealFamilyFor = (family: InsurerFamily): InsurerDealFamily => (family === "life" || family === "amp" ? "life" : "pc");
export const DEAL_FAMILY_WORDS: Record<InsurerDealFamily, { one: string; many: string }> = {
  life: { one: "life insurer deal", many: "life insurer deals" },
  pc: { one: "property and casualty deal", many: "property and casualty deals" },
};
/** Below this many deals of the line, a deal range is drawn as indicative. */
export const DEAL_MINIMUM = 3;

/** A deal multiple's quartiles applied to the company, with the deals it counts and the years they span. */
export interface InsurerDealRange extends PeerRange {
  /** The year of the earliest and latest deal counted. */
  from: number;
  to: number;
  /** Fewer than DEAL_MINIMUM deals of the line state the multiple: drawn, but as indicative. */
  few: boolean;
}

/** "7 property and casualty deals, 2015 to 2026", "1 life insurer deal, 2015": the deals a range counts, named by line and span. */
export function dealsCounted(range: Pick<InsurerDealRange, "statistics" | "from" | "to">, family: InsurerDealFamily): string {
  const n = range.statistics.count;
  const span = range.from === range.to ? `${range.from}` : `${range.from} to ${range.to}`;
  return `${n} ${n === 1 ? DEAL_FAMILY_WORDS[family].one : DEAL_FAMILY_WORDS[family].many}, ${span}`;
}

/**
 * The deals of the insurer's own line, and their P/B (including and excluding AOCI, each as the advisers state it) and
 * P/E quartiles applied to its book, book excluding AOCI and earnings per share (decision K10 round 3, point 2). A range
 * is kept with a single deal, marked few below three, so the bar can be drawn as indicative and say why.
 */
export function insurerPrecedents(
  deals: KindDeal[],
  figures: InsurerFigures | null,
  family: InsurerFamily,
): { deals: number; family: InsurerDealFamily; priceToBook: InsurerDealRange | null; priceToBookExAoci: InsurerDealRange | null; priceEarnings: InsurerDealRange | null } {
  const line = dealFamilyFor(family);
  const used = deals.map(insurerDeal).filter((deal) => deal.kind === "insurer" && deal.family === line);
  const range = (metric: "priceToBook" | "priceToBookExAoci" | "priceEarnings", base: number | null): InsurerDealRange | null => {
    const stating = used.filter((deal) => typeof deal.multiples[metric] === "number" && Number.isFinite(deal.multiples[metric]) && deal.multiples[metric]! > 0);
    const r = peerRange(stating.map((deal) => deal.multiples[metric]!), base, 1);
    if (!r) return null;
    const years = stating.map((deal) => Number(deal.announced.slice(0, 4)));
    return { ...r, from: Math.min(...years), to: Math.max(...years), few: r.statistics.count < DEAL_MINIMUM };
  };
  return {
    deals: used.length,
    family: line,
    priceToBook: range("priceToBook", figures?.bookPerShare ?? null),
    priceToBookExAoci: range("priceToBookExAoci", figures?.bookExAociPerShare ?? null),
    priceEarnings: range("priceEarnings", figures?.earningsPerShare ?? null),
  };
}

// ── The spec ─────────────────────────────────────────────────────────────────

/**
 * Statement lines the insurer model does not use (K10 round 1, decision 9): the generic checks on them (current assets
 * and liabilities, cost of revenue, operating income, debt, capital expenditure, share-based pay, depreciation)
 * describe a non-financial company's statements, so the insurer overview and workbook leave them out and say how many.
 * Revenue's stay: a twelve months that mixes a sold business's basis touches the earnings the return is measured on.
 */
export const NOT_USED_BY_INSURERS: readonly string[] = [
  "totalCurrentAssets",
  "totalCurrentLiabilities",
  "costOfRevenue",
  "operatingIncome",
  "totalDebt",
  "stockBasedCompensation",
  "depreciationAndAmortization",
  "capitalExpenditure",
];

export const insurerSpec: KindSpec<InsurerSettings, InsurerResults> = {
  kind: "insurer",
  hiddenWarningLines: NOT_USED_BY_INSURERS,
  tabs: { value: "Excess return", fourth: "Underwriting" },
  built: true,
  defaults: insurerDefaults,
  evaluate: evaluateInsurer,
  headline: (results) => ({ perShare: results.headline.perShare, method: results.headline.method, short: insurerShortMethod(results.headline.method), low: results.headline.low, high: results.headline.high }),
  footballRows: insurerFootballRows,
  compsMultiples: INSURER_MULTIPLES,
  peerFigures: (company, price) => figuresAtPrice(insurerFigures(company), price),
  outputChecks: insurerOutputChecks,
  filingCheckFigures: INSURER_FILING_FIGURES,
  memoFacts: (results, company) => insurerMemoFacts(results, company),
  shareFigures: (company, results, quote): KindShareFigures => {
    void company;
    void quote;
    const own = results.comps.own;
    return { priceEarnings: own.priceEarnings ?? null, priceToBook: own.priceToBook ?? null, dividendYield: own.dividendYield ?? null, returnOnEquity: results.figures?.roe.returnOnBook ?? null };
  },
};
