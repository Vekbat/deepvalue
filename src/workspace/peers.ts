// =============================================================================
// PEERS
// Turns a company's statements into what the comparables engine reads, and
// names the saved companies that sit beside each other. Pure.
// =============================================================================

import type { Peer, Subject, TradingMetrics } from "@/engines/comps/engine";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import type { PeerSources } from "./peerSources";

const finite = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/** The latest twelve months of earnings and the latest balance sheet, as plain figures in dollars. */
export interface PeerFigures {
  ticker: string;
  name: string;
  /** What the earnings figures cover, e.g. "LTM Sep 2026" or "FY2025". */
  period: string;
  revenue: number | null;
  ebitda: number | null;
  ebit: number | null;
  netIncome: number | null;
  /** Net debt plus noncontrolling interests and preferred stock: what ranks ahead of the common equity. */
  netDebtAndOtherClaims: number | null;
  dilutedShares: number | null;
  /** The filing or formula behind each figure, when it has been worked out. */
  sources?: PeerSources;
}

export function peerFigures(financials: HistoricalFinancials, name: string, period: string): PeerFigures {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);

  const netDebt =
    finite(sheet?.netDebt) ??
    (finite(sheet?.totalDebt) !== null ? finite(sheet?.totalDebt)! - (finite(sheet?.cashAndCashEquivalents) ?? 0) : null);
  const otherClaims = (finite(sheet?.minorityInterest) ?? 0) + (finite(sheet?.preferredStock) ?? 0);

  return {
    ticker: financials.symbol,
    name,
    period,
    revenue: finite(income?.revenue),
    ebitda: finite(income?.ebitda),
    ebit: finite(income?.operatingIncome),
    netIncome: finite(income?.netIncome),
    netDebtAndOtherClaims: netDebt === null ? null : netDebt + otherClaims,
    dilutedShares: finite(income?.weightedAverageSharesOutDiluted),
  };
}

/** Equity market value at a share price. Null without a price or a share count. */
export function marketValue(figures: PeerFigures, price: number | null): number | null {
  return price !== null && price > 0 && figures.dilutedShares !== null && figures.dilutedShares > 0
    ? price * figures.dilutedShares
    : null;
}

export function tradingMetrics(figures: PeerFigures, price: number | null): TradingMetrics {
  return {
    marketValue: marketValue(figures, price),
    netDebtAndOtherClaims: figures.netDebtAndOtherClaims,
    revenue: figures.revenue,
    ebitda: figures.ebitda,
    ebit: figures.ebit,
    netIncome: figures.netIncome,
  };
}

export function asPeer(figures: PeerFigures, price: number | null): Peer {
  return { ticker: figures.ticker, name: figures.name, ...tradingMetrics(figures, price) };
}

export function asSubject(figures: PeerFigures): Subject {
  return {
    revenue: figures.revenue,
    ebitda: figures.ebitda,
    ebit: figures.ebit,
    netIncome: figures.netIncome,
    netDebtAndOtherClaims: figures.netDebtAndOtherClaims,
    dilutedShares: figures.dilutedShares,
  };
}

/**
 * The saved companies, grouped as an analyst would start a peer set. A starting
 * point only: the peers are the analyst's to change.
 */
export const SAVED_PEER_GROUPS: { name: string; tickers: readonly string[] }[] = [
  { name: "Large technology platforms", tickers: ["AAPL", "MSFT", "GOOGL", "AMZN", "META", "NVDA", "NFLX", "CRM"] },
  { name: "Retail and restaurants", tickers: ["WMT", "COST", "HD", "MCD", "SBUX", "NKE"] },
  { name: "Consumer staples", tickers: ["PG", "KO", "PEP"] },
  { name: "Health care", tickers: ["JNJ", "UNH", "HCA"] },
  { name: "Industrials and transport", tickers: ["CAT", "ITW", "LMT", "UNP"] },
];

/** The saved companies that start as a company's peers: the rest of its group. Empty when it is in none. */
export function startingPeers(ticker: string): { group: string | null; tickers: string[] } {
  const symbol = ticker.toUpperCase();
  const group = SAVED_PEER_GROUPS.find((entry) => entry.tickers.includes(symbol));
  return group
    ? { group: group.name, tickers: group.tickers.filter((entry) => entry !== symbol) }
    : { group: null, tickers: [] };
}
