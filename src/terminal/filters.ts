import { compareThreshold } from "@/components/landing/screen";
import type { ScreenRow, Metric } from "./catalog";
import { scale, units, METRIC_INFO } from "./catalog";
export const lists: Record<string, string[]> = {
  Chemicals: ["APD", "DD", "ECL", "IFF", "LIN", "PPG", "SHW", "ALB", "LYB", "DOW", "CTVA", "CF", "MOS"],
  "Electronic materials": ["Q", "DD", "GLW", "AMAT", "LRCX", "KLAC", "TER", "MPWR", "TXN", "AVGO", "MU", "NVDA"],
  "AI infrastructure": [
    "NVDA",
    "AVGO",
    "AMD",
    "MSFT",
    "GOOGL",
    "META",
    "AMZN",
    "VRT",
    "ETN",
    "CEG",
    "EQIX",
    "DLR",
    "ANET",
    "ORCL",
  ],
  "Power & utilities": ["CEG", "NEE", "DUK", "SO", "VST", "AEP", "ETR", "D", "EXC"],
  "Data centers": ["EQIX", "DLR", "VRT", "ETN", "PWR", "TT", "CARR", "ANET"],
  "Industrial gases": ["APD", "LIN"],
  "Energy transition": ["FSLR", "NEE", "ETN", "GEV", "PWR", "CEG", "ALB", "FCX"],
};
export const positions = ["below", "split", "above", "equal"] as const;
export type Position = (typeof positions)[number];
export const positionNames = { below: "Both below", split: "Disagree", above: "Both above", equal: "At close" };

/** Compare the saved, unrounded per-share figures. A touch is not a crossing. */
export function position(row: ScreenRow): Position | null {
  const a = row.valuation?.dcf,
    b = row.valuation?.evEbitda,
    p = row.price;
  if (a == null || b == null || p == null || ![a, b, p].every((v) => Number.isFinite(v) && v > 0)) return null;
  if (a === p || b === p) return "equal";
  if (a < p) return b < p ? "below" : "split";
  return b > p ? "above" : "split";
}
export function split(row: ScreenRow) {
  const status = position(row);
  return status == null ? null : status === "split";
}
export type Rule = { field: Metric; op: "<" | ">" | "<=" | ">="; limit: number | null };
export type Filter = {
  position?: Position;
  rules?: Rule[];
  country?: string;
  sector?: string;
  text: string;
  maxEV: string;
  minGrowth: string;
  scope: string;
  hideReview: boolean;
};
export const initial: Filter = { text: "", maxEV: "", minGrowth: "", scope: "All companies", hideReview: false };
export const specialty: Filter = {
  ...initial,
  text: "Specialty Chemicals",
  scope: "All companies",
  maxEV: "15",
};
export function screenReason(r: ScreenRow, f: Filter) {
  if (f.country && f.country !== r.country) return "Business address · " + (r.country ?? "unavailable");
  if (f.sector && f.sector !== r.sector) return "Sector · " + r.sector;
  for (const { field, op, limit } of f.rules ?? []) {
    if (limit == null) return "Enter a threshold";
    const v = r[field],
      label = METRIC_INFO[field].short;
    if (v == null) return "Missing " + label;
    const n = compareThreshold(v, limit / scale(field));
    if (!(op === ">" ? n > 0 : op === "<" ? n < 0 : op === ">=" ? n >= 0 : n <= 0))
      return label + " " + METRIC_INFO[field].format(v) + " fails " + op + " " + limit + units(field);
  }
  if (f.hideReview && r.state === "review") return "Under review";
  if (f.maxEV !== "" && (r.evEbitda === null || !(compareThreshold(r.evEbitda, Number(f.maxEV)) <= 0)))
    return r.evEbitda === null ? "Missing EV / EBITDA" : "Above maximum multiple";
  if (f.minGrowth !== "" && (r.growth === null || !(compareThreshold(r.growth, Number(f.minGrowth) / 100) >= 0)))
    return r.growth === null ? "Missing growth" : "Below minimum growth";
  if (f.position) {
    const status = position(r);
    if (!status) return "Requires a positive close and two positive estimates";
    if (status !== f.position) return positionNames[status];
  }
  return null;
}
export function findRows(rows: ScreenRow[], f: Filter, custom: Record<string, string[]>) {
  const ids = custom[f.scope] ?? lists[f.scope];
  const q = f.text.trim().toLowerCase();
  const group = rows.filter((row) => row.group?.toLowerCase() === q);
  const eligible = group.length
    ? group
    : rows.filter((r) => [r.ticker, r.name, r.group, r.sector].some((v) => v?.toLowerCase().includes(q)));
  return eligible.filter((r) =>
    Array.isArray(ids)
      ? ids.includes(r.ticker)
      : f.scope === "Method gaps"
        ? split(r)
        : f.scope === "Review queue"
          ? r.state === "review"
          : f.scope === "Sector models"
            ? r.kind !== "operating"
            : f.scope === "All companies",
  );
}
/** Older local and shared screens encoded the crossing as a coverage list. */
export function normalizeFilter(f: Filter): Filter {
  return f.scope === "Method gaps" ? { ...f, scope: "All companies", position: "split" } : f;
}

