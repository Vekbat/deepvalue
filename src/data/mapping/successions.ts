// =============================================================================
// SUCCESSIONS: A YEAR SPLIT BETWEEN A PREDECESSOR AND A SUCCESSOR
// When a company is acquired and the acquirer's filings present the target as
// its predecessor (Paramount Global before Skydance's acquisition of it), the
// year of the deal is printed as two stubs: the predecessor's to the day before
// closing, the successor's from closing. Each stub is a reported figure; the
// year is their sum. This joins them, so the year, its nine months and its
// quarter exist as periods the mapping can read. Pure.
// =============================================================================

import type { CompanyFactsJson, RawFact } from "./build";

export interface StubJoin {
  /** The predecessor's last day, e.g. "2025-08-06". */
  predecessorEnd: string;
  /** The successor's first day as its filings tag it, e.g. "2025-08-08" (the closing day belongs to neither). */
  successorStart: string;
  /** Who the two are, for the note on each joined figure. */
  predecessor: string;
  successor: string;
}

const DAY_MS = 86_400_000;
const days = (start: string, end: string): number => Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS) + 1;
/** A quarter, nine months or a year: the only spans a joined figure may cover. */
const STANDARD_SPAN = (length: number): boolean => (length >= 85 && length <= 100) || (length >= 265 && length <= 280) || (length >= 360 && length <= 371);

/**
 * Adds, for every amount and share count, the joined figure of each predecessor stub and successor stub that one
 * filing prints side by side: amounts are added; weighted share counts are averaged by the days each stub
 * covers. Per-share figures are not joined (they are worked out from the joined amounts and counts). The stubs
 * stay as they are.
 */
export function joinStubs(facts: CompanyFactsJson, join: StubJoin): { facts: CompanyFactsJson; joined: number } {
  const gaap: CompanyFactsJson["facts"][string] = {};
  let joined = 0;
  for (const [tag, entry] of Object.entries(facts.facts["us-gaap"] ?? {})) {
    const units: Record<string, RawFact[]> = {};
    for (const [unit, rows] of Object.entries(entry.units ?? {})) {
      const out = [...rows];
      if (unit === "USD" || unit === "shares") {
        const before = rows.filter((row) => row.start && row.end === join.predecessorEnd);
        const after = rows.filter((row) => row.start === join.successorStart);
        const seen = new Set<string>();
        for (const p of before) {
          for (const s of after) {
            if (p.accn !== s.accn) continue;
            const span = days(p.start!, s.end);
            const key = `${p.start}|${s.end}|${p.accn}`;
            if (!STANDARD_SPAN(span) || seen.has(key)) continue;
            // A share count is a weighted average already; an amount of the wrong kind (an instant) never gets here.
            if (unit === "shares" && /PerShare|EarningsPer/.test(tag)) continue;
            seen.add(key);
            const pDays = days(p.start!, p.end);
            const sDays = days(s.start!, s.end);
            const val = unit === "USD" ? p.val + s.val : Math.round((p.val * pDays + s.val * sDays) / (pDays + sDays));
            const how =
              unit === "USD"
                ? `${join.predecessor}'s figure to ${join.predecessorEnd} plus ${join.successor}'s from ${join.successorStart}, both as this filing prints them`
                : `${join.predecessor}'s weighted average to ${join.predecessorEnd} and ${join.successor}'s from ${join.successorStart}, as this filing prints them, averaged by the days each covers`;
            out.push({ ...s, start: p.start!, end: s.end, val, fp: null, note: how });
            joined += 1;
          }
        }
      }
      units[unit] = out;
    }
    gaap[tag] = { ...entry, units };
  }
  return { facts: { ...facts, facts: { ...facts.facts, "us-gaap": gaap } }, joined };
}
