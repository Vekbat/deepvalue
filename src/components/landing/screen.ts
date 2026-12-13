// =============================================================================
// THE FIRST PAGE'S TABLE, AS DATA
// One row per company, and everything the table does to them that is not
// drawing: reading a view from the address, filtering, sorting, the medians.
// Pure functions, so the page and its tests share them.
// =============================================================================

import { KIND_LABEL, type CompanyKind } from "@/data/kinds";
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
  /** The family of methods it is valued with: operating (DCF), bank, insurer, REIT or sum of the parts. */
  kind: CompanyKind;
  featured: boolean;
  /** open: valued by every method. lens: open, valued on another lens than the DCF. review: open, figures under review. closed: listed, does not open. */
  state: "open" | "lens" | "review" | "closed";
  /** In words, what the state means for this company; null for one that simply opens. */
  note: string | null;
  price: number | null;
  marketCap: number | null;
  /**
   * The headline value per share on the starting assumptions, the figure its own page opens on: the DCF or comparables for
   * an operating company, the kind's headline (excess return, net asset value, sum of the parts) for any other.
   */
  value: number | null;
  /** The method that gives the value, in a word or two ("DCF", "Excess return"); null for a company that does not open. */
  method: string | null;
  /** Base-case values in dollars per share, on the same assumptions as the headline. */
  valuation?: { dcf: number | null; evEbitda: number | null; priceEarnings: number | null; review: string | null };
  /** The workspace explicitly suppresses the valuation, e.g. after a spin-off. */
  withheld?: boolean;
  /** Extra per-share marks from a specialist's own valuation ranges. */
  methods?: { label: string; value: number; basis: string }[];
  /** The value against the price: 0.1 is a value 10% above the price. */
  gap: number | null;
  evEbitda: number | null;
  priceEarnings: number | null;
  /** Saved net debt and other claims over positive adjusted LTM EBITDA. */
  netDebtToEbitda: number | null;
  /** Saved close / 52-week high − 1, signed. */
  offHigh: number | null;
  /** Revenue growth, latest fiscal year on the one before. */
  growth: number | null;
  /** EBITDA over revenue, last twelve months. */
  margin: number | null;
  /** The price over common book value per share. */
  priceToBook: number | null;
  /** Dividends paid over the last twelve months over Market Cap. */
  dividendYield: number | null;
  /** Net income over the last twelve months over common equity. */
  returnOnEquity: number | null;
}

/** The figures a row can be sorted, charted and filtered on. */
export const METRICS = ["marketCap", "price", "value", "gap", "evEbitda", "priceEarnings", "growth", "margin", "priceToBook", "dividendYield", "returnOnEquity", "netDebtToEbitda", "offHigh"] as const;
export type Metric = (typeof METRICS)[number];
export type SortKey = "name" | "sector" | "method" | Metric;
const SORT_KEYS: readonly SortKey[] = ["name", "sector", "method", ...METRICS];

export const CAP_BANDS = [
  { id: "mega", label: "$500bn and above", min: 500e9, max: Infinity },
  { id: "large", label: "$100bn–$500bn", min: 100e9, max: 500e9 },
  { id: "mid", label: "$35bn–$100bn", min: 35e9, max: 100e9 },
  { id: "lower", label: "$15bn–$35bn", min: 15e9, max: 35e9 },
  { id: "small", label: "Under $15bn", min: 0, max: 15e9 },
] as const;
export type CapBand = (typeof CAP_BANDS)[number]["id"];

export const MODEL_OPTIONS = [
  { id: "operating", label: "Operating (DCF / Comps)" },
  { id: "specialist", label: "All specialist models" },
  { id: "bank", label: "Banks" },
  { id: "insurer", label: "Insurers" },
  { id: "reit", label: "REITs" },
  { id: "parts", label: "Sum of the parts" },
] as const;
export type Model = (typeof MODEL_OPTIONS)[number]["id"];

/** Inclusive limits. A null limit leaves that end open. Percentages are stored as fractions. */
export type Range = { min: number | null; max: number | null };
const OPEN: Range = { min: null, max: null };

