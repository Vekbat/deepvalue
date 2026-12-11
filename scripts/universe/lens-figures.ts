/**
 * Saves the filed figures the two cross-check views on operating companies need (src/workspace/kinds/operating.ts),
 * without touching any snapshot or the manifest:
 *
 * - For the captive finance industrials whose statements consolidate the finance arm (Deere, GM, Caterpillar): the
 *   arm's own book equity, cash, pre-tax income, interest and depreciation over the last twelve months, from the arm's
 *   own 10-Q and 10-K (it files with the SEC as a separate registrant); the industrial business's debt where the
 *   parent's filing tags it by business (GM's Automotive, Caterpillar's ME&T), else the arm's own debt (John Deere
 *   Capital's); and the industrial peers' EV / EBITDA at the saved prices (peer-multiples.json).
 * - For the regulated utilities valued on a different lens: dividends declared per share for each fiscal year the
 *   latest 10-K states, and the latest quarter's, from the SEC's company facts.
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --env-file=<.env.local> scripts/universe/lens-figures.ts
 *
 * Reads the SEC responses already cached first (a response not cached is fetched through the EDGAR client, spaced and
 * with the SEC User-Agent). Filings are untrusted data: numbers only, nothing in them followed. Run it again after
 * peer-multiples.ts, so the industrial multiples are at the same prices as the comparables.
 */

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { FilingInstanceReader, type InstanceFact } from "../../src/data/providers/edgar/instance";
import { CAPTIVE_ARMS, FINANCE_ARM_PEER_REASON, type CaptiveFigures, type CaptiveTicker, type LensFiledFigure, type LensWorkedFigure, type UtilityFigures } from "../../src/workspace/kinds/operating";
import { isCaptiveFinance } from "../../src/workspace/lens";
import { startingPeers } from "../../src/workspace/peers";
import { DEMO_DIR, readManifest } from "./manifest";

const OUT = fileURLToPath(new URL("../../src/data/reference/lens-figures.json", import.meta.url));
const PEER_MULTIPLES = fileURLToPath(new URL("../../src/data/reference/peer-multiples.json", import.meta.url));
const DAMODARAN = fileURLToPath(new URL("../../src/data/reference/damodaran-ev-ebitda.json", import.meta.url));
const DAY = 86_400_000;

/** Responses already cached are read whatever their age; the figures are dated by their filings, not by the fetch. */
class CachedClient extends EdgarClient {
  override getJson<T>(url: string): Promise<T> {
    return super.getJson<T>(url, Number.MAX_SAFE_INTEGER);
  }
  override getText(url: string): Promise<string> {
    return super.getText(url, Number.MAX_SAFE_INTEGER);
  }
}

interface FactRow {
  start?: string;
  end: string;
  val: number;
  accn: string;
  fy?: number;
  fp?: string;
  form?: string;
  filed: string;
}
interface CompanyFacts {
  entityName: string;
  facts: Record<string, Record<string, { units?: Record<string, FactRow[]> }>>;
}

const factsUrl = (cik: string): string => `https://data.sec.gov/api/xbrl/companyfacts/CIK${cik.padStart(10, "0")}.json`;
const days = (row: FactRow): number => (row.start ? (Date.parse(row.end) - Date.parse(row.start)) / DAY : 0);
const isForm = (row: FactRow, prefix: string): boolean => Boolean(row.form?.startsWith(prefix));

function rowsOf(facts: CompanyFacts, tag: string, unit: string): FactRow[] {
  return (facts.facts["us-gaap"]?.[tag]?.units?.[unit] ?? []).filter((row) => isForm(row, "10-K") || isForm(row, "10-Q"));
}

function filed(cik: string, tag: string, label: string, row: FactRow, dimensions?: Record<string, string>): LensFiledFigure {
  return {
    value: row.val,
    label,
    tag,
    cik: cik.padStart(10, "0"),
    form: row.form!,
    filed: row.filed,
    accession: row.accn,
    ...(row.start ? { start: row.start } : {}),
    end: row.end,
    ...(dimensions && Object.keys(dimensions).length ? { dimensions } : {}),
  };
}

