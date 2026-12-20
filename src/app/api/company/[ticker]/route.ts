import { builtManifest, guardSnapshot } from "@/data/marketStatus";
import { NextResponse } from "next/server";
import { UnsupportedCompanyError } from "@/data/mapping/build";
import { unbuiltKind } from "@/data/universe";
import { CompanyNotFoundError, ProviderUnavailableError } from "@/data/providers/types";
import { resolveDataSources } from "@/data/sources";
import { carriedIssuer } from "@/data/universe/carried";
import { filingHold, holdNote, withheldCarry } from "@/data/universe/filingHolds";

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
    // An issuer the saved release carries (scripts/refresh/carried.ts) is served as that release publishes it: the company
    // file of its last good release, statements and quote together, with the date its values are from and its flag.
    // Never this week's close on those statements, whichever price source is set.
    const carried = sources.demoFinancials ? await carriedIssuer(ticker) : null;
    const financials = carried ? carried.snapshot.financials : await sources.financials.getFinancials(ticker);
    // Carried with no good values to keep: withheld, with no quote at all (filingHolds.ts withheldCarry).
    const hold = sources.demoFinancials && !carried ? filingHold(ticker) : null;
    const withheld = withheldCarry(hold);

    // A missing or failed quote must not hide the statements.
    let quote = carried ? carried.snapshot.quote : null;
    let quoteError: string | null = null;
    if (!carried && !withheld) try {
      quote = await sources.market.getQuote(ticker);
    } catch (error) {
      quoteError = error instanceof Error ? error.message : "The price source failed.";
    }

    return NextResponse.json({
      financials,
      quote,
      quoteError,
      ...(carried ? { carried: { asOf: carried.asOf, note: carried.note } } : withheld ? { carried: { asOf: null, note: holdNote(hold!) } } : {}),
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
