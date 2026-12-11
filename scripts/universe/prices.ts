/**
 * Saves a price for every company with a model and every saved outside peer,
 * all as at ONE trading day's close, so every comparison in the app is on the
 * same date.
 *
 *   npm run universe:prices                    the latest close all companies share
 *   npm run universe:prices -- --date 2026-12-08
 *   npm run universe:prices -- --only HCA KO   only these
 *   npm run universe:prices -- --date 2026-12-08 --keep-prices
 *                                             keep every saved price; apply share splits only
 *   npm run universe:prices -- --dry-run       report price changes and splits, write nothing
 *
 * Splits: the chart request asks for split events too. A split after a company's
 * latest balance sheet and on or before the price date restates the share counts
 * and per-share figures filed before it (src/data/mapping/splits.ts), so shares
 * and price are on one basis. Applying a split twice does nothing.
 *
 * Source: the daily close and 52-week range from Yahoo Finance's public chart
 * data, one source for every company. With --fmp, Financial Modeling Prep is
 * tried first where the key's plan serves the ticker for that same day. Every price is saved with its source
 * and date. The 52-week range is the lowest low and highest high of the year
 * ending on that day. Market value is left to the app (price × diluted shares).
 *
 * All or nothing: if the source fails for any company, no file is written and the exit code is 1, so the saved
 * prices never sit on two dates. Files are written only after every company has answered.
 *
 * Downloaded data is parsed as JSON numbers only.
 */

