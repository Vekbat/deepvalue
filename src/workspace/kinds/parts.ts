// =============================================================================
// THE SUM-OF-THE-PARTS SPEC
// A company valued as the sum of its businesses and holdings (runbook section
// 9, "Sum of the parts"). The four alternative managers (BX, KKR, APO, ARES):
// each segment's fee-related earnings on 1.5 times the traditional managers'
// median EV/EBITDA; net accrued performance fees at 70%; balance-sheet
// investments at book; an owned insurer (KKR's Global Atlantic, APO's Athene)
// on the insurer method, its book excluding AOCI at the life insurers' median
// price to book. Berkshire: insurance on book (its float a claim on the
// investments it funds), BNSF and BHE on EV/EBITDA against rail and utility
// peers less their own debt, manufacturing, service and retail on EV/EBITDA
// against operating peers, the listed equities at market less tax on the
// unrealized gain, and cash and Treasuries at face. The parts add to a bridge:
// less corporate debt, preferred and noncontrolling interests, plus corporate
// cash, over the shares (with units exchangeable for them). The arithmetic is
// engines/parts; this file says which parts a company has, how each is valued
// and why, and what the page shows. Pure.
// =============================================================================

import type { CompanyFinancials, SourcedBalanceSheet, SourcedIncomeStatement, SourcedValue } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { amount, sectorOf, type SectorStatement, type SegmentLine } from "@/data/sector";
import { median, peerRange, type PeerRange } from "@/engines/equity";
import { percentile } from "@/engines/shared/statistics";
import type { ValuationRange } from "@/engines/football/engine";
import {
  feeBusinessLbo,
  gridSteps,
  partsGrid,
  valueParts,
  type FeeLboInput,
  type FeeLboOutput,
  type PartInput,
  type PartMethod,
  type PartsAxis,
  type PartsGrid,
  type PartResult,
  type PartsInput,
  type PartsResult,
} from "@/engines/parts";
import { longDate, perShare, plain, shares as shareCount, withSign } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { figureSource } from "@/workspace/tables/statements";
import { VALUE_TO_PRICE_RANGE } from "./bank";
import { ratioText } from "./shared";
import { equityBasisFor } from "./insurer";
import { partsTextAt, partsTextFor, partsTextForm, partsTextLatest } from "@/data/sector/text/partsText";
import { investmentsBridge, type InvestmentsBridge } from "./partsBridge";
import type { KindBenchmarkFigures, KindCheck, KindContext, KindDefaults, KindFilingFigure, KindHeadline, KindMemoFact, KindMultiple, KindShareFigures, KindSpec } from "./types";

// ── Families ─────────────────────────────────────────────────────────────────

export type PartsFamily = "altManager" | "conglomerate";

export const FAMILY_LABEL: Record<PartsFamily, string> = { altManager: "Alternative asset managers", conglomerate: "Conglomerates" };

/** Runbook section 5, "S5 Sum of the parts". */
const FAMILY_BY_TICKER: Record<string, PartsFamily> = { BX: "altManager", KKR: "altManager", APO: "altManager", ARES: "altManager", "BRK-B": "conglomerate", "BRK-A": "conglomerate" };

/** A company the runbook does not name takes its family from its GICS sub-industry: a manager, else a holding company. */
export function partsFamily(ticker: string, group: string | null): PartsFamily {
  const named = FAMILY_BY_TICKER[ticker.toUpperCase().replace(".", "-")];
  if (named) return named;
  return group && /asset management/i.test(group) ? "altManager" : "conglomerate";
}

// ── Roles: what each part is, and so how it is valued ───────────────────────

export type PartRole =
  | "feeEarnings"
  | "ownedInsurer"
  | "performanceFees"
  | "investments"
  | "insurance"
  | "rail"
  | "utility"
  | "manufacturing"
  | "serviceRetail"
  | "listedEquities"
  | "cashAndTreasuries"
  | "underwriting"
  | "realizedCarry";

/** A segment that is not a part of its own: its earnings come from holdings another part values (principal investing, strategic holdings). */
export type SegmentRole = PartRole | "principal";

const METHOD_OF: Record<PartRole, PartMethod> = {
  feeEarnings: "multiple",
  ownedInsurer: "insurer",
  performanceFees: "faceValue",
  investments: "bookMultiple",
  insurance: "bookMultiple",
  rail: "multiple",
  utility: "multiple",
  manufacturing: "multiple",
  serviceRetail: "multiple",
  listedEquities: "marketValue",
  cashAndTreasuries: "faceValue",
  underwriting: "multiple",
  realizedCarry: "multiple",
};

export const METHOD_LABEL: Record<PartMethod, string> = {
  multiple: "Multiple of earnings",
  bookMultiple: "Multiple of book",
  insurer: "Insurer: price to book",
  marketValue: "Market value",
  faceValue: "Face value",
};

const ROLES = new Set<string>(["feeEarnings", "ownedInsurer", "performanceFees", "investments", "insurance", "rail", "utility", "manufacturing", "serviceRetail", "listedEquities", "cashAndTreasuries", "principal"]);

/** A segment's role: as the mapping states it (an optional `role` on the segment), else read from its name and measure. */
export function segmentRole(segment: SegmentLine, family: PartsFamily): SegmentRole {
  const stated = (segment as SegmentLine & { role?: string }).role;
  if (stated && ROLES.has(stated)) return stated as SegmentRole;
  const name = `${segment.id} ${segment.name}`;
  if (family === "altManager") {
    if (/fee[- ]related/i.test(segment.measure)) return "feeEarnings";
    if (/insur|retirement|annuit|spread[- ]related/i.test(`${name} ${segment.measure}`)) return "ownedInsurer";
    return "principal";
  }
  if (/invest/i.test(name)) return "principal";
  if (/insur|geico|reinsur/i.test(name)) return "insurance";
  if (/bnsf|burlington|rail/i.test(name)) return "rail";
  if (/energy|bhe|utilit/i.test(name)) return "utility";
  if (/manufactur/i.test(name)) return "manufacturing";
  return "serviceRetail";
}

// ── Peer multiples the defaults start from ───────────────────────────────────

export type BenchmarkId = "altManagers" | "traditionalManagers" | "lifeInsurers" | "lifeInsurersEarnings" | "rail" | "utilities" | "industrials" | "retailDistribution";

export interface BenchmarkGroup {
  id: BenchmarkId;
  label: string;
  tickers: string[];
  /** The figure read from each peer, keyed as the saved peer files key it. */
  figure: "evEbitda" | "priceToBookExAoci" | "priceEarnings" | "impliedFeeMultiple";
  figureLabel: string;
  /** The default is this times the peers' median (1.5 for fee-related earnings against the traditional managers). */
  scale: number;
  /** The fewest peers the median is taken over. */
  minimum: number;
  /** One sentence: why these peers. */
  why: string;
  /** Leave the company itself out: its own price must not set its own value (a peer group of the company's own kind). */
  leaveOut?: boolean;
  /** The group read where this one has too few figures. */
  fallback?: BenchmarkId;
  /** A group shown beside the one in use, for reference. */
  reference?: BenchmarkId;
  /** A peer whose saved figure of this name is set is left out of the median, for the reason given (its figure carries value the parts leave out). */
  leaveOutWhere?: { figure: string; why: (ticker: string) => string };
  /** What a peer's figure carries that the parts do not count, by ticker: shown beside its figure wherever it is read. */
  caveats?: Record<string, string>;
  /** Where a caveat depends on the peer's saved figures (the multiple its owned insurer was saved at): read in place of caveats. */
  caveatOf?: (ticker: string, figures: Record<string, number | null>) => string | undefined;
  /** Peers named and left out of the median, each with why: their saved figure is read and shown, with the median they would give. */
  excluded?: Record<string, string>;
  /** Show the lower quartile beside the median, and the value per share at it. */
  lowerQuartileBeside?: boolean;
}

/**
 * The peer groups (runbook section 9). Utilities are the covered electric and multi-utilities less the two
 * independent power producers (CEG, VST), whose earnings follow power prices, not a regulated return as BHE's do.
 */
/** The peer figure a manager saves (1) while an insurer it owns is excluded (KKR's Global Atlantic); absent otherwise. */
export const OWNED_INSURER_AT_NOTHING = "ownedInsurerAtNothing";

/**
 * What a manager's price-implied FRE multiple carries beyond its fee business, because the parts value something at less
 * than the market does: shown beside the figure wherever it is read. KKR's is an upper bound while Global Atlantic is valued
 * on a partial basis.
 */
export const IMPLIED_MULTIPLE_CAVEATS: Record<string, string> = {
  BX: "includes its recurring carry: the realized-carry part is off by default, so the price's value for that stream is in the fee multiple",
  APO:
    "includes Athene's premium over book: the figure was saved with Athene valued at book, the fallback while fewer than three life insurers were saved, " +
    "so whatever the price pays for Athene above book is in it",
  KKR: "an upper bound: its price includes Global Atlantic, excluded here, so the fee multiple carries Global Atlantic's value",
};

/** The saved figure that records the multiple an owned insurer was valued at when a manager's implied FRE multiple was saved. */
export const OWNED_INSURER_MULTIPLE = "ownedInsurerMultiple";

/**
 * What a manager's saved implied FRE multiple carries, read from its saved figures where that depends on them: Apollo's was
 * saved with Athene at the life insurers' median (its premium or discount to that is in it), or at book under the fallback.
 */
function savedCaveat(ticker: string, figures: Record<string, number | null>): string | undefined {
  if (ticker !== "APO") return IMPLIED_MULTIPLE_CAVEATS[ticker];
  const m = figures[OWNED_INSURER_MULTIPLE];
  return typeof m === "number" && Number.isFinite(m) && m > INSURER_FALLBACK_MULTIPLE
    ? `includes Athene's premium or discount over ${m.toFixed(2)}x: the figure was saved with Athene valued at the life insurers' median P/B ex-AOCI, ${m.toFixed(2)}x, ` +
        "so what the price pays for Athene above or below that is in it"
    : IMPLIED_MULTIPLE_CAVEATS.APO;
}

export const BENCHMARK_GROUPS: Record<BenchmarkId, BenchmarkGroup> = {
  altManagers: {
    id: "altManagers",
    label: "Other alternative managers",
    tickers: ["BX", "KKR", "APO", "ARES"],
    figure: "impliedFeeMultiple",
    figureLabel: "price-implied FRE multiple",
    scale: 1,
    // A median of two is a mean, set by whichever is the outlier: below three, the runbook's figure leads (parts round 3).
    minimum: 3,
    why:
      "The multiple of fee-related earnings each other alternative manager's saved share price implies, given its other parts as this model values them; the company's own is " +
      "left out, so its price does not set its own value. With fewer than three, the traditional managers' figure (this version's default) leads and these are shown beside it as a range.",
    leaveOut: true,
    fallback: "traditionalManagers",
    reference: "traditionalManagers",
    leaveOutWhere: {
      figure: OWNED_INSURER_AT_NOTHING,
      why: (ticker) =>
        `${ticker} is left out until its owned insurer is valued: its price includes the insurer, which its subtotal excludes, so its implied FRE multiple carries the insurer's value and is an upper bound on its own`,
    },
    caveats: IMPLIED_MULTIPLE_CAVEATS,
    caveatOf: savedCaveat,
  },
  traditionalManagers: {
    id: "traditionalManagers",
    label: "Traditional asset managers",
    tickers: ["BLK", "TROW", "BEN", "IVZ"],
    figure: "evEbitda",
    figureLabel: "EV/EBITDA",
    scale: 1.5,
    minimum: 3,
    why: "Fee-related earnings are a manager's recurring fee profit; locked-up, long-dated capital earns 1.5 times the traditional managers' multiple of EBITDA (this version's default).",
  },
  lifeInsurers: {
    id: "lifeInsurers",
    label: "Life insurers",
    tickers: ["AFL", "GL", "MET", "PFG", "PRU"],
    figure: "priceToBookExAoci",
    figureLabel: "P/B ex-AOCI",
    scale: 1,
    minimum: 3,
    why: "An owned annuity and life insurer is valued as the insurer kind values a life insurer: on book excluding AOCI, at its peers' price to that book.",
  },
  rail: {
    id: "rail",
    label: "Railroads",
    tickers: ["UNP", "CSX"],
    figure: "evEbitda",
    figureLabel: "EV/EBITDA",
    scale: 1,
    minimum: 2,
    why: "BNSF against the two largest US railroads that stay listed (Norfolk Southern is being acquired by Union Pacific).",
  },
  utilities: {
    id: "utilities",
    label: "Regulated utilities",
    tickers: ["AEP", "DUK", "EIX", "ES", "ETR", "EVRG", "EXC", "FE", "LNT", "PEG", "PPL", "SO", "WEC", "AEE", "CMS", "CNP", "D", "DTE", "ED", "NEE", "NI", "PCG", "PNW", "SRE", "XEL"],
    figure: "evEbitda",
    figureLabel: "EV/EBITDA",
    scale: 1,
    minimum: 3,
    why: "Berkshire Hathaway Energy is regulated electric and gas utilities and pipelines: the covered electric and multi-utilities, less the independent power producers.",
  },
  industrials: {
    id: "industrials",
    label: "Diversified industrials",
    tickers: ["MMM", "DOV", "ITW", "IR", "FTV", "DD"],
    figure: "evEbitda",
    figureLabel: "EV/EBITDA",
    scale: 1,
    minimum: 3,
    why: "Berkshire's manufacturing businesses (industrial products, building products, consumer products) against diversified industrials with a similar spread of castings, " +
      "machinery, chemicals and building products, not the premium single-niche makers (Nordson, Parker, Grainger); editable.",
    excluded: {
      HON:
        "HON is left out: its saved EV/EBITDA divides an enterprise value after the Aerospace spin-off (2026-06-29) by twelve months' EBITDA that still includes Aerospace, " +
        "so it is not a multiple of the business priced, until its twelve months are built from continuing operations",
    },
    lowerQuartileBeside: true,
  },
  lifeInsurersEarnings: {
    id: "lifeInsurersEarnings",
    label: "Life insurers",
    tickers: ["AFL", "GL", "MET", "PFG", "PRU"],
    figure: "priceEarnings",
    figureLabel: "P/E",
    scale: 1,
    minimum: 3,
    why: "The earnings view of an owned annuity and life insurer, beside its book: its segment's earnings at the life insurers' price to earnings.",
  },
  retailDistribution: {
    id: "retailDistribution",
    label: "Retailers and distributors",
    tickers: ["SYY", "FAST", "FERG", "URI", "HD", "LOW", "TSCO", "ULTA", "COST", "DG", "DLTR", "TGT", "WMT"],
    figure: "evEbitda",
    figureLabel: "EV/EBITDA",
    scale: 1,
    minimum: 3,
    why: "McLane, Pilot and the service and retailing businesses against the covered distributors and retailers.",
  },
};

