// =============================================================================
// RELATIVE VALUATION IN THE WORKSPACE
// Joins the peers and deals the analyst has chosen to the comparables and
// precedents engines, and turns their results into bars for the football
// field. Pure.
// =============================================================================

import { calculateComps, MINIMUM_PEERS, MULTIPLE_LABEL, type CompsResult, type MultipleKind } from "@/engines/comps/engine";
import type { MissingRange, ValuationRange } from "@/engines/football/engine";
import { calculatePrecedents, chartedPrecedentRanges, includedInPrecedents, MINIMUM_DEALS, type Deal, type PrecedentsResult } from "@/engines/precedents/engine";
import { withLibraryOutcome } from "@/data/precedents/library";
import type { WorkspaceInputs } from "./model";
import { asPeer, claimsAhead, subjectFigures, type PeerFigures } from "./peers";

const MILLION = 1_000_000;

/** A peer as it arrives from the server: its figures, and its share price when a market data source has one. */
export interface PeerData extends PeerFigures {
  /** A saved diagnostic row can remain available without entering any peer multiple. */
  exclusion?: string;
  /** True when multi-year historical returns span a spin-off or held-for-sale separation. */
  separatedBasis?: true;
  price: number | null;
  /** Where the price came from, for display. Null when there is none. */
  priceSource: string | null;
  priceAsOf: string | null;
  /**
   * Set only for an issuer the release carries (scripts/refresh/carried.ts): its figures and price are exactly its last
   * good release's, dated `priceAsOf`, which equals this; `carried` is the flag every surface shows for it.
   */
  carriedAsOf?: string;
  carried?: string;
}

/** The share price a peer is valued at: the market's when there is one, else the one typed. */
export function peerPrice(peer: PeerData, inputs: Pick<WorkspaceInputs, "peerPrices">): { price: number | null; typed: boolean } {
  if (peer.price !== null && peer.price > 0) return { price: peer.price, typed: false };
  const typed = inputs.peerPrices[peer.ticker];
  return typeof typed === "number" && typed > 0 ? { price: typed, typed: true } : { price: null, typed: false };
}

/** Keep the basis of a before-SBC multiple available for the calculation trace. */
export interface CompsFigures extends PeerFigures {
  ebitdaAfterStockComp?: number | null;
  claimsAdjustment?: number;
}

export interface CompsView {
  /** Exactly the figures used in the valuation, including the selected investment treatment. */
  subject: CompsFigures;
  result: CompsResult;
  /** The chosen peers whose figures have arrived, in the order chosen. */
  peers: (PeerData & CompsFigures)[];
  /** Chosen peers whose figures have not arrived (still loading, or failed). */
  waiting: string[];
  /** How many loaded peers have a share price to compute multiples from. */
  priced: number;
}

/** EBITDA before stock-based compensation, when the multiples are read on that basis. */
export function beforeStockComp<T extends PeerFigures>(figures: T, on: boolean): T {
  if (!on || figures.ebitda === null) return figures;
  return { ...figures, ebitda: figures.ebitda + Math.max(figures.stockCompensation ?? 0, 0) };
}

export function compsFor(
  rawSubject: PeerFigures,
  inputs: Pick<WorkspaceInputs, "peers" | "peerPrices"> & Partial<Pick<WorkspaceInputs, "investmentsAsCash" | "ebitdaBeforeStockComp">>,
  peerData: Record<string, PeerData | undefined>,
): CompsView {
  const asCash = inputs.investmentsAsCash ?? true;
  const beforeSbc = inputs.ebitdaBeforeStockComp ?? false;
  const adjusted = subjectFigures(beforeStockComp(rawSubject, beforeSbc), asCash);
  const claims = claimsAhead(adjusted, asCash);
  const subject: CompsFigures = {
    ...adjusted,
    netDebtAndOtherClaims: claims,
    ...(claims !== null && rawSubject.netDebtAndOtherClaims !== null && claims !== rawSubject.netDebtAndOtherClaims
      ? { claimsAdjustment: claims - rawSubject.netDebtAndOtherClaims } : {}),
    ...(beforeSbc ? { ebitdaAfterStockComp: rawSubject.ebitda } : {}),
  };
  const peers = inputs.peers
    .map((ticker) => peerData[ticker])
    .filter((peer): peer is PeerData => peer !== undefined && !peer.exclusion)
    .map((peer) => beforeSbc ? { ...beforeStockComp(peer, true), ebitdaAfterStockComp: peer.ebitda } : peer);
  const waiting = inputs.peers.filter((ticker) => peerData[ticker] === undefined);
  const priced = peers.filter((peer) => peerPrice(peer, inputs).price !== null).length;
  const result = calculateComps(
    subject,
    // The DCF's choice on long-term investments is the subject's own bridge. Each peer counts its own as cash, unless
    // they back its insurance reserves, which its figures already leave out.
    peers.map((peer) => asPeer(peer, peerPrice(peer, inputs).price, true)),
  );
  for (const ticker of inputs.peers) {
    const reason = peerData[ticker]?.exclusion;
    if (reason) result.notes.push(ticker + " excluded. " + reason);
  }
  return { result, subject, peers, waiting, priced };
}

