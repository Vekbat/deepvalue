// =============================================================================
// LOADING A COMPANY
// Server-side: fetches a company's financials and quote from whichever sources
// are configured, and assembles everything the workspace needs to open.
// =============================================================================

import { startingPeers } from "./peers";
import "server-only";
import type { DataSourceInfo, WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { UnsupportedCompanyError } from "@/data/mapping/build";
import { toHistoricalFinancials, unsupportedIndustry, type CompanyFinancials } from "@/data/model";
import { CompanyNotFoundError, ProviderUnavailableError, type MarketQuote } from "@/data/providers/types";
import {
  EQUITY_RISK_PREMIUM,
  INDUSTRY_BETAS,
  RISK_FREE_RATE_SNAPSHOT,
  industryBetaForSic,
  industryEvToEbitda,
  INDUSTRY_MULTIPLES,
  riskFreeRate,
  localRiskFree,
} from "@/data/reference";
import { resolveDataSources } from "@/data/sources";
import { defaultInputs } from "./model";

export type LoadFailure = {
  /** What went wrong, in a form the page can choose a response to. */
  kind: "invalid-ticker" | "not-found" | "unsupported" | "rate-limited" | "unavailable" | "error";
  message: string;
};

export type LoadResult = { ok: true; data: WorkspaceData } | { ok: false; failure: LoadFailure };

const VALID_TICKER = /^[A-Z][A-Z0-9.-]{0,9}$/;

export async function loadWorkspace(rawTicker: string): Promise<LoadResult> {
  const ticker = decodeURIComponent(rawTicker).trim().toUpperCase();
  if (!VALID_TICKER.test(ticker)) {
    return { ok: false, failure: { kind: "invalid-ticker", message: `"${rawTicker}" is not a ticker symbol.` } };
  }

  const sources = resolveDataSources();

  try {
    const company = await sources.financials.getFinancials(ticker);

    // A missing or failed quote must not hide the statements.
    let quote: MarketQuote | null = null;
    try {
      quote = await sources.market.getQuote(ticker);
    } catch {
      quote = null;
    }

    const data = await assembleWorkspace(company, quote, {
      financials: sources.financials.name,
      prices: sources.market.name,
      demoFinancials: sources.demoFinancials,
      demoPrices: sources.demoPrices,
    });
    return { ok: true, data };
  } catch (error) {
    if (error instanceof CompanyNotFoundError) {
      return { ok: false, failure: { kind: "not-found", message: error.message } };
    }
    if (error instanceof UnsupportedCompanyError) {
      return { ok: false, failure: { kind: "unsupported", message: error.message } };
    }
    if (error instanceof ProviderUnavailableError) {
      return { ok: false, failure: { kind: error.rateLimited ? "rate-limited" : "unavailable", message: error.message } };
    }
    console.error(`[company/${ticker}]`, error instanceof Error ? error.message : error);
    return { ok: false, failure: { kind: "error", message: "Something went wrong loading this company." } };
  }
}

/**
 * Everything the workspace needs to open on a company's statements: reference
 * rates, the industry beta, the starting assumptions and what they assumed.
 * Used for a company read from the SEC and for one read from an uploaded report.
 */
export async function assembleWorkspace(company: CompanyFinancials, quote: MarketQuote | null, sources: DataSourceInfo): Promise<WorkspaceData> {
  // On saved data nothing is fetched, the risk-free rate included.
  // A company reporting in another currency starts from its own government's ten-year yield, where there is one.
  const local = localRiskFree(company.currency);
  const riskFree = local ?? (sources.demoFinancials ? { ...RISK_FREE_RATE_SNAPSHOT, live: false } : await riskFreeRate());
  const industry = industryBetaForSic(company.identity.sic);
  const multiple = industryEvToEbitda(industry.beta.industry);
  const reference = {
    riskFreeRate: riskFree.value,
    equityRiskPremium: EQUITY_RISK_PREMIUM.value,
    industryBeta: industry.beta.beta,
    industryDebtToEquity: industry.beta.debtToEquity,
    industryUnleveredBeta: industry.beta.unleveredBetaCashCorrected,
    industryTaxRate: industry.beta.effectiveTaxRate,
    industryEvToEbitda: multiple.value,
  };
  const { inputs, notes, fieldNotes } = defaultInputs(toHistoricalFinancials(company), quote, reference);
  // A company with no saved set of its own (one read from its accounts) starts from the set nearest its industry.
  if (inputs.peers.length === 0) inputs.peers = startingPeers(company.identity.ticker, company.identity.sic).tickers;

  return {
    company,
    quote,
    reference,
    referenceNotes: [
      { label: "Risk-free rate", value: riskFree.value, asOf: riskFree.asOf, source: riskFree.source, url: riskFree.url },
      {
        label: "Equity risk premium",
        value: EQUITY_RISK_PREMIUM.value,
        asOf: EQUITY_RISK_PREMIUM.asOf,
        source: EQUITY_RISK_PREMIUM.source,
        url: EQUITY_RISK_PREMIUM.url,
      },
      {
        label: `Industry beta (${industry.beta.industry})`,
        value: industry.beta.beta,
        asOf: INDUSTRY_BETAS.asOf,
        source: INDUSTRY_BETAS.source,
        url: INDUSTRY_BETAS.url,
      },
      {
        label: `Industry EV / EBITDA (${multiple.industry})`,
        value: multiple.value,
        asOf: INDUSTRY_MULTIPLES.asOf,
        source: INDUSTRY_MULTIPLES.source,
        url: INDUSTRY_MULTIPLES.url,
      },
    ],
    industry: { name: industry.beta.industry, matched: industry.matched },
    defaults: inputs,
    notes,
    fieldNotes,
    sources,
    unsupportedIndustry: unsupportedIndustry(company.identity.sic),
  };
}
