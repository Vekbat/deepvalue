// =============================================================================
// THE REIT SPEC
// A real estate investment trust is valued on its net asset value (runbook
// section 9, "REITs"): in-place NOI at a cap rate, plus development, cash
// and other assets at book, less debt, other liabilities, preferred and other
// noncontrolling interests, per share and operating partnership unit. Beside
// it: P/FFO, P/AFFO, EV/EBITDA, P/NAV and the implied cap rate against peers,
// an FFO dividend discount, and the Cap rate tab (NAV by cap rate and NOI
// growth, leverage, the debt ladder). Towers, data centres, IRM and WY lead
// with EV/EBITDA against peers (P/AFFO where too few peers have one), NAV
// beside. The figures are read from the REIT lines (data/sector/reit.ts) and
// the base statements; the arithmetic is the REIT engine's (engines/reit).
// Pure.
// =============================================================================

import type { CompanyFinancials, SourcedBalanceSheet, SourcedIncomeStatement, SourcedValue } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { sectorOf, type MaturityLadder as FiledLadder, type SectorStatement } from "@/data/sector";
import { reportedFfoAmount, reportedFfoOf, reportedFfoPerShare, type ReportedFfo } from "@/data/sector/text/reitFfo";
import { reportedAffoOf, reportedAffoPerShare, type ReportedAffo } from "@/data/sector/text/reitAffo";
import { REIT_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/reit";
import { textLinesOf, textLineValue, type OneOffLine, type ReitTextLine } from "@/data/sector/text/reitTextLines";
import { universeEntry } from "@/data/universe";
import type { ValuationRange } from "@/engines/football/engine";
import {
  dividendDiscount,
  finite,
  fundsFromOperations,
  growthOf,
  nareitFfoOf,
  ladderOfYears,
  median,
  netAssetValue,
  MIN_PEERS,
  NAV_RANGE_STEP,
  perShareAndUnit,
  reitMultiples,
  valueReit,
  type DebtLadder,
  type DebtMaturities,
  type PeerRange,
  type ReitFigures,
  type ReitValuation,
  type TrailingGrowth,
} from "@/engines/reit";
import { figureSource, periodLabel } from "@/workspace/tables/statements";
import { COST_OF_EQUITY_CAP, COST_OF_EQUITY_FLOOR, costOfEquity as capm, ratioText } from "./shared";
import type { FigureSource } from "@/workspace/store";
import type { KindCheck, KindContext, KindDefaults, KindFilingFigure, KindHeadline, KindMemoFact, KindMultiple, KindPeerFigures, KindShareFigures, KindSpec } from "./types";
import { ACQUISITION_WARNING } from "@/data/mapping/acquisitions";

// ── Property types: by GICS sub-industry, each with its starting points ─────

export type ReitSubtype =
  | "industrial"
  | "multifamily"
  | "singleFamily"
  | "selfStorage"
  | "retail"
  | "netLease"
  | "healthCare"
  | "office"
  | "hotel"
  | "dataCentre"
  | "tower"
  | "specialized"
  | "timber"
  | "diversified";

/** NAV leads for property REITs; EV/EBITDA against peers for towers, data centres, IRM and WY (runbook section 9). */
export type ReitLead = "nav" | "evToEbitda";

export interface SubtypeDefaults {
  label: string;
  /** Where peers give no implied cap rate: a conventional private-market cap rate for the property type. */
  capRate: number;
  /** A year's NOI growth: the property type's long-run same-store growth, not the last year's. */
  noiGrowth: number;
  /** Recurring capital expenditure as a share of NOI where no filing tags it (runbook section 9). */
  recurringCapexShare: number;
  lead: ReitLead;
  /**
   * Whether net asset value on NOI means anything for the type. Not for timber: its "NOI" is a manufacturer's gross
   * profit after depletion, so the NAV checks, the NAV rows of the football field and a NAV fallback do not run.
   */
  navApplies: boolean;
  /** Shown with the defaults: what the cap rate and the method mean for this property type. */
  note: string;
}

/**
 * Starting points, used only where the peers give no implied cap rate. Cap rates are the conventional private-market
 * range for each property type; growth is the long-run same-store NOI growth the type has delivered; recurring capital
 * expenditure is the runbook's share of NOI (storage 5%, net lease 2%, industrial 8%, residential 10%, health care
 * 10%, retail 12%, office 20%, other 12%).
 */
export const SUBTYPES: Record<ReitSubtype, SubtypeDefaults> = {
  industrial: { label: "Industrial", capRate: 0.0525, noiGrowth: 0.04, recurringCapexShare: 0.08, lead: "nav", navApplies: true, note: "Warehouses on leases of five to seven years, re-let at market: NAV at a cap rate is how the market prices them." },
  multifamily: { label: "Multi-family residential", capRate: 0.05, noiGrowth: 0.03, recurringCapexShare: 0.1, lead: "nav", navApplies: true, note: "Apartments re-let every year or so: NOI follows market rents quickly, so a cap rate on in-place NOI carries most of the value." },
  singleFamily: { label: "Single-family residential", capRate: 0.0525, noiGrowth: 0.035, recurringCapexShare: 0.1, lead: "nav", navApplies: true, note: "Rented houses: valued as apartments are, at a cap rate on in-place NOI." },
  selfStorage: { label: "Self-storage", capRate: 0.055, noiGrowth: 0.03, recurringCapexShare: 0.05, lead: "nav", navApplies: true, note: "Monthly leases and little upkeep: recurring capital expenditure is the lowest of the property types." },
  retail: { label: "Retail", capRate: 0.065, noiGrowth: 0.025, recurringCapexShare: 0.12, lead: "nav", navApplies: true, note: "Malls and shopping centres: tenant improvements and leasing costs take a larger share of NOI than most types." },
  netLease: { label: "Net lease", capRate: 0.0675, noiGrowth: 0.015, recurringCapexShare: 0.02, lead: "nav", navApplies: true, note: "Single tenants on long leases who pay the property's costs: growth is the leases' escalators, capital expenditure the tenant's." },
  healthCare: { label: "Health care", capRate: 0.0625, noiGrowth: 0.035, recurringCapexShare: 0.1, lead: "nav", navApplies: true, note: "Senior housing, medical offices and leased hospitals: a mix of operating and triple-net income." },
  office: { label: "Office", capRate: 0.075, noiGrowth: 0.01, recurringCapexShare: 0.2, lead: "nav", navApplies: true, note: "Office leases cost most to renew (tenant improvements, commissions), so a fifth of NOI goes back into the buildings." },
  hotel: { label: "Hotel and resort", capRate: 0.08, noiGrowth: 0.025, recurringCapexShare: 0.12, lead: "nav", navApplies: true, note: "Hotels earn nightly rates, not rent: NOI moves with travel demand, so the cap rate is the highest of the property types." },
  dataCentre: { label: "Data centre", capRate: 0.0575, noiGrowth: 0.04, recurringCapexShare: 0.12, lead: "evToEbitda", navApplies: true, note: "Data centres sell power and connections as much as space: they trade on EV/EBITDA, with NAV shown beside." },
  tower: { label: "Telecom tower", capRate: 0.05, noiGrowth: 0.04, recurringCapexShare: 0.12, lead: "evToEbitda", navApplies: true, note: "Towers add tenants at little cost, so value lies in growth a cap rate on in-place NOI does not see: they trade on EV/EBITDA, with NAV shown beside." },
  specialized: { label: "Other specialized", capRate: 0.065, noiGrowth: 0.03, recurringCapexShare: 0.12, lead: "evToEbitda", navApplies: true, note: "Iron Mountain is records storage, data centres and a services business (shredding, digital, asset lifecycle), so a NAV on its property NOI misprices it: it trades on EV/EBITDA, as Weyerhaeuser does, with NAV shown beside on its storage NOI (storage rental less facilities costs)." },
  timber: { label: "Timber", capRate: 0.045, noiGrowth: 0.02, recurringCapexShare: 0.12, lead: "evToEbitda", navApplies: false, note: "Timberland earns from harvests and wood products, not rent: it trades on EV/EBITDA. Its NOI is gross profit after depletion, so NAV on it is not meaningful and is not checked against the price." },
  diversified: { label: "Diversified", capRate: 0.065, noiGrowth: 0.025, recurringCapexShare: 0.12, lead: "nav", navApplies: true, note: "Several property types: the starting cap rate is the middle of the range." },
};

const navApplies = (subtype: ReitSubtype): boolean => SUBTYPES[subtype].navApplies;

const SUBTYPE_BY_GROUP: Record<string, ReitSubtype> = {
  "industrial reits": "industrial",
  "multi-family residential reits": "multifamily",
  "single-family residential reits": "singleFamily",
  "self-storage reits": "selfStorage",
  "retail reits": "retail",
  "health care reits": "healthCare",
  "office reits": "office",
  "hotel & resort reits": "hotel",
  "data center reits": "dataCentre",
  "telecom tower reits": "tower",
  "other specialized reits": "specialized",
  "timber reits": "timber",
  "diversified reits": "diversified",
};

/**
 * Where the GICS sub-industry does not name the business: Realty Income (filed under retail) and VICI (under hotels and
 * resorts) lease whole properties to single tenants on long net leases, the tenant paying the property's costs, so
 * their cap rates, growth and recurring capital expenditure are a net lessor's.
 */
const SUBTYPE_BY_TICKER: Record<string, ReitSubtype> = { O: "netLease", VICI: "netLease" };

export function reitSubtype(ticker: string, group: string | null): ReitSubtype {
  return SUBTYPE_BY_TICKER[ticker.toUpperCase()] ?? (group ? SUBTYPE_BY_GROUP[group.trim().toLowerCase()] : undefined) ?? "diversified";
}

// ── Settings ─────────────────────────────────────────────────────────────────

export interface ReitSettings {
  subtype: ReitSubtype;
  lead: ReitLead;
  /** Applied to in-place NOI, the basis the peers' implied cap rates are on. */
  capRate: number;
  /** A year's NOI growth: the Cap rate grid's rows either side of in-place NOI, and the dividend discount's starting growth. */
  noiGrowth: number;
  /** Recurring capital expenditure as a share of NOI, where a filing does not tag it. */
  recurringCapexShare: number;
  costOfEquity: number;
  /** FFO growth in the dividend discount's forecast years. */
  dividendGrowth: number;
  forecastYears: number;
  terminalGrowth: number;
  /** Dividends ÷ FFO held through the dividend discount; null where no dividend is declared. */
  payoutRatio: number | null;
}

/**
 * The family's implied cap rates are taken between these (runbook section 9): a peer's outside them is left out before
 * the median, not the median held at the bound, since one peer the market prices for growth its in-place NOI does not
 * show (or whose NOI is misread) would otherwise pull its family's default to the floor.
 */
export const CAP_RATE_FLOOR = 0.04;
export const CAP_RATE_CAP = 0.1;
/** Peers of the same property type with an implied cap rate inside the band needed before their median replaces the starting point. */
export const MIN_CAP_RATE_PEERS = 3;
/**
 * Trailing NOI growth below this: the defaults' growth is the trailing figure, not the type's long-run growth. For leased
 * property only (contracted churn): timber's NOI follows wood and log prices, so a bad year is not a trend and it keeps
 * the type's default.
 */
export const SHRINKING_NOI = -0.03;
/** Property types the falling-NOI rule does not apply to: their NOI follows commodity prices, not leases. */
export const COMMODITY_NOI: readonly ReitSubtype[] = ["timber"];
/** The app's terminal growth (the DCF's default). */
export const TERMINAL_GROWTH = 0.025;
export const FORECAST_YEARS = 5;
/** The dividend discount's range on the football field: the cost of equity a point either side. */
export const DDM_RANGE_STEP = 0.01;
/** The market's beta, where fewer than three peers have a measured one. */
const MARKET_BETA = 1;

// ── Reading the figures ──────────────────────────────────────────────────────

type ReitStatement = SectorStatement<"reit">;

/**
 * A REIT line by name, null where absent. By name so the lines the data builder adds beside the contract's
 * (operatingPartnershipInterest, reportedFfo, reportedFfoPerShare) are read where present and tolerated where not.
 */
export const reitLine = (statement: ReitStatement | null | undefined, name: string): SourcedValue | null =>
  (statement as unknown as Record<string, SourcedValue | null | undefined> | null | undefined)?.[name] ?? null;

const value = (line: SourcedValue | null | undefined): number | null => (line && finite(line.value) ? line.value : null);
const derived = (amount: number, formula: string): SourcedValue => ({ value: amount, source: { kind: "derived", formula } });

export type ReitSources = Record<keyof ReitFigures, SourcedValue | null>;

export interface ReitPeriod {
  date: string;
  label: string;
  isLtm: boolean;
}

export interface ReitRead {
  period: ReitPeriod | null;
  figures: ReitFigures;
  /** Each figure's source (a filing's tag, or the formula that derived it), for the sources panel. */
  sources: ReitSources;
  /** The fiscal year before the last one's NOI and FFO, for trailing growth (the last two fiscal years compared). */
  prior: { noi: number | null; ffo: number | null };
  /** The last fiscal year's NOI and FFO, the other end of the trailing growth. */
  lastYear: { noi: number | null; ffo: number | null };
  /** The six maturity lines (year 1 to 5 and after): the ladder only where no filing's ladder is read whole (sector.maturityLadder). */
  maturities: DebtMaturities;
  maturitySources: Record<keyof DebtMaturities, SourcedValue | null>;
  /** The debt maturity ladder the valuation, the Cap rate tab and the memo read. */
  ladder: ReitLadder;
  /**
   * FFO as the company reports it for its last fiscal year, read from the words of its 10-K (src/data/sector/text):
   * per share as printed, or printed FFO over the printed diluted share-and-unit count. P/FFO, the payout and the FFO
   * dividend discount use it where given; the derived figure for the same year stands beside it.
   */
  reported: ReitReportedFfo;
  /** AFFO as the company reports it for its last fiscal year (reit-affo.json: its 10-K, else its fourth-quarter earnings release), where it prints one. */
  reportedAffo: { perShare: SourcedValue | null; entry: ReportedAffo | null };
  /** True when the company carries no REIT lines (only the base statements were read). */
  baseOnly: boolean;
  /** The NOI the NAV capitalises and the implied cap rate is taken on: the twelve months', or the latest quarter's run rate. */
  navNoi: NavNoi;
  /** Special dividends a filing declares that the twelve months' dividends leave out, and the figure before (set only where there are some). */
  specialDividends?: SpecialDividendsTaken;
}

/** The special dividends taken out of a period's dividends a share: each as its filing states it, and the figure with them in. */
export interface SpecialDividendsTaken {
  entries: ReitTextLine[];
  /** Declared dividends drop a special declared for a quarter inside the twelve months; dividends paid one paid inside them. */
  basis: "declared" | "paid";
  withSpecials: number;
}

/**
 * The debt maturity ladder: the latest filing's own, read whole with its rungs labelled by the years it states
 * (sector.maturityLadder); where no filing's is read whole, the six lines (year 1 to 5 and after) a cited rule or the
 * 10-K's words give. Where the rungs do not add up to the filing's debt it is incomplete: the amounts stand, with no
 * share of the total and no "due within two years".
 */
export interface ReitLadder {
  input: DebtLadder;
  /** Each rung's filed figure, by rung id. */
  sources: Record<string, SourcedValue | null>;
  basis: "filing" | "lines" | "none";
  /** The date the ladder is at, and the filing that states it. */
  date: string | null;
  form: string | null;
  accession: string | null;
  /** The last day "due within two years" reaches: the end of the last rung that ends within two years of the date. */
  withinTwoYearsTo: string | null;
  /** What the rungs were checked against, and for an incomplete ladder why no shares are shown. */
  note: string | null;
}

/**
 * In-place NOI for the NAV and the implied cap rate (one basis for both, the company's and every peer's): the last
 * twelve months', unless the latest quarter's NOI × 4 is more than RUN_RATE_THRESHOLD above it, when the run rate is
 * (an acquirer's debt, shares and properties are at the new size while the twelve months hold part of a year of their
 * income). History only, never the price.
 */
export interface NavNoi {
  value: number | null;
  basis: "twelveMonths" | "runRate" | "period";
  twelveMonths: number | null;
  /** The latest quarter's NOI and its date, where it is read on the same lines as the twelve months'. */
  quarter: { date: string; noi: number } | null;
  /** The run rate as a sourced value, where it is used. */
  source: SourcedValue | null;
  note: string;
  /**
   * General and administrative expense on the same basis, which the NAV capitalises at the cap rate and takes off (the
   * overhead NOI is struck before): the twelve months', or the latest quarter's × 4 beside a run-rate NOI. Null where
   * none is filed (none is then taken off).
   */
  ga: { value: number | null; source: SourcedValue | null; note: string };
}

/** The latest quarter's NOI × 4 must exceed the twelve months' by more than this before the NAV uses it. */
export const RUN_RATE_THRESHOLD = 0.05;

export interface ReitReportedFfo {
  ffo: SourcedValue | null;
  ffoPerShare: SourcedValue | null;
  /** The 10-K's entry, where it is for the company's last fiscal year. */
  entry: ReportedFfo | null;
  /** Why no reported figure is used, where none is. */
  reason: string | null;
  /** Ours, derived for the same fiscal year: Nareit FFO from that year's lines ÷ shares and units at its end. */
  derivedPerShare: number | null;
  /** Where the year holds a one-off charge the 10-K states: the figure as printed (with the charge in it) and the charge. */
  oneOff: { printed: SourcedValue; charge: SourcedValue } | null;
}

/**
 * The 10-K's FFO, where its fiscal year is the company's last: a figure for an earlier year is not used (it would put
 * this year's price over last year's FFO); the derived figure then stands. The sector lines' own reported FFO, where a
 * filing tags it, is used where the 10-K's words give none.
 */
function reportedFfoFor(company: CompanyFinancials, lastYear: ReitStatement | undefined): ReitReportedFfo {
  const year = lastYear ? readYear(company, lastYear) : null;
  const derivedPerShare = year ? perShareAndUnit(fundsFromOperations(year).ffo, year.shares, year.partnershipUnits) : null;
  const tagged = { ffo: reitLine(lastYear, "reportedFfo"), ffoPerShare: reitLine(lastYear, "reportedFfoPerShare") };
  const entry = reportedFfoOf(company.identity.ticker) ?? null;
  if (!entry) return { ...tagged, entry: null, reason: tagged.ffoPerShare ? null : "No 10-K FFO is read for this company.", derivedPerShare, oneOff: null };
  if (!lastYear || entry.periodEnd !== lastYear.date) {
    const reason = `The 10-K FFO read is for fiscal ${entry.fiscalYear}, not the last fiscal year${lastYear ? ` (to ${lastYear.date})` : ""}, so it is not used.`;
    return { ...tagged, entry: null, reason, derivedPerShare, oneOff: null };
  }
  if (entry.basis === "none") return { ...tagged, entry, reason: entry.note, derivedPerShare, oneOff: null };
  const ffo = reportedFfoAmount(entry) ?? tagged.ffo;
  const printed = reportedFfoPerShare(entry) ?? tagged.ffoPerShare;
  // A one-off item the 10-K states inside the year: its FFO a share with the item taken out (a charge added back, a gain
  // taken off), over the diluted count the 10-K divides its FFO by (the printed figure stays beside it).
  const items = oneOffItemsIn(company.identity.ticker, lastYear);
  const item = items.length === 1 ? items[0] : undefined;
  const charge = item?.entry;
  if (item && charge?.ffoShares && ffo && printed && entry.ffo !== null) {
    const count = statedOf(charge.ffoShares);
    const value = (entry.ffo + item.sign * charge.value) / count;
    const ffoPerShare = derived(
      value,
      `${entry.label ?? "FFO"} ${millionsOf(entry.ffo)} as printed ${item.sign > 0 ? "+" : "−"} ${charge.label.charAt(0).toLowerCase()}${charge.label.slice(1)} ${millionsOf(charge.value)} ("${charge.quotes[0]!.words}") ÷ ${(count / 1e6).toFixed(1)}m average diluted shares ("${charge.ffoShares.words}"), ${charge.form} for fiscal ${charge.fiscalYear} (${charge.accession}): the printed ${perShare(printed.value)} is Nareit FFO with the one-off in it`,
    );
    return { ffo, ffoPerShare, entry, reason: null, derivedPerShare, oneOff: { printed, charge: textLineValue(charge) } };
  }
  return { ffo, ffoPerShare: printed, entry, reason: null, derivedPerShare, oneOff: null };
}

const millionsOf = (amount: number): string => `$${(amount / 1e6).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}m`;
const statedOf = (quote: { stated: string; scale: number }): number => Number(quote.stated.replace(/,/g, "")) * quote.scale;

/** The last day of the month n months before a month-end date. */
function monthsBefore(date: string, months: number): string {
  const [year, month] = date.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month - months, 0)).toISOString().slice(0, 10);
}

