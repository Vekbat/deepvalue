// =============================================================================
// CROSS-CHECKS ON A DIFFERENT LENS (operating companies)
// Two views offered beside an operating company's lead where the DCF does not
// fit it, neither of which changes the headline or any saved value:
//
// - A sum of the parts for the captive finance industrials whose statements
//   consolidate the finance arm (Deere, GM, Caterpillar): the industrial
//   business on EV / EBITDA (its EBITDA is the consolidated figure less the
//   arm's own), the finance arm at its justified price to book,
//   (ROE − g) ÷ (ke − g) with ROE the median of its last five fiscal years',
//   and a bridge over the industrial business's own debt and cash. The
//   arithmetic is the parts engine's.
// - A three-stage dividend discount for the regulated utilities: the dividend
//   grown with the rate base (net utility plant) for five years, faded to the
//   long-run rate over the next five, then the long-run rate for ever on the
//   payout that rate supports, 1 − g ÷ ROE (ROE the median of the last five
//   fiscal years', held within 6–15%); at the DCF's cost of equity, with
//   CAPM's alone beside it where the floor set the DCF's. The earnings it reads
//   (EPS for the payout and the base, net income for each year's ROE) are
//   taken without the one-off gains and charges the filings state, after tax.
//
// The filed figures are saved in src/data/reference/lens-figures.json by
// scripts/universe/lens-figures.ts. Every figure here carries its filing or
// its formula; every default carries the sentence that defends it. Pure.
// =============================================================================

import type { CompanyFinancials, SourcedValue } from "@/data/model";
import { filingUrl } from "@/data/model";
import file from "@/data/reference/lens-figures.json";
import { median } from "@/engines/equity";
import { gridSteps, partsGrid, valueParts, type PartInput, type PartsAxis, type PartsFigure, type PartsGrid, type PartsInput, type PartsResult } from "@/engines/parts";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { shareCount } from "@/workspace/capital";
import { peerSources } from "@/workspace/peerSources";
import type { FigureSource } from "@/workspace/store";
import { figureSource } from "@/workspace/tables/statements";

// ── The saved figures ────────────────────────────────────────────────────────

/** A figure as one filing states it: its tag (and dimensions), or, where it is not tagged, the filing's own row. */
export interface LensFiledFigure {
  value: number;
  label: string;
  /** The XBRL tag; for a figure read from an untagged table, the table, the column and the row. */
  tag: string;
  /** The filer's CIK: the parent's, or the finance arm's where it files on its own. */
  cik: string;
  form: string;
  filed: string;
  accession: string;
  start?: string;
  end: string;
  dimensions?: Record<string, string>;
  /** For a figure read from an untagged table: the row as the filing prints it ($ in millions), and the document. */
  quote?: string;
  document?: string;
  /** For a figure read from an untagged table: which number in the row it is, and anything else the reading needs. */
  reading?: string;
}

/** A figure worked from filed figures, term by term (the twelve months from a fiscal year and two year-to-dates). */
export interface LensWorkedFigure {
  value: number;
  label: string;
  formula: string;
  terms: { op?: "+" | "−"; figure: LensFiledFigure }[];
}

/** One of Damodaran's US industry EV / EBITDA figures. */
export interface IndustryMultiple {
  name: string;
  firms: number;
  evEbitda: number;
  source: string;
  url: string;
  asOf: string;
}

export interface CaptivePeer {
  ticker: string;
  name: string;
  period: string;
  evEbitda: number;
  /** Where the multiple is the peer's own industrial business (its finance arm taken out the same way): how it was worked. */
  exArm?: string;
}

/** One fiscal year of a finance arm: its net income for the year and its equity at the year's start and end, each as filed. */
export interface ArmYear {
  netIncome: LensFiledFigure;
  equityStart: LensFiledFigure;
  equityEnd: LensFiledFigure;
}

export interface CaptiveFigures {
  ticker: string;
  /** The parent's latest balance sheet date, which the arm's figures are taken at. */
  date: string;
  /** The arm: its name, its own CIK where it files on its own (null where it is a segment of the parent), and what it covers. */
  arm: { name: string; short: string; cik: string | null; scope: string };
  equity: LensFiledFigure;
  /** The arm's equity a year before, for the average its return is earned on. */
  equityYearEarlier: LensFiledFigure;
  /** The arm's net income over the last twelve months. */
  netIncome: LensWorkedFigure;
  /** The arm's last five fiscal years, oldest first: each year's net income and its opening and closing equity, for the return its price to book rests on. */
  years: ArmYear[];
  /** What the arm puts into the consolidated EBITDA, line by line, over the last twelve months. */
  contribution: LensWorkedFigure[];
  /** True where the parent's saved operating income adds interest expense back (the arm's with it), so the arm's comes off. */
  interestAddedBack: boolean;
  industrialDebt: LensWorkedFigure;
  /** The industrial business's own cash, where the parent states it; else null (the consolidated less the arm's own). */
  industrialCash: LensWorkedFigure | null;
  /** The arm's own cash, where the industrial cash is the consolidated less it. */
  armCash: LensFiledFigure | null;
  multiple: {
    sic: string;
    /** Peers that make what the company makes, with no finance arm in their multiple. */
    eligible: CaptivePeer[];
    /** Starting peers left out, each with why. */
    excluded: { ticker: string; evEbitda: number | null; reason: string }[];
    /** The starting peers less those that consolidate a finance arm (and any whose saved figure is distorted): the test an industry figure must pass. */
    exCaptive: { ticker: string; evEbitda: number }[];
    /** Damodaran's figure for the industry the company's SIC code maps to in the app's table. */
    industry: IndustryMultiple;
    /** Other industry figures shown beside it, in the range. */
    alsoShown: IndustryMultiple[];
    priceDate: string | null;
  };
}

/** One candidate series of net utility plant: a tag's value at each fiscal year end, from the latest 10-K stating it. */
export interface PlantSeries {
  tag: string;
  values: LensFiledFigure[];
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
  /** Utility plant at each fiscal year end, by candidate tag in order of preference: the rate base's proxy. */
  plant: PlantSeries[];
  /**
   * Equity at the fiscal year end before the earliest saved balance sheet, on the saved sheet's basis (its tag; or total
   * equity less noncontrolling interests where the saved figure is worked so), with preferred stock where the saved
   * sheets take it off: the opening of the first of the five years' returns on equity. Null where not filed.
   */
  openingEquity: { equity: LensFiledFigure; minority?: LensFiledFigure | null; preferred: LensFiledFigure | null } | null;
  /** The one-off gains and charges the filings state for the fiscal years and year-to-dates the view's earnings span. */
  oneOffs?: OneOffItem[];
  /** What the plant measure includes beyond the regulated business the company builds, with the filing's words. */
  plantNotes?: PlantNote[];
}

/** A business or plant bought in the years measured, or an arm outside rate regulation, that the plant measure includes. */
export interface PlantNote {
  kind: "acquisition" | "non-regulated";
  /** The view's words for what it includes. */
  words: string;
  sources: { quote: string; cik: string; form: string; filed: string; accession: string; document: string }[];
}

/**
 * A one-off gain or charge a filing states in words, for one period: an impairment or write-off, a gain or loss on
 * selling a business or an investment, a restructuring, or a legal or wildfire claim and its recovery, at any size.
 * Saved as the filing states it; the after-tax figure is worked here.
 */
