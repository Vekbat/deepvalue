// =============================================================================
// LOADING A COMPANY OF A KIND OTHER THAN OPERATING
// Server-side: the reference figures, the starting peers and their saved
// figures, and the kind's starting assumptions. Nothing is fetched on saved
// data, the risk-free rate included.
// =============================================================================

import "server-only";
import type { DataSourceInfo } from "@/components/workspace/WorkspaceProvider";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { EQUITY_RISK_PREMIUM, RISK_FREE_RATE_SNAPSHOT, riskFreeRate } from "@/data/reference";
import { regressionBeta } from "@/data/reference/betas";
import { kindCompanies, kindPeerFigures } from "@/data/reference/kindPeerFigures";
import { kindDeals } from "@/data/precedents/kinds";
import type { SectorKind } from "@/data/sector";
import { UNIVERSE, universeEntry } from "@/data/universe";
import { startingPeers } from "../peers";
import type { KindWorkspaceData } from "./data";
import { specFor } from "./index";
import { leveredPeerBeta } from "./shared";
import type { KindContext } from "./types";

export async function assembleKindWorkspace(kind: SectorKind, company: CompanyFinancials, quote: MarketQuote | null, sources: DataSourceInfo): Promise<KindWorkspaceData> {
  const ticker = company.identity.ticker;
  const entry = universeEntry(ticker);
  const riskFree = sources.demoFinancials ? { ...RISK_FREE_RATE_SNAPSHOT, live: false } : await riskFreeRate();
  const peers = startingPeers(ticker, company.identity.sic).tickers;
  const beta = leveredPeerBeta(peers, regressionBeta);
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
      peerFigures: kindPeerFigures(peers),
    },
    // The company's own deal (as a target) is left out, as the operating precedents leave it out.
    deals: kindDeals(kind).filter((deal) => deal.targetTicker !== ticker && deal.filing.cik !== (company.identity.cik ?? "")),
  };
  const defaults = specFor(kind).defaults(company, quote, context);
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
    peerCandidates: kindCompanies(kind).filter((peer) => peer.ticker !== ticker).map((peer) => ({ ticker: peer.ticker, name: peer.name, group: UNIVERSE.entries.find((e) => e.ticker === peer.ticker)?.group ?? null })),
  };
}
