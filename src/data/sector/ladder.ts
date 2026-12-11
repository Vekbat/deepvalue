// =============================================================================
// THE DEBT MATURITY LADDER
// The principal falling due in each year, whole from one filing, its rungs
// labelled by the years that filing states (a 10-Q laid out by calendar year
// starts with what is left of the current year), and checked against the debt
// the same filing states at the same date. Read by mapping/ladder.ts for the
// kinds that show one (LADDER_KINDS).
// =============================================================================

import type { SourcedValue } from "@/data/model";

/** One rung: what is left of the current fiscal year, a year, or everything after the last year. */
export interface LadderRung {
  kind: "remainder" | "year" | "after";
  /** "Rest of 2026", "2027", "Twelve months to 2027-09-30", "After 2030". */
  label: string;
  /** The first day the rung covers. */
  from: string;
  /** The last day it covers; null for the rung after the last year. */
  to: string | null;
  /** The filing's figure, with its tag (a company's own tag where the filing uses one, e.g. pld:…AfterYearFour). */
  value: SourcedValue;
}

export interface MaturityLadder {
  /** The balance date the filing states the ladder at. */
  date: string;
  /** Index into CompanyFinancials.filings. */
  filing: number;
  form: string;
  /** Oldest first: the remainder of the year (where stated), each year, then the rest. */
  rungs: LadderRung[];
  /** The rungs summed (derived). */
  total: SourcedValue;
  /** The debt the total is checked against: the same filing's stated principal or debt at the date, else the balance sheet's total debt. */
  against: SourcedValue | null;
  /** True when the rungs sum to within LADDER_TOLERANCE of a figure the filing states for its debt at the same date. */
  complete: boolean;
  /** One sentence: what the total was checked against and, when it is not complete, that each rung's share of the total is not shown and why. */
  note: string;
}

/** The rungs' sum must come within this share of the filing's stated debt for the ladder to count as whole. */
export const LADDER_TOLERANCE = 0.1;
