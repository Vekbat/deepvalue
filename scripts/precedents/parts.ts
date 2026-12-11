/**
 * Builds the precedent deals of the parts kind (asset managers) in src/data/precedents/kinds/parts.json from SEC
 * filings alone.
 *
 * Each candidate below is an asset or wealth manager bought from 2015 on, proposed from EDGAR full-text search
 * ("EV / AUM", "transaction pricing multiples", "percentage of AUM", "fee-related earnings" with "merger consideration"
 * in a DEFM14A), and its quotes were read from the target's own merger proxy. For each one the script:
 *   1. confirms with EDGAR full-text search that the filing is the target's own merger proxy (form, filer and date);
 *   2. fetches the filing and keeps the deal only if every quoted passage is in its text word for word: the price per
 *      share, the equity value the adviser used, the announcement, and each multiple in the adviser's words, with the
 *      words that say which earnings or assets the multiple is on;
 *   3. checks that each quote states the figure recorded for it (a percentage, a multiple, a dollar amount).
 * A candidate that fails any step is dropped and reported. Most fairness opinions give only reference ranges
 * (comparable companies, precedent transactions, discounted cash flow), and those are not the deal's own multiple, so a
 * deal is kept only where the target's adviser states the deal's own. Multiples: the enterprise value as a share of
 * assets under management (a fraction, 0.016 for 1.6%), enterprise value to EBITDA (with the earnings basis, trailing
 * or forward), and price to earnings (with its basis). No deal is stated on fee-related earnings by a target's adviser.
 *
 * Conglomerates (Berkshire Hathaway) have no deals: see CONGLOMERATE_NOTE.
 *
 *   lockf <lock> env EDGAR_CACHE_DIR=<dir> npx tsx --env-file=<.env.local> scripts/precedents/parts.ts [--findings FILE]
 *
 * Needs SEC_CONTACT_EMAIL; every request goes through EdgarClient (its pacing, user agent and disk cache).
 */
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { KindDeal, KindDealQuote } from "../../src/data/precedents/kinds/types";
import { EdgarClient } from "../../src/data/providers/edgar/client";
import { isTransportError, mayWrite, savedDeals, type BuildDeps } from "./guard";
import { basisOf, reitFilingText, statedFigures, type Basis } from "./reit";

const PATH = fileURLToPath(new URL("../../src/data/precedents/kinds/parts.json", import.meta.url));
/** Filings do not change: a cached copy is used for as long as it is kept. */
const FOREVER = 3650 * 86_400_000;

export type PartsMetric = "percentOfAum" | "evEbitda" | "priceEarnings";
export const PARTS_METRICS: PartsMetric[] = ["percentOfAum", "evEbitda", "priceEarnings"];

export interface PartsMultiple {
  metric: PartsMetric;
  value: number;
  /** The adviser's words that state the figure. */
  words: string;
  /** For the earnings multiples: whether the earnings are trailing or forward. */
  basis?: Basis;
  /** Words elsewhere in the same analysis that say what the figure is on (a table's heading, a footnote). */
  context?: string;
}

export interface PartsCandidate {
  target: string;
  targetTicker: string;
  acquirer: string;
  announced: string;
  /** The words in the filing that say when the deal was announced. */
  announcedWords: string;
  filing: KindDeal["filing"];
  /** Whose analysis the multiples are (the target's adviser unless said otherwise). */
  adviser: string;
  price: { perShare: number; words: string };
  /** The equity value the adviser used, in dollars, and its words. */
  equity: { value: number; words: string };
  multiples: PartsMultiple[];
  note: string;
}

