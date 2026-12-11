// =============================================================================
// CROSS-CHECKS ON A DIFFERENT LENS (operating companies)
// Two views offered beside an operating company's lead where the DCF does not
// fit it, neither of which changes the headline or any saved value:
//
// - A sum of the parts for the captive finance industrials whose statements
//   consolidate the finance arm (Deere, GM, Caterpillar): the industrial
//   business on EV / EBITDA (its EBITDA is the consolidated figure less the
//   arm's own, from the arm's own filings), the finance arm at a multiple of
//   its book equity (1.0x, book, by default), and a bridge over the industrial
//   business's own debt and cash. The arithmetic is the parts engine's.
// - A dividend discount for the regulated utilities: dividends per share as
//   filed, grown at the rate of the last fiscal years the latest 10-K states
//   for five years, then at the DCF's terminal growth for ever, all at the
//   DCF's cost of equity. The arithmetic is the REIT engine's dividend
//   discount, on dividends in place of FFO (a payout of one).
//
// The filed figures are saved in src/data/reference/lens-figures.json by
// scripts/universe/lens-figures.ts. Every figure here carries its filing or
// its formula; every default carries the sentence that defends it. Pure.
// =============================================================================

import type { CompanyFinancials } from "@/data/model";
import { filingUrl } from "@/data/model";
import file from "@/data/reference/lens-figures.json";
import { median } from "@/engines/equity";
import { gridSteps, partsGrid, valueParts, type PartInput, type PartsAxis, type PartsFigure, type PartsGrid, type PartsInput, type PartsResult } from "@/engines/parts";
import { dividendDiscount, type DividendDiscountResult } from "@/engines/reit/dividendDiscount";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { shareCount } from "@/workspace/capital";
import { peerSources } from "@/workspace/peerSources";
import type { FigureSource } from "@/workspace/store";

// ── The saved figures ────────────────────────────────────────────────────────

/** A figure as one filing states it: its tag (and dimensions, where it has any), the filing and the period. */
export interface LensFiledFigure {
  value: number;
  label: string;
  tag: string;
  /** The filer's CIK: the parent's, or the finance arm's where it files on its own. */
  cik: string;
  form: string;
  filed: string;
  accession: string;
  start?: string;
  end: string;
  dimensions?: Record<string, string>;
}

/** A figure worked from filed figures, term by term (the twelve months from a fiscal year and two year-to-dates). */
export interface LensWorkedFigure {
  value: number;
  label: string;
  formula: string;
  terms: { op?: "+" | "−"; figure: LensFiledFigure }[];
}

export interface CaptiveMultiplePeer {
  ticker: string;
  name: string;
  period: string;
  evEbitda: number;
}

export interface CaptiveFigures {
  ticker: string;
  /** The parent's latest balance sheet date, which the arm's figures are taken at. */
  date: string;
  arm: { name: string; short: string; cik: string };
  equity: LensFiledFigure;
  cash: LensFiledFigure;
  pretax: LensWorkedFigure;
  interest: LensWorkedFigure;
  depreciation: LensWorkedFigure;
  /** The industrial business's debt where the parent's filing tags it by business; else null. */
  industrialDebt: LensWorkedFigure | null;
  /** The arm's own borrowings, where the parent does not tag the industrial business's debt; else null. */
  armDebt: LensWorkedFigure | null;
  /** What sets the industrial multiple: the peers' EV / EBITDA at the saved prices, or an industry figure. */
  multiple: {
    peers: CaptiveMultiplePeer[];
    excluded: { ticker: string; evEbitda: number | null; reason: string }[];
    industry: { name: string; firms: number; evEbitda: number; source: string; url: string; asOf: string } | null;
    priceDate: string | null;
  };
}

export interface UtilityFigures {
  ticker: string;
  /** Dividends per share for each fiscal year the latest 10-K states, oldest first. */
  years: LensFiledFigure[];
  /** The twelve months to the latest 10-Q after that 10-K, where it states the year to date and the same period a year earlier. */
  ltm: LensWorkedFigure | null;
  /** The latest quarter's own figure from any 10-Q, for where the 10-K's year is stale and no twelve months can be worked. */
  quarter: LensFiledFigure | null;
  /** Where no per-share figure is tagged: the latest quarter's dividends declared to common, in dollars. */
  commonDividends: LensFiledFigure | null;
}

