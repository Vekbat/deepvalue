import type { z } from "zod";
import type { MarketStatus, MarketManifest } from "../../src/data/marketStatus";
import { freshness, type target } from "../../src/data/reference/exchangeCalendar";

// The probe and the report must agree on whether new filings were expected.
export function filingInterval(previous: string, week: ReturnType<typeof target>, now: number) {
  if (week.session < previous) return "Earlier session is ineligible for publication";
  if (Date.parse(week.close) > now) return "The requested equity session has yet to close";
  if (week.session === previous) return "No new session since the saved close. A correction needs separate evidence";
  return null;
}

export function publicComparison(saved: z.infer<typeof MarketManifest>, base: string, check: boolean,
  published: z.infer<typeof MarketStatus> | null, now: Date) {
  const checkout = "Checkout close "+saved.date+" · Terminal "+saved.key+" · "+saved.id;
  if (!check) return {checkout, verified:false, summary:"Public status not requested", hold:null};
  if (!published) return {checkout, verified:false, summary:"Public status unavailable", hold:"Cannot verify the previous public snapshot"};
  const {status,expected,revision,...current}=published;
  const due=freshness(current.date,now);
  const verified = revision===base && status!=="unknown" && expected!==null && status===due.status && expected===due.expected &&
    Object.keys(saved).every(k=>saved[k as keyof typeof saved]===current[k as keyof typeof saved]);
  return {checkout, verified, summary:"Public close "+current.date+" · "+status+" · "+current.key+
    " · "+(revision??"revision unavailable")+" · "+(verified?"matches checkout":"unverified"),
    hold:verified?null:"Public revision, freshness or saved snapshot differs from the checked base"};
}

export function rateSummary(treasury: boolean, foreign: boolean) {
  return "Treasury "+(treasury?"on":"off")+" · overseas diagnostics "+(treasury && foreign?"on":"off");
}
