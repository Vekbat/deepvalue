/**
 * Saves a price for every company with a model and every saved outside peer,
 * all as at ONE trading day's close, so every comparison in the app is on the
 * same date.
 *
 *   npm run universe:prices                    the latest close all companies share
 *   npm run universe:prices -- --date 2026-12-08
 *   npm run universe:prices -- --only HCA KO   only these
 *
 * Source: the daily close and 52-week range from Yahoo Finance's public chart
 * data, one source for every company. With --fmp, Financial Modeling Prep is
 * tried first where the key's plan serves the ticker for that same day. Every price is saved with its source
 * and date. The 52-week range is the lowest low and highest high of the year
 * ending on that day. Market value is left to the app (price × diluted shares).
 *
 * Downloaded data is parsed as JSON numbers only.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import { FmpMarketDataProvider } from "../../src/data/providers/fmp";
import type { MarketQuote } from "../../src/data/providers/types";
import { DEMO_DIR, readManifest } from "./manifest";

const PEERS_PATH = `${DEMO_DIR}peers.json`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Daily {
  date: string;
  close: number;
  high: number;
  low: number;
}

/** A year of daily bars from Yahoo Finance's chart endpoint, oldest first. */
async function yahooYear(ticker: string): Promise<Daily[]> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=13mo&interval=1d`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (DeepValue price snapshot)" } });
    if (response.ok) {
      const body = (await response.json()) as {
        chart?: { result?: { timestamp?: number[]; meta?: { exchangeTimezoneName?: string }; indicators?: { quote?: { close?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[] }[] } }[] };
      };
      const result = body.chart?.result?.[0];
      const quote = result?.indicators?.quote?.[0];
      if (!result?.timestamp || !quote?.close) return [];
      const out: Daily[] = [];
      result.timestamp.forEach((ts, i) => {
        const close = quote.close?.[i];
        const high = quote.high?.[i];
        const low = quote.low?.[i];
        if (typeof close !== "number" || typeof high !== "number" || typeof low !== "number") return;
        // Bars are stamped at the exchange's open; the US date is the date in New York.
        const date = new Date(ts * 1000).toLocaleDateString("en-CA", { timeZone: result.meta?.exchangeTimezoneName ?? "America/New_York" });
        out.push({ date, close, high, low });
      });
      return out;
    }
    if (response.status === 404) return [];
    await sleep(1500 * (attempt + 1));
  }
  throw new Error(`Yahoo Finance did not answer for ${ticker}.`);
}

function quoteFrom(ticker: string, bars: Daily[], date: string): MarketQuote | null {
  const day = bars.find((b) => b.date === date);
  if (!day) return null;
  const yearAgo = new Date(Date.parse(date) - 365 * 86_400_000).toISOString().slice(0, 10);
  const year = bars.filter((b) => b.date > yearAgo && b.date <= date);
  const round = (x: number) => Math.round(x * 100) / 100;
  return {
    ticker,
    price: round(day.close),
    marketCap: null,
    yearHigh: round(Math.max(...year.map((b) => b.high))),
    yearLow: round(Math.min(...year.map((b) => b.low))),
    asOf: date,
    source: "Yahoo Finance",
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.includes("--only") ? new Set(args.slice(args.indexOf("--only") + 1).map((a) => a.toUpperCase())) : null;
  const manifest = await readManifest();
  const companies = manifest.entries.filter((e) => e.state !== "not-covered" && (e.capturedAt || e.featured)).map((e) => e.ticker);
  const peers = JSON.parse(await readFile(PEERS_PATH, "utf8")) as SavedPeers;
  const outside = Object.keys(peers.peers);
  const all = [...companies, ...outside].filter((t) => !only || only.has(t));

  // The day: the latest close Apple has, unless one is given.
  const date = args.includes("--date") ? args[args.indexOf("--date") + 1] : (await yahooYear("AAPL")).at(-1)!.date;
  console.log(`Prices as at the close of ${date}; ${all.length} companies`);

  // FMP's free plan allows about 250 requests a day and serves only some symbols, so it is used only when asked.
  const fmp = args.includes("--fmp") && process.env.FMP_API_KEY ? new FmpMarketDataProvider(process.env.FMP_API_KEY) : null;
  const missing: string[] = [];
  let fromFmp = 0;
  let fromYahoo = 0;
  for (const ticker of all) {
    let quote: MarketQuote | null = null;
    if (fmp) {
      try {
        const q = await fmp.getQuote(ticker);
        if (q && q.asOf === date) {
          quote = q;
          fromFmp += 1;
        }
      } catch {
        quote = null;
      }
    }
    if (!quote) {
      quote = quoteFrom(ticker, await yahooYear(ticker), date);
      if (quote) fromYahoo += 1;
      await sleep(250);
    }
    if (!quote) {
      missing.push(ticker);
      continue;
    }
    if (outside.includes(ticker) && !companies.includes(ticker)) {
      peers.peers[ticker]!.quote = quote;
    } else {
      const path = `${DEMO_DIR}${ticker}.json`;
      const snapshot = JSON.parse(await readFile(path, "utf8")) as CompanySnapshot;
      await writeFile(path, `${JSON.stringify({ ...snapshot, quote })}\n`);
    }
  }
  await writeFile(PEERS_PATH, `${JSON.stringify(peers)}\n`);
  console.log(`${fromFmp} from Financial Modeling Prep, ${fromYahoo} from Yahoo Finance; no price for ${missing.length}: ${missing.join(" ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