export interface ScreenFilters {
  sectors: string[];
  industry: string | null;
  cap: CapBand | null;
  /** Inclusive ceiling in USD. The drawer and URL use billions. */
  marketCapMax: number | null;
  kind: Model | null;
  value: "above" | "below" | null;
  book: "below" | null;
  gap: Range;
  evEbitda: Range;
  priceEarnings: Range;
  priceToBook: Range;
  growthMin: number | null;
  marginMin: number | null;
  roeMin: number | null;
  yieldMin: number | null;
  netDebtToEbitdaMax: number | null;
  offHighMax: number | null;
  featured: boolean;
  review: boolean;
  closed: boolean;
  search: string;
}

const DEFAULT_FILTERS: ScreenFilters = {
  sectors: [],
  industry: null,
  cap: null,
  marketCapMax: null,
  kind: null,
  value: null,
  book: null,
  gap: OPEN,
  evEbitda: OPEN,
  priceEarnings: OPEN,
  priceToBook: OPEN,
  growthMin: null,
  marginMin: null,
  roeMin: null,
  yieldMin: null,
  netDebtToEbitdaMax: null,
  offHighMax: null,
  featured: false,
  review: true,
  closed: false,
  search: "",
};

export interface ScreenQuery extends ScreenFilters {
  columns: "valuation" | "operating" | "income";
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
  /** Fit reserves room for tickers on the map. The spread still uses market cap. */
  size: "fit" | "cap" | "equal";
}

export const VIEWS = ["map", "spread", "chart", "table"] as const;
export type View = (typeof VIEWS)[number];

/** The gap has a fixed scale around parity. All other measures use their cohort median. */
export const COLOUR_METRICS = ["gap", "growth", "margin", "evEbitda", "priceEarnings", "priceToBook", "dividendYield", "returnOnEquity", "netDebtToEbitda", "offHigh"] as const;
export type ColourMetric = (typeof COLOUR_METRICS)[number];

export const DEFAULT_QUERY: ScreenQuery = {
  ...DEFAULT_FILTERS,
  columns: "valuation",
  sort: "marketCap",
  descending: true,
  compare: [],
  x: "growth",
  y: "evEbitda",
  view: "map",
  colour: "gap",
  size: "fit",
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

const number = (text: string | null | undefined): number | null => {
  if (text == null || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text.trim())) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
};

/** "10-25", "10-" or "-25" as a range; anything else is open. Bounds are never negative here. */
function parseRange(text: string | null): Range {
  const match = /^(\d+(?:\.\d+)?(?:e[+-]?\d+)?)?-(\d+(?:\.\d+)?(?:e[+-]?\d+)?)?$/i.exec(text ?? "");
  if (!match) return OPEN;
  return { min: number(match[1]), max: number(match[2]) };
}
const writeRange = (range: Range): string | null => (range.min === null && range.max === null ? null : `${range.min ?? ""}-${range.max ?? ""}`);

/** An address written before the value replaced the DCF ("dcf") still reads as the value. */
const renamed = (key: string | null): string | null => (key === "dcf" ? "value" : key);