export interface LensFiguresFile {
  description: string;
  source: string;
  written: string;
  captives: Record<string, CaptiveFigures>;
  utilities: Record<string, UtilityFigures>;
}

const FILE = file as unknown as LensFiguresFile;

export const captiveFiguresFor = (ticker: string): CaptiveFigures | null => FILE.captives[ticker.toUpperCase()] ?? null;
export const utilityFiguresFor = (ticker: string): UtilityFigures | null => FILE.utilities[ticker.toUpperCase()] ?? null;

/** Which cross-check a company is offered, if any. */
export function lensViewFor(ticker: string): "captiveParts" | "dividendDiscount" | null {
  if (captiveFiguresFor(ticker)) return "captiveParts";
  if (utilityFiguresFor(ticker)) return "dividendDiscount";
  return null;
}

// ── The captives: who the arm is, where its debt is, what sets the multiple ──

interface DebtPick {
  concept: string;
  /** The axis and member the fact carries; absent for a fact with no dimension. */
  axis?: string;
  member?: string;
}

interface CaptiveArm {
  /** The arm's own CIK: it files 10-Qs and 10-Ks as a registrant of its own. */
  cik: string;
  arm: string;
  short: string;
  /** Where the debt split comes from: the parent's own tags for the industrial business, or the arm's own borrowings. */
  debt: { from: "parent" | "arm"; label: string; picks: DebtPick[] };
  /** True where the parent's saved operating income adds back interest expense (the arm's with it), so the arm's comes off too. */
  interestInOperatingIncome: boolean;
  /** The industrial multiple: the starting peers' median EV / EBITDA less the ones named, or an industry figure. */
  multiple: { from: "peers"; exclude: Record<string, string> } | { from: "industry"; industry: string; reason: string };
}

/** A peer that consolidates its own finance arm carries the same mix of two businesses this view takes apart. */
export const FINANCE_ARM_PEER_REASON = "consolidates its own finance arm, so its EV / EBITDA mixes the two businesses this view separates";

