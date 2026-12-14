/**
 * Regression betas from confirmed daily total-return closes against the S&P 500.
 * Two years of weekly returns and five years of monthly returns, aligned on the final
 * trading session of each period, and unlevered on the saved price date (Hamada).
 *
 * --only TICKER ... also measures peers without a beta; --refresh-peers measures every
 * named peer. --monthly-only keeps the weekly measurement and its leverage basis.
 */

import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials } from "../../src/data/model";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import { periodClosed, periodEndSession, weekLabel } from "../../src/data/reference/closedPeriods";
import type { RegressionBeta } from "../../src/data/reference/betas";
import { effectiveTaxRate } from "../../src/engines/shared/defaults";
import { latest } from "../../src/engines/shared/financials";
import { industrialDebt, shareCount } from "../../src/workspace/capital";
import { startingPeers } from "../../src/workspace/peers";
import {
  createYahooMarketProvider, isMarketDate, marketPrice, requirePublicMarketFeed, usMarketSecurity, validateMarketHistory,
  type MarketHistory, type MarketHistoryRequest, type MarketSecurity,
} from "../refresh/marketData";
import { fundingEvidence } from "../refresh/fundingEvidence";
import { DEMO_DIR, readManifest } from "./manifest";

const OUT = fileURLToPath(new URL("../../src/data/reference/betas.json", import.meta.url));
const PEERS_PATH = `${DEMO_DIR}peers.json`;
export const INDEX = "^GSPC";
export const MIN_OBSERVATIONS = 52;
export const MIN_MONTHS = 36;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface DatedClose {
  date: string;
  close: number;
  sessionEnd?: string;
}

interface ConfirmedClose extends DatedClose {
  sessionEnd: string;
}

/** Reader compatibility for label-only historical bars. The current writer uses daily endpoints. */
export function closedBars(bars: DatedClose[], asOf: string): DatedClose[] {
  return bars.filter(({ date, sessionEnd }) => periodClosed(date, asOf, sessionEnd));
}