/** Reads a view from the address's query string. Anything it does not understand is left at its default. */
export function parseQuery(search: string): ScreenQuery {
  const params = new URLSearchParams(search);
  const list = (key: string): string[] => (params.get(key) ?? "").split(",").map((item) => item.trim()).filter(Boolean);
  const sort = renamed(params.get("sort")) as SortKey | null;
  const cap = CAP_BANDS.find((band) => band.id === params.get("cap"))?.id ?? null;
  const capMax = marketCapDollars(number(params.get("capMax")));
  const against = params.get("value") ?? params.get("dcf");
  const metric = (key: string, fallback: Metric): Metric => {
    const value = renamed(params.get(key)) as Metric | null;
    return value && METRICS.includes(value) ? value : fallback;
  };
  const sorted = sort && SORT_KEYS.includes(sort) ? sort : DEFAULT_QUERY.sort;
  const direction = params.get("dir");
  const size = params.get("size");
  const fraction = (key: string) => {
    const value = number(params.get(key));
    return value === null ? null : percentFraction(value);
  };
  const columns = params.get("columns");
  return {
    sectors: [...new Set(list("sector").map(slug).filter(Boolean))],
    industry: params.get("industry") ? slug(params.get("industry")!) : null,
    ...marketCapChange(capMax ?? cap),
    kind: MODEL_OPTIONS.find((model) => model.id === params.get("kind"))?.id ?? null,
    value: against === "above" || against === "below" ? against : null,
    book: params.get("book") === "below" ? "below" : null,
    evEbitda: parseRange(params.get("ev")),
    priceEarnings: parseRange(params.get("pe")),
    priceToBook: parseRange(params.get("pb")),
    // Separate keys keep a minus sign unambiguous, including an open-ended downside screen.
    gap: { min: fraction("gapMin"), max: fraction("gapMax") },
    growthMin: fraction("growth"),
    marginMin: fraction("margin"),
    roeMin: fraction("roe"),
    yieldMin: fraction("yield"),
    netDebtToEbitdaMax: number(params.get("leverage")),
    offHighMax: fraction("offHigh"),
    featured: params.get("featured") === "1",
    search: params.get("q") ?? "",
    columns: columns === "operating" || columns === "income" ? columns : "valuation",
    review: params.get("review") !== "0",
    closed: params.get("all") === "1",
    sort: sorted,
    // Words run A to Z unless asked otherwise; figures run from the largest.
    descending: direction === "asc" ? false : direction === "desc" ? true : isNumericSort(sorted),
    compare: [...new Set(list("compare").map((ticker) => ticker.toUpperCase()))].slice(0, COMPARE_LIMIT),
    x: metric("x", DEFAULT_QUERY.x),
    y: metric("y", DEFAULT_QUERY.y),
    view: VIEWS.includes(params.get("view") as View) ? (params.get("view") as View) : DEFAULT_QUERY.view,
    colour: COLOUR_METRICS.includes(params.get("colour") as ColourMetric) ? (params.get("colour") as ColourMetric) : DEFAULT_QUERY.colour,
    size: size === "equal" || size === "cap" ? size : DEFAULT_QUERY.size,
  };
}

export const isNumericSort = (key: SortKey): key is Metric => key !== "name" && key !== "sector" && key !== "method";

// Move the decimal before conversion so an inclusive 8.2% cutoff matches a stored 0.082 exactly.
const shiftDecimal = (value: number, places: number): number => {
  const [mantissa, power = "0"] = String(value).split("e");
  return Number(`${mantissa}e${Number(power) + places}`);
};
export const percentFraction = (percent: number) => shiftDecimal(percent, -2);
export const percentInput = (fraction: number) => String(shiftDecimal(fraction, 2));
export const marketCapInput = (dollars: number) => String(shiftDecimal(dollars, -9));
export function marketCapDollars(billions: number | null): number | null {
  if (billions === null) return null;
  const dollars = shiftDecimal(billions, 9);
  return Number.isFinite(dollars) && dollars > 0 ? dollars : null;
}

/** A band and a custom ceiling replace each other. A valid ceiling wins in a shared URL. */
export function marketCapChange(choice: CapBand | number | null) {
  return typeof choice === "number" ? { cap: null, marketCapMax: choice } : { cap: choice, marketCapMax: null };
}

function filterParams(query: ScreenFilters): URLSearchParams {
  const params = new URLSearchParams();
  const set = (key: string, value: string | null): void => {
    if (value !== null && value !== "") params.set(key, value);
  };
  set("sector", query.sectors.join(","));
  set("industry", query.industry);
  if (query.marketCapMax !== null) set("capMax", marketCapInput(query.marketCapMax));
  else set("cap", query.cap);
  set("kind", query.kind);
  set("value", query.value);
  set("book", query.book);
  set("ev", writeRange(query.evEbitda));
  set("pe", writeRange(query.priceEarnings));
  set("pb", writeRange(query.priceToBook));
  const pct = (key: string, value: number | null) => set(key, value === null ? null : percentInput(value));
  pct("gapMin", query.gap.min);
  pct("gapMax", query.gap.max);
  pct("growth", query.growthMin);
  pct("margin", query.marginMin);
  pct("roe", query.roeMin);
  pct("yield", query.yieldMin);
  pct("offHigh", query.offHighMax);
  if (query.netDebtToEbitdaMax !== null) params.set("leverage", String(query.netDebtToEbitdaMax));
  if (query.featured) params.set("featured", "1");
  set("q", query.search);
  if (!query.review) params.set("review", "0");
  if (query.closed) params.set("all", "1");
  return params;
}

