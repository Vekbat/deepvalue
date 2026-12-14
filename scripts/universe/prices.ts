/**
 * Stage regular closing prices and 52-week ranges for the modeled universe and outside peers.
 * Run with --date YYYY-MM-DD for a specific exchange session, --only TICKER ... for targeted work,
 * --keep-prices for split restatement on the saved quote date, or --dry-run to check without writes.
 * All required quotes and actions must reconcile before any file is written.
 */

import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import { FmpMarketDataProvider } from "../../src/data/providers/fmp";
import type { MarketQuote } from "../../src/data/providers/types";
import { applySplit, splitsToApply, type StockSplit } from "../../src/data/mapping/splits";
import { isSession } from "../../src/data/reference/exchangeCalendar";
import {
  createYahooMarketProvider, isMarketDate, latestSettledMarketSession, marketQuote, quoteHistoryRequest,
  readMarketBody, requirePublicMarketFeed, usMarketSecurity,
  type DailyMarketProvider,
} from "../refresh/marketData";
import { DEMO_DIR, readManifest } from "./manifest";
import { savedSplits } from "./refreshLib";

const PEERS_PATH = `${DEMO_DIR}peers.json`;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface PricesIo {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  readText: (path: string) => Promise<string>;
  writeAll: (files: Map<string, string>) => Promise<void>;
  now?: () => Date;
  provider?: DailyMarketProvider;
}

/** Keep the original files available until every replacement has been moved into place. */
async function writeAllFiles(files: Map<string, string>): Promise<void> {
  const staged = [...files].map(([path, text], index) => {
    const temp = `${path}.${process.pid}.${index}.tmp`;
    return { path, temp, backup: `${temp}.bak`, text };
  });
  const written: typeof staged = [];
  const preserve = new Set<string>();
  try {
    for (const file of staged) {
      await writeFile(file.backup, await readFile(file.path), { flag: "wx" });
      await writeFile(file.temp, file.text, { flag: "wx" });
    }
    for (const file of staged) {
      await rename(file.temp, file.path);
      written.push(file);
    }
  } catch (error) {
    for (const file of written.reverse()) {
      try {
        await rename(file.backup, file.path);
      } catch {
        preserve.add(file.backup);
      }
    }
    if (preserve.size) throw new AggregateError([error], `Price rollback incomplete; restore backups at ${[...preserve].join(", ")}.`);
    throw error;
  } finally {
    await Promise.all(staged.flatMap(({ temp, backup }) => [temp, backup])
      .filter((path) => !preserve.has(path)).map((path) => rm(path, { force: true })));
  }
}

const defaultIo: Omit<PricesIo, "fetch" | "provider"> = {
  sleep, readText: (path) => readFile(path, "utf8"), writeAll: writeAllFiles,
};

// Corroboration only. Never spend credits on automated jobs, injected clients or retries.
function manualQuoteCheck() {
  if (process.env.CI || process.env.GITHUB_ACTIONS || process.env.REFRESH_COLLECT === "true") {
    throw new Error("--fmp is available only for manual validation.");
  }
  requirePublicMarketFeed("Financial Modeling Prep");
  if (!process.env.FMP_API_KEY) throw new Error("--fmp requires an existing FMP_API_KEY.");
  return new FmpMarketDataProvider(process.env.FMP_API_KEY, async (url, options) => {
    const response = await fetch(url, { ...options, redirect: "error" });
    if (response.ok) return new Response(await readMarketBody(response, "Financial Modeling Prep"));
    void response.body?.cancel().catch(() => undefined);
    return response;
  });
}

/** Latest settled session in a source's response, used by callers probing a historical chart. */
export function lastClosedSession(days: readonly string[], now: Date = new Date()): string | null {
  const settled = latestSettledMarketSession(now);
  return days.filter((date) => isMarketDate(date) && date <= settled && isSession(date)).sort().at(-1) ?? null;
}

/** One security's regular close and range for a specific session. */
export async function closeOn(ticker: string, date: string): Promise<MarketQuote> {
  const request = quoteHistoryRequest(usMarketSecurity(ticker), date);
  return marketQuote(request, await createYahooMarketProvider().history(request));
}

/** Restate snapshots without applying a split a second time on replay. */
export function applyMarketSplits(snapshot: CompanySnapshot, splits: readonly StockSplit[], priceDate: string): StockSplit[] {
  if (savedSplits(snapshot.financials).some((split) => split.date > priceDate)) {
    throw new Error(`${snapshot.financials.identity.ticker}: historical quote requires a capture on the earlier share basis.`);
  }
  const due = splitsToApply(snapshot.financials, [...splits], priceDate);
  for (const split of due) applySplit(snapshot.financials, split);
  return due;
}