/** The latest filing's value for a point in time, from the first tag that has one. */
function atDate(facts: CompanyFacts, cik: string, tags: string[], date: string, label: string): LensFiledFigure {
  for (const tag of tags) {
    const row = rowsOf(facts, tag, "USD").filter((r) => !r.start && r.end === date).sort((a, b) => a.filed.localeCompare(b.filed)).at(-1);
    if (row) return filed(cik, tag, label, row);
  }
  throw new Error(`${facts.entityName}: no ${label} (${tags.join(", ")}) at ${date}.`);
}

/**
 * The twelve months to a quarter end, from one tag: the fiscal year (latest 10-K) plus the year to date less the same
 * period a year earlier, both from the latest 10-Q; or the fiscal year alone when it ends on that date.
 */
function twelveMonths(facts: CompanyFacts, cik: string, tags: string[], end: string, label: string): LensWorkedFigure {
  for (const tag of tags) {
    const rows = rowsOf(facts, tag, "USD").filter((r) => r.start);
    const year = rows.filter((r) => isForm(r, "10-K") && days(r) > 350 && days(r) < 380 && r.end <= end).sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed)).at(-1);
    if (!year) continue;
    if (year.end === end) return { value: year.val, label, formula: `${label}, the fiscal year to ${end}`, terms: [{ figure: filed(cik, tag, `${label}, fiscal year`, year) }] };
    const toDate = rows.filter((r) => isForm(r, "10-Q") && r.end === end && r.start! > year.end.slice(0, 10) && days(r) > 80).sort((a, b) => days(b) - days(a) || b.filed.localeCompare(a.filed))[0];
    if (!toDate) continue;
    const priorEnd = new Date(Date.parse(toDate.end) - 364 * DAY).toISOString().slice(0, 10);
    const prior = rows
      .filter((r) => r.accn === toDate.accn && r.start! < toDate.start! && Math.abs(days(r) - days(toDate)) < 8 && Math.abs(Date.parse(r.end) - Date.parse(priorEnd)) < 8 * DAY)
      .at(0);
    if (!prior) continue;
    return {
      value: year.val + toDate.val - prior.val,
      label,
      formula: `${label}: the fiscal year to ${year.end}, plus the year to date to ${toDate.end}, less the same period a year earlier`,
      terms: [
        { figure: filed(cik, tag, `${label}, fiscal year to ${year.end}`, year) },
        { op: "+", figure: filed(cik, tag, `${label}, year to date to ${toDate.end}`, toDate) },
        { op: "−", figure: filed(cik, tag, `${label}, year to date to ${prior.end}`, prior) },
      ],
    };
  }
  throw new Error(`${facts.entityName}: no twelve months of ${label} (${tags.join(", ")}) to ${end}.`);
}

/** Facts of one filing's own XBRL instance at a date, by concept and dimension. */
async function instanceSum(
  reader: FilingInstanceReader,
  filing: { cik: string; accession: string; form: string; filed: string },
  date: string,
  picks: readonly { concept: string; axis?: string; member?: string }[],
  label: string,
): Promise<LensWorkedFigure> {
  const read = await reader.read(filing, (f) => !f.start && f.end === date && f.unit === "USD");
  if (!read) throw new Error(`${filing.accession}: the filing's instance could not be read.`);
  const terms: LensWorkedFigure["terms"] = [];
  for (const pick of picks) {
    const fact = read.facts.find(
      (f: InstanceFact) =>
        f.concept === pick.concept &&
        f.value !== null &&
        (pick.axis ? Object.keys(f.dimensions).length === 1 && f.dimensions[pick.axis] === pick.member : Object.keys(f.dimensions).length === 0),
    );
    if (!fact) continue;
    terms.push({
      ...(terms.length ? { op: "+" as const } : {}),
      figure: {
        value: fact.value!,
        label: pick.member ? `${pick.concept.replace(/^us-gaap:/, "")} [${pick.member.replace(/^\w+:/, "")}]` : pick.concept.replace(/^us-gaap:/, ""),
        tag: pick.concept.replace(/^us-gaap:/, ""),
        cik: filing.cik.padStart(10, "0"),
        form: filing.form,
        filed: filing.filed,
        accession: filing.accession,
        end: date,
        dimensions: fact.dimensions,
      },
    });
  }
  if (!terms.length) throw new Error(`${filing.accession}: none of ${picks.map((p) => p.concept).join(", ")} at ${date}.`);
  return { value: terms.reduce((sum, t) => sum + t.figure.value, 0), label, formula: `${label}: ${terms.map((t) => t.figure.label).join(" + ")}`, terms };
}

