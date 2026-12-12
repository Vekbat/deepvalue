// =============================================================================
// TRADING COMPARABLES
// Values a company from the multiples its peers trade at. Pure.
//
// All amounts are in the same currency unit (whole dollars throughout the app);
// only ratios leave this file, so the unit cancels.
// =============================================================================

import { statistics, type Statistics } from "../shared/statistics";

/** What is needed from a company to compute its trading multiples. */
export interface TradingMetrics {
  /** Equity market value: share price × diluted shares. */
  marketValue: number | null;
  /** Total debt less cash, plus noncontrolling interests and preferred stock. */
  netDebtAndOtherClaims: number | null;
  revenue: number | null;
  ebitda: number | null;
  /** Operating income. */
  ebit: number | null;
  netIncome: number | null;
}

export interface Peer extends TradingMetrics {
  ticker: string;
  name: string;
}

export type MultipleKind = "evRevenue" | "evEbitda" | "evEbit" | "priceEarnings";

export const MULTIPLE_KINDS: readonly MultipleKind[] = ["evRevenue", "evEbitda", "evEbit", "priceEarnings"];

export const MULTIPLE_LABEL: Record<MultipleKind, string> = {
  evRevenue: "EV / Revenue",
  evEbitda: "EV / EBITDA",
  evEbit: "EV / EBIT",
  priceEarnings: "P / E",
};

export type Multiples = Record<MultipleKind, number | null>;

const finite = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** Enterprise value: equity market value plus net debt and the other claims that rank ahead of equity. */
export function enterpriseValue(metrics: TradingMetrics): number | null {
  if (!finite(metrics.marketValue)) return null;
  return finite(metrics.netDebtAndOtherClaims) ? metrics.marketValue + metrics.netDebtAndOtherClaims : null;
}

/**
 * A multiple is only meaningful on a positive denominator: a company with
 * negative EBITDA has no EV/EBITDA, not a negative one.
 */
const ratio = (numerator: number | null, denominator: number | null): number | null =>
  finite(numerator) && finite(denominator) && denominator > 0 && numerator > 0 ? numerator / denominator : null;

export function tradingMultiples(metrics: TradingMetrics): Multiples {
  const value = enterpriseValue(metrics);
  return {
    evRevenue: ratio(value, metrics.revenue),
    evEbitda: ratio(value, metrics.ebitda),
    evEbit: ratio(value, metrics.ebit),
    priceEarnings: ratio(metrics.marketValue, metrics.netIncome),
  };
}

/** What the valuation needs from the company being valued. */
export interface Subject {
  revenue: number | null;
  ebitda: number | null;
  ebit: number | null;
  netIncome: number | null;
  netDebtAndOtherClaims: number | null;
  dilutedShares: number | null;
}

export interface ImpliedValue {
  /** The peer multiple applied. */
  multiple: number;
  enterpriseValue: number | null;
  equityValue: number;
  /** Null when the share count is unknown. */
  perShare: number | null;
}

export interface ImpliedRange {
  kind: MultipleKind;
  /** At the peers' lower quartile, median and upper quartile. */
  low: ImpliedValue;
  mid: ImpliedValue;
  high: ImpliedValue;
}

export interface CompsResult {
  peers: (Peer & { enterpriseValue: number | null; multiples: Multiples })[];
  statistics: Record<MultipleKind, Statistics | null>;
  /** One range per multiple that can be applied to the subject. */
  implied: ImpliedRange[];
  /** Why a multiple produced no range, in plain words. */
  notes: string[];
}

function impliedValue(kind: MultipleKind, multiple: number, subject: Subject): ImpliedValue | null {
  const measure: Record<MultipleKind, number | null> = {
    evRevenue: subject.revenue,
    evEbitda: subject.ebitda,
    evEbit: subject.ebit,
    priceEarnings: subject.netIncome,
  };
  const base = measure[kind];
  if (!finite(base) || base <= 0) return null;

  const shares = finite(subject.dilutedShares) && subject.dilutedShares > 0 ? subject.dilutedShares : null;
  if (kind === "priceEarnings") {
    // An earnings multiple values the equity directly.
    const equityValue = base * multiple;
    return { multiple, enterpriseValue: null, equityValue, perShare: shares ? equityValue / shares : null };
  }
  const value = base * multiple;
  if (!finite(subject.netDebtAndOtherClaims)) return null;
  const equityValue = value - subject.netDebtAndOtherClaims;
  return { multiple, enterpriseValue: value, equityValue, perShare: shares ? equityValue / shares : null };
}

/** The fewest peers a multiple needs before its quartiles mean anything. */
export const MINIMUM_PEERS = 3;

export function calculateComps(subject: Subject, peers: Peer[]): CompsResult {
  const withMultiples = peers.map((peer) => ({
    ...peer,
    enterpriseValue: enterpriseValue(peer),
    multiples: tradingMultiples(peer),
  }));

  const stats = Object.fromEntries(
    MULTIPLE_KINDS.map((kind) => [kind, statistics(withMultiples.map((peer) => peer.multiples[kind]))]),
  ) as Record<MultipleKind, Statistics | null>;

  const implied: ImpliedRange[] = [];
  const notes: string[] = [];

  for (const kind of MULTIPLE_KINDS) {
    const summary = stats[kind];
    const label = MULTIPLE_LABEL[kind];
    if (!summary || summary.count < MINIMUM_PEERS) {
      notes.push(
        `${label}: only ${summary?.count ?? 0} of ${peers.length} peers have a meaningful multiple; at least ${MINIMUM_PEERS} are needed.`,
      );
      continue;
    }
    if (kind !== "priceEarnings" && !finite(subject.netDebtAndOtherClaims)) {
      notes.push(`${label}: net debt and other claims are unknown, so enterprise value cannot be converted to equity.`);
      continue;
    }
    const low = impliedValue(kind, summary.lowerQuartile, subject);
    const mid = impliedValue(kind, summary.median, subject);
    const high = impliedValue(kind, summary.upperQuartile, subject);
    if (!low || !mid || !high) {
      notes.push(`${label}: the company's own figure is zero, negative or missing, so the multiple cannot be applied.`);
      continue;
    }
    implied.push({ kind, low, mid, high });
  }

  return { peers: withMultiples, statistics: stats, implied, notes };
}
