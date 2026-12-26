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
  /** US dollars per unit of its currency at fxDate (1 for US dollars). */
  usdPerUnit: number;
  priceDate: string;
  /** Absent in the historical Dec 8 capture, which did not preserve separate dates. */
  fxDate?: string | null;
  ownershipAsOf?: string;
  ownershipFiled?: string;
  /** Only a documented issuer publication time. Vendor reads use sharesObservedBy. */
  sharesPublished?: string;
  /** If the publication instant is unknown, the latest possible availability and its capture run. */
  sharesObservedBy?: string;
  /** The legacy-2026-12-11 marker identifies pre-workflow observations, without a GitHub run. */
  sharesObservationRun?: string;
  closure?: string | null;
  /** Shares (or units) outstanding, and the date they are stated at. */
  shares: number;
  sharesAsOf: string;
  /** What the source now lists instead, where nothing dates it before the close: `shares` is then the last count that was. */
  sharesHeld?: { asOf: string; count: number };
  /** The parent's share of the subsidiary, from the filing quoted. */
  parentShare: number;
  ownershipSource: string;
  /** (1 − parent's share) × shares × price × US dollars per unit. */
  minorityValueUsd: number;
}

export interface ListedMinorityFile {
  source: string;
  retrieved: string;
  parents: Record<string, ListedMinority>;
}

export const LISTED_MINORITIES = file as ListedMinorityFile;

export function listedMinority(ticker: string): ListedMinority | null {
  const key = ticker.trim().toUpperCase();
  const claim = Object.hasOwn(LISTED_MINORITIES.parents, key) ? LISTED_MINORITIES.parents[key] : null;
  if (!claim && ["LVS", "WYNN", "MGM", "MPC", "XOM", "NWSA"].includes(key)) {
    throw Error(key + " missing listed minority claim");
  }
  return claim;
}
