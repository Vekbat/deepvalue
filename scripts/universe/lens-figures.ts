/**
 * Saves the filed figures the two cross-check views on operating companies need (src/workspace/kinds/operating.ts),
 * without touching any snapshot or the manifest:
 *
 * - For the captive finance industrials whose statements consolidate the finance arm (Deere, GM, Caterpillar): the
 *   arm's book equity now and a year before, its net income and what it puts into EBITDA over the last twelve months,
 *   and the industrial business's own debt and cash. GM Financial and Cat Financial file their own 10-Q and 10-K, so
 *   their figures come from those, and the parent tags its industrial debt by business. Deere's Financial Services is
 *   a segment: what it puts into EBITDA is tagged by segment in Deere's own filings, and its equity, net income and the
 *   equipment operations' debt and cash are read from the supplemental consolidating data in Deere's 10-Q and 10-K
 *   (not tagged), each row quoted and checked word for word against the document.
 * - The industrial multiple's inputs: the starting peers' EV / EBITDA at the saved prices (peer-multiples.json), a peer
 *   that consolidates a finance arm worked on its own industrial business where the rule names it (Ford without Ford
 *   Credit, the arm split the same way), and Damodaran's figure for the industry the company's SIC code maps to.
 * - For the regulated utilities valued on a different lens: dividends per share for each fiscal year the latest 10-K
 *   states and the latest quarter's, and utility plant at each fiscal year end by candidate tag, from company facts.
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --conditions=react-server --env-file=<.env.local> scripts/universe/lens-figures.ts
 *
 * Uses --from-cache to require frozen SEC responses. Otherwise refreshes facts and submissions (requests spaced and
 * with the SEC User-Agent). Filings are untrusted data: numbers only, nothing in them followed. Run it again after
 * peer-multiples.ts, so the industrial multiples are at the same prices as the comparables.
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import type { SubmissionsJson } from "../../src/data/providers/edgar/provider";
import { factsAtClose, filingsAtClose } from "../../src/data/providers/edgar/eligibility";
import { isSession, lastSession, shift } from "../../src/data/reference/exchangeCalendar";
import { FORD_CREDIT_PERIOD, verifyLens } from "../refresh/disclosures";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials } from "../../src/data/model";
import { loadCarried } from "../../src/data/universe/carried";
import type { CompanySnapshot } from "../../src/data/providers/demo";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { FilingInstanceReader, type InstanceFact } from "../../src/data/providers/edgar/instance";
import { industryBetaForSic } from "../../src/data/reference";
import { filingWords } from "../../src/data/sector/text/filingWords";
import { adjustedFinancials } from "../../src/workspace/adjustments";
import {
  ARM_BOOK_MAX,
  ARM_BOOK_MIN,
  CAPTIVE_RULES,
  FINANCE_ARM_PEER_REASON,
  justifiedBook,
  PEER_ARMS,
  PLANT_TAGS,
  armRoe,
  type ArmYear,
  type CaptiveFigures,
  type CaptivePeer,
  type CaptiveRule,
  type CaptiveTicker,
  type IndustryMultiple,
  type LensFiledFigure,
  type LensFiguresFile,
  type LensWorkedFigure,
  type OneOffItem,
  type PlantNote,
  type Pick,
  type PlantSeries,
  type UtilityFigures,
} from "../../src/workspace/kinds/operating";
import { isCaptiveFinance } from "../../src/workspace/lens";
import { assembleWorkspace } from "../../src/workspace/load";
import { evaluate } from "../../src/workspace/model";
import { startingPeers } from "../../src/workspace/peers";
import { DEMO_DIR, readManifest } from "./manifest";

const OUT = fileURLToPath(new URL("../../src/data/reference/lens-figures.json", import.meta.url));
const PEER_MULTIPLES = fileURLToPath(new URL("../../src/data/reference/peer-multiples.json", import.meta.url));
const DAMODARAN = fileURLToPath(new URL("../../src/data/reference/damodaran-ev-ebitda.json", import.meta.url));
const DAY = 86_400_000;
const M = (x: number): string => `${(x / 1e6).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/** Archive documents are immutable by accession. Facts and submissions are
 * mutable and must agree on the filings available at the staged price close. */
