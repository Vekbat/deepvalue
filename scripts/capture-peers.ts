import { checkIdentity } from "./refresh/filings";
/**
 * Rebuild active outside peers from eligible filings and regular closes.
 * npm run demo:peers -- --date YYYY-MM-DD [TICKERS...]
 * With no date, verify the saved session. A targeted run is investigative only.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { toHistoricalFinancials, type CompanyFinancials } from "../src/data/model";
import { KIND_LABEL } from "../src/data/kinds";
import { kindOf, SAVED_TICKERS } from "../src/data/universe";
import type { SavedPeers } from "../src/data/providers/demo";
import { RefreshEdgarClient } from "../src/data/providers/edgar/client";
import { EdgarProvider } from "../src/data/providers/edgar/provider";
import type { PeerFigures } from "../src/workspace/peers";
import { filedPeerFigures, STARTING_PEERS } from "../src/workspace/peers";
import { peerSources } from "../src/workspace/peerSources";
import { periodLabel } from "../src/workspace/tables/statements";
import { isSession, lastSession, shift } from "../src/data/reference/exchangeCalendar";
import { basisIssue } from "../src/data/universe/eligibility";
import generated from "../src/data/universe/peers.json";
import type { MarketQuote } from "../src/data/providers/types";
import type { StockSplit } from "../src/data/mapping/splits";
import { assertFilingBasis } from "./refresh/filings";
import { applyMarketSplits } from "./universe/prices";
import { filedPeriodNotInData } from "./universe/refreshLib";
import { createYahooMarketProvider, marketPrice, marketQuote, quoteHistoryRequest, usMarketSecurity, type DailyMarketProvider, type StagedMarketQuote } from "./refresh/marketData";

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

type Sets = Readonly<Record<string, { tickers: readonly string[] }>>;
const symbol = /^[A-Z][A-Z0-9.-]{0,9}$/;

/** Follow the application's curated-over-generated precedence. Neither departed subjects nor old
 * peers.json keys determine the next quote universe. */
export function requiredOutsidePeers(modeled: readonly string[], peerSets: Sets = generated): string[] {
  const inside = new Set(modeled);
  const out = new Set<string>();
  for (const subject of inside) {
    for (const ticker of (STARTING_PEERS[subject] ?? peerSets[subject])?.tickers ?? []) {
      if (!symbol.test(ticker)) throw Error("Invalid peer symbol");
      if (!inside.has(ticker)) out.add(ticker);
    }
  }
  return [...out].sort();
}

export function repricePeers(
  snapshots: Readonly<Record<string, CompanyFinancials>>,
  quotes: Readonly<Record<string, MarketQuote>>,
  actions: Readonly<Record<string, readonly StockSplit[]>>,
  session: string,
  required: readonly string[],
  sec?: readonly { ticker:string; cik_str:number }[],
  frozen: Readonly<SavedPeers["peers"]> = {},
): SavedPeers {
  const set = new Set(required);
  if (!isSession(session) || set.size !== required.length || Object.keys(snapshots).some(t => !set.has(t))) {
    throw Error("Invalid peer session, duplicate or stale outside peer");
  }
  const peers: SavedPeers["peers"] = {};
  for (const ticker of [...required].sort()) {
    const company = snapshots[ticker];
    const quote = quotes[ticker] as Partial<StagedMarketQuote> | undefined;
    const splits = actions[ticker];
    if (!symbol.test(ticker) || !company || company.identity.ticker !== ticker || company.currency !== "USD" || notAPeer(company.identity)) {
      throw Error(ticker + ": missing or incompatible outside peer statements");
    }
    checkIdentity(ticker,company.identity.cik,sec);
    const evidence = quote?.marketEvidence;
    if (!quote || quote.ticker !== ticker || quote.manual || !marketPrice(quote.price) || quote.asOf !== session || !quote.source?.trim()
      || (evidence && (evidence.currency !== "USD" || evidence.symbol !== usMarketSecurity(ticker).symbol))) {
      throw Error(ticker + ": invalid outside peer close");
    }
    if (!Array.isArray(splits) || new Set(splits.map(s => s.date)).size !== splits.length ||
        splits.some(s => s.date > session || !isSession(s.date) || !Number.isSafeInteger(s.numerator) || !Number.isSafeInteger(s.denominator)
          || s.numerator <= 0 || s.denominator <= 0 || s.numerator === s.denominator)) {
      throw Error(ticker + ": missing or invalid outside peer actions");
    }
    assertFilingBasis(company, session);
    const issue = basisIssue(company, session) ?? filedPeriodNotInData(company);
    if (issue) throw Error(ticker + ": " + issue);
    if (Object.hasOwn(frozen, ticker)) {
      const prior = frozen[ticker];
      if (!prior?.quote || prior.quote.asOf >= session || prior.quote.ticker !== ticker)
        throw Error(ticker + ": no published outside peer to carry");
      peers[ticker] = prior;
      continue;
    }
    const snapshot = { financials: structuredClone(company), quote: quotes[ticker] };
    applyMarketSplits(snapshot, splits, session);
    const figures = peerEntryAt(snapshot.financials, quote.price);
    if (!marketPrice(figures.dilutedShares) || !Number.isFinite(figures.netDebtAndOtherClaims) || !Number.isFinite(figures.revenue)) {
      throw Error(ticker + ": incomplete peer figures");
    }
    peers[ticker] = { figures, quote: snapshot.quote };
  }
  return { savedOn: session, peers };
}

