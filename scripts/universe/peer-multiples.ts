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
import { claimsAhead, filedPeerFigures, marketValue } from "../../src/workspace/peers";
import { basisIssue } from "../../src/data/universe/eligibility";
import { periodLabel } from "../../src/workspace/tables/statements";
import { DEMO_DIR } from "./manifest";
import { specFor } from "../../src/workspace/kinds";
import type { KindBenchmarkFigures, KindPeerFigures } from "../../src/workspace/kinds/types";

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

/**
 * A saved operating company's price to book and dividend yield at a price, for a bank's, insurer's or other kind's
 * comparables that list it as a peer (an asset manager among an insurer's peers): book is the latest balance sheet's
 * shareholders' equity less preferred stock, per share outstanding; the yield is the last twelve months' dividends paid
 * over the market value of the shares outstanding. Null where a figure is missing or book is not positive.
 */
export function bookAndYield(company: CompanyFinancials, price: number | null): { priceToBook: number | null; dividendYield: number | null } {
  const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1) ?? null;
  const cash = company.ltm.cashFlowStatement ?? company.annual.cashFlowStatements.at(-1) ?? null;
  const shares = sheet?.sharesOutstanding?.value ?? null;
  const equity = sheet?.totalStockholdersEquity?.value ?? null;
  const common = equity !== null ? equity - (sheet?.preferredStock?.value ?? 0) : null;
  const value = price !== null && price > 0 && shares !== null && shares > 0 ? price * shares : null;
  const dividends = cash?.dividendsPaid?.value ?? null;
  return {
    priceToBook: value !== null && common !== null && common > 0 ? round(value / common, 2) : null,
    dividendYield: value !== null && dividends !== null ? round(Math.abs(dividends) / value, 4) : null,
  };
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

async function main(): Promise<void> {
  const companies: Record<string, SeededPeer> = {};
  const kindFigures: Record<string, KindPeerFigures> = {};
  // A spec benchmarked on other saved companies (the parts kind on the life insurers) runs after them, on their figures from this run.
  const benchmarked: { snapshot: CompanySnapshot; spec: ReturnType<typeof specFor> }[] = [];
  const files = (await readdir(DEMO_DIR)).filter((file) => /^[A-Z][A-Z0-9.-]*\.json$/.test(file));
  for (const file of files) {
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${file}`, "utf8")) as CompanySnapshot;
    const company = snapshot.financials;
    // A bank, insurer, REIT or sum-of-the-parts company has its own figures, by its kind's spec, in their own file.
    if (company.kind && company.kind !== "operating") {
      const spec = specFor(company.kind);
      if (spec.built && spec.benchmarkTickers?.length) benchmarked.push({ snapshot, spec });
      else if (spec.built) {
        const price = snapshot.quote?.price ?? null;
        kindFigures[company.identity.ticker] = {
          ticker: company.identity.ticker,
          name: company.identity.name,
          kind: company.kind,
          price,
          priceAsOf: snapshot.quote?.asOf ?? null,
          figures: spec.peerFigures(company, price),
        };
      }
      continue;
    }
    const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
    const price = snapshot.quote?.price ?? null;
    const figures = filedPeerFigures(toHistoricalFinancials(company), company.identity.name, income ? periodLabel(income) : "Latest", price);
    const peer = { ...figures, ticker: company.identity.ticker, price, priceSource: snapshot.quote?.source ?? null, priceAsOf: snapshot.quote?.asOf ?? null };
    const exclusion = basisIssue(company, snapshot.quote?.asOf);
    companies[peer.ticker] = { ...peer, ...(exclusion ? { exclusion } : {}), multiples: { ...multiples(peer), ...bookAndYield(company, price) } };
  }
  for (const { snapshot, spec } of benchmarked) {
    const company = snapshot.financials;
    const price = snapshot.quote?.price ?? null;
    const benchmarks = benchmarkFiguresOf(spec.benchmarkTickers ?? [], kindFigures);
    kindFigures[company.identity.ticker] = {
      ticker: company.identity.ticker,
      name: company.identity.name,
      kind: company.kind!,
      price,
      priceAsOf: snapshot.quote?.asOf ?? null,
      figures: spec.peerFigures(company, price, benchmarks),
    };
  }
  const saved = JSON.parse(await readFile(`${DEMO_DIR}peers.json`, "utf8")) as SavedPeers;
  for (const [ticker, entry] of Object.entries(saved.peers)) {
    if (companies[ticker]) continue;
    const peer = { ...entry.figures, ticker, price: entry.quote?.price ?? null, priceSource: entry.quote?.source ?? null, priceAsOf: entry.quote?.asOf ?? null };
    delete (peer as { sources?: unknown }).sources;
    companies[ticker] = { ...peer, multiples: multiples(peer) };
  }
  const kindDates = Object.values(kindFigures).map((peer) => peer.priceAsOf).filter((date): date is string => Boolean(date)).sort();
  const dates = Object.values(companies).map((peer) => peer.priceAsOf).filter((date): date is string => Boolean(date)).sort();
  await writeFile(
    OUT,
    `${JSON.stringify({ description: "Each saved company's and saved peer's comparables figures at its saved price, in dollars, with its LTM multiples.", priceDate: commonPriceDate([...dates, ...kindDates]), written: new Date().toISOString().slice(0, 10), companies: Object.fromEntries(Object.entries(companies).sort(([a], [b]) => a.localeCompare(b))) })}\n`,
  );
  await writeFile(
    KIND_OUT,
    `${JSON.stringify({ description: "Each saved bank's, insurer's, REIT's and sum-of-the-parts company's comparables figures at its saved price (scripts/universe/peer-multiples.ts).", priceDate: commonPriceDate(kindDates), written: new Date().toISOString().slice(0, 10), companies: Object.fromEntries(Object.entries(kindFigures).sort(([a], [b]) => a.localeCompare(b))) })}\n`,
  );
  console.log(`${Object.keys(companies).length} companies and peers written; ${Object.keys(kindFigures).length} of other kinds`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exit(1);
  });
}
