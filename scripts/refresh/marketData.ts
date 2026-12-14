import type { StockSplit } from "../../src/data/mapping/splits";
import type { MarketQuote } from "../../src/data/providers/types";
import { isIsoDay } from "../../src/data/reference/closedPeriods";
import { closeInstant, isSession, lastSession, sessions } from "../../src/data/reference/exchangeCalendar";

const DAY = 86_400_000;
const US_EASTERN = "America/New_York";
export const MARKET_ADJUSTMENT = "split-adjusted-to-target+total-return" as const;

export interface MarketSecurity {
  ticker: string;
  symbol: string;
  exchangeTimezone: string;
  currency: string;
}

export interface MarketHistoryRequest {
  security: MarketSecurity;
  from: string;
  through: string;
}

export interface MarketBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  adjustedClose: number;
}

export interface MarketHistory {
  provider: string;
  symbol: string;
  exchangeTimezone: string;
  currency: string;
  adjustment: typeof MARKET_ADJUSTMENT;
  /** Independently supplied listing metadata. Never infer the start from the first returned bar. */
  firstSession: string;
  bars: readonly MarketBar[];
  splits: readonly StockSplit[];
}

export interface DailyMarketProvider {
  history(request: MarketHistoryRequest): Promise<MarketHistory>;
}

interface MarketTransport {
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  now?: () => Date;
}

export function usMarketSecurity(ticker: string): MarketSecurity {
  return { ticker, symbol: ticker.replace(/\./g, "-"), exchangeTimezone: US_EASTERN, currency: "USD" };
}

export const isMarketDate = isIsoDay;