const url = (cik: string, accession: string, file: string): string => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/${file}`;
const proxy = (cik: string, accession: string, filed: string, file: string, form = "DEFM14A"): KindDeal["filing"] => ({
  cik: cik.padStart(10, "0"),
  accession,
  form,
  filed,
  url: url(cik, accession, file),
});

// Newest first. Every quote is copied from the filing's text as `reitFilingText` renders it.
export const CANDIDATES: PartsCandidate[] = [
  {
    target: "Financial Engines",
    targetTicker: "FNGN",
    acquirer: "Hellman & Friedman",
    announced: "2018-04-30",
    announcedWords: "On the morning of April 30, 2018, the Company and Hellman & Friedman publicly announced their entry into the merger agreement via a joint press release",
    filing: proxy("1430592", "0001193125-18-184241", "2018-06-05", "d587873ddefm14a.htm"),
    adviser: "Sandler O'Neill (Financial Engines' adviser)",
    price: { perShare: 45, words: "will be converted into the right to receive $45.00 per share in cash" },
    equity: { value: 3.018e9, words: "Sandler O'Neill calculated a transaction value of approximately $3,018 million" },
    multiples: [
      {
        metric: "percentOfAum",
        value: 0.016,
        words: "EV / AUM 1.6 % 1.6 % 1.5 % 2.3 % 1.1 % 5.7 % (1) Reflects $45.00 per share merger consideration.",
        context:
          "Asset Management Precedent Transactions Parent / Financial Engines (1),(2) Parent / Financial Engines Pro Forma (1),(3) Median Asset Management Precedent Transactions Mean Asset Management Precedent Transactions Low Asset Management Precedent Transactions High Asset Management Precedent Transactions EV / LTM EBITDA 17.3 x 22.3 x 11.4 x 10.9 x 6.9 x 12.7 x",
      },
      {
        metric: "evEbitda",
        value: 17.3,
        basis: "ltm",
        words: "Total EV / 2017 Adjusted EBITDA 17.3 x",
        context: "Financial Engines EV / LTM EBITDA multiple reflects 2017 Adjusted EBITDA of $160.8 million as reported by Financial Engines",
      },
      {
        metric: "priceEarnings",
        value: 25.7,
        basis: "forward",
        words: "Transaction Value / 2018 Consensus Non-GAAP Adjusted Net Income (2) 25.7 x",
        context: "Sandler O'Neill calculated the following transaction pricing multiples based on the per share merger consideration",
      },
    ],
    note: "A retirement-advice and asset manager (about $169 billion of assets), not an alternative manager, so a reference for the traditional end of the business. The multiples are Sandler O'Neill's on the $45.00 cash price: enterprise value over assets under management and over 2017 adjusted EBITDA, and the transaction value over 2018 consensus non-GAAP adjusted net income.",
  },
];

/** Why no deal is listed for a conglomerate (Berkshire Hathaway): shown in the Precedents tab. */
export const CONGLOMERATE_NOTE =
  "No deal fits a conglomerate of this kind: its value is a mix of insurers, a railroad, utilities and manufacturers, each priced on its own terms, and no merger filing states a multiple for a mix like it.";

/** Candidates read and left out, with the reason (kept here so a rerun reports them). */
const RANGES_ONLY = "The advisers' analyses in the target's proxy give reference ranges (comparable companies, precedent transactions, discounted cash flow) but no multiple for the deal itself.";
export const DROPPED: { target: string; acquirer: string; filed?: string; filing?: string; reason: string }[] = [
  { target: "Janus Henderson Group", acquirer: "Trian Fund Management and General Catalyst", filed: "2026-03-11", filing: url("1274173", "0001104659-26-026145", "tm2534023-15_defm14a.htm"), reason: `Goldman Sachs gives a precedent range of 6.9x to 12.1x EV/LTM adjusted EBITDA. ${RANGES_ONLY}` },
  { target: "Bridge Investment Group", acquirer: "Apollo Global Management", filed: "2025-05-14", filing: url("1854401", "0001193125-25-119880", "d813030ddefm14a.htm"), reason: `The multiples in J.P. Morgan's and Lazard's tables are the peers' and Bridge's own at its trading price, not at the merger price. ${RANGES_ONLY}` },
  { target: "Envestnet", acquirer: "Bain Capital", filed: "2024-08-23", filing: url("1337619", "0001193125-24-206267", "d863018ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Sculptor Capital Management", acquirer: "Rithm Capital", filed: "2023-10-12", filing: url("1403256", "0001140361-23-047968", "ny20009939x12_defm14a.htm"), reason: `PJT Partners and J.P. Morgan give price to distributable earnings ranges (6.5x to 8.5x, 8.5x to 10.5x, 5.1x to 10.6x). ${RANGES_ONLY}` },
  { target: "Avantax", acquirer: "Cetera", filed: "2023-10-16", filing: url("1068875", "0001193125-23-256964", "d244114ddefm14a.htm"), reason: RANGES_ONLY },
  { target: "Focus Financial Partners", acquirer: "Clayton, Dubilier & Rice and Stone Point", filed: "2023-06-12", filing: url("1651052", "0001104659-23-070125", "tm2312331-6_defm14a.htm"), reason: RANGES_ONLY },
  {
    target: "Pzena Investment Management",
    acquirer: "Pzena Investment Management, LLC (management buy-in)",
    filed: "2022-09-27",
    filing: url("1399249", "0001193125-22-251938", "d333357ddefm14a.htm"),
    reason:
      "Ardea's precedent table puts the merger at 8.5x EV/EBITDA (7.7x on its treasury stock method), but its trading comparison says the implied multiples at the merger consideration are 8.5x on P/2022E EPS and 12.9x on EV/2022E EBITDA. The filing states two different EV/EBITDA multiples for the same deal, so none is kept.",
  },
  { target: "Manning & Napier", acquirer: "Callodine Group", filed: "2022-06-30", filing: url("1524223", "0001193125-22-186206", "d348299ddefm14a.htm"), reason: `PJT Partners gives precedent averages (8.1x TEV/LTM EBITDA, 13.7x P/LTM E) and ranges. ${RANGES_ONLY}` },
  { target: "Waddell & Reed Financial", acquirer: "Macquarie", filed: "2021-02-17", filing: url("1052100", "0001104659-21-024645", "tm213694-3_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Legg Mason", acquirer: "Franklin Resources", filed: "2020-04-16", filing: url("704051", "0001193125-20-109450", "d886799ddefm14a.htm"), reason: `PJT Partners and J.P. Morgan give precedent ranges of TEV/EBITDA and P/E. ${RANGES_ONLY}` },
  { target: "Eaton Vance", acquirer: "Morgan Stanley", reason: "Full-text search finds no merger proxy filed by Eaton Vance; the only filings that describe the deal are Morgan Stanley's S-4, not the target's own." },
  { target: "Oaktree Capital Group", acquirer: "Brookfield Asset Management", filed: "2019-06-20", filing: url("1403528", "0001193125-19-177644", "d59366ddefm14a.htm"), reason: `Perella Weinberg values fee-related earnings and net incentive income at selected multiples (11.5x to 15.5x terminal). ${RANGES_ONLY}` },
  { target: "Medley Management", acquirer: "Medley LLC (management buy-out)", filed: "2018-12-21", filing: url("1611110", "0001213900-18-017745", "defm14a1218_medley.htm"), reason: `Goldman Sachs applies a precedent EV/LTM EBITDA range of 6.1x to 7.8x. ${RANGES_ONLY}` },
  { target: "Fortress Investment Group", acquirer: "SoftBank Group", filed: "2017-06-07", filing: url("1380393", "0001193125-17-197197", "d346029ddefm14a.htm"), reason: `Evercore derives a precedent range of 6.0x to 10.0x EV/LTM EBITDA and price to distributable earnings by case. ${RANGES_ONLY}` },
  { target: "Fifth Street Asset Management", acquirer: "Oaktree Capital Group", filed: "2017-09-18", filing: url("1611988", "0001144204-17-048501", "v475117_defm14a.htm"), reason: RANGES_ONLY },
  { target: "Janus Capital Group", acquirer: "Henderson Group", filed: "2017-03-21", filing: url("1065865", "0001047469-17-001846", "a2231435zdefm14a.htm"), reason: `A merger in stock; the advisers' tables give market-comparable ranges of P/E and EV/EBITDA. ${RANGES_ONLY}` },
  { target: "CIFC", acquirer: "Resource America", filed: "2016-10-17", filing: url("1649709", "0001047469-16-016130", "a2229993zdefm14a.htm"), reason: RANGES_ONLY },
  { target: "Calamos Asset Management", acquirer: "Calamos family (take-private)", reason: "Full-text search finds no DEFM14A filed by Calamos, only its Schedule 13E-3, which is not a merger proxy." },
];

