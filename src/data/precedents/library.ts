// The precedent transactions library: acquisitions of US-listed companies, for
// cash, stock or both, each read from SEC filings by
// scripts/capture-precedents.ts. The offer price is checked against the
// announcement press release; the target's revenue and net debt are its own, as
// filed before the deal was announced; its EBITDA is on the adjusted basis the
// merger proxy uses.

import type { Deal } from "@/engines/precedents/engine";
import { outcomes } from "@/terminal/outcomes";
import data from "./library.json";
import { industryFamilyForSic, industryGroupForSic, sectorForSic, type Sector } from "./sectors";
import type { LibraryDeal, PrecedentLibrary } from "./types";

export const PRECEDENT_LIBRARY = data as PrecedentLibrary;

/** The target's ticker for a deal taken from the library, by the deal's id, for its logo. Hand-entered deals have none. */
const TARGET_TICKERS = new Map(PRECEDENT_LIBRARY.deals.flatMap((entry) => (entry.ticker ? [[entry.id, entry.ticker] as const] : [])));
export const libraryTicker = (dealId: string): string | null => TARGET_TICKERS.get(dealId) ?? null;

const identity = (deal: Pick<Deal, "target" | "acquirer" | "announced">) =>
  JSON.stringify([deal.target.trim().toLowerCase(), deal.acquirer.trim().toLowerCase(), deal.announced]);
const idsByAnnouncement = new Map(PRECEDENT_LIBRARY.deals.map((entry) => [identity(entry), entry.id]));
export function libraryIdFor(deal: Deal): string | undefined {
  return idsByAnnouncement.get(identity(deal));
}

// Resolve legacy saved rows, pasted offers and CSV imports against the dated
// event. A different bidder or announcement date can imply a different outcome.
export function withLibraryOutcome(deal: Deal): Deal {
  const match = libraryIdFor(deal);
  if (deal.id.startsWith("lib-") && match !== deal.id) return { ...deal, outcome: { status: "Unverified" } };
  if (!match || deal.sample) return deal;
  return { ...deal, outcome: outcomes[match] ?? { status: "Unverified" } };
}

const money = (value: number): string => `$${value.toFixed(2)}`;

/** A library entry as a deal in the precedents table, with where its figures came from. */
export function libraryDeal(entry: LibraryDeal): Deal {
  const debt = entry.debtTakenAsNone ? " The target filed no debt, so none is counted." : "";
  const paid =
    entry.consideration === "cash"
      ? `${money(entry.offerPrice)} a share in cash`
      : `${money(entry.offerPrice)} a share in ${entry.consideration === "stock" ? "the acquirer's stock" : "cash and the acquirer's stock"}, as the announcement valued it`;
  const ebitda =
    entry.ebitdaBasis === "proxy"
      ? ` EBITDA: the deal's multiple of last-twelve-months EBITDA as the merger proxy states it ("${entry.ebitdaWords}", ${entry.ebitdaSource}).`
      : ` EBITDA: as filed, before one-off items and stock-based compensation${entry.stockCompensation ? ` (${money(entry.stockCompensation).replace(".00", "")}m added back)` : ""}, the adjusted basis merger proxies use.`;
  const premium = entry.premium !== null && entry.premiumWords ? ` Premium over the one-day unaffected price: "${entry.premiumWords}"${entry.premiumSource && entry.premiumSource !== entry.pressRelease ? ` (${entry.premiumSource})` : ""}.` : "";
  return withLibraryOutcome({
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
    source: `${paid}, per the announcement filed with the SEC at ${entry.pressRelease}. Revenue and net debt: ${entry.targetName}'s ${entry.period} as filed before the announcement.${ebitda}${premium}${debt} Industry: ${entry.industryGroup}.`,
  });
}

/** The library's deals in a sector, newest first, leaving out the company being valued. */
export function libraryDealsIn(sector: Sector | "all", excludeCik?: string | null): Deal[] {
  return PRECEDENT_LIBRARY.deals
    .filter((entry) => (sector === "all" || entry.sector === sector) && entry.cik !== excludeCik)
    .map(libraryDeal);
}

/**
 * Companies the SEC files under an industry code that puts them with the wrong peers, by CIK: the code their peers are
 * found by instead. Amcor files 3990 (miscellaneous manufacturing, which would give it household-goods deals) but makes
 * packaging, so it is read as 2670 (converted paper and packaging), like Bemis, whose deal it did.
 */
const PEER_SIC: Record<string, string> = { "0001748790": "2670" };

/**
 * The library's deals closest to a company: those in its industry group (say,
 * hospitals) when there are at least `minimum` of them, else those in the
 * group's wider family (healthcare services), else every deal in its sector.
 */
export function libraryDealsFor(
  sic: string | null | undefined,
  excludeCik?: string | null,
  minimum = 3,
): { sector: Sector; group: string; deals: Deal[]; narrowed: boolean } {
  if (excludeCik && PEER_SIC[excludeCik]) sic = PEER_SIC[excludeCik];
  const sector = sectorForSic(sic);
  const others = PRECEDENT_LIBRARY.deals.filter((entry) => entry.cik !== excludeCik);
  for (const [group, of] of [
    [industryGroupForSic(sic), industryGroupForSic],
    [industryFamilyForSic(sic), industryFamilyForSic],
  ] as const) {
    const deals = others.filter((entry) => of(entry.sic) === group).map(libraryDeal);
    if (deals.length >= minimum) return { sector, group, deals, narrowed: group !== sector };
  }
  return { sector, group: industryGroupForSic(sic), deals: libraryDealsIn(sector, excludeCik), narrowed: false };
}
