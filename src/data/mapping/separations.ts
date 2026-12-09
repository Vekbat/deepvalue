// =============================================================================
// BUSINESSES SOLD OR SPUN OFF SINCE THE LATEST ANNUAL REPORT
// When a company separates a business part-way through its fiscal year, the
// next 10-Q restates the year's periods and last year's without it, while the
// last annual report stays on the old basis until the next one is filed. The
// mapping detects that from the facts alone (build.ts, "ltm-restated-basis");
// the SEC's data does not name the business, so this registry does, each entry
// read from the 10-Q that first restated for it. Pure data.
// =============================================================================

export interface Separation {
  /** The business as the filing names it. */
  business: string;
  /** What happened to it, as a reader says it. */
  how: "spun off" | "sold" | "held for sale";
  /** The distribution or closing date, YYYY-MM-DD; for a business held for sale, the end of the quarter it was classified. */
  date: string;
  /** The company it became, where it was spun off. */
  into?: string;
  /** The filing that says so. */
  source: string;
}

export const SEPARATIONS: Readonly<Record<string, readonly Separation[]>> = {
  // "In the third quarter on June 29, 2026, the Company completed the previously announced separation of its Aerospace
  // Technologies business into an independent, publicly traded company named Honeywell Aerospace Inc."
  HON: [{ business: "Aerospace Technologies", how: "spun off", date: "2026-06-29", into: "Honeywell Aerospace", source: "10-Q for the quarter to September 30, 2026 (0000773840-26-000143), Note 3" }],
  // "On April 1, 2026 … the Company completed the separation of its Electrical Distribution Systems business into a new,
  // independent publicly traded company, Versigent PLC."
  APTV: [{ business: "Electrical Distribution Systems", how: "spun off", date: "2026-04-01", into: "Versigent", source: "10-Q for the quarter to September 30, 2026 (0001521332-26-000075)" }],
  // "On June 1, 2026, FedEx completed the Spin-Off of our less-than-truckload freight transportation services businesses
  // conducted through FedEx Freight Holding Company, Inc." (80.1% of its shares distributed).
  FDX: [{ business: "FedEx Freight", how: "spun off", date: "2026-06-01", into: "FedEx Freight Holding Company", source: "10-Q for the period to September 30, 2026 (0001048911-26-000131)" }],
  // "On July 1, 2026, the previously announced separation (the "Separation") of Mobility Global Inc. … from S&P Global
  // became effective."
  SPGI: [{ business: "Mobility", how: "spun off", date: "2026-07-01", into: "Mobility Global", source: "10-Q for the quarter to September 30, 2026 (0000064040-26-000058)" }],
  // "The Company determined that the sale of the Food Ingredients disposal group, combined with the sale of the related
  // Soy Crush, Concentrates, and Lecithin businesses … met the held for sale and discontinued operations accounting
  // criteria during the second quarter of 2026."
  IFF: [{ business: "Food Ingredients", how: "held for sale", date: "2026-06-30", source: "10-Q for the quarter to September 30, 2026 (0000051253-26-000041), Note 1" }],
};

/** The separation the latest 10-Q restated for: the latest one after the fiscal year end, on or before the quarter's end. */
export function separationFor(ticker: string, yearEnd: string, quarterEnd: string): Separation | null {
  return (
    [...(SEPARATIONS[ticker.toUpperCase()] ?? [])]
      .filter((s) => s.date > yearEnd && s.date <= quarterEnd)
      .sort((a, b) => a.date.localeCompare(b.date))
      .at(-1) ?? null
  );
}