/** The months a statement covers: twelve for a fiscal year or the last twelve months, three for a quarter. */
const monthsOf = (statement: ReitStatement): number => (statement.period === "FY" || statement.period === "LTM" ? 12 : 3);

/**
 * Every one-off item the filing states that falls wholly inside the statement's period, signed as it is taken out of
 * earnings: a charge +1 (added back), a gain −1 (taken out). Charges first, then gains, each in the order read.
 */
function oneOffItemsIn(ticker: string, statement: ReitStatement | null | undefined): { entry: ReitTextLine; sign: 1 | -1 }[] {
  if (!statement) return [];
  const start = monthsBefore(statement.date, monthsOf(statement));
  const inside = (entry: ReitTextLine) => entry.charged !== undefined && entry.charged.from > start && entry.charged.to <= statement.date;
  return [
    ...textLinesOf(ticker, "oneOffCharge").filter(inside).map((entry) => ({ entry, sign: 1 as const })),
    ...textLinesOf(ticker, "oneOffGain").filter(inside).map((entry) => ({ entry, sign: -1 as const })),
  ];
}

/** Figures read from a 10-K's words (src/data/sector/text) for one period, where no XBRL fact gives them. */
interface TextFigures {
  dividendsDeclaredPerShare?: SourcedValue;
  /** The property costs that go with the rental revenue, where the tagged costs cover more (IRM's services). */
  propertyOperatingCosts?: SourcedValue | null;
  /** General and administrative expense, where the filing tags only selling, general and administrative (IRM). */
  generalAndAdministrative?: SourcedValue | null;
  /** EBITDAre as the 10-K states it: the fiscal year's own, or for the last twelve months the last fiscal year's. */
  ebitdare?: SourcedValue;
  /** The one-off items the filing states inside this period: each as stated (positive), its sign (a charge +1, a gain −1), its line. */
  oneOffItems?: { value: SourcedValue; sign: 1 | -1; inLine: OneOffLine }[];
}

/**
 * The 10-K's words for this period: a fiscal year's own figure, in its column; for the last twelve months, the costs
 * of the last fiscal year stand for them (the 10-Qs do not table them). A company whose property costs are read from
 * its words has none for a period they do not cover, rather than the tagged costs, which cover more.
 */
function textFiguresFor(ticker: string, statement: ReitStatement | null, lastYearEnd: string | null): TextFigures {
  if (!statement) return {};
  const out: TextFigures = {};
  const dividends = textLinesOf(ticker, "dividendsDeclaredPerShare").find((entry) => statement.period === "FY" && entry.periodEnd === statement.date);
  if (dividends) out.dividendsDeclaredPerShare = textLineValue(dividends);
  const ebitdare = textLinesOf(ticker, "ebitdare");
  const ownEbitdare = ebitdare.find((entry) => statement.period === "FY" && entry.periodEnd === statement.date);
  const carriedEbitdare = statement.period === "LTM" ? ebitdare.find((entry) => entry.periodEnd === lastYearEnd) : undefined;
  if (ownEbitdare) out.ebitdare = textLineValue(ownEbitdare);
  else if (carriedEbitdare) {
    out.ebitdare = textLineValue(carriedEbitdare, `fiscal ${carriedEbitdare.fiscalYear}'s figure: the 10-Qs since state none, so the year's stands for the twelve months, as the reported FFO does`);
  }
  const costs = textLinesOf(ticker, "propertyOperatingCosts");
  if (costs.length > 0) {
    const own = costs.find((entry) => statement.period === "FY" && entry.periodEnd === statement.date);
    const carried = statement.period === "LTM" ? costs.find((entry) => entry.periodEnd === lastYearEnd) : undefined;
    out.propertyOperatingCosts = own
      ? textLineValue(own)
      : carried
        ? textLineValue(carried, `fiscal ${carried.fiscalYear}'s figure: the 10-Qs since do not table these costs, so the year's stands for the twelve months`)
        : null;
  }
  // General and administrative apart from selling and marketing, where the 10-K's table splits what the XBRL tags as one.
  const overhead = textLinesOf(ticker, "generalAndAdministrative");
  if (overhead.length > 0) {
    const own = overhead.find((entry) => statement.period === "FY" && entry.periodEnd === statement.date);
    const carried = statement.period === "LTM" ? overhead.find((entry) => entry.periodEnd === lastYearEnd) : undefined;
    out.generalAndAdministrative = own
      ? textLineValue(own)
      : carried
        ? textLineValue(carried, `fiscal ${carried.fiscalYear}'s figure, standing for the twelve months as the facilities costs NOI is struck on do, so overhead and NOI are on one year's costs`)
        : null;
  }
  // Every one-off item the filing states, where the period holds the months it fell in.
  const items = oneOffItemsIn(ticker, statement).filter((item) => item.entry.charged);
  if (items.length > 0) {
    out.oneOffItems = items.map((item) => {
      const charged = item.entry.charged!;
      const covers = statement.period === "FY" && item.entry.form === "10-K" && item.entry.periodEnd === statement.date;
      const inside = covers ? undefined : `recognised ${charged.from} to ${charged.to}, inside the ${statement.period === "FY" ? "year" : statement.period === "LTM" ? "twelve months" : "quarter"} to ${statement.date}`;
      return { value: textLineValue(item.entry, inside), sign: item.sign, inLine: charged.inLine };
    });
  }
  return out;
}

/**
 * Lease intangibles a REIT carries inside its real property (Welltower: in "Real property owned", amortized with it),
 * so the real estate net of depreciation already holds them: the NAV must not take them off total assets again. Only
 * goodwill sits outside.
 */
const INTANGIBLES_INSIDE_REAL_ESTATE: Record<string, string> = {
  WELL:
    "Welltower's balance sheet lists \"Acquired lease intangibles 2,845,686\" (thousands, at cost) under real property owned, and net real property owned is after their amortization; only goodwill is outside it (10-K for fiscal 2025, 0000766704-26-000010)",
};

/**
 * REITs whose NOI is taken on the cash their leases pay: revenue that is mostly sales-type lease and financing income,
 * accrued above the rent received, would otherwise put non-cash income under the cap rate.
 */
const CASH_NOI: Record<string, string> = {
  VICI: "VICI's leases are mostly sales-type and financing leases whose income accrues above the rent paid; its cash flow statement takes the excess off as \"Non-cash leasing and financing adjustments ( 523,920 )\" for 2025 (10-K, 0001705696-26-000034)",
};

/**
 * REITs whose gains on selling real estate (the REIT line) sit inside operating income on a line of their own,
 * besides the gains on other assets the base statements read: EBITDA leaves out both.
 */
const REAL_ESTATE_GAINS_IN_OPERATING_INCOME: Record<string, string> = {
  WY: "Weyerhaeuser's operating income includes its \"Gain on sale of timberlands\" (266m in 2025, 84m in 2023) on a line of its own (10-K for fiscal 2025, 0001193125-26-051422)",
};

/**
 * What the derived FFO adds back: the real estate's depreciation where the filing separates it (a cited rule reads
 * it: data/mapping/sectorSupplements/reit.ts), else the income statement's total, which overstates FFO.
 */
function depreciationNote(company: CompanyFinancials, read: ReitRead): string {
  const rule = REIT_SUPPLEMENTS.find((entry) => entry.ticker === company.identity.ticker.toUpperCase() && entry.line === "sector:realEstateDepreciation");
  const source = read.sources.realEstateDepreciation?.source;
  // The rule's figure for this period: read from a filing, or the twelve months worked out from its figures.
  const separated =
    source?.kind === "reported" ? source.taxonomy === "filing" : source?.kind === "derived" && source.formula.includes("DeepValueSector_realEstateDepreciation");
  const total =
    "the income statement's total depreciation and amortization, which also holds the depreciation of corporate and other assets that are not real estate, so it overstates FFO by that much";
  if (rule && separated) return `The derived FFO adds back the real estate's depreciation as the filing separates it: ${rule.label.toLowerCase()} (${rule.why.split(":")[0]}).`;
  if (rule) return `The derived FFO adds back ${total}: the 10-K separates the real estate's (${rule.label.toLowerCase()}), but the quarterly reports in this period do not.`;
  return `The derived FFO adds back ${total}: the filing does not separate the real estate's.`;
}

/** One period's figures: the REIT lines first, the base statements where a line is absent. */
function readPeriod(
  sector: ReitStatement | null,
  income: SourcedIncomeStatement | null,
  balance: SourcedBalanceSheet | null,
  text: TextFigures = {},
  ticker = "",
): { figures: ReitFigures; sources: ReitSources } {
  const line = (name: string) => reitLine(sector, name);
  const rent = line("rentalRevenue");
  const textCosts = "propertyOperatingCosts" in text;
  const costs = textCosts ? (text.propertyOperatingCosts ?? null) : line("propertyOperatingCosts");
  // Where the costs are read from the 10-K's words, NOI is built on them, not on the line the tagged costs gave.
  const accrual =
    (textCosts ? null : line("netOperatingIncome")) ??
    (rent && costs ? derived(rent.value - costs.value, `Rental revenue − property operating costs${textCosts ? " (from the 10-K's words)" : ""}`) : null);
  // A REIT whose revenue is mostly lease income accrued above the cash paid: NOI on the cash the leases pay.
  const nonCash = CASH_NOI[ticker] ? line("straightLineRent") : null;
  const noi =
    accrual && nonCash
      ? derived(accrual.value - nonCash.value, `Cash NOI: NOI ${money(accrual.value)} − non-cash leasing and financing income ${money(nonCash.value)} (${CASH_NOI[ticker]})`)
      : accrual;

  // EBITDA for real estate (Nareit EBITDAre): the 10-K's own where it states it; else built from pre-tax income on the
  // Nareit definition, less the joint ventures' income (their debt is not in EV); else, where pre-tax income, interest
  // or D&A is missing, the base EBITDA less gains on sale inside operating income, plus impairments inside it.
  const baseEbitda = income?.ebitda ?? null;
  const realEstateGain = REAL_ESTATE_GAINS_IN_OPERATING_INCOME[ticker] ? value(line("gainsOnSale")) : null;
  const disposalGain = value(income?.gainOnDisposal);
  const gainInside = disposalGain === null && realEstateGain === null ? null : (disposalGain ?? 0) + (realEstateGain ?? 0);
  const impairmentInside = value(income?.impairmentCharges);
  const nareit = nareitEbitda(income, line("gainsOnSale"), line("impairments"), line("equityMethodIncome"));
  const builtEbitda =
    text.ebitdare ??
    nareit ??
    (baseEbitda && (gainInside !== null || impairmentInside !== null)
      ? derived(
          baseEbitda.value - (gainInside ?? 0) + (impairmentInside ?? 0),
          realEstateGain === null
            ? "EBITDA − gains on disposal inside operating income + impairments inside it"
            : `EBITDA − gains on disposal inside operating income − gains on selling real estate ${money(realEstateGain)} (${REAL_ESTATE_GAINS_IN_OPERATING_INCOME[ticker]}) + impairments inside it`,
        )
      : baseEbitda);
  // Every one-off item the filing states inside the period, taken out of EBITDA built from the statements whichever way
  // it goes (a stated EBITDAre is the company's own): a charge added back, and taken out of the overhead where it sits in
  // general and administrative expense; a gain taken off.
  const items = text.oneOffItems ?? [];
  const signed = items.reduce((sum, item) => sum + item.sign * item.value.value, 0);
  const itemWords = (item: (typeof items)[number]) => `${item.sign > 0 ? "+ one-off charge added back" : "− one-off gain taken out"} ${money(item.value.value)} (${citeOf(item.value)})`;
  const ebitda =
    items.length > 0 && builtEbitda && !text.ebitdare ? derived(builtEbitda.value + signed, `${citeOf(builtEbitda, "EBITDA")} ${items.map(itemWords).join(" ")}`) : builtEbitda;
  const taggedOverhead = "generalAndAdministrative" in text ? (text.generalAndAdministrative ?? null) : line("generalAndAdministrative");
  const inOverhead = items.filter((item) => item.sign > 0 && item.inLine === "generalAndAdministrative");
  const overheadCharge = inOverhead.reduce((sum, item) => sum + item.value.value, 0);
  const overhead =
    inOverhead.length > 0 && taggedOverhead && taggedOverhead.value >= overheadCharge
      ? derived(
          taggedOverhead.value - overheadCharge,
          `General and administrative ${money(taggedOverhead.value)} ${inOverhead.map((item) => `− the one-off charge inside it ${money(item.value.value)} (${citeOf(item.value)})`).join(" ")}`,
        )
      : taggedOverhead;

  const debt =
    balance?.totalDebt ??
    (balance?.longTermDebt || balance?.shortTermDebt ? derived((value(balance?.longTermDebt) ?? 0) + (value(balance?.shortTermDebt) ?? 0), "Long-term debt + short-term debt") : null);
  const equity = value(balance?.totalStockholdersEquity);
  const commonEquity = equity !== null ? derived(equity - (value(balance?.preferredStock) ?? 0), "Total stockholders' equity − preferred stock") : null;

  const recurring = line("recurringCapex");
  const sources: ReitSources = {
    rentalRevenue: rent,
    propertyOperatingCosts: costs,
    noi,
    netIncomeToCommon: line("netIncomeToCommon") ?? income?.netIncome ?? null,
    realEstateDepreciation: line("realEstateDepreciation") ?? income?.depreciationAndAmortization ?? null,
    gainsOnSale: line("gainsOnSale"),
    impairments: line("impairments"),
    netIncomeToUnits: line("netIncomeToUnits"),
    straightLineRent: line("straightLineRent"),
    recurringCapex: recurring ? { ...recurring, value: Math.abs(recurring.value) } : null,
    ebitda,
    generalAndAdministrative: overhead,
    oneOffCharges:
      items.length === 1
        ? { ...items[0]!.value, value: signed }
        : items.length > 1
          ? derived(signed, `One-off items the filings state: ${items.map((item) => `${item.sign > 0 ? "+" : "−"} ${money(item.value.value)} (${citeOf(item.value)})`).join(" ")}`)
          : null,
    interestExpense: income?.interestExpense ?? null,
    dividendsPerShare: line("dividendsDeclaredPerShare") ?? text.dividendsDeclaredPerShare ?? null,
    cash: balance?.cashAndCashEquivalents ?? null,
    totalAssets: balance?.totalAssets ?? null,
    totalLiabilities: balance?.totalLiabilities ?? null,
    totalDebt: debt,
    goodwill: balance?.goodwill ?? null,
    intangibleAssets:
      INTANGIBLES_INSIDE_REAL_ESTATE[ticker] && balance?.intangibleAssets
        ? derived(0, `None taken apart: ${INTANGIBLES_INSIDE_REAL_ESTATE[ticker]}. The balance sheet's ${money(balance.intangibleAssets.value)} of intangibles is inside real estate net of depreciation`)
        : (balance?.intangibleAssets ?? null),
    realEstateAtCost: line("realEstateAtCost"),
    accumulatedDepreciation: line("accumulatedDepreciation"),
    realEstateNet: line("realEstateNet") ?? sameDateNet(line("realEstateAtCost"), line("accumulatedDepreciation")),
    developmentAtCost: line("developmentAtCost"),
    incomeInvestments: line("incomeInvestments"),
    preferred: line("preferredStock") ?? balance?.preferredStock ?? null,
    noncontrollingInterests: balance?.minorityInterest ?? null,
    temporaryEquity: balance?.temporaryEquity ?? null,
    partnershipInterest: line("operatingPartnershipInterest"),
    commonEquity,
    shares: line("sharesOutstanding") ?? balance?.sharesOutstanding ?? null,
    partnershipUnits: line("operatingPartnershipUnits"),
  };
  const figures = Object.fromEntries(Object.entries(sources).map(([key, source]) => [key, value(source)])) as unknown as ReitFigures;
  return { figures, sources };
}

