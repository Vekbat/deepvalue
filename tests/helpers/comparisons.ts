import type { ScreenRow as Base } from "@/components/landing/screen";
import type { ScreenRow } from "@/terminal/catalog";
import inputs from "../fixtures/comparisons-2026-12-08.json";

// Comparison inputs only, from 2230f1852b6036d540b102beb481a23ec5463733,
// Terminal 897dd8c02810da3d. Each record contains ticker, USD/share close,
// DCF and peer estimates (USD/share), review state, model and market cap (USD).
// Classifications and counts are intentionally absent. Do not refresh on a roll.
export const historicalRows = inputs.map(([ticker, price, dcf, evEbitda, state, kind, marketCap]) => ({
  ticker, price, valuation: { dcf, evEbitda }, state, kind, marketCap,
})) as ScreenRow[];

// Pre-comparison denominator and strict crossings. Work directly on the numeric
// inputs, without importing the app's comparison, sorting or filtering code.
export function comparisonGroups<T extends Base>(rows: T[]) {
  const below: T[] = [], above: T[] = [], opposite: T[] = [], equal: T[] = [];
  for (const row of rows) {
    const { price, valuation } = row;
    if (row.kind !== "operating" || !valuation || price == null) continue;
    const { dcf, evEbitda } = valuation;
    if (dcf == null || evEbitda == null || ![dcf, evEbitda, price].every(Number.isFinite)) continue;
    if (Math.min(dcf, evEbitda, price) <= 0) continue;
    if (Math.max(dcf, evEbitda) < price) below.push(row);
    else if (Math.min(dcf, evEbitda) > price) above.push(row);
    else if (dcf === price || evEbitda === price) equal.push(row);
    else opposite.push(row);
  }
  const eligible = below.length + above.length + opposite.length + equal.length;
  const review = opposite.filter((row) => row.state === "review").length;
  return { below, above, opposite, equal, eligible, review };
}
