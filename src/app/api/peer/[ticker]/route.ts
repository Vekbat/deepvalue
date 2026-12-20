import { guardSnapshot, peerReply } from "@/data/marketStatus";
import { NextResponse } from "next/server";
import { UnsupportedCompanyError } from "@/data/mapping/build";
import { toHistoricalFinancials } from "@/data/model";
import { KIND_LABEL } from "@/data/kinds";
import { kindOf } from "@/data/universe";
import { isDemoTicker, savedPeer } from "@/data/providers/demo";
import { CompanyNotFoundError, ProviderUnavailableError } from "@/data/providers/types";
import { resolveDataSources } from "@/data/sources";
import { basisIssue } from "@/data/universe/eligibility";
import { carriedIssuer } from "@/data/universe/carried";
import { filingHold, outsidePeerFlag, withheldCarry } from "@/data/universe/filingHolds";
import { filedPeerFigures } from "@/workspace/peers";
import { peerSources } from "@/workspace/peerSources";
import type { PeerData } from "@/workspace/relative";
import { periodLabel } from "@/workspace/tables/statements";

/**
 * The figures a comparables table needs from one company: its last twelve
 * months, its latest balance sheet, and its share price when a price source
 * has one. Runs on the server so no key or contact address reaches the browser.
 */
export async function GET(request: Request, context: { params: Promise<{ ticker: string }> }) {
  const conflict = guardSnapshot(request);
  if (conflict) return conflict;
  const { ticker: rawTicker } = await context.params;
  const ticker = rawTicker.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)) {
    return NextResponse.json({ error: "That is not a ticker symbol." }, { status: 400 });
  }

  const sources = resolveDataSources();
  try {
    // On saved data, a starting peer from outside the saved companies is served from its saved figures. A company
    // with a snapshot of its own is always read from that snapshot, never from figures saved for it as a peer.
    if (sources.demoFinancials && !isDemoTicker(ticker)) {
      const saved = await savedPeer(ticker);
      if (saved) {
        // Its treasury-method dilution and minority claims were computed at this exact close.
        const quote = saved.quote;
        const peer: PeerData = { ...saved.figures, ...outsidePeerFlag(quote?.asOf), price: quote?.price ?? null, priceSource: quote?.source ?? null, priceAsOf: quote?.asOf ?? null };
        return peerReply(peer);
      }
    }

    // A carried issuer (scripts/refresh/carried.ts) is a peer exactly as its last good release published it: that
    // release's statements and close, dated, with its flag, as the saved peer figures carry it (peer-multiples.ts).
    const carried = sources.demoFinancials ? await carriedIssuer(ticker) : null;
    const company = carried ? carried.snapshot.financials : await sources.financials.getFinancials(ticker);
    // A bank, insurer, REIT or sum-of-the-parts company is never an operating company's peer, built or not.
    const companyKindOf = kindOf(company.identity);
    const industry = companyKindOf === "operating" ? null : KIND_LABEL[companyKindOf];
    if (industry) {
      return NextResponse.json(
        { error: `${company.identity.name} is ${industry}. Its multiples are not comparable with an operating company's.` },
        { status: 422 },
      );
    }

    // A missing or failed quote leaves the price to be typed. A member carried with no good values to keep is withheld,
    // with no quote at all (filingHolds.ts withheldCarry).
    let quote = carried ? carried.snapshot.quote : null;
    if (!carried && !(sources.demoFinancials && withheldCarry(filingHold(ticker)))) try {
      quote = await sources.market.getQuote(ticker);
    } catch {
      quote = null;
    }

    const exclusion = basisIssue(company, quote?.asOf);
    if (exclusion) return NextResponse.json({ error: ticker + " excluded. " + exclusion }, { status: 422 });
    const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
    const peer: PeerData = {
      ...filedPeerFigures(toHistoricalFinancials(company), company.identity.name, income ? periodLabel(income) : "Latest", quote?.price ?? null),
      ticker: company.identity.ticker,
      sources: peerSources(company, undefined, quote?.price ?? null),
      price: quote?.price ?? null,
      priceSource: quote?.source ?? null,
      priceAsOf: quote?.asOf ?? null,
      ...(carried ? { carriedAsOf: carried.asOf, carried: carried.note } : {}),
    };
    return peerReply(peer);
  } catch (error) {
    // Not found is final: asking again will not find it. Only a failure of the source is worth another try.
    if (error instanceof CompanyNotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    if (error instanceof UnsupportedCompanyError) return NextResponse.json({ error: error.message }, { status: 422 });
    if (error instanceof ProviderUnavailableError) {
      return NextResponse.json({ error: error.message }, { status: error.rateLimited ? 429 : 503 });
    }
    console.error(`[api/peer/${ticker}]`, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Something went wrong loading this company." }, { status: 500 });
  }
}