export const CAPTIVE_ARMS = {
  DE: {
    cik: "0000027673",
    arm: "John Deere Capital Corporation",
    short: "John Deere Capital",
    debt: {
      from: "arm",
      label: "John Deere Capital's borrowings",
      picks: [{ concept: "jdcc:ShortTermBorrowingsIncludingLongTermDebtCurrentAndShortTermSecuritizationBorrowings" }, { concept: "jdcc:LongTermDebtAndFinanceLeasesNoncurrent" }],
    },
    interestInOperatingIncome: true,
    multiple: { from: "peers", exclude: {} },
  },
  GM: {
    cik: "0000804269",
    arm: "General Motors Financial Company, Inc.",
    short: "GM Financial",
    debt: {
      from: "parent",
      label: "Automotive debt",
      picks: [
        { concept: "us-gaap:DebtCurrent", axis: "gm:BusinessGroupAxis", member: "gm:AutomotiveMember" },
        { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", axis: "gm:BusinessGroupAxis", member: "gm:AutomotiveMember" },
      ],
    },
    interestInOperatingIncome: false,
    multiple: {
      from: "industry",
      industry: "Auto Parts",
      reason:
        "The index has no other carmaker without a finance arm of its own or a growth premium (Tesla trades at over 100 times EBITDA), so the multiple is Damodaran's for US auto parts makers, who sell into the same car cycle GM does.",
    },
  },
  CAT: {
    cik: "0000764764",
    arm: "Caterpillar Financial Services Corporation",
    short: "Cat Financial",
    debt: {
      from: "parent",
      label: "Machinery, Power & Energy debt",
      picks: [
        { concept: "us-gaap:ShortTermBorrowings", axis: "srt:ProductOrServiceAxis", member: "cat:MachineryPowerEnergyMember" },
        { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligationsCurrent", axis: "srt:ProductOrServiceAxis", member: "cat:MachineryPowerEnergyMember" },
        { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", axis: "srt:ProductOrServiceAxis", member: "cat:MachineryPowerEnergyMember" },
      ],
    },
    interestInOperatingIncome: false,
    multiple: {
      from: "peers",
      exclude: { HON: "spun off its aerospace business in June 2026, so its saved EV / EBITDA puts the smaller company's value over EBITDA that still holds aerospace" },
    },
  },
} as const satisfies Record<string, CaptiveArm>;

export type CaptiveTicker = keyof typeof CAPTIVE_ARMS;

// ── Sources ──────────────────────────────────────────────────────────────────

const MILLION = 1_000_000;
const m = (value: number): string => (value / MILLION).toLocaleString("en-US", { maximumFractionDigits: 0 });
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** A figure from the arm's (or the parent's) own filing, as the sources panel shows a reported figure. */
export function filedSource(figure: LensFiledFigure): FigureSource {
  const dims = figure.dimensions ? Object.values(figure.dimensions).map((member) => member.replace(/^\w+:/, "")) : [];
  return {
    kind: "reported",
    tag: dims.length ? `${figure.tag} [${dims.join(", ")}]` : figure.tag,
    form: figure.form,
    filed: figure.filed,
    accession: figure.accession,
    url: filingUrl(figure.cik, figure.accession),
    ...(figure.start ? { start: figure.start } : {}),
    end: figure.end,
  };
}

/** A worked figure: its formula, with each term's value, tag and filing written into it. In millions, or per share to the decimals given. */
export function workedSource(figure: LensWorkedFigure, perShareDecimals?: number): FigureSource {
  const show = (value: number): string => (perShareDecimals === undefined ? m(value) : value.toFixed(Math.max(perShareDecimals, decimalsOf(value))));
  const unit = perShareDecimals === undefined ? " million" : " per share";
  const parts = figure.terms.map((t) => `${t.op ? `${t.op} ` : ""}${show(t.figure.value)} (${t.figure.tag}, ${t.figure.form} ${t.figure.accession})`);
  return {
    kind: "derived",
    formula: `${figure.formula}: ${parts.join(" ")} = ${show(figure.value)}${unit}.`,
    terms: figure.terms.map((t) => ({ op: t.op, label: t.figure.label, display: show(t.figure.value), form: "reported" as const })),
  };
}

/** The decimals a filed per-share figure needs to be shown as filed (0.6675 → 4), up to four. */
const decimalsOf = (value: number): number => {
  for (let d = 0; d <= 4; d += 1) if (Math.abs(Math.round(value * 10 ** d) - value * 10 ** d) < 1e-6) return d;
  return 4;
};

// ── The captives' sum of the parts ───────────────────────────────────────────

/** The finance arm at its book equity: a captive lends at rates set to sell the parent's machines, which earns about its cost of equity. */
export const ARM_BOOK_MULTIPLE = 1.0;
export const ARM_BOOK_BASIS =
  "1.0x book: a captive lender prices its loans and leases to sell the parent's equipment, not to beat its cost of equity, so it is worth about what its owners have put in.";

export interface CaptiveSettings {
  industrialMultiple: number;
  armBookMultiple: number;
}

export interface CaptiveMultipleDefault {
  value: number | null;
  basis: string;
}

/** The industrial multiple's starting value and the sentence that defends it. */
export function captiveMultiple(figures: CaptiveFigures): CaptiveMultipleDefault {
  const { peers, industry, excluded, priceDate } = figures.multiple;
  const out = excluded.length ? ` ${excluded.map((e) => `${e.ticker} is left out: it ${e.reason}.`).join(" ")}` : "";
  if (industry) {
    const rule = CAPTIVE_ARMS[figures.ticker as CaptiveTicker]?.multiple;
    const reason = rule && rule.from === "industry" ? rule.reason : "";
    return {
      value: industry.evEbitda,
      basis: `${industry.evEbitda.toFixed(2)}x, ${industry.source}'s EV / EBITDA for ${industry.name} (${industry.firms} US firms, ${industry.asOf}). ${reason}${out}`,
    };
  }
  const value = peers.length ? median(peers.map((p) => p.evEbitda)) : null;
  return {
    value: finite(value) ? Math.round(value * 100) / 100 : null,
    basis: `${finite(value) ? `${value.toFixed(2)}x, the median` : "No figure: none"} of the starting peers' EV / EBITDA at the saved prices${priceDate ? ` of ${priceDate}` : ""} that do not carry a finance arm of their own (${peers.map((p) => `${p.ticker} ${p.evEbitda.toFixed(2)}x`).join(", ")}).${out}`,
  };
}

export function captiveDefaults(figures: CaptiveFigures): CaptiveSettings | null {
  const multiple = captiveMultiple(figures).value;
  return finite(multiple) ? { industrialMultiple: multiple, armBookMultiple: ARM_BOOK_MULTIPLE } : null;
}

/** The DCF's bridge items the parts bridge shares with it, in millions as the DCF's settings hold them. */
export interface DcfBridgeItems {
  minorityInterest: number;
  preferredEquity: number;
  pensionDeficit: number;
  equityInvestments: number;
}

export interface CaptiveEbitda {
  /** Consolidated EBITDA as the app evaluates it (one-off items out). */
  consolidated: PartsFigure<FigureSource>;
  /** The arm's own contribution to it: its pre-tax income, its depreciation, and its interest where the parent adds interest back. */
  arm: { label: string; figure: PartsFigure<FigureSource> }[];
  industrial: PartsFigure<FigureSource>;
}

export interface CaptiveParts {
  ticker: string;
  figures: CaptiveFigures;
  settings: CaptiveSettings;
  defaults: CaptiveSettings;
  multipleBasis: string;
  ebitda: CaptiveEbitda;
  debt: PartsFigure<FigureSource>;
  cash: PartsFigure<FigureSource>;
  input: PartsInput<FigureSource>;
  result: PartsResult<FigureSource>;
  grid: PartsGrid;
  /** Per share less the price, over the price; null without a price. */
  toPrice: number | null;
}

export interface CaptiveContext {
  company: CompanyFinancials;
  /** The statements as the app evaluates them: EBITDA after the one-off items. */
  financials: HistoricalFinancials;
  price: number | null;
  dcf: DcfBridgeItems;
}

const model = (formula: string): FigureSource => ({ kind: "model", formula });
const derived = (formula: string): FigureSource => ({ kind: "derived", formula });

/** The sum of the parts for a consolidated captive; null when it has no saved figures or no consolidated EBITDA. */
export function captiveParts(context: CaptiveContext, figures: CaptiveFigures, settings?: CaptiveSettings): CaptiveParts | null {
  const { company, financials, price, dcf } = context;
  const defaults = captiveDefaults(figures);
  const rule = CAPTIVE_ARMS[figures.ticker as CaptiveTicker];
  if (!defaults || !rule) return null;
  const chosen = settings ?? defaults;
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const consolidatedEbitda = income?.ebitda;
  if (!finite(consolidatedEbitda) || !sheet) return null;
  const sources = peerSources(company, financials, price);
  const arm = figures.arm.short;

  // EBITDA: the consolidated figure less the arm's own. Its interest comes off only where the parent's operating income adds it back.
  const armTerms: { label: string; figure: PartsFigure<FigureSource> }[] = [
    { label: `${arm}'s pre-tax income`, figure: { value: figures.pretax.value, source: workedSource(figures.pretax) } },
    ...(rule.interestInOperatingIncome ? [{ label: `${arm}'s interest expense`, figure: { value: figures.interest.value, source: workedSource(figures.interest) } }] : []),
    { label: `${arm}'s depreciation and amortization`, figure: { value: figures.depreciation.value, source: workedSource(figures.depreciation) } },
  ];
  const armTotal = armTerms.reduce((sum, t) => sum + t.figure.value, 0);
  const industrialEbitda = consolidatedEbitda - armTotal;
  const ebitda: CaptiveEbitda = {
    consolidated: { value: consolidatedEbitda, source: sources.ebitda },
    arm: armTerms,
    industrial: {
      value: industrialEbitda,
      source: derived(
        `Consolidated EBITDA ${m(consolidatedEbitda)} less ${arm}'s own: ${armTerms.map((t) => `${lowerFirst(t.label.replace(`${arm}'s `, ""))} ${m(t.figure.value)}`).join(", ")} (from its own filings, the twelve months to ${figures.date})${
          rule.interestInOperatingIncome ? `; its interest comes off because ${company.identity.name}'s operating income here is pre-tax income plus interest expense, the arm's with it` : ""
        } = ${m(industrialEbitda)} million.`,
      ),
    },
  };

  // Debt: the industrial business's own, as tagged, or the consolidated debt less the arm's borrowings.
  let debt: PartsFigure<FigureSource>;
  if (figures.industrialDebt) {
    debt = { value: figures.industrialDebt.value, source: workedSource(figures.industrialDebt) };
  } else {
    const total = sheet.totalDebt;
    const armDebt = figures.armDebt;
    if (!total || !armDebt) return null;
    const value = total.value - armDebt.value;
    debt = {
      value,
      source: derived(
        `Total debt ${m(total.value)} (${company.identity.name}'s balance sheet at ${sheet.date}) less ${armDebt.label} ${m(armDebt.value)} (${armDebt.terms.map((t) => `${t.figure.tag} ${m(t.figure.value)}`).join(" + ")}, ${armDebt.terms[0]!.figure.form} ${armDebt.terms[0]!.figure.accession}) = ${m(value)} million: the equipment business's debt and that of the finance companies other than ${arm}.`,
      ),
    };
  }

  // Cash: the consolidated cash and short-term investments less the arm's own.
  const cashValue = (sheet.cashAndCashEquivalents?.value ?? 0) + (sheet.shortTermInvestments?.value ?? 0);
  const industrialCash = cashValue - figures.cash.value;
  const cash: PartsFigure<FigureSource> = {
    value: industrialCash,
    source: derived(
      `Cash ${m(sheet.cashAndCashEquivalents?.value ?? 0)}${sheet.shortTermInvestments ? ` and short-term investments ${m(sheet.shortTermInvestments.value)}` : ""} (balance sheet at ${sheet.date}) less ${arm}'s own cash ${m(figures.cash.value)} (${figures.cash.tag}, ${figures.cash.form} ${figures.cash.accession}) = ${m(industrialCash)} million.`,
    ),
  };

  const parts: PartInput<FigureSource>[] = [
    {
      id: "industrial",
      label: "Industrial business",
      method: "multiple",
      metric: { label: "EBITDA less the finance arm's, last twelve months", figure: ebitda.industrial },
      multiple: { value: chosen.industrialMultiple, basis: chosen.industrialMultiple === defaults.industrialMultiple ? captiveMultiple(figures).basis : "The multiple you set." },
      multipleLabel: "EV / EBITDA",
    },
    {
      id: "arm",
      label: arm,
      method: "bookMultiple",
      metric: { label: `${arm}'s equity, at ${figures.date}`, figure: { value: figures.equity.value, source: filedSource(figures.equity) } },
      multiple: { value: chosen.armBookMultiple, basis: chosen.armBookMultiple === ARM_BOOK_MULTIPLE ? ARM_BOOK_BASIS : "The multiple of book you set." },
      multipleLabel: "Price to book",
    },
  ];
  // The DCF's other bridge items, as the DCF takes them: equity-method stakes added, a pension deficit taken off.
  if (dcf.equityInvestments) {
    parts.push({
      id: "stakes",
      label: "Equity-method stakes",
      method: "faceValue",
      metric: { label: "At book, as in the DCF's bridge", figure: { value: dcf.equityInvestments * MILLION, source: model("The equity-method stakes the DCF's bridge adds, at book.") } },
    });
  }
  if (dcf.pensionDeficit) {
    parts.push({
      id: "pension",
      label: "Pension deficit",
      method: "faceValue",
      metric: { label: "A claim, as in the DCF's bridge", figure: { value: -dcf.pensionDeficit * MILLION, source: model("The pension deficit the DCF's bridge takes off, as a claim.") } },
    });
  }

  const count = shareCount(financials, price);
  const input: PartsInput<FigureSource> = {
    parts,
    bridge: {
      corporateDebt: debt,
      preferred: dcf.preferredEquity ? { value: dcf.preferredEquity * MILLION, source: model("Preferred stock as the DCF's bridge takes it.") } : null,
      noncontrollingInterests: dcf.minorityInterest ? { value: dcf.minorityInterest * MILLION, source: model("Noncontrolling interests as the DCF's bridge values them.") } : null,
      corporateCash: cash,
      shares: [{ label: "Diluted shares", figure: { value: count.shares, source: sources.dilutedShares } }],
    },
  };
  const result = valueParts(input);
  const rows: PartsAxis = { label: "Industrial EV / EBITDA", partIds: ["industrial"], field: "multiple", values: gridSteps(chosen.industrialMultiple, 1, 2, 0.5) };
  const columns: PartsAxis = { label: `${arm}'s price to book`, partIds: ["arm"], field: "multiple", values: gridSteps(chosen.armBookMultiple, 0.2, 2, 0) };
  const perShare = result.bridge.perShare;
  return {
    ticker: figures.ticker,
    figures,
    settings: chosen,
    defaults,
    multipleBasis: captiveMultiple(figures).basis,
    ebitda,
    debt,
    cash,
    input,
    result,
    grid: partsGrid(input, rows, columns),
    toPrice: finite(perShare) && finite(price) && price > 0 ? perShare / price - 1 : null,
  };
}

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

// ── The utilities' dividend discount ─────────────────────────────────────────

/** Five years of the dividends' own growth, then the terminal rate: as long as a utility's rate plan and capital plan reach. */
export const DIVIDEND_YEARS = 5;
export const DIVIDEND_YEARS_BASIS =
  "Five years: about as far as a utility's filed rate cases and capital plan reach, after which growth is held at the DCF's terminal rate.";

export interface DividendSettings {
  dividend: number;
  growth: number;
  terminalGrowth: number;
  costOfEquity: number;
}

export interface DividendDefaults extends DividendSettings {
  dividendSource: FigureSource;
  dividendBasis: string;
  growthSource: FigureSource;
  growthBasis: string;
  terminalGrowthBasis: string;
  costOfEquityBasis: string;
}

export interface UtilityContext {
  company: CompanyFinancials;
  price: number | null;
  /** The DCF's cost of equity (CAPM) and terminal growth, as decimals. */
  costOfEquity: number;
  terminalGrowth: number;
}

/** A fiscal year that ended more than this many days before the latest quarter is too old to start from. */
export const STALE_YEAR_DAYS = 450;

/** The dividend per share the view starts from, and the growth it is grown at. Null when no dividend is filed. */
export function dividendDefaults(context: UtilityContext, figures: UtilityFigures): DividendDefaults | null {
  const { company } = context;
  const name = company.identity.name;
  const year = figures.years.at(-1) ?? null;
  let dividend: number | null = null;
  let dividendSource: FigureSource | null = null;
  let dividendBasis = "";
  if (figures.ltm && figures.ltm.value > 0) {
    dividend = figures.ltm.value;
    dividendSource = workedSource(figures.ltm, 2);
    dividendBasis = `The last twelve months' dividends per share as filed, the latest dividends ${name} has declared; a quarter on its own can hold two declarations or none.`;
  } else if (year && figures.quarter && Date.parse(figures.quarter.end) - Date.parse(year.end) > STALE_YEAR_DAYS * 86_400_000) {
    dividend = figures.quarter.value * 4;
    dividendSource = derived(
      `The latest quarter's dividend per share, ${figures.quarter.value} (${figures.quarter.tag}, ${figures.quarter.form} ${figures.quarter.accession}, the quarter to ${figures.quarter.end}) × 4 = ${dividend.toFixed(2)}.`,
    );
    dividendBasis = `The dividend in force, the latest quarter's × 4: ${name}'s latest 10-K that tags a yearly figure is for the year to ${year.end}, and its 10-Qs state each quarter but not the year to date.`;
  } else if (year) {
    dividend = year.value;
    dividendSource = filedSource(year);
    dividendBasis = `The fiscal year to ${year.end} as filed: no later 10-Q states the year to date beside the same period a year earlier.`;
  } else if (figures.commonDividends) {
    const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
    const shares = sheet?.sharesOutstanding?.value;
    if (finite(shares) && shares > 0) {
      dividend = (figures.commonDividends.value * 4) / shares;
      dividendSource = derived(
        `Dividends declared to common in the quarter to ${figures.commonDividends.end}, ${m(figures.commonDividends.value)} million (${figures.commonDividends.tag}, ${figures.commonDividends.form} ${figures.commonDividends.accession}) × 4 ÷ ${(shares / MILLION).toFixed(1)} million shares outstanding at ${sheet!.date} = ${dividend.toFixed(2)}.`,
      );
      dividendBasis = `${name} does not tag a dividend per share for a recent year, so it is the latest quarter's dividends to common × 4 over the shares outstanding.`;
    }
  }
  if (!finite(dividend) || dividend <= 0 || !dividendSource) return null;

  // Growth: the dividends' own, over the fiscal years the latest 10-K states (one basis, splits restated), floored at nil.
  const first = figures.years[0];
  const span = first && year ? (Date.parse(year.end) - Date.parse(first.end)) / (365.25 * 86_400_000) : 0;
  let growth = context.terminalGrowth;
  let growthSource: FigureSource = model("The DCF's terminal growth: no run of fiscal years to measure the dividend's own growth over.");
  let growthBasis = `The DCF's terminal growth, ${(context.terminalGrowth * 100).toFixed(1)}%: ${name}'s filings tag no run of fiscal years' dividends per share to measure the dividend's own growth over.`;
  if (first && year && span >= 0.9 && first.value > 0) {
    const years = Math.round(span);
    const measured = (year.value / first.value) ** (1 / years) - 1;
    growth = Math.max(measured, 0);
    growthSource = derived(
      `(${year.value.toFixed(2)} for the fiscal year to ${year.end} ÷ ${first.value.toFixed(2)} for the fiscal year to ${first.end}) ^ (1 ÷ ${years}) − 1 = ${(measured * 100).toFixed(2)}%${measured < 0 ? ", floored at nil" : ""} (${year.tag}, ${year.form} ${year.accession}).`,
    );
    growthBasis =
      measured < 0
        ? `Nil: the dividend fell over the ${years} years the latest 10-K states, and a cut is not assumed to repeat for ever.`
        : `The dividend's own growth over the ${years} years the latest 10-K states: a regulated utility raises its dividend with its rate base, which its rate cases set years ahead.`;
  }
  return {
    dividend,
    growth,
    terminalGrowth: context.terminalGrowth,
    costOfEquity: context.costOfEquity,
    dividendSource,
    dividendBasis,
    growthSource,
    growthBasis,
    terminalGrowthBasis: "The DCF's terminal growth, so the dividend and the cash flows grow at one rate in the long run.",
    costOfEquityBasis: "The DCF's cost of equity (CAPM), so the dividends are discounted at the rate the DCF's equity is.",
  };
}

export interface DividendGrid {
  rows: { label: string; values: number[] };
  columns: { label: string; values: number[] };
  perShare: (number | null)[][];
}

export interface UtilityDividendDiscount {
  ticker: string;
  defaults: DividendDefaults;
  settings: DividendSettings;
  result: DividendDiscountResult;
  /** Why there is no value, in the view's own words; null when there is one. */
  reason: string | null;
  /** The return the price implies on the Gordon formula at the explicit growth: next year's dividend ÷ price + growth. */
  impliedReturn: number | null;
  grid: DividendGrid;
  toPrice: number | null;
}

/** The engine's answer on dividends: a payout of one, so the "FFO" it grows is the dividend itself. */
export function discountDividends(settings: DividendSettings): DividendDiscountResult & { viewReason: string | null } {
  if (!(settings.dividend > 0)) return { ...dividendDiscount({ ffoPerShare: null, payoutRatio: 1, growth: 0, years: DIVIDEND_YEARS, terminalGrowth: 0, costOfEquity: 0 }), viewReason: "No dividend is declared." };
  if (!(settings.costOfEquity > settings.terminalGrowth)) {
    return { ...dividendDiscount({ ffoPerShare: 1, payoutRatio: 1, growth: 0, years: DIVIDEND_YEARS, terminalGrowth: 1, costOfEquity: 0 }), viewReason: "The cost of equity must be above the terminal growth." };
  }
  const result = dividendDiscount({ ffoPerShare: settings.dividend, payoutRatio: 1, growth: settings.growth, years: DIVIDEND_YEARS, terminalGrowth: settings.terminalGrowth, costOfEquity: settings.costOfEquity });
  return { ...result, viewReason: result.ok ? null : result.reason };
}

export function utilityDividendDiscount(context: UtilityContext, figures: UtilityFigures, settings?: DividendSettings): UtilityDividendDiscount | null {
  const defaults = dividendDefaults(context, figures);
  if (!defaults) return null;
  const chosen: DividendSettings = settings ?? { dividend: defaults.dividend, growth: defaults.growth, terminalGrowth: defaults.terminalGrowth, costOfEquity: defaults.costOfEquity };
  const { viewReason, ...result } = discountDividends(chosen);
  const price = context.price;
  const rows = { label: "Cost of equity", values: gridSteps(chosen.costOfEquity, 0.005, 2, 0) };
  const columns = { label: "Dividend growth, years 1 to 5", values: gridSteps(chosen.growth, 0.01, 2, -0.05) };
  const perShare = rows.values.map((costOfEquity) => columns.values.map((growth) => discountDividends({ ...chosen, costOfEquity, growth }).perShare));
  const value = result.perShare;
  return {
    ticker: figures.ticker,
    defaults,
    settings: chosen,
    result,
    reason: viewReason,
    impliedReturn: finite(price) && price > 0 ? (chosen.dividend * (1 + chosen.growth)) / price + chosen.growth : null,
    grid: { rows, columns, perShare },
    toPrice: finite(value) && finite(price) && price > 0 ? value / price - 1 : null,
  };
}

