// =============================================================================
// THE LENS
// Which method a company's headline leads with, and the companies whose figures
// need a treatment of their own: regulated utilities and managed care insurers,
// which bankers value on earnings multiples rather than a DCF, and the captive
// finance companies, whose finance arms' debt is not the industrial business's.
// Pure.
// =============================================================================

import type { MultipleKind } from "@/engines/comps/engine";

/**
 * GICS Managed Health Care: insurers whose long-term investments back their medical reserves; and CVS Health, which
 * owns Aetna (its 34.1bn of long-term investments back Aetna's insurance reserves, not cash the group can use).
 */
export const MANAGED_CARE: readonly string[] = ["UNH", "CI", "ELV", "HUM", "CNC", "CVS"];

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

/**
 * The captive finance companies whose saved statements consolidate the finance arm (Deere, GM, Caterpillar): their
 * EBITDA carries the arm's funding cost and, for GM, its leased vehicles' depreciation. They are valued on a different
 * lens: the comparables lead, no buyout is modelled, and the DCF values the industrial business alone with the arm at
 * its price to book (DcfSettings.financeArm, from the lens's saved figures in kinds/operating.ts).
 */
export const CONSOLIDATED_CAPTIVES: readonly string[] = ["DE", "GM", "CAT"];

export const isConsolidatedCaptive = (ticker: string): boolean => CONSOLIDATED_CAPTIVES.includes(ticker.toUpperCase());

/** Why no buyout is modelled for a consolidated captive finance company. */
export const CAPTIVE_LBO_REASON =
  "A buyout does not fit a captive finance company. Its finance arm borrows to lend, so its debt cannot be refinanced with buyout debt sized on EBITDA, and its EBITDA carries the arm's funding cost and leased assets' depreciation, which the filings do not separate from the industrial business's. Bankers value it as the industrial business on its multiples plus the finance arm at book equity; here the comparables lead.";

/** The note a consolidated captive finance company opens with. */
export const CAPTIVE_NOTE =
  "A captive finance company: its finance arm's lending, borrowing, interest and leased assets sit inside its consolidated figures. The DCF values the industrial business alone, the arm's EBITDA and D&A out of its cash flows and net debt the industrial business's own debt less its own cash, and adds the arm at its price to book; the headline leads with the comparables' P/E, and no buyout is modelled.";

/**
 * Insurance reserves at or above this share of long-term investments make those investments an insurance portfolio:
 * held against the reserves and the capital regulators require above them, as a managed care insurer's are.
 */
export const INSURANCE_PORTFOLIO_SHARE = 0.5;

/**
 * Long-term investments held against insurance reserves, from the latest balance sheet: an industrial company that runs
 * off an insurance business (GE Aerospace's long-term care and life reinsurance, 34.1bn of reserves against 35.9bn of
 * investments in 2026). Null where the balance sheet carries no such reserves, or reserves under half the investments.
 */
export function insurancePortfolio(sheet: { longTermInvestments?: number | null; insuranceReserves?: number | null } | null | undefined): { investments: number; reserves: number } | null {
  const investments = sheet?.longTermInvestments ?? 0;
  const reserves = sheet?.insuranceReserves ?? 0;
  if (!(investments > 0) || !(reserves > 0) || reserves < INSURANCE_PORTFOLIO_SHARE * investments) return null;
  return { investments, reserves };
}

/** The note a company whose long-term investments back insurance reserves opens with. */
export const insuranceNote = (portfolio: { investments: number; reserves: number }): string => {
  const m = (x: number): string => Math.round(x / 1e6).toLocaleString("en-US");
  return `Its long-term investments of ${m(portfolio.investments)} million are held against insurance reserves of ${m(portfolio.reserves)} million, for an insurance business it runs off, and the capital regulators require above them, as a managed care insurer's back its medical reserves: they are not counted as cash, and net debt is debt less cash and short-term investments only.`;
};

/** The note a managed care company opens with. */
export const MANAGED_CARE_NOTE =
  "A managed care insurer, or a group that owns one: its long-term investments back its medical reserves and the capital regulators require, so they are not counted as cash, and net debt is debt less cash and short-term investments only. Bankers value managed care mainly on P/E, so the headline leads with the comparables' P/E. The DCF is shown beside it.";

