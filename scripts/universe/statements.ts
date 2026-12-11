/**
 * Pulls a company's own statements from the 10-K our latest annual figures
 * cite, so a reader who did not write the mapping can check them.
 *
 *   npm run universe:statements -- --out DIR HCA KO ...
 *   npm run universe:statements -- --out DIR --year 2023 COHR   an earlier year, from the 10-K its revenue cites
 *
 * For each company it writes DIR/TICKER/: income.txt, balance.txt, cashflow.txt
 * (the statements as the filing renders them, as plain text) and ours.json (the
 * twelve headline figures from our snapshot, with the filing they cite). The
 * filing pages are untrusted text: they are saved as text for reading, never
 * run, and nothing in them is followed. Needs SEC_CONTACT_EMAIL in .env.local.
 */

import { specFor } from "../../src/workspace/kinds";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SourcedValue } from "../../src/data/model";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { PREDECESSOR_CIK } from "../../src/data/providers/edgar/provider";
import { DEMO_DIR } from "./manifest";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let last = 0;

async function secText(url: string, userAgent: string): Promise<string> {
  const wait = last + 150 - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(url, { headers: { "User-Agent": userAgent } });
    if (response.ok) return response.text();
    if (response.status === 404) throw new Error(`not found: ${url}`);
    await sleep(1000 * (attempt + 1));
  }
  throw new Error(`failed: ${url}`);
}

/** A rendered statement page as text: one line per table row, cells separated by " | ". */
function tableText(html: string): string {
  return html
    .replace(/\s*\n\s*/g, " ")
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " | ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#\d+;/g, " ")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").replace(/(\|\s*)+$/, "").trim())
    .filter((line) => line.replace(/[|\s]/g, "").length > 0)
    .join("\n");
}

const STATEMENTS: { file: string; match: RegExp; avoid: RegExp }[] = [
  { file: "income", match: /(statements? of (consolidated )?(income|operations|earnings)|income statements?|statements? of (comprehensive )?(income|operations))/i, avoid: /comprehensive income(?! and)|parenthetical|details|segment/i },
  { file: "balance", match: /(balance sheets?|statements? of financial (position|condition))/i, avoid: /parenthetical|details/i },
  { file: "cashflow", match: /cash flows?/i, avoid: /parenthetical|details|supplemental/i },
];