/**
 * A special (supplemental, one-time) dividend a filing declares comes out of the twelve months' dividends a share, so
 * the yield, the payouts and the dividend discount are on the regular dividend: declared figures (a twelve-month tag,
 * the four quarters, a 10-K's year) drop one declared for a quarter inside the twelve months; dividends paid over the
 * shares drop one paid inside them. Only where the filing states it, with its words (reit-lines.json); never inferred
 * from a quarter that looks large. Null where none falls in the twelve months to the figure's end.
 */
export function specialDividendsOut(ticker: string, dividends: SourcedValue | null, end: string | null): { value: SourcedValue; taken: SpecialDividendsTaken } | null {
  if (!dividends || !finite(dividends.value) || !end) return null;
  const basis = dividends.source.kind === "derived" && dividends.source.formula.startsWith("Dividends paid ÷ shares") ? "paid" : "declared";
  const from = monthsBefore(end, 12);
  const entries = textLinesOf(ticker, "specialDividend")
    .filter((entry) => {
      const day = basis === "paid" ? entry.paid : entry.periodEnd;
      return day !== undefined && day > from && day <= end;
    })
    .reverse();
  if (entries.length === 0) return null;
  const special = entries.reduce((sum, entry) => sum + entry.value, 0);
  const base =
    dividends.source.kind === "derived" ? dividends.source.formula : dividends.source.kind === "document" ? citeOf(dividends) : `Dividends declared a share as tagged, ${perShare(dividends.value)}`;
  const each = entries.map((entry) => `${perShare(entry.value)} ${basis === "paid" ? `paid ${entry.paid}` : `declared for the quarter to ${entry.periodEnd}`} ("${entry.quotes[0]!.words}", ${entry.form} ${entry.accession})`);
  return {
    value: derived(dividends.value - special, `${base}; less the special dividends the filings declare, ${each.join(" and ")}: the regular dividend`),
    taken: { entries, basis, withSpecials: dividends.value },
  };
}

/** A sourced figure in words for a formula: a filing passage with where it is, or a derived figure's own formula. */
function citeOf(figure: SourcedValue, name = ""): string {
  if (figure.source.kind === "document") return `"${figure.source.quote ?? figure.source.label}", ${figure.source.location}`;
  if (figure.source.kind === "derived") return figure.source.formula;
  return `${name} ${money(figure.value)}`.trim();
}

/**
 * EBITDAre on the Nareit definition from the period's statements: pre-tax income (the noncontrolling interests' share
 * in it) + interest expense + depreciation and amortization − gains on selling real estate + impairments of it −
 * income from equity-method investments (the joint ventures' debt is not in EV, so neither is their income). Null where
 * pre-tax income, interest or D&A is not filed.
 */
function nareitEbitda(income: SourcedIncomeStatement | null, gains: SourcedValue | null, impairments: SourcedValue | null, equityIncome: SourcedValue | null): SourcedValue | null {
  // Pre-tax income as tagged; else net income + the noncontrolling interests' share + income tax (a REIT that pays
  // little tax often tags no pre-tax line).
  const taggedPreTax = value(income?.incomeBeforeTax);
  const netIncome = value(income?.netIncome);
  const preTax = taggedPreTax ?? (netIncome !== null ? netIncome + (value(income?.minorityShareOfProfit) ?? 0) + (value(income?.incomeTaxExpense) ?? 0) : null);
  const interest = value(income?.interestExpense);
  const da = value(income?.depreciationAndAmortization);
  if (preTax === null || interest === null || da === null) return null;
  const impairment = value(impairments) ?? value(income?.impairmentCharges);
  const gain = value(gains);
  const joint = value(equityIncome);
  const amount = preTax + Math.abs(interest) + da - (gain ?? 0) + (impairment ?? 0) - (joint ?? 0);
  const parts = [
    `${taggedPreTax !== null ? "pre-tax income" : "net income + noncontrolling interests' share + income tax"} ${money(preTax)} + interest expense ${money(Math.abs(interest))} + D&A ${money(da)}`,
    gain === null ? "− gains on sale (none tagged)" : `− gains on selling real estate ${money(gain)}`,
    impairment === null ? "+ impairments (none tagged)" : `+ impairments ${money(impairment)}`,
    joint === null ? "− equity-method income (none tagged)" : `− income from equity-method investments ${money(joint)}`,
  ];
  return derived(amount, `EBITDAre (Nareit), built: ${parts.join(" ")}. The joint ventures' share of EBITDAre, which Nareit adds, is left out with their debt`);
}

/**
 * Net real estate where the REIT lines carry none (saved before the line existed): cost less accumulated depreciation,
 * only where both are reported at one date.
 */
function sameDateNet(cost: SourcedValue | null, depreciation: SourcedValue | null): SourcedValue | null {
  if (cost?.source.kind !== "reported" || depreciation?.source.kind !== "reported" || cost.source.end !== depreciation.source.end) return null;
  return derived(cost.value - depreciation.value, `Real estate at cost − accumulated depreciation, both at ${cost.source.end}`);
}

const sameDate = <T extends { date: string }>(list: T[], date: string): T | null => list.find((item) => item.date === date) ?? null;

/** A fiscal year's figures: its REIT lines with the base statements of the same date. */
function readYear(company: CompanyFinancials, statement: ReitStatement): ReitFigures {
  const ticker = company.identity.ticker.toUpperCase();
  return readPeriod(
    statement,
    sameDate(company.annual.incomeStatements, statement.date),
    sameDate(company.annual.balanceSheets, statement.date),
    textFiguresFor(ticker, statement, statement.date),
    ticker,
  ).figures;
}

/** The latest period's figures: the last twelve months where the REIT lines have them, else the last fiscal year. */
export function readReit(company: CompanyFinancials): ReitRead {
  const block = sectorOf(company.sector, "reit");
  const annualIncome = company.annual.incomeStatements;
  const annualBalance = company.annual.balanceSheets;
  let sector: ReitStatement | null = null;
  let income: SourcedIncomeStatement | null = null;
  let balance: SourcedBalanceSheet | null = null;
  let period: ReitPeriod | null = null;
  if (block?.ltm) {
    sector = block.ltm;
    income = company.ltm.incomeStatement;
    balance = company.ltm.balanceSheet ?? annualBalance.at(-1) ?? null;
    period = { date: block.ltm.date, label: periodLabel(block.ltm), isLtm: true };
  } else if (block?.annual.length) {
    sector = block.annual.at(-1)!;
    income = sameDate(annualIncome, sector.date) ?? annualIncome.at(-1) ?? null;
    balance = sameDate(annualBalance, sector.date) ?? annualBalance.at(-1) ?? null;
    period = { date: sector.date, label: periodLabel(sector), isLtm: false };
  } else {
    // No REIT lines: the base statements alone, so FFO can still be approximated and the page still opens.
    income = company.ltm.incomeStatement ?? annualIncome.at(-1) ?? null;
    balance = company.ltm.balanceSheet ?? annualBalance.at(-1) ?? null;
    if (income) period = { date: income.date, label: periodLabel(income), isLtm: income.period === "LTM" };
  }
  const ticker = company.identity.ticker.toUpperCase();
  const { figures, sources } = readPeriod(sector, income, balance, textFiguresFor(ticker, sector, block?.annual.at(-1)?.date ?? null), ticker);

  // Twelve months with no twelve-month figure tagged: the last four quarters' declared dividends a share as tagged, added
  // up, each named. Every REIT alike; dividends paid over the shares only where the quarters do not give it.
  if (figures.dividendsPerShare === null && period?.isLtm && sector) {
    const quarters = (block?.quarterly ?? []).filter((statement) => statement.date <= period!.date).slice(-4);
    const declared = quarters.map((statement) => statement.dividendsDeclaredPerShare ?? null);
    if (quarters.length === 4 && quarters[0]!.date > monthsBefore(period.date, 12) && declared.every((entry) => entry !== null)) {
      const total = declared.reduce((sum, entry) => sum + entry!.value, 0);
      const each = quarters.map((statement, i) => `${statement.period} ${statement.fiscalYear} ${declared[i]!.value.toFixed(4)}${declared[i]!.source.kind === "derived" ? " (the year less its first three quarters)" : ""}`);
      sources.dividendsPerShare = derived(total, `Dividends declared a share, the four quarters to ${period.date} as tagged, added up (${each.join(" + ")}): no twelve-month figure is tagged`);
      figures.dividendsPerShare = total;
    }
  }
  // Dividends per share where no REIT line gives them: dividends paid over the shares (preferred dividends included).
  if (figures.dividendsPerShare === null && finite(figures.shares) && figures.shares > 0) {
    const flows = (period?.isLtm ? company.ltm.cashFlowStatement : null) ?? company.annual.cashFlowStatements.at(-1) ?? null;
    const paid = value(flows?.dividendsPaid);
    if (paid !== null && paid !== 0) {
      sources.dividendsPerShare = derived(Math.abs(paid) / figures.shares, "Dividends paid ÷ shares outstanding (no dividend per share is filed; preferred dividends included)");
      figures.dividendsPerShare = sources.dividendsPerShare.value;
    }
  }
  // Neither a line nor dividends paid give the twelve months' (AMT): the last fiscal year's declared figure, read from
  // the 10-K's words, stands for them.
  const lastYearEnd = block?.annual.at(-1)?.date ?? null;
  let dividendsEnd = period?.date ?? null;
  if (figures.dividendsPerShare === null && period?.isLtm && lastYearEnd) {
    const year = textLinesOf(ticker, "dividendsDeclaredPerShare").find((entry) => entry.periodEnd === lastYearEnd);
    if (year) {
      sources.dividendsPerShare = textLineValue(year, `fiscal ${year.fiscalYear}'s figure: no twelve-month figure is filed or worked out, so the year's stands for them`);
      figures.dividendsPerShare = year.value;
      dividendsEnd = year.periodEnd;
    }
  }
  const specialDividends = specialDividendsOut(ticker, sources.dividendsPerShare, dividendsEnd);
  if (specialDividends) {
    sources.dividendsPerShare = specialDividends.value;
    figures.dividendsPerShare = specialDividends.value.value;
  }

  // Trailing growth compares the last two fiscal years, whatever the latest period.
  const growthEnds = (statement: ReitStatement | undefined) => {
    if (!statement) return { noi: null, ffo: null };
    const year = readYear(company, statement);
    return { noi: year.noi, ffo: fundsFromOperations(year).ffo };
  };
  const prior = growthEnds(block?.annual.at(-2));
  const lastYear = growthEnds(block?.annual.at(-1));

  const MATURITY_LINES = {
    year1: "debtMaturingYear1",
    year2: "debtMaturingYear2",
    year3: "debtMaturingYear3",
    year4: "debtMaturingYear4",
    year5: "debtMaturingYear5",
    after: "debtMaturingAfter",
  } as const;
  const taggedLadder = Object.fromEntries(Object.entries(MATURITY_LINES).map(([key, name]) => [key, reitLine(sector, name)])) as Record<keyof typeof MATURITY_LINES, SourcedValue | null>;
  // No maturity tagged: the ladder the 10-K's words state (O's consolidated table, EXR's term debt), all six or none,
  // as at the fiscal year's end whatever the latest period.
  const textLadder = Object.fromEntries(Object.entries(MATURITY_LINES).map(([key, name]) => [key, textLinesOf(ticker, name)[0] ?? null]));
  const useText = Object.values(taggedLadder).every((entry) => entry === null) && Object.values(textLadder).every((entry) => entry !== null);
  const maturitySources = useText
    ? (Object.fromEntries(
        Object.entries(textLadder).map(([key, entry]) => [key, textLineValue(entry!, period?.date !== entry!.periodEnd ? `as at ${entry!.periodEnd}, the 10-K's schedule: the later quarters state none` : undefined)]),
      ) as Record<keyof typeof MATURITY_LINES, SourcedValue | null>)
    : taggedLadder;
  const maturities = Object.fromEntries(Object.entries(maturitySources).map(([key, source]) => [key, value(source)])) as unknown as DebtMaturities;
  const ladder = ladderOf(company, block?.maturityLadder ?? null, maturities, maturitySources);

  // The latest quarter's NOI, read on the same lines as the twelve months' (none where those come from a 10-K's words).
  const lastQuarter = period?.isLtm ? (block?.quarterly.find((statement) => statement.date === period.date) ?? null) : null;
  const quarterRead = lastQuarter
    ? readPeriod(
        lastQuarter,
        company.quarterly.incomeStatements.find((statement) => statement.date === lastQuarter.date) ?? null,
        company.quarterly.balanceSheets.find((statement) => statement.date === lastQuarter.date) ?? null,
        textFiguresFor(ticker, lastQuarter, lastYearEnd),
        ticker,
      )
    : null;
  const quarterNoi = quarterRead?.figures.noi ?? null;
  return {
    period,
    figures,
    sources,
    prior,
    lastYear,
    maturities,
    maturitySources,
    ladder,
    reported: reportedFfoFor(company, block?.annual.at(-1)),
    reportedAffo: reportedAffoFor(ticker, lastYearEnd),
    baseOnly: !block,
    navNoi: navNoiOf(
      period,
      figures.noi,
      lastQuarter && finite(quarterNoi) ? { date: lastQuarter.date, noi: quarterNoi } : null,
      sources.generalAndAdministrative,
      quarterRead?.sources.generalAndAdministrative ?? null,
    ),
    ...(specialDividends ? { specialDividends: specialDividends.taken } : {}),
  };
}

const yearsAfter = (date: string, years: number): string => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;