export async function collectPeers(
  tickers: readonly string[], session: string, previousSession: string,
  filings: Pick<EdgarProvider, "getFinancials">, market: DailyMarketProvider,
) {
  const snapshots: Record<string, CompanyFinancials> = {};
  const quotes: Record<string, MarketQuote> = {};
  const actions: Record<string, readonly StockSplit[]> = {};
  for (const ticker of tickers) {
    if (!symbol.test(ticker)) throw Error("Invalid outside peer ticker");
    const request = quoteHistoryRequest(usMarketSecurity(ticker), session);
    const history = await market.history(request);
    quotes[ticker] = marketQuote(request, history);
    actions[ticker] = history.splits;
    snapshots[ticker] = await filings.getFinancials(ticker, { session, previousSession });
  }
  return repricePeers(snapshots, quotes, actions, session, tickers);
}

async function main(): Promise<void> {
  const contactEmail = process.env.SEC_CONTACT_EMAIL;
  if (!contactEmail) throw new Error("Set SEC_CONTACT_EMAIL for SEC collection.");
  const saved = JSON.parse(await readFile(PATH, "utf8")) as SavedPeers;
  const args = process.argv.slice(2);
  const dateAt = args.indexOf("--date");
  if (args.some(a => a.startsWith("--") && a !== "--date")) throw Error("Unexpected peer capture option");
  const requested = args.filter((_, i) => dateAt < 0 || (i !== dateAt && i !== dateAt + 1)).map(arg => arg.toUpperCase());
  const tickers = requested.length ? requested : requiredOutsidePeers(SAVED_TICKERS);
  if (tickers.some(t => SAVED_TICKERS.includes(t))) throw Error("Outside peer overlaps a modeled company");
  const prior = [...new Set(Object.values(saved.peers).map(peer => peer.quote?.asOf).filter((d): d is string => !!d))].sort();
  const session = dateAt >= 0 ? args[dateAt + 1] : prior.length === 1 ? prior[0] : undefined;
  if (!session || !isSession(session)) throw Error("Supply one regular exchange session with --date");
  const previousSession = prior[0] ?? lastSession(shift(session, -7));
  const provider = new EdgarProvider(new RefreshEdgarClient({ contactEmail, cacheDir: process.env.EDGAR_CACHE_DIR }));
  const result = await collectPeers(tickers, session, previousSession, provider, createYahooMarketProvider());
  if (dateAt < 0 && tickers.some(t => saved.peers[t]?.quote?.price !== result.peers[t].quote?.price)) {
    throw Error("Saved close changed or missing. Specify the intended session with --date.");
  }
  const peers = requested.length ? { ...saved.peers, ...result.peers } : result.peers;
  const ordered = Object.fromEntries(Object.entries(peers).sort(([a], [b]) => a.localeCompare(b)));
  const temporary = PATH + "." + process.pid + ".tmp";
  await writeFile(temporary, JSON.stringify({ savedOn: session, peers: ordered }) + "\n", { flag: "wx" });
  await rename(temporary, PATH);
  console.log(tickers.length + " outside peers captured at the " + session + " close.");
}

// Run when called as a script; importing it (to test the reader) does nothing.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