export interface OneOffItem {
  /** "year": the fiscal year to `end`; "year to date": a 10-Q's year to date to `end`. */
  window: "year" | "year to date";
  end: string;
  label: string;
  /** "after tax" where the filing states the after-tax amount; "pre-tax" where it states only the pre-tax one. */
  basis: "after tax" | "pre-tax";
  /** The amount on that basis, in dollars: positive a gain, negative a charge; the sum of the terms. */
  stated: number;
  /** Each amount summed, as the quote prints it, with its sign: "+ $966 million", "− $36 million". */
  terms: string[];
  /** The filing's words, each fragment in the document word for word. */
  quote: string[];
  cik: string;
  form: string;
  filed: string;
  accession: string;
  document: string;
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

// ── The captives: who the arm is, where its figures come from ───────────────

export interface Pick {
  concept: string;
  /** The axis and member the fact carries; absent for a fact with no dimension. */
  axis?: string;
  member?: string;
}

/** An arm that files with the SEC on its own: its figures from its own filings, the industrial debt from the parent's tags. */
export interface FilingArm {
  from: "armFilings";
  cik: string;
  name: string;
  short: string;
  debt: { label: string; picks: Pick[] };
}

/** An arm that is a segment of the parent: its figures from the parent's segment tags and its supplemental statements. */
export interface SegmentArm {
  from: "parentSegment";
  name: string;
  short: string;
  /** The segment's facts carry exactly these dimensions. */
  dimensions: Record<string, string>;
}

export interface CaptiveRule {
  arm: FilingArm | SegmentArm;
  scope: string;
  interestAddedBack: boolean;
  /** Damodaran industries shown beside the one the SIC code maps to. */
  alsoShown: string[];
  /** Starting peers that make something else, left out of the multiple (but kept in the dominance test), each with why. */
  unlike: Record<string, string>;
  /** Starting peers whose saved figure is distorted, left out of the multiple and the test, each with why. */
  distorted: Record<string, string>;
  /** Peers that consolidate a finance arm valued on their own industrial business, the arm taken out the same way. */
  exArmPeers: string[];
}

/** A peer that consolidates its own finance arm carries the same mix of two businesses this view takes apart. */
export const FINANCE_ARM_PEER_REASON = "consolidates its own finance arm, so its EV / EBITDA mixes the two businesses this view separates";
const NOT_AN_AUTOMAKER = "is not an automaker, so its multiple prices a different business";

export const CAPTIVE_RULES = {
  DE: {
    arm: {
      from: "parentSegment",
      name: "Deere's Financial Services",
      short: "Financial Services",
      dimensions: { "srt:ConsolidationItemsAxis": "us-gaap:OperatingSegmentsMember", "us-gaap:StatementBusinessSegmentsAxis": "de:FinancialServicesSegmentMember" },
    },
    scope:
      "John Deere Capital Corporation and Deere's other finance companies, as the supplemental consolidating data in Deere's 10-Q and 10-K set them apart from the equipment operations",
    interestAddedBack: true,
    alsoShown: ["Farming/Agriculture"],
    unlike: {},
    distorted: {},
    exArmPeers: [],
  },
  GM: {
    arm: {
      from: "armFilings",
      cik: "0000804269",
      name: "General Motors Financial Company, Inc.",
      short: "GM Financial",
      debt: {
        label: "Automotive debt",
        picks: [
          { concept: "us-gaap:DebtCurrent", axis: "gm:BusinessGroupAxis", member: "gm:AutomotiveMember" },
          { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", axis: "gm:BusinessGroupAxis", member: "gm:AutomotiveMember" },
        ],
      },
    },
    scope: "General Motors Financial Company, which files its own 10-Q and 10-K",
    interestAddedBack: false,
    alsoShown: ["Auto Parts"],
    unlike: {
      TSLA: "is priced on growth beyond making cars, not as a mass-market automaker",
      APTV: NOT_AN_AUTOMAKER,
      CMI: NOT_AN_AUTOMAKER,
      ETN: NOT_AN_AUTOMAKER,
      WAB: NOT_AN_AUTOMAKER,
      BWA: NOT_AN_AUTOMAKER,
    },
    distorted: {},
    exArmPeers: ["F"],
  },
  CAT: {
    arm: {
      from: "armFilings",
      cik: "0000764764",
      name: "Caterpillar Financial Services Corporation",
      short: "Cat Financial",
      debt: {
        label: "Machinery, Power & Energy debt",
        picks: [
          { concept: "us-gaap:ShortTermBorrowings", axis: "srt:ProductOrServiceAxis", member: "cat:MachineryPowerEnergyMember" },
          { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligationsCurrent", axis: "srt:ProductOrServiceAxis", member: "cat:MachineryPowerEnergyMember" },
          { concept: "us-gaap:LongTermDebtAndCapitalLeaseObligations", axis: "srt:ProductOrServiceAxis", member: "cat:MachineryPowerEnergyMember" },
        ],
      },
    },
    scope: "Caterpillar Financial Services Corporation, which files its own 10-Q and 10-K",
    interestAddedBack: false,
    alsoShown: [],
    unlike: {},
    distorted: { HON: "spun off its aerospace business in June 2026, so its saved EV / EBITDA puts the smaller company's value over EBITDA that still holds aerospace" },
    exArmPeers: [],
  },
} as const satisfies Record<string, CaptiveRule>;

export type CaptiveTicker = keyof typeof CAPTIVE_RULES;

/** A peer's finance arm, taken out of it the same way when it is valued on its own industrial business: Ford Credit files its own 10-Q and 10-K. */
export const PEER_ARMS = {
  F: {
    cik: "0000038009",
    name: "Ford Motor Credit Company LLC",
    short: "Ford Credit",
  },
} as const;

// ── Sources ──────────────────────────────────────────────────────────────────

const MILLION = 1_000_000;
const DAY = 86_400_000;
const m = (value: number): string => (value / MILLION).toLocaleString("en-US", { maximumFractionDigits: 0 });
const pct = (value: number, decimals = 1): string => `${(value * 100).toFixed(decimals)}%`;
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
/** "GM Financial's", "Financial Services'". */
export const possessive = (name: string): string => (name.endsWith("s") ? `${name}'` : `${name}'s`);
const model = (formula: string): FigureSource => ({ kind: "model", formula });
const derived = (formula: string): FigureSource => ({ kind: "derived", formula });

/** Where a filed figure is from, in words: its tag and filing, or the untagged row it was read from. */
const whereFrom = (figure: LensFiledFigure): string =>
  figure.quote ? `read from ${figure.form} ${figure.accession}, ${figure.tag}: "${figure.quote}"${figure.reading ? `, ${figure.reading}` : ""}` : `${figure.tag}, ${figure.form} ${figure.accession}`;

/** A figure from a filing, as the sources panel shows a reported figure; a figure read from an untagged table carries its row. */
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
    ...(figure.quote
      ? { note: `Not tagged: read from ${figure.document ?? "the filing"}, whose row reads "${figure.quote}" ($ in millions)${figure.reading ? `; ${figure.reading}` : ""}.` }
      : {}),
  };
}

const termWords = (t: LensWorkedFigure["terms"][number], show: (value: number) => string): string => `${t.op ? `${t.op} ` : ""}${show(t.figure.value)} (${whereFrom(t.figure)})`;

/** A worked figure: its formula, with each term's value, tag and filing written into it. In millions, or per share to the decimals given. */
export function workedSource(figure: LensWorkedFigure, perShareDecimals?: number): FigureSource {
  if (figure.terms.length === 1 && !figure.terms[0]!.op) return filedSource(figure.terms[0]!.figure);
  const show = (value: number): string => (perShareDecimals === undefined ? m(value) : value.toFixed(Math.max(perShareDecimals, decimalsOf(value))));
  const unit = perShareDecimals === undefined ? " million" : " per share";
  return {
    kind: "derived",
    formula: `${figure.formula}: ${figure.terms.map((t) => termWords(t, show)).join(" ")} = ${show(figure.value)}${unit}.`,
    terms: figure.terms.map((t) => ({ op: t.op, label: t.figure.label, display: show(t.figure.value), form: "reported" as const })),
  };
}

/** A worked figure in millions, in words: its formula, each term with its filing, and the result. */
const workedWords = (figure: LensWorkedFigure): string => `${figure.formula}: ${figure.terms.map((t) => termWords(t, m)).join(" ")} = ${m(figure.value)} million`;

/** The decimals a filed per-share figure needs to be shown as filed (0.6675 → 4), up to four. */
const decimalsOf = (value: number): number => {
  for (let d = 0; d <= 4; d += 1) if (Math.abs(Math.round(value * 10 ** d) - value * 10 ** d) < 1e-6) return d;
  return 4;
};

// ── The captives' industrial multiple ────────────────────────────────────────

/** The fewest peers whose median sets a multiple, as for the parts managers' fee multiple; below it, the industry figure. */
export const MIN_PEERS = 3;
/** An industry figure more than this many times the ex-captive peers' median is taken to be set by one company that dominates it. */
export const DOMINANCE_RATIO = 2;

export interface CaptiveMultiple {
  value: number | null;
  kind: "peers" | "industry" | "indicative";
  basis: string;
  /** Every figure the view sets beside the one it uses, low to high. */
  range: { label: string; value: number }[];
  /** True where the industry figure fails the dominance test. */
  dominated: boolean;
  /** The median of the starting peers less finance arms, the dominance test's yardstick. */
  exCaptiveMedian: number | null;
  /** The starting peers above DOMINANCE_RATIO times that median: the companies that drive the test. */
  dominant: { ticker: string; evEbitda: number }[];
}

const two = (value: number): number => Math.round(value * 100) / 100;
const peerList = (peers: { ticker: string; evEbitda: number }[]): string => peers.map((p) => `${p.ticker} ${p.evEbitda.toFixed(2)}x`).join(", ");
const industryWords = (i: IndustryMultiple): string => `${i.source}'s US ${i.name} figure, ${i.evEbitda.toFixed(2)}x (${i.firms} firms, ${i.asOf})`;

/**
 * The industrial multiple's starting value, how it was chosen, and the range beside it. At least three peers that make
 * what the company makes without a finance arm in their multiple set it (their median); else Damodaran's figure for the
 * company's own industry, unless one company dominates that figure (more than twice the ex-captive peers' median), in
 * which case the like-for-like peers lead, labelled indicative.
 */
export function captiveMultiple(figures: CaptiveFigures): CaptiveMultiple {
  const { eligible, excluded, exCaptive, industry, alsoShown, priceDate, sic } = figures.multiple;
  const exMedianRaw = exCaptive.length ? median(exCaptive.map((p) => p.evEbitda)) : null;
  const exCaptiveMedian = finite(exMedianRaw) ? two(exMedianRaw) : null;
  const dominated = finite(exCaptiveMedian) && industry.evEbitda > DOMINANCE_RATIO * exCaptiveMedian;
  const out = excluded.length ? ` Left out: ${excluded.map((e) => `${e.ticker}${finite(e.evEbitda) ? ` (${e.evEbitda.toFixed(2)}x)` : ""}, which ${e.reason}`).join("; ")}.` : "";
  const prices = priceDate ? ` at the saved prices of ${priceDate}` : "";
  const peersLead = eligible.length >= MIN_PEERS;
  const range: { label: string; value: number }[] = [
    ...eligible.map((p) => ({ label: `${p.ticker}${p.exArm ? " without its finance arm" : ""}`, value: p.evEbitda })),
    ...(dominated ? [] : [{ label: `Damodaran ${industry.name}`, value: industry.evEbitda }]),
    ...alsoShown.map((i) => ({ label: `Damodaran ${i.name}`, value: i.evEbitda })),
    ...(!peersLead && finite(exCaptiveMedian) ? [{ label: "Starting peers less finance arms, median", value: exCaptiveMedian }] : []),
  ].sort((a, b) => a.value - b.value);
  const dominant = dominated ? exCaptive.filter((p) => p.evEbitda > DOMINANCE_RATIO * exCaptiveMedian!).map((p) => ({ ticker: p.ticker, evEbitda: p.evEbitda })) : [];
  const base = { range, dominated, exCaptiveMedian, dominant };
  if (peersLead) {
    const value = two(median(eligible.map((p) => p.evEbitda))!);
    return { ...base, value, kind: "peers", basis: `${value.toFixed(2)}x, the median EV / EBITDA of ${eligible.length} peers${prices} (${peerList(eligible)}), at least the ${MIN_PEERS} a median needs.${out}` };
  }
  const few = eligible.length
    ? `Only ${eligible.length} peer${eligible.length === 1 ? "" : "s"} make${eligible.length === 1 ? "s" : ""} what the company makes without a finance arm in the multiple, fewer than the ${MIN_PEERS} a median needs`
    : `No peer makes what the company makes without a finance arm in the multiple`;
  if (!dominated) {
    return { ...base, value: industry.evEbitda, kind: "industry", basis: `${industry.evEbitda.toFixed(2)}x, ${industryWords(industry)}, the industry the company's SIC code (${sic}) maps to. ${few}, so the industry figure leads.${out}` };
  }
  const test = `${industryWords(industry)}, the industry its SIC code (${sic}) maps to, is not used: it is more than ${DOMINANCE_RATIO} times the median of the starting peers less finance arms (${exCaptiveMedian!.toFixed(2)}x: ${peerList(exCaptive)}), so one company dominates it${
    dominant.length === 1 ? `: ${dominant[0]!.ticker}, at ${dominant[0]!.evEbitda.toFixed(2)}x the only starting peer above ${DOMINANCE_RATIO} times their median, drives the test alone` : dominant.length ? `: ${peerList(dominant)} are the starting peers above ${DOMINANCE_RATIO} times their median` : ""
  }`;
  if (!eligible.length) return { ...base, value: null, kind: "indicative", basis: `No multiple: ${test}, and ${lowerFirst(few)}.${out}` };
  const value = two(median(eligible.map((p) => p.evEbitda))!);
  const which = eligible.length === 1 ? "one peer" : `${eligible.length} peers`;
  return {
    ...base,
    value,
    kind: "indicative",
    basis: `${value.toFixed(2)}x, ${which}, indicative: ${eligible.map((p) => `${p.ticker} ${p.evEbitda.toFixed(2)}x${p.exArm ? `, ${p.exArm.split(":")[0]} (the working opens from its row in the table of multiples)` : ""}`).join("; ")}. ${test}.${out}`,
  };
}

// ── One-off gains and charges ────────────────────────────────────────────────

/**
 * The US federal statutory rate, for a one-off whose filing states only the pre-tax amount: the same 21% as the parts
 * view's STATUTORY_TAX_RATE (kinds/parts.ts, not imported here: it pulls in server-only text readers).
 */
export const STATUTORY_TAX_RATE = 0.21;

const TAX_WORDS = `${(STATUTORY_TAX_RATE * 100).toFixed(0)}%, the US federal statutory rate`;

/** A one-off's effect on net income after tax, in dollars: as stated, or the pre-tax amount × (1 − the statutory rate). */
export const oneOffAfterTax = (item: OneOffItem): number => (item.basis === "after tax" ? item.stated : item.stated * (1 - STATUTORY_TAX_RATE));

const quoteWords = (item: OneOffItem): string => item.quote.map((q) => `"${q}"`).join(" … ");
const amountWords = (item: OneOffItem): string => (item.terms.length > 1 ? `${item.terms.join(" ")} = ${m(item.stated)} million` : `${m(item.stated)} million`);

/** Where a one-off is from and how its after-tax figure is worked: the quote, the accession, and the rate where the filing states no after-tax figure. */
export function oneOffSource(item: OneOffItem): FigureSource {
  const period = item.window === "year" ? `the fiscal year to ${item.end}` : `the year to date to ${item.end}`;
  if (item.basis === "after tax") {
    return {
      kind: "reported",
      tag: "Stated in words",
      form: item.form,
      filed: item.filed,
      accession: item.accession,
      url: filingUrl(item.cik, item.accession),
      end: item.end,
      note: `Not tagged: ${item.document} says ${quoteWords(item)}. ${item.label}, ${period}: ${amountWords(item)} after tax, as stated.`,
    };
  }
  return derived(
    `${item.label}, ${period}: ${amountWords(item)} pre-tax (${item.form} ${item.accession}, ${item.document}: ${quoteWords(item)}), × (1 − ${TAX_WORDS}, the filing stating no after-tax figure) = ${m(oneOffAfterTax(item))} million after tax.`,
  );
}

/** The saved one-offs for one window and period end. */
const oneOffsAt = (items: OneOffItem[], window: OneOffItem["window"], end: string): OneOffItem[] => items.filter((i) => i.window === window && i.end === end);

/** The same date a year earlier: the start of the year to date the twelve months take off. */
const yearEarlier = (date: string): string => `${Number(date.slice(0, 4)) - 1}${date.slice(4)}`;

/** One-offs summed into a period's net income: each with the sign it takes in the period ("+" or "−"). */
export interface OneOffTerm {
  op: "+" | "−";
  item: OneOffItem;
}

/** The net of the terms after tax, in dollars, and the terms in words. */
function oneOffNet(terms: OneOffTerm[]): { net: number; words: string } {
  const net = terms.reduce((total, t) => total + (t.op === "+" ? 1 : -1) * oneOffAfterTax(t.item), 0);
  const words = terms
    .map((t, i) => `${i ? `${t.op} ` : t.op === "−" ? "− " : ""}${t.item.label} (${t.item.window === "year" ? `fiscal year to ${t.item.end}` : `year to date to ${t.item.end}`}), ${m(oneOffAfterTax(t.item))} million`)
    .join(" ");
  return { net, words };
}

/**
 * The one-offs in the last twelve months: the fiscal year's, plus the latest year to date's, less the same year to
 * date a year earlier, the way the twelve months' net income is worked; the fiscal year's alone where the twelve
 * months are the fiscal year.
 */
export function ltmOneOffTerms(items: OneOffItem[], fiscalYearEnd: string, ltmEnd: string | null): OneOffTerm[] {
  const year = oneOffsAt(items, "year", fiscalYearEnd).map((item) => ({ op: "+" as const, item }));
  if (!ltmEnd || ltmEnd === fiscalYearEnd) return year;
  const toDate = oneOffsAt(items, "year to date", ltmEnd).map((item) => ({ op: "+" as const, item }));
  const prior = oneOffsAt(items, "year to date", yearEarlier(ltmEnd)).map((item) => ({ op: "−" as const, item }));
  return [...year, ...toDate, ...prior];
}

// ── Five years' return on equity ─────────────────────────────────────────────

/** How many fiscal years the return on equity behind a long-run figure is the median of: no single year sets it. */
export const ROE_YEARS = 5;

/** One fiscal year's return on equity: net income over the average of the year's opening and closing equity. */
export interface RoeYear {
  /** The fiscal year's end. */
  end: string;
  /** Net income without the year's stated one-offs (as filed where there are none). */
  netIncome: number;
  /** The one-offs' net after tax taken out, in dollars (a gain positive); 0 where none. */
  oneOff: number;
  averageEquity: number;
  roe: number;
  /** The working, each figure with its filing. */
  source: FigureSource;
}

/** The median of the years' returns, and the years it was taken over. */
export interface FiveYearRoe {
  years: RoeYear[];
  median: number;
}

const fiscal = (end: string): string => `fiscal ${end.slice(0, 4)}`;
const yearList = (years: RoeYear[]): string => years.map((y) => `${fiscal(y.end)} ${pct(y.roe, 1)}`).join(", ");

/** One year's return: net income ÷ ((opening + closing equity) ÷ 2), each term in words with where it is from. */
function roeYear(
  end: string,
  netIncome: { value: number; words: string },
  opening: { value: number; words: string },
  closing: { value: number; words: string },
  equityWords: string,
  oneOffs: OneOffTerm[] = [],
): RoeYear {
  const averageEquity = (opening.value + closing.value) / 2;
  const off = oneOffs.length ? oneOffNet(oneOffs) : null;
  const earned = netIncome.value - (off?.net ?? 0);
  const roe = earned / averageEquity;
  const filed = `${m(netIncome.value)} million (${netIncome.words})`;
  const without = off
    ? `${filed}, ${off.net > 0 ? "less" : "plus"} the year's one-offs after tax, ${m(Math.abs(off.net))} million net (${off.words}), = ${m(earned)} million`
    : filed;
  return {
    end,
    netIncome: earned,
    oneOff: off?.net ?? 0,
    averageEquity,
    roe,
    source: {
      kind: "derived",
      formula: `Net income for the fiscal year to ${end}, ${without}, ÷ average ${equityWords}, (${m(opening.value)} at the year's start (${opening.words}) + ${m(closing.value)} at its end (${closing.words})) ÷ 2 = ${m(averageEquity)} million: ${pct(roe, 2)}.`,
      terms: [
        { label: "Net income", display: `${m(netIncome.value)} million`, form: "reported" },
        ...(off ? [{ op: (off.net > 0 ? "−" : "+") as "−" | "+", label: "One-offs after tax", display: `${m(Math.abs(off.net))} million`, form: "derived" as const }] : []),
        { op: "÷", label: `Average ${equityWords}`, display: `${m(averageEquity)} million`, form: "derived" },
      ],
    },
  };
}

function fiveYear(years: RoeYear[]): FiveYearRoe | null {
  const used = years.slice(-ROE_YEARS);
  const mid = median(used.map((y) => y.roe));
  return used.length && mid !== null ? { years: used, median: mid } : null;
}

// ── The captives' finance arm at its justified price to book ────────────────

export const ARM_BOOK_MIN = 0.8;
export const ARM_BOOK_MAX = 1.6;

export interface ArmBook {
  /** The multiple in use: the justified figure held within the bounds. */
  value: number;
  /** (ROE − g) ÷ (ke − g) before the bounds; null where ke is not above g. */
  justified: number | null;
  /** Which bound sets the multiple in use, where one does. */
  held: "ceiling" | "floor" | null;
  /** The median of the arm's last five fiscal years' returns on equity. */
  roe: number;
  years: RoeYear[];
  /** The parent's cost of equity and the growth the justified multiple uses. */
  costOfEquity: number;
  growth: number;
  basis: string;
}

/** The justified price to book of a lender: (ROE − g) ÷ (ke − g), held within 0.8–1.6x. */
export function justifiedBook(roe: number, costOfEquity: number, growth: number): { value: number; justified: number | null } {
  const justified = costOfEquity > growth ? (roe - growth) / (costOfEquity - growth) : null;
  return { value: two(Math.min(Math.max(justified ?? 1, ARM_BOOK_MIN), ARM_BOOK_MAX)), justified };
}

/** Each of the arm's fiscal years' return on equity, from its filed net income and opening and closing equity. */
export function armYears(figures: { years: ArmYear[] }): RoeYear[] {
  const words = (figure: LensFiledFigure): { value: number; words: string } => ({ value: figure.value, words: whereFrom(figure) });
  return figures.years.map((y) => roeYear(y.netIncome.end, words(y.netIncome), words(y.equityStart), words(y.equityEnd), "equity"));
}

/** The median of the arm's last five fiscal years' returns on equity, with the years. */
export function armRoe(figures: { years: ArmYear[] }): FiveYearRoe {
  const roe = fiveYear(armYears(figures));
  if (!roe) throw new Error("The finance arm has no fiscal year's return on equity saved.");
  return roe;
}

/** The arm's justified price to book: ROE the median of its last five fiscal years', ke the parent's, g the DCF's terminal growth. */
export function armBook(figures: CaptiveFigures, costOfEquity: number, terminalGrowth: number): ArmBook {
  const { years, median: roe } = armRoe(figures);
  const { value, justified } = justifiedBook(roe, costOfEquity, terminalGrowth);
  const bound = justified === null ? null : justified > ARM_BOOK_MAX ? "ceiling" : justified < ARM_BOOK_MIN ? "floor" : null;
  const held =
    justified === null
      ? " (no justified figure: the cost of equity is not above the growth, so book)"
      : justified > ARM_BOOK_MAX
        ? `, held at the ${ARM_BOOK_MAX.toFixed(1)}x ceiling`
        : justified < ARM_BOOK_MIN
          ? `, held at the ${ARM_BOOK_MIN.toFixed(1)}x floor`
          : "";
  const arm = figures.arm.short;
  return {
    value,
    justified,
    held: bound,
    roe,
    years,
    costOfEquity,
    growth: terminalGrowth,
    basis: `${value.toFixed(2)}x book: ${possessive(arm)} justified price to book, (ROE − g) ÷ (ke − g) = (${pct(roe)} − ${pct(terminalGrowth)}) ÷ (${pct(costOfEquity, 2)} − ${pct(terminalGrowth)})${
      justified !== null ? ` = ${justified.toFixed(2)}x` : ""
    }${held}. ROE is the median of its last ${years.length} fiscal years' returns, each its net income over its average equity (${yearList(years)}), so no single year sets it; ke is the parent's cost of equity in the DCF and g the DCF's terminal growth. A lender that earns more than its cost of equity is worth more than its book, and the ${ARM_BOOK_MIN.toFixed(1)}–${ARM_BOOK_MAX.toFixed(1)}x bounds keep the value from resting on the return alone.`,
  };
}

// ── The captives' sum of the parts ───────────────────────────────────────────

export interface CaptiveSettings {
  industrialMultiple: number;
  armBookMultiple: number;
}

/** The DCF's bridge items the parts bridge shares with it, in millions as the DCF's settings hold them. */
export interface DcfBridgeItems {
  minorityInterest: number;
  preferredEquity: number;
  pensionDeficit: number;
  equityInvestments: number;
}

/** The one-off items the models add back to EBITDA, in millions, as the workspace holds them. */
export interface EbitdaAddBacks {
  apply: boolean;
  restructuring: number;
  impairment: number;
  disposalGains: number;
  leaseCosts: number;
  other: number;
}

export interface CaptiveContext {
  company: CompanyFinancials;
  /** The statements as the app evaluates them: EBITDA after the one-off items. */
  financials: HistoricalFinancials;
  price: number | null;
  dcf: DcfBridgeItems;
  /** The parent's cost of equity in the DCF and the DCF's terminal growth, as decimals. */
  costOfEquity: number;
  terminalGrowth: number;
  addBacks: EbitdaAddBacks | null;
}

export interface CaptiveEbitda {
  /** Consolidated EBITDA as the app evaluates it (one-off items out). */
  consolidated: PartsFigure<FigureSource>;
  /** The arm's own contribution to it. */
  arm: { label: string; figure: PartsFigure<FigureSource> }[];
  industrial: PartsFigure<FigureSource>;
  /** Consolidated EBITDA as filed, where the models' figure adds one-off items back to it; else null. */
  filed: PartsFigure<FigureSource> | null;
  /** The items added back, in dollars (a gain taken off is negative), by name. */
  addBacks: { label: string; value: number }[];
}

export interface CaptiveParts {
  ticker: string;
  figures: CaptiveFigures;
  settings: CaptiveSettings;
  defaults: CaptiveSettings;
  multiple: CaptiveMultiple;
  armBook: ArmBook;
  ebitda: CaptiveEbitda;
  input: PartsInput<FigureSource>;
  result: PartsResult<FigureSource>;
  grid: PartsGrid;
  /** Per share less the price, over the price; null without a price. */
  toPrice: number | null;
  /** The same settings on filed EBITDA (the one-off items left in), where the models add any back; a stated sensitivity. */
  onFiledEbitda: { industrialEbitda: number; perShare: number | null; toPrice: number | null } | null;
}

const ADD_BACKS: { key: keyof Omit<EbitdaAddBacks, "apply">; label: string; sign: 1 | -1 }[] = [
  { key: "restructuring", label: "Restructuring charges", sign: 1 },
  { key: "impairment", label: "Impairment charges", sign: 1 },
  { key: "disposalGains", label: "Gains on disposals, taken off", sign: -1 },
  { key: "leaseCosts", label: "Lease costs, taken off", sign: -1 },
  { key: "other", label: "Other items", sign: 1 },
];

/** The sum of the parts for a consolidated captive; null when it has no multiple or no consolidated EBITDA. */
export function captiveParts(context: CaptiveContext, figures: CaptiveFigures, settings?: CaptiveSettings): CaptiveParts | null {
  const { company, financials, price, dcf } = context;
  const multiple = captiveMultiple(figures);
  const book = armBook(figures, context.costOfEquity, context.terminalGrowth);
  if (!finite(multiple.value)) return null;
  const defaults: CaptiveSettings = { industrialMultiple: multiple.value, armBookMultiple: book.value };
  const chosen = settings ?? defaults;
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const consolidatedEbitda = income?.ebitda;
  if (!finite(consolidatedEbitda)) return null;
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const sources = peerSources(company, financials, price);
  const arm = figures.arm.short;

  // EBITDA: the consolidated figure less the arm's own.
  const armTerms = figures.contribution.map((c) => ({ label: `${possessive(arm)} ${lowerFirst(c.label)}`, figure: { value: c.value, source: workedSource(c) } }));
  const armTotal = armTerms.reduce((sum, t) => sum + t.figure.value, 0);
  const industrialEbitda = consolidatedEbitda - armTotal;
  const filedLine: SourcedValue | null = company.ltm.incomeStatement?.ebitda ?? company.annual.incomeStatements.at(-1)?.ebitda ?? null;
  const adjusted = filedLine !== null && Math.abs(filedLine.value - consolidatedEbitda) >= MILLION / 2;
  const addBacks =
    adjusted && context.addBacks?.apply
      ? ADD_BACKS.map((a) => ({ label: a.label, value: a.sign * context.addBacks![a.key] * MILLION })).filter((a) => Math.abs(a.value) >= MILLION / 2)
      : [];
  const ebitda: CaptiveEbitda = {
    consolidated: { value: consolidatedEbitda, source: sources.ebitda },
    arm: armTerms,
    industrial: {
      value: industrialEbitda,
      source: derived(
        `Consolidated EBITDA ${m(consolidatedEbitda)} less ${possessive(arm)} own: ${figures.contribution.map((c) => `${lowerFirst(c.label)} ${m(c.value)}`).join(", ")} (the twelve months to ${figures.date})${
          figures.interestAddedBack ? `; its interest comes off because ${company.identity.name}'s operating income here is pre-tax income plus interest expense, the arm's with it` : ""
        } = ${m(industrialEbitda)} million.`,
      ),
    },
    filed: adjusted ? { value: filedLine.value, source: figureSource(company, filedLine, "EBITDA is not filed for the period.") } : null,
    addBacks,
  };

  const debt: PartsFigure<FigureSource> = { value: figures.industrialDebt.value, source: workedSource(figures.industrialDebt) };
  const own = industrialCash(figures, { cash: sheet?.cashAndCashEquivalents?.value ?? 0, shortTermInvestments: sheet?.shortTermInvestments?.value ?? null, date: sheet?.date ?? null });
  const cash: PartsFigure<FigureSource> = { value: own.value, source: figures.industrialCash ? workedSource(figures.industrialCash) : derived(own.words) };

  const industrialPart = (metric: PartsFigure<FigureSource>): PartInput<FigureSource> => ({
    id: "industrial",
    label: "Industrial business",
    method: "multiple",
    metric: { label: "EBITDA less the finance arm's, last twelve months", figure: metric },
    multiple: { value: chosen.industrialMultiple, basis: chosen.industrialMultiple === defaults.industrialMultiple ? multiple.basis : "The multiple you set." },
    multipleLabel: "EV / EBITDA",
  });
  const otherParts: PartInput<FigureSource>[] = [
    {
      id: "arm",
      label: arm,
      method: "bookMultiple",
      metric: { label: `${possessive(arm)} equity, at ${figures.date}`, figure: { value: figures.equity.value, source: filedSource(figures.equity) } },
      multiple: { value: chosen.armBookMultiple, basis: chosen.armBookMultiple === defaults.armBookMultiple ? book.basis : "The multiple of book you set." },
      multipleLabel: "Price to book",
    },
  ];
  // The DCF's other bridge items, as the DCF takes them: equity-method stakes added, a pension deficit taken off.
  if (dcf.equityInvestments) {
    otherParts.push({
      id: "stakes",
      label: "Equity-method stakes",
      method: "faceValue",
      metric: { label: "At book, as in the DCF's bridge", figure: { value: dcf.equityInvestments * MILLION, source: model("The equity-method stakes the DCF's bridge adds, at book.") } },
    });
  }
  if (dcf.pensionDeficit) {
    otherParts.push({
      id: "pension",
      label: "Pension deficit",
      method: "faceValue",
      metric: { label: "A claim, as in the DCF's bridge", figure: { value: -dcf.pensionDeficit * MILLION, source: model("The pension deficit the DCF's bridge takes off, as a claim.") } },
    });
  }

  const count = shareCount(financials, price);
  const bridge: PartsInput<FigureSource>["bridge"] = {
    corporateDebt: debt,
    preferred: dcf.preferredEquity ? { value: dcf.preferredEquity * MILLION, source: model("Preferred stock as the DCF's bridge takes it.") } : null,
    noncontrollingInterests: dcf.minorityInterest ? { value: dcf.minorityInterest * MILLION, source: model("Noncontrolling interests as the DCF's bridge values them.") } : null,
    corporateCash: cash,
    shares: [{ label: "Diluted shares", figure: { value: count.shares, source: sources.dilutedShares } }],
  };
  const input: PartsInput<FigureSource> = { parts: [industrialPart(ebitda.industrial), ...otherParts], bridge };
  const result = valueParts(input);
  const rows: PartsAxis = { label: "Industrial EV / EBITDA", partIds: ["industrial"], field: "multiple", values: gridSteps(chosen.industrialMultiple, 1, 2, 0.5) };
  const columns: PartsAxis = { label: `${possessive(arm)} price to book`, partIds: ["arm"], field: "multiple", values: gridSteps(chosen.armBookMultiple, 0.2, 2, 0) };
  const toPrice = (value: number | null): number | null => (finite(value) && finite(price) && price > 0 ? value / price - 1 : null);

  let onFiledEbitda: CaptiveParts["onFiledEbitda"] = null;
  if (ebitda.filed) {
    const filedIndustrial = ebitda.filed.value - armTotal;
    const filedResult = valueParts({ ...input, parts: [industrialPart({ value: filedIndustrial, source: ebitda.filed.source }), ...otherParts] });
    onFiledEbitda = { industrialEbitda: filedIndustrial, perShare: filedResult.bridge.perShare, toPrice: toPrice(filedResult.bridge.perShare) };
  }
  return {
    ticker: figures.ticker,
    figures,
    settings: chosen,
    defaults,
    multiple,
    armBook: book,
    ebitda,
    input,
    result,
    grid: partsGrid(input, rows, columns),
    toPrice: toPrice(result.bridge.perShare),
    onFiledEbitda,
  };
}

/**
 * The industrial business's own cash, in dollars: as the parent states it (Deere's equipment operations), else the
 * consolidated cash and short-term investments less the arm's own; with the arithmetic in words.
 */
export function industrialCash(figures: CaptiveFigures, sheet: { cash: number; shortTermInvestments: number | null; date: string | null }): { value: number; words: string } {
  if (figures.industrialCash) return { value: figures.industrialCash.value, words: `${workedWords(figures.industrialCash)}.` };
  const arm = figures.arm.short;
  const consolidated = sheet.cash + (sheet.shortTermInvestments ?? 0);
  const armCash = figures.armCash?.value ?? 0;
  return {
    value: consolidated - armCash,
    words: `Cash ${m(sheet.cash)}${sheet.shortTermInvestments ? ` and short-term investments ${m(sheet.shortTermInvestments)}` : ""} (balance sheet at ${sheet.date ?? figures.date}) less ${possessive(arm)} own cash ${m(armCash)}${
      figures.armCash ? ` (${whereFrom(figures.armCash)})` : ""
    } = ${m(consolidated - armCash)} million.`,
  };
}

// ── The captives' DCF: the industrial business, and the arm beside it ───────

/** What the DCF of a consolidated captive takes from the lens's saved figures, in dollars. */
export interface CaptiveDcf {
  arm: string;
  /** The arm's own contribution to EBITDA over the last twelve months, and the part of it that is D&A. */
  ebitda: number;
  da: number;
  /** The industrial business's debt, its own cash, and the two netted. */
  debt: number;
  cash: number;
  netDebt: number;
  /** How the starting net debt was reached, in words. */
  netDebtBasis: string;
  /** How the arm comes out of each projected year, in words. */
  ebitdaBasis: string;
}

const isDa = (c: LensWorkedFigure): boolean => /^depreciation/i.test(c.label);

/** What the arm puts into the consolidated EBITDA over the last twelve months, and the part of it that is D&A, in dollars. */
export function armContribution(figures: CaptiveFigures): { ebitda: number; da: number } {
  return { ebitda: figures.contribution.reduce((sum, c) => sum + c.value, 0), da: figures.contribution.filter(isDa).reduce((sum, c) => sum + c.value, 0) };
}

/**
 * The industrial business a consolidated captive's DCF values: the consolidated EBITDA less what the arm puts into it
 * (its pre-tax income and D&A, and its interest where the parent's operating income adds interest back), and net debt
 * the industrial business's own debt less its own cash, the same figures the sum of the parts takes.
 */
export function captiveDcf(figures: CaptiveFigures, sheet: { cash: number; shortTermInvestments: number | null; date: string | null }): CaptiveDcf {
  const arm = figures.arm.short;
  const { ebitda, da } = armContribution(figures);
  const cash = industrialCash(figures, sheet);
  const debt = figures.industrialDebt.value;
  const items = figures.contribution.map((c) => `${lowerFirst(c.label)} ${m(c.value)}`).join(", ");
  return {
    arm,
    ebitda,
    da,
    debt,
    cash: cash.value,
    netDebt: debt - cash.value,
    netDebtBasis: `Starting value: the industrial business's own debt less its own cash, as the sum of the parts takes them. Debt: ${workedWords(figures.industrialDebt)}. Cash: ${cash.words.replace(/\.$/, "")}. Net debt ${m(debt - cash.value)} million. ${possessive(arm)} debt is left with it: a lender's debt is its raw material, and the arm is added at its price to book below enterprise value.`,
    ebitdaBasis: `${possessive(arm)} own EBITDA (${items}, ${m(ebitda)} million in the twelve months to ${figures.date}) is taken out of each projected year at its share of those months' revenue, and its D&A (${m(da)} million) with it. This estimates industrial cash flow using consolidated ratios for capital spending and working capital.`,
  };
}

/** The arm in the DCF's bridge, in dollars: its book equity at its price to book (armBook), or at the multiple set. */
export interface ArmInBridge {
  value: number;
  multiple: number;
  book: ArmBook;
  equity: number;
  basis: string;
}

export function armInBridge(figures: CaptiveFigures, costOfEquity: number, terminalGrowth: number, multiple: number | null = null): ArmInBridge {
  const book = armBook(figures, costOfEquity, terminalGrowth);
  const used = multiple ?? book.value;
  const equity = figures.equity.value;
  const arm = figures.arm.short;
  return {
    value: equity * used,
    multiple: used,
    book,
    equity,
    basis: `${arm} at ${used.toFixed(2)}x its book equity of ${m(equity)} million (${whereFrom(figures.equity)}) = ${m(equity * used)} million. ${
      multiple === null ? book.basis : "The multiple of book you set."
    } The DCF values the arm separately from estimated industrial cash flow, as in the sum of the parts.`,
  };
}

// ── The utilities' three-stage dividend discount ────────────────────────────

/** Years at the rate base's growth, then years fading to the long-run rate. */
export const STAGE_ONE_YEARS = 5;
export const FADE_YEARS = 5;
export const STAGES_BASIS =
  "Five years at the rate base's growth, about as far as a utility's filed capital plan and rate cases reach; then five years in which growth and the payout move in a straight line to their long-run levels; then the long-run rate for ever.";

/** Long-run nominal growth: no regulated rate base outgrows the economy it bills for ever. */
export const LONG_RUN_GROWTH = 0.035;
export const LONG_RUN_GROWTH_BASIS =
  "3.5%, long-run nominal growth: the Congressional Budget Office's long-term projections put US real growth under 2% a year and inflation near 2%, a little under 4% nominal, and a haircut leaves 3.5% because no regulated rate base outgrows the economy it bills for ever. Never above the risk-free rate the DCF uses.";

/** Stage-one growth is held at or below this: no utility grows its rate base faster for long without issuing equity. */
export const STAGE_ONE_CAP = 0.07;
/** A year-on-year fall in plant larger than this marks a sale or a spin-off; growth is measured from after it. */
export const PLANT_BREAK = 0.05;
/** The fewest years plant growth is measured over (after a break). */
export const PLANT_MIN_YEARS = 3;
/** Below this share of earnings paid out, a dividend is not a steady state to value. */
export const MIN_PAYOUT = 0.2;
/** A fiscal year that ended more than this many days before the latest quarter is too old to start from. */
export const STALE_YEAR_DAYS = 450;
/** A return on equity outside this band is far from what regulators allow a utility (near 10%), so a one-off in the year may set it. */
export const ROE_BAND = { low: 0.06, high: 0.15 } as const;
export const ROE_BAND_WORDS = `${ROE_BAND.low * 100}–${ROE_BAND.high * 100}%`;

/** What each candidate plant tag measures, in words. */
export const PLANT_TAG_WORDS: Record<string, string> = {
  PublicUtilitiesPropertyPlantAndEquipmentNet: "net utility plant",
  PropertyPlantAndEquipmentNet: "net property, plant and equipment",
  PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization: "net property, plant and equipment with finance-lease assets",
  PublicUtilitiesPropertyPlantAndEquipmentPlantInService: "utility plant in service, gross (before depreciation)",
};
export const PLANT_TAGS = Object.keys(PLANT_TAG_WORDS);

export interface PlantGrowth {
  tag: string;
  from: LensFiledFigure;
  to: LensFiledFigure;
  years: number;
  /** As measured, before the cap and floor. */
  measured: number;
  /** The figure in use: at or below the cap, at or above nil. */
  growth: number;
  /** Where a fall marked a sale or spin-off, what fell and when growth is measured from. */
  breakNote: string | null;
  /** Candidate tags passed over before this one, each with why. */
  passedOver: string[];
}

/** Plant's compound growth over the last five fiscal years, from the first candidate tag that measures it over three or more. */
/** The sentence naming what the plant measure includes beyond the regulated business built, each with its quote. */
export function plantNoteWords(notes: PlantNote[]): string {
  if (!notes.length) return "";
  const quoted = (n: PlantNote): string => n.sources.map((q) => `“${q.quote}”, ${q.form} ${q.accession}`).join("; ");
  const bought = notes.filter((n) => n.kind === "acquisition");
  const arms = notes.filter((n) => n.kind === "non-regulated");
  const parts = [
    ...bought.map((n) => `bought, not built: ${n.words} (${quoted(n)})`),
    ...arms.map((n) => `outside rate regulation: ${n.words} (${quoted(n)})`),
  ];
  const caveat = [bought.length ? "was bought rather than built" : "", arms.length ? "is not rate base" : ""].filter(Boolean).join(" or ");
  return ` The measure includes plant ${parts.join("; and plant ")}; so part of the growth measured ${caveat}.`;
}

export function plantGrowth(figures: UtilityFigures): PlantGrowth | null {
  const passedOver: string[] = [];
  // A tag the company stopped filing measures a past rate base: each series must reach the latest fiscal year end any does.
  const newest = figures.plant.reduce((latestEnd, series) => series.values.reduce((e, v) => (v.end > e ? v.end : e), latestEnd), "");
  for (const series of figures.plant) {
    const values = [...series.values].sort((a, b) => a.end.localeCompare(b.end));
    const last = values.at(-1);
    if (!last) continue;
    if (Date.parse(newest) - Date.parse(last.end) > 200 * DAY) {
      passedOver.push(`${series.tag} (last filed for ${last.end})`);
      continue;
    }
    const window = values.filter((v) => Date.parse(last.end) - Date.parse(v.end) <= (STAGE_ONE_YEARS * 365.25 + 20) * DAY);
    let start = 0;
    let breakNote: string | null = null;
    for (let i = 1; i < window.length; i += 1) {
      if (window[i]!.value < window[i - 1]!.value * (1 - PLANT_BREAK)) {
        start = i;
        breakNote = `it fell from ${m(window[i - 1]!.value)} million at ${window[i - 1]!.end} to ${m(window[i]!.value)} million at ${window[i]!.end} (a sale, a spin-off or a change in what the tag covers), so growth is measured from ${window[i]!.end}`;
      }
    }
    const from = window[start]!;
    const years = Math.round((Date.parse(last.end) - Date.parse(from.end)) / (365.25 * DAY));
    if (years < PLANT_MIN_YEARS || !(from.value > 0)) {
      passedOver.push(`${series.tag} (${breakNote ? `after a fall, ${years} years left` : `${years} years filed`})`);
      continue;
    }
    const measured = (last.value / from.value) ** (1 / years) - 1;
    return { tag: series.tag, from, to: last, years, measured, growth: Math.min(Math.max(measured, 0), STAGE_ONE_CAP), breakNote, passedOver };
  }
  return null;
}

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
  /** Set when stage-one growth is not the rate base's: shown as a warning, not a footnote. */
  growthWarning: string | null;
  plant: PlantGrowth | null;
  terminalGrowthBasis: string;
  costOfEquityBasis: string;
}

