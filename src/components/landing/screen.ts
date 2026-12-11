// =============================================================================
// THE FIRST PAGE'S TABLE, AS DATA
// One row per company, and everything the table does to them that is not
// drawing: reading a view from the address, filtering, sorting, the medians.
// Pure functions, so the page and its tests share them.
// =============================================================================

import { multiple, percent, perShare, signedPercent } from "@/workspace/format";

/** The anchor of the table on the first page, which other pages link to. */
export const COMPANIES_ID = "companies";

/** One company on the first page's table. Money is in US dollars; ratios are fractions (0.12 is 12%). */
export interface ScreenRow {
  ticker: string;
  name: string;
  sector: string;
  /** The GICS sub-industry. */
  group: string | null;
  /** open: valued by every method. lens: open, valued on another lens than the DCF. review: open, figures under review. closed: listed, does not open. */
  state: "open" | "lens" | "review" | "closed";
  /** In words, what the state means for this company; null for one that simply opens. */
  note: string | null;
  price: number | null;
  marketCap: number | null;
  /** The DCF's base case per share on its starting assumptions. */
  dcf: number | null;
  /** The DCF against the price: 0.1 is a DCF 10% above the price. */
  gap: number | null;
  evEbitda: number | null;
  priceEarnings: number | null;
  /** Revenue growth, latest fiscal year on the one before. */
  growth: number | null;
  /** EBITDA over revenue, last twelve months. */
  margin: number | null;
}

/** The figures a row can be sorted, charted and filtered on. */
export const METRICS = ["marketCap", "price", "dcf", "gap", "evEbitda", "priceEarnings", "growth", "margin"] as const;
export type Metric = (typeof METRICS)[number];
export type SortKey = "name" | "sector" | Metric;
const SORT_KEYS: readonly SortKey[] = ["name", "sector", ...METRICS];

export const CAP_BANDS = [
  { id: "mega", label: "Over $200bn", min: 200e9, max: Infinity },
  { id: "large", label: "$50bn to $200bn", min: 50e9, max: 200e9 },
  { id: "mid", label: "$10bn to $50bn", min: 10e9, max: 50e9 },
  { id: "small", label: "Under $10bn", min: 0, max: 10e9 },
] as const;
export type CapBand = (typeof CAP_BANDS)[number]["id"];

/** A lower and an upper bound; either may be open. */
export type Range = { min: number | null; max: number | null };
const OPEN: Range = { min: null, max: null };

/** What the reader has asked the table to show. The address holds it, so a view can be kept or sent. */
export interface ScreenQuery {
  /** Sector slugs; none means every sector. */
  sectors: string[];
  /** A GICS sub-industry, by slug. */
  industry: string | null;
  cap: CapBand | null;
  /** Only companies whose DCF is above, or below, the share price. */
  dcf: "above" | "below" | null;
  evEbitda: Range;
  priceEarnings: Range;
  /** Least revenue growth, as a fraction. */
  growthMin: number | null;
  /** Companies with figures under review are shown unless this is false. */
  review: boolean;
  /** Companies that do not open are listed too. */
  closed: boolean;
  sort: SortKey;
  descending: boolean;
  /** Tickers ticked to compare, in the order ticked. */
  compare: string[];
  /** The chart's axes. */
  x: Metric;
  y: Metric;
  /** The companies as a map by sector, a spread along one figure, a chart of two, or a table. */
  view: View;
  /** The figure the map and spread colour by, and the spread lays out along. */
  colour: ColourMetric;
  /** Map tiles and spread bubbles in proportion to market value, or all the same size. */
  size: "cap" | "equal";
}

export const VIEWS = ["map", "spread", "chart", "table"] as const;
export type View = (typeof VIEWS)[number];

/** The figures a map can be coloured by: each is spread around its median. */
export const COLOUR_METRICS = ["gap", "growth", "margin", "evEbitda", "priceEarnings"] as const;
export type ColourMetric = (typeof COLOUR_METRICS)[number];

export const DEFAULT_QUERY: ScreenQuery = {
  sectors: [],
  industry: null,
  cap: null,
  dcf: null,
  evEbitda: OPEN,
  priceEarnings: OPEN,
  growthMin: null,
  review: true,
  closed: false,
  sort: "marketCap",
  descending: true,
  compare: [],
  x: "growth",
  y: "evEbitda",
  view: "map",
  colour: "gap",
  size: "cap",
};

/** The most companies that can be compared side by side. */
export const COMPARE_LIMIT = 4;