const BENCHMARK_OF: Partial<Record<PartRole, BenchmarkId>> = {
  feeEarnings: "altManagers",
  ownedInsurer: "lifeInsurers",
  rail: "rail",
  utility: "utilities",
  manufacturing: "industrials",
  serviceRetail: "retailDistribution",
};

/**
 * The context a parts company is handed. The benchmark peers' saved figures arrive in reference.benchmarks, which the
 * loader fills for the tickers the spec names (benchmarkTickers): EV/EBITDA from peer-multiples.json and the life
 * insurers' P/B ex-AOCI from kind-peer-figures.json, each with its price date.
 */
export type PartsContext = KindContext;

/** Every ticker the defaults read a figure from; the spec names them so the loader hands their saved figures over. */
export const PARTS_BENCHMARK_TICKERS: string[] = [...new Set(Object.values(BENCHMARK_GROUPS).flatMap((group) => [...group.tickers, ...Object.keys(group.excluded ?? {})]))];

export interface BenchmarkReading {
  group: BenchmarkGroup;
  /** Each peer's saved figure and its price date: from the benchmarks the loader hands over, else the kind peers' figures. */
  values: { ticker: string; value: number; from: "saved"; priceAsOf: string | null; caveat?: string }[];
  median: number | null;
  /** The default multiple: median × scale; null with fewer peers than the group's minimum. */
  multiple: number | null;
  /** In words, with the peers and their figures. */
  basis: string;
  /** Peers with a figure left out of the median, and why (other than the company itself). */
  leftOut: { ticker: string; why: string }[];
  /** The lower quartile of the peers' figures (QUARTILE.INC), where a median is taken. */
  lowerQuartile: number | null;
  /** The median with the group's named exclusions put back, and their figures; null where none is excluded or saved. */
  withExcluded: { median: number; values: { ticker: string; value: number }[] } | null;
  /** The lowest and highest of the peers' figures, and the spread (high ÷ low − 1); null with none. */
  range: { low: number; high: number; spread: number } | null;
  /** The basis without the peers left out, and why they are, for a reading that falls back to another. */
  core: string;
  leftWords: string;
}

const two = (value: number): string => value.toFixed(2);

export function readBenchmark(id: BenchmarkId, context: KindContext | null): BenchmarkReading {
  const group = BENCHMARK_GROUPS[id];
  const reference = context?.reference;
  const values: BenchmarkReading["values"] = [];
  const leftOut: BenchmarkReading["leftOut"] = [];
  const self = (context?.ticker ?? "").toUpperCase().replace(".", "-");
  const figureOf = (ticker: string): number | null => {
    if (group.figure === "evEbitda" && reference?.benchmarks?.[ticker]?.exclusion) return null;
    const saved = reference?.benchmarks?.[ticker]?.figures[group.figure] ?? reference?.peerFigures?.[ticker]?.figures[group.figure] ?? null;
    return typeof saved === "number" && Number.isFinite(saved) && saved > 0 ? saved : null;
  };
  const excludedValues: { ticker: string; value: number }[] = [];
  for (const [ticker, why] of Object.entries(group.excluded ?? {})) {
    const value = figureOf(ticker);
    if (value !== null) excludedValues.push({ ticker, value });
    leftOut.push({ ticker, why: value !== null ? `${why} (its ${group.figureLabel} ${two(value)}x)` : why });
  }
  for (const ticker of group.tickers) {
    if (group.leaveOut && ticker === self) continue;
    const benchmark = reference?.benchmarks?.[ticker];
    const peer = reference?.peerFigures?.[ticker];
    if (group.figure === "evEbitda" && benchmark?.exclusion) {
      leftOut.push({ ticker, why: `${ticker} is left out. ${benchmark.exclusion.replace(/\.$/, "")}` });
      continue;
    }
    if (group.leaveOutWhere && (benchmark?.figures[group.leaveOutWhere.figure] ?? peer?.figures[group.leaveOutWhere.figure])) {
      leftOut.push({ ticker, why: group.leaveOutWhere.why(ticker) });
      continue;
    }
    const fromBenchmark = benchmark?.figures[group.figure];
    const saved = fromBenchmark ?? peer?.figures[group.figure] ?? null;
    if (typeof saved !== "number" || !Number.isFinite(saved) || saved <= 0) continue;
    const priceAsOf = fromBenchmark != null ? (benchmark?.from?.[group.figure]?.priceAsOf ?? benchmark?.priceAsOf ?? null) : (peer?.priceAsOf ?? null);
    const caveat = group.caveatOf ? group.caveatOf(ticker, { ...peer?.figures, ...benchmark?.figures }) : group.caveats?.[ticker];
    values.push({ ticker, value: saved, from: "saved", priceAsOf, ...(caveat ? { caveat } : {}) });
  }
  const mid = values.length >= group.minimum ? median(values.map((x) => x.value)) : null;
  const sorted = values.map((x) => x.value).sort((a, b) => a - b);
  const lowerQuartile = mid !== null ? percentile(sorted, 0.25) : null;
  const midWith = mid !== null && excludedValues.length ? median([...sorted, ...excludedValues.map((x) => x.value)]) : null;
  const withExcluded = midWith !== null ? { median: midWith, values: excludedValues } : null;
  const multiple = mid !== null ? mid * group.scale : null;
  // Each figure with what it carries beyond the fee business, wherever it is read (BX's includes its recurring carry).
  const listed = values.map((x) => `${x.ticker} ${two(x.value)}x${x.caveat ? ` (${x.caveat.split(":")[0]})` : ""}`).join(", ");
  const dates = [...new Set(values.map((x) => x.priceAsOf).filter((d): d is string => !!d))].sort();
  const dated = dates.length ? `; saved figures at prices of ${dates.join(", ")}` : "";
  const basis =
    mid === null
      ? `Fewer than ${group.minimum} ${group.label.toLowerCase()} have a saved ${group.figureLabel}${values.length ? ` (${listed})` : ""}`
      : `${group.scale !== 1 ? `${group.scale} × ` : ""}the median ${group.figureLabel} of ${values.length} ${group.label.toLowerCase()}, ${two(mid)}x (${listed}${dated})`;
  const withWords = withExcluded ? `; with ${withExcluded.values.map((x) => x.ticker).join(" and ")} the median would be ${two(withExcluded.median)}x` : "";
  const leftWords = leftOut.length ? `; ${leftOut.map((x) => x.why).join("; ")}${withWords}` : "";
  const figures = values.map((x) => x.value);
  const range = figures.length ? { low: Math.min(...figures), high: Math.max(...figures), spread: Math.max(...figures) / Math.min(...figures) - 1 } : null;
  return { group, values, median: mid, multiple, basis: `${basis}${leftWords}`, leftOut, lowerQuartile, withExcluded, range, core: basis, leftWords };
}

/** The peers' figures as a range, each with what it carries, where a group falls short of its minimum and is shown beside the one in use. */
export function rangeWords(reading: BenchmarkReading): string {
  const g = reading.group;
  if (!reading.range) return "";
  const each = reading.values.map((x) => `${x.ticker} ${two(x.value)}x${x.caveat ? ` (${x.caveat.split(":")[0]})` : ""}`).join(", ");
  const span = reading.values.length > 1 ? `${two(reading.range.low)}x to ${two(reading.range.high)}x, a spread of ${(reading.range.spread * 100).toFixed(0)}%` : `${two(reading.range.low)}x`;
  return `The ${g.label.toLowerCase()}' ${g.figureLabel}s, shown beside as a range and not used (fewer than ${g.minimum}): ${span} (${each}).`;
}

/**
 * A reading in the few words a part's note gives it: the median, the count and the group, the peers left out by ticker,
 * and "see Comps", where every peer and its figure are listed ("the median EV/EBITDA of 25 regulated utilities, 12.79x").
 */
export function shortBasis(reading: BenchmarkReading): string {
  const g = reading.group;
  const left = reading.leftOut.length ? `, ${listWords(reading.leftOut.map((x) => x.ticker))} left out` : "";
  if (reading.median === null) return `fewer than ${g.minimum} ${g.label.toLowerCase()} have a saved ${g.figureLabel}${left}`;
  return `${g.scale !== 1 ? `${g.scale} × ` : ""}the median ${g.figureLabel} of ${reading.values.length} ${g.label.toLowerCase()}, ${two(reading.median)}x${left}`;
}

const capitalize = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * A range shown beside, not used, in a note's few words: its ends, each end's caveat where it has one (BX's 21.96x
 * includes its recurring carry), and "see Comps" for every figure.
 */
/** One end of a range, with its caveat where the peer at that end has one: "21.96x (BX's includes its recurring carry)". */
export function rangeEnd(reading: BenchmarkReading, value: number): string {
  const g = reading.group;
  const at = reading.values.find((x) => x.value === value);
  const caveat = at && g.caveats?.[at.ticker] ? ` (${at.ticker}'s ${g.caveats[at.ticker]!.split(":")[0]})` : "";
  return `${two(value)}x${caveat}`;
}

export function shortRange(reading: BenchmarkReading): string {
  const g = reading.group;
  if (!reading.range) return "";
  const end = (value: number): string => rangeEnd(reading, value);
  const span = reading.values.length > 1 ? `${end(reading.range.low)} to ${end(reading.range.high)}` : end(reading.range.low);
  return `Beside it, not used (fewer than ${g.minimum}): the ${g.label.toLowerCase()}' ${g.figureLabel}s, ${span}; see Comps.`;
}

/** The reading a part's starting multiple comes from: its group's, else the group it falls back to where too few figures are saved. */
export function startingReading(id: BenchmarkId, context: KindContext | null): BenchmarkReading {
  const reading = readBenchmark(id, context);
  const fallback = reading.group.fallback;
  if (reading.multiple !== null || !fallback) return reading;
  const second = readBenchmark(fallback, context);
  return second.multiple !== null ? { ...second, basis: `${reading.core}, so ${second.basis.charAt(0).toLowerCase()}${second.basis.slice(1)}${reading.leftWords}` } : reading;
}

// ── Settings ─────────────────────────────────────────────────────────────────

/** Runbook section 9: net accrued performance fees count at 70% of face. */
export const PERFORMANCE_FEE_HAIRCUT = 0.3;
/** The US federal rate on a corporation's capital gains, on the listed equities' unrealized gain (a default, with a note). */
export const LISTED_GAIN_TAX_RATE = 0.21;
/** Where no life insurer has a saved price to book, an owned insurer is held at book (1.0x) until one does. */
export const INSURER_FALLBACK_MULTIPLE = 1;

export interface PartSettings {
  id: string;
  label: string;
  role: PartRole;
  method: PartMethod;
  /** Added to the sum; a part left out is still shown. */
  included: boolean;
  /** multiple, bookMultiple and insurer parts. */
  multiple: number | null;
  /** faceValue parts (net accrued performance fees). */
  haircut: number | null;
  /** marketValue parts with a cost: tax on the unrealized gain. */
  taxRate: number | null;
}

export interface FeeLboSettings {
  growth: number;
  /** Debt at entry ÷ fee-related earnings. */
  leverage: number;
  interestRate: number;
  taxRate: number;
  years: number;
  targetIrr: number;
  /** Null: exit at the entry multiple. */
  exitMultiple: number | null;
}

export interface PartsSettings {
  family: PartsFamily;
  parts: PartSettings[];
  /** Null for a company with no fee business. */
  feeLbo: FeeLboSettings | null;
}

/** Runbook section 9 leaves the fee business LBO's terms to the builder: a conventional sponsor's, each editable. */
export const FEE_LBO_DEFAULTS = { leverage: 4, spreadOverRiskFree: 0.025, taxRate: 0.21, years: 5, targetIrr: 0.2, growthCap: 0.1, growthFallback: 0.05 } as const;

// ── Figures read from the parts lines ────────────────────────────────────────

type PartsStatement = SectorStatement<"parts">;
const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const v = (value: SourcedValue | null | undefined): number | null => amount(value);
const positive = (value: number | null): number | null => (value !== null && value > 0 ? value : null);
const labelOf = (statement: { period: string; fiscalYear: number }): string => (statement.period === "LTM" ? "LTM" : `${statement.period} ${statement.fiscalYear}`);
const derivedValue = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });

/**
 * A line the parts statement may carry beyond the contract's (the data builder adds lines; see the findings file):
 * read by name so this spec works before and after they land.
 */
export type ExtraPartsLine =
  | "corporateDebt"
  | "corporateCash"
  | "preferredStock"
  | "noncontrollingInterests"
  | "exchangeableUnits"
  | "ownedInsurerBook"
  | "listedHoldingsCost"
  | "cashAndTreasuries"
  | "insuranceOtherInvestments"
  | "convertiblePreferredShares"
  | "ownedInsurerPreferred"
  | "listedGainDeferredTax"
  | "listedGainTaxRate"
  | "underwritingEarnings"
  | "realizedPerformanceFees";

const asSourced = (value: unknown): SourcedValue | null =>
  value && typeof value === "object" && typeof (value as SourcedValue).value === "number" ? (value as SourcedValue) : null;

export const lineOf = (statement: PartsStatement | null, name: ExtraPartsLine | keyof PartsStatement): SourcedValue | null =>
  statement ? asSourced((statement as unknown as Record<string, unknown>)[name]) : null;

/** A segment figure beyond the contract's (interest expense, depreciation, debt), read by name. */
const segmentFigure = (segment: SegmentLine, name: "interestExpense" | "depreciation" | "debt"): SourcedValue | null =>
  asSourced((segment as unknown as Record<string, unknown>)[name]);

function sheetAt(company: CompanyFinancials, date: string): SourcedBalanceSheet | null {
  if (company.ltm.balanceSheet?.date === date) return company.ltm.balanceSheet;
  return [...company.annual.balanceSheets, ...company.quarterly.balanceSheets].find((s) => s.date === date) ?? company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
}

function incomeAt(company: CompanyFinancials, date: string, isLtm: boolean): SourcedIncomeStatement | null {
  if (isLtm && company.ltm.incomeStatement?.date === date) return company.ltm.incomeStatement;
  return company.annual.incomeStatements.find((s) => s.date === date) ?? company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1) ?? null;
}

