import { parseCsv } from "@/data/documents/text";
import type { ScreenRow } from "./catalog";

export type Holding = { ticker: string; shares: number };
export type Mark = Pick<ScreenRow, "ticker" | "price" | "sector" | "country" | "value" | "method" | "state">;

export function parseHolding(symbol: string, quantity: string, rows: Mark[]): Holding {
  const ticker = symbol.trim().toUpperCase();
  const row = rows.find((r) => r.ticker === ticker);
  if (!row) throw new Error("Choose a ticker from the saved universe.");
  if (row.price === null || !Number.isFinite(row.price) || !(row.price > 0))
    throw new Error(ticker + " has no positive saved USD quote.");
  const shares = Number(quantity);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(quantity.trim()) || !(shares > 0) || shares > Number.MAX_SAFE_INTEGER)
    throw new Error("Use a positive share quantity without thousands separators.");
  return { ticker, shares };
}

/** Validate the entire import before the caller changes any positions. */
export function importHoldings(csv: string, rows: Mark[], current: Holding[]): Holding[] {
  if (csv.length > 100000) throw new Error("Choose a CSV smaller than 100 KB.");
  const [header, ...body] = parseCsv(csv);
  if (header?.length !== 2 || header.map((s) => s.trim().toLowerCase()).join(",") !== "ticker,shares")
    throw new Error("The first row must be ticker,shares.");
  const seen = new Set(current.map((h) => h.ticker));
  const result: Holding[] = [];
  for (const [i, line] of body.entries()) {
    if (line.length === 1 && !line[0].trim()) continue;
    try {
      if (line.length !== 2) throw new Error("Expected ticker and shares.");
      const item = parseHolding(line[0], line[1], rows);
      if (seen.has(item.ticker)) throw new Error(item.ticker + " already has a position. Edit it individually.");
      seen.add(item.ticker);
      result.push(item);
    } catch (err) {
      throw new Error("CSV row " + (i + 2) + " · " + (err as Error).message);
    }
  }
  if (!result.length) throw new Error("Add at least one position below the header.");
  return result;
}

/** The preview and the explicit add action use the same validated quantities. */
export function examplePositions(rows: Mark[]): Holding[] {
  return importHoldings("ticker,shares\nAPD,1\nLIN,1\nPPG,1", rows, []);
}

/** Keep small fractional positions editable and re-importable in decimal form. */
export function shareText(shares: number) {
  const [digits, exponent] = String(shares).split("e-");
  return exponent ? "0." + "0".repeat(Number(exponent) - 1) + digits.replace(".", "") : digits;
}

export type Scenario = {
  shockTicker: string; // empty applies to all holdings
  shock: number; // fractional price change
  targetTicker: string; // empty equal-weights all holdings
  target: number; // fractional weight
};

/** Long-only, fully invested. Freeze the share count and saved close for both
 * simulations. Model gaps are separate from hypothetical changes to prices. */
export function analyze<T extends Mark>(holdings: Holding[], rows: T[], scenario: Scenario) {
  if (holdings.length === 0) return null;
  if (new Set(holdings.map((h) => h.ticker)).size !== holdings.length) throw new Error("Duplicate ticker.");
  const { shockTicker, shock, targetTicker, target } = scenario;
  if (!Number.isFinite(shock) || shock < -1 || !Number.isFinite(target) || target < 0 || target > 1)
    throw new Error("Invalid scenario.");
  const universe = new Map(rows.map((r) => [r.ticker, r]));
  const marks = holdings.map(({ ticker, shares }) => {
    const issuer = universe.get(ticker);
    if (!issuer || issuer.price === null || !(issuer.price > 0) || !Number.isFinite(issuer.price))
      throw new Error(ticker + " has no valid saved quote. The portfolio cannot be marked.");
    if (!Number.isFinite(shares) || shares <= 0) throw new Error("Invalid share quantity.");
    const amount = shares * issuer.price;
    const value = Number.isFinite(issuer.value) ? issuer.value : null;
    return { ...issuer, value, price: issuer.price, shares, amount };
  });
  const total = marks.reduce((sum, p) => sum + p.amount, 0);
  if (!Number.isFinite(total) || total <= 0) throw new Error("Invalid portfolio size.");
  const selected = marks.find((p) => p.ticker === targetTicker);
  if (targetTicker && (!selected || (marks.length === 1 && target !== 1)))
    throw new Error("A partial target needs another position.");
  if (shockTicker && !marks.some((p) => p.ticker === shockTicker)) throw new Error("Unknown shock target.");
  const others = marks.filter((p) => p !== selected).reduce((sum, p) => sum + p.amount, 0);
  const positions = marks.map((p) => {
    const weight = p.amount / total;
    const targetWeight = !selected ? 1 / marks.length : p === selected ? target : ((1 - target) * p.amount) / others;
    const trade = total * targetWeight - p.amount;
    const impact = !shockTicker || shockTicker === p.ticker ? p.amount * shock : 0;
    const modelGap = p.value === null ? null : p.value / p.price - 1;
    return { ...p, weight, modelGap, impact, targetWeight, trade, quantityChange: trade / p.price };
  });
  function breakdown(field: "sector" | "country" | "method") {
    const result = new Map<string, number>();
    for (const p of positions) {
      const label = (field === "method" && p.modelGap === null ? null : p[field]) || "Unavailable";
      result.set(label, (result.get(label) ?? 0) + p.weight);
    }
    return [...result].sort((a, b) => b[1] - a[1]);
  }
  const covered = positions.filter((p) => p.modelGap !== null);
  const valued = covered.reduce((sum, p) => sum + p.amount, 0);
  // Missing estimates and review flags can overlap. Keep both distinct from
  // missing quotes, which prevent marking the portfolio in the first place.
  const uncoveredAmount = positions.reduce((sum, p) => sum + (p.modelGap === null ? p.amount : 0), 0);
  const reviewAmount = positions.reduce((sum, p) => sum + (p.state === "review" ? p.amount : 0), 0);
  return {
    total,
    positions,
    sectors: breakdown("sector"),
    countries: breakdown("country"),
    methods: breakdown("method"),
    concentration: positions.reduce((sum, p) => sum + p.weight ** 2, 0),
    covered: valued / total,
    coveredAmount: valued,
    uncovered: uncoveredAmount / total,
    uncoveredAmount,
    review: reviewAmount / total,
    reviewAmount,
    gap: valued > 0 ? covered.reduce((sum, p) => sum + p.amount * p.modelGap!, 0) / valued : null,
    impact: positions.reduce((sum, p) => sum + p.impact, 0),
    turnover: positions.reduce((sum, p) => sum + Math.abs(p.trade), 0) / (2 * total),
  };
}
