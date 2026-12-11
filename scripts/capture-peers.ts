/**
 * Saves the figures of every starting peer that is not one of the 25 saved
 * companies into src/data/demo/peers.json, so each saved company opens with a
 * full peer set and no keys. Only what the comparables read is kept: the last
 * twelve months, the latest balance sheet, and the filing behind each figure.
 *
 *   npm run demo:peers            every outside peer
 *   npm run demo:peers -- THC UHS  only these
 *
 * Needs SEC_CONTACT_EMAIL in .env.local. A price already saved for a peer is
 * kept; prices are added by `npm run demo:quotes`.
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials } from "../src/data/model";
import { KIND_LABEL } from "../src/data/kinds";
import { kindOf, SAVED_TICKERS } from "../src/data/universe";
import type { SavedPeers } from "../src/data/providers/demo";
import { EdgarClient } from "../src/data/providers/edgar/client";
import { EdgarProvider } from "../src/data/providers/edgar/provider";
import { filedPeerFigures, outsidePeers } from "../src/workspace/peers";
import { peerSources } from "../src/workspace/peerSources";
import { periodLabel } from "../src/workspace/tables/statements";

const PATH = fileURLToPath(new URL("../src/data/demo/peers.json", import.meta.url));

/**
 * Why a company cannot be saved as an outside peer, or null: a bank, insurer, REIT or sum-of-the-parts company is
 * never an operating company's peer, whether the app has methods for its kind or not (the peer route says the same).
 */
export function notAPeer(identity: { ticker: string; cik?: string | null; sic?: string | null }): string | null {
  const kind = kindOf(identity);
  return kind === "operating" ? null : KIND_LABEL[kind];
}

const billions = (value: number | null): string => (value === null ? "    n/a" : (value / 1e9).toFixed(1).padStart(7));

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL in .env.local first.");

  let saved: SavedPeers = { savedOn: "", peers: {} };
  try {
    saved = JSON.parse(await readFile(PATH, "utf8")) as SavedPeers;
  } catch {
    // Nothing saved yet.
  }

  const requested = process.argv.slice(2).map((arg) => arg.toUpperCase());
  const tickers = requested.length > 0 ? requested : outsidePeers(SAVED_TICKERS);
  const provider = new EdgarProvider(new EdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR }));
  const failed: string[] = [];

  console.log("ticker  period          revenue  EBITDA  net inc  shares(m)  name");
  for (const ticker of tickers) {
    try {
      const company = await provider.getFinancials(ticker);
      const industry = notAPeer(company.identity);
      if (industry) throw new Error(`${company.identity.name} is ${industry}. Its multiples are not comparable with an operating company's.`);
      const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
      const price = saved.peers[ticker]?.quote?.price ?? null;
      const figures = {
        ...filedPeerFigures(toHistoricalFinancials(company), company.identity.name, income ? periodLabel(income) : "Latest", price),
        ticker: company.identity.ticker,
        sources: peerSources(company, undefined, price),
      };
      saved.peers[ticker] = { figures, quote: saved.peers[ticker]?.quote ?? null };
      console.log(
        [
          ticker.padEnd(6),
          figures.period.padEnd(14),
          billions(figures.revenue),
          billions(figures.ebitda),
          billions(figures.netIncome),
          (figures.dilutedShares === null ? "n/a" : (figures.dilutedShares / 1e6).toFixed(0)).padStart(9),
          ` ${figures.name}`,
        ].join("  "),
      );
    } catch (error) {
      failed.push(ticker);
      console.log(`${ticker.padEnd(6)}  FAILED: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  saved.savedOn = new Date().toISOString().slice(0, 10);
  const ordered = Object.fromEntries(Object.entries(saved.peers).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(PATH, `${JSON.stringify({ savedOn: saved.savedOn, peers: ordered })}\n`);
  console.log(`\n${Object.keys(ordered).length} peers saved${failed.length ? `; failed: ${failed.join(", ")}` : ""}.`);
}

// Run when called as a script; importing it (to test the reader) does nothing.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
