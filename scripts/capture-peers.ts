/**
 * Saves the figures of every starting peer that is not one of the 25 saved
 * companies into src/data/demo/peers.json, so each saved company opens with a
 * full peer set and no keys. Only what the comparables read is kept: the last
 * twelve months, the latest balance sheet, and the filing behind each figure.
 *
 *   npm run demo:peers            every outside peer
 *   npm run demo:peers -- THC UHS  only these
 *
 * Needs SEC_CONTACT_EMAIL in .env.local.
 *
 * THE PRICE-DEPENDENT FIGURES. Some of a peer's figures depend on its share price: the options' treasury-method
 * dilution (shares) and the noncontrolling interests' value (claims, capitalised at the company's own P/E). They are
 * worked out here, from the peer's saved close, with the same function an in-index peer's figures are
 * (filedPeerFigures), and saved with it. A peer with no saved close is not captured: an unpriced capture saved before
 * its close arrives (the 23 peers captured on Dec 8, 2026) leaves its options out of the share count and its minorities
 * at book for good, as a later close does not re-derive them. Save the close first (`npm run universe:prices`, after
 * adding the ticker to peers.json with a null quote), or `--date YYYY-MM-DD` here, which saves that day's close
 * with the figures; a changed close is applied by capturing again, which re-derives from the cached filings.
 *
 *   npm run demo:peers -- --date 2026-12-08 NXT     a peer not saved before, at that day's close
 */
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials, type CompanyFinancials } from "../src/data/model";
import { KIND_LABEL } from "../src/data/kinds";
import { kindOf, SAVED_TICKERS } from "../src/data/universe";
import type { SavedPeers } from "../src/data/providers/demo";
import { EdgarClient } from "../src/data/providers/edgar/client";
import { EdgarProvider } from "../src/data/providers/edgar/provider";
import type { PeerFigures } from "../src/workspace/peers";
import { filedPeerFigures, outsidePeers } from "../src/workspace/peers";
import { peerSources } from "../src/workspace/peerSources";
import { periodLabel } from "../src/workspace/tables/statements";
import { closeOn } from "./universe/prices";

/** A peer's saved entry from its filings at its close: the figures, with the share count and claims that depend on the price. */
export function peerEntryAt(company: CompanyFinancials, price: number): PeerFigures {
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  return {
    ...filedPeerFigures(toHistoricalFinancials(company), company.identity.name, income ? periodLabel(income) : "Latest", price),
    ticker: company.identity.ticker,
    sources: peerSources(company, undefined, price),
  };
}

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

  const args = process.argv.slice(2);
  const dateAt = args.indexOf("--date");
  const closeDate = dateAt >= 0 ? args[dateAt + 1] : undefined;
  const requested = args.filter((a, i) => !a.startsWith("--") && i !== dateAt + 1).map((arg) => arg.toUpperCase());
  const tickers = requested.length > 0 ? requested : outsidePeers(SAVED_TICKERS);
  const provider = new EdgarProvider(new EdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR }));
  const failed: string[] = [];

  console.log("ticker  period          revenue  EBITDA  net inc  shares(m)  name");
  for (const ticker of tickers) {
    try {
      const company = await provider.getFinancials(ticker);
      const industry = notAPeer(company.identity);
      if (industry) throw new Error(`${company.identity.name} is ${industry}. Its multiples are not comparable with an operating company's.`);
      // The close the figures are valued at is saved with them, atomically: the saved one, or for a peer saved before
      // it had one, the close of --date.
      let quote = saved.peers[ticker]?.quote ?? null;
      if (quote === null) {
        if (!closeDate) throw new Error("no saved close to value its options and minorities at: give --date YYYY-MM-DD, the close to save with it");
        quote = await closeOn(ticker, closeDate);
        if (quote === null) throw new Error(`no close for ${closeDate}`);
      }
      const figures = peerEntryAt(company, quote.price);
      saved.peers[ticker] = { figures, quote };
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