export function shiftMarketDate(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

export const marketPrice = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;

const easternDate = (date: Date): string => date.toLocaleDateString("en-CA", { timeZone: US_EASTERN });

export function latestSettledMarketSession(at: Date): string {
  const date = easternDate(at);
  const session = lastSession(date);
  return session === date && at.getTime() < Date.parse(closeInstant(session)) + 30 * 60_000
    ? lastSession(shiftMarketDate(date, -1)) : session;
}

function checkRequest({ security, from, through }: MarketHistoryRequest): void {
  if (!security.ticker || !security.symbol || !security.currency || security.exchangeTimezone !== US_EASTERN
      || !isMarketDate(from) || !isMarketDate(through) || from > through || !isSession(through)) {
    throw new Error(`Invalid US market history request for ${security.ticker}: ${from} through ${through}.`);
  }
}

/** Validate exact, unique session coverage before calculating any value from a source. */
export function validateMarketHistory(request: MarketHistoryRequest, history: MarketHistory): MarketHistory {
  checkRequest(request);
  const { security, from, through } = request;
  const fail = (reason: string): never => { throw new Error(`${security.ticker}: ${reason}`); };
  if (!history.provider?.trim() || history.symbol !== security.symbol || history.currency !== security.currency
      || history.exchangeTimezone !== security.exchangeTimezone || history.adjustment !== MARKET_ADJUSTMENT) {
    fail("market symbol, currency, time zone, provider or adjustment does not match the request.");
  }
  if (!isMarketDate(history.firstSession) || history.firstSession > through
      || (history.firstSession >= from && !isSession(history.firstSession))) fail("missing or invalid first listing date.");
  const expected = sessions(history.firstSession > from ? history.firstSession : from, through);
  validateSplits(history.splits, from, through, fail);
  const splitRatios = new Map(history.splits.map((split) => [split.date, split.numerator / split.denominator]));
  const seen = new Set<string>();
  let previous: MarketBar | undefined;
  for (const bar of history.bars) {
    if (!isMarketDate(bar.date) || bar.date < from || bar.date > through || !isSession(bar.date)) {
      fail(`unexpected or future market observation ${bar.date}.`);
    }
    if (seen.has(bar.date) || (previous && bar.date < previous.date)) fail(`duplicate or unordered market observation ${bar.date}.`);
    if (![bar.open, bar.high, bar.low, bar.close, bar.adjustedClose].every(marketPrice)
        || bar.high < Math.max(bar.open, bar.close) || bar.low > Math.min(bar.open, bar.close)) {
      fail(`blank, nonpositive or inconsistent daily prices on ${bar.date}.`);
    }
    if (previous) {
      const rawMove = bar.close / previous.close;
      const adjustedMove = bar.adjustedClose / previous.adjustedClose;
      if (rawMove > 3 || rawMove < 1 / 3 || adjustedMove > 3 || adjustedMove < 1 / 3) {
        fail(`daily move requires source reconciliation on ${bar.date}.`);
      }
      const splitRatio = splitRatios.get(bar.date);
      if (splitRatio !== undefined && Math.abs(Math.log(splitRatio)) > Math.log(1.25)) {
        // A move within 5% of the split's own mechanical factor on an already-normalized
        // series requires review before that series can affect prices or returns.
        const mechanical = (move: number) => Math.abs(Math.abs(Math.log(move)) - Math.abs(Math.log(splitRatio))) < Math.log(1.05);
        if (mechanical(rawMove) || mechanical(adjustedMove)) fail(`unreconciled share basis on split date ${bar.date}.`);
      }
    }
    seen.add(bar.date);
    previous = bar;
  }
  const missing = expected.find((date) => !seen.has(date));
  if (missing || seen.size !== expected.length || !seen.has(through)) {
    fail(`incomplete daily coverage; missing expected close ${missing ?? through}.`);
  }
  return history;
}

function validateSplits(splits: readonly StockSplit[], from: string, through: string, fail: (message: string) => never): void {
  const dates = new Set<string>();
  for (const split of splits) {
    if (!isMarketDate(split.date) || split.date < from || split.date > through || !isSession(split.date)
        || !Number.isSafeInteger(split.numerator) || !Number.isSafeInteger(split.denominator)
        || !marketPrice(split.numerator) || !marketPrice(split.denominator) || split.numerator === split.denominator || dates.has(split.date)) {
      fail(`invalid or duplicate split on ${split.date}.`);
    }
    dates.add(split.date);
  }
}

export type StagedMarketQuote = MarketQuote & {
  marketEvidence: Pick<MarketHistory, "provider" | "symbol" | "exchangeTimezone" | "currency" | "adjustment" | "firstSession">;
};

export function quoteHistoryRequest(security: MarketSecurity, through: string): MarketHistoryRequest {
  if (!isMarketDate(through)) throw new Error(`Invalid market quote date for ${security.ticker}: ${through}.`);
  return { security, from: shiftMarketDate(through, -364), through };
}

export function marketQuote(request: MarketHistoryRequest, history: MarketHistory): StagedMarketQuote {
  const { through, security } = request;
  const from = quoteHistoryRequest(security, through).from;
  if (request.from > from) throw new Error(`${security.ticker}: insufficient history for the 52-week price range.`);
  const { bars, provider, symbol, exchangeTimezone, currency, adjustment, firstSession } = validateMarketHistory(request, history);
  const target = bars.at(-1)!;
  const year = bars.filter((bar) => bar.date >= from);
  const round = (value: number) => Math.round(value * 100) / 100;
  const price = round(target.close);
  const yearLow = round(Math.min(...year.map((bar) => bar.low)));
  const yearHigh = round(Math.max(...year.map((bar) => bar.high)));
  if (![price, yearLow, yearHigh].every(marketPrice)) throw new Error(`${security.ticker}: daily or range price rounds to zero.`);
  return {
    ticker: security.ticker, price, marketCap: null, yearLow, yearHigh, asOf: through, source: provider,
    marketEvidence: { provider, symbol, exchangeTimezone, currency, adjustment, firstSession },
  };
}

interface YahooChart {
  chart?: {
    error?: unknown;
    result?: {
      timestamp?: number[];
      meta?: { symbol?: string; exchangeTimezoneName?: string; currency?: string; firstTradeDate?: number; dataGranularity?: string };
      indicators?: {
        quote?: { open?: unknown[]; high?: unknown[]; low?: unknown[]; close?: unknown[] }[];
        adjclose?: { adjclose?: unknown[] }[];
      };
      events?: { splits?: Record<string, { date?: number; numerator?: number; denominator?: number }> };
    }[];
  };
}

function unixDay(timestamp: number | undefined, zone: string): string {
  if (!Number.isSafeInteger(timestamp) || !Number.isFinite(new Date(timestamp! * 1000).getTime())) {
    throw new Error("Yahoo Finance returned a missing or invalid timestamp.");
  }
  return new Date(timestamp! * 1000).toLocaleDateString("en-CA", { timeZone: zone });
}

/**
 * Yahoo regular OHLC is split-normalized to the retrieval share basis.
 * Undo only splits after the target by using actions through the retrieval day.
 * Vendor total-return closes stay untouched: their common split factor cancels in returns.
 */
export function decodeYahooHistory(body: unknown, request: MarketHistoryRequest, actionThrough: string): MarketHistory {
  checkRequest(request);
  const { security, from, through } = request;
  const fail = (reason: string): never => { throw new Error(`Yahoo Finance ${security.ticker}: ${reason}`); };
  if (!isMarketDate(actionThrough) || actionThrough < through) fail("incomplete share-basis adjustment window.");
  const chart = (body as YahooChart | null)?.chart;
  const result = chart?.result?.[0];
  const { symbol, exchangeTimezoneName, currency, firstTradeDate, dataGranularity } = result?.meta ?? {};
  if (chart?.error || chart?.result?.length !== 1 || !result || dataGranularity !== "1d"
      || symbol !== security.symbol || exchangeTimezoneName !== security.exchangeTimezone || currency !== security.currency) {
    return fail("missing or mismatched market metadata.");
  }
  const firstSession = unixDay(firstTradeDate, exchangeTimezoneName);
  const splits = Object.values(result.events?.splits ?? {}).map((event) => ({
    date: unixDay(event.date, exchangeTimezoneName), numerator: event.numerator ?? NaN, denominator: event.denominator ?? NaN,
  }));
  validateSplits(splits, from, actionThrough, fail);
  const factor = splits.filter((split) => split.date > through).reduce((value, split) => value * split.numerator / split.denominator, 1);
  const timestamps = result.timestamp;
  const quote = result.indicators?.quote?.[0];
  const adjusted = result.indicators?.adjclose?.[0]?.adjclose;
  if (!Array.isArray(timestamps) || timestamps.length === 0 || ![quote?.open, quote?.high, quote?.low, quote?.close, adjusted]
    .every((values) => Array.isArray(values) && values.length === timestamps.length)) return fail("missing daily OHLC or adjusted close data.");

  const bars: MarketBar[] = [];
  for (const [i, timestamp] of timestamps.entries()) {
    const date = unixDay(timestamp, exchangeTimezoneName);
    if (date > actionThrough || date < from) fail(`unexpected observation ${date}.`);
    // Tomorrow's inputs never enter the historical candidate or its returns.
    if (date > through) continue;
    const [open, high, low, close, adjustedClose] = [quote!.open![i], quote!.high![i], quote!.low![i], quote!.close![i], adjusted![i]];
    if (!marketPrice(open) || !marketPrice(high) || !marketPrice(low) || !marketPrice(close) || !marketPrice(adjustedClose)) {
      return fail(`blank or nonpositive daily prices on ${date}.`);
    }
    bars.push({ date, open: open * factor, high: high * factor, low: low * factor, close: close * factor, adjustedClose });
  }
  return validateMarketHistory(request, {
    provider: "Yahoo Finance", symbol, exchangeTimezone: exchangeTimezoneName, currency, adjustment: MARKET_ADJUSTMENT,
    firstSession, bars, splits: splits.filter((split) => split.date <= through),
  });
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createYahooMarketProvider(io: MarketTransport = { fetch: (...args) => fetch(...args), sleep: pause }): DailyMarketProvider {
  return {
    async history(request) {
      checkRequest(request);
      const now = io.now?.() ?? new Date();
      const actionThrough = easternDate(now);
      const { security, through, from } = request;
      if (through > latestSettledMarketSession(now)) throw new Error(`${security.ticker}: ${through} is not a settled session.`);
      const params = new URLSearchParams({
        period1: String(Date.parse(from) / 1000),
        period2: String(Date.parse(shiftMarketDate(actionThrough, 1)) / 1000),
        interval: "1d",
        events: "split",
        includeAdjustedClose: "true",
      });
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(security.symbol)}?${params}`;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        let response: Response | undefined;
        try {
          response = await io.fetch(url, {
            signal: AbortSignal.timeout(25_000), redirect: "error",
            headers: { "User-Agent": "Mozilla/5.0 (DeepValue market snapshot)" },
          });
        } catch {
          // A transport failure is retried without exposing provider response data.
        }
        if (response?.ok) return decodeYahooHistory(await response.json(), request, actionThrough);
        if (response?.status === 404) throw new Error(`Yahoo Finance returned no history for ${security.ticker}.`);
        if (attempt < 2) await io.sleep(1500 * (attempt + 1));
      }
      throw new Error(`Yahoo Finance did not answer for ${security.ticker}.`);
    },
  };
}
