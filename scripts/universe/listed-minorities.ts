/**
 * The market value of the minority stakes in listed subsidiaries, at the saved price date: each subsidiary's close
 * from Yahoo Finance's public chart data, its shares outstanding from Yahoo's fundamentals series, converted to US
 * dollars at that day's rate, times the share the parent does not own (stated in the parent's or the subsidiary's
 * annual report, quoted below). Written to src/data/reference/listedMinorities.json; the app takes the minority claim
 * from it in place of the parent's P/E on the minorities' share of profit (src/workspace/capital.ts).
 *
 *   npx tsx scripts/universe/listed-minorities.ts [--date 2026-12-08]
 *
 * Downloaded data is parsed as JSON numbers only, at most about four requests a second. A nightly job can rerun it
 * with the new price date.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { ListedMinority } from "../../src/data/reference/listedMinorities";
import { DEMO_DIR } from "./manifest";

const OUT = fileURLToPath(new URL("../../src/data/reference/listedMinorities.json", import.meta.url));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The parents, their listed subsidiaries, and what the filings say the parent owns. */
export const LISTED_SUBSIDIARIES: { parent: string; subsidiary: string; symbol: string; parentShare: number; ownershipSource: string }[] = [
  { parent: "LVS", subsidiary: "Sands China", symbol: "1928.HK", parentShare: 0.748, ownershipSource: "Las Vegas Sands 10-K for 2025: \"74.80% ownership of Sands China Ltd\"" },
  { parent: "WYNN", subsidiary: "Wynn Macau", symbol: "1128.HK", parentShare: 0.72, ownershipSource: "Wynn Resorts 10-K for 2025: \"owned approximately 72% of Wynn Macau, Limited\"" },
  { parent: "MGM", subsidiary: "MGM China", symbol: "2282.HK", parentShare: 0.56, ownershipSource: "MGM Resorts 10-K for 2025: \"we own approximately 56% of MGM China\"" },
  { parent: "MPC", subsidiary: "MPLX", symbol: "MPLX", parentShare: 0.64, ownershipSource: "Marathon Petroleum 10-K for 2025: \"approximately 64 percent of the outstanding MPLX common units\"" },
  { parent: "XOM", subsidiary: "Imperial Oil", symbol: "IMO", parentShare: 0.696, ownershipSource: "Imperial Oil 10-K for 2025: \"ExxonMobil owns approximately 69.6 percent of the outstanding shares\"" },
  { parent: "NWSA", subsidiary: "REA Group", symbol: "REA.AX", parentShare: 0.62, ownershipSource: "News Corp 10-K for fiscal 2026: \"its 62.0% interest in REA Group\"" },
];

interface Bar {
  date: string;
  close: number;
}

async function getJson(url: string): Promise<unknown> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (DeepValue minority snapshot)" } });
    if (response.ok) return response.json();
    await sleep(1500 * (attempt + 1));
  }
  throw new Error(`Yahoo Finance did not answer: ${url}`);
}

/** Daily closes over the last three months, with the currency they are in. */
async function closes(symbol: string): Promise<{ currency: string; bars: Bar[] }> {
  const body = (await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=3mo&interval=1d`)) as {
    chart?: { result?: { meta?: { currency?: string; exchangeTimezoneName?: string }; timestamp?: number[]; indicators?: { quote?: { close?: (number | null)[] }[] } }[] };
  };
  const result = body.chart?.result?.[0];
  const bars: Bar[] = [];
  result?.timestamp?.forEach((ts, i) => {
    const close = result.indicators?.quote?.[0]?.close?.[i];
    if (typeof close !== "number" || !Number.isFinite(close) || close <= 0) return;
    bars.push({ date: new Date(ts * 1000).toLocaleDateString("en-CA", { timeZone: result.meta?.exchangeTimezoneName ?? "UTC" }), close });
  });
  return { currency: result?.meta?.currency ?? "USD", bars };
}

/** The close on the date, or the last one before it. */
const closeOn = (bars: Bar[], date: string): Bar | null => bars.filter((bar) => bar.date <= date).at(-1) ?? null;

/** Shares outstanding: the latest of Yahoo's quarterly or annual ordinary share counts. */
async function sharesOutstanding(symbol: string): Promise<{ shares: number; asOf: string } | null> {
  const now = Math.floor(Date.now() / 1000);
  const body = (await getJson(
    `https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(symbol)}?type=quarterlyOrdinarySharesNumber,annualOrdinarySharesNumber&period1=${now - 3 * 365 * 86400}&period2=${now}`,
  )) as { timeseries?: { result?: Record<string, unknown>[] } };
  let best: { shares: number; asOf: string } | null = null;
  for (const series of body.timeseries?.result ?? []) {
    for (const [key, values] of Object.entries(series)) {
      if (!key.endsWith("OrdinarySharesNumber") || !Array.isArray(values)) continue;
      for (const value of values as { asOfDate?: string; reportedValue?: { raw?: number } }[]) {
        const raw = value?.reportedValue?.raw;
        if (typeof raw === "number" && raw > 0 && value.asOfDate && (!best || value.asOfDate > best.asOf)) best = { shares: raw, asOf: value.asOfDate };
      }
    }
  }
  return best;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const parents: Record<string, ListedMinority> = {};
  for (const entry of LISTED_SUBSIDIARIES) {
    // The parent's saved price date, so the claim is valued on the same day as the parent.
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${entry.parent}.json`, "utf8")) as { quote?: { asOf?: string } | null };
    const date = args.includes("--date") ? args[args.indexOf("--date") + 1]! : (snapshot.quote?.asOf ?? new Date().toISOString().slice(0, 10));
    const { currency, bars } = await closes(entry.symbol);
    await sleep(250);
    const bar = closeOn(bars, date);
    let usdPerUnit = 1;
    if (currency !== "USD") {
      const fx = await closes(`${currency}USD=X`);
      await sleep(250);
      usdPerUnit = closeOn(fx.bars, date)?.close ?? Number.NaN;
    }
    const shares = await sharesOutstanding(entry.symbol);
    await sleep(250);
    if (!bar || !shares || !Number.isFinite(usdPerUnit)) {
      console.log(`${entry.parent}: no price, rate or share count for ${entry.symbol}; left out`);
      continue;
    }
    const value = (1 - entry.parentShare) * shares.shares * bar.close * usdPerUnit;
    parents[entry.parent] = {
      subsidiary: entry.subsidiary,
      symbol: entry.symbol,
      currency,
      price: Math.round(bar.close * 10000) / 10000,
      usdPerUnit: Math.round(usdPerUnit * 1e6) / 1e6,
      priceDate: bar.date,
      shares: shares.shares,
      sharesAsOf: shares.asOf,
      parentShare: entry.parentShare,
      ownershipSource: entry.ownershipSource,
      minorityValueUsd: Math.round(value),
    };
    console.log(`${entry.parent}: ${entry.subsidiary} ${bar.close} ${currency} on ${bar.date} × ${(shares.shares / 1e6).toFixed(0)}m shares × ${usdPerUnit.toFixed(4)} × ${(1 - entry.parentShare).toFixed(3)} = ${(value / 1e6).toFixed(0)}m USD`);
  }
  await writeFile(
    OUT,
    `${JSON.stringify({ source: "Yahoo Finance chart data (closes and currency rates) and fundamentals series (shares outstanding); ownership from the annual reports quoted", retrieved: new Date().toISOString().slice(0, 10), parents }, null, 1)}\n`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
