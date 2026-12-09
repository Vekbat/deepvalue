import { NextResponse } from "next/server";
import { ProviderUnavailableError } from "@/data/providers/types";
import { resolveDataSources } from "@/data/sources";
import { universeEntry } from "@/data/universe";
import { availabilityNote, displayName, FEATURED, lensNote, reviewNote } from "@/data/universe/directory";

/** Companies matching a ticker or a name, best match first. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 60) ?? "";
  // With nothing typed, suggest the featured companies: hand-picked peers, and they open at once.
  if (!query.trim()) {
    return NextResponse.json({ results: FEATURED.map(({ ticker, name }) => ({ ticker, name: displayName(name) })), featured: true });
  }

  try {
    const sources = resolveDataSources();
    const matches = await sources.financials.search(query, 8);
    return NextResponse.json({
      results: matches.map(({ ticker, name }) => {
        // On saved data, a company that is listed but does not open says why, in a few words.
        const entry = sources.demoFinancials ? universeEntry(ticker) : null;
        const note = entry ? availabilityNote(entry) : null;
        const review = entry ? reviewNote(entry) : null;
        // A company valued on a different lens opens like any other, and says what it is and what it is valued on.
        const lens = entry ? lensNote(entry) : null;
        return note ? { ticker, name, note } : review ? { ticker, name, review } : lens ? { ticker, name, lens } : { ticker, name };
      }),
      // On saved data only, a company missing from the list cannot be opened by its ticker either.
      savedOnly: sources.demoFinancials,
    });
  } catch (error) {
    const rateLimited = error instanceof ProviderUnavailableError && error.rateLimited;
    return NextResponse.json({ error: "Search is unavailable right now." }, { status: rateLimited ? 429 : 503 });
  }
}
