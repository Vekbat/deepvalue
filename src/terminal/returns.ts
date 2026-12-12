import type { Bar } from "./prices";

type Weight = { ticker: string; weight: number };
const returns = (levels: number[]) => levels.slice(1).map((value, i) => value / levels[i] - 1);
const centered = (values: number[]) => {
  const mean = values.reduce((total, n) => total + n, 0) / values.length;
  const offsets = values.map((n) => n - mean);
  return { offsets, squares: offsets.reduce((total, d) => total + d * d, 0) };
};

function stats(levels: number[], daily: boolean) {
  const series = returns(levels);
  let peak = levels[0],
    drawdown = 0;
  for (const n of levels) {
    peak = Math.max(peak, n);
    drawdown = Math.min(drawdown, n / peak - 1);
  }
  const volatility =
    daily && series.length >= 2 ? Math.sqrt((252 * centered(series).squares) / (series.length - 1)) : null;
  return { total: levels[levels.length - 1] / levels[0] - 1, drawdown, volatility };
}

/** Dated buy-and-hold study. Never backfill a holding, infer a prior weight
 * from today's shares, or join dissimilar trading calendars by row number. */
export function performance(bars: Bar[], start: string, positions: Weight[], benchmark = "") {
  const members = positions.map((p) => p.ticker);
  if (!members.length || new Set(members).size !== positions.length) throw new Error("Enter each position once.");
  if (
    positions.some((p) => !Number.isFinite(p.weight) || p.weight < 0 || p.weight > 1) ||
    Math.abs(positions.reduce((s, p) => s + p.weight, 0) - 1) > 1e-10
  )
    throw new Error("Starting weights must be nonnegative and total 100%.");
  if (!start) throw new Error("Select a date for the starting weights.");
  const tickers = new Set(benchmark ? [...members, benchmark] : members);
  const prices = new Map<string, Map<string, number>>();
  const dates = new Set<string>();
  for (const bar of bars) {
    if (bar.date < start || !tickers.has(bar.ticker)) continue;
    if (!Number.isFinite(bar.adjusted) || bar.adjusted <= 0) throw new Error("Adjusted prices must be positive.");
    const byDate = prices.get(bar.ticker) ?? new Map<string, number>();
    if (byDate.has(bar.date)) throw new Error("Duplicate adjusted close for " + bar.ticker + " on " + bar.date);
    dates.add(bar.date);
    byDate.set(bar.date, bar.adjusted);
    prices.set(bar.ticker, byDate);
  }
  const calendar = [...dates].sort();
  if (calendar[0] !== start || calendar.length < 2) throw new Error("Include the weight date and a later close.");
  const daily = calendar.every((date, i) => {
    const day = new Date(date).getUTCDay();
    return day > 0 && day < 6 && (!i || Date.parse(date) - Date.parse(calendar[i - 1]) <= 4 * 86400000);
  });
  function normalized(ticker: string) {
    const byDate = prices.get(ticker);
    return calendar.map((date) => {
      const adjusted = byDate?.get(date);
      if (!adjusted)
        throw new Error("Missing adjusted close for " + ticker + " on " + date + ". Align the series first.");
      const index = adjusted / byDate!.get(start)!;
      if (!Number.isFinite(index) || index <= 0) throw new Error("Invalid adjusted price ratio for " + ticker);
      return index;
    });
  }
  const portfolio = calendar.map(() => 0);
  const attribution = positions.map(({ ticker, weight }) => {
    const levels = normalized(ticker);
    levels.forEach((level, i) => {
      portfolio[i] += weight * level;
    });
    const change = levels[levels.length - 1] - 1;
    return { ticker, weight, change, contribution: change * weight, series: centered(returns(levels)) };
  });
  const comparison = benchmark ? normalized(benchmark) : null;
  // Look up pairs lazily so a large basket need not build a quadratic matrix
  // to inspect performance, and a flat series never reports a false zero.
  function correlation(i: number, j: number) {
    const a = attribution[i].series,
      b = attribution[j].series;
    if (calendar.length < 3 || a.squares < 1e-24 || b.squares < 1e-24) return null;
    const cross = a.offsets.reduce((sum, v, k) => sum + v * b.offsets[k], 0);
    return Math.min(1, Math.max(-1, cross / Math.sqrt(a.squares * b.squares)));
  }
  return {
    attribution,
    correlation,
    calendar,
    portfolio,
    comparison,
    daily,
    result: stats(portfolio, daily),
    reference: comparison ? stats(comparison, daily) : null,
  };
}