async function captive(client: CachedClient, reader: FilingInstanceReader, ticker: CaptiveTicker, peerMultiples: PeerMultiples, damodaran: Damodaran): Promise<CaptiveFigures> {
  const rule = CAPTIVE_ARMS[ticker];
  const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot;
  const parent = snapshot.financials;
  const sheet = parent.ltm.balanceSheet ?? parent.annual.balanceSheets.at(-1)!;
  const date = sheet.date;
  const cashSource = sheet.cashAndCashEquivalents?.source;
  // The parent's filing for the balance sheet date: the one its cash is reported from.
  const parentFiling = cashSource?.kind === "reported" ? parent.filings[cashSource.filing] : undefined;
  if (!parentFiling) throw new Error(`${ticker}: the saved balance sheet's filing is not listed.`);
  const facts = await client.getJson<CompanyFacts>(factsUrl(rule.cik));
  const armCik = rule.cik;
  const figures: CaptiveFigures = {
    ticker,
    date,
    arm: { name: rule.arm, short: rule.short, cik: armCik.padStart(10, "0") },
    equity: atDate(facts, armCik, ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"], date, `${rule.short}'s equity`),
    cash: atDate(facts, armCik, ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsAndShortTermInvestments"], date, `${rule.short}'s cash`),
    pretax: twelveMonths(
      facts,
      armCik,
      ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
      date,
      `${rule.short}'s pre-tax income`,
    ),
    interest: twelveMonths(facts, armCik, ["InterestExpense", "InterestExpenseOperating", "InterestExpenseNonoperating", "InterestExpenseDebt"], date, `${rule.short}'s interest expense`),
    depreciation: twelveMonths(facts, armCik, ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "Depreciation"], date, `${rule.short}'s depreciation and amortization`),
    industrialDebt: null,
    armDebt: null,
    multiple: industrialMultiple(ticker, peerMultiples, damodaran),
  };
  if (rule.debt.from === "parent") {
    figures.industrialDebt = await instanceSum(
      reader,
      { cik: parent.identity.cik, accession: parentFiling.accession, form: parentFiling.form, filed: parentFiling.filed },
      date,
      rule.debt.picks,
      rule.debt.label,
    );
  } else {
    // The arm's own balance sheet, from its 10-Q's instance (its borrowings carry its own tags, which company facts leave out).
    const armFiling = figures.equity;
    figures.armDebt = await instanceSum(reader, { cik: armCik, accession: armFiling.accession, form: armFiling.form, filed: armFiling.filed }, date, rule.debt.picks, rule.debt.label);
  }
  return figures;
}

interface PeerMultiples {
  priceDate: string | null;
  companies: Record<string, { name: string; period: string; multiples: { evEbitda: number | null } }>;
}

interface Damodaran {
  source: string;
  url: string;
  dataAsOf: string;
  industries: { industry: string; firms: number; evToEbitda: number }[];
}

/** The starting peers less those that carry a finance arm of their own and any the rule names, or the industry figure the rule names. */
function industrialMultiple(ticker: CaptiveTicker, file: PeerMultiples, damodaran: Damodaran): CaptiveFigures["multiple"] {
  const rule = CAPTIVE_ARMS[ticker].multiple;
  if (rule.from === "industry") {
    const row = damodaran.industries.find((i) => i.industry === rule.industry);
    if (!row) throw new Error(`${ticker}: no ${rule.industry} row in Damodaran's EV / EBITDA table.`);
    return {
      peers: [],
      excluded: [],
      industry: { name: row.industry, firms: row.firms, evEbitda: row.evToEbitda, source: "Damodaran", url: damodaran.url, asOf: damodaran.dataAsOf },
      priceDate: null,
    };
  }
  const exclude: Record<string, string> = rule.exclude;
  const peers: CaptiveFigures["multiple"]["peers"] = [];
  const excluded: CaptiveFigures["multiple"]["excluded"] = [];
  for (const peer of startingPeers(ticker).tickers) {
    const entry = file.companies[peer];
    const evEbitda = entry?.multiples.evEbitda ?? null;
    const reason = isCaptiveFinance(peer) ? FINANCE_ARM_PEER_REASON : exclude[peer];
    if (reason) excluded.push({ ticker: peer, evEbitda, reason });
    else if (entry && evEbitda !== null) peers.push({ ticker: peer, name: entry.name, period: entry.period, evEbitda });
    else excluded.push({ ticker: peer, evEbitda: null, reason: "has no saved EV / EBITDA" });
  }
  return { peers, excluded, industry: null, priceDate: file.priceDate };
}

async function utility(client: CachedClient, ticker: string, cik: string): Promise<UtilityFigures> {
  const facts = await client.getJson<CompanyFacts>(factsUrl(cik));
  // Of the two per-share tags, the one whose latest 10-K reaches the latest fiscal year (declared on a tie); every year
  // that 10-K states (one basis: a split since is restated in it).
  const candidates = ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"]
    .map((tag) => {
      const rows = rowsOf(facts, tag, "USD/shares").filter((r) => r.start);
      const annual = rows.filter((r) => isForm(r, "10-K") && days(r) > 350 && days(r) < 380);
      const latest = annual.sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed)).at(-1);
      return { tag, rows, annual, latest };
    })
    .filter((c) => c.latest && Date.parse(c.latest.end) > Date.now() - 2 * 365 * DAY);
  const best = candidates.sort((a, b) => b.latest!.end.localeCompare(a.latest!.end))[0];
  if (best) {
    const { tag, rows, annual, latest } = best;
    const label = tag.endsWith("Declared") ? "Dividends declared per share" : "Dividends paid per share";
    const years = annual
      .filter((r) => r.accn === latest!.accn)
      .sort((a, b) => a.end.localeCompare(b.end))
      .filter((r, i, all) => all.findIndex((o) => o.end === r.end) === i)
      .map((r) => filed(cik, tag, `${label}, fiscal year to ${r.end}`, r));
    // The twelve months to the latest 10-Q: the fiscal year, plus the year to date, less the same period a year earlier.
    const toDate = rows
      .filter((r) => isForm(r, "10-Q") && r.end > latest!.end && r.start! > latest!.end && Date.parse(r.start!) - Date.parse(latest!.end) < 5 * DAY && days(r) > 80)
      .sort((a, b) => a.end.localeCompare(b.end) || days(a) - days(b) || a.filed.localeCompare(b.filed))
      .filter((r, _, all) => r.end === all.at(-1)!.end)
      .sort((a, b) => days(b) - days(a))[0];
    const prior = toDate
      ? rows.find((r) => r.accn === toDate.accn && r.start! < toDate.start! && Math.abs(days(r) - days(toDate)) < 8 && Math.abs(Date.parse(r.end) - Date.parse(toDate.end) + 365 * DAY) < 10 * DAY)
      : undefined;
    const ltm: LensWorkedFigure | null =
      toDate && prior
        ? {
            value: Math.round((latest!.val + toDate.val - prior.val) * 1e6) / 1e6,
            label: `${label}, the twelve months to ${toDate.end}`,
            formula: `${label}: the fiscal year to ${latest!.end}, plus the year to date to ${toDate.end}, less the same period a year earlier`,
            terms: [
              { figure: filed(cik, tag, `${label}, fiscal year to ${latest!.end}`, latest!) },
              { op: "+", figure: filed(cik, tag, `${label}, year to date to ${toDate.end}`, toDate) },
              { op: "−", figure: filed(cik, tag, `${label}, year to date to ${prior.end}`, prior) },
            ],
          }
        : null;
    // The latest quarter's own figure, from any 10-Q: where the 10-K's year is stale, the dividend in force is it × 4.
    const q = rows.filter((r) => isForm(r, "10-Q") && days(r) > 80 && days(r) < 100).sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed)).at(-1);
    const quarter = q ? filed(cik, tag, `${label}, the quarter to ${q.end}`, q) : null;
    return { ticker, years, ltm, quarter, commonDividends: null };
  }
  // No per-share figure tagged for a recent fiscal year: the latest quarter's dividends declared to common, to be put
  // over the shares outstanding on the page (a derived figure, said as such).
  const common = rowsOf(facts, "DividendsCommonStock", "USD")
    .filter((r) => r.start && isForm(r, "10-Q") && days(r) > 80 && days(r) < 100)
    .sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed))
    .at(-1);
  return { ticker, years: [], ltm: null, quarter: null, commonDividends: common ? filed(cik, "DividendsCommonStock", `Dividends declared to common, the quarter to ${common.end}`, common) : null };
}

