// The 26 banks as their pages open: each saved snapshot, its saved price, its starting peers' saved figures and the
// bank deals, evaluated on the spec's defaults. For the views' tests (tables and workbook), which read real saved data.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "@/data/providers/demo";
import { KIND_DEALS } from "@/data/precedents/kinds";
import peerFile from "@/data/reference/kind-peer-figures.json";
import { bankSpec, type BankResults, type BankSettings } from "@/workspace/kinds/bank";
import { startingPeers } from "@/workspace/peers";
import type { KindContext, KindDefaults, KindPeerFigures } from "@/workspace/kinds/types";

export const BANKS = ["JPM", "BAC", "C", "WFC", "USB", "PNC", "TFC", "CFG", "FITB", "HBAN", "KEY", "MTB", "RF", "BNY", "NTRS", "STT", "AXP", "COF", "SYF", "GS", "MS", "SCHW", "RJF", "IBKR", "HOOD", "RKT"];

const PEERS = (peerFile as unknown as { companies: Record<string, KindPeerFigures> }).companies;

export interface BankCase {
  ticker: string;
  snapshot: CompanySnapshot;
  context: KindContext;
  defaults: KindDefaults<BankSettings>;
  results: BankResults;
}

export function bankCase(ticker: string): BankCase {
  const path = fileURLToPath(new URL(`../../../src/data/demo/${ticker}.json`, import.meta.url));
  const snapshot = JSON.parse(readFileSync(path, "utf8")) as CompanySnapshot;
  const peers = startingPeers(ticker, snapshot.financials.identity.sic).tickers;
  const peerFigures: Record<string, KindPeerFigures> = {};
  for (const peer of peers) if (PEERS[peer]) peerFigures[peer] = PEERS[peer]!;
  const context: KindContext = {
    ticker,
    group: null,
    reference: { riskFreeRate: 0.0425, riskFreeAsOf: "2026-12-08", equityRiskPremium: 0.0433, peerBeta: 1.1, peerBetaBasis: "Illustrative beta for the views' tests", peers, peerFigures },
    deals: KIND_DEALS.bank.filter((deal) => deal.targetTicker !== ticker),
  };
  const defaults = bankSpec.defaults(snapshot.financials, snapshot.quote, context);
  const results = bankSpec.evaluate(snapshot.financials, snapshot.quote, defaults.settings, context);
  return { ticker, snapshot, context, defaults, results };
}

/** A peer's saved figures, as /api/kind-peer returns them. */
export const savedPeer = (ticker: string): KindPeerFigures | null => PEERS[ticker] ?? null;
