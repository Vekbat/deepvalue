// =============================================================================
// LOADING A COMPANY
// Server-side: fetches a company's financials and quote from whichever sources
// are configured, and assembles everything the workspace needs to open.
// =============================================================================

import "server-only";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { UnsupportedCompanyError } from "@/data/mapping/build";
import { toHistoricalFinancials, unsupportedIndustry } from "@/data/model";
import { CompanyNotFoundError, ProviderUnavailableError, type MarketQuote } from "@/data/providers/types";
import {
  EQUITY_RISK_PREMIUM,
  INDUSTRY_BETAS,
  RISK_FREE_RATE_SNAPSHOT,
  industryBetaForSic,
  riskFreeRate,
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

    // On saved data nothing is fetched, the risk-free rate included.
    const riskFree = sources.demoFinancials ? { ...RISK_FREE_RATE_SNAPSHOT, live: false } : await riskFreeRate();
    const industry = industryBetaForSic(company.identity.sic);
    const reference = {
      riskFreeRate: riskFree.value,
      equityRiskPremium: EQUITY_RISK_PREMIUM.value,
      industryBeta: industry.beta.beta,
      industryDebtToEquity: industry.beta.debtToEquity,
    };
    const { inputs, notes, fieldNotes } = defaultInputs(toHistoricalFinancials(company), quote, reference);

    return {
      ok: true,
      data: {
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
        ],
        industry: { name: industry.beta.industry, matched: industry.matched },
        defaults: inputs,
        notes,
        fieldNotes,
        sources: {
          financials: sources.financials.name,
          prices: sources.market.name,
          demoFinancials: sources.demoFinancials,
          demoPrices: sources.demoPrices,
        },
        unsupportedIndustry: unsupportedIndustry(company.identity.sic),
      },
    };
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