import { readFile, rename, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import { FmpMarketDataProvider } from "../../src/data/providers/fmp";
import type { MarketQuote } from "../../src/data/providers/types";
import { applySplit, splitsToApply, type StockSplit } from "../../src/data/mapping/splits";
import { DEMO_DIR, readManifest } from "./manifest";

const PEERS_PATH = `${DEMO_DIR}peers.json`;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** What the run touches outside itself: the source's chart data and the saved files. A test gives its own. */
export interface PricesIo {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  readText: (path: string) => Promise<string>;
  /** Writes every file or none: a failure part way leaves the files as they were. */
  writeAll: (files: Map<string, string>) => Promise<void>;
}

/** Each file is written beside its place first and then moved there, so a file is never half written. */
async function writeAllFiles(files: Map<string, string>): Promise<void> {
  const staged = [...files].map(([path, text], i) => ({ path, temp: `${path}.${process.pid}.${i}.tmp`, text }));
  for (const f of staged) await writeFile(f.temp, f.text);
  for (const f of staged) await rename(f.temp, f.path);
}

const defaultIo: PricesIo = { fetch: (...args) => fetch(...args), sleep, readText: (path) => readFile(path, "utf8"), writeAll: writeAllFiles };

interface Daily {
  date: string;
  close: number;
  high: number;
  low: number;
}

/** A year of daily bars from Yahoo Finance's chart endpoint, oldest first, and the splits in it. */
export async function yahooYear(ticker: string, io: Pick<PricesIo, "fetch" | "sleep"> = defaultIo): Promise<{ bars: Daily[]; splits: StockSplit[] }> {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=13mo&interval=1d&events=split`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await io.fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (DeepValue price snapshot)" } });
    if (response.ok) {
      const body = (await response.json()) as {
        chart?: {
          result?: {
            timestamp?: number[];
            meta?: { exchangeTimezoneName?: string };
            indicators?: { quote?: { close?: (number | null)[]; high?: (number | null)[]; low?: (number | null)[] }[] };
            events?: { splits?: Record<string, { date?: number; numerator?: number; denominator?: number }> };
          }[];
        };
      };
      const result = body.chart?.result?.[0];
      const quote = result?.indicators?.quote?.[0];
      const zone = result?.meta?.exchangeTimezoneName ?? "America/New_York";
      const dayOf = (ts: number): string => new Date(ts * 1000).toLocaleDateString("en-CA", { timeZone: zone });
      const splits: StockSplit[] = Object.values(result?.events?.splits ?? {})
        .filter((e) => typeof e.date === "number" && typeof e.numerator === "number" && typeof e.denominator === "number")
        .map((e) => ({ date: dayOf(e.date!), numerator: e.numerator!, denominator: e.denominator! }));
      if (!result?.timestamp || !quote?.close) return { bars: [], splits };
      const out: Daily[] = [];
      result.timestamp.forEach((ts, i) => {
        const close = quote.close?.[i];
        const high = quote.high?.[i];
        const low = quote.low?.[i];
        if (typeof close !== "number" || typeof high !== "number" || typeof low !== "number") return;
        // Bars are stamped at the exchange's open; the US date is the date in New York.
        out.push({ date: dayOf(ts), close, high, low });
      });
      return { bars: out, splits };
    }
    if (response.status === 404) return { bars: [], splits: [] };
    await io.sleep(1500 * (attempt + 1));
  }
  throw new Error(`Yahoo Finance did not answer for ${ticker}.`);
}

/** The New York date and minutes past midnight at an instant. */
function newYorkClock(at: Date): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Closing bells are at 4 pm in New York; a bar for today is a close only some minutes after, once it has settled. */
const SETTLED_AFTER_MINUTES = 16 * 60 + 30;

/**
 * The latest trading day whose session has ended, from the days a series has bars for (oldest first). A bar for
 * today before the close settles is the session so far, not a close: the day before it is taken.
 */
export function lastClosedSession(days: readonly string[], now: Date = new Date()): string | null {
  const clock = newYorkClock(now);
  const closed = days.filter((day) => day < clock.date || (day === clock.date && clock.minutes >= SETTLED_AFTER_MINUTES));
  return closed.at(-1) ?? null;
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

/** One ticker's close on a day, as the daily snapshot saves it (Yahoo Finance); null when the source has no bar for it. */
export async function closeOn(ticker: string, date: string): Promise<MarketQuote | null> {
  return quoteFrom(ticker, (await yahooYear(ticker)).bars, date);
}

/**
 * The run. Every file to write is held until the whole loop has finished: a company the source cannot answer for
 * stops the run (the error is thrown) with nothing written, so the saved prices stay on the one date they were on.
 */
export async function runPrices(args: string[], io: PricesIo = defaultIo): Promise<void> {
  const only = args.includes("--only") ? new Set(args.slice(args.indexOf("--only") + 1).map((a) => a.toUpperCase())) : null;
  const manifest = await readManifest();
  const companies = manifest.entries.filter((e) => e.state !== "not-covered" && (e.capturedAt || e.featured)).map((e) => e.ticker);
  const peers = JSON.parse(await io.readText(PEERS_PATH)) as SavedPeers;
  const outside = Object.keys(peers.peers);
  const all = [...companies, ...outside].filter((t) => !only || only.has(t));

  // The day: the latest completed session Apple has, unless one is given.
  let date: string;
  if (args.includes("--date")) date = args[args.indexOf("--date") + 1]!;
  else {
    const anchor = lastClosedSession((await yahooYear("AAPL", io)).bars.map((bar) => bar.date));
    if (!anchor) throw new Error("Yahoo Finance returned no completed trading day for Apple; no prices were changed.");
    date = anchor;
  }
  const keepPrices = args.includes("--keep-prices");
  const dryRun = args.includes("--dry-run");
  console.log(`Prices as at the close of ${date}; ${all.length} companies${keepPrices ? "; saved prices kept, splits only" : ""}${dryRun ? "; dry run" : ""}`);

  // FMP's free plan allows about 250 requests a day and serves only some symbols, so it is used only when asked.
  const fmp = args.includes("--fmp") && process.env.FMP_API_KEY ? new FmpMarketDataProvider(process.env.FMP_API_KEY) : null;
  const missing: string[] = [];
  const changed: string[] = [];
  /** Outside peers whose close changed: their option dilution and minority claims were valued at the old one. */
  const repriced: string[] = [];
  const split: string[] = [];
  let fromFmp = 0;
  let fromYahoo = 0;
  const pending = new Map<string, string>();
  for (const ticker of all) {
    let quote: MarketQuote | null = null;
    let splits: StockSplit[] = [];
    if (fmp && !keepPrices) {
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
    const year = await yahooYear(ticker, io);
    await io.sleep(250);
    splits = year.splits;
    if (!quote) {
      quote = quoteFrom(ticker, year.bars, date);
      if (quote) fromYahoo += 1;
    }
    if (outside.includes(ticker) && !companies.includes(ticker)) {
      if (!quote) missing.push(ticker);
      else if (!keepPrices) {
        const saved = peers.peers[ticker]!.quote;
        if (saved && saved.price !== quote.price) {
          changed.push(`${ticker} ${saved.price} → ${quote.price}`);
          repriced.push(ticker);
        }
        peers.peers[ticker]!.quote = quote;
      }
      if (splits.some((s) => s.date <= date)) split.push(`${ticker} (outside peer, not restated): ${splits.map((s) => `${s.numerator}:${s.denominator} ${s.date}`).join(", ")}`);
      continue;
    }
    const path = `${DEMO_DIR}${ticker}.json`;
    const snapshot = JSON.parse(await io.readText(path)) as CompanySnapshot;
    const saved = snapshot.quote;
    if (saved && quote && (saved.price !== quote.price || saved.asOf !== quote.asOf)) changed.push(`${ticker} ${saved.price} (${saved.asOf}) → ${quote.price} (${quote.asOf})`);
    // No price from either source this time (a failed request, a ticker the source dropped): the saved one stays,
    // named in the "no price" list, rather than the company losing its price.
    const kept = keepPrices ? saved : (quote ?? saved);
    if (!quote && !keepPrices) missing.push(saved ? `${ticker} (retained ${saved.asOf}, requested ${date})` : ticker);
    else if (!kept) missing.push(ticker);
    // Splits after the latest balance sheet, on or before the price date, restate the saved share data.
    const due = splitsToApply(snapshot.financials, splits, kept?.asOf ?? date);
    for (const s of due) split.push(`${ticker} ${s.numerator}:${s.denominator} effective ${s.date}: ${applySplit(snapshot.financials, s)} figures restated`);
    if (!dryRun && (kept !== saved || due.length)) pending.set(path, `${JSON.stringify({ ...snapshot, quote: kept })}\n`);
  }
  if (!dryRun && !keepPrices) pending.set(PEERS_PATH, `${JSON.stringify(peers)}\n`);
  // Only now, with every company answered, is anything written.
  if (pending.size) await io.writeAll(pending);
  console.log(`${fromFmp} from Financial Modeling Prep, ${fromYahoo} from Yahoo Finance; no price for ${missing.length}: ${missing.join(" ")}`);
  console.log(`${changed.length} saved prices differ from the source's${changed.length ? `:\n  ${changed.join("\n  ")}` : ""}`);
  if (repriced.length && !dryRun) console.log(`Outside peers whose close changed (re-derive their options and minority claims at it: npm run demo:peers -- ${repriced.join(" ")}): ${repriced.join(" ")}`);
  console.log(`${split.length} splits${split.length ? `:\n  ${split.join("\n  ")}` : ""}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runPrices(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
