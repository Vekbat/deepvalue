/**
 * Fetches into the SEC cache everything a capture of these companies reads, plus the instances of each one's latest
 * 10-K and 10-Q (the filing reader's rules read them), and writes nothing else. Run once before a kind is built, so
 * its builders work from the cache (capture.ts --from-cache) without talking to the SEC.
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --env-file=<.env.local> scripts/universe/prewarm.ts [--kind bank|insurer|reit|parts] [TICKERS]
 */

import { fileURLToPath } from "node:url";
import { companyKind } from "../../src/data/kinds";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { FilingInstanceReader } from "../../src/data/providers/edgar/instance";
import { EdgarProvider } from "../../src/data/providers/edgar/provider";
import { readManifest } from "./manifest";

const DAY = 24 * 3600 * 1000;

interface Submissions {
  filings?: { recent?: { accessionNumber?: string[]; form?: string[]; filingDate?: string[] } };
}

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const args = process.argv.slice(2);
  const kindArg = args.includes("--kind") ? args[args.indexOf("--kind") + 1] : null;
  const named = new Set(args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--kind").map((a) => a.toUpperCase()));
  const manifest = await readManifest();
  const todo = manifest.entries.filter((entry) => {
    if (named.size) return named.has(entry.ticker);
    const kind = companyKind(entry);
    return kind !== "operating" && (!kindArg || kind === kindArg);
  });
  const client = new EdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR });
  const provider = new EdgarProvider(client);
  const reader = new FilingInstanceReader(client);
  console.log(`${todo.length} companies to pre-warm`);
  let ok = 0;
  for (const entry of todo) {
    try {
      await provider.getFinancials(entry.ticker);
      const cik = entry.cik.padStart(10, "0");
      const submissions = await client.getJson<Submissions>(`https://data.sec.gov/submissions/CIK${cik}.json`, DAY);
      const recent = submissions.filings?.recent;
      const forms = recent?.form ?? [];
      for (const wanted of ["10-K", "10-Q"]) {
        const i = forms.findIndex((form) => form === wanted);
        if (i < 0) continue;
        await reader.read({ cik, accession: recent!.accessionNumber![i]!, form: wanted, filed: recent!.filingDate![i]! }, () => false);
      }
      ok += 1;
      console.log(`${entry.ticker.padEnd(6)} ok`);
    } catch (error) {
      console.log(`${entry.ticker.padEnd(6)} FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`\n${ok} of ${todo.length} pre-warmed`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