export interface UtilityContext {
  company: CompanyFinancials;
  price: number | null;
  /** The DCF's cost of equity in use, CAPM's alone, and whether the floor set it; as decimals. */
  costOfEquity: number;
  capmCostOfEquity: number;
  costOfEquityFloored: boolean;
  /** The DCF's pre-tax cost of debt and the floor's spread over it, for the words. */
  preTaxCostOfDebt: number;
  floorSpread: number;
  /** The risk-free rate the DCF uses, which caps the long-run growth. */
  riskFreeRate: number;
}

/** Earnings per share and the return on equity the long-run payout is read from, each with its source. */
export interface UtilityEarnings {
  /** Diluted EPS over the last twelve months without the stated one-offs: the figure the payout and the base read. */
  eps: number;
  epsSource: FigureSource;
  /** Diluted EPS as filed (or as the saved twelve months work it), before the one-offs come out. */
  epsFiled: number;
  epsFiledSource: FigureSource;
  /** The one-offs in the twelve months, each with its sign, and their net after tax in dollars (a gain positive). */
  oneOffTerms: OneOffTerm[];
  oneOffNet: number;
  /** The return on equity in use: the median of the last five fiscal years', held within the band. */
  roe: number;
  roeSource: FigureSource;
  /** The median before the band, and each year's return it is the median of. */
  roeMedian: number;
  roeYears: RoeYear[];
  /** Where the band held the median: "floor", "ceiling" or null. */
  roeHeld: "floor" | "ceiling" | null;
}

