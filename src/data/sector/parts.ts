import type { SourcedValue } from "@/data/model";

// The lines a sum-of-the-parts company is valued on (plan section 4, "Statements"). The parts themselves are a list,
// one per segment the company reports, each with its own measure of earnings; the totals are lines.

/** One reported segment: its revenue and its earnings on the company's own measure (fee-related earnings, segment EBIT). */
export interface SegmentLine {
  /** Stable id, e.g. "credit" or "bnsf". */
  id: string;
  /** As the filing names it. */
  name: string;
  revenue: SourcedValue | null;
  /** The company's segment measure, e.g. fee-related earnings or pre-tax earnings. */
  earnings: SourcedValue | null;
  /** What the earnings measure is called, e.g. "Fee-related earnings". */
  measure: string;
  /** Assets under management or fee-paying assets, where the segment is a manager and the filing tags it. */
  assetsUnderManagement?: SourcedValue | null;
  /** How the part is valued, where the mapping states it (else the engine reads it from the name and measure). */
  role?: SegmentRole;
  /** The segment's interest expense, depreciation and amortization, and its own debt, where the segment note gives them. */
  interestExpense?: SourcedValue | null;
  depreciation?: SourcedValue | null;
  debt?: SourcedValue | null;
}

/** How a part is valued: a manager's fee earnings, an owned insurer, a conglomerate's business, or what the parent holds. */
export type SegmentRole =
  | "feeEarnings"
  | "ownedInsurer"
  | "performanceFees"
  | "investments"
  | "insurance"
  | "rail"
  | "utility"
  | "manufacturing"
  | "serviceRetail"
  | "listedEquities"
  | "cashAndTreasuries"
  | "principal";

export interface PartsLines {
  netIncomeToCommon: unknown;
  dividendsDeclaredPerShare: unknown;
  /** Net accrued performance revenues (carried interest receivable less the compensation owed on it). */
  accruedPerformanceFees: unknown;
  /** The company's own investments on its balance sheet (not consolidated funds' or clients'). */
  balanceSheetInvestments: unknown;
  /** Listed equity holdings at market value (Berkshire). */
  listedHoldings: unknown;
  /** Insurance float, where the company owns an insurer. */
  insuranceFloat: unknown;
  sharesOutstanding: unknown;
  /** Sum of the segments' earnings, and the consolidated figure the segment note reconciles it to. */
  segmentEarningsTotal: unknown;
  reconciledTo: unknown;
  // Optional: added for the engine's bridge and conglomerate parts; a statement built before them has none.
  /** The parent's own debt and cash (not consolidated funds', an owned insurer's, or a segment's that carries its own). */
  corporateDebt?: unknown;
  corporateCash?: unknown;
  preferredStock?: unknown;
  /** Minority interests the value is shared with (a conglomerate's subsidiaries; not a manager's fund investors). */
  noncontrollingInterests?: unknown;
  /** Operating-group units that exchange one for one into the listed shares (Blackstone Holdings, Ares Operating Group). */
  exchangeableUnits?: unknown;
  /** An owned insurer's book value excluding AOCI (KKR's Global Atlantic, Apollo's Athene). */
  ownedInsurerBook?: unknown;
  /** The listed equity holdings' cost, for the tax on the unrealized gain. */
  listedHoldingsCost?: unknown;
  /** Cash and short-term government bills held by the parent and its insurers (Berkshire). */
  cashAndTreasuries?: unknown;
  /** The insurers' investments other than listed equities and cash (fixed maturities, equity-method stakes), at book. */
  insuranceOtherInvestments?: unknown;
  /** The deferred tax liability filed on the investments' unrealized appreciation (Berkshire), and that liability as a rate on the listed equities' gain. */
  listedGainDeferredTax?: unknown;
  listedGainTaxRate?: unknown;
  /** Net realized performance revenues over the period: realized carried interest and incentive fees less the compensation paid on them. */
  realizedPerformanceFees?: unknown;
  /** Net underwriting earnings (after tax), the average of the three years to the date, as the MD&A states them (Berkshire). */
  underwritingEarnings?: unknown;
  /** An owned insurer's own preferred stock, held outside the company, at its liquidation preference (Athene's). */
  ownedInsurerPreferred?: unknown;
  /** The common shares a mandatory convertible preferred converts into, as the filing states them (the preferred is then not deducted). */
  convertiblePreferredShares?: unknown;
  /**
   * The balance sheet's investments with its consolidated funds' and CLOs', and those funds' own (the consolidated VIEs'),
   * where the filer tags both (KKR): the first lines of the bridge from the investments valued to a segment figure the filing states.
   */
  investmentsConsolidated?: unknown;
  investmentsOfConsolidatedFunds?: unknown;
}

export const PARTS_LINES: readonly (keyof PartsLines)[] = [
  "netIncomeToCommon", "dividendsDeclaredPerShare", "accruedPerformanceFees", "balanceSheetInvestments", "listedHoldings",
  "insuranceFloat", "sharesOutstanding", "segmentEarningsTotal", "reconciledTo", "corporateDebt", "corporateCash", "preferredStock",
  "noncontrollingInterests", "exchangeableUnits", "ownedInsurerBook", "listedHoldingsCost", "cashAndTreasuries", "insuranceOtherInvestments",
  "convertiblePreferredShares", "ownedInsurerPreferred", "listedGainDeferredTax", "listedGainTaxRate",
  "underwritingEarnings", "realizedPerformanceFees", "investmentsConsolidated", "investmentsOfConsolidatedFunds",
];