async function main(): Promise<void> {
  const email = process.env.SEC_CONTACT_EMAIL;
  if (!email) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const client = new CachedClient({ contactEmail: email, cacheDir: process.env.EDGAR_CACHE_DIR });
  const reader = new FilingInstanceReader(client);
  const peerMultiples = JSON.parse(await readFile(PEER_MULTIPLES, "utf8")) as PeerMultiples;
  const damodaran = JSON.parse(await readFile(DAMODARAN, "utf8")) as Damodaran;

  const captives: Record<string, CaptiveFigures> = {};
  for (const ticker of Object.keys(CAPTIVE_ARMS) as CaptiveTicker[]) {
    captives[ticker] = await captive(client, reader, ticker, peerMultiples, damodaran);
    const c = captives[ticker];
    const m = (x: number) => `${(x / 1e6).toFixed(0)}m`;
    console.log(`${ticker} ${c.date}: equity ${m(c.equity.value)}, cash ${m(c.cash.value)}, pre-tax ${m(c.pretax.value)}, interest ${m(c.interest.value)}, D&A ${m(c.depreciation.value)}, ${c.industrialDebt ? `industrial debt ${m(c.industrialDebt.value)}` : `arm debt ${m(c.armDebt!.value)}`}`);
  }

  // The regulated utilities the universe report puts on a different lens: the utilities' state says so for good.
  const manifest = await readManifest();
  const utilities: Record<string, UtilityFigures> = {};
  for (const entry of manifest.entries) {
    if (entry.state !== "covered-different-lens" || entry.gicsSector?.trim().toLowerCase() !== "utilities") continue;
    utilities[entry.ticker] = await utility(client, entry.ticker, entry.cik);
    const u = utilities[entry.ticker];
    console.log(`${entry.ticker.padEnd(5)} ${u.years.map((y) => `${y.end.slice(0, 7)} ${y.value}`).join(", ")}${u.ltm ? `; twelve months to ${u.ltm.terms[1]!.figure.end} ${u.ltm.value}` : ""}${u.commonDividends ? `; common dividends ${u.commonDividends.value / 1e6}m to ${u.commonDividends.end}` : ""}`);
  }

  await writeFile(
    OUT,
    `${JSON.stringify(
      {
        description:
          "Filed figures for the cross-check views on operating companies (src/workspace/kinds/operating.ts): captive finance arms from their own filings, and utilities' dividends per share. Written by scripts/universe/lens-figures.ts; no snapshot depends on it.",
        source: "SEC EDGAR: company facts and each filing's own XBRL instance",
        written: new Date().toISOString().slice(0, 10),
        captives,
        utilities,
      },
      null,
      1,
    )}\n`,
  );
  console.log(`${Object.keys(captives).length} captives, ${Object.keys(utilities).length} utilities`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