/** A saved line in words: its tag and filing, or its formula. */
function lineWords(company: CompanyFinancials, line: SourcedValue): string {
  const source = line.source;
  if (source.kind === "reported") {
    const filing = company.filings[source.filing];
    return filing ? `${source.tag}, ${filing.form} ${filing.accession}` : source.tag;
  }
  return source.kind === "derived" ? `derived: ${source.formula}` : "as saved";
}

/**
 * Each saved fiscal year's net income, less the year's stated one-offs after tax, over its average common equity
 * (shareholders' equity less any preferred stock), oldest first.
 */
export function utilityRoeYears(company: CompanyFinancials, opening: UtilityFigures["openingEquity"], oneOffs: OneOffItem[] = []): RoeYear[] {
  const sheets = company.annual.balanceSheets;
  const statements = company.annual.incomeStatements;
  const preferredAnywhere = sheets.some((sheet) => sheet.preferredStock?.value);
  const equityWords = preferredAnywhere ? "common equity (shareholders' equity less preferred stock)" : "common equity";
  const closing = (index: number): { value: number; words: string } | null => {
    const sheet = sheets[index];
    const equity = sheet?.totalStockholdersEquity;
    if (!sheet || !equity) return null;
    const preferred = sheet.preferredStock;
    return {
      value: equity.value - (preferred?.value ?? 0),
      words: preferred?.value ? `${lineWords(company, equity)}, less preferred ${m(preferred.value)} (${lineWords(company, preferred)})` : lineWords(company, equity),
    };
  };
  const openingFigure = (): { value: number; words: string } | null => {
    if (!opening) return null;
    const { equity, minority, preferred } = opening;
    const less = [minority?.value ? `less noncontrolling interests ${m(minority.value)} (${whereFrom(minority)})` : "", preferred?.value ? `less preferred ${m(preferred.value)} (${whereFrom(preferred)})` : ""].filter(Boolean);
    return {
      value: equity.value - (minority?.value ?? 0) - (preferred?.value ?? 0),
      words: [whereFrom(equity), ...less].join(", "),
    };
  };
  const years: RoeYear[] = [];
  statements.forEach((statement) => {
    const index = sheets.findIndex((sheet) => sheet.date === statement.date);
    const netIncome = statement.netIncome;
    const end = closing(index);
    const start = index > 0 ? closing(index - 1) : index === 0 ? openingFigure() : null;
    if (index < 0 || !netIncome || !end || !start) return;
    const items = oneOffsAt(oneOffs, "year", statement.date).map((item) => ({ op: "+" as const, item }));
    years.push(roeYear(statement.date, { value: netIncome.value, words: lineWords(company, netIncome) }, start, end, equityWords, items));
  });
  return years;
}

