// =============================================================================
// REIT ENGINE: THE FIGURES IT READS
// Plain amounts in dollars (shares and units as counts), each null where the
// filings do not give it. The REIT spec (workspace/kinds/reit.ts) reads them
// from the sector lines and the base statements; the engine never sees a
// source, a date or a ticker. Pure.
// =============================================================================

/** One period's REIT figures: flows over the period (the last twelve months or a fiscal year), balances at its end. */
export interface ReitFigures {
  // ── Flows ──
  rentalRevenue: number | null;
  propertyOperatingCosts: number | null;
  /** Net operating income as filed, or rental revenue less property operating costs. */
  noi: number | null;
  netIncomeToCommon: number | null;
  /** Depreciation and amortization of real estate (the statement's line where the filing does not split it). */
  realEstateDepreciation: number | null;
  /** Gains on selling real estate, positive for a gain. */
  gainsOnSale: number | null;
  impairments: number | null;
  /** Net income attributable to the operating partnership's units held by others. */
  netIncomeToUnits: number | null;
  /** Rent recognised above the cash received (positive), taken off FFO for AFFO. */
  straightLineRent: number | null;
  /** Recurring capital expenditure, where a filing tags it (positive); null otherwise. */
  recurringCapex: number | null;
  /** EBITDA for real estate: EBITDA less gains on sale inside operating income, plus impairments inside it. */
  ebitda: number | null;
  /** Corporate general and administrative expense (positive), the overhead NOI is struck before: the NAV capitalises it as a claim. */
  generalAndAdministrative: number | null;
  interestExpense: number | null;
  /** Common dividends declared per share over the period. */
  dividendsPerShare: number | null;
  /**
   * A one-off item the filing states inside the period, signed as it is taken out of earnings: a charge positive (added
   * back), a gain negative (taken out). Applied to FFO, and by the spec to EBITDA (and a charge to the overhead it sits
   * in). Never inferred; absent or null where none is stated.
   */
  oneOffCharges?: number | null;

  // ── Balances ──
  cash: number | null;
  totalAssets: number | null;
  totalLiabilities: number | null;
  totalDebt: number | null;
  goodwill: number | null;
  intangibleAssets: number | null;
  realEstateAtCost: number | null;
  accumulatedDepreciation: number | null;
  /** Real estate net of depreciation at the balance date (tagged, or a same-date cost less depreciation); null where neither is filed. */
  realEstateNet: number | null;
  /** Development at cost; taken to sit inside real estate at cost, as Schedule III and the balance sheets carry it. */
  developmentAtCost: number | null;
  /**
   * Income-earning investments besides real estate at cost, at book (lease and loan investments, timberland): their
   * income is in NOI, so the NAV capitalises it and does not also count them among the other assets.
   */
  incomeInvestments: number | null;
  /** Preferred stock at liquidation value. */
  preferred: number | null;
  /** Noncontrolling interests in equity, all of them (the operating partnership's units among them). */
  noncontrollingInterests: number | null;
  /** Temporary (mezzanine) equity: redeemable noncontrolling interests and redeemable preferred units. */
  temporaryEquity: number | null;
  /** The book value of the operating partnership's units held by others, inside the noncontrolling interests. */
  partnershipInterest: number | null;
  /** Common equity at book: total stockholders' equity less preferred. */
  commonEquity: number | null;
  /** Common shares outstanding at the period end. */
  shares: number | null;
  /** Operating partnership units held by others at the period end (a count). */
  partnershipUnits: number | null;
}

/** Debt maturing by year (principal), as the debt note's table gives it. */
export interface DebtMaturities {
  year1: number | null;
  year2: number | null;
  year3: number | null;
  year4: number | null;
  year5: number | null;
  after: number | null;
}

/** One line of a bridge: what it is, and the amount it adds (negative when it takes away). */
export interface BridgeLine {
  id: string;
  label: string;
  amount: number;
  /** How the amount was found, where it is not a figure read straight from the filings. */
  note?: string;
}

export const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
