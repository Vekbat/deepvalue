/**
 * Every saved company's and saved outside peer's figures for the comparables, at its saved price, with the LTM
 * multiples they give: written to src/data/reference/peer-multiples.json and read on the server, so a company's
 * comparables are in the first page it serves instead of arriving one peer at a time from the browser.
 *
 *   npx tsx --conditions=react-server scripts/universe/peer-multiples.ts
 *
 * Reads only the saved snapshots (src/data/demo) and saved peers (src/data/demo/peers.json); no network. Built with
 * the same function the peer route serves (filedPeerFigures), so the figures in the first paint are the ones the
 * route returns. A nightly job that refreshes prices reruns it after scripts/universe/prices.ts.
 */

import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials } from "../../src/data/model";
import type { CompanySnapshot, SavedPeers } from "../../src/data/providers/demo";
import type { SeededPeer } from "../../src/data/reference/peerMultiples";
import { claimsAhead, filedPeerFigures, marketValue } from "../../src/workspace/peers";
import { periodLabel } from "../../src/workspace/tables/statements";
import { DEMO_DIR } from "./manifest";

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

async function main(): Promise<void> {
  const companies: Record<string, SeededPeer> = {};
  const files = (await readdir(DEMO_DIR)).filter((file) => /^[A-Z][A-Z0-9.-]*\.json$/.test(file));
  for (const file of files) {
    const snapshot = JSON.parse(await readFile(`${DEMO_DIR}${file}`, "utf8")) as CompanySnapshot;
    const company = snapshot.financials;
    const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
    const price = snapshot.quote?.price ?? null;
    const figures = filedPeerFigures(toHistoricalFinancials(company), company.identity.name, income ? periodLabel(income) : "Latest", price);
    const peer = { ...figures, ticker: company.identity.ticker, price, priceSource: snapshot.quote?.source ?? null, priceAsOf: snapshot.quote?.asOf ?? null };
    companies[peer.ticker] = { ...peer, multiples: multiples(peer) };
  }
  const saved = JSON.parse(await readFile(`${DEMO_DIR}peers.json`, "utf8")) as SavedPeers;
  for (const [ticker, entry] of Object.entries(saved.peers)) {
    if (companies[ticker]) continue;
    const peer = { ...entry.figures, ticker, price: entry.quote?.price ?? null, priceSource: entry.quote?.source ?? null, priceAsOf: entry.quote?.asOf ?? null };
    delete (peer as { sources?: unknown }).sources;
    companies[ticker] = { ...peer, multiples: multiples(peer) };
  }
  const dates = Object.values(companies).map((peer) => peer.priceAsOf).filter((date): date is string => Boolean(date)).sort();
  await writeFile(
    OUT,
    `${JSON.stringify({ description: "Each saved company's and saved peer's comparables figures at its saved price, in dollars, with its LTM multiples.", priceDate: dates.at(-1) ?? null, written: new Date().toISOString().slice(0, 10), companies: Object.fromEntries(Object.entries(companies).sort(([a], [b]) => a.localeCompare(b))) })}\n`,
  );
  console.log(`${Object.keys(companies).length} companies and peers written`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack : error);
    process.exit(1);
  });
}
