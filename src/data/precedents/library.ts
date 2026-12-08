// The precedent transactions library: cash acquisitions of US-listed companies,
// each read from SEC filings by scripts/capture-precedents.ts. The offer price
// is checked against the announcement press release; the target's revenue,
// EBITDA and net debt are its own, as filed before the deal was announced.

import type { Deal } from "@/engines/precedents/engine";
import data from "./library.json";
import { industryGroupForSic, sectorForSic, type Sector } from "./sectors";
import type { LibraryDeal, PrecedentLibrary } from "./types";

export const PRECEDENT_LIBRARY = data as PrecedentLibrary;

const money = (value: number): string => `$${value.toFixed(2)}`;

/** A library entry as a deal in the precedents table, with where its figures came from. */
export function libraryDeal(entry: LibraryDeal): Deal {
  const debt = entry.debtTakenAsNone ? " The target filed no debt, so none is counted." : "";
  return {
    id: entry.id,
    target: entry.target,
    acquirer: entry.acquirer,
    announced: entry.announced,
    enterpriseValue: entry.enterpriseValue,
    equityValue: entry.equityValue,
    revenue: entry.revenue,
    ebitda: entry.ebitda,
    premium: entry.premium,
    consideration: entry.consideration,
    source: `${money(entry.offerPrice)} a share in cash, per the announcement filed with the SEC at ${entry.pressRelease}. Revenue, EBITDA and net debt: ${entry.targetName}'s ${entry.period} as filed before the announcement.${debt}`,
  };
}

/** The library's deals in a sector, newest first, leaving out the company being valued. */
export function libraryDealsIn(sector: Sector | "all", excludeCik?: string | null): Deal[] {
  return PRECEDENT_LIBRARY.deals
    .filter((entry) => (sector === "all" || entry.sector === sector) && entry.cik !== excludeCik)
    .map(libraryDeal);
}

/**
 * The library's deals closest to a company: those in its industry group when
 * there are at least `minimum` of them, otherwise every deal in its sector.
 */
export function libraryDealsFor(
  sic: string | null | undefined,
  excludeCik?: string | null,
  minimum = 3,
): { sector: Sector; group: string; deals: Deal[]; narrowed: boolean } {
  const sector = sectorForSic(sic);
  const group = industryGroupForSic(sic);
  const inGroup = PRECEDENT_LIBRARY.deals.filter((entry) => entry.cik !== excludeCik && industryGroupForSic(entry.sic) === group).map(libraryDeal);
  if (inGroup.length >= minimum) return { sector, group, deals: inGroup, narrowed: group !== sector };
  return { sector, group, deals: libraryDealsIn(sector, excludeCik), narrowed: false };
}