/** What the workspace knows of a company before any model is run: where its headline should lead. */
export interface CompanyLens {
  /** An invalid reporting basis prevents ranking on either method. */
  withheld?: string;
  /** An unresolved SEC filing: the valuation last published and the filings awaiting review. Sets `withheld` too. */
  filingHold?: import("@/data/universe/filingHolds").FilingHold;
  /** Earnings releases routed to the filed statements and not yet reflected in them: a cited note, not a hold. */
  filedReleases?: import("@/data/universe/filingHolds").FiledRelease[];
  utility: boolean;
  managedCare: boolean;
  /** For a company whose default figures failed an output check: the reason, in one plain line. */
  review: string | null;
  /** True once the analyst's edits have recomputed the review reason (src/workspace/review.ts). */
  reviewEdited?: boolean;
  /**
   * True when the review is the stability or extremes check's alone (scripts/universe/stability.ts): a knife-edge or a
   * headline far from the price, named with its driver. It is shown, but the lead method stays the one the figures give.
   */
  reviewKeepsLead?: boolean;
  /** A captive finance company whose statements consolidate the finance arm (Deere, GM, Caterpillar). */
  captiveFinance?: boolean;
  /**
   * For a company the universe report marks as valued on a different lens (covered-different-lens), its reason when
   * it is not one of the kinds above.
   */
  differentLens?: string | null;
  /**
   * True when the last release the universe report wrote published the comparables' lead on the terminal-value rule
   * (UniverseEntry.terminalComps, recordedTerminalLead): kept while the DCF's terminal share stays within
   * TERMINAL_SHARE_BAND (terminalRule).
   */
  terminalComps?: boolean;
}

/**
 * A sentence's first letter lowered to run on after a colon, unless the first word is an abbreviation ("EBITDA is
 * negative", "DCF"), which keeps its capitals.
 */
export const lowerFirst = (text: string): string => (/^[A-Z][A-Z0-9&]/.test(text) ? text : `${text.charAt(0).toLowerCase()}${text.slice(1)}`);

/** The headline leads with comps when the DCF's terminal value is more than this share of enterprise value. */
export const TERMINAL_SHARE_LIMIT = 0.9;

/**
 * A two-point band below the limit: the comparables take the lead above 90% and give it back to the DCF only below
 * 88%. From 88% to 90% inclusive the method the last release published stays, so a terminal share sitting on 90%
 * (Alphabet's 89.8% at the Dec 11, 2026 close) does not switch method on a small move in rates or price.
 */
export const TERMINAL_SHARE_BAND = { low: 0.88, high: TERMINAL_SHARE_LIMIT } as const;

/**
 * Whether the terminal-value rule has the comparables lead: above the band, yes; below it, no; within it, as it did at
 * the last release (`published`, the lens's terminalComps). Deterministic, and applying it twice to the same share
 * gives the same answer, so a release that records its result reads back the lead it published. Null (no finite
 * share) never leads on this rule.
 */
export function terminalRule(terminalShare: number | null, published: boolean): boolean {
  if (terminalShare === null || !Number.isFinite(terminalShare)) return false;
  if (terminalShare > TERMINAL_SHARE_BAND.high) return true;
  if (terminalShare < TERMINAL_SHARE_BAND.low) return false;
  return published;
}

/**
 * What a release records for the next one to read (UniverseEntry.terminalComps): whether the terminal-value rule had
 * the comparables lead and the release published their lead. Where the rule picked them but their value is not
 * meaningful and the DCF led (or nothing did), the release published the DCF, so it records false: a later share from
 * 88% to 90% then keeps the DCF rather than switching to the comparables the release never published.
 */
export function recordedTerminalLead(terminalShare: number | null, published: boolean, lead: HeadlineLens["lead"]): boolean {
  return lead === "comps" && terminalRule(terminalShare, published);
}

export interface HeadlineLens {
  /** The method the headline leads with; none when neither the comparables nor the DCF gives the shares a positive value. */
  lead: "comps" | "dcf" | "none";
  /** The comparables' multiple the headline leads with. */
  multiple: MultipleKind;
  /** Why the comparables lead, in a plain sentence; null when the DCF leads. */
  reason: string | null;
  /**
   * Where the comparables would lead but give no positive value for the shares: why their value is not meaningful, and
   * what the headline does instead (the DCF leads, or there is no value). Null otherwise.
   */
  notMeaningful: string | null;
}

const MULTIPLE_WORDS: Partial<Record<MultipleKind, { name: string; basis: string }>> = {
  evEbitda: { name: "EV / EBITDA", basis: "EBITDA over the last twelve months does not cover the net debt and other claims ahead of the shares" },
  priceEarnings: { name: "P/E", basis: "earnings over the last twelve months are not positive" },
};

/**
 * The headline with the comparables' value read in: the lead as headlineLens gives it from the lens and figures, then,
 * where the comparables lead, their median value per share on that multiple, so one that is not positive is not
 * meaningful. `implied` is the comparables' result (compsFor's implied ranges).
 */
