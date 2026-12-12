/**
 * Regression betas for every company with a model and every saved outside peer: two years of weekly returns and
 * five years of monthly returns against the S&P 500 index, the slope of the one on the other in each, then
 * unlevered at the company's own debt ÷ market value of equity and tax rate. Written to
 * src/data/reference/betas.json; the app takes a company's starting beta from the median of its peers' blend of the
 * two (src/data/reference/betas.ts). Two years of weekly returns alone put Exxon at 0.08 and Duke at −0.13: one
 * calm stretch against an index driven by a few technology names. Five years of months see a whole cycle.
 *
 *   npx tsx scripts/universe/betas.ts                 every company and peer
 *   npx tsx scripts/universe/betas.ts --only HCA KO   only these, and those of their peers with no beta yet; the rest kept
 *   npx tsx scripts/universe/betas.ts --only HCA KO --refresh-peers   also re-measure their peers that have one
 *   npx tsx scripts/universe/betas.ts --monthly-only  add the five-year monthly betas, every weekly one kept as saved
 *
 * Source: weekly and monthly closes, adjusted for dividends and splits, from Yahoo Finance's public chart data (the source
 * scripts/universe/prices.ts reads), at most about four requests a second. Downloaded data is parsed as JSON
 * numbers only.
 *
 * Unlevering (Hamada): βu = β ÷ (1 + (1 − t) × D/E), D the latest balance sheet's total debt (for Deere, GM and
 * Caterpillar less the finance arm's receivables, as their net debt is taken; Ford's, PACCAR's and Textron's saved
 * debt is already the industrial business's), E the saved price × diluted shares, t the company's average
 * effective tax rate. A saved outside peer has no gross debt saved: its net claims ahead of the equity, when
 * positive, stand in for D.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials } from "../../src/data/model";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import type { RegressionBeta } from "../../src/data/reference/betas";
import { effectiveTaxRate } from "../../src/engines/shared/defaults";
import { latest } from "../../src/engines/shared/financials";
import { industrialDebt, shareCount } from "../../src/workspace/capital";
import { startingPeers } from "../../src/workspace/peers";
import { DEMO_DIR, readManifest } from "./manifest";

const OUT = fileURLToPath(new URL("../../src/data/reference/betas.json", import.meta.url));
const PEERS_PATH = `${DEMO_DIR}peers.json`;
export const INDEX = "^GSPC";
/** Fewer weekly returns than this and the slope says little. */
export const MIN_OBSERVATIONS = 52;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Weekly {
  date: string;
  close: number;
}

/** Yahoo labels weekly bars by their start, and may send an unfinished monthly bar.
 * Use only periods known to have ended at the saved quote. A date without a
 * period end is not a basis for including the rest of that week or month.
 */
export function closedBars(bars: Weekly[], asOf: string): Weekly[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(Date.parse(asOf))) return [];
  const latestWeekStart = new Date(Date.parse(asOf) - 6 * 86400000).toISOString().slice(0, 10);
  return bars.filter(({ date }) => date.length === 7 ? date < asOf.slice(0, 7) : date <= latestWeekStart);
}

/** Fewer monthly returns than this and the five-year slope is not used. */
export const MIN_MONTHS = 36;

