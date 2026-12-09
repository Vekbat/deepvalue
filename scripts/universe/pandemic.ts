/**
 * Which covered companies' revenue fell by more than 15% in the pandemic's first year: casinos, cruise lines,
 * airlines, hotels, live events, and the oil companies whose prices fell with demand. Their saved five fiscal years
 * start in 2021 or 2022, some still in the recovery, so a growth rate measured over them is a rebound (Las Vegas
 * Sands' revenue tripled from 2022 to 2025), and the projection would carry it on. The app leaves out of the growth
 * base the years to 2022 whose revenue had not regained 85% of the year before the pandemic
 * (src/engines/shared/defaults.ts). Written to src/data/reference/pandemic-revenue.json.
 *
 *   npx tsx --env-file=.env.local scripts/universe/pandemic.ts
 *
 * Source: each company's XBRL company facts from SEC EDGAR, through the EdgarClient (cached). For each company, the
 * fiscal year ending between Apr 1, 2019 and Mar 31, 2020 (before) and the one after it, both from the latest annual
 * report that states the two side by side, so a business sold or spun off since is on one basis in both. Revenue is
 * the largest of the usual revenue tags for the period. Needs SEC_CONTACT_EMAIL.
 */

import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanyFactsJson, RawFact } from "../../src/data/mapping/build";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { PREDECESSOR_CIK, mergeFacts } from "../../src/data/providers/edgar/provider";
import type { PandemicRevenue } from "../../src/data/reference/pandemic";
import { readManifest } from "./manifest";

const OUT = fileURLToPath(new URL("../../src/data/reference/pandemic-revenue.json", import.meta.url));
const DAY = 86_400_000;
const factsUrl = (cik: string): string => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`;
/** A fall in revenue larger than this in the pandemic's first year marks a company. */
export const PANDEMIC_FALL = 0.15;

const REVENUE_TAGS = [
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet",
  "SalesRevenueGoodsNet",
  "SalesRevenueServicesNet",
  "RevenuesNetOfInterestExpense",
];

interface Year {
  end: string;
  value: number;
  accn: string;
  filed: string;
}

/** Annual revenue facts for fiscal years ending within [from, to], the largest of the revenue tags per filing. */
function annualRevenues(facts: CompanyFactsJson, from: string, to: string): Year[] {
  const byFiling = new Map<string, Year>();
  for (const tag of REVENUE_TAGS) {
    const rows: RawFact[] = facts.facts["us-gaap"]?.[tag]?.units?.USD ?? [];
    for (const r of rows) {
      if (!r.start || r.end < from || r.end > to || !(r.form?.startsWith("10-K") || r.form?.startsWith("20-F"))) continue;
      const days = (Date.parse(r.end) - Date.parse(r.start)) / DAY;
      if (!(days > 330 && days < 400)) continue;
      const key = `${r.accn}|${r.end}`;
      const seen = byFiling.get(key);
      if (!seen || r.val > seen.value) byFiling.set(key, { end: r.end, value: r.val, accn: r.accn, filed: r.filed });
    }
  }
  return [...byFiling.values()];
}

/**
 * Revenue in the year before the pandemic and the year after, both from the latest filing that states the two side
 * by side, so a business sold or spun off since (restated in later filings) is on one basis in both.
 */
export function pandemicYears(facts: CompanyFactsJson): { before: Year; after: Year } | null {
  const before = annualRevenues(facts, "2019-04-01", "2020-03-31");
  const after = annualRevenues(facts, "2020-04-01", "2021-03-31");
  let best: { before: Year; after: Year } | null = null;
  for (const a of after) {
    const b = before.find((year) => year.accn === a.accn);
    if (b && (!best || a.filed > best.after.filed)) best = { before: b, after: a };
  }
  return best;
}

async function main(): Promise<void> {
  const email = process.env.SEC_CONTACT_EMAIL;
  if (!email) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const client = new EdgarClient({ contactEmail: email, cacheDir: process.env.EDGAR_CACHE_DIR });
  const manifest = await readManifest();
  const companies = manifest.entries.filter((e) => e.state !== "not-covered" && e.capturedAt);
  const hit: Record<string, PandemicRevenue> = {};
  const missing: string[] = [];
  for (const entry of companies) {
    let facts: CompanyFactsJson;
    try {
      facts = await client.getJson<CompanyFactsJson>(factsUrl(entry.cik), 60 * DAY);
      const predecessor = PREDECESSOR_CIK[entry.cik];
      if (predecessor) facts = mergeFacts(await client.getJson<CompanyFactsJson>(factsUrl(predecessor.cik), 60 * DAY), facts);
    } catch {
      missing.push(entry.ticker);
      continue;
    }
    const years = pandemicYears(facts);
    if (!years || !(years.before.value > 0)) {
      missing.push(entry.ticker);
      continue;
    }
    const { before, after } = years;
    const fall = 1 - after.value / before.value;
    if (fall > PANDEMIC_FALL) {
      hit[entry.ticker] = {
        before: { end: before.end, revenue: before.value },
        after: { end: after.end, revenue: after.value },
        fall: Math.round(fall * 1000) / 1000,
      };
    }
  }
  await writeFile(
    OUT,
    `${JSON.stringify(
      {
        source: "SEC EDGAR XBRL company facts, each company's latest 10-K stating the year",
        url: "https://www.sec.gov/edgar/sec-api-documentation",
        method: `Revenue in the fiscal year ending Apr 1, 2019 to Mar 31, 2020 and in the year after it; listed when it fell by more than ${PANDEMIC_FALL * 100}%.`,
        retrieved: new Date().toISOString().slice(0, 10),
        companies: Object.fromEntries(Object.entries(hit).sort(([a], [b]) => a.localeCompare(b))),
      },
      null,
      1,
    )}\n`,
  );
  console.log(`${Object.keys(hit).length} companies fell more than ${PANDEMIC_FALL * 100}%: ${Object.keys(hit).join(", ")}`);
  console.log(`No pre-pandemic year read for ${missing.length}: ${missing.join(", ")}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
