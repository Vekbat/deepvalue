/**
 * Builds the universe manifest from the current S&P 500 membership.
 *
 *   npm run universe:members
 *
 * The membership comes from the public constituents table on Wikipedia (ticker,
 * name, GICS sector and sub-industry, date added, CIK). Every row is checked
 * against the SEC's own ticker list: the ticker must resolve to the same CIK.
 * Each company's SIC code is read from its SEC submissions file, and banks,
 * brokers, insurers and REITs are marked not covered with the reason. Share
 * classes of one company (one CIK) are folded into one entry.
 *
 * Existing manifest entries keep their state, gates and capture date; the
 * featured 25 stay featured. Needs SEC_CONTACT_EMAIL in .env.local.
 *
 * The downloaded table is untrusted text: only the cells named above are read,
 * and each is validated before use.
 */

import { requirePublicMarketFeed } from "../refresh/marketData";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { displayName } from "../../src/data/companyName";
import { DEMO_TICKERS } from "../../src/data/demo/companies";
import { companyKind, isBuiltKind, KIND_NOT_COVERED_REASON } from "../../src/data/kinds";
import { RefreshEdgarClient } from "../../src/data/providers/edgar/client";
import { STARTING_PEERS } from "../../src/workspace/peers";
import { latestSettledMarketSession } from "../refresh/marketData";
import { priorListings, reconcileMembership, type MembershipAction } from "../refresh/filings";
import { readManifest, writeManifest, countByState, type Manifest, type ManifestEntry } from "./manifest";

const WIKI_URL =
  "https://en.wikipedia.org/w/api.php?action=parse&page=List_of_S%26P_500_companies&prop=wikitext&format=json&formatversion=2";
const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const submissionsUrl = (cik: string): string => `https://data.sec.gov/submissions/CIK${cik}.json`;
const DAY = 86_400_000;

/** Why each kind of financial company has no model here, in the measures a banker would use instead. */

interface Row {
  ticker: string;
  name: string;
  gicsSector: string;
  gicsSubIndustry: string;
  addedToIndex: string | null;
  cik: string;
}