export function screenRows(
  rows: ScreenRow[],
  raw: Filter,
  custom: Record<string, string[]>,
  sort: Sort,
  desc: boolean,
) {
  const f = normalizeFilter(raw);
  const scope = findRows(rows, f, custom);
  // The denominator must reflect every other rule before applying the position test.
  const withoutPosition = { ...f, position: undefined };
  const excluded: { row: ScreenRow; reason: string }[] = [];
  const universe: ScreenRow[] = [];
  const groups: Record<Position, ScreenRow[]> = { below: [], split: [], above: [], equal: [] };
  for (const row of scope) {
    const reason = screenReason(row, withoutPosition);
    if (reason) {
      excluded.push({ row, reason });
      continue;
    }
    universe.push(row);
    const status = position(row);
    if (status) groups[status].push(row);
  }
  const eligible = positions.reduce((n, key) => n + groups[key].length, 0);
  const visible = ranked(f.position ? groups[f.position] : universe, sort, desc);
  const flagged = visible.filter((row) => row.state === "review").length;
  return { visible, groups, eligible, excluded, flagged, total: universe.length };
}
export type Screen = ReturnType<typeof screenRows>;
export type Sort = Metric | "ticker";
export function ranked(rows: ScreenRow[], field: Sort, desc: boolean) {
  return [...rows].sort((a, b) => {
    const l = a[field],
      r = b[field];
    if (l === null || r === null) return Number(l === null) - Number(r === null);
    return (
      (desc ? -1 : 1) *
      (typeof l === "number" && typeof r === "number" ? l - r : String(l).localeCompare(String(r)))
    );
  });
}
export function requestFilter(s: string): Filter | null {
  const text = s.trim().toLowerCase().replace(/[.?]$/, "");
  if (/^(show |find )?(method gaps|valuation disagreements)$/.test(text)) return { ...initial, position: "split" };
  // Preserve the legacy shorthand and its inclusive bounds.
  const m = text.match(
    /^(?:(?:show|find) )?specialty chemicals(?: companies)?(?: trading)? (?:at or below|up to|<=) (\d+(?:\.\d+)?)x?(?: (?:ev\s*\/\s*)?(?:ltm )?ebitda)?(?: (?:and|with) (?:nonnegative|non-negative|at least (-?\d+(?:\.\d+)?)%) (?:revenue|sales) growth(?: in the latest fiscal year)?)?$/,
  );
  if (m) return { ...specialty, maxEV: m[1], minGrowth: text.includes("growth") ? (m[2] ?? "0") : "" };
  return compound(text);
}

// Parse complete clauses only. Unsupported periods and units invalidate the
// request instead of broadening the screen by skipping a condition.
const aliases: Record<string, Metric> = {
  "ev/ebitda": "evEbitda",
  "ev/ltm ebitda": "evEbitda",
  "ev/revenue": "evSales",
  "ev/sales": "evSales",
  "net leverage": "leverage",
  "interest coverage": "coverage",
  "ebitda margin": "margin",
  "ebitda margins": "margin",
  "sales growth": "growth",
  "revenue growth": "growth",
  "fy revenue growth": "growth",
  "ebitda growth": "ebitdaGrowth",
  "gross margin": "gross",
  "free cash flow yield": "fcfYield",
  "fcf yield": "fcfYield",
  pe: "priceEarnings",
  "p/e": "priceEarnings",
  "p/ffo": "priceToFfo",
  "p/b": "priceToBook",
  roe: "returnOnEquity",
  roic: "roic",
  "dividend yield": "dividendYield",
  "market cap": "marketCap",
  "enterprise value": "enterprise",
  revenue: "revenue",
  "value gap": "gap",
  "valuation dispersion": "dispersion",
};
const ops: Record<string, Rule["op"]> = {
  below: "<",
  under: "<",
  above: ">",
  over: ">",
  "at least": ">=",
  "at most": "<=",
  "at or below": "<=",
  "at or above": ">=",
  "<": "<",
  ">": ">",
  "<=": "<=",
  ">=": ">=",
};
function compound(text: string): Filter | null {
  const scope =
    /^(?:find|show|screen) (us )?(?:(specialty chemicals|industrial gases|semiconductors|data center reits|electric utilities) )?companies (?:trading |with |where )?(.+)$/.exec(
      text.replace(/\s*\/\s*/g, "/"),
    );
  if (!scope) return null;
  const rules: Rule[] = [];
  for (const clause of scope[3].split(/\s*(?:,\s*(?:and )?|\band\b|\bwith\b)\s*/)) {
    const sign = /^(positive|negative|nonnegative) (.+)$/.exec(clause);
    if (sign) {
      const field = aliases[sign[2]];
      if (!field || !Object.hasOwn(aliases, sign[2])) return null;
      rules.push({ field, limit: 0, op: sign[1] === "positive" ? ">" : sign[1] === "negative" ? "<" : ">=" });
      continue;
    }
    const match =
      /^(?:(.+?) )?(at or below|at or above|below|under|above|over|at least|at most|<=|>=|<|>)\s*(\$?)(-?\d+(?:\.\d+)?)(x|%|bn|m)(?: (.+))?$/.exec(
        clause,
      );
    if (!match || !match[1] === !match[6]) return null;
    const name = match[1] || match[6];
    if (!Object.hasOwn(aliases, name)) return null;
    const field = aliases[name],
      unit = units(field);
    if (unit === "$m" ? !["bn", "m"].includes(match[5]) : !!match[3] || match[5] !== unit) return null;
    const limit = +match[4] * (match[5] === "bn" ? 1000 : 1);
    if (!Number.isFinite(limit)) return null;
    rules.push({ field, op: ops[match[2]], limit });
  }
  if (!rules.length || rules.length > 24) return null;
  return { ...initial, scope: "All companies", country: scope[1] ? "US" : "", text: scope[2] ?? "", rules };
}
