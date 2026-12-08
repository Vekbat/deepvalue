import { NextResponse } from "next/server";
import { demoIndex } from "@/data/providers/demo";
import { ProviderUnavailableError } from "@/data/providers/types";
import { resolveDataSources } from "@/data/sources";

/** Companies matching a ticker or a name, best match first. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 60) ?? "";
  // With nothing typed, suggest the companies that open at once from saved data.
  if (!query.trim()) {
    const saved = await demoIndex();
    return NextResponse.json({ results: saved.map(({ ticker, name }) => ({ ticker, name })) });
  }

  try {
    const sources = resolveDataSources();
    const matches = await sources.financials.search(query, 8);
    return NextResponse.json({
      results: matches.map(({ ticker, name }) => ({ ticker, name })),
      // On saved data only, a company missing from the list cannot be opened by its ticker either.
      savedOnly: sources.demoFinancials,
    });
  } catch (error) {
    const rateLimited = error instanceof ProviderUnavailableError && error.rateLimited;
    return NextResponse.json({ error: "Search is unavailable right now." }, { status: rateLimited ? 429 : 503 });
  }
}