/** True when the quote states the recorded figure, allowing for the filing's rounding. */
export function quoteStates(metric: string, value: number, words: string): boolean {
  const figures = statedFigures(words);
  const near = (target: number, tolerance: number): boolean => figures.some((figure) => Math.abs(figure - target) <= tolerance);
  switch (metric) {
    case "percentOfAum":
      return near(value * 100, 0.005);
    case "evEbitda":
    case "priceEarnings":
      return near(value, 0.05);
    case "equityValue":
      return near(value, Math.max(1, value * 0.0005));
    default:
      return false;
  }
}

interface Hit {
  _id: string;
  _source: { ciks?: string[]; file_date?: string; form?: string };
}

/** Confirms with EDGAR full-text search that the filing is the target's own proxy, as recorded. */
async function confirmFiling(client: Pick<EdgarClient, "getJson">, candidate: PartsCandidate): Promise<void> {
  const { cik, accession, form, filed } = candidate.filing;
  const query = new URLSearchParams({ q: '"merger agreement"', ciks: cik, forms: form, dateRange: "custom", startdt: filed, enddt: filed });
  const body = await client.getJson<{ hits: { hits: Hit[] } }>(`https://efts.sec.gov/LATEST/search-index?${query}`, FOREVER);
  const hit = body.hits.hits.find((entry) => entry._id.startsWith(`${accession}:`));
  if (!hit) throw new Error(`full-text search finds no ${form} ${accession} filed by CIK ${cik} on ${filed}`);
  if (hit._source.form !== form || hit._source.file_date !== filed) throw new Error(`the filing is a ${hit._source.form} filed ${hit._source.file_date}`);
  if (!(hit._source.ciks ?? []).includes(cik)) throw new Error(`the filing is not filed by CIK ${cik}`);
}

