// Standing rules for SEC filings, by form and 8-K item alone (plan P1, Dec 17 2026). A rule never reads a filing's
// text: the form, its items and, for an earnings release, the issuer's own periodic reports in the same window decide.
// A filing no rule covers publishes on the filed statements with a generic cited note (owner decision D6, Dec 17 2026)
// unless the evidence screen clears it; the tripwire items and withheld forms below still withhold.
// Three filing families need one structured document, never prose: a Schedule 13D's filer and subject, and the class a
// Form 25 removes (scripts/refresh/eventEvidence.ts). The weekly review (scripts/refresh/transactionReview.ts), the
// pending-filings register and every surface that words a note read the same table, so a note's kind is always the
// rule that published the filing.

/** A filing the rules route to the filed statements is published with one of these cited notes: an earnings release,
 * a pending deal, or a filing no rule covers (D6). */
export type NoteKind = "release" | "deal" | "filing";
export type Route =
  /** No valuation input: the filing publishes with no note. `reason` says why, where one form clears for several. */
  | { kind: "clear"; disposition: "governance" | "historical" | "registration" | "no-impact"; reason?: string }
  /** An earnings release (Item 2.02, with 7.01 and 9.01 at most): superseded by the issuer's own 10-Q or 10-K accepted
   * in the same window, otherwise published on the filed statements with a release note (plan P2, decision D5). */
  | { kind: "release" }
  /** Published on the filed statements with a cited note: a pending deal, valued standalone. */
  | { kind: "note"; note: "deal" }
  /** Withholds its issuer at the last published values until a reviewer decides. */
  | { kind: "withhold"; rule: string }
  /** Document evidence must clear this filing. Missing or inconclusive evidence withholds the issuer. */
  | { kind: "document"; fallback: "withhold" }
  /** No rule covers it: unless the evidence screen clears it, it publishes on the filed statements with a generic
   * cited note (D6). The review keeps the whole release held where an issuer hold is not safe (siteLevel). */
  | { kind: "review" };

/** Items that always withhold the issuer, in any current report or amendment, whatever else it lists. */
export const TRIPWIRE_ITEMS: Readonly<Record<string, string>> = {
  "1.03": "bankruptcy or receivership",
  "2.01": "completed acquisition or disposition",
  "3.02": "unregistered sale of equity",
  "3.03": "change to holders' rights",
  "4.02": "non-reliance on filed statements",
  "5.01": "change in control",
};
/** Proxy and holder-solicitation forms: a meeting, its agenda or a holder's argument, never a valuation input. */
const PROXIES = new Set(["DEF 14A", "DEFA14A", "PRE 14A", "PX14A6G"]);
/** Registrations and listing certifications: shares or debt made available, none issued by the filing itself. */
const REGISTRATIONS = new Set(["S-8", "S-3ASR", "EFFECT", "CERT", "8-A12B"]);
/** Communications about a proposed transaction: values stay standalone until a completion is reported (Item 2.01, 5.01). */
const DEALS = new Set(["425", "S-4", "DEFM14A", "PREM14A", "SC TO-C", "SC 14D9"]);
/** Forms that always withhold, an amendment included. Form 15 names no class in structured form, so any Form 15 does. */
const WITHHELD: Readonly<Record<string, string>> = {
  "SC TO-I": "issuer tender offer",
  "15-12B": "deregistration (Form 15)",
  "15-12G": "deregistration (Form 15)",
  "15-15D": "deregistration (Form 15)",
};
/** Meeting-only items: vote results, blackout notices, nomination deadlines. */
const MEETING_ITEMS = new Set(["5.04", "5.07", "5.08"]);
/** An earnings release's items, besides its 9.01 exhibits: the results (2.02) and, at most, a Regulation FD furnishing of
 * the same release or its slides (7.01, decision D5). */
const RELEASE_ITEMS = new Set(["2.02", "7.01"]);

const base = (form: string) => form.replace(/\/A$/, "");
const amended = (form: string) => form.endsWith("/A");

