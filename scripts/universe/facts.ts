/**
 * Prints a company's filed XBRL facts, for investigating a mapping problem.
 * Read-only: it never writes snapshots or the manifest.
 *
 *   npm run -s universe:facts -- TICKER                 every tag with a value in the last three fiscal years
 *   npm run -s universe:facts -- TICKER 'Debt|Borrow'   tags matching a pattern, with every annual and quarterly value
 *   npm run -s universe:facts -- TICKER --tag LongTermDebt  one tag, every value
 *
 * Values print in the filing's unit (USD, shares, USD/shares). Uses the SEC
 * cache, so a company already captured needs no request. Needs SEC_CONTACT_EMAIL.
 */

import { fileURLToPath } from "node:url";
import type { CompanyFactsJson, RawFact } from "../../src/data/mapping/build";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { PREDECESSOR_CIK, mergeFacts } from "../../src/data/providers/edgar/provider";
import { readManifest } from "./manifest";

const factsUrl = (cik: string): string => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
const DAY = 86_400_000;

function show(rows: RawFact[], unit: string): string {
  return rows
    .map((r) => `    ${r.start ? `${r.start}..` : ""}${r.end}  ${r.fp ?? ""} ${r.form ?? ""} filed ${r.filed}  ${unit === "USD" ? (r.val / 1e6).toLocaleString("en-US", { maximumFractionDigits: 1 }) + "m" : r.val.toLocaleString("en-US")}`)
    .join("\n");
}

async function main(): Promise<void> {
  const email = process.env.SEC_CONTACT_EMAIL;
  if (!email) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const args = process.argv.slice(2);
  const ticker = args[0]?.toUpperCase();
  if (!ticker) throw new Error("Give a ticker.");
  const exact = args.includes("--tag") ? args[args.indexOf("--tag") + 1] : null;
  const pattern = !exact && args[1] && !args[1].startsWith("--") ? new RegExp(args[1], "i") : null;

  const entry = (await readManifest()).entries.find((e) => e.ticker === ticker);
  if (!entry) throw new Error(`${ticker} is not in the manifest.`);
  const client = new EdgarClient({ contactEmail: email, cacheDir: process.env.EDGAR_CACHE_DIR });
  let facts = await client.getJson<CompanyFactsJson>(factsUrl(entry.cik), 30 * DAY);
  const predecessor = PREDECESSOR_CIK[entry.cik];
  if (predecessor) facts = mergeFacts(await client.getJson<CompanyFactsJson>(factsUrl(predecessor.cik), 30 * DAY), facts);

  const cutoff = `${new Date().getFullYear() - 4}-01-01`;
  console.log(`${ticker} ${entry.name} (CIK ${entry.cik}, SIC ${entry.sic}, ${entry.group})`);
  for (const [taxonomy, tags] of Object.entries(facts.facts)) {
    for (const [tag, body] of Object.entries(tags).sort(([a], [b]) => a.localeCompare(b))) {
      if (exact ? tag !== exact : pattern ? !pattern.test(tag) : false) continue;
      for (const [unit, rows] of Object.entries(body.units ?? {})) {
        const recent = rows.filter((r) => r.end >= cutoff && (r.form?.startsWith("10-K") || r.form?.startsWith("10-Q") || r.form?.startsWith("20-F")));
        if (recent.length === 0) continue;
        if (!exact && !pattern) {
          const latest = recent.filter((r) => r.form?.startsWith("10-K")).at(-1) ?? recent.at(-1)!;
          console.log(`${taxonomy}:${tag} [${unit}] ${recent.length} values; latest ${latest.end} ${unit === "USD" ? (latest.val / 1e6).toFixed(1) + "m" : latest.val}`);
          continue;
        }
        // One row per period and filing, newest filing last.
        const seen = new Set<string>();
        const unique = recent.filter((r) => {
          const key = `${r.start}|${r.end}|${r.accn}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        console.log(`${taxonomy}:${tag} [${unit}]\n${show(unique, unit)}`);
      }
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