/**
 * The last twelve months' diluted EPS without the one-off gains and charges the filings state (after tax, over the
 * shares the EPS is on), and the return on equity the long-run payout rests on: the median of the last five fiscal
 * years' (net income, without the same one-offs, over average common equity), held within the band regulators'
 * allowed returns sit in, so that no single year (a gain, a charge, a settlement) sets the payout for ever.
 */
export function utilityEarnings(company: CompanyFinancials, opening: UtilityFigures["openingEquity"] = null, oneOffs: OneOffItem[] = []): UtilityEarnings | null {
  const ltm = company.ltm.incomeStatement;
  const fy = company.annual.incomeStatements.at(-1) ?? null;
  const fromLtm = Boolean(ltm?.epsDiluted);
  const epsLine = ltm?.epsDiluted ?? fy?.epsDiluted ?? null;
  const five = fiveYear(utilityRoeYears(company, opening, oneOffs));
  if (!epsLine || !five) return null;
  const epsFiledSource = figureSource(company, epsLine, "Diluted EPS is not filed.");
  const netIncome = (fromLtm ? ltm?.netIncome : fy?.netIncome) ?? null;
  const oneOffTerms = fy ? (fromLtm ? ltmOneOffTerms(oneOffs, fy.date, ltm!.date) : oneOffsAt(oneOffs, "year", fy.date).map((item) => ({ op: "+" as const, item }))) : [];
  const off = oneOffTerms.length && netIncome && netIncome.value ? oneOffNet(oneOffTerms) : null;
  let eps = epsLine.value;
  let epsSource = epsFiledSource;
  if (off && off.net !== 0 && netIncome) {
    const shares = netIncome.value / epsLine.value;
    eps = (netIncome.value - off.net) / shares;
    const period = fromLtm ? "the last twelve months" : `the fiscal year to ${fy!.date}`;
    epsSource = derived(
      `Diluted EPS over ${period}, ${epsLine.value.toFixed(2)} (${lineWords(company, epsLine)}), ${off.net > 0 ? "less" : "plus"} the one-offs in it after tax, ${m(Math.abs(off.net))} million net (${off.words}), over the ${(shares / MILLION).toFixed(1)} million diluted shares the EPS is on (net income ${m(netIncome.value)} million ÷ ${epsLine.value.toFixed(2)}) = ${eps.toFixed(2)}.`,
    );
  }
  const roe = Math.min(Math.max(five.median, ROE_BAND.low), ROE_BAND.high);
  const roeHeld = five.median > ROE_BAND.high ? "ceiling" : five.median < ROE_BAND.low ? "floor" : null;
  const n = five.years.length;
  const few = n < ROE_YEARS ? ` (${n} years: the saved statements and filings give no more)` : "";
  const band = `the ${ROE_BAND_WORDS} band regulators' allowed returns sit in`;
  const held = roeHeld
    ? `, ${roeHeld === "ceiling" ? "above" : "below"} ${band}, so held at its ${roeHeld}, ${pct(roeHeld === "ceiling" ? ROE_BAND.high : ROE_BAND.low, 0)}`
    : `, inside ${band}`;
  return {
    eps,
    epsSource,
    epsFiled: epsLine.value,
    epsFiledSource,
    oneOffTerms: off ? oneOffTerms : [],
    oneOffNet: off?.net ?? 0,
    roe,
    roeMedian: five.median,
    roeYears: five.years,
    roeHeld,
    roeSource: derived(
      `The median of the last ${n} fiscal years' returns on equity${few}, each net income over average common equity: ${yearList(five.years)}; median ${pct(five.median, 2)}${held}. Each year's working opens from its own row.`,
    ),
  };
}

