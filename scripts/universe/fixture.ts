/**
 * Writes companies' statements, as the mapping builds them now, from the SEC responses already cached, to a folder:
 * a fixture for a kind's tests or a builder's work, without touching the saved snapshots or the manifest.
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --env-file=<.env.local> scripts/universe/fixture.ts --out DIR TICKER ...
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { EdgarProvider } from "../../src/data/providers/edgar/provider";

class CachedClient extends EdgarClient {
  override getJson<T>(url: string): Promise<T> {
    return super.getJson<T>(url, Number.MAX_SAFE_INTEGER);
  }
  override getText(url: string): Promise<string> {
    return super.getText(url, Number.MAX_SAFE_INTEGER);
  }
}

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const args = process.argv.slice(2);
  const out = args[args.indexOf("--out") + 1];
  if (!out || !args.includes("--out")) throw new Error("Give --out DIR.");
  const tickers = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out").map((a) => a.toUpperCase());
  const provider = new EdgarProvider(new CachedClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR }));
  await mkdir(out, { recursive: true });
  for (const ticker of tickers) {
    const financials = await provider.getFinancials(ticker);
    // The fetch time is fixed, so a fixture written again from the same filings is the same file.
    financials.source.retrievedAt = "2026-12-11T00:00:00.000Z";
    await writeFile(join(out, `${ticker}.json`), `${JSON.stringify(financials)}\n`);
    console.log(`${ticker.padEnd(6)} ${financials.kind ?? "operating"}, ${financials.annual.incomeStatements.length} years, ${financials.quarterly.incomeStatements.length} quarters${financials.sector ? ", sector lines" : ""}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