/** "Information Technology" as "information-technology", for the address. */
export const slug = (words: string): string =>
  words
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const number = (text: string | undefined): number | null => {
  if (text === undefined || text.trim() === "") return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

/** "10-25", "10-" or "-25" as a range; anything else is open. Bounds are never negative here. */
function parseRange(text: string | null): Range {
  const match = /^(\d+(?:\.\d+)?)?-(\d+(?:\.\d+)?)?$/.exec(text ?? "");
  if (!match) return OPEN;
  return { min: number(match[1]), max: number(match[2]) };
}
const writeRange = (range: Range): string | null => (range.min === null && range.max === null ? null : `${range.min ?? ""}-${range.max ?? ""}`);

/** Reads a view from the address's query string. Anything it does not understand is left at its default. */
export function parseQuery(search: string): ScreenQuery {
  const params = new URLSearchParams(search);
  const list = (key: string): string[] => (params.get(key) ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const sort = params.get("sort") as SortKey | null;
  const cap = params.get("cap") as CapBand | null;
  const dcf = params.get("dcf");
  const metric = (key: string, fallback: Metric): Metric => {
    const value = params.get(key) as Metric | null;
    return value && METRICS.includes(value) ? value : fallback;
  };
  const sorted = sort && SORT_KEYS.includes(sort) ? sort : DEFAULT_QUERY.sort;
  const direction = params.get("dir");
  const growth = number(params.get("growth") ?? undefined);
  return {
    sectors: list("sector").map(slug),
    industry: params.get("industry") ? slug(params.get("industry")!) : null,
    cap: cap && CAP_BANDS.some((band) => band.id === cap) ? cap : null,
    dcf: dcf === "above" || dcf === "below" ? dcf : null,
    evEbitda: parseRange(params.get("ev")),
    priceEarnings: parseRange(params.get("pe")),
    growthMin: growth === null ? null : growth / 100,
    review: params.get("review") !== "0",
    closed: params.get("all") === "1",
    sort: sorted,
    // Words run A to Z unless asked otherwise; figures run from the largest.
    descending: direction === "asc" ? false : direction === "desc" ? true : sorted !== "name" && sorted !== "sector",
    compare: [...new Set(list("compare").map((ticker) => ticker.toUpperCase()))].slice(0, COMPARE_LIMIT),
    x: metric("x", DEFAULT_QUERY.x),
    y: metric("y", DEFAULT_QUERY.y),
    view: VIEWS.includes(params.get("view") as View) ? (params.get("view") as View) : DEFAULT_QUERY.view,
    colour: COLOUR_METRICS.includes(params.get("colour") as ColourMetric) ? (params.get("colour") as ColourMetric) : DEFAULT_QUERY.colour,
    size: params.get("size") === "equal" ? "equal" : "cap",
  };
}

/** A view as a query string, with only what differs from the default: the plain page has a plain address. */
export function writeQuery(query: ScreenQuery): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string | null): void => {
    if (value !== null && value !== "") params.set(key, value);
  };
  set("sector", query.sectors.join(","));
  set("industry", query.industry);
  set("cap", query.cap);
  set("dcf", query.dcf);
  set("ev", writeRange(query.evEbitda));
  set("pe", writeRange(query.priceEarnings));
  set("growth", query.growthMin === null ? null : `${Math.round(query.growthMin * 1000) / 10}`);
  if (!query.review) params.set("review", "0");
  if (query.closed) params.set("all", "1");
  const natural = query.sort !== "name" && query.sort !== "sector";
  if (query.sort !== DEFAULT_QUERY.sort) params.set("sort", query.sort);
  if (query.descending !== natural) params.set("dir", query.descending ? "desc" : "asc");
  set("compare", query.compare.join(","));
  if (query.x !== DEFAULT_QUERY.x) params.set("x", query.x);
  if (query.y !== DEFAULT_QUERY.y) params.set("y", query.y);
  if (query.view !== DEFAULT_QUERY.view) params.set("view", query.view);
  if (query.colour !== DEFAULT_QUERY.colour) params.set("colour", query.colour);
  if (query.size !== DEFAULT_QUERY.size) params.set("size", query.size);
  return params.toString();
}

/** Whether the view narrows the list at all: what "Clear the filters" undoes. Sorting and the chart's axes do not count. */
export function isFiltered(query: ScreenQuery): boolean {
  return (
    query.sectors.length > 0 ||
    query.industry !== null ||
    query.cap !== null ||
    query.dcf !== null ||
    writeRange(query.evEbitda) !== null ||
    writeRange(query.priceEarnings) !== null ||
    query.growthMin !== null ||
    !query.review
  );
}

/** The view with its filters cleared; the sort, the ticked companies and the chart's axes stay. */
export const clearFilters = (query: ScreenQuery): ScreenQuery => ({
  ...query,
  sectors: [],
  industry: null,
  cap: null,
  dcf: null,
  evEbitda: OPEN,
  priceEarnings: OPEN,
  growthMin: null,
  review: true,
});

/**
 * Ready-made screens, one press each: each clears the filters and sets its own. A screen is shown as on while the
 * filters are exactly its own.
 */
export const SCREENS: { id: string; label: string; filters: Partial<ScreenQuery> }[] = [
  { id: "dcf-above", label: "DCF above the price", filters: { dcf: "above" } },
  { id: "growth-at-a-price", label: "Growing 20%+ under 20x EBITDA", filters: { growthMin: 0.2, evEbitda: { min: null, max: 20 } } },
  { id: "low-pe", label: "Under 15x earnings", filters: { priceEarnings: { min: null, max: 15 } } },
  { id: "mega", label: "Over $200bn", filters: { cap: "mega" } },
];

