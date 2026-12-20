import { guardSnapshot, peerReply } from "@/data/marketStatus";
import { NextResponse } from "next/server";
import { companyKind } from "@/data/kinds";
import { kindPeerFigures } from "@/data/reference/kindPeerFigures";
import { filingHold, withheldCarry } from "@/data/universe/filingHolds";
import { UNIVERSE } from "@/data/universe";

/**
 * A bank's, insurer's, REIT's or sum-of-the-parts company's comparables figures at its saved price, for a kind's
 * comparables tab to add as a peer. ?kind= names the subject's kind: a company of another kind is refused (422).
 * Saved figures only (data/reference/kind-peer-figures.json); no request leaves the server.
 */
export async function GET(request: Request, context: { params: Promise<{ ticker: string }> }) {
  const conflict = guardSnapshot(request);
  if (conflict) return conflict;
  const { ticker: rawTicker } = await context.params;
  const ticker = rawTicker.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)) return NextResponse.json({ error: "That is not a ticker symbol." }, { status: 400 });
  const want = new URL(request.url).searchParams.get("kind");
  const entry = UNIVERSE.entries.find((e) => e.ticker === ticker);
  const kind = entry ? companyKind(entry) : null;
  if (want && kind && kind !== want) {
    return NextResponse.json({ error: `${entry?.name ?? ticker} is valued as another kind of company; its figures are not comparable.` }, { status: 422 });
  }
  const peer = kindPeerFigures([ticker])[ticker];
  if (!peer) return NextResponse.json({ error: `No saved figures for ${ticker}.` }, { status: 404 });
  if (withheldCarry(filingHold(ticker))) return peerReply({ ...peer, price: null, priceAsOf: null, figures: {} });
  return peerReply(peer);
}