type Filing = { form: string; items: readonly string[]; classification: string; unreadItems?: boolean;
  holder?: "subject" | "filer" };

/** The standing rule for one filing, from its form, items and classification. */
export function filingRoute(event: Filing): Route {
  const { form } = event;
  // A form the queue does not recognise: nothing about it can be read, so it withholds (OTHER, OTHER/A).
  if (base(form) === "OTHER") return { kind: "withhold", rule: "unrecognised SEC form" };
  const tripwire = event.items.find(item => item in TRIPWIRE_ITEMS);
  if (tripwire) return { kind: "withhold", rule: "Item " + tripwire + ", " + TRIPWIRE_ITEMS[tripwire] };
  // A current report whose item list the queue could not read in full (empty, overlong or naming anything else): what
  // it reports is unknown, so it withholds, keeping any tripwire it does name (above, scripts/refresh/submissionWindow.ts).
  if (event.unreadItems) return { kind: "withhold", rule: "item list unreadable" };
  if (base(form) in WITHHELD) return { kind: "withhold", rule: WITHHELD[base(form)] };
  // Holder filings. A Schedule 13G is passive and clears for either party it lists under (decision after the review of
  // bd9f9a51, Dec 17 2026): the subject's entry is a holder's stake in the issuer, about its holders and never its
  // accounts; the filer's is a passive stake the issuer holds, or manages for clients, in another company (an asset
  // manager's report), no valuation input for the filer either. The SEC's listing names the party (`holder`); the
  // December archive's entries, and any listing that names neither, clear as before.
  // A Schedule 13D may be the issuer's own stake in another company: its document decides (subject clears, filer withholds).
  if (base(form) === "SCHEDULE 13G") return event.holder === "filer"
    ? { kind: "clear", disposition: "no-impact", reason: "Schedule 13G filer: a passive stake the issuer reports in another company" }
    : { kind: "clear", disposition: "historical", reason: event.holder === "subject"
      ? "Schedule 13G subject: a passive holder's stake in the issuer" : "Schedule 13G: a passive holder's report, party not listed" };
  if (base(form) === "SCHEDULE 13D") return { kind: "document", fallback: "withhold" };
  // A delisting: a class other than the common stock clears, the common stock withholds; its document names the class.
  if (base(form) === "25" || base(form) === "25-NSE") return { kind: "document", fallback: "withhold" };
  if (!amended(form) && PROXIES.has(form)) return { kind: "clear", disposition: "governance" };
  if (!amended(form) && REGISTRATIONS.has(form)) return { kind: "clear", disposition: "registration" };
  if (DEALS.has(base(form))) return { kind: "note", note: "deal" };
  if (form === "8-K" || form === "8-K/A") {
    const items = event.items.filter(item => item !== "9.01");
    if (items.length && items.every(item => MEETING_ITEMS.has(item))) return { kind: "clear", disposition: "governance" };
    if (items.includes("5.02") && items.every(item => item === "5.02" || item === "7.01")) {
      // An officer or director change. An amendment usually adds pay terms not set when the original was filed: its
      // full text must pass the evidence screen (eventEvidence.ts) to clear.
      if (amended(form)) return { kind: "document", fallback: "withhold" };
      if (items.length === 1) return { kind: "clear", disposition: "governance" };
    }
    if (form === "8-K" && event.classification === "results" && items.includes("2.02") && items.every(item => RELEASE_ITEMS.has(item)))
      return { kind: "release" };
  }
  // No rule covers it: mostly Items 7.01, 8.01, 1.01 and 2.03, prospectus supplements and amendments. The evidence
  // screen may still clear a few shapes outright (eventEvidence.ts: officer notices with a release, declared dividends,
  // product supplements, deregistering S-8 amendments); the rest take the generic note (D6).
  return { kind: "review" };
}

/** The note a published filing carries, or null when its rule clears or withholds it. */
export function noteKind(event: Filing): NoteKind | null {
  const route = filingRoute(event);
  if (route.kind === "release") return "release";
  if (route.kind === "note") return route.note;
  if (route.kind === "review") return "filing";
  return null;
}
