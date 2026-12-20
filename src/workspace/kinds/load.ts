// =============================================================================
// LOADING A COMPANY OF A KIND OTHER THAN OPERATING
// Server-side: the reference figures, the starting peers and their saved
// figures, the saved figures of the companies the kind's defaults are
// benchmarked on, and the kind's starting assumptions. Nothing is fetched on
// saved data, the risk-free rate included.
// =============================================================================

import "server-only";
import type { DataSourceInfo } from "@/components/workspace/WorkspaceProvider";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { EQUITY_RISK_PREMIUM, RISK_FREE_RATE_SNAPSHOT, riskFreeRate } from "@/data/reference";
import { regressionBeta } from "@/data/reference/betas";
import { kindCompanies, kindPeerFigures } from "@/data/reference/kindPeerFigures";
import { SAVED_MULTIPLES_PRICE_DATE, peerMultiples } from "@/data/reference/peerMultiples";
import { kindDeals } from "@/data/precedents/kinds";
import type { SectorKind } from "@/data/sector";
import { UNIVERSE, universeEntry } from "@/data/universe";
import { startingPeers } from "../peers";
import type { KindWorkspaceData } from "./data";
import { specFor } from "./index";
import { leveredPeerBeta } from "./shared";
import type { KindBenchmarkFigures, KindContext, KindPeerFigures } from "./types";

/**
 * The saved figures of the companies a kind's defaults are benchmarked on: each one's EV/EBITDA at its saved price
 * (peer-multiples.json), and the figures its own kind saves (kind-peer-figures.json: P/B ex-AOCI for a life
 * insurer), each with its price date. A company with neither is left out.
 */
export function benchmarkFigures(tickers: readonly string[]): Record<string, KindBenchmarkFigures> {
  const out: Record<string, KindBenchmarkFigures> = {};
  const upper = tickers.map((ticker) => ticker.toUpperCase());
  const kindFigures = kindPeerFigures(upper);
  for (const ticker of upper) {
    // As a benchmark: a carried company as its last good release published it (peerMultiples).
    const operating = peerMultiples(ticker);
    const kind = kindFigures[ticker];
    if (!operating && !kind) continue;
    const entry: KindBenchmarkFigures = { ticker, figures: {}, priceAsOf: null, from: {} };
    if (operating?.exclusion) entry.exclusion = operating.exclusion;
    if (operating && !operating.exclusion) {
      const priceAsOf = operating.priceAsOf ?? SAVED_MULTIPLES_PRICE_DATE;
      entry.figures.evEbitda = operating.multiples.evEbitda;
      entry.from.evEbitda = { file: "peer-multiples.json", priceAsOf };
      entry.priceAsOf = priceAsOf;
    }
    if (kind) {
      for (const [id, value] of Object.entries(kind.figures)) {
        if (id in entry.figures) continue;
        entry.figures[id] = value;
        entry.from[id] = { file: "kind-peer-figures.json", priceAsOf: kind.priceAsOf };
      }
      entry.priceAsOf ??= kind.priceAsOf;
    }
    out[ticker] = entry;
  }
  return out;
}

/**
 * The operating companies among a kind company's peers (TROW, BEN and IVZ among Ameriprise's), as comparables figures
 * at their saved prices, from peer-multiples.json, the one file that saves an operating company's multiples: P/E, and
 * P/B and dividend yield where the file has them. A peer with saved kind figures is not one of these. Kind "operating",
 * so a kind's comparables can tell them from its own.
 */
export function operatingPeerFigures(tickers: readonly string[]): Record<string, KindPeerFigures> {
  const out: Record<string, KindPeerFigures> = {};
  const kindFigures = kindPeerFigures(tickers);
  for (const raw of tickers) {
    const ticker = raw.toUpperCase();
    const saved = kindFigures[ticker] ? null : peerMultiples(ticker);
    if (!saved || saved.exclusion) continue;
    const { priceEarnings, priceToBook, dividendYield } = saved.multiples;
    out[ticker] = {
      ticker,
      name: saved.name,
      kind: "operating",
      price: saved.price,
      ...(saved.carriedAsOf ? { carriedAsOf: saved.carriedAsOf, carried: saved.carried } : {}),
      priceAsOf: saved.priceAsOf ?? SAVED_MULTIPLES_PRICE_DATE,
      figures: { priceEarnings, ...(priceToBook !== undefined ? { priceToBook } : {}), ...(dividendYield !== undefined ? { dividendYield } : {}) },
    };
  }
  return out;
}

/** `carriedRate`: a carried issuer's (src/data/universe/carried.ts), the rate its last good release valued it on. */
export async function assembleKindWorkspace(kind: SectorKind, company: CompanyFinancials, quote: MarketQuote | null, sources: DataSourceInfo,
  carriedRate?: { value: number; asOf: string; source: string; url: string }): Promise<KindWorkspaceData> {
  const ticker = company.identity.ticker;
  const entry = universeEntry(ticker);
  const riskFree = carriedRate ? { ...carriedRate, live: false } : sources.demoFinancials ? { ...RISK_FREE_RATE_SNAPSHOT, live: false } : await riskFreeRate();
  const peers = startingPeers(ticker, company.identity.sic).tickers.filter((t) => !peerMultiples(t)?.exclusion);
  const beta = leveredPeerBeta(peers, (t) => regressionBeta(t, quote?.asOf ?? null));
  const spec = specFor(kind);
  const context: KindContext = {
    ticker,
    group: entry?.group ?? null,
    reference: {
      riskFreeRate: riskFree.value,
      riskFreeAsOf: riskFree.asOf,
      equityRiskPremium: EQUITY_RISK_PREMIUM.value,
      peerBeta: beta?.value ?? null,
      peerBetaBasis: beta?.basis ?? "Fewer than three peers have a measured beta: the market's 1.0 stands in",
      peers,
      // The peers' own kind figures, and an operating peer's P/E (and P/B, yield) from the saved operating multiples.
      peerFigures: { ...operatingPeerFigures(peers), ...kindPeerFigures(peers) },
      ...(spec.benchmarkTickers?.length ? { benchmarks: benchmarkFigures(spec.benchmarkTickers) } : {}),
    },
    // The company's own deal (as a target) is left out, as the operating precedents leave it out.
    deals: kindDeals(kind).filter((deal) => deal.targetTicker !== ticker && deal.filing.cik !== (company.identity.cik ?? "")),
  };
  const defaults = spec.defaults(company, quote, context);
  return {
    kind,
    company,
    quote,
    context,
    defaults,
    referenceNotes: [
      { label: "Risk-free rate", value: riskFree.value, asOf: riskFree.asOf, source: riskFree.source, url: riskFree.url },
      { label: "Equity risk premium", value: EQUITY_RISK_PREMIUM.value, asOf: EQUITY_RISK_PREMIUM.asOf, source: EQUITY_RISK_PREMIUM.source, url: EQUITY_RISK_PREMIUM.url },
    ],
    sources,
    coverage: entry ? { state: entry.state, note: entry.note ?? null, review: entry.review ?? null } : null,
    peerCandidates: kindCompanies(kind).filter((peer) => peer.ticker !== ticker).map((peer) => ({ ...peer, group: UNIVERSE.entries.find((e) => e.ticker === peer.ticker)?.group ?? null })),
  };
}
