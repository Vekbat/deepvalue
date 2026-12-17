// =============================================================================
// DATA PROVIDER INTERFACES
// Every source of data sits behind one of these, so a source can be replaced
// (or switched off, in demo mode) without touching anything that uses it.
// =============================================================================

import type { CompanyFinancials } from "../model";

export interface CompanySearchResult {
  ticker: string;
  name: string;
  cik: string;
}

/** Statements and company identity. */
export interface FinancialsProvider {
  readonly name: string;
  search(query: string, limit?: number): Promise<CompanySearchResult[]>;
  /** Throws CompanyNotFoundError or UnsupportedCompanyError when there is nothing to return. */
  getFinancials(ticker: string): Promise<CompanyFinancials>;
}

export interface MarketQuote {
  ticker: string;
  /** Share price in the trading currency. */
  price: number;
  /** Market capitalisation in whole currency units. */
  marketCap: number | null;
  yearHigh: number | null;
  yearLow: number | null;
  /** Date the quote is for, ISO format. */
  asOf: string;
  /** Where the quote came from, for display. */
  source: string;
  /** True when the price was typed by the person using the app rather than read from a market data source. */
  manual?: boolean;
}

/** Price, market capitalisation and 52-week range. */
export interface MarketDataProvider {
  readonly name: string;
  /** Null when the provider has no quote for the ticker. */
  getQuote(ticker: string): Promise<MarketQuote | null>;
}

export class CompanyNotFoundError extends Error {
  constructor(ticker: string) {
    super(`No company with the ticker "${ticker}" was found.`);
    this.name = "CompanyNotFoundError";
  }
}

/**
 * An issuer's own SEC data fails a check: its filing's instance does not balance or reconcile its cash, its facts
 * conflict or contradict its submissions, or its report's facts are not yet published. The weekly refresh withholds that
 * issuer at its last published value (plan P4, scripts/refresh/liveFilings.ts containedFailure). Never an outage, a
 * response that is not the document asked for, or a programming error: those stop the refresh, to be fixed or retried.
 */
export class IssuerDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IssuerDataError";
  }
}

/** The source could not be reached or refused the request; the message says which and why. */
export class ProviderUnavailableError extends Error {
  constructor(
    message: string,
    /** True when the cause is a rate limit, so the caller can say "try again shortly". */
    readonly rateLimited = false,
  ) {
    super(message);
    this.name = "ProviderUnavailableError";
  }
}
