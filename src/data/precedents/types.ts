// A precedent transaction read from SEC filings: the announced offer and the
// target's own figures for the twelve months before it. Amounts in $ millions.

export interface LibraryDeal {
  id: string;
  /** The target as the deal is usually called. */
  target: string;
  /** The target's name as filed with the SEC. */
  targetName: string;
  ticker: string | null;
  cik: string;
  sic: string | null;
  sector: string;
  acquirer: string;
  /** Date the deal was announced, ISO format. */
  announced: string;
  offerPrice: number;
  consideration: "cash";
  equityValue: number;
  enterpriseValue: number;
  revenue: number;
  ebitda: number | null;
  dilutedShares: number;
  netDebtAndOtherClaims: number;
  /** Set when the target tagged no debt and its interest expense was negligible, so its debt was taken as none. */
  debtTakenAsNone?: boolean;
  /** The period the revenue and EBITDA cover, e.g. "LTM Sep 2023". */
  period: string;
  /** Premium over the price before the deal, as the press release states it. */
  premium: number | null;
  premiumWords: string | null;
  /** The announcement press release on the SEC's site. */
  pressRelease: string;
  filedOn: string;
}

export interface PrecedentLibrary {
  builtOn: string;
  method: string;
  deals: LibraryDeal[];
}
