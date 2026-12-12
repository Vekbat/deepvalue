import type { ScreenRow, Metric } from "@/components/landing/screen";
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
};
export function split(row: ScreenRow) {
  const a = row.valuation?.dcf,
    b = row.valuation?.evEbitda,
    p = row.price;
  return a != null && b != null && p != null && Math.min(a, b, p) > 0 ? (a - p) * (b - p) < 0 : null;
}
export type Filter = { text: string; maxEV: string; minGrowth: string; scope: string; hideReview: boolean };
export const initial: Filter = { text: "", maxEV: "", minGrowth: "", scope: "Chemicals", hideReview: false };
export const specialty: Filter = {
  ...initial,
  text: "Specialty Chemicals",
  scope: "All companies",
  maxEV: "15",
  minGrowth: "0",
};
export function screenReason(r: ScreenRow, f: Filter) {
  if (f.hideReview && r.state === "review") return "Under review";
  if (f.maxEV !== "" && (r.evEbitda === null || r.evEbitda > Number(f.maxEV)))
    return r.evEbitda === null ? "Missing EV / EBITDA" : "Above maximum multiple";
  if (f.minGrowth !== "" && (r.growth === null || r.growth * 100 < Number(f.minGrowth) - 1e-9))
    return r.growth === null ? "Missing growth" : "Below minimum growth";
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
          : f.scope === "All companies",
  );
}
export type Sort = Metric | "ticker";
export function ranked(rows: ScreenRow[], field: Sort, desc: boolean) {
  return [...rows].sort((a, b) => {
    const l = a[field],
      r = b[field];
    if (l === null || r === null) return Number(l === null) - Number(r === null);
    return (
      (desc ? -1 : 1) * (typeof l === "number" && typeof r === "number" ? l - r : String(l).localeCompare(String(r)))
    );
  });
}
export function requestFilter(s: string): Filter | null {
  const text = s.trim().toLowerCase().replace(/[.?]$/, "");
  if (/^(show |find )?(method gaps|valuation disagreements)$/.test(text)) return { ...initial, scope: "Method gaps" };
  const m = text.match(
    /^(?:(?:show|find) )?specialty chemicals(?: companies)?(?: trading)? (?:at or below|up to|<=) (\d+(?:\.\d+)?)x?(?: (?:ev\s*\/\s*)?(?:ltm )?ebitda)?(?: (?:and|with) (?:nonnegative|non-negative|at least (-?\d+(?:\.\d+)?)%) (?:revenue|sales) growth(?: in the latest fiscal year)?)?$/,
  );
  return m ? { ...specialty, maxEV: m[1], minGrowth: text.includes("growth") ? (m[2] ?? "0") : "" } : null;
}
