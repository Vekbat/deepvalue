/**
 * Saves the finance receivables of the companies whose finance arm the saved data leaves inside consolidated debt
 * (Deere, GM, Caterpillar), so net debt can be taken as debt less those receivables: what the finance arm borrows is
 * matched by what it has lent, and its interest is already inside operating costs.
 *
 *   npx tsx --env-file=.env.local scripts/universe/receivables.ts
 *
 * Reads each company's latest 10-Q or 10-K instance (the filing its saved balance sheet came from) through the EDGAR
 * client, cached and throttled, and writes src/data/reference/finance-receivables.json. The SEC's company facts do
 * not carry these lines for Deere (an extension tag) or GM (a business-group dimension), so the instance is read.
 * Ford, PACCAR and Textron need nothing: their saved debt is already the industrial business's alone.
 *
 * The instance is untrusted data: parsed as XML, numbers only, nothing in it followed.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { FilingInstanceReader, type InstanceFact } from "../../src/data/providers/edgar/instance";
import type { FinanceReceivables } from "../../src/data/reference/receivables";
import { DEMO_DIR } from "./manifest";

const OUT = fileURLToPath(new URL("../../src/data/reference/finance-receivables.json", import.meta.url));

/** Which facts are the finance arm's receivables, net of allowances, for each company: current and non-current. */
const RULES: Record<string, { label: string; current: (f: InstanceFact) => boolean; nonCurrent: (f: InstanceFact) => boolean }> = {
  // Deere's balance sheet shows "Financing receivables – net" and "Financing receivables securitized – net" (one
  // extension concept split by whether the receivables are pledged); it does not split them by maturity.
  DE: {
    label: "Financing receivables – net plus financing receivables securitized – net (John Deere Financial)",
    current: (f) => f.concept === "de:NotesReceivableAndNetInvestmentInLeaseNet" && keysAre(f, ["us-gaap:PledgedStatusAxis"]),
    nonCurrent: () => false,
  },
  GM: {
    label: "GM Financial receivables, net, current and non-current",
    current: (f) => f.concept === "us-gaap:NotesAndLoansReceivableNetCurrent" && f.dimensions["gm:BusinessGroupAxis"] === "gm:GmFinancialMember" && keysAre(f, ["gm:BusinessGroupAxis"]),
    nonCurrent: (f) => f.concept === "us-gaap:NotesAndLoansReceivableNetNoncurrent" && f.dimensions["gm:BusinessGroupAxis"] === "gm:GmFinancialMember" && keysAre(f, ["gm:BusinessGroupAxis"]),
  },
  CAT: {
    label: "Receivables – finance and long-term receivables – finance (Cat Financial)",
    current: (f) => f.concept === "us-gaap:NotesAndLoansReceivableNetCurrent" && keysAre(f, []),
    nonCurrent: (f) => f.concept === "us-gaap:NotesAndLoansReceivableNetNoncurrent" && keysAre(f, []),
  },
};

function keysAre(fact: InstanceFact, axes: string[]): boolean {
  const keys = Object.keys(fact.dimensions);
  return keys.length === axes.length && keys.every((key) => axes.includes(key));
}

async function main(): Promise<void> {
  const email = process.env.SEC_CONTACT_EMAIL;
  if (!email) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const reader = new FilingInstanceReader(new EdgarClient({ contactEmail: email, cacheDir: process.env.EDGAR_CACHE_DIR }));
  const out: Record<string, FinanceReceivables> = {};
  for (const [ticker, rule] of Object.entries(RULES)) {
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot;
    const financials = snapshot.financials;
    const sheet = financials.ltm.balanceSheet ?? financials.annual.balanceSheets.at(-1);
    const source = sheet?.cashAndCashEquivalents?.source;
    if (!sheet || !source || source.kind !== "reported") throw new Error(`${ticker}: no reported balance sheet to date the receivables to.`);
    const filing = financials.filings[source.filing];
    if (!filing) throw new Error(`${ticker}: the balance sheet's filing is not listed.`);
    const cik = financials.identity.cik;
    const read = await reader.read({ cik, accession: filing.accession, form: filing.form, filed: filing.filed }, (f) => !f.start && f.end === sheet.date && f.unit === "USD");
    if (!read) throw new Error(`${ticker}: the filing's instance could not be read.`);
    // Each fact once: an instance can state the same fact in more than one place.
    const sum = (pick: (f: InstanceFact) => boolean): number => {
      const seen = new Set<string>();
      let total = 0;
      for (const fact of read.facts.filter(pick)) {
        const key = `${fact.concept}|${JSON.stringify(fact.dimensions)}`;
        if (seen.has(key) || fact.value === null) continue;
        seen.add(key);
        total += fact.value;
      }
      return total;
    };
    const current = sum(rule.current);
    const nonCurrent = sum(rule.nonCurrent);
    if (!(current + nonCurrent > 0)) throw new Error(`${ticker}: no finance receivables found in ${filing.accession}.`);
    out[ticker] = {
      date: sheet.date,
      current,
      nonCurrent,
      total: current + nonCurrent,
      label: rule.label,
      form: filing.form,
      filed: filing.filed,
      accession: filing.accession,
      url: `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.accession.replace(/-/g, "")}/`,
    };
    console.log(`${ticker} ${sheet.date}: ${(current / 1e6).toFixed(0)}m + ${(nonCurrent / 1e6).toFixed(0)}m = ${((current + nonCurrent) / 1e6).toFixed(0)}m (${filing.form} ${filing.accession})`);
  }
  await writeFile(OUT, `${JSON.stringify({ source: "Each company's latest 10-Q or 10-K, its own XBRL instance", retrieved: new Date().toISOString().slice(0, 10), companies: out }, null, 1)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
