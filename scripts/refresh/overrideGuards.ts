import { isMarketDate } from "./marketData";

// Advance these only with a reviewed mapping and an updated bridge test.
// Never carry an old dollar amount forward into the new statement.
export const pinnedPeriods = {
  NVDA: ["2026-10-25", "non-marketable securities ($65,528m)"],
  AMZN: ["2026-09-30", "private equity and convertible notes"],
  SMCI: ["2026-09-30", "mandatory convertible preferred"],
  APD: ["2026-09-30", "adjusted tax and capitalized interest"],
  // Mapping rules that stop applying after these periods (src/data/mapping).
  CPRT: ["2026-10-31", "current Treasury bills at amortized cost or fair value (build.ts)"],
  CIEN: ["2026-10-31", "4.044m unvested RSUs from 10-K 0001628280-26-078523"],
  URI: ["2026-09-30", "rental equipment reclassified to net PP&E"],
  DUK: ["2026-09-30", "net PP&E reclassified from other assets"],
  DELL: ["2026-10-30", "cover-page class share count (623,532,152)"],
} as const;

/**
 * Why a pinned issuer's report waits for its reviewed mapping rule to be reviewed, or null: a rule applies through one
 * period, so a 10-Q or 10-K for any other is never read into the issuer's statements. The stage applies it to each report
 * it maps (liveFilings.ts checkMapped) and the proposal verifier, on its own, to each report a candidate reads
 * (verifyProposal.ts verifyReports, reportsRead).
 */
export function pastRule(ticker: string, report: { form: string; period: string }): string | null {
  const pin = (pinnedPeriods as Readonly<Record<string, readonly [string, string]>>)[ticker];
  return pin && report.period !== pin[0]
    ? ticker + " " + report.form + " for " + report.period + " runs past the reviewed mapping rule (" + pin[1] + ", mapped through " + pin[0] + ")"
    : null;
}

export function overrideHolds(periods: Record<string, string | undefined>) {
  return Object.entries(pinnedPeriods).flatMap(([ticker,[expected,basis]])=>{
    const period=periods[ticker];
    return period && isMarketDate(period) && period===expected ? [] :
      [ticker+" override requires review for "+(period??"missing period")+" ("+basis+", mapped through "+expected+")"];
  });
}