/** The deal as the library keeps it, or the reason it fails, from the filing's text. */
export function checkCandidate(candidate: PartsCandidate, text: string): KindDeal {
  const quotes: KindDealQuote[] = [];
  const multiples: Record<string, number> = {};
  const basis: Record<string, Basis> = {};
  const has = (label: string, words: string): void => {
    if (!text.includes(words)) throw new Error(`the filing does not carry the ${label} words "${words.slice(0, 80)}"`);
  };
  const add = (metric: string, words: string): void => {
    if (!quotes.some((quote) => quote.metric === metric && quote.words === words)) quotes.push({ metric, words });
  };
  has("price", candidate.price.words);
  if (!statedFigures(candidate.price.words).some((figure) => Math.abs(figure - candidate.price.perShare) < 0.005)) throw new Error("the price words do not state the price");
  add("pricePerShare", candidate.price.words);
  has("announcement", candidate.announcedWords);
  const [, month, day, year] = /([A-Z][a-z]+) (\d{1,2}), (\d{4})/.exec(candidate.announcedWords) ?? [];
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const said = `${year}-${String(months.indexOf(month ?? "") + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (said !== candidate.announced) throw new Error(`the announcement words say ${said}, recorded as ${candidate.announced}`);
  add("announced", candidate.announcedWords);
  has("equity value", candidate.equity.words);
  if (!quoteStates("equityValue", candidate.equity.value, candidate.equity.words)) throw new Error(`the equity value words do not state ${candidate.equity.value}`);
  add("equityValue", candidate.equity.words);
  for (const multiple of candidate.multiples) {
    if (!PARTS_METRICS.includes(multiple.metric)) throw new Error(`unknown multiple ${multiple.metric}`);
    has(multiple.metric, multiple.words);
    if (!quoteStates(multiple.metric, multiple.value, multiple.words)) throw new Error(`the ${multiple.metric} words do not state ${multiple.value}`);
    if (multiple.context) has(`${multiple.metric} context`, multiple.context);
    if (multiple.metric !== "percentOfAum") {
      const stated = basisOf(`${multiple.words} ${multiple.context ?? ""}`);
      if (stated === null) throw new Error(`the ${multiple.metric} words do not say whether the earnings are trailing or forward`);
      if (multiple.basis !== stated) throw new Error(`the ${multiple.metric} words read as ${stated}, recorded as ${multiple.basis ?? "none"}`);
      basis[multiple.metric] = stated;
    }
    add(multiple.metric, multiple.words);
    if (multiple.context) add(multiple.metric, multiple.context);
    multiples[multiple.metric] = multiple.value;
  }
  if (Object.keys(multiples).length === 0) throw new Error("no multiple");
  if (candidate.announced < "2015-01-01") throw new Error("announced before 2015");
  return {
    id: `parts-${candidate.filing.cik}-${candidate.announced}`,
    kind: "parts",
    target: candidate.target,
    targetTicker: candidate.targetTicker,
    acquirer: candidate.acquirer,
    announced: candidate.announced,
    filing: candidate.filing,
    equityValue: candidate.equity.value,
    multiples,
    ...(Object.keys(basis).length > 0 ? { basis } : {}),
    quotes,
    partsFamily: "altManager",
    note: candidate.note,
  };
}

export async function main(deps: BuildDeps = {}): Promise<void> {
  let client = deps.client;
  if (!client) {
    const contactEmail = process.env.SEC_CONTACT_EMAIL;
    if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");
    client = new EdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR });
  }
  const path = deps.path ?? PATH;
  const findingsAt = process.argv.indexOf("--findings");
  const findingsPath = deps.findingsPath ?? (findingsAt > 0 ? process.argv[findingsAt + 1] : undefined);
  const transport: string[] = [];

  const deals: KindDeal[] = [];
  const dropped = DROPPED.map((entry) => ({ ...entry }));
  for (const candidate of CANDIDATES) {
    const label = `${candidate.target} / ${candidate.acquirer}`;
    try {
      await confirmFiling(client, candidate);
      const text = reitFilingText(await client.getText(candidate.filing.url, FOREVER));
      const deal = checkCandidate(candidate, text);
      deals.push(deal);
      const figure = (id: string, scale = 1, unit = "x"): string => (deal.multiples[id] === undefined ? "n/a" : `${(deal.multiples[id]! * scale).toFixed(2)}${unit}`);
      console.log(`kept  ${label.padEnd(50)} EV/AUM ${figure("percentOfAum", 100, "%").padStart(6)}  EV/EBITDA ${figure("evEbitda").padStart(7)}  P/E ${figure("priceEarnings").padStart(7)}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // The SEC not answering says nothing about the deal: stop, and write nothing (see guard.ts).
      if (isTransportError(error)) {
        transport.push(`${label}: ${reason}`);
        console.log(`fail  ${label}: ${reason}`);
        break;
      }
      dropped.push({ target: candidate.target, acquirer: candidate.acquirer, filed: candidate.filing.filed, filing: candidate.filing.url, reason });
      console.log(`drop  ${label}: ${reason}`);
    }
  }

  deals.sort((a, b) => b.announced.localeCompare(a.announced));
  if (!mayWrite({ saved: await savedDeals(path), deals, dropped, transport })) return;
  await writeFile(path, JSON.stringify(deals, null, 1) + "\n");
  console.log(`\n${deals.length} deals kept, ${dropped.length} dropped.`);
  if (findingsPath) {
    const byTarget = new Map(CANDIDATES.map((entry) => [entry.target, entry]));
    const findings = {
      builtOn: new Date().toISOString().slice(0, 10),
      method:
        "Asset and wealth manager mergers and take-privates from 2015 on, proposed from EDGAR full-text search. A deal is kept when the target's own merger proxy (DEFM14A) states the price and its financial adviser states the deal's own multiple (enterprise value to AUM, to EBITDA, or price to earnings); every quote is checked by code to be in the filing's text and to state the recorded figure, and each earnings multiple carries words that say whether its earnings are trailing or forward.",
      conglomerates: CONGLOMERATE_NOTE,
      kept: deals.map((deal) => {
        const candidate = byTarget.get(deal.target)!;
        return { ...deal, adviser: candidate.adviser, pricePerShare: candidate.price.perShare, priceWords: candidate.price.words };
      }),
      dropped,
    };
    await writeFile(findingsPath, JSON.stringify(findings, null, 1) + "\n");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
