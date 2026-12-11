// The 18 insurers as their pages open: each saved snapshot, its saved price, its starting peers' saved figures and the
// insurer deals, evaluated on the spec's defaults. For the views' tests (tables and workbook), which read real saved data.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "@/data/providers/demo";
import { KIND_DEALS } from "@/data/precedents/kinds";
import peerFile from "@/data/reference/kind-peer-figures.json";
import { universeEntry } from "@/data/universe";
import { insurerSpec, type InsurerResults, type InsurerSettings } from "@/workspace/kinds/insurer";
import { startingPeers } from "@/workspace/peers";
import type { KindContext, KindDefaults, KindPeerFigures } from "@/workspace/kinds/types";

export const INSURERS = ["ACGL", "ALL", "CB", "CINF", "HIG", "PGR", "TRV", "WRB", "EG", "AIG", "AIZ", "L", "AFL", "GL", "MET", "PFG", "PRU", "AMP"];

const PEERS = (peerFile as unknown as { companies: Record<string, KindPeerFigures> }).companies;

export interface InsurerCase {
  ticker: string;
  snapshot: CompanySnapshot;
  context: KindContext;
  defaults: KindDefaults<InsurerSettings>;
  results: InsurerResults;
}

export function insurerCase(ticker: string): InsurerCase {
  const path = fileURLToPath(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url));
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as CompanySnapshot;
  const peers = startingPeers(ticker, snapshot.financials.identity.sic).tickers;
  const peerFigures: Record<string, KindPeerFigures> = {};
  for (const peer of peers) if (PEERS[peer]) peerFigures[peer] = PEERS[peer]!;
  const context: KindContext = {
    ticker,
    group: universeEntry(ticker)?.group ?? null,
    reference: { riskFreeRate: 0.0425, riskFreeAsOf: "2026-12-08", equityRiskPremium: 0.0433, peerBeta: 1.0, peerBetaBasis: "Illustrative beta for the views' tests", peers, peerFigures },
    deals: KIND_DEALS.insurer.filter((deal) => deal.targetTicker !== ticker),
  };
  const defaults = insurerSpec.defaults(snapshot.financials, snapshot.quote, context);
  const results = insurerSpec.evaluate(snapshot.financials, snapshot.quote, defaults.settings, context);
  return { ticker, snapshot, context, defaults, results };
}

/** A peer's saved figures, as /api/kind-peer returns them. */
export const savedPeer = (ticker: string): KindPeerFigures | null => PEERS[ticker] ?? null;
