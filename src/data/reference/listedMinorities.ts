// =============================================================================
// LISTED MINORITIES
// Parents whose noncontrolling interest is mostly a stake in a listed
// subsidiary: Sands China under Las Vegas Sands, MPLX under Marathon
// Petroleum, Imperial Oil under Exxon Mobil. The minority holders' claim is
// what their shares trade at, not the parent's P/E on their share of profit.
// Written by scripts/universe/listed-minorities.ts at the saved price date.
// =============================================================================

import file from "./listedMinorities.json";

export interface ListedMinority {
  subsidiary: string;
  /** Yahoo Finance symbol the price was read under. */
  symbol: string;
  currency: string;
  /** The subsidiary's closing price on the date, in its own currency. */
  price: number;
  /** US dollars per unit of its currency on the same date (1 for US dollars). */
  usdPerUnit: number;
  priceDate: string;
  /** Shares (or units) outstanding, and the date they are stated at. */
  shares: number;
  sharesAsOf: string;
  /** The parent's share of the subsidiary, from the filing quoted. */
  parentShare: number;
  ownershipSource: string;
  /** (1 − parent's share) × shares × price × US dollars per unit. */
  minorityValueUsd: number;
}

interface ListedMinorityFile {
  source: string;
  retrieved: string;
  parents: Record<string, ListedMinority>;
}

export const LISTED_MINORITIES = file as ListedMinorityFile;

export function listedMinority(ticker: string): ListedMinority | null {
  return LISTED_MINORITIES.parents[ticker.trim().toUpperCase()] ?? null;
}
