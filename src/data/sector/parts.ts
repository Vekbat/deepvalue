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
}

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
}

export const PARTS_LINES: readonly (keyof PartsLines)[] = [
  "netIncomeToCommon", "dividendsDeclaredPerShare", "accruedPerformanceFees", "balanceSheetInvestments", "listedHoldings",
  "insuranceFloat", "sharesOutstanding", "segmentEarningsTotal", "reconciledTo",
];