/** Two years of weekly closes (or five years of monthly ones), adjusted for dividends and splits, oldest first. */
async function yahooWeekly(ticker: string, range: "2y" | "5y" = "2y", interval: "1wk" | "1mo" = "1wk"): Promise<Weekly[]> {
  // Yahoo writes a class of shares with a dash: BRK-B.
  const symbol = ticker.replace(/\./g, "-");
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (DeepValue beta snapshot)" } });
    if (response.ok) {
      const body = (await response.json()) as {
        chart?: { result?: { timestamp?: number[]; meta?: { exchangeTimezoneName?: string }; indicators?: { quote?: { close?: (number | null)[] }[]; adjclose?: { adjclose?: (number | null)[] }[] } }[] };
      };
      const result = body.chart?.result?.[0];
      const closes = result?.indicators?.adjclose?.[0]?.adjclose;
      if (!result?.timestamp || !closes) return [];
      const out: Weekly[] = [];
      result.timestamp.forEach((ts, i) => {
        const close = closes[i];
        if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) return;
        const day = new Date(ts * 1000).toLocaleDateString("en-CA", { timeZone: result.meta?.exchangeTimezoneName ?? "America/New_York" });
        // A monthly bar is matched to the index's by its month; the last bar of a series can carry the latest day.
        const date = interval === "1mo" ? day.slice(0, 7) : day;
        if (interval === "1mo" && out.at(-1)?.date === date) out.pop();
        out.push({ date, close });
      });
      return out;
    }
    if (response.status === 404) return [];
    await sleep(1500 * (attempt + 1));
  }
  throw new Error(`Yahoo Finance did not answer for ${ticker}.`);
}

/** Weekly returns on the dates both series have, in date order. */
export function pairedReturns(stock: Weekly[], index: Weekly[]): { stock: number[]; index: number[]; end: string | null } {
  const byDate = new Map(index.map((bar) => [bar.date, bar.close]));
  const both = stock.filter((bar) => byDate.has(bar.date));
  const s: number[] = [];
  const m: number[] = [];
  for (let i = 1; i < both.length; i += 1) {
    s.push(both[i]!.close / both[i - 1]!.close - 1);
    m.push(byDate.get(both[i]!.date)! / byDate.get(both[i - 1]!.date)! - 1);
  }
  return { stock: s, index: m, end: both.at(-1)?.date ?? null };
}