class CachedClient extends EdgarClient {
  constructor(readonly session: string, private readonly offline: boolean, contactEmail: string) {
    super({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR, maxAttempts: offline ? 1 : 3,
      ...(offline ? { fetchImpl: async () => { throw Error("Missing frozen lens evidence"); } } : {}) });
  }
  async facts(cik: string): Promise<CompanyFacts> {
    const age = this.offline ? Number.MAX_SAFE_INTEGER : 0;
    const filings = await super.getJson<SubmissionsJson>("https://data.sec.gov/submissions/CIK" + cik.padStart(10,"0") + ".json",age);
    const selected = filingsAtClose(filings,{session:this.session, previousSession:lastSession(shift(this.session,-7))});
    const facts = await super.getJson<CompanyFacts>(factsUrl(cik),age);
    return factsAtClose(facts, selected) as CompanyFacts;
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
const days = (row: { start?: string; end: string }): number => (row.start ? (Date.parse(row.end) - Date.parse(row.start)) / DAY : 0);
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

/** The latest filing's value for a point in time (within `slack` days of it), from the first tag that has one. */
function atDate(facts: CompanyFacts, cik: string, tags: string[], date: string, label: string, slack = 0): LensFiledFigure {
  for (const tag of tags) {
    const row = rowsOf(facts, tag, "USD")
      .filter((r) => !r.start && Math.abs(Date.parse(r.end) - Date.parse(date)) <= slack * DAY)
      .sort((a, b) => Math.abs(Date.parse(a.end) - Date.parse(date)) - Math.abs(Date.parse(b.end) - Date.parse(date)) || b.filed.localeCompare(a.filed))[0];
    if (row) return filed(cik, tag, label, row);
  }
  throw new Error(`${facts.entityName}: no ${label} (${tags.join(", ")}) at ${date}.`);
}

const yearBefore = (date: string): string => new Date(Date.parse(date) - 365 * DAY).toISOString().slice(0, 10);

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

interface FilingRef {
  cik: string;
  accession: string;
  form: string;
  filed: string;
}

const bare = (concept: string): string => concept.replace(/^us-gaap:/, "");
const sameDimensions = (a: Record<string, string>, b: Record<string, string>): boolean => Object.keys(a).length === Object.keys(b).length && Object.entries(b).every(([k, v]) => a[k] === v);

/** Facts of one filing's own XBRL instance at a date, by concept and dimension, summed. */
async function instanceSum(reader: FilingInstanceReader, filing: FilingRef, date: string, picks: readonly Pick[], label: string): Promise<LensWorkedFigure> {
  const read = await reader.read(filing, (f) => !f.start && f.end === date && f.unit === "USD");
  if (!read) throw new Error(`${filing.accession}: the filing's instance could not be read.`);
  const terms: LensWorkedFigure["terms"] = [];
  for (const pick of picks) {
    const fact = read.facts.find(
      (f: InstanceFact) =>
        f.concept === pick.concept && f.value !== null && (pick.axis ? Object.keys(f.dimensions).length === 1 && f.dimensions[pick.axis] === pick.member : Object.keys(f.dimensions).length === 0),
    );
    if (!fact) continue;
    terms.push({
      ...(terms.length ? { op: "+" as const } : {}),
      figure: {
        value: fact.value!,
        label: pick.member ? `${bare(pick.concept)} [${pick.member.replace(/^\w+:/, "")}]` : bare(pick.concept),
        tag: bare(pick.concept),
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

/** One segment's duration fact from a filing's instance: the period that starts and ends where asked. */
async function segmentFact(reader: FilingInstanceReader, filing: FilingRef, concept: string, dimensions: Record<string, string>, start: string, end: string, label: string): Promise<LensFiledFigure> {
  const read = await reader.read(filing, (f) => f.concept === concept && f.start === start && f.end === end && f.unit === "USD");
  const fact = read?.facts.find((f) => f.value !== null && sameDimensions(f.dimensions, dimensions));
  if (!fact) throw new Error(`${filing.accession}: no ${concept} for the segment from ${start} to ${end}.`);
  return { value: fact.value!, label, tag: bare(concept), cik: filing.cik.padStart(10, "0"), form: filing.form, filed: filing.filed, accession: filing.accession, start, end, dimensions: fact.dimensions };
}

// ── Deere: the supplemental consolidating data, read from the filings' text ──

interface DocumentRef extends FilingRef {
  document: string;
}

const DE_10Q: DocumentRef = { cik: "0000315189", accession: "0001104659-26-102213", form: "10-Q", filed: "2026-08-27", document: "de-20260802x10q.htm" };
const DE_10K: DocumentRef = { cik: "0000315189", accession: "0001104659-25-122321", form: "10-K", filed: "2025-12-18", document: "de-20251102x10k.htm" };
const DE_10K_2023: DocumentRef = { cik: "0000315189", accession: "0001558370-23-019812", form: "10-K", filed: "2023-12-15", document: "de-20231029x10k.htm" };
const DE_10K_2021: DocumentRef = { cik: "0000315189", accession: "0001558370-21-016864", form: "10-K", filed: "2021-12-16", document: "de-20211031x10k.htm" };
const DE_BALANCE = "Supplemental consolidating data, condensed balance sheets";
const DE_CASH_FLOWS = "Supplemental consolidating data, statements of cash flows";
/** The balance sheet's columns: equipment operations, Financial Services, eliminations (where any), consolidated; each at three dates. */
const BALANCE_COLUMNS = "the columns are Equipment Operations, Financial Services, Eliminations and Consolidated, each at August 2, 2026, November 2, 2025 and July 27, 2025";

interface ReadRow {
  document: DocumentRef;
  table: string;
  quote: string;
  /** Which number of the row (from 1) the figure is. */
  nth: number;
  reading: string;
  label: string;
  start?: string;
  end: string;
}

const DE_ROWS = {
  equity: {
    document: DE_10Q,
    table: DE_BALANCE,
    quote: "Adjusted total stockholders’ equity 21,044 18,887 18,122 6,953 7,069 7,058 27,997 25,956 25,180",
    nth: 4,
    reading: `the fourth number, Financial Services at August 2, 2026 (${BALANCE_COLUMNS}; the row has no eliminations)`,
    label: "Financial Services' equity",
    end: "2026-08-02",
  },
  equityYearEarlier: {
    document: DE_10Q,
    table: DE_BALANCE,
    quote: "Adjusted total stockholders’ equity 21,044 18,887 18,122 6,953 7,069 7,058 27,997 25,956 25,180",
    nth: 6,
    reading: `the sixth number, Financial Services at July 27, 2025 (${BALANCE_COLUMNS}; the row has no eliminations)`,
    label: "Financial Services' equity a year earlier",
    end: "2025-07-27",
  },
  netIncomeYear: {
    document: DE_10K,
    table: DE_CASH_FLOWS,
    quote: "Net income $ 4,108 $ 6,392 $ 9,536 $ 890 $ 696 $ 619 $ 4,998 $ 7,088 $ 10,155",
    nth: 4,
    reading: "the fourth number, Financial Services for the year to November 2, 2025 (Equipment Operations, Financial Services and Consolidated, each for 2025, 2024 and 2023)",
    label: "Financial Services' net income, fiscal year to 2025-11-02",
    start: "2024-10-28",
    end: "2025-11-02",
  },
  netIncomeToDate: {
    document: DE_10Q,
    table: DE_CASH_FLOWS,
    quote: "Net income $ 3,149 $ 3,341 $ 653 $ 597 $ 3,802 $ 3,938",
    nth: 3,
    reading: "the third number, Financial Services for the nine months to August 2, 2026 (Equipment Operations, Financial Services and Consolidated, each for 2026 and 2025)",
    label: "Financial Services' net income, nine months to 2026-08-02",
    start: "2025-11-03",
    end: "2026-08-02",
  },
  netIncomePrior: {
    document: DE_10Q,
    table: DE_CASH_FLOWS,
    quote: "Net income $ 3,149 $ 3,341 $ 653 $ 597 $ 3,802 $ 3,938",
    nth: 4,
    reading: "the fourth number, Financial Services for the nine months to July 27, 2025",
    label: "Financial Services' net income, nine months to 2025-07-27",
    start: "2024-10-28",
    end: "2025-07-27",
  },
  shortTermBorrowings: {
    document: DE_10Q,
    table: DE_BALANCE,
    quote: "Short-term borrowings $ 417 $ 414 $ 461 $ 16,698 $ 13,382 $ 14,146 $ 17,115 $ 13,796 $ 14,607",
    nth: 1,
    reading: `the first number, Equipment Operations at August 2, 2026 (${BALANCE_COLUMNS}; the row has no eliminations)`,
    label: "Equipment operations' short-term borrowings",
    end: "2026-08-02",
  },
  securitization: {
    document: DE_10Q,
    table: DE_BALANCE,
    quote: "Short-term securitization borrowings 1 1 6,094 6,595 7,610 6,095 6,596 7,610",
    nth: 1,
    reading: "the first number, Equipment Operations at August 2, 2026: its column has figures at two of the three dates, and the consolidated 6,095 less Financial Services' 6,094 places this one at August 2, 2026",
    label: "Equipment operations' short-term securitization borrowings",
    end: "2026-08-02",
  },
  longTermBorrowings: {
    document: DE_10Q,
    table: DE_BALANCE,
    quote: "Long-term borrowings 8,907 8,756 8,789 31,719 34,788 35,640 40,626 43,544 44,429",
    nth: 1,
    reading: `the first number, Equipment Operations at August 2, 2026 (${BALANCE_COLUMNS}; the row has no eliminations)`,
    label: "Equipment operations' long-term borrowings",
    end: "2026-08-02",
  },
  cash: {
    document: DE_10Q,
    table: DE_BALANCE,
    quote: "Cash and cash equivalents $ 6,607 $ 6,340 $ 6,641 $ 2,321 $ 1,936 $ 1,939 $ 8,928 $ 8,276 $ 8,580",
    nth: 1,
    reading: `the first number, Equipment Operations at August 2, 2026 (${BALANCE_COLUMNS}; the row has no eliminations)`,
    label: "Equipment operations' cash and cash equivalents",
    end: "2026-08-02",
  },
  securities: {
    document: DE_10Q,
    table: DE_BALANCE,
    quote: "Marketable securities 155 217 240 1,195 1,194 1,167 1,350 1,411 1,407",
    nth: 1,
    reading: `the first number, Equipment Operations at August 2, 2026 (${BALANCE_COLUMNS}; the row has no eliminations)`,
    label: "Equipment operations' marketable securities",
    end: "2026-08-02",
  },
} satisfies Record<string, ReadRow>;

/** The 10-K balance sheet's columns: Equipment Operations, Financial Services, Consolidated, each at two year ends (eliminations, where any, print in brackets). */
const tenKBalance = (latest: string, prior: string): string => `the columns are Equipment Operations, Financial Services and Consolidated, each at ${latest} and ${prior}; the row has no eliminations`;
const NI_2025 = "Net income $ 4,108 $ 6,392 $ 9,536 $ 890 $ 696 $ 619 $ 4,998 $ 7,088 $ 10,155";
const NI_2023 = "Net income $ 9,536 $ 6,250 $ 5,084 $ 619 $ 880 $ 881 $ 10,155 $ 7,130 $ 5,965";
const EQ_2025 = "Adjusted total stockholders' equity 18,887 15,389 7,069 7,454 25,956 22,843";
const EQ_2023 = "Adjusted total stockholders' equity 14,707 14,466 7,082 5,799 21,789 20,265";
const EQ_2021 = "Adjusted total stockholders' equity 12,843 7,713 5,591 5,231 18,434 12,944";
const niRow = (document: DocumentRef, quote: string, nth: number, years: string, start: string, end: string): ReadRow => ({
  document,
  table: DE_CASH_FLOWS,
  quote,
  nth,
  reading: `number ${nth}, Financial Services for the fiscal year to ${end} (Equipment Operations, Financial Services and Consolidated, each for ${years})`,
  label: `Financial Services' net income, fiscal year to ${end}`,
  start,
  end,
});
const equityRow = (document: DocumentRef, quote: string, nth: number, latest: string, prior: string, end: string): ReadRow => ({
  document,
  table: DE_BALANCE,
  quote,
  nth,
  reading: `number ${nth}, Financial Services at ${end} (${tenKBalance(latest, prior)})`,
  label: `Financial Services' equity, ${end}`,
  end,
});
/** Financial Services' last five fiscal years from the latest 10-K stating each figure: net income and equity at each year's start and end. */
const DE_YEARS: { netIncome: ReadRow; equityStart: ReadRow; equityEnd: ReadRow }[] = [
  {
    netIncome: niRow(DE_10K_2023, NI_2023, 6, "2023, 2022 and 2021", "2020-11-02", "2021-10-31"),
    equityStart: equityRow(DE_10K_2021, EQ_2021, 4, "2021-10-31", "2020-11-01", "2020-11-01"),
    equityEnd: equityRow(DE_10K_2021, EQ_2021, 3, "2021-10-31", "2020-11-01", "2021-10-31"),
  },
  {
    netIncome: niRow(DE_10K_2023, NI_2023, 5, "2023, 2022 and 2021", "2021-11-01", "2022-10-30"),
    equityStart: equityRow(DE_10K_2021, EQ_2021, 3, "2021-10-31", "2020-11-01", "2021-10-31"),
    equityEnd: equityRow(DE_10K_2023, EQ_2023, 4, "2023-10-29", "2022-10-30", "2022-10-30"),
  },
  {
    netIncome: niRow(DE_10K, NI_2025, 6, "2025, 2024 and 2023", "2022-10-31", "2023-10-29"),
    equityStart: equityRow(DE_10K_2023, EQ_2023, 4, "2023-10-29", "2022-10-30", "2022-10-30"),
    equityEnd: equityRow(DE_10K_2023, EQ_2023, 3, "2023-10-29", "2022-10-30", "2023-10-29"),
  },
  {
    netIncome: niRow(DE_10K, NI_2025, 5, "2025, 2024 and 2023", "2023-10-30", "2024-10-27"),
    equityStart: equityRow(DE_10K_2023, EQ_2023, 3, "2023-10-29", "2022-10-30", "2023-10-29"),
    equityEnd: equityRow(DE_10K, EQ_2025, 4, "2025-11-02", "2024-10-27", "2024-10-27"),
  },
  {
    netIncome: niRow(DE_10K, NI_2025, 4, "2025, 2024 and 2023", "2024-10-28", "2025-11-02"),
    equityStart: equityRow(DE_10K, EQ_2025, 4, "2025-11-02", "2024-10-27", "2024-10-27"),
    equityEnd: equityRow(DE_10K, EQ_2025, 3, "2025-11-02", "2024-10-27", "2025-11-02"),
  },
];

/** A filing's document as filingWords renders it, zero-width spaces taken out and spaces collapsed: the form the quotes are in. */
async function documentWords(client: CachedClient, doc: DocumentRef): Promise<string> {
  const html = await client.getText(`https://www.sec.gov/Archives/edgar/data/${Number(doc.cik)}/${doc.accession.replace(/-/g, "")}/${doc.document}`);
  return filingWords(html).replace(/​/g, " ").replace(/ +/g, " ");
}

/** A figure read from an untagged row: the quote must be in the document word for word, and the number where the reading says. */
function readRow(row: ReadRow, words: string): LensFiledFigure {
  if (!words.includes(row.quote)) throw new Error(`${row.document.accession}: the row "${row.quote}" is not in ${row.document.document}.`);
  const numbers = row.quote.match(/\d[\d,]*/g)!.map((n) => Number(n.replace(/,/g, "")));
  const value = numbers[row.nth - 1];
  if (value === undefined) throw new Error(`"${row.quote}" has no number ${row.nth}.`);
  return {
    value: value * 1e6,
    label: row.label,
    tag: row.table,
    cik: row.document.cik,
    form: row.document.form,
    filed: row.document.filed,
    accession: row.document.accession,
    ...(row.start ? { start: row.start } : {}),
    end: row.end,
    quote: row.quote,
    document: row.document.document,
    reading: row.reading,
  };
}

/**
 * The one-off gains and charges the utilities' filings state for the fiscal years and year-to-dates the dividend
 * discount's earnings span (the five years of returns on equity and the last twelve months), each read from the
 * filing's words: an impairment or write-off, a gain or loss on selling a business or an investment, a restructuring,
 * or a legal or wildfire claim and its recovery, at any size. "after tax" where the filing states the after-tax amount,
 * "pre-tax" where it states only the pre-tax one (the view takes it after tax at the federal statutory rate). Each
 * quote fragment must be in the document word for word, and each term in a fragment; the amount is the terms' sum.
 */
interface OneOffRow {
  ticker: string;
  document: DocumentRef;
  window: OneOffItem["window"];
  end: string;
  label: string;
  basis: OneOffItem["basis"];
  quote: string[];
  /** Each amount as the quote prints it, with the sign it takes in net income: "+" a gain, "−" a charge. */
  terms: [string, "+" | "−"][];
}

const ONE_OFF_ROWS: OneOffRow[] = [
  {
    ticker: "AEP",
    document: { cik: "0000004904", accession: "0000004904-23-000011", form: "10-K", filed: "2023-02-23", document: "aep-20221231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Loss on selling the Kentucky operations",
    basis: "after tax",
    quote: [
      "In total, AEP recorded a $363 million pretax loss of ($297 million net of tax) on the expected sale of the Kentucky Operations for the twelve months ended December 31, 2022.",
    ],
    terms: [["$297 million", "−"]],
  },
  {
    ticker: "AEP",
    document: { cik: "0000004904", accession: "0000004904-23-000011", form: "10-K", filed: "2023-02-23", document: "aep-20221231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Impairment of the Flat Ridge 2 investment",
    basis: "pre-tax",
    quote: ["recorded a pretax other than temporary impairment charge of $186 million in Equity Earnings (Losses) of Unconsolidated Subsidiaries"],
    terms: [["$186 million", "−"]],
  },
  {
    ticker: "AEP",
    document: { cik: "0000004904", accession: "0000004904-24-000020", form: "10-K", filed: "2024-02-26", document: "aep-20231231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "ENEC regulatory asset write-off",
    basis: "pre-tax",
    quote: [
      "resulted in a December 2023 write-off of $222 million ($127 million attributable to APCo and $95 million attributable to WPCo) of under-recovered ENEC regulatory assets",
    ],
    terms: [["$222 million", "−"]],
  },
  {
    ticker: "AEP",
    document: { cik: "0000004904", accession: "0000004904-25-000027", form: "10-K", filed: "2025-02-13", document: "aep-20241231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Impairment of the NMRD investment",
    basis: "pre-tax",
    quote: ["a $19 million impairment of AEP’s investment in NMRD in 2023"],
    terms: [["$19 million", "−"]],
  },
  {
    ticker: "AWK",
    document: { cik: "0001410636", accession: "0001410636-22-000048", form: "10-K", filed: "2022-02-16", document: "awk-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Gain on selling Homeowner Services",
    basis: "after tax",
    quote: ["The consolidated net income impact of the gain on sale of HOS and the AWCF contribution is $491 million, or $2.70 per share"],
    terms: [["$491 million", "+"]],
  },
  {
    ticker: "CMS",
    document: { cik: "0000811156", accession: "0000811156-22-000048", form: "10-K", filed: "2022-02-10", document: "cms-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Gain on selling EnerBank",
    basis: "pre-tax",
    quote: ["CMS Energy received proceeds of over $1 billion from the transaction and recognized a pre-tax gain of $657 million."],
    terms: [["$657 million", "+"]],
  },
  {
    ticker: "CMS",
    document: { cik: "0000811156", accession: "0000811156-23-000014", form: "10-K", filed: "2023-02-09", document: "cms-20221231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Early separation program",
    basis: "after tax",
    quote: [
      "CMS Energy and Consumers recorded an after-tax charge of $8 million related to the program, under which more than 170 employees accepted and were approved for early separation.",
    ],
    terms: [["$8 million", "−"]],
  },
  {
    ticker: "CMS",
    document: { cik: "0000811156", accession: "0000811156-26-000032", form: "10-Q", filed: "2026-10-27", document: "cms-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "NorthStar impairment, disposal and exit costs",
    basis: "pre-tax",
    quote: [
      "Impairment, disposal, and exit costs1 $ (456) $ (456)",
      "1Net of impairment attributable to noncontrolling interests of $102 million.",
      "Lower tax expense reflecting lower pre-tax earnings 124 105",
    ],
    terms: [["(456)", "−"]],
  },
  {
    ticker: "CNP",
    document: { cik: "0001130310", accession: "0001130310-22-000023", form: "10-K", filed: "2022-02-22", document: "cnp-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Gain on the Enable merger",
    basis: "pre-tax",
    quote: [
      "Accordingly, CenterPoint Energy realized gains of $680 million and $1 million related to the transfer of its Enable Common Units and Enable Series A Preferred Units, respectively, from the Enable Merger Agreement.",
    ],
    terms: [["$680 million", "+"]],
  },
  {
    ticker: "CNP",
    document: { cik: "0001130310", accession: "0001130310-24-000010", form: "10-K", filed: "2024-02-20", document: "cnp-20231231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Loss on selling Energy Transfer securities",
    basis: "pre-tax",
    quote: ["a net loss of $122 million in December 2021 on the sale of Energy Transfer equity securities"],
    terms: [["$122 million", "−"]],
  },
  {
    ticker: "CNP",
    document: { cik: "0001130310", accession: "0001130310-25-000040", form: "10-K", filed: "2025-02-20", document: "cnp-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Gain on selling Arkansas and Oklahoma gas",
    basis: "pre-tax",
    quote: [
      "CenterPoint Energy and CERC recognized gains of $303 million and $557 million, respectively, net of transaction costs of $59 million, in connection with the closing of the disposition of the Arkansas and Oklahoma Natural Gas businesses during the year ended December 31, 2022.",
    ],
    terms: [["$303 million", "+"]],
  },
  {
    ticker: "CNP",
    document: { cik: "0001130310", accession: "0001130310-25-000040", form: "10-K", filed: "2025-02-20", document: "cnp-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Gain on selling Energy Transfer securities",
    basis: "pre-tax",
    quote: ["a pre-tax net gain of $86 million on the sale of Energy Transfer equity securities in 2022"],
    terms: [["$86 million", "+"]],
  },
  {
    ticker: "CNP",
    document: { cik: "0001130310", accession: "0001130310-24-000010", form: "10-K", filed: "2024-02-20", document: "cnp-20231231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Loss on selling Energy Systems Group",
    basis: "pre-tax",
    quote: ["reflected in the pre-tax loss on sale of $13 million based on the actual sale proceeds received at closing on June 30, 2023."],
    terms: [["$13 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001564590-22-006589", form: "10-K", filed: "2022-02-24", document: "d-10k_20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Gain on selling Q-Pipe",
    basis: "after tax",
    quote: [
      "Net income from discontinued operations including noncontrolling interests increased $2.5 billion, primarily due to a decrease in charges associated with the Atlantic Coast Pipeline Project and related portions of the Supply Header Project ($2.1 billion) and a gain on the sale of Q-Pipe ($493 million)",
    ],
    terms: [["($493 million)", "+"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0000950170-23-003287", form: "10-K", filed: "2023-02-21", document: "d-20221231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Loss on selling non-wholly-owned solar",
    basis: "after tax",
    quote: [
      "In December 2021, the transaction closed and Dominion Energy recorded a loss of $229 million ($176 million after-tax) in losses (gains) on sales of assets",
    ],
    terms: [["$176 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0000950170-25-028387", form: "10-K", filed: "2025-02-27", document: "d-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Impairment of nonregulated solar",
    basis: "after tax",
    quote: [
      "Dominion Energy determined Contracted Energy’s nonregulated solar generation assets were impaired and recorded a charge of $908 million ($685 million after-tax)",
    ],
    terms: [["$685 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0000950170-25-028387", form: "10-K", filed: "2025-02-27", document: "d-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Loss on sale: decommissioning trust over AROs",
    basis: "after tax",
    quote: [
      "In the second quarter of 2022, Dominion Energy recorded a loss of $649 million ($513 million after-tax), recorded in losses (gains) on sales of assets in its Consolidated Statements of Income, primarily related to the difference between the nuclear decommissioning trust and AROs.",
    ],
    terms: [["$513 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0000950170-25-028387", form: "10-K", filed: "2025-02-27", document: "d-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Virginia Power fuel-cost settlement charge",
    basis: "after tax",
    quote: ["Virginia Power recorded a $191 million ($142 million after-tax) charge in the second quarter of 2022 within impairment of assets and other charges"],
    terms: [["$142 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0000950170-25-028387", form: "10-K", filed: "2025-02-27", document: "d-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Virginia Power Rider RGGI charge",
    basis: "after tax",
    quote: ["In the second quarter of 2022, Virginia Power recorded a charge of $180 million ($134 million after-tax) in impairment of assets and other charges"],
    terms: [["$134 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0000950170-25-028387", form: "10-K", filed: "2025-02-27", document: "d-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Gain on a sale of assets",
    basis: "after tax",
    quote: [
      "In the fourth quarter of 2022, Dominion Energy recorded a gain of $133 million ($99 million after-tax), presented in losses (gains) on sales of assets",
    ],
    terms: [["$99 million", "+"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Questar Gas sale charge, with goodwill",
    basis: "after tax",
    quote: ["In 2023, Dominion Energy recorded a charge of $236 million ($231 million after-tax), including amounts associated with an impairment of goodwill."],
    terms: [["$231 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Gain on selling the Cove Point interest",
    basis: "after tax",
    quote: [
      "Dominion Energy recorded a gain on the sale of its noncontrolling interest in Cove Point of $626 million ($348 million after-tax) within discontinued operations",
    ],
    terms: [["$348 million", "+"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Impairment of a corporate office building",
    basis: "after tax",
    quote: ["In 2023, Dominion Energy recorded a charge of $93 million ($69 million after-tax) in impairment of assets and other charges"],
    terms: [["$69 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "CVOW easement not recovered",
    basis: "after tax",
    quote: ["recorded a charge of $65 million ($49 million after-tax) within impairment of assets and other charges"],
    terms: [["$49 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Write-off of deferred rider amounts",
    basis: "after tax",
    quote: ["A $36 million ($27 million after-tax) charge for the write-off of certain previously deferred amounts related to the cessation of certain riders"],
    terms: [["$27 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Impairment at Align RNG",
    basis: "after tax",
    quote: ["A $35 million ($26 million after-tax) decrease from Dominion Energy’s share of an impairment of certain property, plant and equipment at Align RNG"],
    terms: [["$26 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Abandoned regulated solar and other",
    basis: "after tax",
    quote: ["A $25 million ($19 million after-tax) charge associated with the abandonment of certain regulated solar generation and other facilities"],
    terms: [["$19 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Loss on selling East Ohio",
    basis: "after tax",
    quote: ["a $108 million after-tax loss on the closing of the East Ohi"],
    terms: [["$108 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Questar Gas sale charge, with goodwill",
    basis: "after tax",
    quote: [
      "Dominion Energy recorded an additional charge of $78 million ($78 million after-tax), including amounts associated with an impairment of goodwill, in the first quarter of 2024.",
    ],
    terms: [["$78 million after-tax", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "CVOW costs not recoverable from customers",
    basis: "after tax",
    quote: ["In the fourth quarter of 2024, Dominion Energy recorded a net $103 million ($77 million after-tax) charge"],
    terms: [["$77 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Impairment of renewable natural gas",
    basis: "after tax",
    quote: ["$60 million ($46 million after-tax) of charges for the impairment of certain nonregulated renewable natural gas facilities"],
    terms: [["$46 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Write-off of early-stage development costs",
    basis: "after tax",
    quote: ["A $30 million ($22 million after-tax) charge related to the write-off of certain early-stage development costs"],
    terms: [["$22 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-440697", form: "10-Q", filed: "2026-10-30", document: "d-20260930.htm" },
    window: "year to date",
    end: "2025-09-30",
    label: "CVOW costs not recoverable from customers",
    basis: "after tax",
    quote: [
      "A $112 million ($84 million after-tax) charge for Virginia Power’s share of costs not expected to be recovered from customers on the CVOW Commercial Project",
    ],
    terms: [["$84 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "CVOW costs not recoverable from customers",
    basis: "after tax",
    quote: [
      "$258 million ($192 million after-tax) of charges for Virginia Power’s share of costs not expected to be recovered from customers on the CVOW Commercial Project",
    ],
    terms: [["$192 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-440697", form: "10-Q", filed: "2026-10-30", document: "d-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Impairment of renewable natural gas",
    basis: "after tax",
    quote: [
      "Dominion Energy determined Contracted Energy’s nonregulated renewable natural gas facilities were impaired and recorded a charge of $820 million ($640 million after-tax)",
    ],
    terms: [["$640 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-440697", form: "10-Q", filed: "2026-10-30", document: "d-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Impairment on facilities held for sale",
    basis: "after tax",
    quote: [
      "Dominion Energy recorded an impairment charge of $78 million ($60 million after-tax) in impairment of assets and other charges (benefits) in its Consolidated Statement of Income (reflected in the Corporate and Other segment) in the first quarter of 2026",
    ],
    terms: [["$60 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-440697", form: "10-Q", filed: "2026-10-30", document: "d-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "CVOW costs not recoverable from customers",
    basis: "after tax",
    quote: [
      "$65 million ($48 million after-tax) net charges for Virginia Power’s share of costs not expected to be recovered from customers on the CVOW Commercial Project",
    ],
    terms: [["$48 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-440697", form: "10-Q", filed: "2026-10-30", document: "d-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Undergrounding costs disallowed",
    basis: "after tax",
    quote: ["A $24 million ($18 million after-tax) charge for the disallowance of certain strategic undergrounding costs"],
    terms: [["$18 million", "−"]],
  },
  {
    ticker: "D",
    document: { cik: "0000715957", accession: "0001193125-26-440697", form: "10-Q", filed: "2026-10-30", document: "d-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Renewable gas supply contracts ended",
    basis: "after tax",
    quote: ["A $14 million ($11 million after-tax) charge for the termination of certain supply contracts associated with renewable natural gas operations"],
    terms: [["$11 million", "−"]],
  },
  {
    ticker: "DUK",
    document: { cik: "0001326160", accession: "0001326160-23-000073", form: "10-K", filed: "2023-02-27", document: "duk-20221231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Regulatory matters and litigation (coal ash)",
    basis: "after tax",
    quote: [
      "Regulatory matters and litigation represents the net impact of charges related to the Indiana court rulings on coal ash and other unrelated ongoing litigation.",
      "$ 2,444 $ 3.17 $ 3,802 $ 4.94 (a) 295 0.39",
      "(a) Net of tax benefit of $128 million. $386 million recorded within Impairment of assets and other charges",
    ],
    terms: [["(a) 295", "−"]],
  },
  {
    ticker: "DUK",
    document: { cik: "0001326160", accession: "0001326160-24-000037", form: "10-K", filed: "2024-02-23", document: "duk-20231231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Discontinued operations (Commercial Renewables)",
    basis: "after tax",
    quote: [
      "Discontinued operations primarily includes impairments on the sale of the Commercial Renewables business and results from Duke Energy's Commercial Renewables Disposal Groups.",
      "(e) 1,391 1.81 1,216 1.57",
    ],
    terms: [["1,216", "−"]],
  },
  {
    ticker: "DUK",
    document: { cik: "0001326160", accession: "0001326160-24-000037", form: "10-K", filed: "2024-02-23", document: "duk-20231231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Discontinued operations (Commercial Renewables)",
    basis: "after tax",
    quote: [
      "Discontinued operations primarily includes impairments on the sale of the Commercial Renewables business and results from Duke Energy's Commercial Renewables Disposal Groups.",
      "(e) 1,391 1.81 1,216 1.57",
    ],
    terms: [["1,391", "−"]],
  },
  {
    ticker: "DUK",
    document: { cik: "0001326160", accession: "0001326160-26-000051", form: "10-Q", filed: "2026-11-05", document: "duk-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Legal settlements and regulatory matters",
    basis: "after tax",
    quote: ["EU&I segment income includes an after-tax total amount of $189 million, net of $59 million tax benefit"],
    terms: [["$189 million", "−"]],
  },
  {
    ticker: "DUK",
    document: { cik: "0001326160", accession: "0001326160-26-000051", form: "10-Q", filed: "2026-11-05", document: "duk-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Gain on selling the Tennessee gas business",
    basis: "pre-tax",
    quote: [
      "For the nine months ended September 30, 2026, Duke Energy and Piedmont recorded pretax gains on the sale of $368 million and $652 million, respectively",
    ],
    terms: [["$368 million", "+"]],
  },
  {
    ticker: "ED",
    document: { cik: "0001047862", accession: "0001047862-22-000039", form: "10-K", filed: "2022-02-17", document: "ed-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Impairment of Mountain Valley Pipeline",
    basis: "after tax",
    quote: ["CET Gas recorded a pre-tax impairment loss of $231 million ($162 million after-tax) for the year ended December 31, 2021"],
    terms: [["$162 million", "−"]],
  },
  {
    ticker: "ED",
    document: { cik: "0001047862", accession: "0001047862-22-000039", form: "10-K", filed: "2022-02-17", document: "ed-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Impairment on selling Stagecoach",
    basis: "after tax",
    quote: [
      "completed the sale of its 50 percent interest in Stagecoach Gas Services LLC for $629 million and recorded a pre-tax impairment loss on its 50 percent interest of $212 million ($147 million after-tax)",
    ],
    terms: [["$147 million", "−"]],
  },
  {
    ticker: "ED",
    document: { cik: "0001047862", accession: "0001047862-24-000012", form: "10-K", filed: "2024-02-15", document: "ed-20231231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Gain on selling Clean Energy Businesses",
    basis: "after tax",
    quote: ["pre-tax gain on the sale of the Clean Energy Businesses was $865 million ($767 million, net of tax) for the year ended December 31, 2023."],
    terms: [["$767 million", "+"]],
  },
  {
    ticker: "ED",
    document: { cik: "0001047862", accession: "0001047862-26-000155", form: "10-Q", filed: "2026-11-05", document: "ed-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Gain on selling the MVP interest",
    basis: "after tax",
    quote: ["Con Edison's gain on the sale of the MVP interest was $189 million ($134 million, after tax) for the nine months ended September 30, 2026."],
    terms: [["$134 million", "+"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-23-000010", form: "10-K", filed: "2023-02-23", document: "eix-20221231x10k.htm" },
    window: "year",
    end: "2021-12-31",
    label: "2017/2018 wildfire claims, net of recoveries",
    basis: "after tax",
    quote: [
      "Charges of $1.2 billion ($899 million after-tax) recorded in 2022 and $1.2 billion ($919 million after-tax) recorded in 2021 for 2017/2018 Wildfire/Mudslide Events claims and expenses, net of expected recoveries from FERC customers.",
    ],
    terms: [["$919 million", "−"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-23-000010", form: "10-K", filed: "2023-02-23", document: "eix-20221231x10k.htm" },
    window: "year",
    end: "2022-12-31",
    label: "2017/2018 wildfire claims, net of recoveries",
    basis: "after tax",
    quote: [
      "Charges of $1.2 billion ($899 million after-tax) recorded in 2022 and $1.2 billion ($919 million after-tax) recorded in 2021 for 2017/2018 Wildfire/Mudslide Events claims and expenses, net of expected recoveries from FERC customers.",
    ],
    terms: [["$899 million", "−"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-25-000022", form: "10-K", filed: "2025-02-27", document: "eix-20241231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "2017/2018 wildfire claims, net of recoveries",
    basis: "after tax",
    quote: [
      "Charges of $493 million ($355 million after-tax) recorded in 2024 and $634 million ($457 million after-tax) recorded in 2023 for 2017/2018 Wildfire/Mudslide Events claims and related legal expenses, net of expected FERC recoveries.",
    ],
    terms: [["$457 million", "−"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-25-000022", form: "10-K", filed: "2025-02-27", document: "eix-20241231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Other wildfire claims, net of recoveries",
    basis: "after tax",
    quote: [
      "Charges of $162 million ($117 million after-tax) recorded in 2024 and $34 million ($25 million after-tax) recorded in 2023 for wildfire claims and related legal expenses, net of expected insurance and regulatory recoveries, related to the Other Wildfire Events.",
    ],
    terms: [["$25 million", "−"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-25-000022", form: "10-K", filed: "2025-02-27", document: "eix-20241231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "2017/2018 wildfire claims, net of recoveries",
    basis: "after tax",
    quote: [
      "Charges of $493 million ($355 million after-tax) recorded in 2024 and $634 million ($457 million after-tax) recorded in 2023 for 2017/2018 Wildfire/Mudslide Events claims and related legal expenses, net of expected FERC recoveries.",
    ],
    terms: [["$355 million", "−"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-25-000022", form: "10-K", filed: "2025-02-27", document: "eix-20241231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Other wildfire claims, net of recoveries",
    basis: "after tax",
    quote: [
      "Charges of $162 million ($117 million after-tax) recorded in 2024 and $34 million ($25 million after-tax) recorded in 2023 for wildfire claims and related legal expenses, net of expected insurance and regulatory recoveries, related to the Other Wildfire Events.",
    ],
    terms: [["$117 million", "−"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-26-000073", form: "10-Q", filed: "2026-10-29", document: "eix-20260930.htm" },
    window: "year to date",
    end: "2025-09-30",
    label: "Wildfire recoveries, chiefly TKM",
    basis: "after tax",
    quote: [
      "Net earnings of $1,338 million ($964 million after-tax) in 2025 primarily related to the TKM Settlement Agreement and insurance reimbursements related to Other Wildfire Events.",
    ],
    terms: [["$964 million", "+"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-26-000012", form: "10-K", filed: "2026-02-18", document: "eix-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "TKM settlement recovery, net",
    basis: "after tax",
    quote: [
      "Net earnings recorded in 2025 related to the TKM Settlement Agreement, including ongoing legal expenses: $1,341 million ($966 million after-tax) of claim costs and $55 million ($40 million after-tax) of legal expenses authorized for recovery, partially offset by shareholder-funded wildfire mitigation expenses of $50 million ($36 million after-tax) and impairment of incremental restoration-related assets of $8 million ($6 million after-tax).",
    ],
    terms: [["$966 million", "+"], ["$40 million", "+"], ["$36 million", "−"], ["$6 million", "−"]],
  },
  {
    ticker: "EIX",
    document: { cik: "0000827052", accession: "0000827052-26-000012", form: "10-K", filed: "2026-02-18", document: "eix-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "Woolsey settlement recovery, net",
    basis: "after tax",
    quote: [
      "Net earnings recorded in 2025 related to the Woolsey Settlement Agreement, including ongoing legal expenses: $1,603 million ($1,154 million after-tax) of claim costs and $35 million ($25 million after-tax) of legal expenses authorized for recovery, partially offset by impairment of incremental restoration-related assets of $10 million ($7 million after-tax).",
    ],
    terms: [["$1,154 million", "+"], ["$25 million", "+"], ["$7 million", "−"]],
  },
  {
    ticker: "ES",
    document: { cik: "0000072741", accession: "0001628280-26-008461", form: "10-K", filed: "2026-02-17", document: "es-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Impairment of offshore wind",
    basis: "after tax",
    quote: [
      "In 2023, Eversource recorded pre-tax other-than-temporary impairment charges totaling $2.17 billion ($1.95 billion after-tax) in connection with the process to divest these offshore wind investments.",
    ],
    terms: [["$1.95 billion", "−"]],
  },
  {
    ticker: "ES",
    document: { cik: "0000072741", accession: "0001628280-26-008461", form: "10-K", filed: "2026-02-17", document: "es-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Loss on selling offshore wind",
    basis: "after tax",
    quote: ["Our 2024 results include an aggregate, net after-tax loss on the sale of our offshore wind investments of $524.0 million, or $1.47 per share."],
    terms: [["$524.0 million", "−"]],
  },
  {
    ticker: "ES",
    document: { cik: "0000072741", accession: "0001628280-26-008461", form: "10-K", filed: "2026-02-17", document: "es-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Loss on the expected sale of Aquarion",
    basis: "after tax",
    quote: ["Our 2024 results also include an after-tax loss resulting from the expected sale of Aquarion of $298.3 million, or $0.83 per share."],
    terms: [["$298.3 million", "−"]],
  },
  {
    ticker: "ES",
    document: { cik: "0000072741", accession: "0001628280-26-071541", form: "10-Q", filed: "2026-11-06", document: "es-20260930.htm" },
    window: "year to date",
    end: "2025-09-30",
    label: "Offshore wind charge",
    basis: "after tax",
    quote: ["Eversource recognized an aggregate, net after-tax charge of $75.0 million, or $0.20 per share, in the third quarter of 2025"],
    terms: [["$75.0 million", "−"]],
  },
  {
    ticker: "ES",
    document: { cik: "0000072741", accession: "0001628280-26-008461", form: "10-K", filed: "2026-02-17", document: "es-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "Offshore wind charge",
    basis: "after tax",
    quote: [
      "Eversource recognized an aggregate, net after-tax charge of $75.0 million, or $0.20 per share, in 2025 resulting from our previous offshore wind investments.",
    ],
    terms: [["$75.0 million", "−"]],
  },
  {
    ticker: "ES",
    document: { cik: "0000072741", accession: "0001628280-26-071541", form: "10-Q", filed: "2026-11-06", document: "es-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Offshore wind sale: larger liability",
    basis: "after tax",
    quote: [
      "In the second quarter of 2026, we recorded a pre-tax charge of $194 million ($164.0 million after-tax) associated with increasing our offshore wind contingent liability for expected future payments under the terms of the 2024 sale agreement",
    ],
    terms: [["$164.0 million", "−"]],
  },
  {
    ticker: "ES",
    document: { cik: "0000072741", accession: "0001628280-26-071541", form: "10-Q", filed: "2026-11-06", document: "es-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Charge on selling Aquarion",
    basis: "after tax",
    quote: ["As a result of the sale, Eversource recognized a non-cash, after-tax charge of $111.4 million in the second quarter of 2026"],
    terms: [["$111.4 million", "−"]],
  },
  {
    ticker: "ETR",
    document: { cik: "0000065984", accession: "0000065984-23-000014", form: "10-K", filed: "2023-02-24", document: "etr-20221231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Charge on selling Indian Point",
    basis: "after tax",
    quote: [
      "Asset write-offs, impairments, and related charges (credits) for 2021 include a charge of $340 million ($268 million net-of-tax) as a result of the sale of the Indian Point Energy Center in May 2021",
    ],
    terms: [["$268 million", "−"]],
  },
  {
    ticker: "ETR",
    document: { cik: "0000065984", accession: "0000065984-23-000014", form: "10-K", filed: "2023-02-24", document: "etr-20221231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Indian Point judgment against the DOE",
    basis: "after tax",
    quote: ["a final judgment in the amount of $83 million ($66 million net-of-tax) to resolve the Indian Point 2 third round and Indian Point 3 second round"],
    terms: [["$66 million", "+"]],
  },
  {
    ticker: "ETR",
    document: { cik: "0000065984", accession: "0000065984-23-000014", form: "10-K", filed: "2023-02-24", document: "etr-20221231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Gain on selling Palisades",
    basis: "after tax",
    quote: [
      "Asset write-offs, impairments, and related charges (credits) for 2022 include a gain of $166 million ($130 million net-of-tax) as a result of the sale of the Palisades plant in June 2022.",
    ],
    terms: [["$130 million", "+"]],
  },
  {
    ticker: "EXC",
    document: { cik: "0001109357", accession: "0001109357-22-000039", form: "10-K", filed: "2022-02-25", document: "exc-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Impairment of New England generation",
    basis: "pre-tax",
    quote: ["As a result, a pre-tax impairment charge of $350 million was recorded in the second quarter of 2021 in Operating and maintenance expense"],
    terms: [["$350 million", "−"]],
  },
  {
    ticker: "EXC",
    document: { cik: "0001109357", accession: "0001109357-26-000095", form: "10-Q", filed: "2026-10-30", document: "exc-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "BGE capital projects written off",
    basis: "pre-tax",
    quote: ["In the third quarter of 2026, BGE canceled two capital projects and wrote off $37 million of related costs"],
    terms: [["$37 million", "−"]],
  },
  {
    ticker: "FE",
    document: { cik: "0001031296", accession: "0001031296-22-000013", form: "10-K", filed: "2022-02-16", document: "fe-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Deferred prosecution agreement penalty",
    basis: "after tax",
    quote: ["increase in net loss for 2021 compared to 2020, primarily due to the $230 million DPA monetary penalty"],
    terms: [["$230 million", "−"]],
  },
  {
    ticker: "FE",
    document: { cik: "0001031296", accession: "0001031296-24-000008", form: "10-K", filed: "2024-02-13", document: "fe-20231231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Tax on the FirstEnergy Transmission stake sale",
    basis: "after tax",
    quote: ["FirstEnergy recognized a charge to income tax expense in the fourth quarter of 2022 of approximately $752 million"],
    terms: [["$752 million", "−"]],
  },
  {
    ticker: "FE",
    document: { cik: "0001031296", accession: "0001031296-25-000006", form: "10-K", filed: "2025-02-27", document: "fe-20241231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "SEC penalty and Ohio AG settlement",
    basis: "after tax",
    quote: [
      "increase in losses attributable to FE from continuing operations for 2024 compared to 2023, primarily due to: •$120 million related to a civil penalty with the SEC and a settlement with the OAG",
    ],
    terms: [["$120 million", "−"]],
  },
  {
    ticker: "FE",
    document: { cik: "0001031296", accession: "0001031296-25-000006", form: "10-K", filed: "2025-02-27", document: "fe-20241231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "JCP&L charge on the FERC audit",
    basis: "pre-tax",
    quote: ["JCP&L recognized a $53 million pre-tax charge in the first quarter 2024"],
    terms: [["$53 million", "−"]],
  },
  {
    ticker: "FE",
    document: { cik: "0001031296", accession: "0001031296-26-000046", form: "10-K", filed: "2026-02-18", document: "fe-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "Impairment on Ohio rate case disallowances",
    basis: "pre-tax",
    quote: ["In the fourth quarter of 2025, FirstEnergy recognized a $352 million pre-tax charge, included within"],
    terms: [["$352 million", "−"]],
  },
  {
    ticker: "LNT",
    document: { cik: "0000352541", accession: "0000352541-26-000007", form: "10-K", filed: "2026-02-20", document: "lnt-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Lansing station asset valuation charge",
    basis: "pre-tax",
    quote: [
      "a pre-tax non-cash charge of $60 million was recorded to “Asset valuation charge for IPL’s Lansing Generating Station” in Alliant Energy’s and IPL’s income statements in 2024",
    ],
    terms: [["$60 million", "−"]],
  },
  {
    ticker: "NEE",
    document: { cik: "0000753308", accession: "0000753308-25-000011", form: "10-K", filed: "2025-02-14", document: "nee-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Impairment of Mountain Valley Pipeline",
    basis: "after tax",
    quote: [
      "During the first quarter of 2022, NextEra Energy Resources recorded an impairment charge of approximately $0.8 billion ($0.6 billion after tax) related to an investment in Mountain Valley Pipeline, LLC",
    ],
    terms: [["$0.6 billion", "−"]],
  },
  {
    ticker: "NEE",
    document: { cik: "0000753308", accession: "0000753308-25-000011", form: "10-K", filed: "2025-02-14", document: "nee-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Gain on a sale of assets",
    basis: "after tax",
    quote: [
      "a gain of approximately $301 million ($230 million after tax) was recorded in NEE's consolidated statements of income for the year ended December 31, 2022",
    ],
    terms: [["$230 million", "+"]],
  },
  {
    ticker: "NEE",
    document: { cik: "0000753308", accession: "0000753308-24-000008", form: "10-K", filed: "2024-02-16", document: "nee-20231231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Impairment of the investment in NEP",
    basis: "after tax",
    quote: ["The decrease in 2023 primarily reflects an impairment charge of approximately $1.2 billion ($0.9 billion after tax) related to the investment in NEP"],
    terms: [["$0.9 billion", "−"]],
  },
  {
    ticker: "NEE",
    document: { cik: "0000753308", accession: "0000753308-26-000015", form: "10-K", filed: "2026-02-13", document: "nee-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Gain on selling Florida City Gas",
    basis: "after tax",
    quote: [
      "a gain of approximately $406 million ($306 million after tax at NEE and $300 million after tax at FPL) was recorded in NEE's and FPL's consolidated statements of income for the year ended December 31, 2023",
    ],
    terms: [["$306 million", "+"]],
  },
  {
    ticker: "NEE",
    document: { cik: "0000753308", accession: "0000753308-25-000011", form: "10-K", filed: "2025-02-14", document: "nee-20241231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Impairment of the investment in XPLR",
    basis: "after tax",
    quote: ["The change in 2024 primarily reflects a 2024 impairment charge of approximately $0.8 billion ($0.6 billion after tax)"],
    terms: [["$0.6 billion", "−"]],
  },
  {
    ticker: "NEE",
    document: { cik: "0000753308", accession: "0000753308-26-000081", form: "10-Q", filed: "2026-10-21", document: "nee-20260930.htm" },
    window: "year to date",
    end: "2025-09-30",
    label: "Impairment of the investment in XPLR",
    basis: "after tax",
    quote: [
      "The change for the nine months ended September 30, 2026 primarily reflects the absence of an impairment charge related to the investment in XPLR recorded in 2025 of approximately $0.7 billion ($0.5 billion after tax)",
    ],
    terms: [["$0.5 billion", "−"]],
  },
  {
    ticker: "NEE",
    document: { cik: "0000753308", accession: "0000753308-26-000015", form: "10-K", filed: "2026-02-13", document: "nee-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "Impairment of the investment in XPLR",
    basis: "after tax",
    quote: ["The change in 2025 primarily reflects the impact of an impairment charge of approximately $0.7 billion ($0.5 billion after tax)"],
    terms: [["$0.5 billion", "−"]],
  },
  {
    ticker: "PCG",
    document: { cik: "0001004980", accession: "0001004980-23-000029", form: "10-K", filed: "2023-02-23", document: "pcg-20221231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Dixie, Kincade and Zogg fires, net of recoveries",
    basis: "pre-tax",
    quote: [
      "The Utility recognized pre-tax charges of $1.15 billion related to the 2021 Dixie fire, $175 million related to the 2019 Kincade fire, and $100 million related to the 2020 Zogg fire in the year ended December 31, 2021, partially offset by $1.06 billion of probable recoveries through insurance, the WEMA, and the Wildfire Fund related to the 2021 Dixie fire and $100 million of probable insurance recoveries related to the 2020 Zogg fire in the year ended December 31, 2021.",
    ],
    terms: [["$1.15 billion", "−"], ["$175 million", "−"], ["$100 million related to the 2020 Zogg fire", "−"], ["$1.06 billion", "+"], ["$100 million of probable insurance recoveries", "+"]],
  },
  {
    ticker: "PCG",
    document: { cik: "0001004980", accession: "0001004980-25-000010", form: "10-K", filed: "2025-02-13", document: "pcg-20241231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Kincade fire charge",
    basis: "pre-tax",
    quote: [
      "The Utility recognized pre-tax charges of $425 million related to the 2021 Dixie fire offset by probable recoveries through the Wildfire Fund and WEMA and $100 million related to the 2019 Kincade fire in 2023.",
    ],
    terms: [["$100 million", "−"]],
  },
  {
    ticker: "PCG",
    document: { cik: "0001004980", accession: "0001004980-25-000010", form: "10-K", filed: "2025-02-13", document: "pcg-20241231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Kincade fire charge",
    basis: "pre-tax",
    quote: [
      "The Utility recognized pre-tax charges of $325 million related to the 2021 Dixie fire offset by probable recoveries through the Wildfire Fund and $100 million related to the 2019 Kincade fire in 2024.",
    ],
    terms: [["$100 million", "−"]],
  },
  {
    ticker: "PEG",
    document: { cik: "0000788784", accession: "0001628280-24-006885", form: "10-K", filed: "2024-02-26", document: "pseg-20231231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Impairment on selling fossil generation",
    basis: "after tax",
    quote: [
      "PSEG Power & Other results in 2021 include an after-tax impairment loss and other associated charges, including debt extinguishment costs of $2,158 million related to the sale of PSEG Power’s fossil generation assets.",
    ],
    terms: [["$2,158 million", "−"]],
  },
  {
    ticker: "PEG",
    document: { cik: "0000788784", accession: "0001628280-24-006885", form: "10-K", filed: "2024-02-26", document: "pseg-20231231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Impairments, with fossil sale adjustments",
    basis: "after tax",
    quote: [
      "after-tax impairments of $92 million related to certain Energy Holdings investments and additional adjustments related to the sale of PSEG Power’s fossil generation assets in the year ended December 31, 2022",
    ],
    terms: [["$92 million", "−"]],
  },
  {
    ticker: "PPL",
    document: { cik: "0000922224", accession: "0000922224-22-000005", form: "10-K", filed: "2022-02-18", document: "ppl-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Loss on selling the U.K. utility business",
    basis: "pre-tax",
    quote: [
      "The decrease was attributable primarily to the 2021 loss on sale of the U.K. utility business of $1,609 million and an increase in income tax expense of $571 million.",
    ],
    terms: [["$1,609 million", "−"]],
  },
  {
    ticker: "PPL",
    document: { cik: "0000922224", accession: "0000922224-25-000009", form: "10-K", filed: "2025-02-13", document: "ppl-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Loss on a sale",
    basis: "after tax",
    quote: ["A loss on sale of $60 million ($46 million net of tax benefit) was recorded"],
    terms: [["$46 million", "−"]],
  },
  {
    ticker: "SO",
    document: { cik: "0000092122", accession: "0000092122-23-000012", form: "10-K", filed: "2023-02-16", document: "so-20221231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Estimated loss on Plant Vogtle 3 and 4",
    basis: "after tax",
    quote: ["Plant Vogtle Units 3 and 4 of $183 million ($137 million after tax) in 2022, $1.7 billion ($1.3 billion after tax) in 2021"],
    terms: [["$1.3 billion", "−"]],
  },
  {
    ticker: "SO",
    document: { cik: "0000092122", accession: "0000092122-25-000018", form: "10-K", filed: "2025-02-20", document: "so-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Estimated loss on Plant Vogtle 3 and 4",
    basis: "after tax",
    quote: [
      "Plant Vogtle Units 3 and 4 of $(21) million ($(16) million after tax) in 2024, $(68) million ($(50) million after tax) in 2023, and $183 million ($137 million after tax) in 2022.",
    ],
    terms: [["$137 million", "−"]],
  },
  {
    ticker: "SO",
    document: { cik: "0000092122", accession: "0000092122-25-000018", form: "10-K", filed: "2025-02-20", document: "so-20241231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Plant Vogtle 3 and 4 estimated loss reversed",
    basis: "after tax",
    quote: [
      "Plant Vogtle Units 3 and 4 of $(21) million ($(16) million after tax) in 2024, $(68) million ($(50) million after tax) in 2023, and $183 million ($137 million after tax) in 2022.",
    ],
    terms: [["$(50) million", "+"]],
  },
  {
    ticker: "SO",
    document: { cik: "0000092122", accession: "0000092122-26-000006", form: "10-K", filed: "2026-02-19", document: "so-20251231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Vogtle costs charged before, now recoverable",
    basis: "after tax",
    quote: ["Georgia Power recorded a pre-tax credit to income of approximately $228 million ($170 million after tax) in the fourth quarter 2023"],
    terms: [["$170 million", "+"]],
  },
  {
    ticker: "SO",
    document: { cik: "0000092122", accession: "0000092122-25-000018", form: "10-K", filed: "2025-02-20", document: "so-20241231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Plant Vogtle 3 and 4 estimated loss reversed",
    basis: "after tax",
    quote: [
      "Plant Vogtle Units 3 and 4 of $(21) million ($(16) million after tax) in 2024, $(68) million ($(50) million after tax) in 2023, and $183 million ($137 million after tax) in 2022.",
    ],
    terms: [["$(16) million", "+"]],
  },
  {
    ticker: "SRE",
    document: { cik: "0001032208", accession: "0001032208-22-000007", form: "10-K", filed: "2022-02-25", document: "sre-20211231.htm" },
    window: "year",
    end: "2021-12-31",
    label: "Aliso Canyon litigation and regulatory",
    basis: "after tax",
    quote: ["SoCalGas recorded total charges of $1.59 billion ($1.15 billion after tax) in 2021 in Aliso Canyon Litigation and Regulatory Matters"],
    terms: [["$1.15 billion", "−"]],
  },
  {
    ticker: "SRE",
    document: { cik: "0001032208", accession: "0001032208-25-000012", form: "10-K", filed: "2025-02-25", document: "sre-20241231.htm" },
    window: "year",
    end: "2022-12-31",
    label: "Aliso Canyon litigation and regulatory",
    basis: "after tax",
    quote: [
      "SoCalGas recorded total charges of $259 million ($199 million after tax) in the year ended December 31, 2022 in Aliso Canyon Litigation and Regulatory Matters",
    ],
    terms: [["$199 million", "−"]],
  },
  {
    ticker: "SRE",
    document: { cik: "0001032208", accession: "0001032208-26-000010", form: "10-K", filed: "2026-02-26", document: "sre-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "SDG&E charge on the FERC order",
    basis: "after tax",
    quote: ["As a result of the FERC order, SDG&E recorded a charge of $120 million ($89 million after tax)"],
    terms: [["$89 million", "−"]],
  },
  {
    ticker: "SRE",
    document: { cik: "0001032208", accession: "0001032208-26-000010", form: "10-K", filed: "2026-02-26", document: "sre-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "SDG&E Track 2 regulatory disallowance",
    basis: "after tax",
    quote: ["In connection with the Track 2 FD, in the fourth quarter of 2025, SDG&E recorded a charge of $651 million ($464 million after tax)"],
    terms: [["$464 million", "−"]],
  },
  {
    ticker: "SRE",
    document: { cik: "0001032208", accession: "0001032208-26-000054", form: "10-Q", filed: "2026-11-05", document: "sre-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "SoCalGas regulatory disallowance",
    basis: "after tax",
    quote: ["SoCalGas recorded a charge in the third quarter of 2026 to Regulatory Disallowances of $217 million ($157 million after tax)"],
    terms: [["$157 million", "−"]],
  },
  {
    ticker: "SRE",
    document: { cik: "0001032208", accession: "0001032208-26-000054", form: "10-Q", filed: "2026-11-05", document: "sre-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "SDG&E disallowance credit, Track 3",
    basis: "after tax",
    quote: ["SDG&E recorded a credit in the third quarter of 2026 to Regulatory Disallowances, Net, of $104 million ($72 million after tax)"],
    terms: [["$72 million", "+"]],
  },
  {
    ticker: "SRE",
    document: { cik: "0001032208", accession: "0001032208-26-000054", form: "10-Q", filed: "2026-11-05", document: "sre-20260930.htm" },
    window: "year to date",
    end: "2026-09-30",
    label: "Gain on sale at SI Partners",
    basis: "after tax",
    quote: ["SI Partners recognized a gain on sale, excluding the effects of the foreign currency hedges, of $198 million ($97 million after tax and NCI)"],
    terms: [["$97 million", "+"]],
  },
  {
    ticker: "WEC",
    document: { cik: "0000783325", accession: "0000107815-24-000095", form: "10-K", filed: "2024-02-22", document: "wec-20231231.htm" },
    window: "year",
    end: "2023-12-31",
    label: "Impairment on Illinois gas disallowances",
    basis: "pre-tax",
    quote: [
      "In the fourth quarter of 2023, we recorded a non-cash impairment loss of $178.9 million related to the disallowance of certain previously incurred capital costs",
    ],
    terms: [["$178.9 million", "−"]],
  },
  {
    ticker: "WEC",
    document: { cik: "0000783325", accession: "0000783325-26-000018", form: "10-K", filed: "2026-02-20", document: "wec-20251231.htm" },
    window: "year",
    end: "2024-12-31",
    label: "Impairment losses, Illinois",
    basis: "pre-tax",
    quote: ["Total impairment losses $ 145.9 $ 12.1 $ 178.9"],
    terms: [["12.1", "−"]],
  },
  {
    ticker: "WEC",
    document: { cik: "0000783325", accession: "0000783325-26-000018", form: "10-K", filed: "2026-02-20", document: "wec-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "Illinois Attorney General settlement charge",
    basis: "pre-tax",
    quote: [
      "As a result of this agreement, we recorded a $205.0 million charge to income during the fourth quarter of 2025. The charge was recorded as a $130.0 million impairment to PGL's net property, plant, and equipment and a $75.0 million reduction to revenues.",
    ],
    terms: [["$205.0 million", "−"]],
  },
  {
    ticker: "XEL",
    document: { cik: "0000072903", accession: "0000072903-26-000009", form: "10-K", filed: "2026-02-25", document: "xel-20251231.htm" },
    window: "year to date",
    end: "2025-09-30",
    label: "Marshall wildfire settlement",
    basis: "pre-tax",
    quote: [
      "In the third quarter of 2025, PSCo recognized a non-recurring $287 million charge as a result of a settlement reached with the plaintiffs in the Marshall Wildfire litigation.",
    ],
    terms: [["$287 million", "−"]],
  },
  {
    ticker: "XEL",
    document: { cik: "0000072903", accession: "0000072903-26-000009", form: "10-K", filed: "2026-02-25", document: "xel-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "Marshall wildfire settlement",
    basis: "pre-tax",
    quote: [
      "In the third quarter of 2025, PSCo recognized a non-recurring $287 million charge as a result of a settlement reached with the plaintiffs in the Marshall Wildfire litigation.",
    ],
    terms: [["$287 million", "−"]],
  },
  {
    ticker: "XEL",
    document: { cik: "0000072903", accession: "0000072903-26-000009", form: "10-K", filed: "2026-02-25", document: "xel-20251231.htm" },
    window: "year",
    end: "2025-12-31",
    label: "Marshall wildfire, further costs",
    basis: "pre-tax",
    quote: ["In the fourth quarter of 2025, an additional $12 million was recognized for estimated remaining settlement costs as well as legal and other costs."],
    terms: [["$12 million", "−"]],
  },
];

/** An amount as a quote prints it ("$1.3 billion", "($493 million)", "1,216", "(a) 295"), in dollars; bare numbers are in millions. */
function statedAmount(text: string): number {
  const match = text.replace(/^\([a-z]\) /, "").match(/(\d[\d,]*(?:\.\d+)?)( billion)?/);
  if (!match) throw new Error(`"${text}" holds no amount.`);
  return Number(match[1]!.replace(/,/g, "")) * (match[2] ? 1e9 : 1e6);
}

/** The ticker's one-offs, each quote checked in its document word for word and its amount worked from the terms. */
async function oneOffItems(client: CachedClient, ticker: string, words: Map<string, string>): Promise<OneOffItem[]> {
  const items: OneOffItem[] = [];
  for (const row of ONE_OFF_ROWS.filter((r) => r.ticker === ticker)) {
    const { document } = row;
    if (!words.has(document.accession)) words.set(document.accession, await documentWords(client, document));
    const text = words.get(document.accession)!;
    for (const fragment of row.quote) if (!text.includes(fragment)) throw new Error(`${ticker} ${document.accession}: "${fragment}" is not in ${document.document}.`);
    for (const [term] of row.terms) if (!row.quote.some((fragment) => fragment.includes(term))) throw new Error(`${ticker}: the term "${term}" is not in the quote for ${row.label}.`);
    const stated = Math.round(row.terms.reduce((total, [term, sign]) => total + (sign === "+" ? 1 : -1) * statedAmount(term), 0));
    items.push({
      window: row.window,
      end: row.end,
      label: row.label,
      basis: row.basis,
      stated,
      terms: row.terms.map(([term, sign]) => `${sign} ${term}`),
      quote: row.quote,
      cik: document.cik,
      form: document.form,
      filed: document.filed,
      accession: document.accession,
      document: document.document,
    });
  }
  return items;
}

/**
 * What the plant measure of a utility whose rate-base growth the view caps includes beyond the regulated business it
 * builds: a business or plant it bought in the years measured ("acquisition"), or an arm outside rate regulation
 * ("non-regulated"), each with the filing's words. Each quote must be in its document word for word. Checked for every
 * utility whose stage one rests on plant: AEE, ATO, AWK, CMS, CNP, D, DTE, DUK, ED, EIX, ES, ETR, EVRG, EXC, LNT, NEE,
 * NI, PCG, PEG, PNW, PPL, SO, WEC, XEL; ATO, LNT, NI and XEL state neither among those capped.
 */
interface PlantNoteRow {
  ticker: string;
  kind: PlantNote["kind"];
  words: string;
  sources: { document: DocumentRef; quote: string }[];
}

const PLANT_NOTE_ROWS: PlantNoteRow[] = [
  {
    ticker: "AEE",
    kind: "acquisition",
    words: "wind and solar projects Ameren Missouri bought rather than built, about $500 million for Atchison in 2021 and $1 billion for three solar projects in 2024, regulated plant all the same",
    sources: [
      {
        document: { cik: "0001002910", accession: "0001002910-22-000038", form: "10-K", filed: "2022-02-23", document: "aee-20211231.htm" },
        quote: "In January 2021, Ameren Missouri acquired a 300-MW wind generation project located in northwestern Missouri. As of June 30, 2021, Ameren Missouri had placed the project in service as the Atchison Renewable Energy Center. The purchase price of the energy center was approximately $500 million",
      },
      {
        document: { cik: "0001002910", accession: "0001002910-25-000055", form: "10-K", filed: "2025-02-18", document: "aee-20241231.htm" },
        quote: "Ameren Missouri acquired the Cass County, Boomtown, and Huck Finn solar projects in June 2024, September 2024, and October 2024, respectively, and placed the assets of the projects, totaling $1 billion, in service in December 2024.",
      },
    ],
  },
  {
    ticker: "AWK",
    kind: "acquisition",
    words: "water and wastewater systems bought each year, $1,024 million of purchase price over 2021 to 2025 ($112, $335, $77, $417 and $83 million), regulated plant all the same",
    sources: [
      {
        document: { cik: "0001410636", accession: "0001410636-23-000020", form: "10-K", filed: "2023-02-15", document: "awk-20221231.htm" },
        quote: "During 2021, the Company closed on 23 acquisitions of various regulated water and wastewater systems for a total aggregate purchase price of $112 million.",
      },
      {
        document: { cik: "0001410636", accession: "0001410636-23-000020", form: "10-K", filed: "2023-02-15", document: "awk-20221231.htm" },
        quote: "During 2022, the Company closed on 26 acquisitions of various regulated water and wastewater systems for a total aggregate purchase price of $335 million",
      },
      {
        document: { cik: "0001410636", accession: "0001410636-25-000022", form: "10-K", filed: "2025-02-19", document: "awk-20241231.htm" },
        quote: "During 2023, the Company closed on 23 acquisitions of various regulated water and wastewater systems for a total aggregate purchase price of $77 million",
      },
      {
        document: { cik: "0001410636", accession: "0001410636-26-000034", form: "10-K", filed: "2026-02-18", document: "awk-20251231.htm" },
        quote: "During 2024, the Company closed on 13 acquisitions of various regulated water and wastewater systems for a total aggregate purchase price of $417 million",
      },
      {
        document: { cik: "0001410636", accession: "0001410636-26-000034", form: "10-K", filed: "2026-02-18", document: "awk-20251231.htm" },
        quote: "During 2025, the Company closed on 18 acquisitions of various regulated water and wastewater systems for a total aggregate purchase price of $83 million",
      },
    ],
  },
  {
    ticker: "CMS",
    kind: "acquisition",
    words: "the Covert Generating Station, which Consumers bought in 2023 for $810 million, regulated plant all the same",
    sources: [
      {
        document: { cik: "0000811156", accession: "0000811156-24-000044", form: "10-K", filed: "2024-02-08", document: "cms-20231231.htm" },
        quote: "In May 2023, Consumers purchased the Covert Generating Station, a natural gas-fueled generating facility with 1,200 MW of nameplate capacity in Van Buren County, Michigan for $810 million.",
      },
    ],
  },
  {
    ticker: "CMS",
    kind: "non-regulated",
    words: "NorthStar Clean Energy, an independent power producer outside rate regulation",
    sources: [
      {
        document: { cik: "0000811156", accession: "0000811156-26-000004", form: "10-K", filed: "2026-02-10", document: "cms-20251231.htm" },
        quote: "NorthStar Clean Energy, primarily a domestic independent power producer and marketer",
      },
    ],
  },
  {
    ticker: "CNP",
    kind: "acquisition",
    words: "Posey Solar, which SIGECO bought in 2025 for about $357 million, regulated plant all the same",
    sources: [
      {
        document: { cik: "0001130310", accession: "0001130310-26-000008", form: "10-K", filed: "2026-02-19", document: "cnp-20251231.htm" },
        quote: "On March 7, 2025, SIGECO completed the acquisition of Posey Solar from Arevon for a purchase price of approximately $357 million.",
      },
    ],
  },
  {
    ticker: "D",
    kind: "non-regulated",
    words: "Contracted Energy, Millstone and the nonregulated renewable fleet, outside rate regulation",
    sources: [
      {
        document: { cik: "0000715957", accession: "0001193125-26-063120", form: "10-K", filed: "2026-02-23", document: "d-20251231.htm" },
        quote: "Contracted Energy derives its earnings primarily from Dominion Energy’s nonregulated generation assets",
      },
    ],
  },
  {
    ticker: "ES",
    kind: "acquisition",
    words: "two water companies Aquarion bought, NESC in 2021 and The Torrington Water Company in 2022",
    sources: [
      {
        document: { cik: "0000072741", accession: "0000072741-22-000015", form: "10-K", filed: "2022-02-17", document: "es-20211231.htm" },
        quote: "Eversource completed the acquisition of NESC on December 1, 2021",
      },
      {
        document: { cik: "0000072741", accession: "0000072741-23-000004", form: "10-K", filed: "2023-02-15", document: "es-20221231.htm" },
        quote: "On October 3, 2022, Aquarion acquired The Torrington Water Company (TWC) following the receipt of all required approvals.",
      },
    ],
  },
  {
    ticker: "NEE",
    kind: "non-regulated",
    words: "NEER, the competitive energy arm, which held $74,287 million of the $156,197 million of plant at 2025-12-31",
    sources: [
      {
        document: { cik: "0000753308", accession: "0000753308-26-000015", form: "10-K", filed: "2026-02-13", document: "nee-20251231.htm" },
        quote: "NEER, which is comprised of competitive energy and regulated transmission businesses",
      },
      {
        document: { cik: "0000753308", accession: "0000753308-26-000015", form: "10-K", filed: "2026-02-13", document: "nee-20251231.htm" },
        quote: "2025 FPL NEER Total Reportable Segments Corp. and Other",
      },
      {
        document: { cik: "0000753308", accession: "0000753308-26-000015", form: "10-K", filed: "2026-02-13", document: "nee-20251231.htm" },
        quote: "Property, plant and equipment – net $ 81,755 $ 74,287 $ 156,042 $ 155 $ 156,197",
      },
    ],
  },
  {
    ticker: "PPL",
    kind: "acquisition",
    words: "Rhode Island Energy (Narragansett Electric), which PPL bought on 2022-05-25",
    sources: [
      {
        document: { cik: "0000922224", accession: "0000922224-23-000010", form: "10-K", filed: "2023-02-17", document: "ppl-20221231.htm" },
        quote: "On May 25, 2022, PPL and its subsidiary, PPL Rhode Island Holdings announced the completion of the acquisition of Narragansett Electric",
      },
    ],
  },
  {
    ticker: "WEC",
    kind: "non-regulated",
    words: "the non-utility energy infrastructure segment, including WECI's interests in renewable generating facilities",
    sources: [
      {
        document: { cik: "0000783325", accession: "0000783325-26-000018", form: "10-K", filed: "2026-02-20", document: "wec-20251231.htm" },
        quote: "The non-utility energy infrastructure segment includes We Power, which owns and leases generating facilities to WE; Bluewater, which owns underground natural gas storage facilities in Michigan; and WECI, which holds ownership interests in several renewable generating facilities.",
      },
    ],
  },
];

async function plantNotes(client: CachedClient, ticker: string, words: Map<string, string>): Promise<PlantNote[]> {
  const notes: PlantNote[] = [];
  for (const row of PLANT_NOTE_ROWS.filter((r) => r.ticker === ticker)) {
    const sources: PlantNote["sources"] = [];
    for (const { document, quote } of row.sources) {
      if (!words.has(document.accession)) words.set(document.accession, await documentWords(client, document));
      if (!words.get(document.accession)!.includes(quote)) throw new Error(`${ticker} ${document.accession}: "${quote}" is not in ${document.document}.`);
      sources.push({ quote, cik: document.cik, form: document.form, filed: document.filed, accession: document.accession, document: document.document });
    }
    notes.push({ kind: row.kind, words: row.words, sources });
  }
  return notes;
}

const sum = (label: string, formula: string, figures: LensFiledFigure[]): LensWorkedFigure => ({
  value: figures.reduce((total, f) => total + f.value, 0),
  label,
  formula,
  terms: figures.map((figure, i) => ({ ...(i ? { op: "+" as const } : {}), figure })),
});

async function deere(client: CachedClient, reader: FilingInstanceReader, date: string): Promise<Omit<CaptiveFigures, "ticker" | "date" | "multiple">> {
  const rule = CAPTIVE_RULES.DE;
  if (date !== "2026-08-02") throw new Error(`DE: the saved balance sheet is at ${date}; the supplemental rows read here are at 2026-08-02. Read the new filing's rows first.`);
  const words: Record<string, string> = {};
  for (const doc of [DE_10Q, DE_10K, DE_10K_2023, DE_10K_2021]) words[doc.accession] = await documentWords(client, doc);
  const read = (row: ReadRow): LensFiledFigure => readRow(row, words[row.document.accession]!);
  const r = DE_ROWS;
  // What Financial Services puts into EBITDA, tagged by segment: the fiscal year plus nine months less the same nine months a year earlier.
  const contribution = async (concept: string, label: string): Promise<LensWorkedFigure> => {
    const year = await segmentFact(reader, DE_10K, concept, rule.arm.dimensions, "2024-10-28", "2025-11-02", `${label}, fiscal year to 2025-11-02`);
    const toDate = await segmentFact(reader, DE_10Q, concept, rule.arm.dimensions, "2025-11-03", "2026-08-02", `${label}, nine months to 2026-08-02`);
    const prior = await segmentFact(reader, DE_10Q, concept, rule.arm.dimensions, "2024-10-28", "2025-07-27", `${label}, nine months to 2025-07-27`);
    return {
      value: year.value + toDate.value - prior.value,
      label,
      formula: `${label}${concept.endsWith("OperatingIncomeLoss") ? " (Deere's segment operating profit for Financial Services, which is after its own interest expense)" : ""}: the fiscal year to 2025-11-02, plus the nine months to 2026-08-02, less the nine months to 2025-07-27`,
      terms: [{ figure: year }, { op: "+", figure: toDate }, { op: "−", figure: prior }],
    };
  };
  const netIncome: LensWorkedFigure = {
    value: 0,
    label: "Financial Services' net income",
    formula: "Financial Services' net income: the fiscal year to 2025-11-02, plus the nine months to 2026-08-02, less the nine months to 2025-07-27",
    terms: [{ figure: read(r.netIncomeYear) }, { op: "+", figure: read(r.netIncomeToDate) }, { op: "−", figure: read(r.netIncomePrior) }],
  };
  netIncome.value = netIncome.terms.reduce((total, t) => total + (t.op === "−" ? -1 : 1) * t.figure.value, 0);
  return {
    arm: { name: rule.arm.name, short: rule.arm.short, cik: null, scope: rule.scope },
    equity: read(r.equity),
    equityYearEarlier: read(r.equityYearEarlier),
    netIncome,
    years: DE_YEARS.map((y) => ({ netIncome: read(y.netIncome), equityStart: read(y.equityStart), equityEnd: read(y.equityEnd) })),
    contribution: [
      await contribution("us-gaap:OperatingIncomeLoss", "Operating profit"),
      await contribution("us-gaap:InterestExpenseOperating", "Interest expense"),
      await contribution("us-gaap:DepreciationDepletionAndAmortization", "Depreciation and amortization"),
    ],
    interestAddedBack: rule.interestAddedBack,
    industrialDebt: sum("Equipment operations' borrowings", "Equipment operations' borrowings, from the supplemental consolidating balance sheet", [read(r.shortTermBorrowings), read(r.securitization), read(r.longTermBorrowings)]),
    industrialCash: sum("Equipment operations' cash and marketable securities", "Equipment operations' cash and marketable securities, from the supplemental consolidating balance sheet", [read(r.cash), read(r.securities)]),
    armCash: null,
  };
}

// ── The arms that file on their own ─────────────────────────────────────────

const PRETAX_TAGS = ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"];
const DEPRECIATION_TAGS = ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "Depreciation", "OperatingLeasesIncomeStatementDepreciationExpenseOnPropertySubjectToOrHeldForLease"];
const EQUITY_TAGS = ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "MembersEquity"];
const NET_INCOME_TAGS = ["NetIncomeLoss", "ProfitLoss"];

/**
 * An arm's last five fiscal years from its own 10-Ks: each year's net income (the latest 10-K stating it) and its equity
 * at the year's start and end.
 */
function armFiscalYears(facts: CompanyFacts, cik: string, short: string): ArmYear[] {
  for (const tag of NET_INCOME_TAGS) {
    const byEnd = new Map<string, FactRow>();
    for (const row of rowsOf(facts, tag, "USD")) {
      if (!row.start || !isForm(row, "10-K") || days(row) < 350 || days(row) > 380) continue;
      const seen = byEnd.get(row.end);
      if (!seen || row.filed > seen.filed) byEnd.set(row.end, row);
    }
    const rows = [...byEnd.values()].sort((a, b) => a.end.localeCompare(b.end)).slice(-5);
    if (rows.length < 5) continue;
    return rows.map((row) => ({
      netIncome: filed(cik, tag, `${short}'s net income, fiscal year to ${row.end}`, row),
      equityStart: atDate(facts, cik, EQUITY_TAGS, row.start!, `${short}'s equity, start of the fiscal year to ${row.end}`, 10),
      equityEnd: atDate(facts, cik, EQUITY_TAGS, row.end, `${short}'s equity, ${row.end}`, 3),
    }));
  }
  throw new Error(`${facts.entityName}: fewer than five fiscal years of net income in its 10-Ks.`);
}

/** An arm's own figures from its own filings at the parent's balance sheet date. */
function filingArmFigures(facts: CompanyFacts, cik: string, short: string, date: string) {
  return {
    equity: atDate(facts, cik, EQUITY_TAGS, date, `${short}'s equity`),
    equityYearEarlier: atDate(facts, cik, EQUITY_TAGS, yearBefore(date), `${short}'s equity a year earlier`, 10),
    netIncome: twelveMonths(facts, cik, NET_INCOME_TAGS, date, "Net income"),
    pretax: twelveMonths(facts, cik, PRETAX_TAGS, date, "Pre-tax income"),
    depreciation: twelveMonths(facts, cik, DEPRECIATION_TAGS, date, "Depreciation and amortization"),
    cash: atDate(facts, cik, ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsAndShortTermInvestments"], date, `${short}'s cash`),
    years: armFiscalYears(facts, cik, short),
  };
}

async function captive(client: CachedClient, reader: FilingInstanceReader, ticker: CaptiveTicker, peerMultiples: PeerMultiples, damodaran: Damodaran): Promise<CaptiveFigures> {
  const rule: CaptiveRule = CAPTIVE_RULES[ticker];
  const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${ticker}.json`, "utf8")) as CompanySnapshot;
  const parent = snapshot.financials;
  const sheet = parent.ltm.balanceSheet ?? parent.annual.balanceSheets.at(-1)!;
  const date = sheet.date;
  const multiple = await industrialMultiple(client, ticker, rule, parent.identity.sic ?? "", peerMultiples, damodaran);
  if (rule.arm.from === "parentSegment") return { ticker, date, ...(await deere(client, reader, date)), multiple };

  const arm = rule.arm;
  const cashSource = sheet.cashAndCashEquivalents?.source;
  // The parent's filing for the balance sheet date: the one its cash is reported from.
  const parentFiling = cashSource?.kind === "reported" ? parent.filings[cashSource.filing] : undefined;
  if (!parentFiling) throw new Error(`${ticker}: the saved balance sheet's filing is not listed.`);
  const facts = await client.facts(arm.cik);
  const own = filingArmFigures(facts, arm.cik, arm.short, date);
  return {
    ticker,
    date,
    arm: { name: arm.name, short: arm.short, cik: arm.cik.padStart(10, "0"), scope: rule.scope },
    equity: own.equity,
    equityYearEarlier: own.equityYearEarlier,
    netIncome: own.netIncome,
    years: own.years,
    contribution: [own.pretax, own.depreciation],
    interestAddedBack: rule.interestAddedBack,
    industrialDebt: await instanceSum(reader, { cik: parent.identity.cik, accession: parentFiling.accession, form: parentFiling.form, filed: parentFiling.filed }, date, arm.debt.picks, arm.debt.label),
    industrialCash: null,
    armCash: own.cash,
    multiple,
  };
}

// ── The industrial multiple ─────────────────────────────────────────────────

interface PeerEntry {
  name: string;
  period: string;
  ebitda: number | null;
  netDebtAndOtherClaims: number | null;
  longTermInvestments: number | null;
  dilutedShares: number | null;
  price: number | null;
  priceAsOf: string | null;
  /** A carried issuer's (scripts/refresh/carried.ts): its last good release's close date, which priceAsOf equals. */
  carriedAsOf?: string;
  multiples: { evEbitda: number | null };
}
interface PeerMultiples {
  priceDate: string | null;
  companies: Record<string, PeerEntry>;
  /** Carried issuers as peers, at their last good release's close (peer-multiples.ts). */
  carried?: Record<string, PeerEntry>;
}

interface Damodaran {
  source: string;
  url: string;
  dataAsOf: string;
  industries: { industry: string; firms: number; evToEbitda: number }[];
}

function industryRow(damodaran: Damodaran, name: string): IndustryMultiple {
  const row = damodaran.industries.find((i) => i.industry === name);
  if (!row) throw new Error(`No ${name} row in Damodaran's EV / EBITDA table.`);
  return { name: row.industry, firms: row.firms, evEbitda: row.evToEbitda, source: "Damodaran", url: damodaran.url, asOf: damodaran.dataAsOf };
}

// Ford Credit inputs preserved in lens-figures.json at 2230f18 (GM's F
// comparator, exArm). The prior file retained the filed USD millions, tags
// and accessions in the calculation text. Restate those as typed terms here
// so replay never parses prose or reuses a stale price, ke, or book multiple.
function frozenFordCredit(date: string) {
  if (date !== FORD_CREDIT_PERIOD) throw Error("Review the new Ford Credit disclosure before repricing");
  const annual = "0000038009-26-000010";
  const quarter = "0000038009-26-000095";
  const fact = (value:number,tag:string,accession:string) =>
    ({ value:value*1e6, tag, accession, form:accession === quarter ? "10-Q" : "10-K" });
  const trailing = (tag:string, yr:number, ytd:number, prior:number) => ({
    value:(yr+ytd-prior)*1e6,
    terms:[{figure:fact(yr,tag,annual),op:""}, {figure:fact(ytd,tag,quarter),op:"+"}, {figure:fact(prior,tag,quarter),op:"−"}],
  });
  const equityTag = "StockholdersEquity";
  const years = ([
    ["2021",4521,15567,12376,"0000038009-24-000016","0000038009-23-000013"],
    ["2022",1989,12376,11877,"0000038009-25-000007",annual],
    ["2023",1324,11877,13389,annual,annual],
    ["2024",1256,13389,13757,annual,quarter],
    ["2025",2175,13757,14804,annual,quarter],
  ] as const).map(([end,income,start,finish,ni,eq])=>({
    netIncome:{...fact(income,"NetIncomeLoss",ni),end},
    equityStart:{value:start*1e6},equityEnd:fact(finish,equityTag,eq),
  }));
  return {
    years, equity:fact(14538,equityTag,quarter),
    pretax:trailing("IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",2557,2343,1856),
    depreciation:trailing("OperatingLeasesIncomeStatementDepreciationExpenseOnPropertySubjectToOrHeldForLease",2522,2123,1834),
  };
}

/**
 * A peer that consolidates a finance arm, on its own industrial business: its EV at the saved price (as the comparables
 * work it, on the peer's debt and cash without the arm's) less the arm at its justified price to book (the peer's own
 * cost of equity and terminal growth from its DCF), over its EBITDA as the models use it less the arm's pre-tax income
 * and depreciation. The same split as the captive's own.
 */
export async function exArmPeer(client: CachedClient | null, ticker: keyof typeof PEER_ARMS, entry: PeerEntry): Promise<CaptivePeer | null> {
  const arm = PEER_ARMS[ticker];
  // A carried peer's figures are its last good release's company file (src/data/universe/carried.json), as its entry's.
  const carried = entry.carriedAsOf ? (await loadCarried()).issuers[ticker] : undefined;
  if (entry.carriedAsOf && (!carried?.company || !carried.riskFree))
    throw Error(ticker + " is carried without its published company file and rate");
  const text = carried?.company ?? await readFile(`${DEMO_DIR}${ticker}.json`, "utf8");
  const snapshot = JSON.parse(text) as CompanySnapshot;
  const data = await assembleWorkspace(snapshot.financials, snapshot.quote,
    { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true }, { carriedRate: carried?.riskFree });
  const financials = adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments);
  const wacc = evaluate(financials, snapshot.quote, data.defaults).dcf.base.wacc;
  const ke = wacc.costOfEquity;
  const g = data.defaults.dcf.terminalGrowthRate;
  const date = (snapshot.financials.ltm.balanceSheet ?? snapshot.financials.annual.balanceSheets.at(-1)!).date;
  if (snapshot.quote?.asOf !== entry.priceAsOf || snapshot.quote?.price !== entry.price) throw Error(ticker + " peer quote mismatch");
  const own = client ? filingArmFigures(await client.facts(arm.cik), arm.cik, arm.short, date) : frozenFordCredit(date);
  const { ebitda, price, dilutedShares, netDebtAndOtherClaims, longTermInvestments } = entry;
  if (ebitda === null || price === null || dilutedShares === null || netDebtAndOtherClaims === null) return null;
  const years = own.years.map(y => ({end:y.netIncome.end, roe:2*y.netIncome.value/(y.equityStart.value+y.equityEnd.value)}));
  if (years.length !== 5) throw Error(ticker + " missing finance arm return history");
  const roe = years.map(y=>y.roe).sort((a,b)=>a-b)[2];
  const book = justifiedBook(roe, ke, g);
  const armValue = book.value * own.equity.value;
  const equityValue = price * dilutedShares;
  const ev = equityValue + netDebtAndOtherClaims - (longTermInvestments ?? 0) - armValue;
  const industrialEbitda = ebitda - own.pretax.value - own.depreciation.value;
  if (!(industrialEbitda > 0) || !(ev > 0)) return null;
  const evEbitda = Math.round((ev / industrialEbitda) * 100) / 100;
  const source = (w: LensWorkedFigure | ReturnType<typeof frozenFordCredit>["pretax"]): string => w.terms.map((t) => `${t.op ? `${t.op} ` : ""}${M(t.figure.value)} (${t.figure.tag}, ${t.figure.form} ${t.figure.accession})`).join(" ");
  const j = book.justified;
  const bound =
    j !== null && j > ARM_BOOK_MAX
      ? `, held at the ${ARM_BOOK_MAX.toFixed(1)}x ceiling`
      : j !== null && j < ARM_BOOK_MIN
        ? `, held at the ${ARM_BOOK_MIN.toFixed(1)}x floor`
        : `, within ${ARM_BOOK_MIN.toFixed(1)}–${ARM_BOOK_MAX.toFixed(1)}x`;
  const exArm =
    `without ${arm.short}, split the same way: EV ${M(ev)} million = its shares at the saved price (${price} × ${(dilutedShares / 1e6).toFixed(1)} million diluted) + net debt and other claims ${M(netDebtAndOtherClaims)} ` +
    `(${snapshot.financials.identity.name}'s own debt and cash, without ${arm.short}'s, as the comparables take them) − ${arm.short} at ${book.value.toFixed(2)}x its equity of ${M(own.equity.value)} million ` +
    `(${own.equity.tag}, ${own.equity.form} ${own.equity.accession}; justified (ROE ${(roe * 100).toFixed(1)}% − g ${(g * 100).toFixed(1)}%) ÷ (ke ${(ke * 100).toFixed(2)}% − g)${book.justified !== null ? ` = ${book.justified.toFixed(2)}x` : ""}${bound}; ` +
    `ROE the median of its last five fiscal years' net income over average equity, ${years.map((y) => `${y.end.slice(0, 4)} ${(y.roe * 100).toFixed(1)}%`).join(", ")} ` +
    `[${own.years.map((y) => `${y.netIncome.end.slice(0, 4)}: ${M(y.netIncome.value)} (${y.netIncome.tag}, ${y.netIncome.form} ${y.netIncome.accession}) over ${M(y.equityStart.value)} and ${M(y.equityEnd.value)} (${y.equityEnd.tag}, ${y.equityEnd.form} ${y.equityEnd.accession})`).join("; ")}]; ke and g ${ticker}'s own DCF's); ` +
    `over EBITDA ${M(industrialEbitda)} million = ${ticker}'s EBITDA as the models use it ${M(ebitda)} million less ${arm.short}'s pre-tax income ${M(own.pretax.value)} [${source(own.pretax)}] ` +
    `and depreciation ${M(own.depreciation.value)} [${source(own.depreciation)}], the twelve months to ${date}`;
  return { ticker, name: entry.name, period: entry.period, evEbitda, exArm };
}

/**
 * The starting peers sorted: those that make what the company makes with no finance arm in the multiple (eligible),
 * those left out (a finance arm, something else made, a distorted figure), and the ex-captive set the dominance test
 * measures against; with Damodaran's figure for the company's own industry by its SIC code.
 */
async function industrialMultiple(client: CachedClient | null, ticker: CaptiveTicker, rule: CaptiveRule, sic: string, file: PeerMultiples, damodaran: Damodaran): Promise<CaptiveFigures["multiple"]> {
  const match = industryBetaForSic(sic);
  if (!match.matched) throw new Error(`${ticker}: SIC ${sic} maps to no industry.`);
  const unlike: Record<string, string> = rule.unlike;
  const distorted: Record<string, string> = rule.distorted;
  const exArm: readonly string[] = rule.exArmPeers;
  const eligible: CaptivePeer[] = [];
  const excluded: CaptiveFigures["multiple"]["excluded"] = [];
  const exCaptive: CaptiveFigures["multiple"]["exCaptive"] = [];
  const tickers = [...new Set([...startingPeers(ticker).tickers, ...exArm])];
  for (const peer of tickers) {
    // A carried peer keeps its last good release's close (peer-multiples.ts `carried`).
    const entry = file.carried?.[peer] ?? file.companies[peer];
    if (!entry || entry.priceAsOf !== (entry.carriedAsOf ?? file.priceDate)) throw Error(peer + " missing or stale industrial multiple");
    const evEbitda = entry?.multiples.evEbitda ?? null;
    if (exArm.includes(peer) && peer in PEER_ARMS && entry) {
      const worked = await exArmPeer(client, peer as keyof typeof PEER_ARMS, entry);
      if (worked) eligible.push(worked);
      else excluded.push({ ticker: peer, evEbitda, reason: "has no positive EBITDA or value once its finance arm is taken out" });
      continue;
    }
    if (isCaptiveFinance(peer)) excluded.push({ ticker: peer, evEbitda, reason: FINANCE_ARM_PEER_REASON });
    else if (distorted[peer]) excluded.push({ ticker: peer, evEbitda, reason: distorted[peer]! });
    else if (!entry || evEbitda === null) excluded.push({ ticker: peer, evEbitda: null, reason: "has no saved EV / EBITDA" });
    else {
      exCaptive.push({ ticker: peer, evEbitda });
      if (unlike[peer]) excluded.push({ ticker: peer, evEbitda, reason: unlike[peer]! });
      else eligible.push({ ticker: peer, name: entry.name, period: entry.period, evEbitda });
    }
  }
  return {
    sic,
    eligible,
    excluded,
    exCaptive,
    industry: industryRow(damodaran, match.beta.industry),
    alsoShown: rule.alsoShown.map((name) => industryRow(damodaran, name)),
    priceDate: file.priceDate,
  };
}

// ── The utilities ────────────────────────────────────────────────────────────

/** Each candidate plant tag's value at each fiscal year end the 10-Ks state (the latest 10-K stating a date), the last seven. */
function plantSeries(facts: CompanyFacts, cik: string, fiscalYearEnd: string): PlantSeries[] {
  const monthDay = (date: string): number => {
    const d = new Date(date);
    return d.getUTCMonth() * 31 + d.getUTCDate();
  };
  const target = monthDay(fiscalYearEnd);
  const out: PlantSeries[] = [];
  for (const tag of PLANT_TAGS) {
    const byEnd = new Map<string, FactRow>();
    for (const row of rowsOf(facts, tag, "USD")) {
      if (row.start || !isForm(row, "10-K") || Math.abs(monthDay(row.end) - target) > 7) continue;
      const seen = byEnd.get(row.end);
      if (!seen || row.filed > seen.filed) byEnd.set(row.end, row);
    }
    const values = [...byEnd.values()]
      .sort((a, b) => a.end.localeCompare(b.end))
      .slice(-7)
      .map((row) => filed(cik, tag, `${tag}, ${row.end}`, row));
    if (values.length) out.push({ tag, values });
  }
  return out;
}

/**
 * Equity at the fiscal year end before the earliest saved balance sheet, on the saved sheet's own tag, with preferred
 * stock where the saved sheets take it off: the opening of the first of the five years' returns on equity.
 */
function openingEquity(facts: CompanyFacts, cik: string, snapshot: CompanySnapshot): UtilityFigures["openingEquity"] {
  const sheets = snapshot.financials.annual.balanceSheets;
  const first = sheets[0];
  if (!first?.totalStockholdersEquity) return null;
  const source = first.totalStockholdersEquity.source;
  const date = yearBefore(first.date);
  const optional = (tags: string[], at: string, label: string): LensFiledFigure | null => {
    try {
      return atDate(facts, cik, tags, at, label, 0);
    } catch {
      return null;
    }
  };
  try {
    // The saved sheet's own basis: its tag, or (where it is total equity less noncontrolling interests) the same two tags.
    const derivedFromTotal = source.kind === "derived";
    const equity = derivedFromTotal
      ? atDate(facts, cik, ["StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"], date, `Total equity, ${date}`, 7)
      : atDate(facts, cik, [source.kind === "reported" ? source.tag : "StockholdersEquity"], date, `Shareholders' equity, ${date}`, 7);
    const minority = derivedFromTotal ? optional(["MinorityInterest", "OtherMinorityInterests"], equity.end, `Noncontrolling interests, ${equity.end}`) : null;
    // Preferred stock where the saved sheets take it off; none filed at the date is none.
    const preferred = sheets.some((sheet) => sheet.preferredStock?.value) ? optional(["PreferredStockValue"], equity.end, `Preferred stock, ${equity.end}`) : null;
    return { equity, minority, preferred };
  } catch {
    return null;
  }
}

async function utility(client: CachedClient, ticker: string, cik: string, fiscalYearEnd: string, snapshot: CompanySnapshot): Promise<UtilityFigures> {
  const facts = await client.facts(cik);
  const plant = plantSeries(facts, cik, fiscalYearEnd);
  const opening = openingEquity(facts, cik, snapshot);
  // Of the two per-share tags, the one whose latest 10-K reaches the latest fiscal year (declared on a tie); every year
  // that 10-K states (one basis: a split since is restated in it).
  const candidates = ["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"]
    .map((tag) => {
      const rows = rowsOf(facts, tag, "USD/shares").filter((r) => r.start);
      const annual = rows.filter((r) => isForm(r, "10-K") && days(r) > 350 && days(r) < 380);
      const latest = annual.sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed)).at(-1);
      return { tag, rows, annual, latest };
    })
    .filter((c) => c.latest && Date.parse(c.latest.end) > Date.parse(client.session) - 2 * 365 * DAY);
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
    return { ticker, years, ltm, quarter, commonDividends: null, plant, openingEquity: opening };
  }
  // No per-share figure tagged for a recent fiscal year: the latest quarter's dividends declared to common, to be put
  // over the shares outstanding on the page (a derived figure, said as such).
  const common = rowsOf(facts, "DividendsCommonStock", "USD")
    .filter((r) => r.start && isForm(r, "10-Q") && days(r) > 80 && days(r) < 100)
    .sort((a, b) => a.end.localeCompare(b.end) || a.filed.localeCompare(b.filed))
    .at(-1);
  return { ticker, years: [], ltm: null, quarter: null, commonDividends: common ? filed(cik, "DividendsCommonStock", `Dividends declared to common, the quarter to ${common.end}`, common) : null, plant, openingEquity: opening };
}

/** Frozen replay. Run in a fresh staged process after peer-multiples.ts.
 * Passing an output path is useful for checking a replay without touching the saved file. */
export async function refreshLensMultiples(output = OUT): Promise<void> {
  const file = JSON.parse(await readFile(OUT,"utf8")) as LensFiguresFile;
  const peers = JSON.parse(await readFile(PEER_MULTIPLES,"utf8")) as PeerMultiples;
  const industry = JSON.parse(await readFile(DAMODARAN,"utf8")) as Damodaran;
  if (!peers.priceDate || !isSession(peers.priceDate)) throw Error("Missing staged price session");
  verifyLens(file,ticker => {
    const snapshot = JSON.parse(readFileSync(DEMO_DIR + ticker + ".json","utf8")) as CompanySnapshot;
    if (snapshot.quote?.asOf !== peers.priceDate) throw Error(ticker + " inconsistent lens date");
    return snapshot.financials;
  });
  for (const ticker of Object.keys(CAPTIVE_RULES) as CaptiveTicker[]) {
    const c = file.captives[ticker];
    c.multiple = await industrialMultiple(null,ticker,CAPTIVE_RULES[ticker],c.multiple.sic,peers,industry);
  }
  file.written = peers.priceDate;
  const temporary = output + "." + randomUUID() + ".tmp";
  await writeFile(temporary,JSON.stringify(file,null,1)+"\n",{flag:"wx"});
  await rename(temporary,output);
}

async function main(): Promise<void> {
  const peerMultiples = JSON.parse(await readFile(PEER_MULTIPLES, "utf8")) as PeerMultiples;
  if (!peerMultiples.priceDate || !isSession(peerMultiples.priceDate)) throw Error("Missing staged price session");
  const offline = process.argv.includes("--from-cache");
  const email = offline ? "offline@example.invalid" : process.env.SEC_CONTACT_EMAIL;
  if (!email) throw new Error("Missing SEC contact");
  const client = new CachedClient(peerMultiples.priceDate,offline,email);
  const reader = new FilingInstanceReader(client);
  const damodaran = JSON.parse(await readFile(DAMODARAN, "utf8")) as Damodaran;

  const captives: Record<string, CaptiveFigures> = {};
  for (const ticker of Object.keys(CAPTIVE_RULES) as CaptiveTicker[]) {
    const c = await captive(client, reader, ticker, peerMultiples, damodaran);
    captives[ticker] = c;
    console.log(
      `${ticker} ${c.date}: equity ${M(c.equity.value)} (a year earlier ${M(c.equityYearEarlier.value)}), net income ${M(c.netIncome.value)}, ` +
        `ROE by year ${armRoe(c).years.map((y) => `${y.end.slice(0, 4)} ${(y.roe * 100).toFixed(1)}%`).join(" ")} median ${(armRoe(c).median * 100).toFixed(1)}%, ` +
        `contribution ${c.contribution.map((x) => M(x.value)).join(" + ")}, industrial debt ${M(c.industrialDebt.value)}, ` +
        `cash ${c.industrialCash ? `industrial ${M(c.industrialCash.value)}` : `arm ${M(c.armCash!.value)}`}; ${c.multiple.industry.name} ${c.multiple.industry.evEbitda}; ` +
        `eligible ${c.multiple.eligible.map((p) => `${p.ticker} ${p.evEbitda}`).join(", ")}; ex-captive ${c.multiple.exCaptive.map((p) => `${p.ticker} ${p.evEbitda}`).join(", ")}`,
    );
  }

  // The regulated utilities the universe report puts on a different lens: the utilities' state says so for good.
  const manifest = await readManifest();
  const utilities: Record<string, UtilityFigures> = {};
  const oneOffWords = new Map<string, string>();
  for (const entry of manifest.entries) {
    if (entry.state !== "covered-different-lens" || entry.gicsSector?.trim().toLowerCase() !== "utilities") continue;
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${entry.ticker}.json`, "utf8")) as CompanySnapshot;
    const fiscalYearEnd = snapshot.financials.annual.balanceSheets.at(-1)!.date;
    const u = await utility(client, entry.ticker, entry.cik, fiscalYearEnd, snapshot);
    u.oneOffs = await oneOffItems(client, entry.ticker, oneOffWords);
    u.plantNotes = await plantNotes(client, entry.ticker, oneOffWords);
    utilities[entry.ticker] = u;
    console.log(
      `${entry.ticker.padEnd(5)} ${u.years.map((y) => `${y.end.slice(0, 7)} ${y.value}`).join(", ")}${u.ltm ? `; twelve months to ${u.ltm.terms[1]!.figure.end} ${u.ltm.value}` : ""}${
        u.commonDividends ? `; common dividends ${u.commonDividends.value / 1e6}m to ${u.commonDividends.end}` : ""
      }; opening equity ${u.openingEquity ? `${M(u.openingEquity.equity.value)} at ${u.openingEquity.equity.end}${u.openingEquity.minority ? ` less NCI ${M(u.openingEquity.minority.value)}` : ""}${u.openingEquity.preferred ? ` less preferred ${M(u.openingEquity.preferred.value)}` : ""}` : "none"}; plant ${u.plant.map((p) => `${p.tag.replace("PropertyPlantAndEquipment", "PPE")} ${p.values.map((v) => `${v.end.slice(0, 4)}:${(v.value / 1e9).toFixed(1)}`).join(" ")}`).join(" | ")}`,
    );
  }

  verifyLens({captives,utilities}, ticker => {
    const snapshot = JSON.parse(readFileSync(DEMO_DIR + ticker + ".json","utf8")) as CompanySnapshot;
    if (snapshot.quote?.asOf !== client.session) throw Error(ticker + " inconsistent lens date");
    return snapshot.financials;
  });
  const temporary = OUT + "." + randomUUID() + ".tmp";
  await writeFile(
    temporary,
    `${JSON.stringify(
      {
        description:
          "Filed figures for the cross-check views on operating companies (src/workspace/kinds/operating.ts): captive finance arms from their own filings or the parent's segment and supplemental data, the industrial multiples' inputs, and utilities' dividends per share, plant, opening equity and the one-off gains and charges their filings state, each with its quote. Written by scripts/universe/lens-figures.ts; no snapshot depends on it.",
        source: "SEC EDGAR: company facts, each filing's own XBRL instance, and Deere's supplemental consolidating data (read from the filing's text, each row quoted)",
        written: client.session,
        captives,
        utilities,
      },
      null,
      1,
    )}\n`,
  );
  await rename(temporary, OUT);
  console.log(`${Object.keys(captives).length} captives, ${Object.keys(utilities).length} utilities`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  (process.argv.includes("--multiples-only") ? refreshLensMultiples() : main()).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
