// =============================================================================
// THE LENS
// Which method a company's headline leads with, and the companies whose figures
// need a treatment of their own: regulated utilities and managed care insurers,
// which bankers value on earnings multiples rather than a DCF, and the captive
// finance companies, whose finance arms' debt is not the industrial business's.
// Pure.
// =============================================================================

import type { MultipleKind } from "@/engines/comps/engine";

/** GICS Managed Health Care: insurers whose long-term investments back their medical reserves. */
export const MANAGED_CARE: readonly string[] = ["UNH", "CI", "ELV", "HUM", "CNC"];

/**
 * Industrial companies with a captive finance arm. For Ford, PACCAR and Textron the saved debt is the industrial
 * business's alone; for Deere, GM and Caterpillar it is consolidated, and net debt takes off the arm's finance
 * receivables where they were read (src/data/reference/finance-receivables.json).
 */
export const CAPTIVE_FINANCE: readonly string[] = ["DE", "GM", "CAT", "F", "PCAR", "TXT"];

export const isManagedCare = (ticker: string, group?: string | null): boolean =>
  MANAGED_CARE.includes(ticker.toUpperCase()) || group?.trim().toLowerCase() === "managed health care";

export const isUtility = (gicsSector: string | null | undefined): boolean => gicsSector?.trim().toLowerCase() === "utilities";

export const isCaptiveFinance = (ticker: string): boolean => CAPTIVE_FINANCE.includes(ticker.toUpperCase());

/** The note a managed care company opens with. */
export const MANAGED_CARE_NOTE =
  "A managed care insurer: its long-term investments back its medical reserves and the capital regulators require, so they are not counted as cash, and net debt is debt less cash and short-term investments only. Bankers value managed care mainly on P/E, so the headline leads with the comparables' P/E. The DCF is shown beside it.";

/** What the workspace knows of a company before any model is run: where its headline should lead. */
export interface CompanyLens {
  utility: boolean;
  managedCare: boolean;
  /** For a company whose default figures failed an output check: the reason, in one plain line. */
  review: string | null;
}

/** The headline leads with comps when the DCF's terminal value is more than this share of enterprise value. */
export const TERMINAL_SHARE_LIMIT = 0.9;

export interface HeadlineLens {
  lead: "comps" | "dcf";
  /** The comparables' multiple the headline leads with. */
  multiple: MultipleKind;
  /** Why the comparables lead, in a plain sentence; null when the DCF leads. */
  reason: string | null;
}

/**
 * Where the headline leads: with the comparables for a regulated utility, a managed care insurer, a company whose
 * figures are under review, one with negative EBITDA over the last twelve months, or one whose DCF rests more than
 * 90% on its terminal value. The DCF leads otherwise. Managed care and utilities lead on P/E, the rest on EV / EBITDA.
 */
export function headlineLens(lens: CompanyLens | null | undefined, figures: { ltmEbitda: number | null; terminalShare: number | null }): HeadlineLens {
  const reasons: string[] = [];
  if (lens?.utility) reasons.push("a regulated utility is valued mainly on earnings multiples, as its rate base grows ahead of its cash flow");
  if (lens?.managedCare) reasons.push("managed care is valued mainly on P/E");
  if (lens?.review) reasons.push(`its default figures are under review: ${lens.review.charAt(0).toLowerCase()}${lens.review.slice(1).replace(/\.$/, "")}`);
  if (figures.ltmEbitda !== null && figures.ltmEbitda < 0) reasons.push("EBITDA over the last twelve months is negative");
  if (figures.terminalShare !== null && figures.terminalShare > TERMINAL_SHARE_LIMIT) {
    reasons.push(`the DCF rests ${Math.round(figures.terminalShare * 100)}% on its terminal value`);
  }
  if (reasons.length === 0) return { lead: "dcf", multiple: "evEbitda", reason: null };
  const onEarnings = Boolean(lens?.utility || lens?.managedCare);
  const sentence = `The comparables lead because ${reasons.join("; and ")}.`;
  return { lead: "comps", multiple: onEarnings ? "priceEarnings" : "evEbitda", reason: sentence };
}