function yearsBefore(asOf: string, years: number): string {
  const date = new Date(asOf);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

export function betaHistoryRequest(security: MarketSecurity, through: string): MarketHistoryRequest {
  if (!isMarketDate(through)) throw new Error(`Invalid beta quote date for ${security.ticker}: ${through}.`);
  return { security, from: yearsBefore(through, 5), through };
}

export function benchmarkHistoryRequest(request: MarketHistoryRequest): MarketHistoryRequest {
  return { ...request, security: usMarketSecurity(INDEX) };
}

function periodCloses(history: MarketHistory, through: string, interval: "week" | "month"): ConfirmedClose[] {
  const from = yearsBefore(through, interval === "week" ? 2 : 5);
  const endpoints: ConfirmedClose[] = [];
  for (const bar of history.bars) {
    if (bar.date < from) continue;
    const label = interval === "week" ? weekLabel(bar.date) : bar.date.slice(0, 7);
    if (periodEndSession(label) === bar.date) {
      endpoints.push({ date: label, sessionEnd: bar.date, close: bar.adjustedClose });
    }
  }
  return endpoints;
}

/** Every stock interval must have an index close on the same final session. */
export function pairedReturns(stock: readonly ConfirmedClose[], index: readonly ConfirmedClose[]): { stock: number[]; index: number[]; end: string | null; sessionEnd: string | null } {
  const benchmarks = new Map(index.map((bar) => [bar.date, bar]));
  const stockReturns: number[] = [];
  const indexReturns: number[] = [];
  let previousStock: ConfirmedClose | undefined;
  let previousIndex: ConfirmedClose | undefined;
  for (const bar of stock) {
    const benchmark = benchmarks.get(bar.date);
    if (!benchmark || benchmark.sessionEnd !== bar.sessionEnd) throw new Error(`Missing benchmark close for ${bar.sessionEnd}.`);
    if (previousStock && previousIndex) {
      stockReturns.push(bar.close / previousStock.close - 1);
      indexReturns.push(benchmark.close / previousIndex.close - 1);
    }
    previousStock = bar;
    previousIndex = benchmark;
  }
  return { stock: stockReturns, index: indexReturns, end: previousStock?.date ?? null, sessionEnd: previousStock?.sessionEnd ?? null };
}

/** The slope of a stock's returns on the index's: covariance ÷ index variance. */
export function regressionSlope(stock: number[], index: number[]): number | null {
  const n = stock.length;
  if (n < 2 || n !== index.length) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / n;
  const ms = mean(stock);
  const mi = mean(index);
  let covariance = 0;
  let variance = 0;
  for (let i = 0; i < n; i += 1) {
    covariance += (stock[i]! - ms) * (index[i]! - mi);
    variance += (index[i]! - mi) ** 2;
  }
  return variance > 0 ? covariance / variance : null;
}

export const unlever = (beta: number, debtToEquity: number, taxRate: number): number => beta / (1 + (1 - taxRate) * Math.max(debtToEquity, 0));
const round = (value: number) => Math.round(value * 1000) / 1000;

export interface BetaLeverage {
  debtToEquity: number;
  taxRate: number;
  basis: "gross" | "net";
}

export type BetaMeasurement =
  | { status: "measured"; beta: RegressionBeta; monthlyFallback: "short-monthly-history" | null }
  | { status: "short-weekly-history"; observations: number; firstSession: string }
  | { status: "unavailable-leverage" };

function regression(
  history: MarketHistory,
  benchmark: MarketHistory,
  through: string,
  interval: "week" | "month",
  leverage: BetaLeverage,
): { raw: number; unlevered: number; observations: number; end: string; sessionEnd: string } | null {
  const paired = pairedReturns(periodCloses(history, through, interval), periodCloses(benchmark, through, interval));
  const observations = paired.stock.length;
  if (observations < (interval === "week" ? MIN_OBSERVATIONS : MIN_MONTHS) || !paired.end || !paired.sessionEnd) return null;
  const slope = regressionSlope(paired.stock, paired.index);
  if (slope === null || !Number.isFinite(slope)) throw new Error(`Invalid ${interval}ly regression for ${history.symbol}.`);
  return { raw: round(slope), unlevered: round(unlever(slope, leverage.debtToEquity, leverage.taxRate)), observations, end: paired.end, sessionEnd: paired.sessionEnd };
}

/** Frozen-input entry point. Coverage and basis failures throw before fallback classification. */
export function measureBeta(request: MarketHistoryRequest, securityHistory: MarketHistory, benchmarkHistory: MarketHistory, leverage: BetaLeverage | null): BetaMeasurement {
  const { from, through } = request;
  if (from > betaHistoryRequest(request.security, through).from) throw new Error("The requested beta history does not cover the five-year window.");
  const market = validateMarketHistory(benchmarkHistoryRequest(request), benchmarkHistory);
  if (market.firstSession > from) throw new Error("The S&P 500 history does not cover the full regression window.");
  const security = validateMarketHistory(request, securityHistory);
  const observations = Math.max(periodCloses(security, through, "week").length - 1, 0);
  if (observations < MIN_OBSERVATIONS) return { status: "short-weekly-history", observations, firstSession: security.firstSession };
  if (!leverage || !Number.isFinite(leverage.debtToEquity) || leverage.debtToEquity < 0
      || !Number.isFinite(leverage.taxRate) || leverage.taxRate < 0 || leverage.taxRate > 1) return { status: "unavailable-leverage" };
  const weekly = regression(security, market, through, "week", leverage)!;
  const monthly = regression(security, market, through, "month", leverage);
  const { provider, symbol, exchangeTimezone, currency, adjustment, firstSession } = security;
  return {
    status: "measured", monthlyFallback: monthly ? null : "short-monthly-history",
    beta: {
      ...weekly, ...(monthly ? { monthly } : {}),
      // Preserve a small positive ratio (e.g. IBKR) even when three decimals would read as debt free.
      debtToEquity: round(leverage.debtToEquity) || leverage.debtToEquity, taxRate: round(leverage.taxRate),
      ...(leverage.basis === "net" ? { debtBasis: "net" as const } : {}),
      marketEvidence: {
        provider, symbol, benchmarkProvider: market.provider, benchmarkSymbol: market.symbol, exchangeTimezone, currency, adjustment, firstSession, from, through,
      },
    },
  };
}

/** Gross debt at the appropriate industrial basis, or unavailable if no debt figure exists. */
export function snapshotLeverage(snapshot: CompanySnapshot): BetaLeverage | null {
  if (!snapshot.quote || !marketPrice(snapshot.quote.price)) return null;
  const financials = toHistoricalFinancials(snapshot.financials);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const funding = sheet?.totalDebt == null ? fundingEvidence(snapshot) : null;
  const debt = sheet?.totalDebt == null ? funding?.debtUSD : industrialDebt(financials, sheet.totalDebt).debt;
  if (debt == null || !Number.isFinite(debt) || debt < 0) return null;
  const shares = funding?.economicUnits ?? shareCount(financials, snapshot.quote.price).shares;
  const equity = snapshot.quote.price * shares;
  if (!(equity > 0) || !Number.isFinite(equity)) return null;
  return { debtToEquity: debt / equity, taxRate: effectiveTaxRate(financials).rate, basis: "gross" };
}

/** The outside-peer fallback uses positive net claims and a 21% tax assumption. */
export function outsidePeerLeverage(peer: SavedPeers["peers"][string]): BetaLeverage | null {
  const price = peer.quote?.price;
  const shares = peer.figures.dilutedShares;
  const debt = peer.figures.netDebtAndOtherClaims;
  if (!marketPrice(price) || !marketPrice(shares) || debt == null || !Number.isFinite(debt)) return null;
  return { debtToEquity: Math.max(debt, 0) / (price * shares), taxRate: 0.21, basis: "net" };
}

export function onlyTickers(named: ReadonlySet<string>, measurable: readonly string[], peersOf: (ticker: string) => readonly string[], hasBeta: (ticker: string) => boolean, refreshPeers = false): string[] {
  const peers = new Set([...named].flatMap((ticker) => peersOf(ticker)));
  return measurable.filter((ticker) => named.has(ticker) || (peers.has(ticker) && (refreshPeers || !hasBeta(ticker))));
}

export async function runBetas(args: string[]): Promise<void> {
  // --monthly-only can rewrite the file even when no measured ticker is eligible.
  requirePublicMarketFeed("Yahoo Finance");
  const onlyAt = args.indexOf("--only");
  const only = onlyAt < 0 ? null : new Set(args.slice(onlyAt + 1).filter((arg) => !arg.startsWith("--")).map((arg) => arg.toUpperCase()));
  const monthlyOnly = args.includes("--monthly-only");
  const refreshPeers = args.includes("--refresh-peers");
  const dryRun = args.includes("--dry-run");
  const manifest = await readManifest();
  const companies = manifest.entries.filter((e) => e.state !== "not-covered" && (e.capturedAt || e.featured)).map((e) => e.ticker);
  const peers = JSON.parse(await readFile(PEERS_PATH, "utf8")) as SavedPeers;
  const outside = Object.keys(peers.peers).filter((ticker) => !companies.includes(ticker));
  const existing = JSON.parse(await readFile(OUT, "utf8")) as { betas: Record<string, RegressionBeta> };
  const sicOf = new Map(manifest.entries.map((entry) => [entry.ticker, entry.sic]));
  const all = only
    ? onlyTickers(only, [...companies, ...outside], (ticker) => startingPeers(ticker, sicOf.get(ticker)).tickers, (ticker) => Boolean(existing.betas[ticker]), refreshPeers)
    : [...companies, ...outside];
  if (!all.length || new Set(all).size !== all.length || [...(only ?? [])].some((ticker) => !all.includes(ticker))) throw new Error("Invalid beta coverage for the selected universe.");
  const betas: Record<string, RegressionBeta> = { ...existing.betas };
  const provider = createYahooMarketProvider();
  const benchmarks = new Map<string, MarketHistory>();
  const fallbacks: string[] = [];
  for (const ticker of all) {
    const saved = existing.betas[ticker];
    if (monthlyOnly && !saved) continue;
    const snapshot = companies.includes(ticker) ? JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot : null;
    const quote = snapshot ? snapshot.quote : peers.peers[ticker]?.quote;
    const asOf = quote?.asOf;
    if (!asOf) throw new Error(`${ticker}: no dated close for beta measurement.`);
    const request = betaHistoryRequest(usMarketSecurity(ticker), asOf);
    let index = benchmarks.get(asOf);
    if (!index) {
      index = await provider.history(benchmarkHistoryRequest(request));
      benchmarks.set(asOf, index);
      await sleep(250);
    }

    let leverage = snapshot ? snapshotLeverage(snapshot) : null;
    if (monthlyOnly && saved) {
      leverage = { debtToEquity: saved.debtToEquity, taxRate: saved.taxRate, basis: saved.debtBasis ?? "gross" };
    } else if (!snapshot && peers.peers[ticker]) {
      leverage = outsidePeerLeverage(peers.peers[ticker]!);
    }
    const history = await provider.history(request);
    await sleep(250);
    const result = measureBeta(request, history, index, leverage);
    if (result.status !== "measured") {
      fallbacks.push(`${ticker} (${result.status}${result.status === "short-weekly-history" ? `, listed ${result.firstSession}` : ""})`);
      if (!monthlyOnly) delete betas[ticker];
      continue;
    }
    if (result.monthlyFallback) fallbacks.push(`${ticker} (${result.monthlyFallback}, listed ${history.firstSession})`);
    if (monthlyOnly && saved) {
      const { monthly: previousMonthly, ...weekly } = saved;
      if (result.beta.monthly) betas[ticker] = { ...weekly, monthly: result.beta.monthly };
      else if (previousMonthly) betas[ticker] = weekly;
    } else {
      betas[ticker] = result.beta;
    }
  }
  if (!only && !monthlyOnly) for (const ticker of Object.keys(betas)) if (!all.includes(ticker)) delete betas[ticker];
  const ends = Object.values(betas).map((beta) => beta.end).sort();
  const sessionEnds = Object.values(betas).flatMap((beta) => beta.sessionEnd ? [beta.sessionEnd] : []).sort();
  const output = {
    source: "Yahoo Finance adjusted daily closes; regressed on the S&P 500 index (^GSPC)",
    url: "https://finance.yahoo.com/quote/%5EGSPC/history/",
    method: "Two years of weekly returns and five years of monthly returns, with 52 and 36 minimum paired returns respectively. Each period ends on the last exchange session. Beta is covariance with the index divided by its variance. Hamada unlevering uses the saved equity price and diluted shares, industrial gross debt and effective tax rate, or net claims and a 21% rate for outside peers. Available weekly and monthly unlevered slopes are blended equally.",
    windowEnd: ends.at(-1) ?? null,
    windowSessionEnd: sessionEnds.at(-1) ?? null,
    retrieved: new Date().toISOString().slice(0, 10),
    betas: Object.fromEntries(Object.entries(betas).sort(([a], [b]) => a.localeCompare(b))),
  };
  if (!dryRun) {
    const temp = `${OUT}.${process.pid}.tmp`;
    try {
      await writeFile(temp, `${JSON.stringify(output, null, 1)}\n`, { flag: "wx" });
      await rename(temp, OUT);
    } finally {
      await rm(temp, { force: true });
    }
  }
  console.log(`${Object.keys(betas).length} betas ${dryRun ? "measured" : "written"}; ${fallbacks.length} fallbacks: ${fallbacks.join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runBetas(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
