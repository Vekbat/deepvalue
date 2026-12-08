import { NextResponse } from "next/server";
import { ProviderUnavailableError } from "@/data/providers/types";
import { resolveDataSources } from "@/data/sources";

/** Companies matching a ticker or a name, best match first. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 60) ?? "";
  if (!query.trim()) return NextResponse.json({ results: [] });

  try {
    const matches = await resolveDataSources().financials.search(query, 8);
    return NextResponse.json({ results: matches.map(({ ticker, name }) => ({ ticker, name })) });
  } catch (error) {
    const rateLimited = error instanceof ProviderUnavailableError && error.rateLimited;
    return NextResponse.json({ error: "Search is unavailable right now." }, { status: rateLimited ? 429 : 503 });
  }
}
