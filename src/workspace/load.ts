// =============================================================================
// LOADING A COMPANY
// Server-side: fetches a company's financials and quote from whichever sources
// are configured, and assembles everything the workspace needs to open.
// =============================================================================

import { startingPeers } from "./peers";
import { universeEntry } from "@/data/universe";
import "server-only";
import type { DataSourceInfo, WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { UnsupportedCompanyError } from "@/data/mapping/build";
import { toHistoricalFinancials, unsupportedIndustry, type CompanyFinancials } from "@/data/model";
import { NotInDemoError } from "@/data/providers/demo";
import { CompanyNotFoundError, ProviderUnavailableError, type MarketQuote } from "@/data/providers/types";
import {
  equityRiskPremiumFor,
  EQUITY_RISK_PREMIUM,
  COUNTRY_RISK,
  industryTables,
  regionForCurrency,
  RISK_FREE_RATE_SNAPSHOT,
  industryBetaForSic,
  industryEvToEbitda,
  riskFreeRate,
  localRiskFree,
  risklessLocalRate,
} from "@/data/reference";
import { resolveDataSources } from "@/data/sources";
import { defaultInputs } from "./model";
import { adjustedFinancials, type EbitdaAdjustments } from "./adjustments";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";

/** The note for a regulated utility, whose value a DCF reads poorly. */
export const UTILITY_NOTE =
  "Regulated utilities invest more than they earn while their rate base grows, so an unlevered DCF often comes out low or negative. Bankers value them mainly on P/E, EV / EBITDA and dividends: see the comparables.";

/** The note for a company whose last twelve months' EBITDA is negative. */
export const NEGATIVE_EBITDA_NOTE =
  "EBITDA over the last twelve months is negative. A DCF built on today's figures says little about the value until the company is profitable, so weigh it lightly against the other methods.";

/** Notes on where a DCF fits a company poorly: a utility (by its GICS sector), or EBITDA below zero. */
export function methodNotes(financials: HistoricalFinancials, gicsSector: string | null, adjustments: EbitdaAdjustments): string[] {
  const notes: string[] = [];
  if (gicsSector?.trim().toLowerCase() === "utilities") notes.push(UTILITY_NOTE);
  // On EBITDA as every model reads it: one-off items out.
  const adjusted = adjustedFinancials(financials, adjustments);
  const ebitda = (adjusted.ltm.incomeStatement ?? latest(adjusted.annual.incomeStatements))?.ebitda;
  if (typeof ebitda === "number" && Number.isFinite(ebitda) && ebitda < 0) notes.push(NEGATIVE_EBITDA_NOTE);
  return notes;
}

export type LoadFailure = {
  /** What went wrong, in a form the page can choose a response to. */
  kind: "invalid-ticker" | "not-found" | "not-saved" | "unsupported" | "rate-limited" | "unavailable" | "error";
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
    if (error instanceof NotInDemoError) {
      return { ok: false, failure: { kind: "not-saved", message: error.message } };
    }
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
  const localYield = localRiskFree(company.currency);
  const local = localYield ? risklessLocalRate(company.currency, localYield) : null;
  const riskFree = local ?? (sources.demoFinancials ? { ...RISK_FREE_RATE_SNAPSHOT, live: false } : await riskFreeRate());
  // Industry betas and multiples come from the region the reporting currency points to, and a
  // company outside the US carries its country's risk premium on top of the mature-market premium.
  const region = regionForCurrency(company.currency);
  const tables = industryTables(region);
  const premium = equityRiskPremiumFor(company.currency);
  const industry = industryBetaForSic(company.identity.sic, region);
  const multiple = industryEvToEbitda(industry.beta.industry, region);
  const reference = {
    riskFreeRate: riskFree.value,
    equityRiskPremium: premium.value,
    industryBeta: industry.beta.beta,
    industryDebtToEquity: industry.beta.debtToEquity,
    industryUnleveredBeta: industry.beta.unleveredBetaCashCorrected,
    industryTaxRate: industry.beta.effectiveTaxRate,
    industryEvToEbitda: multiple.value,
  };
  const financials = toHistoricalFinancials(company);
  const { inputs, notes, fieldNotes } = defaultInputs(financials, quote, reference);
  // Where a DCF is the wrong lens, or says little yet, the notes say so first.
  notes.unshift(...methodNotes(financials, universeEntry(company.identity.ticker)?.gicsSector ?? null, inputs.ebitdaAdjustments));
  // A company saved with one footnoted exception to the accuracy checks says what it is.
  const coverageNote = universeEntry(company.identity.ticker)?.note;
  if (coverageNote) notes.unshift(coverageNote);
  // A company with no saved set of its own (one read from its accounts) starts from the set nearest its industry.
  if (inputs.peers.length === 0) inputs.peers = startingPeers(company.identity.ticker, company.identity.sic).tickers;

  return {
    company,
    quote,
    reference,
    referenceNotes: [
      { label: "Risk-free rate", value: riskFree.value, asOf: riskFree.asOf, source: riskFree.source, url: riskFree.url },
      {
        label: premium.country ? `Equity risk premium (${premium.country.country})` : "Equity risk premium",
        value: premium.value,
        asOf: premium.asOf,
        source: premium.source,
        url: premium.url,
      },
      {
        label: `Industry beta (${industry.beta.industry}, ${tables.region})`,
        value: industry.beta.beta,
        asOf: tables.betas.asOf,
        source: tables.betas.source,
        url: tables.betas.url,
      },
      {
        label: `Industry EV / EBITDA (${multiple.industry}, ${tables.region})`,
        value: multiple.value,
        asOf: tables.multiples.asOf,
        source: tables.multiples.source,
        url: tables.multiples.url,
      },
    ],
    industry: {
      name: industry.beta.industry,
      matched: industry.matched,
      region: tables.region,
      premiumBasis: premium.country
        ? `Damodaran's implied premium for a mature market (${(EQUITY_RISK_PREMIUM.value * 100).toFixed(2)}%) plus his country risk premium for ${premium.country.country} (${premium.country.rating}, ${(premium.country.countryRiskPremium * 100).toFixed(2)}%), ${COUNTRY_RISK.asOf}`
        : "Damodaran's implied equity risk premium for the US",
    },
    defaults: inputs,
    notes,
    fieldNotes,
    sources,
    unsupportedIndustry: unsupportedIndustry(company.identity.sic),
  };
}
