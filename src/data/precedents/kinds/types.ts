// A precedent deal for a kind other than operating: the target's own filing carries the price, and each multiple is
// the financial adviser's, quoted in its words (scripts/precedents/<kind>.ts builds them; SEC filings only).

import type { SectorKind } from "@/data/sector";

export interface KindDealQuote {
  /** The multiple the quote states, by its id (e.g. "priceToTangibleBook"). */
  metric: string;
  /** The adviser's words, copied exactly from the filing. */
  words: string;
}

export interface KindDeal {
  id: string;
  kind: SectorKind;
  target: string;
  targetTicker?: string;
  acquirer: string;
  /** Announced, ISO date. */
  announced: string;
  /** The filing that states the price and the adviser's multiples (a merger proxy or S-4). */
  filing: { cik: string; accession: string; form: string; filed: string; url: string };
  /** Equity value of the deal, in dollars. */
  equityValue: number | null;
  /** Each multiple by id: priceToTangibleBook, priceEarnings, coreDepositPremium (banks); priceToBook (insurers);
   *  capRate, priceToFfo (REITs); percentOfAum, evEbitda, priceEarnings (managers). Fractions for rates (0.055),
   *  multiples as is (1.8). */
  multiples: Record<string, number>;
  /** For an earnings multiple, whether the adviser used the last twelve months' or forward earnings, by multiple id. */
  basis?: Record<string, "ltm" | "forward">;
  /** True where equityValue is derived (per-share price × shares), not stated by the adviser. */
  equityValueDerived?: boolean;
  /** Quotes may also carry metric "equityValue" (the adviser's aggregate-value words), which has no multiple. */
  quotes: KindDealQuote[];
  /** Parts deals only: the family of company the deal is a reference for ("altManager" or "conglomerate"). */
  partsFamily?: "altManager" | "conglomerate";
  /** One sentence a reader needs beside the deal (whose adviser, what the target is, what a figure is on). */
  note?: string;
}