/** EBITDA for a business segment: its pre-tax earnings plus interest and depreciation where the segment note gives them. */
export function segmentEbitda(segment: SegmentLine): { figure: SourcedValue | null; label: string } {
  const earnings = segment.earnings;
  if (!earnings) return { figure: null, label: "EBITDA" };
  const interest = segmentFigure(segment, "interestExpense");
  const depreciation = segmentFigure(segment, "depreciation");
  if (!interest && !depreciation) return { figure: earnings, label: `${segment.measure} (no interest or depreciation filed for the segment)` };
  const terms = [segment.measure.toLowerCase(), interest ? "interest expense" : null, depreciation ? "depreciation and amortization" : null].filter(Boolean);
  const value = earnings.value + (interest?.value ?? 0) + (depreciation?.value ?? 0);
  return { figure: derivedValue(value, `Segment ${terms.join(" + ")}, from the segment note`), label: interest && depreciation ? "EBITDA" : `EBITDA (${terms.join(" + ")})` };
}

/** A part as the company's lines give it, before the settings: what it is, its metric and claims, and the peer group its default comes from. */
export interface PartPlan {
  id: string;
  label: string;
  role: PartRole;
  method: PartMethod;
  metricLabel: string;
  metric: SourcedValue | null;
  multipleLabel: string | null;
  claims: { label: string; figure: SourcedValue }[];
  /** marketValue: the holdings' cost, for the tax on the gain. */
  cost: SourcedValue | null;
  benchmark: BenchmarkId | null;
  /** marketValue: the tax rate on the gain the filings give (the deferred tax filed on it), else the default applies. */
  filedTaxRate?: SourcedValue | null;
  /** An owned insurer's segment earnings, for the earnings view shown beside its book. */
  earnings?: SourcedValue | null;
  /** The owner's effective tax rate, where its filings tag both lines, for a segment measure filed before tax (ownerTaxRate). */
  earningsTax?: { rate: SourcedValue; words: string } | null;
  /** Why it is valued this way, in a sentence the page shows beside the part's label (so it does not start with the label). */
  note: string;
}

export interface SegmentRow {
  id: string;
  name: string;
  measure: string;
  revenue: SourcedValue | null;
  earnings: SourcedValue | null;
  role: SegmentRole;
  /** The part that values it; for a principal-investing segment, the part whose holdings earn it. */
  valuedIn: string | null;
}

export interface PartsPlan {
  family: PartsFamily;
  latest: { date: string; label: string; isLtm: boolean } | null;
  statement: PartsStatement | null;
  segments: SegmentRow[];
  parts: PartPlan[];
  bridge: {
    corporateDebt: SourcedValue | null;
    preferred: SourcedValue | null;
    noncontrollingInterests: SourcedValue | null;
    corporateCash: SourcedValue | null;
    shares: { label: string; figure: SourcedValue }[];
  };
  /** Where the bridge falls back from a parts line to the base statements, and why. */
  bridgeNotes: string[];
  /** Fee-related earnings over the fiscal years filed, oldest first (managers only). */
  feeEarningsYears: { fiscalYear: number; value: number }[];
}

type NewPart = Omit<PartPlan, "method" | "benchmark" | "cost" | "claims" | "multipleLabel"> & Partial<Pick<PartPlan, "claims" | "cost">>;

/** Where a line is not tagged: what the 10-K text was read to say about it (never an estimate), with the filing. */
/**
 * Where the net accrued carry is the gross less the carry pool the filing states (KKR), what the pool may hold besides:
 * the filing states the pool payable as one figure, so compensation owed on carry already realized but not yet paid may
 * be in it, and the net may be understated by that amount, which the filing does not size.
 */
function carryPoolWords(ticker: string, date: string): string {
  const pool = partsTextAt(ticker, "carryPoolPayable", date)[0];
  if (!pool || pool.value === null) return "";
  const millions = (pool.value / 1e6).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const form = date.endsWith("-12-31") ? "10-K" : "10-Q";
  return ` The carry pool taken off is the $${millions} million payable the ${form} states at ${longDate(date)}; it may include compensation on carry already realized but not yet paid, which the filing does not size, so the net here may be understated by that amount.`;
}

function unstated(ticker: string, figure: string, metric: SourcedValue | null): string {
  if (metric) return "";
  const text = partsTextFor(ticker, figure);
  return text && text.value === null ? ` ${text.note} (10-K ${text.accession}, at ${text.period}.)` : "";
}

/** The parts a company has, read from its lines (no assumptions yet). */
export function partsPlan(company: CompanyFinancials, family: PartsFamily): PartsPlan {
  const block = sectorOf(company.sector, "parts");
  const statement = block ? (block.ltm ?? block.annual.at(-1) ?? null) : null;
  const latest = statement ? { date: statement.date, label: labelOf(statement), isLtm: statement.period === "LTM" } : null;
  const sheet = statement ? sheetAt(company, statement.date) : (company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null);
  const period = latest?.label ?? "";
  const parts: PartPlan[] = [];
  const segments: SegmentRow[] = [];
  const bridgeNotes: string[] = [];
  const segmentList = statement?.segments ?? [];
  const ticker = company.identity.ticker;

  const add = (plan: NewPart): string => {
    const benchmark = BENCHMARK_OF[plan.role] ?? null;
    const method = METHOD_OF[plan.role];
    parts.push({
      claims: [],
      cost: null,
      ...plan,
      method,
      benchmark,
      multipleLabel: plan.role === "feeEarnings" ? "FRE multiple" : benchmark ? BENCHMARK_GROUPS[benchmark].figureLabel : method === "bookMultiple" ? "× book" : null,
    });
    return plan.id;
  };
  const row = (segment: SegmentLine, role: SegmentRole, valuedIn: string | null) =>
    segments.push({ id: segment.id, name: segment.name, measure: segment.measure, revenue: segment.revenue, earnings: segment.earnings, role, valuedIn });

  if (family === "altManager") {
    for (const segment of segmentList) {
      const role = segmentRole(segment, family);
      if (role === "feeEarnings") {
        row(segment, role, add({
          id: segment.id,
          label: segment.name,
          role,
          metricLabel: `Fee-related earnings, ${period}`,
          metric: segment.earnings,
          note: "Fee-related earnings, from the segment note, on the median multiple of them the other alternative managers' saved prices imply (its own left out), the traditional managers' 1.5 × EV/EBITDA beside it.",
        }));
      } else if (role === "ownedInsurer") {
        const { metric, label, note } = insurerCommonBook(statement);
        row(segment, role, add({
          id: segment.id,
          label: segment.name,
          role,
          metricLabel: `${label}, ${period}`,
          metric,
          earnings: segment.earnings,
          earningsTax: ownerTaxRate(company),
          note: `An annuity and life insurer: valued on its book excluding AOCI at the life insurers' price to that book, as the insurer kind values a life insurer; its ${segment.measure.toLowerCase()} give a cross-check, not added.${note}${unstated(ticker, "ownedInsurerBook", lineOf(statement, "ownedInsurerBook"))}`,
        }));
      } else {
        row(segment, role, "investments");
      }
    }
    // An owned insurer the mapping gives a book for but no segment (a holding reported inside another segment).
    if (lineOf(statement, "ownedInsurerBook") && !parts.some((p) => p.role === "ownedInsurer")) {
      add({ id: "ownedInsurer", label: "Owned insurer", role: "ownedInsurer", metricLabel: `Book value excluding AOCI, ${period}`, metric: lineOf(statement, "ownedInsurerBook"), note: "An owned insurer, on its book excluding AOCI at the life insurers' price to that book." });
    }
    add({
      id: "performanceFees",
      label: "Net accrued performance fees",
      role: "performanceFees",
      metricLabel: `Net accrued performance revenues, ${period}`,
      metric: lineOf(statement, "accruedPerformanceFees"),
      note: `Carried interest earned but not yet realized, net of the compensation owed on it: counted at 70% of face, about 21 points for the tax due when it is realized and 9 for the time and market risk until then (this version's default).${unstated(ticker, "accruedPerformanceFees", lineOf(statement, "accruedPerformanceFees"))}${statement ? carryPoolWords(ticker, statement.date) : ""}${lineOf(statement, "realizedPerformanceFees") ? "" : " No net realized performance revenues are tagged, so no realized-carry part is offered."}`,
    });
    const realized = lineOf(statement, "realizedPerformanceFees");
    if (realized) {
      add({
        id: "realizedCarry",
        label: "Realized carry",
        role: "realizedCarry",
        metricLabel: `Net realized performance revenues, ${period}`,
        metric: realized,
        note: "Carried interest as a recurring stream: the net realized performance revenues capitalized with no growth at the cost of equity at a beta of one. Optional and off by default: it overlaps the accrued carry, which is what is realized next.",
      });
    }
    add({
      id: "investments",
      label: "Balance-sheet investments",
      role: "investments",
      metricLabel: `The company's own investments, ${period}`,
      metric: lineOf(statement, "balanceSheetInvestments"),
      note: "The company's own investments in its funds and other holdings, at book (fair value for most): the principal-investing earnings come from these, so they are not multiplied as well.",
    });
  } else {
    for (const segment of segmentList) {
      const role = segmentRole(segment, family);
      if (role === "insurance") {
        const float = lineOf(statement, "insuranceFloat");
        row(segment, role, add({
          id: segment.id,
          // Named for what it computes (the insurers' other investments less the float they owe), not the segment, which
          // the segment table keeps: it is negative where the float is larger than the investments it values.
          label: "Insurance investments less float",
          role,
          metricLabel: `The insurers' other investments at book, ${period}`,
          metric: lineOf(statement, "insuranceOtherInvestments"),
          claims: float ? [{ label: "Insurance float", figure: float }] : [],
          note: "Insurance on book, no franchise value: the investments the float funds are counted in their own parts (the listed equities at market, the cash and Treasuries at face) and here (the rest, at book), and the float is a claim on them at face, so underwriting profit earns no premium over book here (the underwriting part, off by default, values it).",
        }));
        const underwriting = lineOf(statement, "underwritingEarnings");
        if (underwriting && !parts.some((p) => p.role === "underwriting")) {
          add({
            id: "underwriting",
            label: "Underwriting earnings",
            role: "underwriting",
            metricLabel: "Net underwriting earnings, three-year average",
            metric: underwriting,
            note: "The franchise value the insurance part leaves out: net underwriting earnings, averaged over three years, capitalized with no growth at the cost of equity at a beta of one. Optional and off by default, as underwriting profit is not assured; tick it to add it.",
          });
        }
      } else if (role === "principal") {
        row(segment, role, "listedEquities");
      } else if (role === "rail" || role === "utility" || role === "manufacturing" || role === "serviceRetail") {
        const ebitda = segmentEbitda(segment);
        const debt = segmentFigure(segment, "debt");
        const carriesDebt = role === "rail" || role === "utility";
        const group = BENCHMARK_GROUPS[BENCHMARK_OF[role]!];
        row(segment, role, add({
          id: segment.id,
          label: segment.name,
          role,
          metricLabel: `${ebitda.label}, ${period}`,
          metric: ebitda.figure,
          claims: carriesDebt && debt ? [{ label: `${segment.name} debt`, figure: debt }] : [],
          note: carriesDebt
            ? `On EV/EBITDA against ${group.label.toLowerCase()}, less its own debt, which it borrows without recourse to the parent.`
            : `On EV/EBITDA against ${group.label.toLowerCase()}; its borrowings are in the corporate debt.`,
        }));
      } else {
        row(segment, role, null);
      }
    }
    add({
      id: "listedEquities",
      label: "Listed equities",
      role: "listedEquities",
      metricLabel: `Listed equity holdings at market, ${period}`,
      metric: lineOf(statement, "listedHoldings"),
      cost: lineOf(statement, "listedHoldingsCost"),
      filedTaxRate: lineOf(statement, "listedGainTaxRate"),
      note: "The listed equity portfolio at market, less the tax on the gain over cost, which would be paid on a sale (the gain may never be realized).",
    });
    add({
      id: "cashAndTreasuries",
      label: "Cash and Treasuries",
      role: "cashAndTreasuries",
      metricLabel: `Cash and US Treasury bills, ${period}`,
      metric: lineOf(statement, "cashAndTreasuries"),
      note: "Cash and short-dated US Treasury bills at face.",
    });
  }

  // The bridge: the parts lines where the mapping gives them, else the base statements, with a note.
  const base = (line: keyof SourcedBalanceSheet): SourcedValue | null => (sheet ? asSourced(sheet[line]) : null);
  let corporateDebt = lineOf(statement, "corporateDebt");
  if (!corporateDebt) {
    const total = base("totalDebt");
    const carried = parts.flatMap((p) => p.claims.filter((c) => / debt$/.test(c.label)).map((c) => c.figure.value));
    if (total && carried.length) {
      corporateDebt = derivedValue(total.value - carried.reduce((s, x) => s + x, 0), "Total debt − the debt the parts carry themselves");
      bridgeNotes.push("Corporate debt is total debt less the debt the parts carry: the mapping gives no corporate debt line yet.");
    } else if (total) {
      corporateDebt = total;
      bridgeNotes.push(
        family === "altManager"
          ? "Corporate debt is total debt as the base balance sheet gives it, which may include consolidated funds' borrowings: the mapping gives no corporate debt line yet."
          : "Corporate debt is total debt as the base balance sheet gives it: the mapping gives no corporate debt line yet.",
      );
    }
  }
  let preferred = lineOf(statement, "preferredStock") ?? base("preferredStock");
  // A mandatory convertible is counted as the common shares it converts into, as the filing states them, not deducted.
  const converted = lineOf(statement, "convertiblePreferredShares");
  if (converted && preferred) {
    bridgeNotes.push(
      `The preferred (${(preferred.value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 })}m) is a mandatory convertible: it is counted as the ` +
        `${(converted.value / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}m common shares it converts into, not deducted.`,
    );
    preferred = derivedValue(0, "The mandatory convertible preferred is counted as the shares it converts into, not deducted");
  }
  let noncontrollingInterests = lineOf(statement, "noncontrollingInterests");
  if (!noncontrollingInterests && family === "conglomerate") {
    noncontrollingInterests = base("minorityInterest");
    if (noncontrollingInterests) bridgeNotes.push("Noncontrolling interests are the balance sheet's: every part is a consolidated business.");
  } else if (!noncontrollingInterests) {
    bridgeNotes.push("No noncontrolling interest is subtracted: the segment measures exclude the consolidated funds' outside investors, and units exchangeable for shares are counted with the shares.");
  }
  let corporateCash = lineOf(statement, "corporateCash");
  if (!corporateCash && family === "altManager") {
    corporateCash = base("cashAndCashEquivalents");
    if (corporateCash) bridgeNotes.push("Corporate cash is cash and equivalents as the base balance sheet gives it: the mapping gives no corporate cash line yet.");
  }
  const common = lineOf(statement, "sharesOutstanding") ?? base("sharesOutstanding");
  const units = lineOf(statement, "exchangeableUnits");
  const shares = [
    ...(common ? [{ label: family === "conglomerate" ? "Class B equivalent shares" : "Common shares", figure: common }] : []),
    ...(units ? [{ label: "Units exchangeable one for one", figure: units }] : []),
    ...(converted ? [{ label: "Mandatory convertible preferred, as converted", figure: converted }] : []),
  ];

  const feeEarningsYears = (block?.annual ?? [])
    .map((s) => {
      const fee = s.segments.filter((seg) => seg.earnings && segmentRole(seg, family) === "feeEarnings");
      return fee.length ? { fiscalYear: s.fiscalYear, value: fee.reduce((sum, seg) => sum + seg.earnings!.value, 0) } : null;
    })
    .filter((x): x is { fiscalYear: number; value: number } => x !== null);

  return { family, latest, statement, segments, parts, bridge: { corporateDebt, preferred, noncontrollingInterests, corporateCash, shares }, bridgeNotes, feeEarningsYears };
}

