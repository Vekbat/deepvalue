// =============================================================================
// PRECEDENT TRANSACTIONS
// Values a company from what acquirers paid in comparable deals. Pure.
// =============================================================================

import { statistics, type Statistics } from "../shared/statistics";

export type ConsiderationType = "cash" | "stock" | "mixed" | "unknown";

export interface Deal {
  /** Stable identifier, unique within a table. */
  id: string;
  target: string;
  acquirer: string;
  /** Date the deal was announced, ISO format. */
  announced: string;
  /** What the acquirer paid for the whole business, including debt assumed. */
  enterpriseValue: number | null;
  equityValue: number | null;
  /** The target's revenue and EBITDA for the twelve months before the deal. */
  revenue: number | null;
  ebitda: number | null;
  /** Offer price over the target's share price before the deal, as a decimal. */
  premium: number | null;
  consideration: ConsiderationType;
  /** Where the terms came from: a filing link, or a note. */
  source?: string;
  /** True for illustrative entries that ship with the app. Shown as sample data wherever they appear. */
  sample?: boolean;
  /** Library outcomes are sourced separately from announcement terms. */
  outcome?: { status: "Completed" | "Terminated" | "Pending" | "Unverified"; date?: string; reported?: boolean; source?: string };
}

export function dealStatus(deal: Deal): string {
  if (deal.sample) return "Sample";
  return deal.outcome?.status ?? (deal.id.startsWith("lib-") ? "Unverified" : "Analyst entry");
}

/** Only verified completions qualify from the library. Analyst inputs are a separate, explicitly labeled basis. */
export function includedInPrecedents(deal: Deal): boolean {
  const status = dealStatus(deal);
  return status === "Completed" || status === "Analyst entry" || status === "Sample";
}

export type DealMultipleKind = "evRevenue" | "evEbitda";

export const DEAL_MULTIPLE_KINDS: readonly DealMultipleKind[] = ["evRevenue", "evEbitda"];

export const DEAL_MULTIPLE_LABEL: Record<DealMultipleKind, string> = {
  evRevenue: "EV / Revenue",
  evEbitda: "EV / EBITDA",
};

const finite = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

const ratio = (numerator: number | null, denominator: number | null): number | null =>
  finite(numerator) && finite(denominator) && denominator > 0 && numerator > 0 ? numerator / denominator : null;

/**
 * Above this, an EBITDA multiple says the target's EBITDA was thin (a business
 * investing for growth, or one in a bad year), not what the buyer paid for its
 * earnings. Bankers mark it NM, not meaningful, and leave it out of the range.
 */
export const NM_EBITDA_MULTIPLE = 35;

/** True when a deal's EV / EBITDA is above the not-meaningful line. */
export function ebitdaNotMeaningful(deal: Pick<Deal, "enterpriseValue" | "ebitda">): boolean {
  const multiple = ratio(deal.enterpriseValue, deal.ebitda);
  return multiple !== null && multiple > NM_EBITDA_MULTIPLE;
}

export function dealMultiples(deal: Deal): Record<DealMultipleKind, number | null> {
  const evEbitda = ratio(deal.enterpriseValue, deal.ebitda);
  return {
    evRevenue: ratio(deal.enterpriseValue, deal.revenue),
    evEbitda: evEbitda !== null && evEbitda > NM_EBITDA_MULTIPLE ? null : evEbitda,
  };
}

export interface PrecedentSubject {
  revenue: number | null;
  ebitda: number | null;
  netDebtAndOtherClaims: number | null;
  dilutedShares: number | null;
  /** Share price before any offer; needed only for the premium method. */
  sharePrice: number | null;
}

export interface PrecedentRange {
  method: DealMultipleKind | "premium";
  label: string;
  /** Value per share at the deals' lower quartile, median and upper quartile. */
  low: number;
  mid: number;
  high: number;
  /** The multiples or premiums applied. */
  applied: { low: number; mid: number; high: number };
}

export interface PrecedentsResult {
  deals: (Deal & { multiples: Record<DealMultipleKind, number | null>; ebitdaNotMeaningful: boolean })[];
  statistics: Record<DealMultipleKind | "premium", Statistics | null>;
  implied: PrecedentRange[];
  notes: string[];
}

/** The fewest deals a method needs before its quartiles mean anything. */
export const MINIMUM_DEALS = 3;

