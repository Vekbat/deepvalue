import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";
import type { MarketQuote } from "@/data/providers/types";
import { benchmark } from "../kinds/parts/benchmarkSnapshot";
import day from "../fixtures/specialist-2026-12-08.json";

export { day as dec8 };

// Price-dependent inputs only, from e8c52acd. Re-evaluate the same filed statements
// and the same methods as the rolling tests. Never read model values out of a fixture.
const beta: Record<string, number> = { KKR: 1.248, APO: 1.248, ARES: 1.248, BX: 1.288, "BRK-B": 0.984, ESS: 0.678, WELL: 0.635 };

export function historicalQuote(quote: MarketQuote): MarketQuote {
  const price = day.prices[quote.ticker as keyof typeof day.prices];
  if (!(price > 0)) throw Error(`No historical close for ${quote.ticker}`);
  return { ticker: quote.ticker, price, asOf: day.asOf, source: "Yahoo Finance", yearHigh: null, yearLow: null, marketCap: null };
}

export function historicalContext(context: KindContext): KindContext {
  const { ticker, reference } = context;
  const peerFigures: Record<string, KindPeerFigures> = {};
  for (const symbol of reference.peers) {
    const saved = day.peers[symbol as keyof typeof day.peers];
    if (!saved) throw Error(`Missing December 8 peer ${symbol}`);
    peerFigures[symbol] = { ...reference.peerFigures[symbol], ...saved, priceAsOf: day.asOf };
  }
  const benchmarks = Object.fromEntries([
    ...Object.entries(day.evEbitda).map(([t, evEbitda]) => [t, benchmark(t, { evEbitda }, day.asOf)]),
    ...["BX", "APO", "ARES", "KKR", "PRU", "GL", "PFG", "MET", "AFL"].map(t =>
      [t, benchmark(t, day.peers[t as keyof typeof day.peers].figures, day.asOf)]),
  ]);
  return { ...context, reference: {
    ...reference, peerFigures, ...(reference.benchmarks && { benchmarks }),
    ...(beta[ticker] && { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423,
      peerBeta: beta[ticker], peerBetaBasis: "December 8 saved levered peer beta, e8c52acd" }),
  } };
}

export function median(values: number[]) {
  if (!values.length || !values.every(Number.isFinite)) throw Error("Missing peer multiple");
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}

// September 2026 filings, USD millions and millions of shares. The implied FRE
// multiple solves for the fee business after removing all other parts. Performance
// fees receive the 30% haircut, and BX's recurring carry remains excluded.
export function managerValues(prices: { BX: number; APO: number; ARES: number }, atheneBook: number) {
  const bx = (prices.BX * 1243.405297 + 15034.166 - 3037.534 - 15704.614 - 6288.396 * 0.7)
    / (2292.348 + 2421.308 + 1417.636 + 307.47);
  const ares = (prices.ARES * 340.06934 + 4778.244 - 597.705 - 1429.385 - 1027.06 * 0.7)
    / (2018.488 + 596.421 + 209.465 + 67.64 + 30.069);
  const apo = (prices.APO * 590.668684 + 5936 - 4004 - 3317 - 848 * 0.7 - 18171 * atheneBook) / 3005;
  const kkrFee = median([bx, ares, apo]);
  const kkrPartial = (4518.513 * kkrFee + 2627.793 * 0.7 + 14310.742 - 9336.965 + 5735.851) / 917.688263;
  return { bx, ares, apo, kkrFee, kkrPartial };
}

// LTM Sep 2026. The three annual minority profits are capitalised at the
// parent's P/E, bounded at 25x and three times minority book. USD.
export function blackRockClaims(price: number) {
  return -137e6 + Math.min(3 * 9644e6, (174e6 + 143e6 + 389e6) / 3 * Math.min(25, price * 154606029 / 6912e6));
}

export function rowe(price: number) {
  const shares = 213325929 + 17668 * Math.max(0, 1 - 68.49 / price);
  const capital = price * shares;
  const minority = Math.min(3 * 1242.1e6, (47e6 + 35.7e6 + 121.2e6) / 3 * Math.min(25, capital / 2187.8e6));
  return {
    shares, priceToBook: Number((capital / 11370.5e6).toFixed(2)),
    priceEarnings: Number((capital / 2187.8e6).toFixed(2)),
    dividendYield: Number((1141e6 / capital).toFixed(4)),
    evEbitda: Number(((capital - 3774.3e6 + minority) / 3181.5e6).toFixed(2)),
  };
}