// ── Defaults ─────────────────────────────────────────────────────────────────

const pct = (value: number | null | undefined, digits = 1): string => (finite(value) ? `${(value * 100).toFixed(digits)}%` : "n/a");
const times = (value: number | null | undefined, digits = 2): string => (finite(value) ? `${value.toFixed(digits)}x` : "n/a");

const millionsWords = (value: number): string => `${(value / 1e6).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}m`;

/**
 * An owned insurer's common book excluding AOCI: its book less its own preferred stock held outside the company, at
 * the liquidation preference (Athene's), which ranks ahead of the common equity the company owns.
 */
function insurerCommonBook(statement: SectorStatement<"parts"> | null): { metric: SourcedValue | null; label: string; note: string } {
  const book = lineOf(statement, "ownedInsurerBook");
  const preferred = lineOf(statement, "ownedInsurerPreferred");
  if (!book || !preferred) return { metric: book, label: "Book value excluding AOCI", note: "" };
  const m = (x: number) => (x / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 });
  return {
    metric: derivedValue(book.value - preferred.value, `Book value excluding AOCI ${m(book.value)}m − the insurer's preferred stock at its liquidation preference ${m(preferred.value)}m`),
    label: "Common book value excluding AOCI",
    note: ` Its own preferred stock (${m(preferred.value)}m at liquidation preference, held outside the company) is taken off the book first: the company owns the common equity.`,
  };
}

/** The US federal statutory rate on a corporation's income: the earnings view's rate where the owner's own is not tagged. */
export const STATUTORY_TAX_RATE = 0.21;

/**
 * The owner's effective tax rate, for an owned insurer's segment measure filed before tax: its latest fiscal year's income
 * tax expense ÷ income before tax, both as tagged (the same period, the same filing); null where either is not tagged, the
 * pre-tax income is not positive or the rate is outside 0 to 100%, and the statutory rate applies, labelled.
 */