async function main(): Promise<void> {
  const email = process.env.SEC_CONTACT_EMAIL;
  if (!email) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const userAgent = `deepvalue ${email}`;
  const args = process.argv.slice(2);
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
  if (!out) throw new Error("Give --out DIR.");
  const year = args.includes("--year") ? Number(args[args.indexOf("--year") + 1]) : null;
  const tickers = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out" && args[i - 1] !== "--year").map((a) => a.toUpperCase());

  for (const ticker of tickers) {
    try {
      const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot;
      const { financials } = snapshot;
      const pick = <T extends { fiscalYear: number }>(list: T[]): T => (year ? list.find((s) => s.fiscalYear === year) : list.at(-1)) ?? list.at(-1)!;
      const income = pick(financials.annual.incomeStatements);
      const balance = pick(financials.annual.balanceSheets);
      const cash = pick(financials.annual.cashFlowStatements);
      const cite = (v: SourcedValue | null | undefined) =>
        v ? { value: v.value, source: v.source.kind === "reported" ? `${v.source.tag}, ${v.source.end}` : "formula" in v.source ? `derived: ${v.source.formula}` : v.source.kind } : null;
      const ours = {
        ticker,
        name: financials.identity.name,
        fiscalYear: income.fiscalYear,
        periodEnd: income.date,
        units: "US dollars (not millions); shares in shares; EPS in dollars",
        revenue: cite(income.revenue),
        operatingIncome: cite(income.operatingIncome),
        netIncome: cite(income.netIncome),
        depreciationAndAmortization: cite(cash.depreciationAndAmortization ?? income.depreciationAndAmortization),
        minorityShareOfProfit: cite(income.minorityShareOfProfit),
        dilutedShares: cite(income.weightedAverageSharesOutDiluted),
        epsDiluted: cite(income.epsDiluted),
        totalAssets: cite(balance.totalAssets),
        cash: cite(balance.cashAndCashEquivalents),
        totalDebt: cite(balance.totalDebt),
        totalEquity: cite(balance.totalStockholdersEquity),
        operatingCashFlow: cite(cash.operatingCashFlow),
        capitalExpenditure: cite(cash.capitalExpenditure),
        // A built kind's own figures for the filing check (CET1 ratio, NOI, FFO), as its spec reads them.
        ...(financials.kind && financials.kind !== "operating" && specFor(financials.kind).built
          ? { filingCheck: specFor(financials.kind).filingCheckFigures.map((f) => ({ id: f.id, label: f.label, ...(cite(f.read(financials)) ?? { value: null }) })) }
          : {}),
      };
      // The 10-K that the latest revenue cites; else the newest 10-K in the snapshot.
      const revenueSource = income.revenue?.source;
      const cited = revenueSource && revenueSource.kind === "reported" ? financials.filings[revenueSource.filing] : undefined;
      const filing = cited?.form?.startsWith("10-K") ? cited : [...financials.filings].filter((f) => f.form.startsWith("10-K")).sort((a, b) => b.filed.localeCompare(a.filed))[0];
      if (!filing) throw new Error("no 10-K in the snapshot");
      // A filing made before a successor issuer took over sits under the predecessor's CIK.
      const ciks = [financials.identity.cik, PREDECESSOR_CIK[financials.identity.cik]?.cik].filter((c): c is string => Boolean(c));
      let base = "";
      let summary = "";
      for (const cik of ciks) {
        base = `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${filing.accession.replace(/-/g, "")}`;
        try {
          summary = await secText(`${base}/FilingSummary.xml`, userAgent);
          break;
        } catch (error) {
          if (cik === ciks.at(-1)) throw error;
        }
      }
      const reports = [...summary.matchAll(/<Report[^>]*>([\s\S]*?)<\/Report>/g)].map((m) => ({
        short: /<ShortName>([\s\S]*?)<\/ShortName>/.exec(m[1])?.[1] ?? "",
        file: /<HtmlFileName>([\s\S]*?)<\/HtmlFileName>/.exec(m[1])?.[1] ?? "",
        category: /<MenuCategory>([\s\S]*?)<\/MenuCategory>/.exec(m[1])?.[1] ?? "",
      }));
      const dir = join(out, year ? `${ticker}-FY${year}` : ticker);
      await mkdir(dir, { recursive: true });
      const found: Record<string, string> = {};
      for (const s of STATEMENTS) {
        // A statement titled "... Operations and Comprehensive Income" is the income statement when there is no other.
        const loose = s.file === "income" ? /parenthetical|details|segment/i : s.avoid;
        const pick =
          reports.find((r) => r.category === "Statements" && s.match.test(r.short) && !s.avoid.test(r.short)) ??
          reports.find((r) => s.match.test(r.short) && !s.avoid.test(r.short)) ??
          reports.find((r) => r.category === "Statements" && s.match.test(r.short) && !loose.test(r.short));
        if (!pick?.file) continue;
        const html = await secText(`${base}/${pick.file}`, userAgent);
        await writeFile(join(dir, `${s.file}.txt`), `${pick.short}\n${tableText(html)}\n`);
        found[s.file] = pick.short;
      }
      await writeFile(join(dir, "ours.json"), `${JSON.stringify({ ...ours, filing: { ...filing, url: `${base}/` }, statementsFound: found }, null, 1)}\n`);
      console.log(`${ticker.padEnd(6)} ${filing.form} ${filing.filed}: ${Object.keys(found).join(", ") || "no statements found"}`);
    } catch (error) {
      console.log(`${ticker.padEnd(6)} FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