/**
 * Deals are entered in $ millions, so the company's own figures are put in $
 * millions and millions of shares too. Its EBITDA is taken before stock-based
 * compensation, the adjusted basis the deals' EBITDA is on (as merger proxies
 * state it), whatever the setting for the trading comparables.
 */
export function precedentsFor(rawSubject: PeerFigures, deals: Deal[], sharePrice: number | null, investmentsAsCash = true): PrecedentsResult {
  const inMillions = (value: number | null): number | null => (value === null ? null : value / MILLION);
  const subject = subjectFigures(beforeStockComp(rawSubject, true), investmentsAsCash);
  return calculatePrecedents(
    {
      revenue: inMillions(subject.revenue),
      ebitda: inMillions(subject.ebitda),
      netDebtAndOtherClaims: inMillions(claimsAhead(subject, investmentsAsCash)),
      dilutedShares: inMillions(subject.dilutedShares),
      sharePrice,
    },
    deals.map(withLibraryOutcome),
  );
}

/** The comparables multiples shown on the football field; the Comps tab shows all four. */
export const CHART_MULTIPLES: readonly MultipleKind[] = ["evEbitda", "priceEarnings"];

/** Bars for the football field from the comparables and the precedents, and why any is missing. */
export function relativeRanges(
  comps: CompsView,
  precedents: PrecedentsResult,
  deals: Deal[],
): { ranges: ValuationRange[]; missing: MissingRange[] } {
  const ranges: ValuationRange[] = [];
  const missing: MissingRange[] = [];

  const chosen = comps.peers.length + comps.waiting.length;
  const usable = comps.result.implied.filter((range) => CHART_MULTIPLES.includes(range.kind) && range.low.perShare !== null);
  for (const range of usable) {
    ranges.push({
      id: `comps-${range.kind}`,
      method: "comps",
      label: `Comparables, ${MULTIPLE_LABEL[range.kind]}`,
      basis: `Lower to upper quartile of ${comps.result.statistics[range.kind]?.count ?? 0} peers`,
      low: range.low.perShare!,
      mid: range.mid.perShare,
      high: range.high.perShare!,
    });
  }
  if (usable.length === 0) {
    missing.push({
      id: "comps",
      method: "comps",
      label: "Trading comparables",
      reason:
        chosen === 0
          ? "No peers are chosen yet. Add them on the Comps tab."
          : comps.priced < MINIMUM_PEERS
            ? `${comps.priced} of ${chosen} peers have a share price; at least ${MINIMUM_PEERS} are needed. Enter prices on the Comps tab.`
            : "The peers' multiples cannot be applied to this company's figures. See the Comps tab.",
    });
  }

  // One sample deal is enough to mark the set: a range that leans on any invented deal is not evidence.
  const sample = deals.some((deal) => deal.sample);
  const dealRanges = chartedPrecedentRanges(precedents);
  for (const range of dealRanges) {
    ranges.push({
      id: `precedents-${range.method}`,
      method: "precedents",
      label: `${sample ? "Sample precedents" : "Precedents"}, ${range.label}`,
      basis: sample
        ? `${precedents.statistics[range.method]?.count ?? 0} invented deals: shows the method, not a value`
        : `Lower to upper quartile of ${precedents.statistics[range.method]?.count ?? 0} deals${range.method === "evRevenue" ? ", shown because few deals have a meaningful EBITDA multiple" : ""}`,
      ...(sample ? { illustrative: true } : {}),
      low: range.low,
      mid: range.mid,
      high: range.high,
    });
  }
  if (dealRanges.length === 0) {
    missing.push({
      id: "precedents",
      method: "precedents",
      label: "Precedent transactions",
      reason:
        deals.length === 0
          ? "No deals are entered yet. Add them on the Precedents tab."
          : `${deals.length} ${deals.length === 1 ? "deal is" : "deals are"} entered. ${precedents.deals.filter(includedInPrecedents).length} eligible. A method needs at least ${MINIMUM_DEALS} that state its figure.`,
    });
  }
  return { ranges, missing };
}
