/**
 * Saves a snapshot of each company in the universe from SEC EDGAR.
 *
 *   npm run universe:capture                 every pending company not yet captured
 *   npm run universe:capture -- --force      every company with a model, again
 *   npm run universe:capture -- HCA KO       only these, again
 *   npm run universe:capture -- --from-cache HCA KO
 *                                            only these, from the SEC responses already cached: no new
 *                                            requests where the cache has them, so a mapping change is
 *                                            applied to the same filings the saved data was built from
 *
 * Resumes where it stopped: a company already captured is skipped unless it is
 * named or --force is given. The quote already saved with a company is kept.
 * The manifest records when each was captured; the report (universe:report)
 * decides its state. Needs SEC_CONTACT_EMAIL in .env.local.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanyFinancials } from "../../src/data/model";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { EdgarProvider } from "../../src/data/providers/edgar/provider";
import { DEMO_DIR, readManifest, writeManifest } from "./manifest";

/** A client that serves every response already cached, whatever its age: a re-capture on the filings saved before. */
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
  const force = args.includes("--force");
  const named = new Set(args.filter((a) => !a.startsWith("--")).map((a) => a.toUpperCase()));

  const manifest = await readManifest();
  const Client = args.includes("--from-cache") ? CachedClient : EdgarClient;
  const provider = new EdgarProvider(new Client({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR }));
  const todo = manifest.entries.filter((entry) => {
    if (named.size > 0) return named.has(entry.ticker);
    if (entry.state === "not-covered") return false;
    return force || !entry.capturedAt;
  });
  console.log(`${todo.length} companies to capture`);

  let done = 0;
  let failed = 0;
  for (const entry of todo) {
    let financials: CompanyFinancials;
    try {
      financials = await provider.getFinancials(entry.ticker);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      entry.flags = [...(entry.flags ?? []).filter((f) => !f.startsWith("capture failed")), `capture failed: ${message}`];
      // A company listed so recently that it has filed no annual report yet has no history to model.
      if (/No annual reports/.test(message)) {
        entry.state = "not-covered";
        entry.reason = "Too new: it has not yet filed an annual report, and the models start from at least three years of filed history.";
      }
      console.log(`${entry.ticker.padEnd(6)} FAILED: ${message}`);
      continue;
    }
    const path = `${DEMO_DIR}${entry.ticker}.json`;
    let quote: unknown = null;
    try {
      quote = (JSON.parse(await readFile(path, "utf8")) as { quote?: unknown }).quote ?? null;
    } catch {
      // No snapshot yet.
    }
    await writeFile(path, `${JSON.stringify({ financials, quote })}\n`);
    entry.capturedAt = new Date().toISOString();
    entry.fiscalYearEnd = financials.identity.fiscalYearEnd ?? entry.fiscalYearEnd ?? null;
    entry.flags = (entry.flags ?? []).filter((f) => !f.startsWith("capture failed"));
    done += 1;
    // Save progress as it goes, so a stopped run resumes where it left off.
    if (done % 25 === 0) {
      await writeManifest(manifest);
      console.log(`  ${done} captured`);
    }
  }
  await writeManifest(manifest);
  console.log(`\n${done} captured, ${failed} failed`);
  // A few failures are a company's own filing; many are the source down or the mapping broken, and the refresh stops
  // there instead of opening a pull request on data partly captured.
  const attempted = done + failed;
  if (attempted > 0 && failed > Math.max(3, attempted * MAX_FAILED_SHARE)) {
    console.error(`${failed} of ${attempted} captures failed, more than ${MAX_FAILED_SHARE * 100}%: stopping.`);
    process.exitCode = 1;
  }
}

const MAX_FAILED_SHARE = 0.05;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
