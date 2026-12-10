// =============================================================================
// FINANCIAL MODELING PREP: MARKET DATA
// Price, market capitalisation and 52-week range. Server-side only; the key
// never reaches the browser.
//
// This is the only thing FMP is used for. Statements come from the SEC. The
// provider sits behind MarketDataProvider so another price source can replace
// it without touching anything else.
// =============================================================================

import { ProviderUnavailableError, type MarketDataProvider, type MarketQuote } from "./types";

const QUOTE_URL = "https://financialmodelingprep.com/stable/quote";

interface FmpQuoteRow {
  symbol?: string;
  price?: number;
  marketCap?: number;
  yearHigh?: number;
  yearLow?: number;
  timestamp?: number;
}

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export class FmpMarketDataProvider implements MarketDataProvider {
  readonly name = "Financial Modeling Prep";

  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {
    if (!apiKey.trim()) throw new Error("FMP_API_KEY is empty.");
  }

  async getQuote(ticker: string): Promise<MarketQuote | null> {
    const symbol = ticker.trim().toUpperCase();
    const url = `${QUOTE_URL}?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(this.apiKey)}`;

    let response: Response;
    try {
      response = await this.fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    } catch {
      throw new ProviderUnavailableError("The price source could not be reached. Check the connection and try again.");
    }

    if (response.status === 429) {
      throw new ProviderUnavailableError("The price source's daily request limit has been reached. Prices return tomorrow.", true);
    }
    if (response.status === 401 || response.status === 403) {
      throw new ProviderUnavailableError("The price source rejected the key. Check FMP_API_KEY.");
    }
    if (response.status === 402) {
      // The free plan does not cover every ticker.
      return null;
    }
    if (!response.ok) {
      throw new ProviderUnavailableError(`The price source returned an error (HTTP ${response.status}).`);
    }

    const rows = (await response.json()) as FmpQuoteRow[] | { [key: string]: unknown };
    const row = Array.isArray(rows) ? rows[0] : undefined;
    const price = finite(row?.price);
    if (!row || price === null || price <= 0) return null;

    const timestamp = finite(row.timestamp);
    return {
      ticker: symbol,
      price,
      marketCap: finite(row.marketCap),
      yearHigh: finite(row.yearHigh),
      yearLow: finite(row.yearLow),
      asOf: (timestamp ? new Date(timestamp * 1000) : this.now()).toISOString().slice(0, 10),
      source: this.name,
    };
  }
}