/** A view as a query string, with only what differs from the default. */
export function writeQuery(query: ScreenQuery): string {
  const params = filterParams(query);
  const natural = isNumericSort(query.sort);
  if (query.columns !== DEFAULT_QUERY.columns) params.set("columns", query.columns);
  if (query.sort !== DEFAULT_QUERY.sort) params.set("sort", query.sort);
  if (query.descending !== natural) params.set("dir", query.descending ? "desc" : "asc");
  if (query.compare.length) params.set("compare", query.compare.join(","));
  if (query.x !== DEFAULT_QUERY.x) params.set("x", query.x);
  if (query.y !== DEFAULT_QUERY.y) params.set("y", query.y);
  if (query.view !== DEFAULT_QUERY.view) params.set("view", query.view);
  if (query.colour !== DEFAULT_QUERY.colour) params.set("colour", query.colour);
  if (query.size !== DEFAULT_QUERY.size) params.set("size", query.size);
  return params.toString();
}

/** Listing unavailable companies only expands coverage. */
export const isFiltered = (query: ScreenQuery) => filterParams({ ...query, closed: false }).size > 0;

/** Keep view, axes, sort, columns and comparison when clearing a screen. */
export const clearFilters = (query: ScreenQuery): ScreenQuery => ({ ...query, ...DEFAULT_FILTERS });

export const SCREENS: { id: string; label: string; filters: Partial<ScreenFilters> }[] = [
  { id: "deep-value", label: "Deep Value", filters: { gap: { min: 0.2, max: 1.0 }, priceEarnings: { min: null, max: 18 } } },
  { id: "quality", label: "Quality Compounders", filters: { roeMin: 0.2, marginMin: 0.25, growthMin: 0.08, netDebtToEbitdaMax: 2.5 } },
  {
    id: "garp", label: "GARP",
    filters: { growthMin: 0.15, evEbitda: { min: null, max: 20 }, priceEarnings: { min: null, max: 25 }, roeMin: 0.15, netDebtToEbitdaMax: 3 },
  },
  { id: "income", label: "Income & Value", filters: { yieldMin: 0.03, gap: { min: 0.1, max: null }, priceEarnings: { min: null, max: 20 } } },
  { id: "specialist", label: "Specialist Models", filters: { kind: "specialist" } },
  {
    id: "lbo", label: "LBO Candidates",
    filters: {
      kind: "operating", marketCapMax: 35e9, evEbitda: { min: null, max: 12 },
      marginMin: 0.2, netDebtToEbitdaMax: 3, priceEarnings: { min: null, max: 25 },
    },
  },
  { id: "featured", label: "Featured", filters: { featured: true } },
];

export const applyScreen = (query: ScreenQuery, id: string): ScreenQuery => ({
  ...clearFilters(query),
  ...SCREENS.find((screen) => screen.id === id)?.filters,
});

/** Compare just the filters, independent of the way the same cohort is displayed. */
export function activeScreen(query: ScreenQuery): string | null {
  const mine = filterParams(query).toString();
  return SCREENS.find(({ filters }) => filterParams({ ...DEFAULT_FILTERS, ...filters }).toString() === mine)?.id ?? null;
}

/** A clean first look, independent of the table's last sort order. */
export function defaultCompany(rows: readonly ScreenRow[]): ScreenRow | undefined {
  let largest: ScreenRow | undefined;
  for (const row of rows) {
    if (!row.featured || row.state !== "open") continue;
    if (row.ticker === "MSFT") return row;
    if (!largest || (row.marketCap !== null && (largest.marketCap === null || row.marketCap > largest.marketCap))) largest = row;
  }
  return largest ?? rows[0];
}