/** Plain text of a wikitext cell: links reduced to their label, templates and markup dropped. */
function plain(cell: string): string {
  return cell
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\{\{[^}]*\}\}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/'''?/g, "")
    .trim();
}

/** The rows of the constituents table, each validated. */
export function parseConstituents(wikitext: string): Row[] {
  const start = wikitext.indexOf('id="constituents"');
  if (start < 0) throw new Error("The constituents table was not found.");
  const end = wikitext.indexOf("\n|}", start);
  if (end < 0) throw Error("Incomplete constituents table");
  const table = wikitext.slice(start, end);
  const rows: Row[] = [];
  for (const chunk of table.split("\n|-").slice(1)) {
    // A cell starts a line with "|" or "||", and several may share a line, separated by "||".
    const cells = chunk
      .split("\n")
      .filter((line) => line.startsWith("|"))
      .flatMap((line) => line.replace(/^\|\|?/, "").split("||"))
      .map((cell) => cell.trim());
    if (cells.length < 7) continue;
    // The symbol is the last parameter of an exchange template: {{NyseSymbol|MMM}}, {{BZX link|CBOE}}.
    const symbol = /\{\{[^|}]*\|\s*([A-Za-z.]{1,6})\s*\}\}/.exec(cells[0])?.[1] ?? plain(cells[0]);
    const ticker = symbol.toUpperCase().replace(".", "-");
    const cik = plain(cells[6]).replace(/\D/g, "");
    const added = plain(cells[5]).match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
    if (!/^[A-Z]{1,5}(-[A-Z])?$/.test(ticker)) throw new Error(`Unexpected ticker cell: ${cells[0].slice(0, 60)}`);
    if (!/^\d{1,10}$/.test(cik)) throw new Error(`Unexpected CIK for ${ticker}: ${cells[6].slice(0, 40)}`);
    rows.push({
      ticker,
      name: plain(cells[1]),
      gicsSector: plain(cells[2]),
      gicsSubIndustry: plain(cells[3]),
      addedToIndex: added,
      cik: cik.padStart(10, "0"),
    });
  }
  return rows;
}

/** The name in common use, from the table's Security cell: "Alphabet Inc. (Class A)" becomes "Alphabet". */
export function commonName(security: string): string {
  return security
    .replace(/\s*\((?:Class|Series) [A-Z]\)\s*$/i, "")
    .replace(/^The\s+/, "")
    .replace(/^(.*?)\s*\((The|Eli)\)\s*$/i, (_, rest: string, word: string) => (word.toLowerCase() === "the" ? rest : `${word} ${rest}`))
    .replace(/,?\s+(Inc\.?|Incorporated|Corporation|Corp\.?|Company|Co\.|plc|PLC|N\.V\.|Ltd\.?|Limited|S\.A\.)$/, "")
    .replace(/,\s*$/, "")
    // "Deere & Company", "Merck & Co." and "KKR & Co." are called Deere, Merck and KKR.
    .replace(/\s*&\s*$/, "")
    .trim();
}

/** Of two share classes, the one to keep: a saved one, else a class A, else the first listed. */
function preferredClass(tickers: string[], saved: Set<string>): string {
  return tickers.find((t) => saved.has(t)) ?? tickers.find((t) => /A$|-A$/.test(t)) ?? tickers[0];
}

export async function refreshMembers(): Promise<void> {
  requirePublicMarketFeed("Index membership");
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
  const previous = await readManifest();
  const args = process.argv.slice(2);
  const session = args.includes("--date") ? args[args.indexOf("--date") + 1] : latestSettledMarketSession(new Date());
  if (!session || session < previous.asOf) throw Error("Membership date regression");
  const actions: MembershipAction[] = args.includes("--announcements")
    ? JSON.parse(await readFile(args[args.indexOf("--announcements") + 1], "utf8")) : [];
  const client = new RefreshEdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR });

  // 1. The membership table, kept as downloaded in its own scratch folder.
  const response = await fetch(WIKI_URL, { headers: { "User-Agent": "DeepValue/1.0 (educational valuation app; index refresh)" } });
  if (!response.ok) throw new Error(`Wikipedia answered ${response.status}.`);
  const wikitext = ((await response.json()) as { parse: { wikitext: string } }).parse.wikitext;
  const downloads = process.env.UNIVERSE_DOWNLOAD_DIR ?? join(tmpdir(), "deepvalue-universe-download");
  await mkdir(downloads, { recursive: true });
  await writeFile(join(downloads, "constituents.wikitext"), wikitext);
  const rows = parseConstituents(wikitext);
  console.log(`${rows.length} rows in the constituents table`);
  if (rows.length < 495 || rows.length > 510) throw new Error(`Expected about 503 rows, found ${rows.length}.`);

  // 2. Every row checked against the SEC's ticker list.
  const secTickers = await client.getJson<Record<string, { cik_str: number; ticker: string; title: string }>>(SEC_TICKERS_URL, 7 * DAY);
  const { active, queued, historical } = reconcileMembership(session, priorListings(previous), rows, Object.values(secTickers), actions);
  const ids = new Map(active.map(row => [row.ticker, row.security]));
  console.log(queued.length + " future changes queued, " + historical.length + " historical listings retired");
  const problems: string[] = [];

  // 3. One entry per company (CIK), keeping the preferred share class.
  const saved = new Set<string>([...DEMO_TICKERS, ...Object.values(STARTING_PEERS).flatMap((e) => e.tickers)]);
  const preferred = new Set(previous.entries.map(e => e.ticker));
  const byCik = new Map<string, Row[]>();
  for (const row of rows) byCik.set(row.cik, [...(byCik.get(row.cik) ?? []), row]);

  const kept = new Map(previous.entries.map(e => [e.ticker, e]));

  const entries: ManifestEntry[] = [];
  let i = 0;
  for (const group of byCik.values()) {
    const ticker = group.find(r => preferred.has(r.ticker))?.ticker ?? preferredClass(group.map((r) => r.ticker), saved);
    const row = group.find((r) => r.ticker === ticker)!;
    const submissions = await client.getJson<{ name?: string; sic?: string; fiscalYearEnd?: string }>(submissionsUrl(row.cik), 30 * DAY);
    const sic = submissions.sic ?? null;
    // The kind decides, as it does in the app: from the GICS sub-industry, which tells an insurance broker from an
    // insurer and an exchange from a broker-dealer where the SIC code does not. A kind with no methods yet is listed
    // with the reason and does not open.
    const kind = companyKind({ ticker, group: row.gicsSubIndustry, sic });
    const unsupported = kind === "operating" || isBuiltKind(kind) ? null : KIND_NOT_COVERED_REASON[kind];
    const old = kept.get(ticker);
    const before = old && old.cik === row.cik && !historical.some(item => item.ticker === ticker) ? old : undefined;
    // A company marked not covered for its own reason (too new to have filed an annual report) stays so until captured again.
    const keptReason = before?.state === "not-covered" && (before.manual || before.reason?.startsWith("Too new")) ? before.reason : undefined;
    // The featured 25 keep their names; the rest take the name in common use from the table.
    const featured = (DEMO_TICKERS as readonly string[]).includes(ticker);
    const name = featured ? (before?.name ?? displayName(ticker, submissions.name ?? row.name)) : commonName(row.name) || displayName(ticker, submissions.name ?? row.name);
    const entry: ManifestEntry & { securityIds: Record<string, string> } = {
      ...(before ?? {}),
      securityIds: Object.fromEntries(group.map(r => [r.ticker, ids.get(r.ticker)!])),
      ticker,
      name,
      cik: row.cik,
      sic,
      group: row.gicsSubIndustry || null,
      gicsSector: row.gicsSector,
      state: unsupported ? "not-covered" : keptReason ? "not-covered" : before && before.state !== "not-covered" ? before.state : "pending",
      ...(unsupported ? { reason: unsupported } : keptReason ? { reason: keptReason } : {}),
      addedToIndex: row.addedToIndex,
      fiscalYearEnd: submissions.fiscalYearEnd ?? before?.fiscalYearEnd ?? null,
      ...(group.length > 1 ? { otherClasses: group.map((r) => r.ticker).filter((t) => t !== ticker) } : {}),
      ...((DEMO_TICKERS as readonly string[]).includes(ticker) ? { featured: true } : {}),
    };
    if (group.length < 2) delete entry.otherClasses;
    delete entry.inIndex;
    if (!unsupported && !keptReason) delete entry.reason;
    entries.push(entry);
    if (++i % 50 === 0) console.log(`  ${i} companies read`);
  }

  // The featured 25 stay in the universe even if one leaves the index.
  for (const ticker of DEMO_TICKERS) {
    if (!entries.some((e) => e.ticker === ticker)) {
      const before = kept.get(ticker);
      if (before) entries.push({ ...before, featured: true, inIndex: false });
      problems.push(`${ticker}: featured but not in the index; kept`);
    }
  }

  const today = session;
  const manifest: Manifest = {
    description: `Members of the S&P 500 index as listed on ${today}`,
    asOf: today,
    source: "Wikipedia, List of S&P 500 companies (constituents table), each row checked against the SEC's ticker list",
    entries,
  };
  await writeManifest(manifest);

  const counts = countByState(manifest);
  console.log(`\n${entries.length} companies from ${rows.length} listings: ${JSON.stringify(counts)}`);
  const classes = entries.filter((e) => e.otherClasses);
  console.log(`share classes folded: ${classes.map((e) => `${e.ticker} (+${e.otherClasses!.join(", ")})`).join("; ") || "none"}`);
  console.log(`\n${problems.length} problems:`);
  for (const line of problems) console.log(`  ${line}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  refreshMembers().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
