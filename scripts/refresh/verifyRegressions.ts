import assert from "node:assert/strict";
import { digest } from "../../src/data/contentDigest";
import { periodEndSession, weekLabel } from "../../src/data/reference/closedPeriods";
import { sessions } from "../../src/data/reference/exchangeCalendar";
import { INDEX, outsidePeerLeverage, snapshotLeverage } from "../universe/betas";
import type { calculateSecurities } from "./construct";
import type { MarketHistory } from "./marketData";

const rounded = (n: number) => Math.round(n * 1000) / 1000;
type Result = ReturnType<typeof calculateSecurities>;

// Derive the required endpoints from the exchange calendar, independently of
// which bars the producer selected. A missing close must never bridge periods.
function endpoints(session: string, years: number, label: (date: string) => string) {
  const start = String(Number(session.slice(0, 4)) - years) + session.slice(4);
  const from = new Date(start).toISOString().startsWith(start) ? start : start.slice(0, 8) + "28";
  return sessions(from, session).filter(day => day === periodEndSession(label(day)));
}

export function verifyRegressions(result: Result, history: (ticker: string) => MarketHistory, session: string) {
  const weekly = endpoints(session, 2, weekLabel);
  const monthly = endpoints(session, 5, day => day.slice(0, 7));
  assert(weekly.at(-1) === session && result.betas.windowSessionEnd === session &&
    result.betas.windowEnd === weekLabel(session), "Unexpected regression week");
  const counts = { weekly: 0, monthly: 0, shortWeekly: 0, shortMonthly: 0 };
  const tickers = [...Object.keys(result.snapshots), ...Object.keys(result.peers.peers)];
  assert(tickers.length && new Set(tickers).size === tickers.length, "Empty or overlapping beta universe");
  assert.deepEqual(Object.keys(result.hashes).sort(), [...tickers, INDEX].sort(), "Regression inputs differ");

  function closes(ticker: string) {
    const h = history(ticker);
    assert(h.symbol === ticker && digest(h) === result.hashes[ticker], ticker + " history mismatch");
    const prices = new Map(h.bars.map(b => [b.date, b.adjustedClose]));
    assert(prices.size === h.bars.length, ticker + " duplicate close");
    return { first: h.firstSession, price(day: string) {
      const p = prices.get(day);
      assert(p && Number.isFinite(p) && p > 0, ticker + " missing adjusted close " + day);
      return p;
    } };
  }
  const index = closes(INDEX);
  for (const ticker of tickers) {
    const stock = closes(ticker);
    const beta = result.betas.betas[ticker];
    const weeks = weekly.filter(day => day >= stock.first);
    const months = monthly.filter(day => day >= stock.first);
    const fallback = weeks.length < 53 ? "short-weekly-history" : months.length < 37 ? "short-monthly-history" : undefined;
    assert.equal(result.fallback[ticker], fallback, ticker + " invalid regression fallback");
    if (fallback === "short-weekly-history") {
      assert.equal(beta, undefined, ticker + " insufficient weekly history");
      counts.shortWeekly++;
      continue;
    }
    const funding = result.snapshots[ticker] ? snapshotLeverage(result.snapshots[ticker]) : outsidePeerLeverage(result.peers.peers[ticker]);
    assert(beta && funding, ticker + " missing leverage or beta");
    const { debtToEquity, taxRate, basis } = funding;
    assert(beta.debtToEquity === (rounded(debtToEquity) || debtToEquity) && beta.taxRate === rounded(taxRate) &&
      (beta.debtBasis ?? "gross") === basis, ticker + " leverage inputs differ");
    const multiplier = 1 + debtToEquity * (1 - taxRate);

    // Online centered cross-products use a different algorithm from the
    // producer's two-pass OLS. Round only the final published figures.
    function check(days: string[], label: string, row: NonNullable<typeof beta.monthly>) {
      let mx = 0, my = 0, variance = 0, covariance = 0;
      for (let i = 1; i < days.length; i++) {
        const x = index.price(days[i]) / index.price(days[i - 1]) - 1;
        const y = stock.price(days[i]) / stock.price(days[i - 1]) - 1;
        const dx = x - mx;
        mx += dx / i;
        my += (y - my) / i;
        variance += dx * (x - mx);
        covariance += dx * (y - my);
      }
      const slope = covariance / variance;
      assert(variance > 0 && Number.isFinite(slope) && row.raw === rounded(slope) &&
        row.unlevered === rounded(slope / multiplier) && row.observations === days.length - 1 &&
        row.end === label && row.sessionEnd === days.at(-1), ticker + " regression differs for " + label);
    }
    check(weeks, weekLabel(session), beta);
    counts.weekly++;
    if (fallback === "short-monthly-history") {
      assert.equal(beta.monthly, undefined, ticker + " insufficient monthly history");
      counts.shortMonthly++;
    } else {
      assert(beta.monthly, ticker + " missing monthly beta");
      check(months, months.at(-1)!.slice(0, 7), beta.monthly);
      counts.monthly++;
    }
  }
  assert.equal(Object.keys(result.betas.betas).length, counts.weekly, "Extra regressions");
  assert.equal(Object.keys(result.fallback).length, counts.shortWeekly + counts.shortMonthly, "Extra fallbacks");
  return counts;
}