/** The dividend per share the view starts from, the growth it is grown at, and the long-run rate. Null when no dividend is filed. */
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
  } else if (year && figures.quarter && Date.parse(figures.quarter.end) - Date.parse(year.end) > STALE_YEAR_DAYS * DAY) {
    dividend = figures.quarter.value * 4;
    dividendSource = derived(`The latest quarter's dividend per share, ${figures.quarter.value} (${whereFrom(figures.quarter)}, the quarter to ${figures.quarter.end}) × 4 = ${dividend.toFixed(2)}.`);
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
        `Dividends declared to common in the quarter to ${figures.commonDividends.end}, ${m(figures.commonDividends.value)} million (${whereFrom(figures.commonDividends)}) × 4 ÷ ${(shares / MILLION).toFixed(1)} million shares outstanding at ${sheet!.date} = ${dividend.toFixed(2)}.`,
      );
      dividendBasis = `${name} does not tag a dividend per share for a recent year, so it is the latest quarter's dividends to common × 4 over the shares outstanding.`;
    }
  }
  if (!finite(dividend) || dividend <= 0 || !dividendSource) return null;

  const terminalGrowth = Math.min(LONG_RUN_GROWTH, context.riskFreeRate);
  const terminalGrowthBasis = terminalGrowth < LONG_RUN_GROWTH ? `${LONG_RUN_GROWTH_BASIS} Here the risk-free rate, ${pct(context.riskFreeRate, 2)}, is lower, so it sets the rate.` : LONG_RUN_GROWTH_BASIS;

  // Stage one: the rate base's growth (utility plant), capped; else the dividend's own, as a warning.
  const plant = plantGrowth(figures);
  let growth: number;
  let growthSource: FigureSource;
  let growthBasis: string;
  let growthWarning: string | null = null;
  if (plant) {
    growth = plant.growth;
    const capped = plant.measured > STAGE_ONE_CAP ? `, held at the ${pct(STAGE_ONE_CAP, 0)} cap` : plant.measured < 0 ? ", floored at nil" : "";
    growthSource = derived(
      `(${m(plant.to.value)} at ${plant.to.end} ÷ ${m(plant.from.value)} at ${plant.from.end}) ^ (1 ÷ ${plant.years}) − 1 = ${pct(plant.measured, 2)}${capped} (${plant.tag}: ${plant.to.form} ${plant.to.accession}; ${plant.from.form} ${plant.from.accession}).`,
    );
    const words = PLANT_TAG_WORDS[plant.tag] ?? plant.tag;
    growthBasis = `The rate base's growth, measured by ${words} (${plant.tag}) over ${plant.years} fiscal years${plant.breakNote ? `: ${plant.breakNote}` : ""}${capped}${
      plant.passedOver.length ? `; passed over: ${plant.passedOver.join(", ")}` : ""
    }. A regulated utility earns its allowed return on its rate base, so its earnings and dividend grow with it.${plantNoteWords(figures.plantNotes ?? [])}`;
  } else {
    const first = figures.years[0];
    const span = first && year ? (Date.parse(year.end) - Date.parse(first.end)) / (365.25 * DAY) : 0;
    if (first && year && span >= 0.9 && first.value > 0) {
      const years = Math.round(span);
      const measured = (year.value / first.value) ** (1 / years) - 1;
      growth = Math.min(Math.max(measured, 0), STAGE_ONE_CAP);
      growthSource = derived(
        `(${year.value.toFixed(2)} for the fiscal year to ${year.end} ÷ ${first.value.toFixed(2)} for the fiscal year to ${first.end}) ^ (1 ÷ ${years}) − 1 = ${pct(measured, 2)}${
          measured < 0 ? ", floored at nil" : measured > STAGE_ONE_CAP ? `, held at the ${pct(STAGE_ONE_CAP, 0)} cap` : ""
        } (${year.tag}, ${year.form} ${year.accession}).`,
      );
      growthBasis = `The dividend's own growth over the ${years} years the 10-K states, a stand-in for the rate base's.`;
    } else {
      growth = terminalGrowth;
      growthSource = model("The long-run growth: no run of fiscal years' dividends per share is tagged to measure.");
      growthBasis = "The long-run growth: nothing filed measures this company's own.";
    }
    const tried = figures.plant.length ? `the plant tags it files (${figures.plant.map((p) => p.tag).join(", ")}) do not give ${PLANT_MIN_YEARS} or more years without a break` : "it tags none of the plant figures tried";
    growthWarning = `Stage one is not the rate base's growth: ${tried}, so it grows at ${growthBasis.startsWith("The long-run") ? "the long-run rate" : "the dividend's own past growth"}, ${pct(growth, 2)}. That is a stand-in, not a measure of what the rate base will do.`;
  }

  const costOfEquityBasis = context.costOfEquityFloored
    ? `The DCF's cost of equity, ${pct(context.costOfEquity, 2)}, set by its floor at the pre-tax cost of debt plus ${pct(context.floorSpread, 0)} (${pct(context.preTaxCostOfDebt, 2)} + ${pct(context.floorSpread, 0)}), not by CAPM; CAPM alone gives ${pct(context.capmCostOfEquity, 2)}, and the value at it is shown beside.`
    : `The DCF's cost of equity, ${pct(context.costOfEquity, 2)}, set by CAPM; its floor at the pre-tax cost of debt plus ${pct(context.floorSpread, 0)} (${pct(context.preTaxCostOfDebt + context.floorSpread, 2)}) does not bind.`;
  return { dividend, growth, terminalGrowth, costOfEquity: context.costOfEquity, dividendSource, dividendBasis, growthSource, growthBasis, growthWarning, plant, terminalGrowthBasis, costOfEquityBasis };
}

