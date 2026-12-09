/**
 * Regression betas for every company with a model and every saved outside peer: two years of weekly returns
 * against the S&P 500 index, the slope of the one on the other, then unlevered at the company's own debt ÷ market
 * value of equity and tax rate. Written to src/data/reference/betas.json; the app takes a company's starting beta
 * from the median of its peers' (src/data/reference/betas.ts).
 *
 *   npx tsx scripts/universe/betas.ts                 every company and peer
 *   npx tsx scripts/universe/betas.ts --only HCA KO   only these, the rest kept
 *
 * Source: weekly closes, adjusted for dividends and splits, from Yahoo Finance's public chart data (the source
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

/** Two years of weekly closes, adjusted for dividends and splits, oldest first. */
async function yahooWeekly(ticker: string): Promise<Weekly[]> {
  // Yahoo writes a class of shares with a dash: BRK-B.
  const symbol = ticker.replace(/\./g, "-");
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1wk`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (DeepValue beta snapshot)" } });
    if (response.ok) {
      const body = (await response.json()) as {
        chart?: { result?: { timestamp?: number[]; meta?: { exchangeTimezoneName?: string }; indicators?: { quote?: { close?: (number | null)[] }[]; adjclose?: { adjclose?: (number | null)[] }[] } }[] };
      };
      const result = body.chart?.result?.[0];
      const closes = result?.indicators?.adjclose?.[0]?.adjclose ?? result?.indicators?.quote?.[0]?.close;
      if (!result?.timestamp || !closes) return [];
      const out: Weekly[] = [];
      result.timestamp.forEach((ts, i) => {
        const close = closes[i];
        if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) return;
        const date = new Date(ts * 1000).toLocaleDateString("en-CA", { timeZone: result.meta?.exchangeTimezoneName ?? "America/New_York" });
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

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.includes("--only") ? new Set(args.slice(args.indexOf("--only") + 1).map((a) => a.toUpperCase())) : null;
  const manifest = await readManifest();
  const companies = manifest.entries.filter((e) => e.state !== "not-covered" && (e.capturedAt || e.featured)).map((e) => e.ticker);
  const peers = JSON.parse(await readFile(PEERS_PATH, "utf8")) as SavedPeers;
  const outside = Object.keys(peers.peers).filter((t) => !companies.includes(t));
  const all = [...companies, ...outside].filter((t) => !only || only.has(t));

  let existing: { betas?: Record<string, RegressionBeta> } = {};
  try {
    existing = JSON.parse(await readFile(OUT, "utf8")) as typeof existing;
  } catch {
    existing = {};
  }
  const betas: Record<string, RegressionBeta> = only ? { ...(existing.betas ?? {}) } : {};

  const index = await yahooWeekly(INDEX);
  if (index.length < MIN_OBSERVATIONS) throw new Error("Too few weekly closes for the S&P 500 index.");
  await sleep(250);
  console.log(`S&P 500: ${index.length} weekly closes, ${index[0]!.date} to ${index.at(-1)!.date}; ${all.length} companies`);

  const skipped: string[] = [];
  for (const ticker of all) {
    let leverage: Leverage | null = null;
    if (companies.includes(ticker)) {
      leverage = snapshotLeverage(JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot);
    } else {
      const peer = peers.peers[ticker]!;
      const shares = peer.figures.dilutedShares ?? 0;
      const equity = peer.quote ? peer.quote.price * shares : 0;
      if (equity > 0) leverage = { debtToEquity: Math.max(peer.figures.netDebtAndOtherClaims ?? 0, 0) / equity, taxRate: 0.21, basis: "net" };
    }
    const bars = await yahooWeekly(ticker);
    await sleep(250);
    const paired = pairedReturns(bars, index);
    const raw = regressionSlope(paired.stock, paired.index);
    if (raw === null || paired.stock.length < MIN_OBSERVATIONS || !leverage || !paired.end) {
      skipped.push(`${ticker} (${paired.stock.length} weeks${leverage ? "" : ", no market value"})`);
      continue;
    }
    betas[ticker] = {
      raw: round(raw, 3),
      unlevered: round(unlever(raw, leverage.debtToEquity, leverage.taxRate), 3),
      observations: paired.stock.length,
      end: paired.end,
      debtToEquity: round(leverage.debtToEquity, 3),
      taxRate: round(leverage.taxRate, 3),
      ...(leverage.basis === "net" ? { debtBasis: "net" as const } : {}),
    };
  }

  const ends = Object.values(betas).map((b) => b.end).sort();
  await writeFile(
    OUT,
    `${JSON.stringify(
      {
        source: "Yahoo Finance weekly closes, adjusted for dividends and splits; regressed on the S&P 500 index (^GSPC)",
        url: "https://finance.yahoo.com/quote/%5EGSPC/history/",
        method: "Two years of weekly returns; raw beta = covariance with the index ÷ the index's variance; unlevered at the company's own debt ÷ market value of equity and average effective tax rate (Hamada).",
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
