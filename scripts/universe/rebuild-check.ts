/**
 * Rebuilds saved companies from the SEC responses already cached and reports any whose statements would change,
 * ignoring when they were fetched. Writes nothing. For checking that a mapping change leaves the saved companies as
 * they are (or moves only those it names).
 *
 *   npx tsx --env-file=<.env.local> scripts/universe/rebuild-check.ts [--sample N] [TICKERS]
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { EdgarProvider } from "../../src/data/providers/edgar/provider";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { DEMO_DIR, readManifest } from "./manifest";

class CachedClient extends EdgarClient {
  override getJson<T>(url: string): Promise<T> {
    return super.getJson<T>(url, Number.MAX_SAFE_INTEGER);
  }
  override getText(url: string): Promise<string> {
    return super.getText(url, Number.MAX_SAFE_INTEGER);
  }
}

const strip = (value: unknown): string => JSON.stringify(value, (key, v) => (key === "retrievedAt" ? undefined : v));

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const args = process.argv.slice(2);
  const sample = args.includes("--sample") ? Number(args[args.indexOf("--sample") + 1]) : null;
  const named = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--sample").map((a) => a.toUpperCase());
  const manifest = await readManifest();
  let tickers = named.length ? named : manifest.entries.filter((e) => e.capturedAt && e.state !== "not-covered").map((e) => e.ticker);
  if (sample) tickers = tickers.filter((_, i) => i % Math.max(1, Math.floor(tickers.length / sample)) === 0).slice(0, sample);
  const provider = new EdgarProvider(new CachedClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR }));
  let same = 0;
  const changed: string[] = [];
  for (const ticker of tickers) {
    const saved = JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot;
    try {
      const rebuilt = await provider.getFinancials(ticker);
      if (strip(rebuilt) === strip(saved.financials)) same += 1;
      else changed.push(ticker);
    } catch (error) {
      changed.push(`${ticker} (failed: ${error instanceof Error ? error.message.slice(0, 80) : String(error)})`);
    }
  }
  console.log(`${same} of ${tickers.length} rebuild the same; changed: ${changed.join(", ") || "none"}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