export interface StageYear {
  year: number;
  growth: number;
  eps: number;
  payout: number;
  dividend: number;
  discountFactor: number;
  presentValue: number;
}

export interface ThreeStageInputs extends DividendSettings {
  eps: number;
  /** The payout in the long run, 1 − g ÷ ROE. */
  terminalPayout: number;
}

export interface ThreeStageResult {
  ok: boolean;
  reason: string | null;
  years: StageYear[];
  terminalDividend: number | null;
  terminalValue: number | null;
  presentValueOfTerminal: number | null;
  perShare: number | null;
}

const NO_RESULT: ThreeStageResult = { ok: false, reason: null, years: [], terminalDividend: null, terminalValue: null, presentValueOfTerminal: null, perShare: null };

/**
 * Stage one: earnings grow at the stage-one rate and the dividend with them at today's payout. Stage two: growth moves
 * in a straight line to the long-run rate, and the payout to the long-run payout. Then Gordon on the long-run payout.
 * With one growth rate throughout and the payout already at its long-run level it is Gordon's formula exactly.
 */
export function threeStageDividends(inputs: ThreeStageInputs): ThreeStageResult {
  const fail = (reason: string): ThreeStageResult => ({ ...NO_RESULT, reason });
  const { dividend, eps, growth, terminalGrowth, terminalPayout, costOfEquity } = inputs;
  if (!(dividend > 0)) return fail("No dividend is declared.");
  if (!(eps > 0)) return fail("Earnings per share are not positive, so no payout can be read from them.");
  if (!(costOfEquity > terminalGrowth)) return fail("The cost of equity must be above the long-run growth.");
  if (!(terminalPayout > 0)) return fail("The long-run payout is not positive: the return on equity is not above the long-run growth.");
  const payout0 = dividend / eps;
  const years: StageYear[] = [];
  let e = eps;
  let pv = 0;
  for (let year = 1; year <= STAGE_ONE_YEARS + FADE_YEARS; year += 1) {
    const step = Math.max(year - STAGE_ONE_YEARS, 0) / FADE_YEARS;
    const g = growth + (terminalGrowth - growth) * step;
    const payout = payout0 + (terminalPayout - payout0) * step;
    e *= 1 + g;
    const d = e * payout;
    const discountFactor = 1 / (1 + costOfEquity) ** year;
    years.push({ year, growth: g, eps: e, payout, dividend: d, discountFactor, presentValue: d * discountFactor });
    pv += d * discountFactor;
  }
  const terminalDividend = e * (1 + terminalGrowth) * terminalPayout;
  const terminalValue = terminalDividend / (costOfEquity - terminalGrowth);
  const presentValueOfTerminal = terminalValue * years.at(-1)!.discountFactor;
  return { ok: true, reason: null, years, terminalDividend, terminalValue, presentValueOfTerminal, perShare: pv + presentValueOfTerminal };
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
  earnings: UtilityEarnings | null;
  /** The dividend over earnings per share today. */
  payout: number | null;
  /** 1 − long-run growth ÷ ROE. */
  terminalPayout: number | null;
  result: ThreeStageResult;
  /** The same at CAPM's cost of equity alone, where the floor set the DCF's (and the cost of equity is the starting one); else null. */
  atCapm: ThreeStageResult | null;
  /** Set where the return on equity the long-run payout rests on is far from an allowed return: shown as a warning. */
  roeWarning: string | null;
  /** Why there is no value, or why it is not meaningful; null when there is one. */
  reason: string | null;
  /** True where the dividend is no steady state to value (under a fifth of earnings): a reason, not a value. */
  notMeaningful: boolean;
  /** The cost of equity at which the three stages give the price. */
  impliedReturn: number | null;
  /** Where the value is far from the price (outside DRIVER_BAND of it): what sets it, shown beside the value. */
  driver: string | null;
  grid: DividendGrid;
  toPrice: number | null;
  capmToPrice: number | null;
}