/** The date a maturity line is at: its tag's end, a 10-K table's year end the words name, or the annual report's a carry names. */
function lineDate(line: SourcedValue | null): string | null {
  if (!line) return null;
  if (line.source.kind === "reported") return line.source.end;
  const text = line.source.kind === "derived" ? line.source.formula : line.source.kind === "document" ? line.source.location : "";
  return /as at (\d{4}-\d{2}-\d{2})/i.exec(text)?.[1] ?? null;
}

/** The ladder the valuation reads: the filing's own, read whole, else the six lines (ReitLadder). */
export function ladderOf(company: CompanyFinancials, filed: FiledLadder | null, maturities: DebtMaturities, sources: Record<keyof DebtMaturities, SourcedValue | null>): ReitLadder {
  if (filed && filed.rungs.length > 0) {
    const reach = yearsAfter(filed.date, 2);
    const rungs = filed.rungs.map((rung, i) => ({ id: `rung${i}`, label: rung.label, amount: rung.value.value, withinTwoYears: rung.to !== null && rung.to <= reach }));
    const within = filed.rungs.filter((rung) => rung.to !== null && rung.to <= reach);
    return {
      input: { rungs, complete: filed.complete },
      sources: Object.fromEntries(filed.rungs.map((rung, i) => [`rung${i}`, rung.value])),
      basis: "filing",
      date: filed.date,
      form: filed.form,
      accession: company.filings[filed.filing]?.accession ?? null,
      withinTwoYearsTo: within.at(-1)?.to ?? null,
      note: filed.note,
    };
  }
  const input = ladderOfYears(maturities);
  const any = Object.values(sources).find((source) => source !== null) ?? null;
  if (!any) return { input, sources: {}, basis: "none", date: null, form: null, accession: null, withinTwoYearsTo: null, note: null };
  const date = lineDate(any);
  const reported = any.source.kind === "reported" ? (company.filings[any.source.filing] ?? null) : null;
  const words = any.source.kind === "document" ? /\((\d{10}-\d{2}-\d{6})\)/.exec(any.source.location) : any.source.kind === "derived" ? /\((\d{10}-\d{2}-\d{6})\)/.exec(any.source.formula) : null;
  return {
    input,
    sources: { ...sources },
    basis: "lines",
    date,
    form: reported?.form ?? (words ? "10-K" : null),
    accession: reported?.accession ?? words?.[1] ?? null,
    withinTwoYearsTo: date ? yearsAfter(date, 2) : null,
    note: `No filing's ladder is tagged whole by year; the six lines of the 10-K's table${date ? ` at ${date}` : ""} are read (year 1 to year 5 and after).`,
  };
}

/** The company's own AFFO for the last fiscal year the statements carry, where a filing prints one; never another year's. */
function reportedAffoFor(ticker: string, lastYearEnd: string | null): ReitRead["reportedAffo"] {
  const entry = reportedAffoOf(ticker) ?? null;
  if (!entry || entry.periodEnd !== lastYearEnd) return { perShare: null, entry };
  return { perShare: reportedAffoPerShare(entry), entry };
}

