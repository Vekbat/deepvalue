import { isMarketDate } from "./marketData";

// Advance these only with a reviewed mapping and an updated bridge test.
// Never carry an old dollar amount forward into the new statement.
export const pinnedPeriods = {
  NVDA: ["2026-10-25", "non-marketable securities ($65,528m)"],
  AMZN: ["2026-09-30", "private equity and convertible notes"],
  SMCI: ["2026-09-30", "mandatory convertible preferred"],
  APD: ["2026-09-30", "adjusted tax and capitalized interest"],
} as const;

export function overrideHolds(periods: Record<string, string | undefined>) {
  return Object.entries(pinnedPeriods).flatMap(([ticker,[expected,basis]])=>{
    const period=periods[ticker];
    return period && isMarketDate(period) && period===expected ? [] :
      [ticker+" override requires review for "+(period??"missing period")+" ("+basis+", mapped through "+expected+")"];
  });
}