export function ownerTaxRate(company: CompanyFinancials): { rate: SourcedValue; words: string } | null {
  const year = company.annual.incomeStatements.at(-1);
  const tax = year?.incomeTaxExpense ?? null;
  const pre = year?.incomeBeforeTax ?? null;
  if (!year || !tax || !pre || tax.source.kind !== "reported" || pre.source.kind !== "reported") return null;
  if (!(pre.value > 0) || tax.value < 0 || tax.value >= pre.value) return null;
  const filing = company.filings[tax.source.filing];
  const m = (x: number) => (x / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const where = filing ? `${filing.form} ${filing.accession}` : "filings";
  const rate = tax.value / pre.value;
  return {
    rate: derivedValue(
      rate,
      `Fiscal ${year.fiscalYear}'s income tax expense ${m(tax.value)}m (${tax.source.tag}) ÷ income before tax ${m(pre.value)}m (${pre.source.tag}), both tagged in the ${where}`,
    ),
    words:
      `${(rate * 100).toFixed(1)}%, its own effective rate for fiscal ${year.fiscalYear} ` +
      `(income tax ${m(tax.value)}m ÷ pre-tax income ${m(pre.value)}m, both tagged in its ${filing?.form ?? "filings"})`,
  };
}

/**
 * The earnings view of an owned insurer, beside its book: its segment's earnings at the life insurers' median P/E where
 * enough are saved, with the value it gives; else what is missing. Shown, not added to the sum.
 */
export function earningsView(plan: PartPlan, context: KindContext | null, ticker?: string): { value: number | null; note: string } {
  const reading = readBenchmark("lifeInsurersEarnings", context);
  const m = (x: number) => (x / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (!plan.earnings) return { value: null, note: " Earnings view: the segment's earnings are not filed for the period." };
  if (reading.multiple === null) {
    return {
      value: null,
      note: ` Earnings view (a cross-check, not added): the segment's earnings, ${m(plan.earnings.value)}m, at the life insurers' P/E; not shown, as ${shortBasis(reading)}.`,
    };
  }
  const measure = ticker ? OWNED_INSURER_MEASURES[ticker.toUpperCase()] : undefined;
  const head = ` Earnings view (a cross-check, not added): the segment's earnings, ${m(plan.earnings.value)}m`;
  const at = `× ${times(reading.multiple)} (${shortBasis(reading)})`;
  if (!measure?.beforeTax) {
    const value = plan.earnings.value * reading.multiple;
    return { value, note: `${head}, ${at} = ${m(value)}m.` };
  }
  // A measure filed before tax goes after tax first, as a P/E is a price over earnings after tax.
  const rate = plan.earningsTax?.rate.value ?? STATUTORY_TAX_RATE;
  const rateWords = plan.earningsTax ? plan.earningsTax.words : `${(STATUTORY_TAX_RATE * 100).toFixed(0)}%, the US federal statutory rate (its effective rate is not tagged)`;
  const after = plan.earnings.value * (1 - rate);
  const value = after * reading.multiple;
  return { value, note: `${head}, are before tax; at ${rateWords}, ${m(after)}m after tax, ${at} = ${m(value)}m.` };
}

/**
 * What an owned insurer's segment measure is, in the filing's own words, by the company that owns it (only what the filing
 * says). Apollo's 10-K for 2025 (0001858681-26-000013) defines spread related earnings and says Segment Income is before tax
 * (its Adjusted Net Income is Segment Income less HoldCo financing costs and estimated income taxes) and a supplemental measure.
 */
export const OWNED_INSURER_MEASURES: Record<string, { name: string; beforeTax: boolean; words: string }> = {
  APO: {
    name: "spread related earnings",
    beforeTax: true,
    words:
      "Spread related earnings (SRE), Athene's measure, are in Apollo's 10-K \"a component of Segment Income that is used to assess the performance of " +
      "the Retirement Services segment, excluding certain market volatility\"; Segment Income is a supplemental measure, not a GAAP figure, and " +
      "before tax (the 10-K's Adjusted Net Income is \"Segment Income less HoldCo interest and other financing costs and estimated income taxes\").",
  },
};

/** The owned insurer the company's price includes, by name ("Athene", "Global Atlantic"), or null. */
const ownedInsurerName = (plan: PartsPlan): string | null => {
  const part = plan.parts.find((p) => p.role === "ownedInsurer");
  return part ? insurerName(part.label) : null;
};

/** An owned insurer's own name, from a segment named for it: "Insurance (Global Atlantic)" → "Global Atlantic". */
export const insurerName = (label: string): string => /\(([^)]+)\)/.exec(label)?.[1] ?? label;

/**
 * The owned insurers left out of the sum because their comparable book is unresolved (KKR's Global Atlantic), with what the
 * filings say about their size: the company's own book value, which includes its net investment in them (a text
 * figure), and their segment's earnings. Never a floor: the rest of the sum is not a lower bound.
 */
export function excludedInsurers(plan: PartsPlan, ticker: string, included: (id: string) => boolean): PartsResults["excluded"] {
  return plan.parts
    .filter((p) => p.role === "ownedInsurer" && !p.metric && !included(p.id))
    .map((p) => {
      const book = partsTextLatest(ticker, "bookValue");
      const earnings = plan.segments.find((s) => s.valuedIn === p.id)?.earnings ?? null;
      const name = insurerName(p.label);
      const sizes = [
        book?.value
          ? `${ticker}'s book value, which includes its net investment in ${name}, is ${millionsWords(book.value)} at ${book.period} (its ${partsTextForm(book)}, ${book.accession}, MD&A, non-GAAP: "${book.quote}", in thousands)`
          : null,
        earnings ? `${name}'s operating earnings (its segment's measure) are ${millionsWords(earnings.value)} over ${plan.latest?.label ?? "the latest period"}` : null,
      ].filter(Boolean);
      return {
        name,
        note: `The subtotal excludes ${name}. Its book value on the life peers' basis is unresolved, so the full valuation and price comparison are withheld. ${ticker}'s implied FRE multiple carries the insurer's value and is excluded from other managers' medians.${sizes.length ? ` For scale, ${sizes.join("; ")}.` : ""}`,
      };
    });
}

/**
 * An owned insurer on the life insurers' median (the live path): the multiple, the pool with each insurer's figure, that the
 * median is theirs and not an estimate of the insurer's own multiple, and what 0.1x moves the value, in dollars a share.
 */
function insurerMedianWords(plan: PartPlan, reading: BenchmarkReading, shares: number | null): string {
  const each = [...reading.values].sort((a, b) => a.value - b.value).map((x) => `${x.ticker} ${two(x.value)}x`).join(", ");
  const name = insurerName(plan.label);
  const step = plan.metric && finite(shares) && shares > 0 ? (plan.metric.value * 0.1) / shares : null;
  const m = (x: number, digits: number): string => (x / 1e6).toLocaleString("en-US", { maximumFractionDigits: digits });
  const stepWords = step !== null ? ` Each 0.1x moves the value ${perShare(step)} a share (0.1 × the ${m(plan.metric!.value, 0)}m book ÷ ${m(shares!, 1)}m shares).` : "";
  const g = reading.group;
  return ` ${g.figureLabel} ${times(reading.multiple!)}: the median of ${reading.values.length} ${g.label.toLowerCase()} (${each}; see Comps), not an estimate of ${name}'s own multiple.${stepWords}`;
}

/** A part's starting multiple, haircut and tax rate, and the note that says where each came from. */
export function partDefault(plan: PartPlan, context: KindContext | null, extra: { shares?: number | null; ticker?: string } = {}): { settings: PartSettings; note: string } {
  const settings: PartSettings = { id: plan.id, label: plan.label, role: plan.role, method: plan.method, included: true, multiple: null, haircut: null, taxRate: null };
  let note = plan.note;
  if (plan.benchmark) {
    const reading = startingReading(plan.benchmark, context);
    if (reading.multiple !== null) {
      settings.multiple = reading.multiple;
      // The note gives the median, the count and what is left out; the Comps tab lists every peer and its figure.
      const own = readBenchmark(plan.benchmark, context);
      const fellBack = reading.group.id !== plan.benchmark;
      if (plan.role === "ownedInsurer" && plan.metric) note += insurerMedianWords(plan, reading, extra.shares ?? null);
      else note += ` ${plan.role === "feeEarnings" ? "FRE multiple" : reading.group.figureLabel} ${times(reading.multiple)}: ${fellBack ? `${shortBasis(own)}, so ` : ""}${shortBasis(reading)}; see Comps.`;
      const beside = fellBack ? shortRange(own) : "";
      if (beside) note += ` ${beside}`;
      if (reading.group.lowerQuartileBeside && reading.lowerQuartile !== null) {
        note += ` Beside it, not used: their lower quartile, ${times(reading.lowerQuartile * reading.group.scale)} (the value per share at it is shown with the peers).`;
      }
    } else if (plan.role === "ownedInsurer") {
      settings.multiple = INSURER_FALLBACK_MULTIPLE;
      note += ` ${capitalize(shortBasis(reading))}: the fallback is book, no premium (1.00x), until three are saved.`;
    } else {
      note += ` ${capitalize(shortBasis(reading))}: no multiple is set; enter one.`;
    }
    if (plan.role === "ownedInsurer" && reading.multiple === null) note += ` The basis is the insurer kind's for a life insurer (${equityBasisFor("life") === "bookExAoci" ? "book excluding AOCI" : "book"}).`;
    if (plan.role === "ownedInsurer" && plan.metric) note += earningsView(plan, context, extra.ticker).note;
  } else if (plan.method === "bookMultiple") {
    settings.multiple = 1;
  }
  if (plan.role === "ownedInsurer" && !plan.metric) {
    // No comparable book for the owned insurer. Display its exclusion and withhold the headline.
    settings.included = false;
    note += ` The subtotal excludes ${insurerName(plan.label)} until its book is reconciled on the peer basis.`;
  }
  if (plan.role === "underwriting" || plan.role === "realizedCarry") {
    settings.included = false;
    const rate = context ? context.reference.riskFreeRate + context.reference.equityRiskPremium : null;
    if (rate && rate > 0) {
      settings.multiple = 1 / rate;
      note += ` ${times(1 / rate)}: 1 ÷ (the risk-free rate ${(context!.reference.riskFreeRate * 100).toFixed(2)}% + the equity risk premium ${(context!.reference.equityRiskPremium * 100).toFixed(2)}%).`;
    } else {
      note += " No risk-free rate or premium is saved: no multiple is set; enter one.";
    }
  }
  if (plan.role === "performanceFees") settings.haircut = PERFORMANCE_FEE_HAIRCUT;
  if (plan.role === "listedEquities") {
    const filed = plan.filedTaxRate && plan.filedTaxRate.value > 0 && plan.filedTaxRate.value < 1 ? plan.filedTaxRate.value : null;
    settings.taxRate = plan.cost ? (filed ?? LISTED_GAIN_TAX_RATE) : null;
    if (!plan.cost) note += " No cost is filed, so no tax on the gain is taken.";
    else if (filed !== null) note += ` The tax is the deferred tax liability the 10-K files on the investments' unrealized appreciation, ${(filed * 100).toFixed(1)}% of the listed equities' gain at the annual report's date (it covers all investments; 21% federal is the fallback where none is filed).`;
    else note += " The tax is at 21%, the federal rate: a labelled fallback, as no deferred tax on the unrealized appreciation is filed.";
  }
  return { settings, note };
}

/** Fee-related earnings growth over the years filed (up to three): the compound rate, floored at zero and capped. */
export function feeEarningsGrowth(years: { fiscalYear: number; value: number }[]): { value: number; basis: string } {
  const recent = years.slice(-3);
  const first = recent[0];
  const last = recent.at(-1);
  if (!first || !last || last.fiscalYear === first.fiscalYear || first.value <= 0 || last.value <= 0) {
    return { value: FEE_LBO_DEFAULTS.growthFallback, basis: `Fewer than two years of fee-related earnings are filed: ${pct(FEE_LBO_DEFAULTS.growthFallback)} a year stands in.` };
  }
  const span = last.fiscalYear - first.fiscalYear;
  const cagr = (last.value / first.value) ** (1 / span) - 1;
  const value = Math.min(Math.max(cagr, 0), FEE_LBO_DEFAULTS.growthCap);
  return {
    value,
    basis: `Fee-related earnings grew ${pct(cagr)} a year from fiscal ${first.fiscalYear} to ${last.fiscalYear}${value !== cagr ? `; held at ${pct(value)} (between zero and a ${pct(FEE_LBO_DEFAULTS.growthCap, 0)} cap) for a five-year hold` : ""}.`,
  };
}

function partsDefaults(company: CompanyFinancials, quote: MarketQuote | null, context: KindContext): KindDefaults<PartsSettings> {
  void quote; // Never tuned toward the price.
  const ticker = (context.ticker || company.identity.ticker).toUpperCase();
  const family = partsFamily(ticker, context.group);
  const plan = partsPlan(company, family);
  const notes: string[] = [];
  const fieldNotes: Record<string, string> = {};
  const planShares = plan.bridge.shares.reduce((sum, x) => sum + x.figure.value, 0) || null;
  const parts = plan.parts.map((p) => {
    const { settings, note } = partDefault(p, context, { shares: planShares, ticker });
    fieldNotes[`part:${p.id}`] = note;
    notes.push(`${p.label}: ${note}`);
    return settings;
  });
  if (!plan.statement) notes.push("The filings give no segment lines yet: there are no parts to value.");
  notes.push(...plan.bridgeNotes);
  notes.push(...excludedInsurers(plan, ticker, (id) => parts.find((p) => p.id === id)?.included !== false).map((x) => x.note));

  let feeLbo: FeeLboSettings | null = null;
  if (family === "altManager") {
    const growth = feeEarningsGrowth(plan.feeEarningsYears);
    const rate = context.reference.riskFreeRate + FEE_LBO_DEFAULTS.spreadOverRiskFree;
    feeLbo = { growth: growth.value, leverage: FEE_LBO_DEFAULTS.leverage, interestRate: rate, taxRate: FEE_LBO_DEFAULTS.taxRate, years: FEE_LBO_DEFAULTS.years, targetIrr: FEE_LBO_DEFAULTS.targetIrr, exitMultiple: null };
    fieldNotes["feeLbo.growth"] = growth.basis;
    fieldNotes["feeLbo.leverage"] = `Debt of ${times(FEE_LBO_DEFAULTS.leverage, 1)} fee-related earnings: a conventional sponsor's leverage on a recurring fee stream.`;
    fieldNotes["feeLbo.interestRate"] = `Interest at ${pct(rate, 2)}: the ${pct(context.reference.riskFreeRate, 2)} risk-free rate plus ${pct(FEE_LBO_DEFAULTS.spreadOverRiskFree, 1)}.`;
    fieldNotes["feeLbo.exitMultiple"] = "Exit at the entry multiple, so the return comes from growth and debt paid down, not from a change in the multiple.";
    notes.push(
      `Fee business LBO: bought at the parts' fee-related earnings multiple with ${times(FEE_LBO_DEFAULTS.leverage, 1)} debt; ${growth.basis.replace(/\.$/, "")}; ${pct(FEE_LBO_DEFAULTS.taxRate, 0)} tax, a ${FEE_LBO_DEFAULTS.years}-year hold and a ${pct(FEE_LBO_DEFAULTS.targetIrr, 0)} target return.`,
    );
  }
  return { settings: { family, parts, feeLbo }, notes, fieldNotes };
}

// ── Comparables ──────────────────────────────────────────────────────────────

export const PARTS_MULTIPLES: KindMultiple[] = [
  { id: "priceToFre", label: "P / FRE", unit: "x", lowerIsCheaper: true },
  { id: "priceEarnings", label: "P / E", unit: "x", lowerIsCheaper: true },
  { id: "priceToBook", label: "P / B", unit: "x", lowerIsCheaper: true },
  { id: "dividendYield", label: "Dividend yield", unit: "%", lowerIsCheaper: false },
];

export interface PartsOwnFigures {
  /** Fee-related earnings over every segment that reports them, and per share (shares and exchangeable units). */
  feeEarnings: number | null;
  feeEarningsPerShare: number | null;
  earningsPerShare: number | null;
  /** How the earnings per share were found, in words; null where they were not. */
  earningsPerShareBasis: string | null;
  bookPerShare: number | null;
  dividendsPerShare: number | null;
  returnOnEquity: number | null;
  /** The shares the value is spread over (with exchangeable units). */
  shares: number | null;
}

/**
 * The company's own common shares, which its stockholders' equity belongs to: the base balance sheet's count, else the
 * parts' common line. A cover-page count summed over every class can take in the class the exchangeable units are held
 * as (Ares's Class C, one per Ares Operating Group unit), whose owners sit in noncontrolling interests; where the base
 * count is nearer the parts' common shares plus those units than the common shares alone, the parts' common line is read.
 */
export function ownCommonShares(plan: PartsPlan, sheet: SourcedBalanceSheet | null): number | null {
  const base = sheet ? positive(v(sheet.sharesOutstanding)) : null;
  const partsCommon = positive(v(lineOf(plan.statement, "sharesOutstanding")));
  const units = positive(v(lineOf(plan.statement, "exchangeableUnits")));
  if (base === null) return partsCommon;
  const holdsUnits = partsCommon !== null && units !== null && Math.abs(base - partsCommon - units) < Math.abs(base - partsCommon);
  return holdsUnits ? partsCommon : base;
}

export function ownFigures(company: CompanyFinancials, family: PartsFamily, plan: PartsPlan = partsPlan(company, family)): PartsOwnFigures {
  const shares = positive(plan.bridge.shares.reduce((sum, s) => sum + s.figure.value, 0) || null);
  const fee = plan.parts.filter((p) => p.role === "feeEarnings" && p.metric);
  const feeEarnings = fee.length ? fee.reduce((sum, p) => sum + p.metric!.value, 0) : null;
  const date = plan.latest?.date ?? company.ltm.incomeStatement?.date ?? company.annual.incomeStatements.at(-1)?.date ?? "";
  const income = incomeAt(company, date, plan.latest?.isLtm ?? true);
  const sheet = sheetAt(company, date);
  const netIncome = v(plan.statement?.netIncomeToCommon) ?? (income ? v(income.netIncome) : null);
  const diluted = income ? positive(v(income.weightedAverageSharesOutDiluted)) : null;
  const filedEps = income ? v(income.epsDiluted) : null;
  const equity = sheet ? v(sheet.totalStockholdersEquity) : null;
  const common = ownCommonShares(plan, sheet);
  // Diluted EPS as filed; else net income to common over the diluted weighted shares; else, where the filings tag
  // neither (KKR's, Ares's and Berkshire's saved statements carry neither), over the company's own common shares at the period end.
  const [eps, earningsPerShareBasis] =
    filedEps !== null
      ? [filedEps, "Diluted earnings per share, as filed"]
      : netIncome !== null && diluted
        ? [netIncome / diluted, "Net income to common ÷ diluted weighted-average shares"]
        : netIncome !== null && common
          ? [netIncome / common, "Net income to common ÷ the company's own common shares at the period end (no diluted earnings per share or weighted share count is tagged)"]
          : [null, null];
  return {
    feeEarnings,
    feeEarningsPerShare: feeEarnings !== null && shares ? feeEarnings / shares : null,
    earningsPerShare: eps,
    earningsPerShareBasis,
    // Equity attributable to the company over its own shares (the units' owners sit in noncontrolling interests).
    bookPerShare: equity !== null && common ? equity / common : null,
    dividendsPerShare: v(plan.statement?.dividendsDeclaredPerShare),
    returnOnEquity: netIncome !== null && equity !== null && equity > 0 ? netIncome / equity : null,
    shares,
  };
}

/** A company's own comparables figures at a price (also what it contributes as a peer). */
export function figuresAtPrice(own: PartsOwnFigures, price: number | null): Record<string, number | null> {
  const p = finite(price) && price > 0 ? price : null;
  const ratio = (base: number | null): number | null => (p !== null && base !== null && base > 0 ? p / base : null);
  return {
    priceToFre: ratio(own.feeEarningsPerShare),
    priceEarnings: ratio(own.earningsPerShare),
    priceToBook: ratio(own.bookPerShare),
    dividendYield: p !== null && own.dividendsPerShare !== null ? own.dividendsPerShare / p : null,
    roe: own.returnOnEquity,
  };
}

/**
 * The multiple of fee-related earnings a manager's own share price implies, given its other parts on their starting
 * settings (no peers' figures: an owned insurer at book, the carry at 70%): what the other managers read as a peer
 * figure, never the manager itself. Linear in the fee multiple, so the multiple the parts are valued at to find it does
 * not matter. Null for a company with no fee-related earnings, or without a price or a share count.
 */
export function impliedFeeMultiple(company: CompanyFinancials, price: number | null, benchmarks: Record<string, KindBenchmarkFigures> | null = null): number | null {
  const family = partsFamily(company.identity.ticker, null);
  if (family !== "altManager" || !finite(price) || price <= 0) return null;
  const plan = partsPlan(company, family);
  if (!plan.parts.some((p) => p.role === "feeEarnings" && p.metric)) return null;
  const insurer = ownedInsurerMultiple(company, plan, benchmarks);
  const parts = plan.parts.map((p) => {
    const start = partDefault(p, null).settings;
    if (p.role === "ownedInsurer" && insurer !== null) return { ...start, multiple: insurer };
    return p.role === "feeEarnings" ? { ...start, multiple: start.multiple ?? 1 } : start;
  });
  const valuation = valueParts(engineInput(company, plan, { family, parts, feeLbo: null }, null));
  const implied = priceImpliedOf(plan, valuation, price);
  return implied && implied.what === "feeMultiple" && implied.inUse !== null && finite(implied.implied) ? implied.implied : null;
}

/**
 * The multiple an owned insurer with a book starts at, as the page values it: the life insurers' median from their saved
 * figures (benchmarks, as the loader hands them over), else the fallback, book; null where there is no valued insurer.
 */
export function ownedInsurerMultiple(company: CompanyFinancials, plan: PartsPlan, benchmarks: Record<string, KindBenchmarkFigures> | null): number | null {
  const part = plan.parts.find((p) => p.role === "ownedInsurer" && p.metric && p.benchmark);
  if (!part) return null;
  const reading = startingReading(part.benchmark!, benchmarks ? ({ ticker: company.identity.ticker, reference: { benchmarks, peerFigures: {} } } as unknown as KindContext) : null);
  return reading.multiple ?? INSURER_FALLBACK_MULTIPLE;
}

export interface PartsCrossCheck {
  /** The multiple the cross-check reads: P/FRE against the other managers, else P/E; P/B alone for a conglomerate. */
  method: "priceToFre" | "priceEarnings" | "priceToBook" | null;
  label: string;
  own: Record<string, number | null>;
  peers: { ticker: string; name: string; figures: Record<string, number | null> }[];
  range: PeerRange | null;
  /** Why the cross-check reads what it does, or why there is none. */
  note: string;
  /**
   * Whose prices in the cross-check pay for an owned insurer as well as a fee business, as one numbered note in the same
   * words on every manager's page (APO's first, then KKR's), or null where none does.
   */
  insurers: string | null;
}

/** The insurer each alternative manager owns, whose value its price carries beside its fee business. */
const MANAGER_INSURERS: Record<string, string> = { APO: "Athene", KKR: "Global Atlantic" };
const listWords = (items: string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

function crossCheckOf(ticker: string, family: PartsFamily, own: PartsOwnFigures, price: number | null, context: KindContext, insurer: string | null = null): PartsCrossCheck {
  const atPrice = figuresAtPrice(own, price);
  const peers = Object.values(context.reference.peerFigures)
    .filter((peer) => peer.kind === "parts" && peer.ticker.toUpperCase() !== ticker.toUpperCase())
    .map((peer) => ({ ticker: peer.ticker, name: peer.name, figures: peer.figures }));
  const column = (id: string): (number | null)[] => peers.map((peer) => peer.figures[id] ?? null);
  if (family === "altManager") {
    const fre = peerRange(column("priceToFre"), own.feeEarningsPerShare);
    // Every manager's P/FRE is a whole-company price over fee earnings: where a price pays for an owned insurer too (its own,
    // or a peer's in the range), one note says so, in the same words and order on every manager's page; the label stays short.
    const carried = Object.entries(MANAGER_INSURERS)
      .filter(([t]) => (insurer && t === ticker.toUpperCase()) || peers.some((peer) => peer.ticker.toUpperCase() === t && peer.figures.priceToFre != null))
      .sort(([a], [b]) => a.localeCompare(b));
    const insurers = carried.length
      ? `${listWords(carried.map(([t, name], i) => (i === 0 ? `${t}'s price pays for ${name}` : `${t}'s for ${name}`)))}, as well as ${carried.length === 1 ? "its" : "their"} fee business${carried.length === 1 ? "" : "es"}: each P / FRE is a whole-company price over fee-related earnings, so the range checks the whole company, not the fee business alone.`
      : null;
    const life = readBenchmark("lifeInsurers", context).multiple;
    const athene = life !== null ? `the life insurers' median P/B ex-AOCI, ${times(life)}` : "book, 1.00x, the fallback";
    const footing = carried.length === 2 ? ` KKR's Global Atlantic is excluded from KKR's subtotal while APO's Athene is valued at ${athene}, so the two are not like for like.` : "";
    const insurersNote = insurers ? `${insurers}${footing}` : null;
    if (fre) {
      const note = `The other managers' price to fee-related earnings, lower to upper quartile of ${fre.statistics.count}.`;
      return { method: "priceToFre", label: "P / FRE", own: atPrice, peers, range: fre, note, insurers: insurersNote };
    }
    const pe = peerRange(column("priceEarnings"), own.earningsPerShare);
    if (pe) return { method: "priceEarnings", label: "P / E", own: atPrice, peers, range: pe, note: `Too few managers have a P/FRE: their P/E, lower to upper quartile of ${pe.statistics.count}.`, insurers: null };
    return { method: null, label: "P / FRE", own: atPrice, peers, range: null, note: "Fewer than three other managers have a saved P/FRE or P/E: no cross-check yet.", insurers: null };
  }
  return { method: "priceToBook", label: "P / B", own: atPrice, peers, range: null, note: "No company is like Berkshire to compare with: its price to book is shown beside the parts, with no peer range.", insurers: null };
}

// ── Results ──────────────────────────────────────────────────────────────────

export interface PartsPeerMultiples {
  partId: string;
  reading: BenchmarkReading;
  /** The multiple in use (the settings may have been edited away from the peers'). */
  used: number | null;
  /** Shown beside the reading in use, for reference; not used. */
  reference?: boolean;
  /** Where the group shows its lower quartile: the value per share with this part on it, the other settings as they are, beside the value on the multiple in use. */
  atLowerQuartile?: { multiple: number; perShare: number | null; inUse: number | null } | null;
}

export interface PartsFeeLbo {
  settings: FeeLboSettings;
  input: FeeLboInput | null;
  result: FeeLboOutput | null;
  /** Value per share with the fee business bought at the multiple the target return allows, the other parts as valued. */
  perShareAtTarget: number | null;
}

/**
 * The lead setting at which the sum of the parts equals the share price, the other parts and the bridge as valued. The
 * value is linear in it, so it is exact: for a manager, every fee part's multiple moves by (price − value) × shares ÷
 * the fee-related earnings; for a conglomerate, every operating multiple is scaled by 1 + (price − value) × shares ÷
 * the operating parts' gross value.
 */
export interface PartsPriceImplied {
  /** What moves: the fee-related earnings multiple, or a scale on every operating multiple. */
  what: "feeMultiple" | "operatingScale";
  label: string;
  /** The parts it applies to, as valued. */
  parts: PartResult<FigureSource>[];
  /** Σ metric (fee-related earnings) or Σ gross value (operating parts) of those parts. */
  base: number;
  /** The setting in use: the fee parts' multiple (where they share one; null where they differ), or 1 for the scale. */
  inUse: number | null;
  /** The setting at which the value per share equals the price: the multiple, the turns added to every fee multiple where they differ, or the scale. */
  implied: number;
  /** What the implied fee multiple carries beyond the fee business, where the parts value something below the market (IMPLIED_MULTIPLE_CAVEATS). */
  caveat?: string | null;
}

/**
 * The caveat on a manager's own implied fee multiple, where it holds on the settings in use: KKR's while an owned insurer
 * is excluded, Apollo's for any premium the price pays for Athene over the multiple it is valued on, Blackstone's while
 * its realized carry is not counted.
 */
export function impliedCaveat(ticker: string, valuation: PartsResult<FigureSource>): string | null {
  const caveat = IMPLIED_MULTIPLE_CAVEATS[ticker.toUpperCase()] ?? null;
  if (!caveat) return null;
  const insurer = valuation.parts.find((p) => p.method === "insurer");
  if (ticker.toUpperCase() === "KKR") return insurer && (!insurer.included || insurer.value === null) ? caveat : null;
  if (ticker.toUpperCase() === "APO") {
    if (!insurer?.included || !insurer.multiple) return null;
    return insurer.multiple.value <= INSURER_FALLBACK_MULTIPLE
      ? "includes Athene's premium over book: Athene is valued at book, the fallback while fewer than three life insurers are saved, so whatever the price pays above book is in the fee multiple"
      : `includes Athene's premium over ${times(insurer.multiple.value)}: Athene is valued at the life insurers' median, ` +
          "so whatever the price pays for it above that (or below, as a discount) is in the fee multiple";
  }
  const realized = valuation.parts.find((p) => p.id === "realizedCarry");
  return realized && realized.included ? null : caveat;
}

export function priceImpliedOf(plan: PartsPlan, valuation: PartsResult<FigureSource>, price: number | null): PartsPriceImplied | null {
  const b = valuation.bridge;
  if (!finite(price) || !finite(b.perShare) || !b.shares) return null;
  const gap = (price - b.perShare) * b.shares;
  if (plan.family === "altManager") {
    const ids = new Set(plan.parts.filter((p) => p.role === "feeEarnings").map((p) => p.id));
    const parts = valuation.parts.filter((p) => ids.has(p.id) && p.included && p.value !== null && p.metric && p.multiple);
    const base = parts.reduce((sum, p) => sum + p.metric!.value, 0);
    if (!parts.length || base <= 0) return null;
    const multiples = parts.map((p) => p.multiple!.value);
    const same = multiples.every((x) => Math.abs(x - multiples[0]!) < 1e-9);
    const shift = gap / base;
    return { what: "feeMultiple", label: "Fee-related earnings multiple", parts, base, inUse: same ? multiples[0]! : null, implied: same ? multiples[0]! + shift : shift };
  }
  const parts = valuation.parts.filter((p) => p.method === "multiple" && p.included && p.gross !== null && p.multiple);
  const base = parts.reduce((sum, p) => sum + p.gross!, 0);
  if (!parts.length || base <= 0) return null;
  return { what: "operatingScale", label: "Operating multiples, scaled", parts, base, inUse: 1, implied: 1 + gap / base };
}

const withCaveat = (implied: PartsPriceImplied | null, ticker: string, valuation: PartsResult<FigureSource>): PartsPriceImplied | null =>
  implied && implied.what === "feeMultiple" ? { ...implied, caveat: impliedCaveat(ticker, valuation) } : implied;

/** Taking the unsplit part of a bridge out of the investments valued: the amount, the multiple of book that does it, the value a share it removes. */
export interface InvestmentsTakeOut {
  amount: number;
  multiple: number;
  perShare: number;
  words: string;
}

export interface PartsResults {
  ticker: string;
  family: PartsFamily;
  settings: PartsSettings;
  price: number | null;
  marketValue: number | null;
  latest: PartsPlan["latest"];
  segments: SegmentRow[];
  /** The segments' earnings added up, against the total the segment note gives, and the consolidated figure it reconciles to. */
  reconciliation: { sumOfSegments: number | null; segmentTotal: SourcedValue | null; reconciledTo: SourcedValue | null; gap: number | null };
  /** The parts (each with its metric, method, multiple, value, share of the total and steps) and the bridge to equity per share. */
  valuation: PartsResult<FigureSource>;
  /** Every part's note, keyed by part id. */
  partNotes: Record<string, string>;
  /** What an owned insurer's segment measure is, in its filing's words (Apollo's spread related earnings), where it is valued. */
  measureWords: string | null;
  /** An owned insurer's earnings view, beside its book and not added: its segment's earnings at the life insurers' median P/E. */
  earningsView: { partId: string; value: number | null; note: string } | null;
  /** The peer figures each multiple-based part's default came from. */
  peerMultiples: PartsPeerMultiples[];
  /** Value per share by the lead multiple (rows) and the second assumption (columns). */
  grid: PartsGrid | null;
  /** The grid one step in from its edges. */
  range: { low: number | null; high: number | null };
  crossCheck: PartsCrossCheck;
  own: PartsOwnFigures;
  feeLbo: PartsFeeLbo | null;
  /** What the share price implies for the lead setting; null without a price, a share count or a part it moves. */
  priceImplied: PartsPriceImplied | null;
  /** Owned insurers left out of the sum, pending reconciliation; with what states their size. */
  excluded: { name: string; note: string; supplement?: { detail: string; url: string } }[];
  /** The investments valued, bridged to the segment figure the filing states for them (KKR); null where it states none. */
  investmentsBridge: (InvestmentsBridge & { takeOut: InvestmentsTakeOut | null }) | null;
  headline: KindHeadline;
  notes: string[];
}

/** A part's settings for an id: as edited, else the default from the context. */
function settingsFor(plan: PartPlan, settings: PartsSettings, context: KindContext | null): PartSettings {
  return settings.parts.find((p) => p.id === plan.id) ?? partDefault(plan, context).settings;
}

/** Where a listed gain's tax rate comes from: the deferred tax filed on it, the 21% fallback, or the reader. */
function taxBasis(p: PartPlan, rate: number): string {
  if (p.filedTaxRate && Math.abs(rate - p.filedTaxRate.value) < 1e-9) return "the deferred tax filed on the unrealized appreciation, as a share of the gain";
  return rate === LISTED_GAIN_TAX_RATE ? "the 21% federal rate (fallback)" : "as set";
}

/** The engine's input: each part on its settings, with its figures' sources as the page shows them. */
export function engineInput(company: CompanyFinancials, plan: PartsPlan, settings: PartsSettings, context: KindContext | null): PartsInput<FigureSource> {
  const fig = (value: SourcedValue | null, what: string) => (value ? { value: value.value, source: figureSource(company, value, `${what} is not filed for the latest period.`) } : null);
  const parts: PartInput<FigureSource>[] = plan.parts.map((p) => {
    const s = settingsFor(p, settings, context);
    const reading = p.benchmark ? startingReading(p.benchmark, context) : null;
    const asDefault = reading && s.multiple !== null && reading.multiple !== null && Math.abs(s.multiple - reading.multiple) < 1e-9;
    const basis = asDefault
      ? reading.basis
      : p.role === "insurance" && s.multiple === 1
        ? "book, no franchise value"
        : (p.role === "underwriting" || p.role === "realizedCarry") && context && s.multiple !== null && Math.abs(s.multiple * (context.reference.riskFreeRate + context.reference.equityRiskPremium) - 1) < 1e-9
          ? "1 ÷ (risk-free rate + equity risk premium), no growth"
          : p.method === "bookMultiple" && s.multiple === 1
            ? "book"
            : p.role === "ownedInsurer" && s.multiple === INSURER_FALLBACK_MULTIPLE ? "book, no premium" : "as set";
    return {
      id: p.id,
      label: p.label,
      method: p.method,
      included: s.included,
      metric: { label: p.metricLabel, figure: fig(p.metric, p.metricLabel) },
      multiple: s.multiple !== null ? { value: s.multiple, basis } : null,
      multipleLabel: p.multipleLabel ?? undefined,
      haircut: s.haircut !== null ? { value: s.haircut, basis: s.haircut === PERFORMANCE_FEE_HAIRCUT ? "counted at 70%: tax due on realization and time to it (this version's default)" : "as set" } : null,
      tax: p.method === "marketValue" && s.taxRate !== null ? { rate: { value: s.taxRate, basis: taxBasis(p, s.taxRate) }, cost: fig(p.cost, "Cost") } : null,
      claims: p.claims.map((c) => ({ label: c.label, figure: fig(c.figure, c.label)! })),
    };
  });
  const b = plan.bridge;
  return {
    parts,
    bridge: {
      corporateDebt: fig(b.corporateDebt, "Corporate debt"),
      preferred: fig(b.preferred, "Preferred"),
      noncontrollingInterests: fig(b.noncontrollingInterests, "Noncontrolling interests"),
      corporateCash: fig(b.corporateCash, "Corporate cash"),
      shares: b.shares.map((s) => ({ label: s.label, figure: fig(s.figure, s.label)! })),
    },
  };
}

/** The sensitivity grid's two axes, by family: the fee-related earnings multiple and the performance fee haircut, or the operating multiples and the tax on the listed gain. */
export function gridAxes(plan: PartsPlan, settings: PartsSettings, context: KindContext): { rows: PartsAxis; columns: PartsAxis } | null {
  const of = (role: PartRole) => plan.parts.filter((p) => p.role === role);
  const single: PartsAxis = { label: "As set", partIds: [], field: "multipleScale", values: [1] };
  if (settings.family === "altManager") {
    const fee = of("feeEarnings");
    const centre = fee[0] ? settingsFor(fee[0], settings, context).multiple : null;
    if (centre === null) return null;
    const rows: PartsAxis = { label: "FRE multiple", partIds: fee.map((p) => p.id), field: "multiple", values: gridSteps(centre, 1, 2, 0) };
    const perf = of("performanceFees")[0];
    const haircut = perf ? settingsFor(perf, settings, context).haircut : null;
    const columns: PartsAxis = perf && haircut !== null ? { label: "Performance fee haircut", partIds: [perf.id], field: "haircut", values: gridSteps(haircut, 0.1, 2, 0).map((x) => Math.min(x, 1)) } : single;
    return { rows, columns };
  }
  const operating = plan.parts.filter((p) => p.method === "multiple");
  if (!operating.length) return null;
  const rows: PartsAxis = { label: "Operating multiples, scaled", partIds: operating.map((p) => p.id), field: "multipleScale", values: [0.8, 0.9, 1, 1.1, 1.2] };
  const listed = of("listedEquities")[0];
  const rate = listed ? settingsFor(listed, settings, context).taxRate : null;
  const columns: PartsAxis = listed && rate !== null ? { label: "Tax rate on the listed gain", partIds: [listed.id], field: "taxRate", values: gridSteps(rate, 0.05, 2, 0) } : single;
  return { rows, columns };
}

/** The grid one step in from its edges (the inner square), as the low and high of the headline. */
export function gridRange(grid: PartsGrid | null): { low: number | null; high: number | null } {
  if (!grid) return { low: null, high: null };
  const r = Math.floor(grid.rows.values.length / 2);
  const c = Math.floor(grid.columns.values.length / 2);
  const cells = [r - 1, r, r + 1].flatMap((i) => [c - 1, c, c + 1].map((j) => grid.perShare[i]?.[j])).filter(finite);
  return cells.length ? { low: Math.min(...cells), high: Math.max(...cells) } : { low: null, high: null };
}

const perShareWords = (x: number): string => `$${x.toFixed(2)}`;

/**
 * Where the investments do not bridge: the part the filing does not split is inside the investments valued, at book, so
 * a reader can take it out by setting the investments' multiple of book down by that share; what that does a share.
 */
export function unsplitTakeOut(bridge: InvestmentsBridge, valuation: PartsResult<FigureSource>): InvestmentsTakeOut | null {
  const part = valuation.parts.find((p) => p.id === "investments" && p.included && p.multiple && p.metric);
  const shares = valuation.bridge.shares;
  if (!part || !Number.isFinite(bridge.unsplit) || !shares) return null;
  const amount = Math.abs(bridge.unsplit);
  const multiple = (part.multiple!.value * (bridge.valued - amount)) / bridge.valued;
  const perShare = (amount * part.multiple!.value) / shares;
  const m = (x: number) => millionsWords(x);
  return {
    amount,
    multiple,
    perShare,
    words:
      `The ${m(amount)} is inside the ${m(bridge.valued)} of investments valued, at book: to take it out, set the ${part.label.toLowerCase()}' multiple to ${times(multiple)} ` +
      `(${m(bridge.valued - amount)} ÷ ${m(bridge.valued)}), which lowers the value by ${perShareWords(perShare)} a share.`,
  };
}

/** The value per share with one part on the given multiple, every other setting as it is. */
function lowerQuartileValue(
  company: CompanyFinancials,
  plan: PartsPlan,
  settings: PartsSettings,
  context: KindContext,
  partId: string,
  multiple: number,
  valuation: PartsResult<FigureSource>,
): { multiple: number; perShare: number | null; inUse: number | null } {
  const parts = plan.parts.map((p) => {
    const s = settingsFor(p, settings, context);
    return p.id === partId ? { ...s, multiple } : s;
  });
  const at = valueParts(engineInput(company, plan, { ...settings, parts }, context));
  return { multiple, perShare: at.bridge.perShare, inUse: valuation.bridge.perShare };
}

/** Underwriting and realized carry are optional cases, excluded even in the complete model. */
export const requiredPart = (role: PartRole): boolean => role !== "underwriting" && role !== "realizedCarry";

function evaluateParts(company: CompanyFinancials, quote: MarketQuote | null, settings: PartsSettings, context: KindContext): PartsResults {
  const ticker = context.ticker || company.identity.ticker;
  const plan = partsPlan(company, settings.family);
  const notes = [...plan.bridgeNotes];
  if (!plan.statement) notes.push("The filings give no segment lines yet: there are no parts to value.");
  const input = engineInput(company, plan, settings, context);
  const valuation = valueParts(input);
  if (!valuation.complete) notes.push(`Not valued: ${valuation.unvalued.join(", ")}. The sum leaves ${valuation.unvalued.length === 1 ? "it" : "them"} out.`);

  const axes = gridAxes(plan, settings, context);
  const grid = axes ? partsGrid(input, axes.rows, axes.columns) : null;
  const range = gridRange(grid);
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const own = ownFigures(company, settings.family, plan);
  const marketValue = price !== null && own.shares !== null ? price * own.shares : null;

  const earnings = plan.segments.map((s) => s.earnings).filter((e): e is SourcedValue => e !== null);
  const sumOfSegments = earnings.length ? earnings.reduce((sum, e) => sum + e.value, 0) : null;
  const segmentTotal = lineOf(plan.statement, "segmentEarningsTotal");
  const reconciledTo = lineOf(plan.statement, "reconciledTo");
  const reconciliation = { sumOfSegments, segmentTotal, reconciledTo, gap: sumOfSegments !== null && segmentTotal ? sumOfSegments - segmentTotal.value : null };

  const excluded = excludedInsurers(plan, ticker, (id) => valuation.parts.find((p) => p.id === id)?.included !== false);
  // KKR's Q3 earnings supplement reconciles a non-GAAP book. The adjustments
  // go beyond AOCI. Never feed it to a P/B ex-AOCI pool without a bridge.
  if (ticker.toUpperCase() === "KKR" && plan.latest?.date === "2026-09-30" && (!quote || quote.asOf >= "2026-11-09")) {
    const insurance = excluded.find((x) => x.name === "Global Atlantic");
    if (insurance) {
      insurance.supplement = {
        url: "https://www.sec.gov/Archives/edgar/data/1404912/000140491226000030/q326earningsrelease_vf.htm",
        detail: "KKR reports Global Atlantic book of $11,984.661m at September 30, 2026 (non-GAAP). Common equity less other net assets plus insurance and loan adjustments, in $m, gives 27,715.202 − 22,228.313 + 6,447.470 + 50.302. Reconcile these adjustments and the investment and cash balances before applying a peer multiple.",
      };
      insurance.note += ` ${insurance.supplement.detail} KKR Q3 results, November 9, 2026, Exhibit 99.1, Global Atlantic Book Value reconciliation. ${insurance.supplement.url}`;
    }
  }
  notes.push(...excluded.map((x) => x.note));
  const bridge = plan.statement ? investmentsBridge(ticker, plan.statement) : null;
  const takeOut = bridge && !bridge.ties ? unsplitTakeOut(bridge, valuation) : null;
  if (bridge && !bridge.ties) notes.push(`${bridge.summary}${takeOut ? ` ${takeOut.words}` : ""} Until the filing names it, ${ticker} is under review.`);
  if (bridge?.cashNote) notes.push(bridge.cashNote);
  const peerMultiples: PartsPeerMultiples[] = plan.parts
    .filter((p) => p.benchmark)
    .flatMap((p) => {
      const used = settingsFor(p, settings, context).multiple;
      const reading = startingReading(p.benchmark!, context);
      // Beside the group in use: the reference group, or, where the part fell back to it, its own group's figures as a range.
      const shownBeside = reading.group.id !== p.benchmark ? p.benchmark! : BENCHMARK_GROUPS[p.benchmark!].reference;
      const beside = shownBeside && reading.group.id !== shownBeside ? [{ partId: p.id, reading: readBenchmark(shownBeside, context), used: null, reference: true }] : [];
      const atLowerQuartile = reading.group.lowerQuartileBeside && reading.lowerQuartile !== null ? lowerQuartileValue(company, plan, settings, context, p.id, reading.lowerQuartile * reading.group.scale, valuation) : null;
      return [{ partId: p.id, reading, used, ...(atLowerQuartile ? { atLowerQuartile } : {}) }, ...beside];
    });
  for (const pm of peerMultiples) {
    const lq = pm.atLowerQuartile;
    if (lq && finite(lq.perShare) && finite(lq.inUse)) {
      const part = plan.parts.find((p) => p.id === pm.partId)?.label ?? pm.partId;
      notes.push(`At the ${pm.reading.group.label.toLowerCase()}' lower quartile, ${times(lq.multiple)}, ${part} would give ${perShare(lq.perShare)} a share, against ${perShare(lq.inUse)} on the multiple in use (beside the median, not used).`);
    }
  }
  const omitted = plan.parts.filter((p) => p.metric && requiredPart(p.role) && valuation.parts.some((v) => v.id === p.id && !v.included));
  const missing = [...excluded.map((x) => x.name), ...valuation.unvalued, ...omitted.map((p) => p.label)];
  const partial = missing.length > 0 || bridge?.ties === false;
  const reason = [missing.length ? `excluding ${missing.join(", ")}` : "", bridge?.ties === false ? "unreconciled investments" : ""].filter(Boolean).join(", ");
  return {
    ticker,
    family: settings.family,
    settings,
    price,
    marketValue,
    latest: plan.latest,
    segments: plan.segments,
    reconciliation,
    valuation,
    partNotes: Object.fromEntries(plan.parts.map((p) => [p.id, partDefault(p, context, { shares: plan.bridge.shares.reduce((sum, x) => sum + x.figure.value, 0) || null, ticker }).note])),
    measureWords: valuation.parts.some((p) => p.method === "insurer" && p.included) ? (OWNED_INSURER_MEASURES[ticker.toUpperCase()]?.words ?? null) : null,
    earningsView: (() => {
      const insurer = plan.parts.find((p) => p.role === "ownedInsurer" && p.metric && p.earnings);
      return insurer ? { partId: insurer.id, ...earningsView(insurer, context, ticker) } : null;
    })(),
    peerMultiples,
    grid,
    range,
    crossCheck: crossCheckOf(ticker, settings.family, own, price, context, ownedInsurerName(plan)),
    own,
    feeLbo: settings.feeLbo ? feeLboOf(plan, settings.feeLbo, valuation) : null,
    priceImplied: partial ? null : withCaveat(priceImpliedOf(plan, valuation, price), ticker, valuation),
    excluded,
    investmentsBridge: bridge ? { ...bridge, takeOut } : null,
    headline: partial
      ? { perShare: null, method: `Partial sum (${reason})`, short: "Partial sum", low: null, high: null }
      : { perShare: valuation.bridge.perShare, method: "Sum of the parts", short: "Sum of the parts", low: range.low, high: range.high },
    notes,
  };
}

function feeLboOf(plan: PartsPlan, lbo: FeeLboSettings, valuation: PartsResult<FigureSource>): PartsFeeLbo {
  const fee = valuation.parts.filter((p) => plan.parts.some((f) => f.id === p.id && f.role === "feeEarnings") && p.included && p.value !== null && p.metric);
  const feeEarnings = fee.reduce((sum, p) => sum + p.metric!.value, 0);
  const feeValue = fee.reduce((sum, p) => sum + p.value!, 0);
  if (!fee.length || feeEarnings <= 0) return { settings: lbo, input: null, result: null, perShareAtTarget: null };
  // Bought at the parts' own multiple: one multiple, or the fee parts' earnings-weighted average.
  const entryMultiple = feeValue / feeEarnings;
  const input: FeeLboInput = {
    feeEarnings,
    growth: lbo.growth,
    entryMultiple,
    exitMultiple: lbo.exitMultiple ?? entryMultiple,
    leverage: lbo.leverage,
    interestRate: lbo.interestRate,
    taxRate: lbo.taxRate,
    years: lbo.years,
    targetIrr: lbo.targetIrr,
  };
  const result = feeBusinessLbo(input);
  const shares = valuation.bridge.shares;
  const perShareAtTarget = result.ok && shares ? (valuation.bridge.equityValue - feeValue + result.affordableEnterpriseValue) / shares : null;
  return { settings: lbo, input, result, perShareAtTarget };
}

// ── The page's other figures ─────────────────────────────────────────────────

function partsFootballRows(results: PartsResults, context: KindContext, quote: MarketQuote | null): ValuationRange[] {
  void context;
  const rows: ValuationRange[] = [];
  const ok = (low: number | null | undefined, high: number | null | undefined): boolean => finite(low) && finite(high) && high > 0;
  if (quote && ok(quote.yearLow, quote.yearHigh)) {
    rows.push({ id: "market", method: "market", label: "52-week trading range", basis: "Low to high", low: quote.yearLow!, mid: null, high: quote.yearHigh! });
  }
  const mid = results.headline.perShare;
  if (finite(mid) && ok(results.range.low, results.range.high) && results.grid) {
    const { rows: r, columns: c } = results.grid;
    rows.push({
      id: "sumOfParts",
      method: "dcf",
      label: "Sum of the parts",
      basis: `${r.label} one step either side${c.values.length > 1 ? `, and the ${c.label.toLowerCase()} one step either side` : ""}`,
      low: results.range.low!,
      mid,
      high: results.range.high!,
    });
  }
  const check = results.crossCheck;
  if (check.range && check.method) {
    rows.push({ id: check.method, method: "comps", label: check.label, basis: `Lower to upper quartile of ${check.range.statistics.count} managers`, low: check.range.low, mid: check.range.mid, high: check.range.high });
  }
  const lbo = results.feeLbo;
  const shares = results.valuation.bridge.shares;
  if (finite(mid) && lbo?.input && lbo.result?.ok && finite(lbo.perShareAtTarget) && shares) {
    // The fee business bought at the price a return 5 points either side of the target allows.
    const base = lbo.result.affordableEnterpriseValue;
    const at = (target: number): number | null => {
      const r = feeBusinessLbo({ ...lbo.input!, targetIrr: target });
      return r.ok ? lbo.perShareAtTarget! + (r.affordableEnterpriseValue - base) / shares : null;
    };
    const low = at(lbo.settings.targetIrr + 0.05);
    const high = at(lbo.settings.targetIrr - 0.05);
    if (ok(low, high)) {
      rows.push({
        id: "feeLbo",
        method: "lbo",
        label: "Fee business LBO",
        basis: `The fee business at the price a ${pct(lbo.settings.targetIrr + 0.05, 0)} to ${pct(lbo.settings.targetIrr - 0.05, 0)} return allows, the other parts as valued`,
        low: low!,
        mid: lbo.perShareAtTarget,
        high: high!,
      });
    }
  }
  return rows;
}

/** A segment total within this share of the segments added up agrees. */
export const RECONCILIATION_TOLERANCE = 0.005;

/** An amount in the tables' unit with thousands separators, as the titles give it, a negative in parentheses: "$1,183,104 million", "($598 million)". */
const money = (value: number | null | undefined): string => {
  if (!finite(value)) return "n/a";
  const figure = `${withSign(plain(Math.abs(value) / 1e6, 0))} million`;
  return value < 0 ? `(${figure})` : figure;
};

/** What the price implies, as the value-to-price check names it (the figure the value tab and the workbook show). */
function impliedWords(implied: PartsPriceImplied | null): string {
  if (!implied) return "";
  if (implied.what === "operatingScale") return `; the price implies the operating businesses at ${implied.implied.toFixed(2)} times their peers' multiples, the other parts as valued`;
  return implied.inUse !== null
    ? `; the price implies ${times(implied.implied)} on the fee-related earnings, the other parts as valued`
    : `; the price implies ${Math.abs(implied.implied).toFixed(2)} turns ${implied.implied >= 0 ? "more" : "less"} on every fee multiple, the other parts as valued`;
}

function partsOutputChecks(results: PartsResults, quote: MarketQuote | null): KindCheck[] {
  const checks: KindCheck[] = [];
  // A filing-check difference that cannot be explained (runbook section 8): under review, with the figures named.
  const bridge = results.investmentsBridge;
  if (bridge) {
    const m = (x: number) => millionsWords(Math.abs(x));
    const cash = bridge.cash && bridge.cash.gap !== 0 && !bridge.ties ? `; corporate cash ${m(bridge.cash.valued)} is ${m(bridge.cash.gap)} ${bridge.cash.gap > 0 ? "above" : "below"} the MD&A's ${m(bridge.cash.filed)}, not split either` : "";
    const take = bridge.takeOut ? `. The ${m(bridge.takeOut.amount)} is inside the investments valued, at book (${perShareWords(bridge.takeOut.perShare)} a share)` : "";
    checks.push({
      id: "investmentsBridge",
      ok: bridge.ties,
      message: bridge.ties
        ? `The investments valued bridge to the filing's ${m(bridge.segment)} segment figure at ${bridge.date}, every line named.`
        : Number.isFinite(bridge.unsplit)
          ? `The ${m(bridge.valued)} of investments valued do not bridge to the 10-Q's ${m(bridge.segment)} Investments - Asset Management Segment at ${bridge.date}: ${m(bridge.unsplit)} inside ` +
            `Impact of Consolidation and Other is not split by the filing (Strategic Holdings' investments against ${results.ticker}'s interests in its consolidated funds and CLOs)${cash}${take}.`
          : bridge.summary,
    });
  }
  const value = results.headline.perShare;
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const { valuation } = results;
  if (price !== null && finite(value)) {
    const ratio = value / price;
    const far = ratio < VALUE_TO_PRICE_RANGE.low || ratio > VALUE_TO_PRICE_RANGE.high;
    const largest = [...valuation.parts].filter((p) => p.included && p.value !== null).sort((a, b) => b.value! - a.value!)[0];
    const driver = far && largest ? `: ${largest.label} is ${pct(largest.shareOfTotal, 0)} of the parts${largest.multiple ? ` at ${times(largest.multiple.value)} ${largest.multipleLabel ?? ""}`.trimEnd() : ""}${impliedWords(results.priceImplied)}` : "";
    checks.push({
      id: "valueToPrice",
      ok: !far,
      message: far
        ? `The default value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price, outside ${VALUE_TO_PRICE_RANGE.low}x to ${VALUE_TO_PRICE_RANGE.high}x${driver}.`
        : `The default value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price.`,
    });
  }
  const valuedCount = valuation.parts.filter((p) => p.included && p.value !== null).length;
  checks.push({
    id: "partsValued",
    ok: valuation.complete && results.headline.short !== "Partial sum" && valuedCount > 0,
    message: !valuation.complete ? `Not valued: ${valuation.unvalued.join(", ")}.` : results.headline.short === "Partial sum" ? `${results.headline.method}.` : valuedCount ? `Every part is valued (${valuedCount}).` : "There are no parts: the segment lines are not filed.",
  });
  const { sumOfSegments, segmentTotal, gap } = results.reconciliation;
  if (sumOfSegments !== null && segmentTotal) {
    const agrees = gap !== null && Math.abs(gap) <= RECONCILIATION_TOLERANCE * Math.max(Math.abs(segmentTotal.value), 1);
    checks.push({
      id: "segmentsReconcile",
      ok: agrees,
      message: agrees
        ? `The segments' earnings add to the total the segment note gives (${money(segmentTotal.value)}).`
        : `The segments' earnings add to ${money(sumOfSegments)}, against the ${money(segmentTotal.value)} total the segment note gives: a segment is missing or read twice.`,
    });
  }
  const shares = valuation.bridge.shares;
  checks.push({ id: "shares", ok: shares !== null, message: shares !== null ? `The value is spread over ${shareCount(shares / 1e6)}m shares.` : "No share count is filed: there is no value per share." });
  const counted = valuation.parts.filter((p) => p.included && p.value !== null).reduce((sum, p) => sum + p.value!, 0);
  const adds = Math.abs(counted - valuation.bridge.sumOfParts) <= 1e-6 * Math.max(Math.abs(counted), 1);
  checks.push({ id: "partsSumToBridge", ok: adds, message: adds ? "The parts add to the bridge's first line." : "The parts do not add to the bridge's first line." });
  return checks;
}

function partsMemoFacts(results: PartsResults): KindMemoFact[] {
  const { valuation, crossCheck, feeLbo } = results;
  const model = (formula: string) => ({ kind: "model" as const, formula });
  const b = valuation.bridge;
  const facts: KindMemoFact[] = [
    { group: "Valuation", label: "Method", value: results.headline.method },
    {
      group: "Valuation",
      label: "Value per share",
      value: results.headline.perShare === null ? "Withheld" : `${perShare(results.headline.perShare)} (${perShare(results.headline.low)} to ${perShare(results.headline.high)})`,
      source: model("(Sum of the parts − corporate debt − preferred − noncontrolling interests + corporate cash) ÷ shares"),
    },
    { group: "Valuation", label: "Sum of the parts", value: money(b.sumOfParts), source: model(b.steps[0]!.formula) },
    { group: "Valuation", label: "Equity value", value: money(b.equityValue), source: model("Sum of the parts − corporate debt − preferred − noncontrolling interests + corporate cash") },
    ...results.excluded.map((x): KindMemoFact => ({ group: "Valuation", label: `Excludes ${x.name}`, value: "Basis unresolved", source: model(x.note) })),
  ];
  for (const part of valuation.parts) {
    if (!part.included) continue;
    if (part.value === null) {
      facts.push({ group: "Parts", label: part.label, value: `Not valued: ${part.missing ?? "a figure it needs is not filed"}`, source: part.metric ? part.metric.source : { kind: "missing", reason: part.missing ?? "Not filed." } });
      continue;
    }
    // The part's value is a figure, derived (its metric times its setting, less its claims): it opens its formula, not the
    // metric's filing. How it is reached is given in words beside it.
    const formula = model(`${part.label}: ${part.steps.map((step) => step.formula).join("; then ")}`);
    facts.push({ group: "Parts", label: part.label, value: money(part.value), source: formula });
    const how = `${part.shareOfTotal !== null ? `${part.shareOfTotal < 0 ? `(${pct(-part.shareOfTotal, 0)})` : pct(part.shareOfTotal, 0)} of the sum: ` : ""}${part.metricLabel} ${money(part.metric?.value)}${
      part.multiple ? ` × ${times(part.multiple.value)}` : part.haircut ? ` × ${pct(1 - part.haircut.value, 0)}` : ""
    }${part.tax ? `, less ${money(part.tax)} tax on the gain` : ""}${part.claimsTotal ? `, less ${money(part.claimsTotal)} ${part.claims.map((c) => (/^[A-Z][a-z]/.test(c.label) ? `${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}` : c.label)).join(" and ")}` : ""}.`;
    facts.push({ group: "Parts", label: `${part.label}: how it is valued`, value: how, source: formula });
  }
  // A bridge line of zero means there is none: it says so, and why, rather than "$0m".
  const bridgeFact = (label: string, step: string, value: number, none: string): KindMemoFact => {
    const input = b.steps.find((s) => s.label === step)?.inputs[0];
    if (value !== 0) return { group: "Bridge", label, value: money(value), source: input?.source ?? model(step) };
    const reason = input ? `the filing states ${label.toLowerCase()} of zero` : none;
    return { group: "Bridge", label, value: `None: ${reason}`, source: input?.source ?? model(`None: ${reason}`) };
  };
  const manager = results.family === "altManager";
  facts.push(
    bridgeFact("Corporate debt", "Less corporate debt", b.corporateDebt, "no corporate debt is filed"),
    bridgeFact("Preferred", "Less preferred", b.preferred, "no preferred stock is filed"),
    bridgeFact(
      "Noncontrolling interests",
      "Less noncontrolling interests",
      b.noncontrollingInterests,
      manager ? "the segment measures exclude the consolidated funds' outside investors, and units exchangeable for shares are counted with the shares" : "none are filed",
    ),
    bridgeFact("Corporate cash", "Plus corporate cash", b.corporateCash, manager ? "no corporate cash is filed" : "the cash and Treasuries are a part of their own, so no cash is added twice"),
    { group: "Bridge", label: "Shares", value: b.shares !== null ? `${shareCount(b.shares / 1e6)}m` : "n/a", source: model(b.steps.find((s) => s.label === "Shares")?.formula ?? "Not filed") },
  );
  const own = crossCheck.own[crossCheck.method ?? "priceToFre"];
  facts.push({
    group: "Cross-check",
    label: crossCheck.label,
    value: `${times(own)} at the share price${crossCheck.range ? `; peers ${times(crossCheck.range.statistics.lowerQuartile)} to ${times(crossCheck.range.statistics.upperQuartile)}, ${perShare(crossCheck.range.low)} to ${perShare(crossCheck.range.high)} a share` : ""}`,
    source: model(`${crossCheck.note}${crossCheck.insurers ? ` ${crossCheck.insurers}` : ""}`),
  });
  if (feeLbo?.result?.ok) {
    const r = feeLbo.result;
    facts.push(
      { group: "Fee business LBO", label: "Return at the parts' multiple", value: `${pct(r.irr)} a year, ${r.moic.toFixed(2)}x over ${feeLbo.settings.years} years`, source: model("Fee-related earnings bought at the parts' multiple with debt, exit at the entry multiple") },
      { group: "Fee business LBO", label: `Multiple a ${pct(feeLbo.settings.targetIrr, 0)} return allows`, value: times(r.affordableMultiple), source: model("(Entry debt + exit equity ÷ (1 + target)^years) ÷ fee-related earnings") },
    );
  }
  for (const reading of results.peerMultiples) {
    const label = valuation.parts.find((p) => p.id === reading.partId)?.label ?? reading.partId;
    if (reading.reference) {
      // Shown beside, not used, so not a setting: its figure where the group has one, else why it has none (never "n/a").
      const g = reading.reading.group;
      const value =
        reading.reading.multiple !== null
          ? `${times(reading.reading.multiple)} (${reading.reading.basis}; shown beside, not used)`
          : `No median: fewer than ${g.minimum} ${g.label.toLowerCase()} have a saved ${g.figureLabel}.${reading.reading.range ? ` ${rangeWords(reading.reading)}` : ""}`;
      facts.push({ group: "Assumptions", label: `${label}: ${g.figureLabel}, for reference`, value, source: model(reading.reading.basis) });
      continue;
    }
    facts.push({ group: "Assumptions", label: `${label}: ${reading.reading.group.figureLabel}`, value: `${times(reading.used)} (${reading.reading.basis})` });
  }
  // The owned insurer's earnings view, beside its book: shown with its value, not added to the sum.
  const view = results.earningsView;
  if (view && view.value !== null) {
    const label = valuation.parts.find((p) => p.id === view.partId)?.label ?? view.partId;
    facts.push({ group: "Assumptions", label: `${label}: earnings view after tax, a cross-check (not added)`, value: money(view.value), source: model(view.note.trim()) });
  }
  return facts;
}

// ── The filing check's 13 figures (runbook section 5, "S5"), from the last fiscal year ──

const lastYearOf = (company: CompanyFinancials): PartsStatement | null => sectorOf(company.sector, "parts")?.annual.at(-1) ?? null;
const lineOfLastYear = (id: ExtraPartsLine | keyof PartsStatement, label: string): KindFilingFigure => ({ id, label, read: (company) => lineOf(lastYearOf(company), id) });

export const PARTS_FILING_FIGURES: KindFilingFigure[] = [
  {
    id: "sumOfSegments",
    label: "Segments' earnings, added",
    read: (company) => {
      const segs = lastYearOf(company)?.segments.filter((s) => s.earnings) ?? [];
      return segs.length ? derivedValue(segs.reduce((sum, s) => sum + s.earnings!.value, 0), `${segs.map((s) => s.name).join(" + ")} (${segs[0]!.measure.toLowerCase()})`) : null;
    },
  },
  lineOfLastYear("segmentEarningsTotal", "Segment earnings total, as filed"),
  lineOfLastYear("reconciledTo", "Consolidated figure the segments reconcile to"),
  lineOfLastYear("netIncomeToCommon", "Net income to common"),
  { id: "dilutedShares", label: "Diluted shares", read: (company) => company.annual.incomeStatements.at(-1)?.weightedAverageSharesOutDiluted ?? null },
  { id: "dilutedEps", label: "Diluted EPS", read: (company) => company.annual.incomeStatements.at(-1)?.epsDiluted ?? null },
  { id: "totalAssets", label: "Total assets", read: (company) => company.annual.balanceSheets.at(-1)?.totalAssets ?? null },
  { id: "totalEquity", label: "Stockholders' equity", read: (company) => company.annual.balanceSheets.at(-1)?.totalStockholdersEquity ?? null },
  lineOfLastYear("accruedPerformanceFees", "Net accrued performance fees"),
  lineOfLastYear("balanceSheetInvestments", "Balance-sheet investments"),
  lineOfLastYear("listedHoldings", "Listed holdings at market"),
  lineOfLastYear("insuranceFloat", "Insurance float"),
  lineOfLastYear("sharesOutstanding", "Shares outstanding"),
];

/** Every segment's metric for the filing check, beside the 13: one row per segment of the last fiscal year. */
export function partsSegmentFigures(company: CompanyFinancials): { id: string; label: string; value: SourcedValue | null }[] {
  return (lastYearOf(company)?.segments ?? []).map((s) => ({ id: `segment:${s.id}`, label: `${s.name}: ${s.measure.toLowerCase()}`, value: s.earnings }));
}

// ── The spec ─────────────────────────────────────────────────────────────────

/** The tabs' names: a manager's fourth tab is an LBO of its fee business; a conglomerate's holds its holdings and float. */
export const PARTS_TABS = { value: "Sum of the parts", fourth: "Fee business LBO" } as const;
export const HOLDINGS_TABS = { value: "Sum of the parts", fourth: "Holdings and float" } as const;

/**
 * Statement lines no part of the value reads (design fix 4): the generic checks on them (current assets and
 * liabilities, cost of revenue, operating income, debt, the diluted share count, share-based pay, depreciation, capital
 * expenditure) describe an operating company's statements, so the parts overview and workbook leave them out and say
 * how many. Revenue's stay: a fourth quarter out of line with the year (a restatement) is worth knowing.
 */
export const NOT_USED_BY_PARTS: readonly string[] = [
  "totalCurrentAssets",
  "totalCurrentLiabilities",
  "costOfRevenue",
  "operatingIncome",
  "totalDebt",
  "weightedAverageSharesOutDiluted",
  "stockBasedCompensation",
  "depreciationAndAmortization",
  "capitalExpenditure",
];

export const partsSpec: KindSpec<PartsSettings, PartsResults> = {
  kind: "parts",
  hiddenWarningLines: NOT_USED_BY_PARTS,
  tabs: PARTS_TABS,
  tabsFor: (context) => (partsFamily(context.ticker, context.group) === "altManager" ? PARTS_TABS : HOLDINGS_TABS),
  built: true,
  benchmarkTickers: PARTS_BENCHMARK_TICKERS,
  defaults: partsDefaults,
  evaluate: evaluateParts,
  headline: (results) => results.headline,
  footballRows: partsFootballRows,
  compsMultiples: PARTS_MULTIPLES,
  // With the life insurers' saved figures (benchmarks), the implied FRE multiple values an owned insurer as the page does.
  peerFigures: (company, price, benchmarks) => {
    const family = partsFamily(company.identity.ticker, null);
    const plan = partsPlan(company, family);
    const atNothing = plan.parts.some((p) => p.role === "ownedInsurer" && !p.metric);
    const insurer = family === "altManager" ? ownedInsurerMultiple(company, plan, benchmarks ?? null) : null;
    return {
      ...figuresAtPrice(ownFigures(company, family, plan), price),
      impliedFeeMultiple: impliedFeeMultiple(company, price, benchmarks ?? null),
      [OWNED_INSURER_AT_NOTHING]: atNothing ? 1 : null,
      [OWNED_INSURER_MULTIPLE]: insurer,
    };
  },
  outputChecks: partsOutputChecks,
  filingCheckFigures: PARTS_FILING_FIGURES,
  memoFacts: (results) => partsMemoFacts(results),
  shareFigures: (company, results, quote): KindShareFigures => {
    void company;
    void quote;
    const own = results.crossCheck.own;
    return { priceEarnings: own.priceEarnings ?? null, priceToBook: own.priceToBook ?? null, dividendYield: own.dividendYield ?? null, returnOnEquity: results.own.returnOnEquity };
  },
};