/** The NOI the NAV and the implied cap rate take (RUN_RATE_THRESHOLD), with the note naming both figures. */
export function navNoiOf(
  period: ReitPeriod | null,
  twelveMonths: number | null,
  quarter: { date: string; noi: number } | null,
  ga: SourcedValue | null = null,
  quarterGa: SourcedValue | null = null,
): NavNoi {
  const gaLabel = (source: SourcedValue | null) =>
    source?.source.kind === "reported" && source.source.tag === "SellingGeneralAndAdministrativeExpense" ? "selling, general and administrative (no general and administrative line is tagged apart)" : "general and administrative";
  const gaOf = (source: SourcedValue | null, what: string) =>
    source
      ? { value: source.value, source, note: `The NAV takes off ${what} ${gaLabel(source)} ${money(source.value)} ÷ the cap rate: the overhead NOI is struck before, capitalised as NOI is.` }
      : { value: null, source: null, note: "No general and administrative expense is filed apart: none is capitalised and taken off, so the NAV is that much higher than with it." };
  if (!period?.isLtm) return { value: twelveMonths, basis: "period", twelveMonths, quarter: null, source: null, note: `The NAV capitalises the ${period ? `${period.label} ` : ""}NOI.`, ga: gaOf(ga, `the ${period ? `${period.label}'s` : "period's"}`) };
  const runRate = quarter ? quarter.noi * 4 : null;
  const base = { twelveMonths, quarter };
  if (runRate !== null && finite(twelveMonths) && twelveMonths > 0 && runRate > twelveMonths * (1 + RUN_RATE_THRESHOLD)) {
    const formula = `Run rate: the quarter to ${quarter!.date}'s NOI ${money(quarter!.noi)} × 4 = ${money(runRate)}, ${pct(runRate / twelveMonths - 1)} above the twelve months' ${money(twelveMonths)} (more than ${pct(RUN_RATE_THRESHOLD, 0)})`;
    return {
      ...base,
      value: runRate,
      basis: "runRate",
      source: derived(runRate, formula),
      note: `The NAV and the cap rate the price implies are on the run rate, the latest quarter's NOI × 4 (${money(runRate)}), not the twelve months' (${money(twelveMonths)}): it is ${pct(runRate / twelveMonths - 1)} above them, more than ${pct(RUN_RATE_THRESHOLD, 0)}, so the twelve months hold part of a year of the income on properties the balance sheet already carries. Peers' implied cap rates follow the same rule.`,
      ga: quarterGa
        ? gaOf(derived(quarterGa.value * 4, `Run rate: the quarter to ${quarter!.date}'s ${gaLabel(quarterGa)} ${money(quarterGa.value)} × 4, on the NOI's basis`), "the run rate's")
        : gaOf(ga, "the twelve months'"),
    };
  }
  const why =
    runRate === null
      ? "no quarter's NOI is read on the same lines"
      : `the latest quarter's × 4 (${money(runRate)}) is not more than ${pct(RUN_RATE_THRESHOLD, 0)} above them`;
  return { ...base, value: twelveMonths, basis: "twelveMonths", source: null, note: `The NAV and the cap rate the price implies are on the twelve months' NOI (${money(twelveMonths)}): ${why}.`, ga: gaOf(ga, "the twelve months'") };
}

/** NOI and FFO growth over the last fiscal year against the one before (the latest period may be the LTM). */
const trailingOf = (read: ReitRead): TrailingGrowth => ({ noiGrowth: growthOf(read.lastYear.noi, read.prior.noi), ffoGrowth: growthOf(read.lastYear.ffo, read.prior.ffo) });

// ── Defaults ─────────────────────────────────────────────────────────────────

const pct = (rate: number | null | undefined, digits = 1): string => (finite(rate) ? `${(rate * 100).toFixed(digits)}%` : "n/a");
const times = (multiple: number | null | undefined): string => (finite(multiple) ? `${multiple.toFixed(1)}x` : "n/a");

/**
 * An adjacent property type for sensitivity only. A different property mix
 * must never determine the starting cap rate, even when the peer set is thin.
 */
export const NEAREST_TYPE: Partial<Record<ReitSubtype, ReitSubtype>> = {
  multifamily: "singleFamily",
  singleFamily: "multifamily",
  selfStorage: "multifamily",
  tower: "dataCentre",
  dataCentre: "tower",
  healthCare: "netLease",
  netLease: "retail",
  retail: "netLease",
};

/**
 * Health care REITs whose 10-K states NOI by segment (none tags it): the segment that leads, with the words. Senior
 * housing run by operators (SHOP) earns like a hotel, outpatient medical and labs like offices on leases, so the split
 * puts like with like before the rest of health care is pooled in. Each quote is found in the cached 10-K by a test.
 */
export const HEALTH_CARE_SEGMENTS: Record<string, { lead: "seniorHousingOperating" | "medicalOfficeAndLab"; label: string; accession: string; url: string; quote: string }> = {
  WELL: {
    lead: "seniorHousingOperating",
    label: "senior housing operating, $2,289m of $4,350m NOI",
    accession: "0000766704-26-000010",
    url: "https://www.sec.gov/Archives/edgar/data/766704/000076670426000010/well-20251231.htm",
    quote: "NOI by segment: Seniors Housing Operating $ 2,289,475 $ 1,511,681 $ 1,108,039 Triple-net 1,163,813 748,049 844,912 Outpatient Medical 548,699 556,477 518,533 Non-segment/Corporate 347,966 344,700 218,735 Total NOI $ 4,349,953",
  },
  VTR: {
    lead: "seniorHousingOperating",
    label: "senior housing operating, 49.4% of NOI",
    accession: "0000740260-26-000006",
    url: "https://www.sec.gov/Archives/edgar/data/740260/000074026026000006/vtr-20251231.htm",
    quote: "Senior housing operating portfolio (SHOP) $ 1,184,064 49.4 % 752 Outpatient medical and research portfolio (OM&R) 590,169 24.7 %",
  },
  DOC: {
    lead: "medicalOfficeAndLab",
    label: "outpatient medical and lab, $1,363m of $1,540m adjusted segment NOI",
    accession: "0001628280-26-005044",
    url: "https://www.sec.gov/Archives/edgar/data/765880/000162828026005044/peak-20251231.htm",
    quote: "Adjusted NOI for reportable segments $ 795,843 $ 567,358 $ 176,741 $ 1,539,942",
  },
};

/**
 * Why cap rates of one property type differ, beside the family median: said wherever the median with the company in and
 * the company's own implied cap rate are shown.
 */
export const SAME_TYPE_CAP_RATES_DIFFER =
  "Cap rates within a type differ because the market prices each portfolio's markets, quality, lease length, growth and balance sheet differently, so a peer median is a starting point, not an appraisal of these properties.";

/** Beside the cap rate the defaults start from (peers only), not used: the family's median with the company in, and its own implied cap rate. */
export interface CapRateFamily {
  /** The family the starting cap rate is the median of (or the in-band same-type peers, where it is the convention). */
  peers: number;
  /** The company's own implied cap rate, worked out as the peers' are (reitPeerFigures) at the price in use; null without one. */
  own: number | null;
  /** The median of the family with the company in; null without its own figure or a family. */
  withCompany: number | null;
  note: string;
}

/**
 * The family median with the company in, and its own implied cap rate: the one given (worked out as the peers' are, at
 * the price in use), else its saved figure among the peers'.
 */
function capRateFamilyOf(ticker: string, family: CapRatePeer[], context: KindContext, ownImplied?: number | null): CapRateFamily {
  const saved = Object.values(context.reference.peerFigures).find((peer) => peer.ticker.toUpperCase() === ticker.toUpperCase())?.figures.impliedCapRate ?? null;
  const given = ownImplied !== undefined ? ownImplied : saved;
  const own = finite(given) && given > 0 ? given : null;
  const withCompany = own !== null && family.length > 0 ? median([...family.map((peer) => peer.capRate), own]) : null;
  const t = ticker.toUpperCase();
  const note =
    own === null
      ? `${t}'s own price implies no cap rate (no price, or it leaves nothing for the properties), so none is shown beside the peers'.`
      : `Beside it, not used: ${t}'s own implied cap rate is ${pct(own, 2)}${withCompany !== null ? `, and the median with ${t} in (${family.length + 1}) is ${pct(withCompany, 2)}` : ""}. The default leaves ${t} out so that its own price does not set its value: with two or three of a type, taking it in pulls the value halfway to the price. ${SAME_TYPE_CAP_RATES_DIFFER}`;
  return { peers: family.length, own, withCompany, note };
}

/** A peer's implied cap rate, with its property type. */
interface CapRatePeer {
  ticker: string;
  subtype: ReitSubtype;
  capRate: number;
}

// ── Peers in the middle of a merger ──────────────────────────────────────────

/**
 * The day an acquisition closed, where the filings state it inside the company's last twelve months: the filing date of
 * the 8-K with Item 2.01 (completion of an acquisition) the acquisition warning names (data/mapping/acquisitions.ts),
 * whether or not the 8-K carries a description of its own. Null without one.
 */
export function acquisitionClosedIn(company: CompanyFinancials, periodEnd: string | null): string | null {
  if (!periodEnd) return null;
  for (const warning of company.warnings ?? []) {
    if (warning.code !== ACQUISITION_WARNING) continue;
    const closed = /8-K filed (\d{4}-\d{2}-\d{2}), [^,]+, Item 2\.01/.exec(warning.message)?.[1];
    if (closed && closed > monthsBefore(periodEnd, 12) && closed <= periodEnd) return closed;
  }
  return null;
}

/**
 * A peer whose saved figures are on twelve months that hold an acquisition closed inside them: they hold the combined
 * business for part of the period against a price, debt and shares for all of it. Left out of every other REIT's cap
 * rate and multiple pools until four full quarters after the closing are reported. Null for a peer that is pooled.
 */
export function mergerInPeerPeriod(figures: Record<string, number | null>): { closed: string; periodEnd: string; back: string } | null {
  const end = peerPeriodEnd(figures);
  const saved = figures.acquisitionClosed;
  if (!end || !finite(saved)) return null;
  const text = String(saved);
  const closed = `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
  if (!(closed > monthsBefore(end, 12) && closed <= end)) return null;
  // The quarter the closing falls in ends on its last month's last day; four full quarters on is a year after that.
  const [year, month] = closed.split("-").map(Number) as [number, number];
  const quarterEnd = new Date(Date.UTC(year, Math.ceil(month / 3) * 3, 0)).toISOString().slice(0, 10);
  return { closed, periodEnd: end, back: `${Number(quarterEnd.slice(0, 4)) + 1}${quarterEnd.slice(4)}` };
}

/** The saved peers a REIT's pools take: every peer but the company itself and those in the middle of a merger. */
function pooledPeers(ticker: string, context: KindContext): KindPeerFigures[] {
  return Object.values(context.reference.peerFigures).filter((peer) => peer.ticker.toUpperCase() !== ticker.toUpperCase() && !mergerInPeerPeriod(peer.figures));
}

/** The note naming each peer left out of the pools for a merger inside its twelve months, and when it comes back. */
function mergerPeersNote(ticker: string, context: KindContext): string | null {
  const out = Object.values(context.reference.peerFigures)
    .filter((peer) => peer.ticker.toUpperCase() !== ticker.toUpperCase())
    .map((peer) => ({ ticker: peer.ticker, merger: mergerInPeerPeriod(peer.figures) }))
    .filter((peer): peer is { ticker: string; merger: NonNullable<ReturnType<typeof mergerInPeerPeriod>> } => peer.merger !== null);
  if (out.length === 0) return null;
  return out
    .map(
      ({ ticker: peer, merger }) =>
        `${peer} is left out of the peers' cap rates and multiples: it completed an acquisition on ${merger.closed}, inside the twelve months to ${merger.periodEnd} its figures are on, so they hold the combined business for part of the period against its price, debt and shares for all of it. It is pooled again once four full quarters after the closing are reported (the twelve months to ${merger.back}).`,
    )
    .join(" ");
}

/** The peers with an implied cap rate, each with its property type, from the saved peer figures. */
function peerCapRates(ticker: string, context: KindContext): CapRatePeer[] {
  return pooledPeers(ticker, context)
    .map((peer) => ({ ticker: peer.ticker, subtype: reitSubtype(peer.ticker, universeEntry(peer.ticker)?.group ?? null), capRate: peer.figures.impliedCapRate ?? Number.NaN }))
    .filter((peer) => finite(peer.capRate) && peer.capRate > 0);
}

/**
 * The cap rate the defaults start from, and its note: the median implied cap rate of at least MIN_CAP_RATE_PEERS peers
 * of the same property type (health care split first by the segment the 10-K's NOI leads with); where fewer, the
 * the type's conventional cap rate. Nearest-type pools are diagnostics only. Peers outside CAP_RATE_FLOOR to
 * CAP_RATE_CAP are left out first.
 */
interface CapRateScenario {
  label: string;
  tickers: string[];
  capRate: number;
}

interface CapRateStart {
  capRate: number;
  note: string;
  basis: "sameType" | "segment" | "convention";
  peers: CapRatePeer[];
  scenarios?: CapRateScenario[];
}

export function capRateDefault(
  ticker: string,
  subtype: ReitSubtype,
  context: KindContext,
  ownImplied?: number | null,
): CapRateStart & { family: CapRateFamily } {
  const start = capRateStart(ticker, subtype, context);
  const family = capRateFamilyOf(ticker, start.peers, context, ownImplied);
  return { ...start, note: `${start.note} ${family.note}`, family };
}

function capRateStart(ticker: string, subtype: ReitSubtype, context: KindContext): CapRateStart {
  const type = SUBTYPES[subtype];
  const all = peerCapRates(ticker, context);
  const inBand = (peer: CapRatePeer) => peer.capRate >= CAP_RATE_FLOOR && peer.capRate <= CAP_RATE_CAP;
  const list = (peers: CapRatePeer[]) => peers.map((peer) => `${peer.ticker} ${pct(peer.capRate, 2)}`).join(", ");
  const sameAll = all.filter((peer) => peer.subtype === subtype);
  const outside = sameAll.filter((peer) => !inBand(peer));
  const leftOut = outside.length ? ` ${list(outside)} left out: outside ${pct(CAP_RATE_FLOOR, 0)} to ${pct(CAP_RATE_CAP, 0)}.` : "";
  const same = sameAll.filter(inBand);
  const label = type.label.toLowerCase();
  const peerMedian = (peers: CapRatePeer[]) => median(peers.map((peer) => peer.capRate))!;

  // Health care: like segments first, where the 10-Ks state segment NOI.
  const scenarios: CapRateScenario[] = [];
  const contrast = (label: string, peers: CapRatePeer[]) => {
    if (peers.length) scenarios.push({ label, tickers: peers.map((p) => p.ticker), capRate: peerMedian(peers) });
  };
  let segmentNote = "";
  const own = HEALTH_CARE_SEGMENTS[ticker.toUpperCase()];
  if (subtype === "healthCare") {
    const stated = same.filter((peer) => HEALTH_CARE_SEGMENTS[peer.ticker.toUpperCase()]);
    if (own) {
      const like = stated.filter((peer) => HEALTH_CARE_SEGMENTS[peer.ticker.toUpperCase()]!.lead === own.lead);
      const named = [ticker.toUpperCase(), ...stated.map((peer) => peer.ticker.toUpperCase())].map((t) => `${t} ${HEALTH_CARE_SEGMENTS[t]!.label} (${HEALTH_CARE_SEGMENTS[t]!.accession})`).join("; ");
      if (like.length >= MIN_CAP_RATE_PEERS) {
        const capRate = peerMedian(like);
        return { capRate, basis: "segment", peers: like, note: `The median cap rate ${like.length} health care peers led by the same segment imply on their in-place NOI (${list(like)}): ${pct(capRate, 2)}. Segment NOI as the 10-Ks state it: ${named}.${leftOut}` };
      }
      if (like.length < same.length) contrast("Same lead segment", like);
      segmentNote = ` Health care is split by the segment each 10-K's NOI leads with (${named}), but fewer than ${MIN_CAP_RATE_PEERS} peers share ${ticker.toUpperCase()}'s (${like.length}), so the rest of health care is taken with them.`;
    } else {
      segmentNote = " The 10-K states no NOI by segment, so health care is one group.";
    }
  }

  if (same.length >= MIN_CAP_RATE_PEERS) {
    const capRate = peerMedian(same);
    return { capRate, basis: "sameType", peers: same, note: `The median cap rate ${same.length} ${label} peers' prices imply on their in-place NOI (${list(same)}): ${pct(capRate, 2)}.${segmentNote}${leftOut}` };
  }
  const nearest = NEAREST_TYPE[subtype];
  const near = nearest ? all.filter((peer) => peer.subtype === nearest && inBand(peer)) : [];
  contrast("Same property type", same);
  const mixed = nearest && near.length > 0 && same.length + near.length >= MIN_CAP_RATE_PEERS;
  if (mixed) contrast("Mixed property types", [...same, ...near]);
  const comparison = mixed
    ? ` The ${SUBTYPES[nearest!].label.toLowerCase()} group (${list(near)}) is shown only as a mixed-property sensitivity.`
    : "";
  return {
    capRate: type.capRate,
    basis: "convention",
    peers: same,
    ...(scenarios.length ? { scenarios } : {}),
    note: `Low confidence. Fewer than ${MIN_CAP_RATE_PEERS} ${label} peers have a usable implied cap rate${same.length ? ` (${list(same)})` : ""}. The starting rate uses the property type’s conventional ${pct(type.capRate, 2)} assumption.${comparison}${segmentNote}${leftOut}`,
  };
}

export function reitDefaults(company: CompanyFinancials, quote: MarketQuote | null, context: KindContext): KindDefaults<ReitSettings> {
  void quote;
  const ticker = company.identity.ticker;
  const subtype = reitSubtype(ticker, context.group);
  const type = SUBTYPES[subtype];
  const read = readReit(company);
  const notes: string[] = [];
  const fieldNotes: Record<string, string> = {};

  // Cap rate: the peers' median implied cap rate on in-place NOI, by property type (capRateDefault).
  const start = capRateDefault(ticker, subtype, context, reitPeerFigures(company, quote && finite(quote.price) ? quote.price : null).impliedCapRate ?? null);
  const capRate = start.capRate;
  fieldNotes.capRate = start.note;

  const trailingNoi = trailingOf(read).noiGrowth;
  // A leased-property REIT whose NOI is falling fast starts from its own last year, not the type's long-run growth;
  // timber, whose NOI follows commodity prices, keeps the type's default.
  const commodity = COMMODITY_NOI.includes(subtype);
  const shrinking = !commodity && trailingNoi !== null && trailingNoi < SHRINKING_NOI;
  const growth = shrinking ? trailingNoi : type.noiGrowth;
  fieldNotes.noiGrowth = `${
    shrinking
      ? `The last year's NOI growth, ${pct(trailingNoi)} (acquisitions and sales included): below ${pct(SHRINKING_NOI, 0)}, so it stands in for the ${type.label.toLowerCase()} type's long-run ${pct(type.noiGrowth)}, which a REIT whose NOI is falling this fast is not earning`
      : commodity && trailingNoi !== null && trailingNoi < SHRINKING_NOI
        ? `The ${type.label.toLowerCase()} type's long-run growth, ${pct(type.noiGrowth)}. The last year's NOI growth, ${pct(trailingNoi)}, is below ${pct(SHRINKING_NOI, 0)}, but the falling-NOI rule is for leased property: ${type.label.toLowerCase()}'s NOI follows wood and log prices, so one year's fall is the cycle, not a trend`
        : `The ${type.label.toLowerCase()} type's long-run same-store NOI growth, ${pct(type.noiGrowth)}, not the last year's${trailingNoi !== null ? ` (${pct(trailingNoi)}, acquisitions and sales included)` : ""}`
  }. The NAV capitalises in-place NOI, the basis the peers' implied cap rates are on; this growth sets the Cap rate tab's rows (NAV with in-place NOI a year's growth higher and lower) and the dividend discount's FFO growth.`;
  fieldNotes.recurringCapexShare = finite(read.figures.recurringCapex)
    ? "Recurring capital expenditure is filed, so the filed figure is used and this share is not."
    : `No filing tags recurring capital expenditure: ${pct(type.recurringCapexShare, 0)} of NOI, the default for its property type (${type.label.toLowerCase()}). AFFO is approximate.`;

  const beta = context.reference.peerBeta ?? MARKET_BETA;
  const coe = capm(context.reference.riskFreeRate, beta, context.reference.equityRiskPremium);
  const rawCoe = context.reference.riskFreeRate + beta * context.reference.equityRiskPremium;
  fieldNotes.costOfEquity = `CAPM: risk-free ${pct(context.reference.riskFreeRate, 2)} + beta ${beta.toFixed(2)} × equity risk premium ${pct(context.reference.equityRiskPremium, 2)} = ${pct(rawCoe, 2)}${
    coe.bound === "floor"
      ? `. The ${pct(COST_OF_EQUITY_FLOOR, 0)} floor binds: ${pct(COST_OF_EQUITY_FLOOR, 0)} is used, ${Math.round((COST_OF_EQUITY_FLOOR - rawCoe) * 10000)} basis points above CAPM`
      : coe.bound === "cap"
        ? `. The ${pct(COST_OF_EQUITY_CAP, 0)} cap binds: ${pct(COST_OF_EQUITY_CAP, 0)} is used`
        : `, above the ${pct(COST_OF_EQUITY_FLOOR, 0)} floor, which does not bind`
  }. ${context.reference.peerBeta === null ? "Fewer than three peers have a measured beta: the market's 1.0 stands in." : `${context.reference.peerBetaBasis}.`}`;
  fieldNotes.dividendGrowth = `FFO grows with NOI (${pct(growth)}${shrinking ? ", the last year's" : ""}) through the ${FORECAST_YEARS} forecast years at today's payout and leverage, then at ${pct(TERMINAL_GROWTH)}.`;

  // Payout: today's dividends over FFO per share and unit, held.
  const probe = valueReit({
    figures: read.figures,
    trailing: trailingOf(read),
    maturities: read.ladder.input,
    price: null,
    assumptions: { capRate, noiGrowth: growth, recurringCapexShare: type.recurringCapexShare, costOfEquity: coe.value, dividendGrowth: growth, forecastYears: FORECAST_YEARS, terminalGrowth: TERMINAL_GROWTH, payoutRatio: null },
    peers: [],
    deals: [],
    ffoPerShare: value(read.reported.ffoPerShare),
  });
  const payoutRatio = probe.payout.today;
  fieldNotes.payoutRatio =
    payoutRatio !== null
      ? `Today's dividends per share over FFO per share and unit${probe.perShare.ffoBasis === "reported" ? " as reported" : ""}: ${pct(payoutRatio)}, held.`
      : "No dividend per share is filed, so the dividend discount has nothing to discount.";

  notes.push(
    type.lead === "nav"
      ? `Valued on net asset value: in-place NOI at a cap rate (the basis the peers' implied cap rates are on), plus development, cash and other assets at book, less debt, other liabilities, preferred and other noncontrolling interests, per share and operating partnership unit. ${type.note}`
      : `Led by EV/EBITDA against peers (P/AFFO where too few peers have an EV/EBITDA), with net asset value beside. ${type.note}`,
  );
  if (read.period) notes.push(`Figures are the ${read.period.isLtm ? "last twelve months'" : "last fiscal year's"} (${read.period.label}); balances are at ${read.period.date}.`);
  if (navApplies(subtype)) notes.push(read.navNoi.note, read.navNoi.ga.note);
  if (read.baseOnly) notes.push("No REIT lines are saved for this company yet: FFO is approximated from net income and all depreciation, and NAV needs NOI, which only the REIT lines give.");
  notes.push(reportedFfoNote(read), reportedAffoNote(read));
  notes.push(
    "Our FFO is derived from the consolidated lines on the Nareit definition (net income to common + real estate depreciation − gains on sale + impairments + the units' share). It leaves out the REIT's share of its joint ventures' depreciation, which no line tags, so a REIT with large joint ventures reports more FFO than this.",
  );
  notes.push(depreciationNote(company, read));
  const item = read.sources.oneOffCharges;
  const several = item?.source.kind === "derived" && item.source.formula.startsWith("One-off items the filings state:");
  if (item && several && item.source.kind === "derived") {
    notes.push(
      `The ${read.period?.label ?? "period"} figures hold one-off items the filing states, each taken out of EBITDA and our FFO and AFFO whichever way it goes (a charge added back, a gain taken off): ${item.source.formula.slice(item.source.formula.indexOf(":") + 2)}; ${money(Math.abs(item.value))} ${item.value < 0 ? "taken off" : "added back"} in all.${read.reported.oneOff ? "" : ` The reported FFO a share P/FFO uses is fiscal ${read.reported.entry?.fiscalYear ?? "last year"}'s, which does not hold them.`}`,
    );
  } else if (item && item.value !== 0) {
    const gain = item.value < 0;
    const label = item.source.kind === "derived" ? item.source.formula.split(":")[0] : item.source.kind === "document" ? item.source.label : "a one-off item";
    notes.push(
      `The ${read.period?.label ?? "period"} figures hold a one-off ${gain ? "gain" : "charge"} the filing states: ${label}, ${money(Math.abs(item.value))}. It is ${gain ? "taken out of" : "added back to"} EBITDA and our FFO and AFFO, as any stated one-off is, whichever way it goes.${read.reported.oneOff ? "" : ` The reported FFO a share P/FFO uses is fiscal ${read.reported.entry?.fiscalYear ?? "last year"}'s, which does not hold it.`}`,
    );
  }
  const outsideNoi = incomeOutsideNoiNote(company, read);
  if (outsideNoi) notes.push(outsideNoi);
  if (!finite(read.figures.recurringCapex)) notes.push(`AFFO is approximate: recurring capital expenditure is ${pct(type.recurringCapexShare, 0)} of NOI, not a filed figure.`);
  const dividends = read.sources.dividendsPerShare?.source;
  const specials = read.specialDividends;
  if (dividends?.kind === "derived" && dividends.formula.startsWith("Dividends declared a share, the four quarters")) {
    const quarters = /\((Q.+?)\):/.exec(dividends.formula)?.[1] ?? "four quarters";
    notes.push(
      specials
        ? `The twelve months' dividends a share are the four quarters' declared figures as tagged, added up: ${quarters}, ${perShare(specials.withSpecials)}. No figure for the twelve months is tagged.`
        : `The twelve months' dividends a share, ${perShare(read.figures.dividendsPerShare)}, are the four quarters' declared figures as tagged, added up: ${quarters}. No figure for the twelve months is tagged; the yield and payouts are on this one.`,
    );
  }
  if (specials) {
    const each = specials.entries.map(
      (entry) => `${perShare(entry.value)} ${specials.basis === "paid" ? `paid ${entry.paid}` : `declared for the quarter to ${entry.periodEnd}`} ("${entry.quotes[0]!.words}", ${entry.form} ${entry.accession})`,
    );
    notes.push(
      `The filings declare ${specials.entries.length === 1 ? "a special dividend" : "special dividends"} in the twelve months: ${each.join("; ")}. ${specials.entries.length === 1 ? "It is" : "They are"} taken out, as any special, supplemental or one-time dividend a filing states is: the dividends a share are ${perShare(read.figures.dividendsPerShare)}, the regular dividend, not ${perShare(specials.withSpecials)}, and the yield, the payouts and the dividend discount are on that.`,
    );
  }
  const leftOut = mergerPeersNote(ticker, context);
  if (leftOut) notes.push(leftOut);
  if (Object.keys(context.reference.peerFigures).length === 0) notes.push("No peer figures are saved yet: the comparables bars are not drawn and the cap rate starts from the property type's starting point.");

  return {
    settings: {
      subtype,
      lead: type.lead,
      capRate,
      noiGrowth: growth,
      recurringCapexShare: type.recurringCapexShare,
      costOfEquity: coe.value,
      dividendGrowth: growth,
      forecastYears: FORECAST_YEARS,
      terminalGrowth: TERMINAL_GROWTH,
      payoutRatio,
    },
    notes,
    fieldNotes,
  };
}

/**
 * REITs that earn material income besides rent, named from their 10-Ks' revenue lines: the NAV capitalises NOI from
 * rent alone, so that income is neither valued nor a claim. EV/EBITDA and P/FFO carry it.
 */
export const INCOME_OUTSIDE_NOI: Record<string, string> = {
  EXR: 'tenant reinsurance and management fees (the 10-K\'s revenue table: "Tenant reinsurance", "Management fees and other income")',
  PLD: 'strategic capital fees and promotes from its co-investment ventures, and development management (the 10-K\'s segment note: "Strategic Capital Revenues", "Development Management and Other Revenues")',
};

/** Revenue besides rent over the period the NOI is on, and how far EBITDA sits above NOI less G&A: both derived. */
export function incomeOutsideNoi(company: CompanyFinancials, figures: ReitFigures, period: ReitPeriod | null): { words: string; revenue: number; outside: number; gap: number | null } | null {
  const words = INCOME_OUTSIDE_NOI[company.identity.ticker.toUpperCase()];
  if (!words || !period) return null;
  const income = period.isLtm ? company.ltm.incomeStatement : sameDate(company.annual.incomeStatements, period.date);
  const revenue = value(income?.revenue);
  if (revenue === null || !finite(figures.rentalRevenue)) return null;
  const gap = finite(figures.ebitda) && finite(figures.noi) ? figures.ebitda - (figures.noi - (figures.generalAndAdministrative ?? 0)) : null;
  return { words, revenue, outside: revenue - figures.rentalRevenue, gap };
}

function incomeOutsideNoiNote(company: CompanyFinancials, read: ReitRead): string | null {
  const outside = incomeOutsideNoi(company, read.figures, read.period);
  if (!outside) return null;
  const gap = outside.gap !== null ? `; EBITDA is ${money(outside.gap)} above NOI less general and administrative (EBITDA − (NOI − G&A), derived), largely for it` : "";
  return `Income outside NOI is not in the NAV: ${company.identity.ticker}'s revenue besides rent, ${outside.words}, was ${money(outside.outside)} over the ${read.period!.label} (total revenue ${money(outside.revenue)} − rental revenue ${money(read.figures.rentalRevenue)}, derived)${gap}. The NAV capitalises NOI from rent alone, so it neither values that income nor the business that earns it, and would be higher if it did; EV/EBITDA and P/FFO carry it.`;
}

/** Which FFO per share P/FFO, the payout and the dividend discount use, and the derived figure beside it. */
function reportedAffoNote(read: ReitRead): string {
  const { entry, perShare: reported } = read.reportedAffo;
  if (!reported || !entry) {
    return `${entry?.note ?? "No AFFO is read from a filing for this REIT."} Ours is FFO less straight-line rent and recurring capital expenditure (a share of NOI where none is tagged), approximate.`;
  }
  const how = entry.basis === "reported" ? `${entry.label}, as printed; ${entry.accession}` : `${entry.label} over the diluted count its FFO is divided by; ${entry.accession}`;
  return `P/AFFO and the payout to AFFO use AFFO per share as the ${entry.form === "10-K" ? "10-K" : `fourth-quarter earnings release (${entry.form}, Exhibit 99.1)`} reports it for fiscal ${entry.fiscalYear}: ${perShare(reported.value)} (${how}). ${entry.note} Ours, FFO less straight-line rent and recurring capital expenditure, stays beside it: each REIT defines AFFO its own way.`;
}

function reportedFfoNote(read: ReitRead): string {
  const { entry, ffoPerShare, derivedPerShare, reason } = read.reported;
  const reported = value(ffoPerShare);
  if (reported === null) return `P/FFO, the payout and the FFO dividend discount use our derived FFO per share and unit: ${reason ?? "the filing gives no FFO per share."}`;
  const how = entry?.basis === "computed" ? `its FFO over the diluted share-and-unit count it prints, as it prints no figure a share; ${entry.accession}` : entry ? `as printed; ${entry.accession}` : "as tagged";
  const gap = derivedPerShare !== null ? ` Ours for the same year is ${perShare(derivedPerShare)} (${derivedPerShare >= reported ? "+" : ""}${pct((derivedPerShare - reported) / reported)}).` : "";
  const year = entry ? `fiscal ${entry.fiscalYear}` : "the last fiscal year";
  const oneOff = read.reported.oneOff;
  if (oneOff) {
    const charge = oneOff.charge.source.kind === "document" ? oneOff.charge.source.label : "a one-off charge";
    return `P/FFO, the payout and the FFO dividend discount use FFO per share as the 10-K reports it for ${year}, with a one-off charge it states added back: ${perShare(reported)}. The 10-K prints ${perShare(oneOff.printed.value)} (${entry?.accession ?? "as tagged"}), Nareit FFO with ${money(oneOff.charge.value)} of ${charge.charAt(0).toLowerCase()}${charge.slice(1)} in it; the charge is non-cash and does not recur at that size, so our FFO, EBITDA and general and administrative add it back too, for any period that holds it.${gap} It is the year's figure, not rolled to the last twelve months.`;
  }
  return `P/FFO, the payout and the FFO dividend discount use FFO per share as the 10-K reports it for ${year}: ${perShare(reported)} (${how}).${gap} It is the year's figure, not rolled to the last twelve months: every REIT here has a December year end, so peers are on the same twelve months, the figure stays the filing's own, and scaling it by our derived figure would carry that figure's gaps (joint ventures, impairments) into it.`;
}

/**
 * The sources panel's view of the reported FFO per share: a figure read from the 10-K's words names that 10-K (its
 * main document and accession), not an uploaded report; a computed one shows its formula.
 */
export function filingTextSource(company: CompanyFinancials, value: SourcedValue | null, filing: { url: string | null; accession: string | null } | null, missing: string): FigureSource {
  const shown = figureSource(company, value, missing);
  return shown.kind === "document" && filing?.url ? { ...shown, fileName: `${filing.url.split("/").at(-1)} (SEC EDGAR, ${filing.accession})` } : shown;
}

export const reportedFfoSource = (company: CompanyFinancials, reported: ReitResults["reportedFfo"]): FigureSource =>
  filingTextSource(company, reported.source, reported, reported.reason ?? "The filing gives no FFO per share.");

// ── Valuation ────────────────────────────────────────────────────────────────

export interface ReitHeadline {
  perShare: number | null;
  method: string;
  low: number | null;
  high: number | null;
  /** Why the method the settings name could not lead, where it could not. */
  fellBack: string | null;
}

/**
 * Pro forma rental revenue a filing states for the quarter an acquisition closed in (ASC 805: as if the companies had
 * been one from the start of the comparative year). Shown beside the reported quarter as a reference; never applied.
 */
export const PRO_FORMA_QUARTER: Record<string, { quarterEnd: string; value: number; words: string; accession: string; url: string }> = {
  VMRK: {
    quarterEnd: "2026-09-30",
    value: 1_588_012_000,
    words: "Rental income $ 1,588,012 $ 1,547,200 $ 4,697,221 $ 4,579,395",
    accession: "0001193125-26-453735",
    url: "https://www.sec.gov/Archives/edgar/data/906107/000119312526453735/vmrk-20260930.htm",
  },
};

/** An acquisition closed inside the twelve months the figures are on: the combined company is in them only from that day. */
export interface MergerInPeriod {
  closed: string;
  periodEnd: string;
  /** Days of the combined company in the period, the closing day included. */
  days: number;
  /** The quarter's reported rental revenue against the filing's pro forma, where it states one (a reference). */
  proForma: { quarterEnd: string; reported: number | null; stated: SourcedValue } | null;
}

export interface ReitResults {
  ticker: string;
  subtype: ReitSubtype;
  subtypeLabel: string;
  settings: ReitSettings;
  price: number | null;
  period: ReitPeriod | null;
  figures: ReitFigures;
  sources: ReitSources;
  /** The debt maturity ladder, with each rung's source and the filing it is from. */
  ladder: ReitLadder;
  /** Why a REIT's debt ladder is left empty, where its filing gives a reason. */
  ladderGap: string | null;
  /** An acquisition closed inside the period, where there is one: the figures hold the combined company only from it. */
  merger?: MergerInPeriod;
  valuation: ReitValuation;
  /** The dividend discount at the cost of equity a point higher (low) and lower (high). */
  dividendDiscountRange: { low: number | null; high: number | null };
  /**
   * FFO as the company's 10-K reports it for its last fiscal year, and ours for that year against it (the gap is ours
   * less the reported). P/FFO, the payout and the dividend discount use the reported figure where there is one.
   */
  /** AFFO as the company reports it, which P/AFFO and the payout to AFFO use; ours (derived, approximate) stays beside it. */
  reportedAffo: {
    perShare: number | null;
    source: SourcedValue | null;
    basis: ReportedAffo["basis"] | null;
    fiscalYear: number | null;
    accession: string | null;
    url: string | null;
    label: string | null;
    note: string;
    /** Ours over the period the valuation reads. */
    oursPerShare: number | null;
  };
  reportedFfo: {
    ffo: number | null;
    perShare: number | null;
    /** The reported figure a share with its source: the filing's words, or printed FFO ÷ the printed count. */
    source: SourcedValue | null;
    basis: ReportedFfo["basis"] | null;
    fiscalYear: number | null;
    accession: string | null;
    /** The 10-K's main document, where the figure is read from its words. */
    url: string | null;
    /** Why no reported figure is used, where none is. */
    reason: string | null;
    /** Ours, derived for the same fiscal year. */
    oursPerShare: number | null;
    /** Ours, derived over the period the valuation reads (the last twelve months where given). */
    oursPeriodPerShare: number | null;
    gapPerShare: number | null;
    /** The gap as a share of the reported figure. */
    gapShare: number | null;
    /** Where the year holds a one-off charge the 10-K states: the figure as printed, with the charge in it, and the charge. */
    oneOff: { printedPerShare: number; printed: SourcedValue; charge: SourcedValue } | null;
  };
  baseOnly: boolean;
  /** Where the starting cap rate came from, and beside it the family's median with the company in and its own (not used). */
  capRateStart: {
    capRate: number;
    basis: CapRateStart["basis"];
    family: CapRateFamily;
    scenarios?: (CapRateScenario & { perShare: number | null })[];
  };
  /** The NOI the NAV capitalises and the implied cap rate is on: the twelve months', or the latest quarter's run rate. */
  navNoi: NavNoi;
  /** Which peers EV/EBITDA is taken against, and why. */
  evToEbitdaPeers: EvToEbitdaPeers;
  headline: ReitHeadline;
}

/** Same basis as each saved peer. Never capitalise NOI at peer rates and
 * then apply a second peer discount to the result. */
export function peerBasisNav(results: ReitResults): number | null {
  const { navNoi, valuation, subtype } = results;
  return netAssetValue(navNoi.value, valuation.claims, SUBTYPES[subtype].capRate, 0, navNoi.ga.value ?? 0).perShare;
}

export const METHOD_LABEL = {
  nav: "Net asset value",
  evToEbitda: "EV/EBITDA against peers",
  priceToAffo: "P/AFFO against peers",
  priceToFfo: "P/FFO against peers",
  dividendDiscount: "FFO dividend discount",
} as const;

/** The first page's word or two for the method that leads: "NAV", "EV/EBITDA", "P/AFFO", "P/FFO", "Dividend discount". */
const SHORT_LABEL: Record<keyof typeof METHOD_LABEL, string> = { nav: "NAV", evToEbitda: "EV/EBITDA", priceToAffo: "P/AFFO", priceToFfo: "P/FFO", dividendDiscount: "Dividend discount" };
export const reitShortMethod = (method: string): string | undefined =>
  (Object.keys(METHOD_LABEL) as (keyof typeof METHOD_LABEL)[]).map((k) => (method.startsWith(METHOD_LABEL[k]) ? SHORT_LABEL[k] : undefined)).find(Boolean);

/** Why a REIT's debt maturity ladder is empty, read from its 10-K: no schedule of all its debt is tagged or stated. */
const LADDER_GAP: Record<string, string> = {
  BXP: "BXP's 10-K schedules by year only its mortgage notes' principal (\"Total aggregate principal payments 4,298,063\", in thousands), not its unsecured senior notes, term loan, revolving facility or commercial paper, which it lists one by one with their dates; with no schedule of all its debt tagged or stated, no ladder is shown (10-K, 0001037540-26-000006)",
  VMRK: "Vivmark's 10-Q for September 2026 schedules its debt by year only in an untagged table in its MD&A (\"Total indebtedness - excluding Credit Facility and Commercial Paper $ 16,535,912\", in thousands, its 2026 rung the three months left in the year), and neither it nor AvalonBay's 10-K for 2025, the history before the merger, tags a ladder; no ladder is shown until a filing tags one (10-Q, 0001193125-26-453735)",
};

/** The peers EV/EBITDA is taken against: the same property type's where at least MIN_PEERS have one, else all. */
export interface EvToEbitdaPeers {
  basis: "sameType" | "all";
  peers: { ticker: string; figures: Record<string, number | null> }[];
  /** The same type's EV/EBITDA, each peer's, shown beside the median wherever it is too few to take alone. */
  sameType: { ticker: string; evToEbitda: number }[];
  /** The whole set's EV/EBITDA range. */
  all: { low: number; high: number; count: number } | null;
  note: string;
}

export function evToEbitdaPeersOf(ticker: string, subtype: ReitSubtype, peers: { ticker: string; figures: Record<string, number | null> }[]): EvToEbitdaPeers {
  const has = (peer: { figures: Record<string, number | null> }) => finite(peer.figures.evToEbitda) && peer.figures.evToEbitda! > 0;
  const withOne = peers.filter(has);
  const same = withOne.filter((peer) => reitSubtype(peer.ticker, universeEntry(peer.ticker)?.group ?? null) === subtype);
  const sameType = same.map((peer) => ({ ticker: peer.ticker, evToEbitda: peer.figures.evToEbitda! }));
  const values = withOne.map((peer) => peer.figures.evToEbitda!);
  const all = values.length ? { low: Math.min(...values), high: Math.max(...values), count: values.length } : null;
  const label = SUBTYPES[subtype].label.toLowerCase();
  const listed = sameType.map((peer) => `${peer.ticker} ${peer.evToEbitda.toFixed(1)}x`).join(", ");
  if (same.length >= MIN_PEERS) {
    return { basis: "sameType", peers: same, sameType, all, note: `EV/EBITDA is taken against the ${same.length} ${label} peers (${listed}), not the whole set.` };
  }
  return {
    basis: "all",
    peers,
    sameType,
    all,
    note: `Fewer than ${MIN_PEERS} ${label} peers have an EV/EBITDA (${listed || "none"}), so it is taken against all ${all?.count ?? 0} peers${all ? `, ${all.low.toFixed(1)}x to ${all.high.toFixed(1)}x` : ""}; the same type's figures are shown beside.`,
  };
}

/** The acquisition closed inside the period's twelve months, with the filing's pro forma quarter where it states one. */
function mergerInPeriodOf(company: CompanyFinancials, read: ReitRead): MergerInPeriod | null {
  const end = read.period?.isLtm ? read.period.date : null;
  const closed = acquisitionClosedIn(company, end);
  if (!closed || !end) return null;
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${closed}T00:00:00Z`)) / 86_400_000) + 1;
  const stated = PRO_FORMA_QUARTER[company.identity.ticker.toUpperCase()];
  const quarter = stated ? (sectorOf(company.sector, "reit")?.quarterly.find((statement) => statement.date === stated.quarterEnd) ?? null) : null;
  return {
    closed,
    periodEnd: end,
    days,
    proForma: stated
      ? {
          quarterEnd: stated.quarterEnd,
          reported: value(quarter?.rentalRevenue ?? null),
          stated: { value: stated.value, source: { kind: "document", location: `10-Q for the quarter to ${stated.quarterEnd} (${stated.accession})`, label: "Pro forma rental income, the merger as of the start of the comparative year", quote: stated.words } },
        }
      : null,
  };
}

export function evaluateReit(company: CompanyFinancials, quote: MarketQuote | null, settings: ReitSettings, context: KindContext): ReitResults {
  const ticker = company.identity.ticker;
  const read = readReit(company);
  const merger = mergerInPeriodOf(company, read);
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const peers = pooledPeers(ticker, context).map((peer) => ({ ticker: peer.ticker, figures: peer.figures }));
  const deals = (context.deals ?? []).filter((deal) => deal.kind === "reit").map((deal) => deal.multiples);
  const evPeers = evToEbitdaPeersOf(ticker, settings.subtype, peers);
  // Where the cap rate in use came from, for the headline's words.
  const start = capRateDefault(ticker, settings.subtype, context, reitPeerFigures(company, price).impliedCapRate ?? null);
  const { subtype, lead, ...assumptions } = settings;
  void subtype;
  void lead;
  const valuation = valueReit({
    figures: read.figures,
    trailing: trailingOf(read),
    maturities: read.ladder.input,
    price,
    assumptions,
    peerNavCapRate: SUBTYPES[settings.subtype].capRate,
    peers,
    deals,
    ffoPerShare: value(read.reported.ffoPerShare),
    navNoi: read.navNoi.value,
    navGa: read.navNoi.ga.value,
    affoPerShare: value(read.reportedAffo.perShare),
    evToEbitdaPeers: evPeers.peers,
  });
  const ddmAt = (costOfEquity: number) =>
    dividendDiscount({
      ffoPerShare: valuation.perShare.ffo,
      payoutRatio: valuation.payout.used,
      growth: settings.dividendGrowth,
      years: settings.forecastYears,
      terminalGrowth: settings.terminalGrowth,
      costOfEquity,
    }).perShare;
  const reportedPerShare = value(read.reported.ffoPerShare);
  return {
    ticker,
    subtype: settings.subtype,
    subtypeLabel: SUBTYPES[settings.subtype].label,
    settings,
    price,
    period: read.period,
    figures: read.figures,
    sources: read.sources,
    ladder: read.ladder,
    ladderGap: LADDER_GAP[ticker.toUpperCase()] ?? null,
    ...(merger ? { merger } : {}),
    valuation,
    dividendDiscountRange: { low: ddmAt(settings.costOfEquity + DDM_RANGE_STEP), high: ddmAt(settings.costOfEquity - DDM_RANGE_STEP) },
    reportedAffo: {
      perShare: value(read.reportedAffo.perShare),
      source: read.reportedAffo.perShare,
      basis: read.reportedAffo.entry?.basis ?? null,
      fiscalYear: read.reportedAffo.entry?.fiscalYear ?? null,
      accession: read.reportedAffo.entry?.accession ?? null,
      url: read.reportedAffo.entry?.url ?? null,
      label: read.reportedAffo.entry?.label ?? null,
      note: read.reportedAffo.entry?.note ?? "No AFFO is read from a filing for this REIT: P/AFFO is on our derived AFFO.",
      oursPerShare: valuation.perShare.affoDerived,
    },
    reportedFfo: {
      ffo: value(read.reported.ffo),
      perShare: reportedPerShare,
      source: read.reported.ffoPerShare,
      basis: read.reported.entry?.basis ?? (reportedPerShare !== null ? "reported" : null),
      fiscalYear: read.reported.entry?.fiscalYear ?? null,
      accession: read.reported.entry?.accession ?? null,
      url: read.reported.entry?.url ?? null,
      reason: read.reported.reason,
      oursPerShare: read.reported.derivedPerShare,
      oursPeriodPerShare: valuation.perShare.ffoDerived,
      gapPerShare: reportedPerShare !== null && read.reported.derivedPerShare !== null ? read.reported.derivedPerShare - reportedPerShare : null,
      gapShare: reportedPerShare !== null && read.reported.derivedPerShare !== null ? (read.reported.derivedPerShare - reportedPerShare) / reportedPerShare : null,
      oneOff: read.reported.oneOff ? { printedPerShare: read.reported.oneOff.printed.value, printed: read.reported.oneOff.printed, charge: read.reported.oneOff.charge } : null,
    },
    baseOnly: read.baseOnly,
    capRateStart: {
      capRate: start.capRate,
      basis: start.basis,
      family: start.family,
      ...(start.scenarios ? { scenarios: start.scenarios.map((scenario) => ({
        ...scenario,
        perShare: netAssetValue(read.navNoi.value, valuation.claims, scenario.capRate, 0, read.navNoi.ga.value ?? 0).perShare,
      })) } : {}),
    },
    navNoi: read.navNoi,
    evToEbitdaPeers: evPeers,
    headline: headlineOf(settings, valuation, {
      capRateFrom: Math.abs(settings.capRate - start.capRate) < 1e-12 ? start.basis : "set",
      evSameType: evPeers.sameType.length,
    }),
  };
}

/** Whether a headline's method is net asset value, whatever basis its words name. */
export const isNavMethod = (method: string): boolean => method.startsWith(METHOD_LABEL.nav);

/**
 * The words NAV leads with: what the cap rate is, so the headline does not read as an appraisal. The default cap rate
 * is the peers' implied one (relative value), or the property type's convention where too few peers give one.
 */
const NAV_BASIS: Record<CapRateStart["basis"] | "set", string> = {
  sameType: "at peers' implied cap rates (relative value, not a private-market appraisal)",
  segment: "at peers' implied cap rates (relative value, not a private-market appraisal)",
  convention: "at the property type's conventional cap rate (not a private-market appraisal)",
  set: "at the cap rate set (not a private-market appraisal)",
};

function headlineOf(
  settings: ReitSettings,
  valuation: ReitValuation,
  basis: { capRateFrom: keyof typeof NAV_BASIS; evSameType: number } = { capRateFrom: "set", evSameType: 1 },
): ReitHeadline {
  const navApplies = SUBTYPES[settings.subtype].navApplies;
  const nav = navApplies ? valuation.nav.perShare : null;
  const fromRange = (range: PeerRange, method: string, fellBack: string | null): ReitHeadline => ({ perShare: range.mid, method, low: range.low, high: range.high, fellBack });
  const fromNav = (fellBack: string | null): ReitHeadline => ({
    perShare: nav,
    method: `${METHOD_LABEL.nav} ${NAV_BASIS[basis.capRateFrom]}`,
    low: valuation.navRange.low,
    high: valuation.navRange.high,
    fellBack,
  });
  // Timber, which NAV cannot back, with no peer of its type in the index: EV/EBITDA against other REITs is indicative.
  const indicative = !navApplies && basis.evSameType === 0 ? ` (indicative: no ${SUBTYPES[settings.subtype].label.toLowerCase()} peer in the index)` : "";
  if (settings.lead === "evToEbitda") {
    if (valuation.comps.evToEbitda) return fromRange(valuation.comps.evToEbitda, `${METHOD_LABEL.evToEbitda}${indicative}`, null);
    if (valuation.comps.priceToAffo) return fromRange(valuation.comps.priceToAffo, METHOD_LABEL.priceToAffo, "Too few peers have an EV/EBITDA: P/AFFO against peers leads.");
    if (finite(nav)) return fromNav("Too few peers have an EV/EBITDA or a P/AFFO: net asset value leads.");
  } else if (finite(nav)) {
    return fromNav(null);
  }
  // NAV cannot be had (or does not apply): the peers' P/FFO, else the dividend discount.
  const why = !navApplies
    ? `Too few peers have an EV/EBITDA or a P/AFFO, and net asset value on NOI is not meaningful for ${SUBTYPES[settings.subtype].label.toLowerCase()}.`
    : (valuation.nav.reason ?? "Net asset value cannot be found.");
  if (valuation.comps.priceToFfo) return fromRange(valuation.comps.priceToFfo, METHOD_LABEL.priceToFfo, `${why} P/FFO against peers leads.`);
  const ddm = valuation.dividendDiscount.perShare;
  if (finite(ddm)) return { perShare: ddm, method: METHOD_LABEL.dividendDiscount, low: null, high: null, fellBack: `${why} The FFO dividend discount leads.` };
  return { perShare: null, method: METHOD_LABEL.nav, low: null, high: null, fellBack: why };
}

// ── The football field ───────────────────────────────────────────────────────

const COMPS_BARS: { id: "evToEbitda" | "priceToFfo" | "priceToAffo" | "impliedCapRate" | "priceToNav"; label: string; of: string }[] = [
  { id: "evToEbitda", label: "EV / EBITDA", of: "peers" },
  { id: "priceToFfo", label: "P / FFO", of: "peers" },
  { id: "priceToAffo", label: "P / AFFO", of: "peers" },
  { id: "impliedCapRate", label: "Peers' implied cap rates", of: "peers' cap rates, NAV at each" },
  { id: "priceToNav", label: "P / NAV", of: "peers" },
];

function reitFootballRows(results: ReitResults, context: KindContext, quote: MarketQuote | null): ValuationRange[] {
  void context;
  const rows: ValuationRange[] = [];
  const ok = (low: number | null | undefined, high: number | null | undefined): boolean => finite(low) && finite(high) && high > 0;
  const { valuation, settings } = results;
  // Rows that value the properties at a cap rate on NOI: not drawn where NAV on NOI is not meaningful (timber).
  const navApplies = SUBTYPES[results.subtype].navApplies;
  if (quote && ok(quote.yearLow, quote.yearHigh)) {
    rows.push({ id: "market", method: "market", label: "52-week trading range", basis: "Low to high", low: quote.yearLow!, mid: null, high: quote.yearHigh! });
  }
  if (navApplies && finite(valuation.nav.perShare) && ok(valuation.navRange.low, valuation.navRange.high)) {
    rows.push({
      id: "nav",
      method: "dcf",
      label: "Net asset value",
      basis: `Cap rate ${pct(settings.capRate + NAV_RANGE_STEP, 2)} to ${pct(settings.capRate - NAV_RANGE_STEP, 2)} on in-place NOI`,
      low: valuation.navRange.low!,
      mid: valuation.nav.perShare,
      high: valuation.navRange.high!,
    });
  }
  const ddm = valuation.dividendDiscount.perShare;
  if (finite(ddm) && ok(results.dividendDiscountRange.low, results.dividendDiscountRange.high)) {
    rows.push({
      id: "dividendDiscount",
      method: "dcf",
      label: "FFO dividend discount",
      basis: `Cost of equity ${pct(settings.costOfEquity + DDM_RANGE_STEP)} to ${pct(settings.costOfEquity - DDM_RANGE_STEP)}`,
      low: results.dividendDiscountRange.low!,
      mid: ddm,
      high: results.dividendDiscountRange.high!,
    });
  }
  // Timber with no peer of its type in the index: the peers' multiples are other property types', so their bars are a
  // reference band, drawn hatched and left out of what the methods agree on, not a value to quote.
  const reference = !navApplies && results.evToEbitdaPeers.sameType.length === 0;
  const kind = SUBTYPES[results.subtype].label.toLowerCase();
  for (const bar of COMPS_BARS) {
    if (!navApplies && (bar.id === "impliedCapRate" || bar.id === "priceToNav")) continue;
    const range = valuation.comps[bar.id];
    if (range && ok(range.low, range.high)) {
      rows.push({
        id: bar.id,
        method: "comps",
        label: bar.label,
        basis: `Lower to upper quartile of ${range.statistics.count} ${bar.of}${reference ? `: a reference band, no ${kind} peer in the index` : ""}`,
        low: range.low,
        mid: range.mid,
        high: range.high,
        ...(reference ? { illustrative: true } : {}),
      });
    }
  }
  if (navApplies && valuation.precedents.capRate) {
    const r = valuation.precedents.capRate;
    rows.push({ id: "dealCapRate", method: "precedents", label: "Deal cap rates", basis: `Lower to upper quartile of ${r.statistics.count} REIT deals, NAV at each`, low: r.low, mid: r.mid, high: r.high });
  }
  if (valuation.precedents.priceToFfo) {
    const r = valuation.precedents.priceToFfo;
    rows.push({ id: "dealPriceToFfo", method: "precedents", label: "Deal P / FFO", basis: `Lower to upper quartile of ${r.statistics.count} REIT deals`, low: r.low, mid: r.mid, high: r.high });
  }
  return rows;
}

// ── Output checks ────────────────────────────────────────────────────────────

/** NAV (and the headline) outside this band of the price is reviewed: a cap rate, NOI or a claim is likely off. */
export const VALUE_TO_PRICE_RANGE = { low: 0.5, high: 2 } as const;
/** An implied cap rate outside this band says NOI, the debt or the share count is wrong. */
export const IMPLIED_CAP_RATE_RANGE = { low: 0.02, high: 0.12 } as const;

function reitOutputChecks(results: ReitResults, quote: MarketQuote | null): KindCheck[] {
  const checks: KindCheck[] = [];
  const { valuation, settings, figures } = results;
  const price = quote && finite(quote.price) && quote.price > 0 ? quote.price : null;
  const nav = valuation.nav.perShare;
  const implied = valuation.impliedCapRate;
  const inBand = (ratio: number) => ratio >= VALUE_TO_PRICE_RANGE.low && ratio <= VALUE_TO_PRICE_RANGE.high;
  const capDriver = implied !== null ? `: the ${pct(settings.capRate, 2)} cap rate against the ${pct(implied, 2)} the price implies on in-place NOI` : "";
  // Timber: NAV on NOI is not meaningful, so neither it nor the cap rate the price implies is checked.
  const navApplies = SUBTYPES[results.subtype].navApplies;

  if (navApplies && price !== null && finite(nav)) {
    const ratio = nav / price;
    checks.push({
      id: "navToPrice",
      ok: inBand(ratio),
      message: inBand(ratio)
        ? `Net asset value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price.`
        : `Net asset value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price, outside ${VALUE_TO_PRICE_RANGE.low}x to ${VALUE_TO_PRICE_RANGE.high}x${capDriver}.`,
    });
  }
  const head = results.headline;
  if (price !== null && finite(head.perShare) && !isNavMethod(head.method)) {
    const ratio = head.perShare / price;
    const own = valuation.multiples;
    const driver =
      head.method.startsWith(METHOD_LABEL.evToEbitda) ? `: the shares trade at ${times(own.evToEbitda)} EBITDA` : head.method === METHOD_LABEL.priceToAffo ? `: the shares trade at ${times(own.priceToAffo)} AFFO` : "";
    checks.push({
      id: "valueToPrice",
      ok: inBand(ratio),
      message: inBand(ratio) ? `The headline value is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price.` : `The headline value (${head.method}) is ${ratioText(ratio, VALUE_TO_PRICE_RANGE)}x the share price, outside ${VALUE_TO_PRICE_RANGE.low}x to ${VALUE_TO_PRICE_RANGE.high}x${driver}.`,
    });
  }
  if (navApplies && !valuation.nav.ok) checks.push({ id: "nav", ok: false, message: `Net asset value cannot be found: ${valuation.nav.reason}` });
  if (navApplies && price !== null && finite(figures.noi) && figures.noi > 0) {
    const sane = implied !== null && implied >= IMPLIED_CAP_RATE_RANGE.low && implied <= IMPLIED_CAP_RATE_RANGE.high;
    checks.push({
      id: "impliedCapRate",
      ok: sane,
      message: sane
        ? `The price implies a ${pct(implied, 2)} cap rate on in-place NOI.`
        : implied === null
          ? "The price leaves nothing for the operating properties once the debt and other claims are paid: check the debt, NOI and the share count."
          : `The price implies a ${pct(implied, 2)} cap rate on in-place NOI, outside ${pct(IMPLIED_CAP_RATE_RANGE.low, 0)} to ${pct(IMPLIED_CAP_RATE_RANGE.high, 0)}: check NOI, the debt and the share count.`,
    });
  }
  if (results.merger) {
    const { closed, periodEnd, days, proForma } = results.merger;
    const reference = proForma
      ? ` The quarter to ${proForma.quarterEnd} reported ${proForma.reported !== null ? millionsOf(proForma.reported) : "no figure"} of rental revenue against the ${millionsOf(proForma.stated.value)} the filing states pro forma, as if merged from the start of the comparative year: a reference, not applied.`
      : "";
    checks.push({
      id: "mergerInPeriod",
      ok: false,
      message: `The last twelve months hold the combined company for ${days} days only: an acquisition closed on ${closed}, inside the twelve months to ${periodEnd}, so NOI, EBITDA, the dividend yield and EV/EBITDA understate a full year of the merged company.${reference}`,
    });
  }
  const { ffo } = valuation.ffo;
  const { affo } = valuation.affo;
  if (finite(ffo) && finite(affo)) {
    checks.push({
      id: "affoBelowFfo",
      ok: affo <= ffo,
      message: affo <= ffo ? "AFFO is at or below FFO." : "AFFO is above FFO: straight-line rent is negative (cash rent above rent recognised); check its sign.",
    });
  }
  if (!valuation.ffo.ok) checks.push({ id: "ffo", ok: false, message: `FFO cannot be derived: ${valuation.ffo.reason}` });
  else if (finite(ffo) && ffo <= 0) checks.push({ id: "ffo", ok: false, message: "FFO is not positive: check depreciation and gains on sale." });
  return checks;
}

// ── Memo facts ───────────────────────────────────────────────────────────────

const money = (amount: number | null | undefined): string => {
  if (!finite(amount)) return "n/a";
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "−" : "";
  return abs >= 1e9 ? `${sign}$${(abs / 1e9).toFixed(1)}bn` : abs >= 1e6 ? `${sign}$${(abs / 1e6).toFixed(0)}m` : `${sign}$${abs.toFixed(2)}`;
};
const perShare = (amount: number | null | undefined): string => (finite(amount) ? `$${amount.toFixed(2)}` : "n/a");

function reitMemoFacts(results: ReitResults, company: CompanyFinancials): KindMemoFact[] {
  const { valuation, settings, figures, sources, period } = results;
  const model = (formula: string) => ({ kind: "model" as const, formula });
  const der = (formula: string) => ({ kind: "derived" as const, formula });
  const head = results.headline;
  const facts: KindMemoFact[] = [
    { group: "Valuation", label: "Method", value: `${head.method}${head.fellBack ? ` (${head.fellBack})` : ""}` },
    { group: "Valuation", label: "Value per share", value: `${perShare(head.perShare)} (${perShare(head.low)} to ${perShare(head.high)})`, source: model(`${head.method}, at the settings shown`) },
    { group: "Valuation", label: "Property type", value: results.subtypeLabel },
  ];
  const navApplies = SUBTYPES[results.subtype].navApplies;
  if (!navApplies) {
    facts.push({ group: "Valuation", label: "Net asset value per share", value: `Not meaningful for ${results.subtypeLabel.toLowerCase()}: its NOI is gross profit after depletion, not rent` });
  } else if (!isNavMethod(head.method) && finite(valuation.nav.perShare)) {
    facts.push({
      group: "Valuation",
      label: "Net asset value per share",
      value: perShare(valuation.nav.perShare),
      source: model("In-place NOI ÷ cap rate + development, cash and other assets − debt, other liabilities, preferred and other noncontrolling interests, ÷ shares and units"),
    });
  }
  const outside = incomeOutsideNoi(company, figures, period);
  if (navApplies && outside) {
    facts.push({
      group: "Valuation",
      label: "Income outside NOI, not in the NAV",
      value: `${money(outside.outside)} of revenue besides rent: ${outside.words}${outside.gap !== null ? `; EBITDA ${money(outside.gap)} above NOI less G&A` : ""}`,
      source: der("Total revenue − rental revenue; EBITDA − (NOI − general and administrative)"),
    });
  }
  if (navApplies && finite(valuation.impliedCapRate)) {
    facts.push({ group: "Valuation", label: "Cap rate the price implies", value: pct(valuation.impliedCapRate, 2), source: model("(In-place NOI − G&A) ÷ (market value of shares and units − everything but the operating properties, net)") });
  }
  const own = valuation.multiples;
  if (finite(own.priceToFfo)) facts.push({ group: "Valuation", label: "Price to FFO", value: times(own.priceToFfo), source: der("Share price ÷ FFO per share and unit") });
  if (finite(own.priceToAffo)) facts.push({ group: "Valuation", label: "Price to AFFO (approximate)", value: times(own.priceToAffo), source: der("Share price ÷ AFFO per share and unit") });
  if (finite(valuation.dividendDiscount.perShare)) {
    facts.push({
      group: "Valuation",
      label: "FFO dividend discount",
      value: perShare(valuation.dividendDiscount.perShare),
      source: model(`Dividends at ${pct(valuation.payout.used)} of FFO, FFO growing ${pct(settings.dividendGrowth)} for ${settings.forecastYears} years then ${pct(settings.terminalGrowth)}, at a ${pct(settings.costOfEquity, 2)} cost of equity`),
    });
  }

  const when = period ? ` (${period.label})` : "";
  facts.push({ group: "Earnings", label: `Net operating income${when}`, value: money(figures.noi), source: figureSource(company, sources.noi, "Net operating income is not filed and cannot be derived.") });
  if (valuation.ffo.ok) {
    facts.push({
      group: "Earnings",
      label: `FFO${when}`,
      value: `${money(valuation.ffo.ffo)}, ${perShare(valuation.perShare.ffoDerived)} a share and unit`,
      source: der("Net income to common + real estate depreciation − gains on sale + impairments + the units' share (Nareit)"),
    });
  }
  if (finite(results.reportedFfo.perShare)) {
    const { perShare: reported, oursPerShare, gapShare, fiscalYear, basis, source, oneOff } = results.reportedFfo;
    facts.push({
      group: "Earnings",
      label: `FFO per share as reported${fiscalYear ? ` (fiscal ${fiscalYear})` : ""}${oneOff ? ", one-off charge added back" : basis === "computed" ? ", computed from the 10-K's FFO and share count" : ""}`,
      value: `${perShare(reported)}${oneOff ? ` (printed ${perShare(oneOff.printedPerShare)}, with a stated one-off charge of ${money(oneOff.charge.value)} in it)` : ""}; ours for the year ${perShare(oursPerShare)}${finite(gapShare) ? ` (${gapShare >= 0 ? "+" : ""}${pct(gapShare)})` : ""}. P/FFO, the payout and the dividend discount use it.`,
      ...(source ? { source: reportedFfoSource(company, results.reportedFfo) } : {}),
    });
  }
  if (finite(results.reportedAffo.perShare)) {
    const { perShare: reported, fiscalYear, basis, label } = results.reportedAffo;
    facts.push({
      group: "Earnings",
      label: `AFFO per share as reported${fiscalYear ? ` (fiscal ${fiscalYear})` : ""}${basis === "computed" ? ", computed from the filing's AFFO and its diluted share count" : ""}`,
      value: `${perShare(reported)} (${label}); ours ${perShare(results.reportedAffo.oursPerShare)}. P/AFFO and the payout to AFFO use it.`,
      source: filingTextSource(company, results.reportedAffo.source, results.reportedAffo, "The filing gives no AFFO per share."),
    });
  }
  if (valuation.affo.ok) {
    facts.push({
      group: "Earnings",
      label: `AFFO, approximate${when}`,
      value: `${money(valuation.affo.affo)}, ${perShare(valuation.perShare.affoDerived)} a share and unit`,
      source: der(
        valuation.affo.recurringCapexBasis === "tagged"
          ? "FFO − straight-line rent − recurring capital expenditure (filed)"
          : `FFO − straight-line rent − recurring capital expenditure at ${pct(settings.recurringCapexShare, 0)} of NOI`,
      ),
    });
  }
  if (finite(valuation.payout.today)) {
    facts.push({ group: "Earnings", label: "Dividend payout", value: `${pct(valuation.payout.today)} of FFO${finite(own.affoPayoutRatio) ? `, ${pct(own.affoPayoutRatio)} of AFFO` : ""}`, source: der("Dividends per share ÷ FFO (AFFO) per share and unit") });
  }

  const lev = valuation.capRate.leverage;
  if (finite(lev.netDebtToEbitda)) facts.push({ group: "Balance sheet", label: "Net debt to EBITDA", value: times(lev.netDebtToEbitda), source: der("(Debt − cash) ÷ EBITDA for real estate") });
  if (finite(lev.debtToGrossAssets)) facts.push({ group: "Balance sheet", label: "Debt to gross assets", value: pct(lev.debtToGrossAssets), source: der("Debt ÷ (total assets + accumulated depreciation)") });
  const ladder = valuation.capRate.maturities;
  const filed = results.ladder;
  const from = filed.form && filed.accession ? `${filed.form} ${filed.accession}${filed.date ? `, at ${filed.date}` : ""}` : "the debt note's table";
  if (ladder.ok && ladder.complete && finite(ladder.dueWithinTwoYears)) {
    facts.push({
      group: "Balance sheet",
      label: `Debt due within two years${filed.withinTwoYearsTo ? ` (by ${filed.withinTwoYearsTo})` : ""}`,
      value: `${pct(ladder.dueWithinTwoYears)} of ${money(ladder.total)} principal`,
      source: der(`Principal in the rungs ending by ${filed.withinTwoYearsTo ?? "two years on"} ÷ all principal in the ladder (${from})`),
    });
  } else if (ladder.ok && !ladder.complete) {
    facts.push({ group: "Balance sheet", label: "Debt maturity ladder", value: `${money(ladder.total)} in the rungs the filing states; incomplete, so no share is due within two years. ${filed.note ?? ""}`.trim(), source: der(`Sum of the rungs (${from})`) });
  }

  facts.push(
    { group: "Assumptions", label: "Cap rate", value: pct(settings.capRate, 2) },
    { group: "Assumptions", label: "A year's NOI growth", value: pct(settings.noiGrowth) },
    { group: "Assumptions", label: "Cost of equity", value: pct(settings.costOfEquity, 2) },
  );
  return facts;
}

// ── Comparables and the first page ───────────────────────────────────────────

export const REIT_MULTIPLES: KindMultiple[] = [
  { id: "priceToFfo", label: "P / FFO", unit: "x", lowerIsCheaper: true },
  { id: "priceToAffo", label: "P / AFFO", unit: "x", lowerIsCheaper: true },
  { id: "impliedCapRate", label: "Implied cap rate", unit: "%", lowerIsCheaper: false },
  { id: "dividendYield", label: "Dividend yield", unit: "%", lowerIsCheaper: false },
  { id: "priceToNav", label: "P / NAV", unit: "x", lowerIsCheaper: true },
  // Towers, data centres, IRM and WY lead with it (runbook section 9).
  { id: "evToEbitda", label: "EV / EBITDA", unit: "x", lowerIsCheaper: true },
];

/**
 * A REIT's own figures at a price: the six multiples and the drivers a regression reads (trailing NOI and FFO growth,
 * debt to gross assets, net debt to EBITDA, payout to FFO and to AFFO). P/NAV is at the property type's starting cap
 * rate and growth, so every peer's is measured on the same footing and none on its own price.
 */
export function reitPeerFigures(company: CompanyFinancials, price: number | null): Record<string, number | null> {
  const ticker = company.identity.ticker;
  const type = SUBTYPES[reitSubtype(ticker, universeEntry(ticker)?.group ?? null)];
  const read = readReit(company);
  const at = finite(price) && price > 0 ? price : null;
  const closed = read.period?.isLtm ? acquisitionClosedIn(company, read.period.date) : null;
  // P/FFO and the payout on the peer's reported FFO a share where its 10-K gives one, as the company's own are.
  return {
    ...reitMultiples(read.figures, trailingOf(read), at, type, { ffoPerShare: value(read.reported.ffoPerShare), navNoi: read.navNoi.value, navGa: read.navNoi.ga.value, affoPerShare: value(read.reportedAffo.perShare) }),
    // The end of the period the figures are on, as yyyymmdd, so a peer table can say which peer's are a quarter behind.
    periodEnd: read.period ? Number(read.period.date.replace(/-/g, "")) : null,
    // An acquisition closed inside those twelve months, as yyyymmdd: other REITs' pools leave the company out (mergerInPeerPeriod).
    ...(closed ? { acquisitionClosed: Number(closed.replace(/-/g, "")) } : {}),
  };
}

/** A period end saved as yyyymmdd, back to yyyy-mm-dd. */
export const peerPeriodEnd = (figures: Record<string, number | null>): string | null => {
  const end = figures.periodEnd;
  if (!finite(end)) return null;
  const text = String(end);
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
};

function returnOnEquity(company: CompanyFinancials, results: ReitResults): number | null {
  const income = results.figures.netIncomeToCommon;
  const closing = results.figures.commonEquity;
  if (!finite(income) || !finite(closing)) return null;
  // Opening equity: the balance a year before the period's end, where there is one.
  const end = results.period?.date ?? null;
  const yearBefore = end ? `${Number(end.slice(0, 4)) - 1}${end.slice(4)}` : null;
  const opening = [...company.annual.balanceSheets, ...company.quarterly.balanceSheets].find((sheet) => sheet.date === yearBefore) ?? null;
  const openingTotal = value(opening?.totalStockholdersEquity);
  const openingEquity = openingTotal !== null ? openingTotal - (value(opening?.preferredStock) ?? 0) : null;
  const average = openingEquity !== null ? (openingEquity + closing) / 2 : closing;
  return average > 0 ? income / average : null;
}

// ── The filing check's 13 figures (runbook section 5, "S3 REITs"), from the last fiscal year ──

const lastYearOf = (company: CompanyFinancials): ReitStatement | null => sectorOf(company.sector, "reit")?.annual.at(-1) ?? null;
const lineOfLastYear = (id: string, label: string): KindFilingFigure => ({ id, label, read: (company) => reitLine(lastYearOf(company), id) });
const lastBalance = (company: CompanyFinancials) => company.annual.balanceSheets.at(-1) ?? null;

/** Ours, for the year: FFO per share and unit, derived; the checker compares it with the 10-K's reported FFO per share. */
function ffoPerShareOfLastYear(company: CompanyFinancials): SourcedValue | null {
  const statement = lastYearOf(company);
  if (!statement) return null;
  const figures = readYear(company, statement);
  // Nareit FFO as the 10-K prints it: before a one-off charge the model adds back, against the printed figure.
  const result = fundsFromOperations(figures);
  const ffo = { ...result, ffo: nareitFfoOf(result) };
  const count = finite(figures.shares) && figures.shares > 0 ? figures.shares + (figures.partnershipUnits ?? 0) : null;
  if (!finite(ffo.ffo) || count === null) return null;
  const { ffoPerShare, ffo: reportedFfo, entry, oneOff } = reportedFfoFor(company, statement);
  const reportedPerShare = value(oneOff?.printed ?? ffoPerShare);
  const reportedTotal = value(reportedFfo);
  const against =
    reportedPerShare !== null
      ? `; the filing reports ${perShare(reportedPerShare)}${entry?.basis === "computed" ? " (its FFO over its diluted share-and-unit count)" : ""}, which P/FFO uses${oneOff ? ` with the one-off charge of ${money(oneOff.charge.value)} added back (${perShare(value(ffoPerShare))})` : ""}`
      : reportedTotal !== null
        ? `; the filing reports FFO of ${money(reportedTotal)} and no figure a share`
        : "";
  return derived(ffo.ffo / count, `Nareit FFO ${money(ffo.ffo)} ÷ ${(count / 1e6).toFixed(1)}m shares and units at the year end${against}`);
}

export const REIT_FILING_FIGURES: KindFilingFigure[] = [
  // Total property revenue: rental revenue where the filing splits it out, else all property revenue (WELL, VTR,
  // PSA, VICI, EQIX and DLR report no rental line apart from it).
  lineOfLastYear("rentalRevenue", "Property revenue"),
  // As the model reads it: on the property costs from the 10-K's words where they replace the tagged ones (IRM).
  {
    id: "netOperatingIncome",
    label: "Net operating income",
    read: (company) => {
      const statement = lastYearOf(company);
      if (!statement) return null;
      const ticker = company.identity.ticker.toUpperCase();
      const income = sameDate(company.annual.incomeStatements, statement.date);
      return readPeriod(statement, income, sameDate(company.annual.balanceSheets, statement.date), textFiguresFor(ticker, statement, statement.date), ticker).sources.noi;
    },
  },
  lineOfLastYear("realEstateDepreciation", "Real estate depreciation and amortization"),
  lineOfLastYear("gainsOnSale", "Gains on sale of real estate"),
  lineOfLastYear("netIncomeToCommon", "Net income to common"),
  { id: "ffoPerShare", label: "FFO per share and unit (ours, against the reported)", read: ffoPerShareOfLastYear },
  {
    id: "sharesAndUnits",
    label: "Shares plus partnership units at the year end",
    read: (company) => {
      const statement = lastYearOf(company);
      const shares = reitLine(statement, "sharesOutstanding") ?? lastBalance(company)?.sharesOutstanding ?? null;
      if (!shares) return null;
      const units = value(reitLine(statement, "operatingPartnershipUnits"));
      return units ? derived(shares.value + units, `Shares outstanding ${(shares.value / 1e6).toFixed(2)}m + operating partnership units held by others ${(units / 1e6).toFixed(2)}m`) : shares;
    },
  },
  { id: "totalDebt", label: "Total debt", read: (company) => lastBalance(company)?.totalDebt ?? null },
  lineOfLastYear("realEstateAtCost", "Real estate at cost"),
  { id: "cash", label: "Cash and cash equivalents", read: (company) => lastBalance(company)?.cashAndCashEquivalents ?? null },
  lineOfLastYear("preferredStock", "Preferred stock"),
  {
    id: "dividendsDeclaredPerShare",
    label: "Dividends declared per share",
    // Tagged where the filing tags it; else from the 10-K's dividend table (DLR, BXP).
    read: (company) => {
      const statement = lastYearOf(company);
      return reitLine(statement, "dividendsDeclaredPerShare") ?? textFiguresFor(company.identity.ticker.toUpperCase(), statement, statement?.date ?? null).dividendsDeclaredPerShare ?? null;
    },
  },
  { id: "totalAssets", label: "Total assets", read: (company) => lastBalance(company)?.totalAssets ?? null },
];

// ── The spec ─────────────────────────────────────────────────────────────────

export const reitSpec: KindSpec<ReitSettings, ReitResults> = {
  kind: "reit",
  tabs: { value: "Net asset value", fourth: "Cap rate" },
  built: true,
  defaults: reitDefaults,
  evaluate: evaluateReit,
  headline: (results): KindHeadline => ({ perShare: results.headline.perShare, method: results.headline.method, short: reitShortMethod(results.headline.method), low: results.headline.low, high: results.headline.high }),
  footballRows: reitFootballRows,
  compsMultiples: REIT_MULTIPLES,
  peerFigures: reitPeerFigures,
  outputChecks: reitOutputChecks,
  filingCheckFigures: REIT_FILING_FIGURES,
  memoFacts: (results, company) => reitMemoFacts(results, company),
  shareFigures: (company, results, quote): KindShareFigures => {
    void quote;
    const own = results.valuation.multiples;
    const { price } = results;
    const book = results.figures.commonEquity;
    const shares = results.figures.shares;
    return {
      // Legacy REIT model payload: this slot carries P/FFO. Cross-company screens must use reitScreenFigures.
      priceEarnings: own.priceToFfo,
      priceToBook: finite(price) && finite(book) && finite(shares) && book > 0 && shares > 0 ? price / (book / shares) : null,
      dividendYield: own.dividendYield,
      returnOnEquity: returnOnEquity(company, results),
    };
  },
};


/** Keep the REIT model's own FFO basis separate from common P/E in cross-company screens. */
export function reitScreenFigures(company: CompanyFinancials, results: ReitResults) {
  const sector = sectorOf(company.sector, "reit");
  const ltm = sector?.ltm;
  const shares = ltm?.sharesOutstanding?.value;
  const earnings = ltm?.netIncomeToCommon?.value;
  const { price, valuation } = results;
  const matched = ltm && ltm.date === company.ltm.incomeStatement?.date;
  const priceEarnings = matched && finite(price) && price > 0 && finite(shares) && shares > 0 && finite(earnings) && earnings > 0
    ? (price * shares) / earnings
    : null;
  const reported = valuation.perShare.ffoBasis === "reported";
  return {
    priceEarnings,
    priceToFfo: valuation.multiples.priceToFfo,
    ffoPeriodEnd: (reported ? sector?.annual.at(-1)?.date : results.period?.date) ?? null,
  };
}
