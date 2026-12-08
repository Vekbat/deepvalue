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
  /** What the target's holders were paid in. For stock and mixed deals the offer price is the value per share the announcement states. */
  consideration: "cash" | "stock" | "mixed";
  equityValue: number;
  enterpriseValue: number;
  revenue: number;
  /**
   * The target's last-twelve-months EBITDA on the adjusted basis bankers use:
   * before stock-based compensation and one-off items. Where the merger proxy
   * states the deal's LTM EBITDA multiple, this is the enterprise value divided
   * by that multiple, so the multiple is the proxy's own.
   */
  ebitda: number | null;
  /** Where `ebitda` came from: the merger proxy's stated multiple, or the target's filings plus stock-based compensation. */
  ebitdaBasis: "proxy" | "filed";
  /** EBITDA from the filings, after stock-based compensation and before one-off items. */
  ebitdaAsFiled: number | null;
  stockCompensation: number | null;
  /** The proxy's words stating the multiple, and the proxy, when ebitdaBasis is "proxy". */
  ebitdaWords?: string;
  ebitdaSource?: string;
  /** The industry group from the SEC industry code: "Hospitals", "Software", "Media". */
  industryGroup: string;
  dilutedShares: number;
  netDebtAndOtherClaims: number;
  /** Set when the target tagged no debt and its interest expense was negligible, so its debt was taken as none. */
  debtTakenAsNone?: boolean;
  /** The period the revenue and EBITDA cover, e.g. "LTM Sep 2023". */
  period: string;
  /**
   * Premium over the unaffected share price the day before the deal was
   * announced or rumoured, as the press release or merger proxy states it.
   * Premiums over averages or 52-week highs are not used.
   */
  premium: number | null;
  premiumWords: string | null;
  /** The filing the premium was read from. */
  premiumSource?: string;
  /** The announcement press release on the SEC's site. */
  pressRelease: string;
  filedOn: string;
}

export interface PrecedentLibrary {
  builtOn: string;
  method: string;
  deals: LibraryDeal[];
}
