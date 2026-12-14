import { builtManifest, guardSnapshot } from "@/data/marketStatus";
import { NextResponse } from "next/server";
import { UnsupportedCompanyError } from "@/data/mapping/build";
import { unbuiltKind } from "@/data/universe";
import { CompanyNotFoundError, ProviderUnavailableError } from "@/data/providers/types";
import { resolveDataSources } from "@/data/sources";

/**
 * One company's financials, with sources, plus its quote when a price source
 * has one. Runs on the server so no key or contact address reaches the browser.
 */
export async function GET(request: Request, context: { params: Promise<{ ticker: string }> }) {
  const conflict = guardSnapshot(request);
  if (conflict) return conflict;
  const { ticker: rawTicker } = await context.params;
  const ticker = rawTicker.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)) {
    return NextResponse.json({ error: "That is not a valid ticker symbol." }, { status: 400 });
  }

  const sources = resolveDataSources();

  try {
    const financials = await sources.financials.getFinancials(ticker);

    // A missing or failed quote must not hide the statements.
    let quote = null;
    let quoteError: string | null = null;
    try {
      quote = await sources.market.getQuote(ticker);
    } catch (error) {
      quoteError = error instanceof Error ? error.message : "The price source failed.";
    }

    return NextResponse.json({
      financials,
      quote,
      quoteError,
      unsupportedIndustry: unbuiltKind(financials.identity),
      sources: {
        financials: sources.financials.name,
        prices: sources.market.name,
        demoFinancials: sources.demoFinancials,
        demoPrices: sources.demoPrices,
        marketID: sources.demoFinancials && sources.demoPrices ? builtManifest()?.id : undefined,
      },
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof CompanyNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    if (error instanceof UnsupportedCompanyError) {
      return NextResponse.json({ error: error.message }, { status: 422 });
    }
    if (error instanceof ProviderUnavailableError) {
      return NextResponse.json(
        { error: error.message, rateLimited: error.rateLimited },
        { status: error.rateLimited ? 429 : 503 },
      );
    }
    console.error(`[api/company/${ticker}]`, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Something went wrong loading this company." }, { status: 500 });
  }
}
