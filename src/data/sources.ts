// =============================================================================
// DATA SOURCE SELECTION
// Chooses the provider for each kind of data from configuration alone. With
// nothing configured the app runs entirely on saved data.
//
//   SEC_CONTACT_EMAIL set   statements for any US-listed company, live from the SEC
//   FMP_API_KEY set         live prices
//   neither                 the saved demo companies, with the prices saved with them
//   DATA_MODE=demo          saved data only, whatever else is set
// =============================================================================

import "server-only";
import { DemoProvider } from "./providers/demo";
import { EdgarClient } from "./providers/edgar/client";
import { EdgarProvider } from "./providers/edgar/provider";
import { FmpMarketDataProvider } from "./providers/fmp";
import type { FinancialsProvider, MarketDataProvider, MarketQuote } from "./providers/types";

/**
 * A live price source with the saved prices behind it. Some plans serve only a
 * set of symbols; for any other company the price saved with the demo data is
 * used, and its source says it is saved.
 */
class WithSavedPrices implements MarketDataProvider {
  readonly name: string;
  constructor(
    private readonly live: MarketDataProvider,
    private readonly saved: MarketDataProvider,
  ) {
    this.name = live.name;
  }
  async getQuote(ticker: string): Promise<MarketQuote | null> {
    const quote = await this.live.getQuote(ticker);
    if (quote) return quote;
    const fallback = await this.saved.getQuote(ticker);
    return fallback ? { ...fallback, source: `${fallback.source}, saved` } : null;
  }
}

export interface DataSources {
  financials: FinancialsProvider;
  market: MarketDataProvider;
  /** True when statements come from saved snapshots. */
  demoFinancials: boolean;
  /** True when prices come from saved snapshots. */
  demoPrices: boolean;
}

type Environment = Record<string, string | undefined>;

/**
 * One SEC client per contact address and cache folder for the whole server process: its queue is what spaces
 * requests under the SEC's fair-access limit, and its memory cache serves repeated reads, so every request shares it.
 */
const edgarClients = new Map<string, EdgarClient>();
function edgarClient(contactEmail: string, cacheDir: string | undefined): EdgarClient {
  const key = `${contactEmail}\n${cacheDir ?? ""}`;
  let client = edgarClients.get(key);
  if (!client) {
    client = new EdgarClient({ contactEmail, cacheDir });
    edgarClients.set(key, client);
  }
  return client;
}

const configured = (value: string | undefined): value is string => Boolean(value && value.trim());

export function resolveDataSources(env: Environment = process.env): DataSources {
  const demo = new DemoProvider();
  const forceDemo = env.DATA_MODE?.trim().toLowerCase() === "demo";
  const liveFinancials = !forceDemo && configured(env.SEC_CONTACT_EMAIL);
  const livePrices = !forceDemo && configured(env.FMP_API_KEY);

  return {
    financials: liveFinancials
      ? new EdgarProvider(edgarClient(env.SEC_CONTACT_EMAIL!, env.EDGAR_CACHE_DIR))
      : demo,
    market: livePrices ? new WithSavedPrices(new FmpMarketDataProvider(env.FMP_API_KEY!), demo) : demo,
    demoFinancials: !liveFinancials,
    demoPrices: !livePrices,
  };
}