export const applyScreen = (query: ScreenQuery, id: string): ScreenQuery => ({ ...clearFilters(query), ...(SCREENS.find((screen) => screen.id === id)?.filters ?? {}) });

/** The screen whose filters the view has, if any. */
export function activeScreen(query: ScreenQuery): string | null {
  const filters = (view: ScreenQuery): string => writeQuery({ ...DEFAULT_QUERY, ...view, sort: DEFAULT_QUERY.sort, descending: DEFAULT_QUERY.descending, compare: [], x: DEFAULT_QUERY.x, y: DEFAULT_QUERY.y, view: DEFAULT_QUERY.view, colour: DEFAULT_QUERY.colour, size: DEFAULT_QUERY.size, closed: false });
  const mine = filters(query);
  return SCREENS.find((screen) => filters(applyScreen(query, screen.id)) === mine)?.id ?? null;
}

const within = (value: number | null, range: Range): boolean =>
  (range.min === null && range.max === null) || (value !== null && (range.min === null || value >= range.min) && (range.max === null || value <= range.max));

/** The rows a view shows, unsorted. A filter on a figure leaves out a company that has no such figure. */
export function filterRows(rows: readonly ScreenRow[], query: ScreenQuery): ScreenRow[] {
  const band = CAP_BANDS.find((entry) => entry.id === query.cap) ?? null;
  return rows.filter((row) => {
    if (row.state === "closed" && !query.closed) return false;
    if (row.state === "review" && !query.review) return false;
    if (query.sectors.length > 0 && !query.sectors.includes(slug(row.sector))) return false;
    if (query.industry && slug(row.group ?? "") !== query.industry) return false;
    if (band && !(row.marketCap !== null && row.marketCap >= band.min && row.marketCap < band.max)) return false;
    if (query.dcf && !(row.gap !== null && (query.dcf === "above" ? row.gap > 0 : row.gap < 0))) return false;
    if (!within(row.evEbitda, query.evEbitda)) return false;
    if (!within(row.priceEarnings, query.priceEarnings)) return false;
    if (query.growthMin !== null && !(row.growth !== null && row.growth >= query.growthMin)) return false;
    return true;
  });
}

/** Sorted by one column. A company with no figure in it comes last whichever way the column runs; ties go by name. */
export function sortRows(rows: readonly ScreenRow[], key: SortKey, descending: boolean): ScreenRow[] {
  const byName = (a: ScreenRow, b: ScreenRow): number => a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  const sign = descending ? -1 : 1;
  return [...rows].sort((a, b) => {
    if (key === "name") return sign * byName(a, b);
    if (key === "sector") return sign * a.sector.localeCompare(b.sector, "en") || byName(a, b);
    const left = a[key];
    const right = b[key];
    if (left === null || right === null) return left === right ? byName(a, b) : left === null ? 1 : -1;
    return sign * (left - right) || byName(a, b);
  });
}

/** The middle value of those that have one; null where none does. */
export function median(values: readonly (number | null)[]): number | null {
  const sorted = values.filter((value): value is number => value !== null).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** What a set of rows says in one line: how many, their medians, and how many DCFs are above the price. */
export interface ScreenSummary {
  count: number;
  medians: Record<Metric, number | null>;
  /** Companies with a DCF to set against a price. */
  withDcf: number;
  dcfAbove: number;
}

export function summarise(rows: readonly ScreenRow[]): ScreenSummary {
  const medians = Object.fromEntries(METRICS.map((metric) => [metric, median(rows.map((row) => row[metric]))])) as Record<Metric, number | null>;
  const gaps = rows.map((row) => row.gap).filter((gap): gap is number => gap !== null);
  return { count: rows.length, medians, withDcf: gaps.length, dcfAbove: gaps.filter((gap) => gap > 0).length };
}

/** Each figure's name as a column heads it and a chart's axis names it, and how it is written. */
export const METRIC_INFO: Record<Metric, { label: string; short: string; format: (value: number | null) => string; log?: boolean }> = {
  marketCap: {
    label: "Market value, $ billions",
    short: "Market value",
    format: (value) => (value === null ? "—" : `$${(value / 1e9).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}bn`),
    log: true,
  },
  price: { label: "Share price", short: "Price", format: perShare, log: true },
  dcf: { label: "DCF value per share, base case", short: "DCF, base", format: perShare, log: true },
  gap: { label: "DCF against the price", short: "DCF vs price", format: (value) => signedPercent(value) },
  // Multiples run from a few times to over a thousand: on a log axis the middle has room.
  evEbitda: { label: "EV / EBITDA, last twelve months", short: "EV / EBITDA", format: (value) => multiple(value), log: true },
  priceEarnings: { label: "Price / earnings, last twelve months", short: "P / E", format: (value) => multiple(value), log: true },
  growth: { label: "Revenue growth, latest fiscal year", short: "Revenue growth", format: (value) => percent(value) },
  margin: { label: "EBITDA margin, last twelve months", short: "EBITDA margin", format: (value) => percent(value) },
};