export function headlineWithComps(
  lens: CompanyLens | null | undefined,
  figures: { ltmEbitda: number | null; terminalShare: number | null; dcfValue: number | null },
  implied: readonly { kind: MultipleKind; mid: { perShare: number | null } }[],
): HeadlineLens {
  const first = headlineLens(lens, figures);
  if (first.lead !== "comps") return first;
  const compsValue = implied.find((range) => range.kind === first.multiple)?.mid.perShare ?? null;
  return headlineLens(lens, { ...figures, compsValue });
}

const signedMoney = (value: number): string => `${value < 0 ? "−" : ""}$${Math.abs(value).toFixed(2)}`;

/**
 * Where the headline leads: with the comparables for a regulated utility, a managed care insurer, a consolidated
 * captive finance company, any company valued on a different lens, a company whose figures are under review, one with
 * negative EBITDA over the last twelve months, or one whose DCF rests more than 90% on its terminal value (or from 88%
 * to 90%, where the comparables led at the last release: terminalRule). The DCF leads otherwise. Managed care,
 * utilities and captives lead on P/E, the rest on EV / EBITDA.
 */
export function headlineLens(
  lens: CompanyLens | null | undefined,
  figures: {
    ltmEbitda: number | null;
    terminalShare: number | null;
    /** The comparables' median value per share on the multiple they would lead with, once known. */
    compsValue?: number | null;
    /** The base DCF's value per share, read when the comparables' value is not meaningful. */
    dcfValue?: number | null;
  },
): HeadlineLens {
  if (lens?.withheld) {
    return { lead: "none", multiple: "evEbitda", reason: null, notMeaningful: "Valuation withheld. " + lens.withheld };
  }
  const reasons: string[] = [];
  if (lens?.utility) reasons.push("a regulated utility is valued mainly on earnings multiples, as its rate base grows ahead of its cash flow");
  if (lens?.managedCare) reasons.push("managed care is valued mainly on P/E");
  if (lens?.captiveFinance) reasons.push("a captive finance arm's lending and borrowing sit inside its consolidated figures, so its EBITDA is not the industrial business's alone");
  if (lens?.differentLens) reasons.push(`it is valued on a different lens: ${lowerFirst(lens.differentLens).replace(/\.$/, "")}`);
  if (lens?.review && !lens.reviewKeepsLead) reasons.push(`its ${lens.reviewEdited ? "figures on the assumptions in use fail a check" : "default figures are under review"}: ${lowerFirst(lens.review).replace(/\.$/, "")}`);
  if (figures.ltmEbitda !== null && figures.ltmEbitda < 0) reasons.push("EBITDA over the last twelve months is negative");
  if (figures.terminalShare !== null && terminalRule(figures.terminalShare, lens?.terminalComps === true)) {
    reasons.push(
      figures.terminalShare > TERMINAL_SHARE_LIMIT
        ? `the DCF rests ${Math.round(figures.terminalShare * 100)}% on its terminal value`
        : // Within the band: the share is stated truncated to a tenth, so a share just under 90% never reads as 90%.
          `the DCF rests ${(Math.floor(figures.terminalShare * 1000) / 10).toFixed(1)}% on its terminal value, and the comparables, which took the lead above ${Math.round(TERMINAL_SHARE_BAND.high * 100)}%, keep it until that falls below ${Math.round(TERMINAL_SHARE_BAND.low * 100)}%`,
    );
  }
  if (reasons.length === 0) return { lead: "dcf", multiple: "evEbitda", reason: null, notMeaningful: null };
  const onEarnings = Boolean(lens?.utility || lens?.managedCare || lens?.captiveFinance);
  const multiple: MultipleKind = onEarnings ? "priceEarnings" : "evEbitda";
  const sentence = `The comparables lead because ${reasons.join("; and ")}.`;
  // The comparables give the shares no positive value (Take-Two: 15m of EBITDA against billions of net debt): their
  // value is not meaningful, so the DCF leads where it is positive, and otherwise there is no value.
  const comps = figures.compsValue ?? null;
  if (comps !== null && comps <= 0) {
    const words = MULTIPLE_WORDS[multiple]!;
    const why = `The comparables' value is not meaningful (${signedMoney(comps)} a share on the peers' median ${words.name}): ${words.basis}`;
    const dcf = figures.dcfValue ?? null;
    return dcf !== null && Number.isFinite(dcf) && dcf > 0
      ? { lead: "dcf", multiple, reason: null, notMeaningful: `${why}, so the DCF leads.` }
      : {
          lead: "none",
          multiple,
          reason: null,
          notMeaningful: `${why}, and the DCF gives no positive value either${dcf !== null && Number.isFinite(dcf) ? ` (${signedMoney(dcf)} a share)` : ""}, so there is no value for the shares.`,
        };
  }
  return { lead: "comps", multiple, reason: sentence, notMeaningful: null };
}