export async function runPrices(args: string[], fixture?: PricesIo): Promise<void> {
  const io = fixture ?? defaultIo;
  if (!fixture) requirePublicMarketFeed("Yahoo Finance");
  if (fixture && args.includes("--fmp")) throw new Error("--fmp is unavailable in fixture runs.");
  const onlyAt = args.indexOf("--only");
  const only = onlyAt < 0 ? null : new Set(args.slice(onlyAt + 1).filter((arg) => !arg.startsWith("--")).map((arg) => arg.toUpperCase()));
  const manifest = await readManifest();
  const companies = manifest.entries.filter((e) => e.state !== "not-covered" && (e.capturedAt || e.featured)).map((e) => e.ticker);
  if (new Set(companies).size !== companies.length) throw new Error("Duplicate modeled ticker in the universe.");
  const peers = JSON.parse(await io.readText(PEERS_PATH)) as SavedPeers;
  const outside = Object.keys(peers.peers).filter((ticker) => !companies.includes(ticker));
  const all = [...companies, ...outside].filter((ticker) => !only || only.has(ticker));
  if (!all.length || (only && all.length !== only.size)) throw new Error("Requested ticker coverage does not match the saved universe.");

  const latest = latestSettledMarketSession(io.now?.() ?? new Date());
  const dateAt = args.indexOf("--date");
  const date = dateAt >= 0 ? args[dateAt + 1] : latest;
  if (!isMarketDate(date) || date > latest || !isSession(date)) throw new Error(`Expected a settled exchange session, received ${date}.`);
  const keepPrices = args.includes("--keep-prices");
  const dryRun = args.includes("--dry-run");
  const provider = fixture?.provider ?? createYahooMarketProvider(fixture);
  const fmp = args.includes("--fmp") && !keepPrices ? manualQuoteCheck() : null;
  const pending = new Map<string, string>();
  const repriced: string[] = [];
  const changed: string[] = [];
  const splitEvents: string[] = [];
  let fmpMatches = 0;
  console.log(`Prices as at the close of ${date}; ${all.length} companies${keepPrices ? "; saved prices kept, splits only" : ""}${dryRun ? "; dry run" : ""}`);

  for (const ticker of all) {
    const request = quoteHistoryRequest(usMarketSecurity(ticker), date);
    const history = await provider.history(request);
    const quote = marketQuote(request, history);
    if (fmp && !keepPrices) {
      // The optional spot source cannot certify the historical share basis or range.
      const check = await fmp.getQuote(ticker).catch(() => null);
      if (check?.asOf === date && check.price === quote.price) fmpMatches += 1;
    }
    await io.sleep(250);
    const peer = outside.includes(ticker) ? peers.peers[ticker] : undefined;
    if (peer) {
      if (keepPrices && peer.quote?.asOf !== date) throw new Error(`${ticker}: saved outside-peer quote does not match ${date}.`);
      if (!keepPrices && peer.quote?.price !== quote.price) repriced.push(ticker);
      if (!keepPrices) peer.quote = quote;
      for (const split of history.splits) splitEvents.push(`${ticker} (outside peer; rebuild figures on this basis) ${split.date} ${split.numerator}:${split.denominator}`);
      continue;
    }
    const path = `${DEMO_DIR}${ticker}.json`;
    const snapshot = JSON.parse(await io.readText(path)) as CompanySnapshot;
    const saved = snapshot.quote;
    if (keepPrices && saved?.asOf !== date) throw new Error(`${ticker}: saved quote does not match ${date}.`);
    if (!keepPrices && (saved?.price !== quote.price || saved.asOf !== date)) changed.push(ticker);
    const due = applyMarketSplits(snapshot, history.splits, date);
    for (const split of due) splitEvents.push(`${ticker} ${split.numerator}:${split.denominator} effective ${split.date}`);
    if (!keepPrices) snapshot.quote = quote;
    if (!dryRun && (!keepPrices || due.length)) pending.set(path, `${JSON.stringify(snapshot)}\n`);
  }

  if (!dryRun && !keepPrices) pending.set(PEERS_PATH, `${JSON.stringify(peers)}\n`);
  if (pending.size) await io.writeAll(pending);
  console.log(`${all.length} confirmed closes, ${fmpMatches} corroborated by Financial Modeling Prep; ${changed.length} company quotes changed.`);
  if (repriced.length) console.log(`Outside peers whose close changed (re-derive their figures at it): ${repriced.join(" ")}`);
  if (splitEvents.length) console.log(`${splitEvents.length} split actions:\n  ${splitEvents.join("\n  ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runPrices(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