/** Value over price outside this band: the view names what sets the value beside it. A reporting line, not a target. */
export const DRIVER_BAND = { low: 0.65, high: 1.25 } as const;

/** Why the value is far from the price: the return the price implies against the cost of equity, and each default held at a bound. */
function valueDriver(args: {
  toPrice: number | null;
  impliedReturn: number | null;
  costOfEquity: number;
  defaults: DividendDefaults;
  settings: DividendSettings;
  earnings: UtilityEarnings | null;
  plantNotes: PlantNote[];
}): string | null {
  const { toPrice, impliedReturn, costOfEquity, defaults, settings, earnings, plantNotes } = args;
  if (!finite(toPrice)) return null;
  const ratio = 1 + toPrice;
  if (ratio >= DRIVER_BAND.low && ratio <= DRIVER_BAND.high) return null;
  // Each default held at a bound, and the one-offs, named only where they push the value the way it is off the price.
  const below = ratio < 1;
  const binds: string[] = [];
  const plant = defaults.plant;
  if (below && settings.growth === defaults.growth && plant && plant.measured > STAGE_ONE_CAP) {
    const kinds = [plantNotes.some((n) => n.kind === "acquisition") ? "plant bought" : "", plantNotes.some((n) => n.kind === "non-regulated") ? "plant outside rate regulation" : ""];
    const counted = kinds.filter(Boolean).join(" and ");
    const counts = counted ? `, a measure that counts ${counted} (note 2)` : "";
    binds.push(`stage one is held at the ${pct(STAGE_ONE_CAP, 0)} cap on the rate base's measured ${pct(plant.measured, 1)} a year${counts}`);
  } else if (!below && settings.growth === defaults.growth && plant && plant.measured < 0) {
    binds.push(`stage one is floored at nil on the rate base's measured ${pct(plant.measured, 1)} a year`);
  }
  if (earnings?.roeHeld && (earnings.roeHeld === "ceiling") === below) {
    const payout = pct(1 - settings.terminalGrowth / earnings.roe, 0);
    binds.push(`the long-run ROE is held at the band's ${earnings.roeHeld}, ${pct(earnings.roe, 0)}, against a ${pct(earnings.roeMedian, 1)} median, so the long-run payout is ${payout}`);
  }
  if (earnings && earnings.oneOffNet !== 0 && (earnings.eps < earnings.epsFiled) === below) {
    binds.push(`earnings are read without the one-offs the filings state, ${earnings.eps.toFixed(2)} a share against ${earnings.epsFiled.toFixed(2)} as filed (note 7)`);
  }
  const implied = finite(impliedReturn)
    ? `the price gives the same three stages a ${pct(impliedReturn, 2)} return, against the ${pct(costOfEquity, 2)} cost of equity in use`
    : `no cost of equity between long-run growth and 40% gives the price`;
  const held = binds.length
    ? `; ${binds.join("; ")}`
    : `; no default held at a bound, and not the one-offs, pushes the value ${below ? "down" : "up"}: the gap is the return the price asks against the cost of equity in use`;
  return `Why the value is ${pct(Math.abs(toPrice), 0)} ${toPrice < 0 ? "below" : "above"} the price: ${implied}${held}.`;
}

export function utilityDividendDiscount(context: UtilityContext, figures: UtilityFigures, settings?: DividendSettings): UtilityDividendDiscount | null {
  const defaults = dividendDefaults(context, figures);
  if (!defaults) return null;
  const chosen: DividendSettings = settings ?? { dividend: defaults.dividend, growth: defaults.growth, terminalGrowth: defaults.terminalGrowth, costOfEquity: defaults.costOfEquity };
  const earnings = utilityEarnings(context.company, figures.openingEquity ?? null, figures.oneOffs ?? []);
  const payout = earnings && earnings.eps > 0 ? chosen.dividend / earnings.eps : null;
  const terminalPayout = earnings ? 1 - chosen.terminalGrowth / earnings.roe : null;
  const price = context.price;
  const toPrice = (value: number | null): number | null => (finite(value) && finite(price) && price > 0 ? value / price - 1 : null);
  const run = (costOfEquity: number, growth = chosen.growth): ThreeStageResult =>
    earnings && terminalPayout !== null
      ? threeStageDividends({ ...chosen, costOfEquity, growth, eps: earnings.eps, terminalPayout })
      : { ...NO_RESULT, reason: "Earnings or equity are not filed, so the payout cannot be read." };
  const notMeaningful = payout !== null && payout < MIN_PAYOUT;
  const result = notMeaningful ? NO_RESULT : run(chosen.costOfEquity);
  const atCapm = !notMeaningful && context.costOfEquityFloored && chosen.costOfEquity === defaults.costOfEquity ? run(context.capmCostOfEquity) : null;
  const reason = notMeaningful
    ? `Not meaningful: the dividend, ${chosen.dividend.toFixed(2)} a share, is ${pct(payout!, 0)} of the last twelve months' diluted earnings per share (${earnings!.eps.toFixed(2)}${earnings!.oneOffTerms.length ? ", without the one-offs the filings state" : ""}), under the ${pct(MIN_PAYOUT, 0)} a steady-state payout needs, so discounting it says little about what the shares are worth. The lead and the comparables carry the value.`
    : result.reason;
  const outside = earnings ? earnings.roeYears.filter((y) => y.roe > ROE_BAND.high || y.roe < ROE_BAND.low) : [];
  const roeWarning =
    earnings && !notMeaningful && outside.length
      ? `${outside.length === 1 ? "One year's" : `${outside.length} years'`} return on equity ${outside.length === 1 ? "is" : "are"} far from the returns regulators allow a utility (near 10%): ${yearList(outside)}, outside the ${ROE_BAND_WORDS} band, so something in ${outside.length === 1 ? "that year's" : "those years'"} net income may set ${outside.length === 1 ? "it" : "them"}. The long-run payout rests on the median of the ${earnings.roeYears.length} years, ${pct(earnings.roeMedian, 1)}${
          earnings.roeHeld ? `, held at the band's ${earnings.roeHeld}, ${pct(earnings.roe, 0)}` : ""
        }: 1 − ${pct(chosen.terminalGrowth, 1)} ÷ ${pct(earnings.roe, 1)} = ${pct(terminalPayout!, 0)}.`
      : null;
  const impliedReturn = !notMeaningful && finite(price) && price > 0 && result.ok ? impliedCostOfEquity(price, (ke) => run(ke).perShare, chosen.terminalGrowth) : null;
  const rows = { label: "Cost of equity", values: gridSteps(chosen.costOfEquity, 0.005, 2, 0) };
  const columns = { label: `Growth, years 1 to ${STAGE_ONE_YEARS}`, values: gridSteps(chosen.growth, 0.01, 2, -0.05) };
  const perShare = rows.values.map((ke) => columns.values.map((g) => (notMeaningful ? null : run(ke, g).perShare)));
  return {
    ticker: figures.ticker,
    defaults,
    settings: chosen,
    earnings,
    payout,
    terminalPayout,
    result,
    atCapm,
    roeWarning,
    reason,
    notMeaningful,
    impliedReturn,
    driver: notMeaningful
      ? null
      : valueDriver({ toPrice: toPrice(result.perShare), impliedReturn, costOfEquity: chosen.costOfEquity, defaults, settings: chosen, earnings, plantNotes: figures.plantNotes ?? [] }),
    grid: { rows, columns, perShare },
    toPrice: toPrice(result.perShare),
    capmToPrice: toPrice(atCapm?.perShare ?? null),
  };
}

/** The cost of equity at which a value falls to the price (by bisection: value falls as the rate rises); null outside 0–40%. */
function impliedCostOfEquity(price: number, valueAt: (costOfEquity: number) => number | null, terminalGrowth: number): number | null {
  let low = terminalGrowth + 0.0001;
  let high = 0.4;
  const at = (ke: number): number => valueAt(ke) ?? Number.NaN;
  if (!(at(low) >= price) || !(at(high) <= price)) return null;
  for (let i = 0; i < 80; i += 1) {
    const mid = (low + high) / 2;
    if (at(mid) > price) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

// ── The contexts, from the workspace's own settings and results ─────────────

/** The DCF settings the views read, as the workspace holds them (bridge items in millions). */
export interface LensDcfSettings extends DcfBridgeItems {
  terminalGrowthRate: number;
  riskFreeRate: number;
  preTaxCostOfDebt: number;
  costOfEquityFloorSpread?: number | null;
}

/** The DCF's cost of equity as its result states it: in use, CAPM's build-up, and whether the floor set it. */
export interface LensWacc {
  costOfEquity: number;
  costOfEquityBuildUp?: number;
  costOfEquityFloored?: boolean;
}

export const captiveContextFrom = (
  company: CompanyFinancials,
  financials: HistoricalFinancials,
  price: number | null,
  dcf: LensDcfSettings,
  wacc: LensWacc,
  addBacks: EbitdaAddBacks | null,
): CaptiveContext => ({ company, financials, price, dcf, costOfEquity: wacc.costOfEquity, terminalGrowth: dcf.terminalGrowthRate, addBacks });

export const utilityContextFrom = (company: CompanyFinancials, price: number | null, dcf: LensDcfSettings, wacc: LensWacc): UtilityContext => ({
  company,
  price,
  costOfEquity: wacc.costOfEquity,
  capmCostOfEquity: wacc.costOfEquityBuildUp ?? wacc.costOfEquity,
  costOfEquityFloored: Boolean(wacc.costOfEquityFloored),
  preTaxCostOfDebt: dcf.preTaxCostOfDebt,
  floorSpread: dcf.costOfEquityFloorSpread ?? 0,
  riskFreeRate: dcf.riskFreeRate,
});
