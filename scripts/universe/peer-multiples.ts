/**
 * Every saved company's and saved outside peer's figures for the comparables, at its saved price, with the LTM
 * multiples they give: written to src/data/reference/peer-multiples.json and read on the server, so a company's
 * comparables are in the first page it serves instead of arriving one peer at a time from the browser.
 *
 *   npx tsx --conditions=react-server scripts/universe/peer-multiples.ts
 *
 * Reads only the saved snapshots (src/data/demo) and saved peers (src/data/demo/peers.json); no network. Built with
 * the same function the peer route serves (filedPeerFigures), so the figures in the first paint are the ones the
 * route returns. A nightly job that refreshes prices reruns it after scripts/universe/prices.ts. A saved company also
 * carries its P/B and dividend yield, which a kind's comparables read when it is among their peers (kinds/load.ts).
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials, type CompanyFinancials } from "../../src/data/model";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import type { SeededPeer } from "../../src/data/reference/peerMultiples";
import { claimsAhead, filedPeerFigures, marketValue, operatingBookAndYield } from "../../src/workspace/peers";
import { basisIssue, hasSeparatedPerimeter } from "../../src/data/universe/eligibility";
import { periodLabel } from "../../src/workspace/tables/statements";
import { DEMO_DIR } from "./manifest";
import { specFor } from "../../src/workspace/kinds";
import type { KindBenchmarkFigures, KindPeerFigures } from "../../src/workspace/kinds/types";
import { carriedFrom, filingHold, holdNote, outsidePeerFlag, type FilingRegister } from "../../src/data/universe/filingHolds";
import savedRegister from "../../src/data/universe/pending-filings.json";

/** A single date on the landing page is truthful only for a uniform set of closes. */
export const commonPriceDate = (dates: readonly string[]): string | null =>
  new Set(dates).size === 1 ? dates[0]! : null;

const KIND_OUT = fileURLToPath(new URL("../../src/data/reference/kind-peer-figures.json", import.meta.url));

