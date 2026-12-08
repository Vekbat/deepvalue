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
 * The peers each saved company starts with: five or six companies in the same
 * business, chosen as an analyst would start a set. Where the closest peers are
 * not among the 25 saved companies they are drawn from outside them, and their
 * figures are saved too (src/data/demo/peers.json) so the set works with no
 * keys. A starting point only: the peers are the analyst's to change.
 */
export const STARTING_PEERS: Record<string, { group: string; tickers: readonly string[] }> = {
  AAPL: { group: "Large technology platforms", tickers: ["MSFT", "GOOGL", "META", "AMZN", "NVDA"] },
  MSFT: { group: "Large technology platforms", tickers: ["AAPL", "GOOGL", "AMZN", "META", "ORCL", "CRM"] },
  GOOGL: { group: "Large technology platforms", tickers: ["META", "MSFT", "AMZN", "AAPL", "NFLX"] },
  AMZN: { group: "Large technology platforms", tickers: ["MSFT", "GOOGL", "META", "WMT", "COST"] },
  META: { group: "Advertising-led platforms", tickers: ["GOOGL", "MSFT", "AMZN", "PINS", "NFLX"] },
  NVDA: { group: "Semiconductors", tickers: ["AMD", "AVGO", "QCOM", "TXN", "MU"] },
  NFLX: { group: "Media and streaming", tickers: ["DIS", "CMCSA", "FOXA", "GOOGL", "META"] },
  CRM: { group: "Enterprise software", tickers: ["ORCL", "ADBE", "NOW", "WDAY", "INTU"] },
  DIS: { group: "Media and entertainment", tickers: ["CMCSA", "NFLX", "FOXA", "LYV", "TKO"] },
  COST: { group: "Mass merchants and grocers", tickers: ["WMT", "TGT", "BJ", "DG", "DLTR"] },
  WMT: { group: "Mass merchants and grocers", tickers: ["COST", "TGT", "BJ", "DG", "AMZN"] },
  HD: { group: "Home improvement and home goods", tickers: ["LOW", "TSCO", "FND", "BBY", "WSM"] },
  MCD: { group: "Restaurants", tickers: ["SBUX", "YUM", "CMG", "DRI", "QSR"] },
  SBUX: { group: "Restaurants", tickers: ["MCD", "CMG", "YUM", "DRI", "DPZ"] },
  NKE: { group: "Footwear and apparel", tickers: ["LULU", "DECK", "UAA", "VFC", "CROX"] },
  PG: { group: "Household and personal products", tickers: ["CL", "KMB", "CHD", "CLX", "KO"] },
  KO: { group: "Beverages and snacks", tickers: ["PEP", "KDP", "MNST", "PG", "MDLZ"] },
  PEP: { group: "Beverages and snacks", tickers: ["KO", "KDP", "MNST", "MDLZ", "MKC"] },
  JNJ: { group: "Pharmaceuticals and medical products", tickers: ["PFE", "MRK", "ABBV", "BMY", "ABT"] },
  UNH: { group: "Managed care", tickers: ["ELV", "CI", "HUM", "CVS", "CNC"] },
  HCA: { group: "Hospital operators", tickers: ["THC", "UHS", "CYH", "ENSG", "ACHC"] },
  CAT: { group: "Machinery", tickers: ["DE", "CMI", "PCAR", "ITW", "HON"] },
  ITW: { group: "Diversified industrials", tickers: ["EMR", "DOV", "PH", "HON", "MMM"] },
  LMT: { group: "Defence", tickers: ["NOC", "GD", "RTX", "LHX", "HII"] },
  UNP: { group: "Railroads and freight", tickers: ["CSX", "NSC", "ODFL", "JBHT", "CHRW"] },
};

/** The companies a starting set reaches outside the 25 saved ones: their figures are saved on their own. */
export function outsidePeers(saved: readonly string[]): string[] {
  const inside = new Set(saved);
  return [...new Set(Object.values(STARTING_PEERS).flatMap((entry) => entry.tickers))].filter((ticker) => !inside.has(ticker)).sort();
}

/** The peers a company starts with. Empty for a company with no saved set. */
export function startingPeers(ticker: string): { group: string | null; tickers: string[] } {
  const entry = STARTING_PEERS[ticker.toUpperCase()];
  return entry ? { group: entry.group, tickers: [...entry.tickers] } : { group: null, tickers: [] };
}