/** The slope of a stock's returns on the index's: covariance ÷ the index's variance. */
export function regressionSlope(stock: number[], index: number[]): number | null {
  const n = Math.min(stock.length, index.length);
  if (n < 2) return null;
  const mean = (xs: number[]) => xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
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

/** Hamada: the beta with the effect of debt taken out. */
export const unlever = (beta: number, debtToEquity: number, taxRate: number): number => beta / (1 + (1 - taxRate) * Math.max(debtToEquity, 0));

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;

interface Leverage {
  debtToEquity: number;
  taxRate: number;
  basis: "gross" | "net";
}

/** Debt ÷ market value of equity and the tax rate of a company with a model. */
function snapshotLeverage(snapshot: CompanySnapshot): Leverage | null {
  if (!snapshot.quote) return null;
  const financials = toHistoricalFinancials(snapshot.financials);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const shares = shareCount(financials, snapshot.quote.price).shares;
  const equity = snapshot.quote.price * shares;
  if (!(equity > 0)) return null;
  const debt = industrialDebt(financials, sheet?.totalDebt ?? 0).debt;
  return { debtToEquity: Math.max(debt, 0) / equity, taxRate: effectiveTaxRate(financials).rate, basis: "gross" };
}

/**
 * The companies a `--only` run measures: those named, and their peers that have no beta yet, so a new company's peer
 * median can be formed. A peer that has one is left as saved: measuring it again would move it to a later end date,
 * and with it the betas of every company whose peers it is in. `refreshPeers` measures those too.
 */
export function onlyTickers(named: ReadonlySet<string>, measurable: readonly string[], peersOf: (ticker: string) => readonly string[], hasBeta: (ticker: string) => boolean, refreshPeers = false): string[] {
  const peers = new Set([...named].flatMap((ticker) => peersOf(ticker)));
  return measurable.filter((ticker) => named.has(ticker) || (peers.has(ticker) && (refreshPeers || !hasBeta(ticker))));
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.includes("--only") ? new Set(args.slice(args.indexOf("--only") + 1).filter((a) => !a.startsWith("--")).map((a) => a.toUpperCase())) : null;
  const monthlyOnly = args.includes("--monthly-only");
  const refreshPeers = args.includes("--refresh-peers");
  const manifest = await readManifest();
  const companies = manifest.entries.filter((e) => e.state !== "not-covered" && (e.capturedAt || e.featured)).map((e) => e.ticker);
  const peers = JSON.parse(await readFile(PEERS_PATH, "utf8")) as SavedPeers;
  const outside = Object.keys(peers.peers).filter((t) => !companies.includes(t));

  let existing: { betas?: Record<string, RegressionBeta> } = {};
  try {
    existing = JSON.parse(await readFile(OUT, "utf8")) as typeof existing;
  } catch {
    existing = {};
  }
  const sicOf = new Map(manifest.entries.map((e) => [e.ticker, e.sic]));
  const all = only
    ? onlyTickers(only, [...companies, ...outside], (t) => startingPeers(t, sicOf.get(t)).tickers, (t) => Boolean(existing.betas?.[t]), refreshPeers)
    : [...companies, ...outside];
  if (only) {
    const added = all.filter((t) => !only.has(t));
    if (added.length) console.log(`Peers with no beta yet${refreshPeers ? ", or re-measured with --refresh-peers" : ""}: ${added.join(", ")}`);
  }
  // Every saved beta is the starting point, so one the source cannot measure this time (a failed request, too few
  // weeks) stays as saved instead of being dropped; a company no longer listed loses its beta below.
  const betas: Record<string, RegressionBeta> = { ...(existing.betas ?? {}) };

  const index = await yahooWeekly(INDEX);
  if (index.length < MIN_OBSERVATIONS) throw new Error("Too few weekly closes for the S&P 500 index.");
  await sleep(250);
  const indexMonthly = await yahooWeekly(INDEX, "5y", "1mo");
  if (indexMonthly.length < MIN_MONTHS) throw new Error("Too few monthly closes for the S&P 500 index.");
  await sleep(250);
  console.log(`S&P 500: ${index.length} weekly closes, ${index[0]!.date} to ${index.at(-1)!.date}; ${all.length} companies`);

  const skipped: string[] = [];
  // A request that failed after its retries, and a company whose weekly series came back but whose monthly one did
  // not: both keep the saved beta whole, so the two series and their leverage stay from one run.
  const failed: string[] = [];
  const partial: string[] = [];
  for (const ticker of all) {
    try {
      const snapshot = companies.includes(ticker)
        ? JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot
        : null;
      const asOf = (snapshot ? snapshot.quote : peers.peers[ticker]?.quote)?.asOf;
      if (!asOf) {
        skipped.push(ticker + " (no dated close)");
        continue;
      }
      // Monthly only: the saved weekly beta stays, and the monthly one is unlevered at the same debt and tax rate.
      if (monthlyOnly) {
        const saved = betas[ticker];
        if (!saved) continue;
        const months = await yahooWeekly(ticker, "5y", "1mo");
        await sleep(250);
        const monthly = pairedReturns(closedBars(months, asOf), closedBars(indexMonthly, asOf));
        const rawMonthly = regressionSlope(monthly.stock, monthly.index);
        if (rawMonthly !== null && monthly.stock.length >= MIN_MONTHS && monthly.end) {
          betas[ticker] = { ...saved, monthly: { raw: round(rawMonthly, 3), unlevered: round(unlever(rawMonthly, saved.debtToEquity, saved.taxRate), 3), observations: monthly.stock.length, end: monthly.end } };
        } else if (saved.monthly) {
          // Not measured this run (a 404, a short series): the saved monthly beta stays, as in a full run.
          partial.push(`${ticker} (${monthly.stock.length} months)`);
        } else {
          skipped.push(`${ticker} (${monthly.stock.length} months)`);
        }
        continue;
      }
      let leverage: Leverage | null = null;
      if (snapshot) {
        leverage = snapshotLeverage(snapshot);
      } else {
        const peer = peers.peers[ticker]!;
        const shares = peer.figures.dilutedShares ?? 0;
        const equity = peer.quote ? peer.quote.price * shares : 0;
        if (equity > 0 && peer.figures.netDebtAndOtherClaims != null) leverage = { debtToEquity: Math.max(peer.figures.netDebtAndOtherClaims, 0) / equity, taxRate: 0.21, basis: "net" };
      }
      const bars = await yahooWeekly(ticker);
      await sleep(250);
      const paired = pairedReturns(closedBars(bars, asOf), closedBars(index, asOf));
      const raw = regressionSlope(paired.stock, paired.index);
      if (raw === null || paired.stock.length < MIN_OBSERVATIONS || !leverage || !paired.end) {
        skipped.push(`${ticker} (${paired.stock.length} weeks${leverage ? "" : ", no market value"})`);
        continue;
      }
      // Five years of monthly returns beside the two of weekly ones: a company listed for less than three years has none.
      const months = await yahooWeekly(ticker, "5y", "1mo");
      await sleep(250);
      const monthly = pairedReturns(closedBars(months, asOf), closedBars(indexMonthly, asOf));
      const rawMonthly = regressionSlope(monthly.stock, monthly.index);
      const monthlyMeasured = rawMonthly !== null && monthly.stock.length >= MIN_MONTHS && Boolean(monthly.end);
      if (!monthlyMeasured && betas[ticker]?.monthly) {
        partial.push(`${ticker} (${monthly.stock.length} months)`);
        continue;
      }
      betas[ticker] = {
        raw: round(raw, 3),
        unlevered: round(unlever(raw, leverage.debtToEquity, leverage.taxRate), 3),
        observations: paired.stock.length,
        end: paired.end,
        ...(rawMonthly !== null && monthly.stock.length >= MIN_MONTHS && monthly.end
          ? {
              monthly: {
                raw: round(rawMonthly, 3),
                unlevered: round(unlever(rawMonthly, leverage.debtToEquity, leverage.taxRate), 3),
                observations: monthly.stock.length,
                end: monthly.end,
              },
            }
          : {}),
        debtToEquity: round(leverage.debtToEquity, 3),
        taxRate: round(leverage.taxRate, 3),
        ...(leverage.basis === "net" ? { debtBasis: "net" as const } : {}),
      };
    } catch (error) {
      failed.push(`${ticker} (${error instanceof Error ? error.message : String(error)})`);
    }
  }

  if (failed.length > 0) console.warn(`Requests failed, saved betas kept: ${failed.join(", ")}`);
  if (partial.length > 0) console.warn(`Monthly series not measured this run, saved betas kept whole: ${partial.join(", ")}`);
  // More than one company in twenty failing, or kept whole for a series that did not come back, is the source failing,
  // not those companies: nothing is written, and no date is stamped on betas left as they were.
  if (failed.length + partial.length > all.length * 0.05) {
    console.error(`${failed.length + partial.length} of ${all.length} beta requests failed or came back short; the saved betas are left as they are.`);
    process.exitCode = 1;
    return;
  }

  if (!only && !monthlyOnly) for (const ticker of Object.keys(betas)) if (!all.includes(ticker)) delete betas[ticker];
  const ends = Object.values(betas).map((b) => b.end).sort();
  await writeFile(
    OUT,
    `${JSON.stringify(
      {
        source: "Yahoo Finance weekly and monthly closes, adjusted for dividends and splits; regressed on the S&P 500 index (^GSPC)",
        url: "https://finance.yahoo.com/quote/%5EGSPC/history/",
        method: "Two years of weekly returns, and five years of monthly returns where a company has at least three years of them; raw beta = covariance with the index ÷ the index's variance; each unlevered at the company's own debt ÷ market value of equity and average effective tax rate (Hamada). The app blends the two unlevered betas half and half.",
        windowEnd: ends.at(-1) ?? null,
        retrieved: new Date().toISOString().slice(0, 10),
        betas: Object.fromEntries(Object.entries(betas).sort(([a], [b]) => a.localeCompare(b))),
      },
      null,
      1,
    )}\n`,
  );
  console.log(`${Object.keys(betas).length} betas written; skipped ${skipped.length}: ${skipped.join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
