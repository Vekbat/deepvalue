import { digest } from "../../src/data/contentDigest";
import { limitations, reviewClose } from "../../src/data/universe/transactionNotes";
import { reviewedEvents, type Disposition, type Evidence } from "./reviewedEvents";
import { EventEvidence, reviewEventEvidence } from "./eventEvidence";
import { Activity } from "./secActivity";
import type { EventTarget, PeriodicTarget } from "./submissionWindow";

const previousClose = "2026-12-08";
const key = (symbol: string, accession: string) => symbol + "/" + accession;
const archive = new Map(reviewedEvents.map(row => [key(row[0], row[1]), row]));
const paired: Record<string, [string, string]> = {
  CASY: ["0000726958-26-000094", "2026-10-31"],
  CIEN: ["0001628280-26-078523", "2026-10-31"],
  LULU: ["0001397187-26-000150", "2026-11-01"],
};

type EventReview = EventTarget & {
  symbol: string;
  disposition: Disposition | "unresolved";
  sources: Evidence[];
  note: string | null;
  periodicAccession: string | null;
};

// Only narrow, single-purpose metadata can use a standing route. In particular
// 7.01 / 8.01 can cover acquisitions and buybacks, a 424B3 can cover a merger,
// and a Schedule 13D may disclose an asset sale. Never infer a closing from a
// registration or merger communication. An amendment gets its own review.
function route(event: EventTarget, reports: PeriodicTarget[], verifiedResults=false) {
  if (event.form === "SCHEDULE 13G" || event.form === "SCHEDULE 13G/A") return "historical";
  if (event.form !== "8-K") return "unresolved";
  const items = event.items.filter(x => x !== "9.01");
  if (items.length && items.every(x => ["5.04", "5.07", "5.08"].includes(x))) return "governance";
  // A plain results announcement (Item 2.02, optionally 9.01) leaves the model
  // on the last filed statements; no figure from the release is used. With any
  // periodic filing for this issuer in the window, reconciliation or review is
  // still required. The release text is never read: only the items and the
  // window decide, so exhibit wording can neither clear nor reconcile a release.
  if (event.classification === "results" && items.join(",") === "2.02" && !reports.length) return "filed-basis";
  if (verifiedResults && items[0] === "2.02") {
    // Results are an announcement, never a substitute for tagged accounts.
    // Pair only a sole, contemporaneous original report. Mapping, period and
    // statement checks still apply independently to every periodic accession.
    const report = reports[0];
    if (reports.length === 1 && /^(10-K|10-Q)$/.test(report.form) &&
        report.accepted.slice(0, 10) === event.accepted.slice(0, 10) &&
        report.period <= event.filed && Date.parse(event.filed) - Date.parse(report.period) <= 100 * 86400000) {
      return "reconciled";
    }
  }
  return "unresolved";
}

/** Preserve every issuer-accession pair, even for filings indexed under both
 * parties. A release hold is separate from a reviewed valuation exclusion. */
export function reviewTransactions(input: Activity, evidence: EventEvidence = []) {
  const documents = EventEvidence.parse(evidence);
  const a = Activity.parse(input);
  const holds: string[] = [];
  const reviews: EventReview[] = [];
  const withheld: string[] = [];
  if (a.interrupted || a.checked !== a.expected || a.failures.length) holds.push("Incomplete SEC event coverage");
  const coversArchive = a.previous <= previousClose && a.session >= reviewClose;
  const missing = new Set(coversArchive ? archive.keys() : []);
  for (const change of a.changes) {
    const { symbol } = change;
    const reports = change.reports.map(report => report.target);
    for (const event of change.queue) {
      const id = key(symbol, event.accession);
      const recorded = archive.get(id);
      const row: EventReview = { ...event, symbol, disposition: "unresolved", sources: [], note: null, periodicAccession: null };
      if (recorded) {
        missing.delete(id);
        if (digest(event) === recorded[3] && a.session >= reviewClose) {
          row.disposition = recorded[2];
          row.sources = recorded[4];
          if (row.disposition === "withhold" || row.disposition === "filed-basis") {
            // The issuer directory lists News Corp B first. The company
            // workspace and its filed diluted count are saved under A.
            const ticker = symbol === "NWS" ? "NWSA" : symbol;
            const limitation = limitations[ticker];
            if (!limitation || !!limitation.withhold !== (row.disposition === "withhold")) {
              row.disposition = "unresolved";
            } else {
              row.note = limitation.text;
              if (limitation.withhold) withheld.push(ticker);
            }
          }
          if (event.classification === "results" && row.disposition === "reconciled") {
            const match = reports.find(t => t.accession === paired[symbol]?.[0] && t.period === paired[symbol]?.[1]);
            if (match) row.periodicAccession = match.accession;
            else row.disposition = "unresolved";
          }
        }
      } else if (!archive.size || a.previous !== previousClose || a.session !== reviewClose) {
        row.disposition = route(event, reports);
        if (row.disposition === "unresolved" && documents.length) {
          const decision = reviewEventEvidence(symbol, event, documents);
          if (decision?.disposition==="results") {
            row.disposition=route(event,reports,true);
            row.sources=decision.sources;
          } else if(decision) Object.assign(row,decision);
        }
        if (row.disposition === "reconciled") row.periodicAccession = reports[0].accession;
        if (row.disposition === "filed-basis") row.note = "Results announcement only. Retain filed statements until reconciled.";
      }
      if (row.disposition === "unresolved") holds.push(id + " unresolved SEC event (" + event.form + " " + event.items.join(",") + ")");
      reviews.push(row);
    }
  }
  if (missing.size) holds.push("Missing reviewed SEC events: " + [...missing].join(", "));
  reviews.sort((a,b) => key(a.symbol,a.accession).localeCompare(key(b.symbol,b.accession), "en-US"));
  withheld.sort();
  holds.sort();
  return { reviews, holds, withheld, digest: digest({ previous: a.previous, session: a.session, reviews, holds, withheld }) };
}