export function calculatePrecedents(subject: PrecedentSubject, entries: Deal[]): PrecedentsResult {
  const all = entries.map((deal) => ({ ...deal, multiples: dealMultiples(deal), ebitdaNotMeaningful: ebitdaNotMeaningful(deal) }));
  // Keep excluded announcements inspectable, including their original terms.
  const deals = all.filter(includedInPrecedents);
  const stats = {
    evRevenue: statistics(deals.map((deal) => deal.multiples.evRevenue)),
    evEbitda: statistics(deals.map((deal) => deal.multiples.evEbitda)),
    premium: statistics(deals.map((deal) => deal.premium)),
  };

  const implied: PrecedentRange[] = [];
  const notes: string[] = [];
  const completed = deals.filter((deal) => dealStatus(deal) === "Completed").length;
  const analyst = deals.filter((deal) => dealStatus(deal) === "Analyst entry").length;
  const excluded = all.length - deals.length;
  if (completed || excluded) {
    notes.push(`Library outcomes · ${completed} completed, ${excluded} excluded. Only completed library acquisitions enter the valuation, using terms at announcement.`);
  }
  if (excluded) {
    const announcements = all.filter((deal) => deal.id.startsWith("lib-"));
    if (announcements.length >= MINIMUM_DEALS) {
      const benchmark = (summary: Statistics | null, premium = false) => {
        const n = summary?.count ?? 0;
        if (!summary || n < MINIMUM_DEALS) return `insufficient (n=${n})`;
        return `${premium ? (summary.median * 100).toFixed(2) + "%" : summary.median.toFixed(2) + "×"} (n=${n})`;
      };
      notes.push(`For comparison only · All ${announcements.length} library announcements, including excluded offers, have median EV / EBITDA ${benchmark(statistics(announcements.map((deal) => deal.multiples.evEbitda)))} and offer premium ${benchmark(statistics(announcements.map((deal) => deal.premium)), true)}.`);
    }
  }
  if (analyst) notes.push(`Analyst entries included · ${analyst}. Verify their terms and completion separately.`);
  const notMeaningful = deals.filter((deal) => deal.ebitdaNotMeaningful).length;
  if (notMeaningful > 0) {
    notes.push(`EV / EBITDA: ${notMeaningful} of ${deals.length} deals are above ${NM_EBITDA_MULTIPLE}x and are left out as not meaningful.`);
  }
  const shares = finite(subject.dilutedShares) && subject.dilutedShares > 0 ? subject.dilutedShares : null;
  const otherClaims = subject.netDebtAndOtherClaims;

  for (const kind of DEAL_MULTIPLE_KINDS) {
    const summary = stats[kind];
    const label = DEAL_MULTIPLE_LABEL[kind];
    const base = kind === "evRevenue" ? subject.revenue : subject.ebitda;
    if (!summary || summary.count < MINIMUM_DEALS) {
      notes.push(`${label}: ${summary?.count ?? 0} of ${deals.length} deals have this multiple; at least ${MINIMUM_DEALS} are needed.`);
      continue;
    }
    if (!finite(base) || base <= 0) {
      notes.push(`${label}: the company's own figure is zero, negative or missing, so the multiple cannot be applied.`);
      continue;
    }
    if (!shares) {
      notes.push(`${label}: the diluted share count is unknown, so no value per share can be stated.`);
      continue;
    }
    if (!finite(otherClaims)) {
      notes.push(`${label}: net debt and other claims are unknown, so enterprise value cannot be converted to equity.`);
      continue;
    }
    const perShare = (multiple: number): number => (base * multiple - otherClaims) / shares;
    implied.push({
      method: kind,
      label,
      low: perShare(summary.lowerQuartile),
      mid: perShare(summary.median),
      high: perShare(summary.upperQuartile),
      applied: { low: summary.lowerQuartile, mid: summary.median, high: summary.upperQuartile },
    });
  }

  const premiums = stats.premium;
  if (premiums && premiums.count >= MINIMUM_DEALS) {
    if (finite(subject.sharePrice) && subject.sharePrice > 0) {
      const price = subject.sharePrice;
      implied.push({
        method: "premium",
        label: "Offer premium",
        low: price * (1 + premiums.lowerQuartile),
        mid: price * (1 + premiums.median),
        high: price * (1 + premiums.upperQuartile),
        applied: { low: premiums.lowerQuartile, mid: premiums.median, high: premiums.upperQuartile },
      });
    } else {
      notes.push("Offer premium: no share price is available to apply the premiums to.");
    }
  } else {
    notes.push(`Offer premium: ${premiums?.count ?? 0} of ${deals.length} deals state a premium; at least ${MINIMUM_DEALS} are needed.`);
  }

  return { deals: all, statistics: stats, implied, notes };
}

/**
 * The deal ranges for the football field. EV / Revenue joins EV / EBITDA when
 * EBITDA multiples are thin: fewer than half the deals that state a revenue
 * multiple state a meaningful EBITDA one, or there is no EBITDA range at all.
 */
export function chartedPrecedentRanges(result: PrecedentsResult): PrecedentRange[] {
  const ebitdaCount = result.statistics.evEbitda?.count ?? 0;
  const revenueCount = result.statistics.evRevenue?.count ?? 0;
  const hasEbitda = result.implied.some((range) => range.method === "evEbitda");
  const revenueToo = !hasEbitda || ebitdaCount < revenueCount / 2;
  return result.implied.filter((range) => range.method !== "evRevenue" || revenueToo);
}