const OUT = fileURLToPath(new URL("../../src/data/reference/peer-multiples.json", import.meta.url));
const round = (x: number | null, d: number): number | null => (x === null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

/** EV ÷ EBITDA, EV ÷ revenue and P/E at the saved price, for reading the file; the app recomputes them from the figures. */
function multiples(peer: Omit<SeededPeer, "multiples">): SeededPeer["multiples"] {
  const equity = marketValue(peer, peer.price);
  const claims = claimsAhead(peer, true);
  const ev = equity !== null && claims !== null ? equity + claims : null;
  const ratio = (top: number | null, bottom: number | null): number | null => (top !== null && bottom !== null && bottom > 0 ? round(top / bottom, 2) : null);
  return { evEbitda: ratio(ev, peer.ebitda), evRevenue: ratio(ev, peer.revenue), priceEarnings: ratio(equity, peer.netIncome) };
}

/** The peer seed and the API both carry the entire dated entry while its share basis is under review. */
export function outsideSeed(ticker: string, entry: SavedPeers["peers"][string], session: string): SeededPeer {
  const peer = { ...entry.figures, ticker, price: entry.quote?.price ?? null, priceSource: entry.quote?.source ?? null, priceAsOf: entry.quote?.asOf ?? null };
  delete (peer as { sources?: unknown }).sources;
  return { ...peer, ...outsidePeerFlag(peer.priceAsOf, session), multiples: multiples(peer) };
}

/** Rounded companion values for the saved peer artifact only. */
export function bookAndYield(company: CompanyFinancials, price: number | null) {
  const { priceToBook, dividendYield } = operatingBookAndYield(company, price);
  return { priceToBook: round(priceToBook, 2), dividendYield: round(dividendYield, 4) };
}

/** The benchmark companies' kind figures from this run, in the shape the loader hands a spec (kinds/load.ts benchmarkFigures). */
function benchmarkFiguresOf(tickers: readonly string[], kindFigures: Record<string, KindPeerFigures>): Record<string, KindBenchmarkFigures> {
  const out: Record<string, KindBenchmarkFigures> = {};
  for (const ticker of tickers.map((t) => t.toUpperCase())) {
    const kind = kindFigures[ticker];
    if (!kind) continue;
    const from = Object.fromEntries(Object.keys(kind.figures).map((id) => [id, { file: "kind-peer-figures.json" as const, priceAsOf: kind.priceAsOf }]));
    out[ticker] = { ticker, figures: { ...kind.figures }, priceAsOf: kind.priceAsOf, from };
  }
  return out;
}

/**
 * The company file each saved company is a peer on: its own (src/data/demo), or for an issuer the release carries
 * (scripts/refresh/carried.ts) the one its last good release published, with that release's date and the flag every
 * surface shows. A carried issuer is a peer exactly as it was last published, never this week's close on old statements;
 * only its figures are dated apart from the common price date.
 */
export function peerSnapshots(register: FilingRegister, store: { issuers: Record<string, { company: string }> }) {
  return async (file: string): Promise<{ snapshot: CompanySnapshot; carried?: { carriedAsOf: string; carried: string } }> => {
    const ticker = file.slice(0, -".json".length);
    const hold = filingHold(ticker, register);
    const from = carriedFrom(hold);
    if (!from) return { snapshot: JSON.parse(await readFile(`${DEMO_DIR}${file}`, "utf8")) as CompanySnapshot };
    const entry = store.issuers[ticker];
    if (!entry) throw Error(ticker + " is carried without its published company file");
    const snapshot = JSON.parse(entry.company) as CompanySnapshot;
    if (snapshot.quote?.asOf !== from.asOf || snapshot.financials.identity.ticker !== ticker) throw Error(ticker + " carried quote is not its release's");
    return { snapshot, carried: { carriedAsOf: from.asOf, carried: holdNote(hold!, register.asOf) } };
  };
}

/** An operating company's saved peer figures at its saved price, as the peer route serves them (with its multiples). */
export function operatingPeer(snapshot: CompanySnapshot, carried?: { carriedAsOf: string; carried: string }): SeededPeer {
  const company = snapshot.financials;
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  const price = snapshot.quote?.price ?? null;
  const figures = filedPeerFigures(toHistoricalFinancials(company), company.identity.name, income ? periodLabel(income) : "Latest", price);
  const peer = { ...figures, ticker: company.identity.ticker, price, priceSource: snapshot.quote?.source ?? null, priceAsOf: snapshot.quote?.asOf ?? null };
  const exclusion = basisIssue(company, snapshot.quote?.asOf);
  const separatedBasis = hasSeparatedPerimeter(company);
  return {
    ...peer,
    ...carried,
    ...(exclusion ? { exclusion } : {}),
    ...(separatedBasis ? { separatedBasis: true as const } : {}),
    multiples: { ...multiples(peer), ...bookAndYield(company, price) },
  };
}

/** A kind company's saved figures at its saved price, by its kind's spec (benchmarked on `benchmarks` where it has them). */
function kindEntry(snapshot: CompanySnapshot, spec: ReturnType<typeof specFor>, carried?: { carriedAsOf: string; carried: string },
  benchmarks?: Record<string, KindBenchmarkFigures>): KindPeerFigures {
  const company = snapshot.financials;
  const price = snapshot.quote?.price ?? null;
  return {
    ticker: company.identity.ticker,
    name: company.identity.name,
    kind: company.kind!,
    price,
    priceAsOf: snapshot.quote?.asOf ?? null,
    ...carried,
    figures: benchmarks ? spec.peerFigures(company, price, benchmarks) : spec.peerFigures(company, price),
  };
}

/**
 * Two roles, two maps. `companies`: every saved company's own figures, from its own company file at this week's close,
 * which its own model, the Terminal enrichment and the reconciliation read (savedMultiples). `carried`: for an issuer the
 * release carries (scripts/refresh/carried.ts), the figures other companies use it on as a peer (seededPeers,
 * peerMultiples), from the company file its last good release published, dated and flagged. A carried issuer is never a
 * peer at this week's close on old statements, and its own unpublished model never reads its carried figures beside this
 * week's close (review round 2: the reconciliation had rejected SYY's diluted shares). Written only when an issuer is
 * carried, so a release that carries none writes the files exactly as before.
 */
async function main(): Promise<void> {
  const companies: Record<string, SeededPeer> = {};
  const kindFigures: Record<string, KindPeerFigures> = {};
  const carriedCompanies: Record<string, SeededPeer> = {};
  const carriedKind: Record<string, KindPeerFigures> = {};
  // A spec benchmarked on other saved companies (the parts kind on the life insurers) runs after them, on their figures from this run.
  const benchmarked: { snapshot: CompanySnapshot; spec: ReturnType<typeof specFor>; carried?: { snapshot: CompanySnapshot; carriedAsOf: string; carried: string } }[] = [];
  const files = (await readdir(DEMO_DIR)).filter((file) => /^[A-Z][A-Z0-9.-]*\.json$/.test(file));
  const register = savedRegister as FilingRegister;
  const store = JSON.parse(await readFile(fileURLToPath(new URL("../../src/data/universe/carried.json", import.meta.url)), "utf8"));
  const read = peerSnapshots(register, store);
  for (const file of files) {
    const asPeer = await read(file);
    const snapshot = asPeer.carried ? JSON.parse(await readFile(`${DEMO_DIR}${file}`, "utf8")) as CompanySnapshot : asPeer.snapshot;
    const carried = asPeer.carried ? { snapshot: asPeer.snapshot, ...asPeer.carried } : undefined;
    const company = snapshot.financials;
    // A bank, insurer, REIT or sum-of-the-parts company has its own figures, by its kind's spec, in their own file.
    if (company.kind && company.kind !== "operating") {
      const spec = specFor(company.kind);
      if (spec.built && spec.benchmarkTickers?.length) benchmarked.push({ snapshot, spec, carried });
      else if (spec.built) {
        kindFigures[company.identity.ticker] = kindEntry(snapshot, spec);
        if (carried) carriedKind[company.identity.ticker] = kindEntry(carried.snapshot, spec, { carriedAsOf: carried.carriedAsOf, carried: carried.carried });
      }
      continue;
    }
    companies[company.identity.ticker] = operatingPeer(snapshot);
    if (carried) carriedCompanies[company.identity.ticker] = operatingPeer(carried.snapshot, { carriedAsOf: carried.carriedAsOf, carried: carried.carried });
  }
  // Match the page's published benchmarks. A carried parts company keeps its original
  // peer figures intact, including the insurer multiple used by that release.
  const peerKind = { ...kindFigures, ...carriedKind };
  for (const { snapshot, spec, carried } of benchmarked) {
    const ticker = snapshot.financials.identity.ticker;
    kindFigures[ticker] = kindEntry(snapshot, spec, undefined, benchmarkFiguresOf(spec.benchmarkTickers ?? [], peerKind));
    if (carried) {
      const { financials, quote } = carried.snapshot;
      const figures = store.issuers[ticker].partsFigures;
      if (!figures) throw Error(ticker + " missing published parts peer figures");
      carriedKind[ticker] = { ticker, name: financials.identity.name, kind: financials.kind!, price: quote!.price,
        priceAsOf: carried.carriedAsOf, carriedAsOf: carried.carriedAsOf, carried: carried.carried, figures };
    }
  }
  const saved = JSON.parse(await readFile(`${DEMO_DIR}peers.json`, "utf8")) as SavedPeers;
  for (const [ticker, entry] of Object.entries(saved.peers)) {
    if (companies[ticker]) continue;
    companies[ticker] = outsideSeed(ticker, entry, saved.savedOn);
  }
  const kindDates = Object.values(kindFigures).map((peer) => peer.priceAsOf).filter((date): date is string => Boolean(date)).sort();
  const current = Object.values(companies).filter(peer => !peer.carriedAsOf);
  const dates = current.map((peer) => peer.priceAsOf).filter((date): date is string => Boolean(date)).sort();
  // Bind both files to one economic date, independent of the clock on a retry.
  const written = commonPriceDate([...dates, ...kindDates]);
  if (!written || dates.length !== current.length || written !== saved.savedOn || kindDates.length !== Object.keys(kindFigures).length)
    throw Error("Missing or mixed peer price dates");
  // A carried issuer keeps its release's date, earlier than every other close.
  for (const peer of [...Object.values(carriedCompanies), ...Object.values(carriedKind)])
    if (!peer.carriedAsOf || !(peer.priceAsOf === peer.carriedAsOf && peer.carriedAsOf < written)) throw Error(peer.ticker + " carried price date");
  const sorted = <T,>(map: Record<string, T>) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
  const carriedPart = <T,>(map: Record<string, T>) => (Object.keys(map).length ? { carried: sorted(map) } : {});
  await writeFile(
    OUT,
    `${JSON.stringify({ description: "Each saved company's and saved peer's comparables figures at its saved price, in dollars, with its LTM multiples.", priceDate: commonPriceDate([...dates, ...kindDates]), written, companies: sorted(companies), ...carriedPart(carriedCompanies) })}\n`,
  );
  await writeFile(
    KIND_OUT,
    `${JSON.stringify({ description: "Each saved bank's, insurer's, REIT's and sum-of-the-parts company's comparables figures at its saved price (scripts/universe/peer-multiples.ts).", priceDate: commonPriceDate(kindDates), written, companies: sorted(kindFigures), ...carriedPart(carriedKind) })}\n`,
  );
  const carriedCount = Object.keys(carriedCompanies).length + Object.keys(carriedKind).length;
  console.log(`${Object.keys(companies).length} companies and peers written; ${Object.keys(kindFigures).length} of other kinds` + (carriedCount ? `; ${carriedCount} carried as peers` : ""));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exit(1);
  });
}