const within = (value: number | null, range: Range): boolean =>
  (range.min === null && range.max === null) || (value !== null && (range.min === null || value >= range.min) && (range.max === null || value <= range.max));

/** The rows a view shows, unsorted. A filter on a figure leaves out a company that has no such figure. */
export function filterRows(rows: readonly ScreenRow[], query: ScreenFilters): ScreenRow[] {
  const search = query.search.trim().toLowerCase();
  const band = CAP_BANDS.find((entry) => entry.id === query.cap) ?? null;
  return rows.filter((row) => {
    if (row.state === "closed" && !query.closed) return false;
    if (row.state === "review" && !query.review) return false;
    if (query.featured && !row.featured) return false;
    if (query.kind && (query.kind === "specialist" ? row.kind === "operating" : row.kind !== query.kind)) return false;
    if (search && ![row.ticker, row.name, row.group, row.sector].some((text) => text?.toLowerCase().includes(search))) return false;
    if (query.sectors.length > 0 && !query.sectors.includes(slug(row.sector))) return false;
    if (query.industry && slug(row.group ?? "") !== query.industry) return false;
    if (band && !(row.marketCap !== null && row.marketCap >= band.min && row.marketCap < band.max)) return false;
    if (query.marketCapMax !== null && !(row.marketCap !== null && row.marketCap <= query.marketCapMax)) return false;
    if (query.value && !(row.gap !== null && (query.value === "above" ? row.gap > 0 : row.gap < 0))) return false;
    if (query.book && !(row.priceToBook !== null && row.priceToBook > 0 && row.priceToBook < 1)) return false;
    if (!within(row.gap, query.gap) || !within(row.priceToBook, query.priceToBook)) return false;
    if (!within(row.evEbitda, query.evEbitda)) return false;
    if (!within(row.priceEarnings, query.priceEarnings)) return false;
    if (query.growthMin !== null && !(row.growth !== null && row.growth >= query.growthMin)) return false;
    if (query.marginMin !== null && !(row.margin !== null && row.margin >= query.marginMin)) return false;
    if (query.roeMin !== null && !(row.returnOnEquity !== null && row.returnOnEquity >= query.roeMin)) return false;
    if (query.yieldMin !== null && !(row.dividendYield !== null && row.dividendYield >= query.yieldMin)) return false;
    if (query.netDebtToEbitdaMax !== null && !(row.netDebtToEbitda !== null && row.netDebtToEbitda <= query.netDebtToEbitdaMax)) return false;
    // One unit of roundoff at parity covers division followed by subtraction (80 / 100 - 1 at a -20% limit).
    if (query.offHighMax !== null && !(row.offHigh !== null && row.offHigh <= query.offHighMax + Number.EPSILON)) return false;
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
    if (key === "method") {
      if (!a.method || !b.method) return a.method === b.method ? byName(a, b) : a.method ? -1 : 1;
      return sign * a.method.localeCompare(b.method, "en") || byName(a, b);
    }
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

/** What a set of rows says in one line: how many, their medians, and how many values are above the price. */
export interface ScreenSummary {
  count: number;
  medians: Record<Metric, number | null>;
  /** Companies with a value to set against a price. */
  withValue: number;
  valueAbove: number;
  withheld: number;
}

export function summarise(rows: readonly ScreenRow[]): ScreenSummary {
  const medians = Object.fromEntries(METRICS.map((metric) => [metric, median(rows.map((row) => row[metric]))])) as Record<Metric, number | null>;
  const gaps = rows.map((row) => row.gap).filter((gap): gap is number => gap !== null);
  return {
    count: rows.length,
    medians,
    withValue: gaps.length,
    valueAbove: gaps.filter((gap) => gap > 0).length,
    withheld: rows.filter((row) => row.withheld).length,
  };
}

/** Why a figure is a dash, in words, for its title and for a screen reader. Never a zero: a missing figure is a dash. */
export function missingReason(row: ScreenRow, metric: Metric): string {
  if (row.state === "closed") return row.note ?? "Does not open";
  if (row.withheld && row.note && ["value", "gap", "margin", "evEbitda", "priceEarnings"].includes(metric)) return row.note;
  const operating = row.kind === "operating";
  if (metric === "offHigh") return "A saved price and positive 52-week high are required";
  if (metric === "netDebtToEbitda") return operating
    ? "Requires saved net debt and other claims and positive LTM EBITDA"
    : "Net Debt / EBITDA is only measured for operating companies";
  if ((metric === "value" || metric === "gap") && (!row.method || row.method === "Partial SOTP") && row.note) return row.note;
  if (metric === "priceEarnings" && row.kind === "reit") return "No positive FFO per share is available for this REIT";
  if ((metric === "value" || metric === "gap") && row.state === "lens") return "Valued on a different lens: its page leads with the comparables";
  if (metric === "value" || metric === "gap")
    return `${row.method ?? "Its method"} gives no positive value on its starting assumptions`;
  // A bank, insurer, REIT or holding company is not valued on EBITDA or revenue: these are an operating company's measures.
  if (!operating && metric === "evEbitda") return `No EV / EBITDA: ${KIND_LABEL[row.kind]} is not valued on its EBITDA`;
  if (!operating && (metric === "growth" || metric === "margin")) return `Not measured for ${KIND_LABEL[row.kind]}: its revenue and EBITDA are not how it is valued`;
  if (metric === "evEbitda") return "No EV / EBITDA: EBITDA is not positive";
  if (metric === "priceEarnings") return "No P / E: earnings are not positive";
  if (metric === "priceToBook") return "No P / B: common book value is not positive, or the filings give no count of shares outstanding";
  if (metric === "dividendYield") return "No dividend yield: the filings state no dividends paid, or no count of shares outstanding";
  if (metric === "returnOnEquity") return "No return on equity: common equity is not positive, or not in the filings";
  return "Not available from the filings";
}

/** Each figure's name as a column heads it and a chart's axis names it, and how it is written. */
export const METRIC_INFO: Record<Metric, { label: string; short: string; format: (value: number | null) => string; log?: boolean }> = {
  marketCap: {
    label: "Market Cap, $ billions",
    short: "Market Cap",
    format: (value) => (value === null ? "—" : `$${(value / 1e9).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}bn`),
    log: true,
  },
  price: { label: "Share price", short: "Price", format: perShare, log: true },
  value: { label: "Model value per share, base case", short: "Model value", format: perShare, log: true },
  gap: { label: "Model vs. Price (model value ÷ price − 1)", short: "Model vs. Price", format: (value) => signedPercent(value) },
  // Multiples run from a few times to over a thousand: on a log axis the middle has room.
  evEbitda: { label: "EV / EBITDA, last twelve months", short: "EV / EBITDA", format: (value) => multiple(value), log: true },
  priceEarnings: { label: "Price / earnings, LTM (P / FFO for REITs)", short: "P / E", format: (value) => multiple(value), log: true },
  netDebtToEbitda: {
    label: "Net debt and other claims / LTM EBITDA",
    short: "Net Debt / EBITDA",
    format: (value) => multiple(value).replace(/^\((.+)\)$/, "−$1"),
  },
  offHigh: { label: "Price vs. 52-week high", short: "From 52W high", format: (value) => signedPercent(value) },
  growth: { label: "Revenue growth, latest fiscal year", short: "Revenue growth", format: (value) => percent(value) },
  margin: { label: "EBITDA margin, last twelve months", short: "EBITDA margin", format: (value) => percent(value) },
  priceToBook: { label: "Price / book value", short: "P / B", format: (value) => multiple(value), log: true },
  dividendYield: { label: "Dividend yield, last twelve months", short: "Dividend yield", format: (value) => percent(value) },
  returnOnEquity: { label: "Return on equity, last twelve months", short: "ROE", format: (value) => percent(value) },
};
