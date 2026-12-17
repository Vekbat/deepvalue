import { digest } from "../../src/data/contentDigest";
import { limitations, noteCovers, reviewClose } from "../../src/data/universe/transactionNotes";
import { decemberReviews, reviewedEvents, type Disposition, type Evidence, type ReviewedEvent } from "./reviewedEvents";
import { EventEvidence, reviewEventEvidence } from "./eventEvidence";
import { Activity } from "./secActivity";
import type { EventTarget, PeriodicTarget } from "./submissionWindow";
import { filingLabel, filingReflected, type StatementBasis } from "../../src/data/universe/filingHolds";
import { filingRoute, noteKind } from "../../src/data/universe/filingRules";
import { isMember, PendingFilings, pendingEvents, PERIODIC_AMENDMENT, RECEIPT_ISSUERS, workspaceTicker, type NotedEvent, type PendingEvent } from "./pendingFilings";
import { readerFiling, readerKey, type ReaderOutcome } from "./filingReader";

const previousClose = "2026-12-08";
const key = (symbol: string, accession: string) => symbol + "/" + accession;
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

// The standing rules by form and item (src/data/universe/filingRules.ts, plan P1). Only narrow, single-purpose
// metadata clears: 7.01 / 8.01 can cover acquisitions and buybacks, a 424B3 can cover a merger, so neither clears by
// rule. Never infer a closing from a registration or merger communication: a pending deal publishes standalone values
// with a cited note, and a completion (Item 2.01 or 5.01) withholds. A Schedule 13D and a Form 25 wait for their
// structured document (eventEvidence.ts).
function route(event: EventTarget, reports: readonly PeriodicTarget[]) {
  const rule = filingRoute(event);
  if (rule.kind === "clear") return rule.disposition;
  if (rule.kind === "note") return "filed-basis";
  if (rule.kind !== "release") return "unresolved";
  // An earnings release (Item 2.02, with 7.01 and 9.01 at most) never feeds a figure to the model, and its text is never
  // read: only its items and the window decide, so exhibit wording can neither clear nor reconcile it. The issuer's own
  // 10-Q or 10-K for the period it announces, accepted in the same window, supersedes it: that report carries the same
  // results as filed statements, and the mapping step reconciles it on its own (plan P2, decision D5). Without one the
  // release publishes on the last filed statements with its cited note.
  return supersedingReport(event, reports) ? "reconciled" : "filed-basis";
}

const DAY = 86_400_000;
/**
 * The report that supersedes an earnings release: the issuer's own original 10-Q or 10-K in this window (same CIK), for
 * a period that ended on or before the release and at most 100 days before it, the only such report. A 10-K/A or
 * 10-Q/A, a report for an older period or a second candidate supersedes nothing: the release keeps its note.
 */
export function supersedingReport(event: EventTarget, reports: readonly PeriodicTarget[]): PeriodicTarget | undefined {
  const own = reports.filter(report => report.cik === event.cik && /^10-[KQ]$/.test(report.form) &&
    report.period <= event.filed && Date.parse(event.filed) - Date.parse(report.period) <= 100 * DAY);
  return own.length === 1 ? own[0] : undefined;
}

/** An unresolved event withholds only its issuer, whatever its form and however
 * many issuers are withheld, an amended event filing included (8-K/A, 6-K/A,
 * OTHER/A: at worst it leaves that issuer's value stale, which the issuer hold
 * covers), except where that cannot be shown to be safe: a periodic report's
 * amendment (20-F/A, 40-F/A here; 10-K/A and 10-Q/A are mapped as reports), a
 * filing for an issuer the public receipt values directly, or one inside the
 * fixed December review window, which must match the reviewed archive exactly. */
export function siteLevel(event: EventTarget, ticker: string, coversArchive: boolean): string | null {
  if (coversArchive) return "outside the reviewed December archive";
  if (PERIODIC_AMENDMENT.test(event.form)) return "unreviewed periodic report amendment";
  if (RECEIPT_ISSUERS.includes(ticker)) return "issuer anchors the public receipt";
  return null;
}

/**
 * The AI filing reader's part in a week's review (plan Q1, filingReader.ts). `retry`: carried filings, by
 * symbol/accession, whose published decision decided nothing (a timeout, no key, an error), read again this week.
 * `outcomes`: the reader's decisions, by symbol/accession. Absent, the reader is off and a filing no rule covers takes the
 * generic note (D6); present, each candidate takes its decision, and a candidate without one is withheld.
 */
export type ReaderReview = { retry: ReadonlySet<string>; outcomes?: ReadonlyMap<string, ReaderOutcome> };

/** Preserve every issuer-accession pair, even for filings indexed under both
 * parties. A release hold is separate from a reviewed valuation exclusion.
 * `prior` is the register the published release carries: its filings stay
 * pending, whatever this week's classifier says, until a reviewed decision in
 * `decisions` clears them.
 *
 * `holds` lists everything a reviewer must settle: every unresolved event and
 * every coverage or archive failure. `site` is the part of it that holds the
 * whole release; the rest is `pending`, which withholds only its issuers. */
export function reviewTransactions(input: Activity, evidence: EventEvidence = [],
  prior?: PendingFilings, decisions: readonly ReviewedEvent[] = reviewedEvents, reader?: ReaderReview) {
  const documents = EventEvidence.parse(evidence);
  const a = Activity.parse(input);
  const register = PendingFilings.parse(prior ?? { schema: 1, asOf: a.previous, issuers: [], releases: [] });
  if (register.asOf !== a.previous) throw Error("Pending SEC register is not from the previous session");
  const archive = new Map(decisions.map(row => [key(row[0], row[1]), row]));
  if (archive.size !== decisions.length) throw Error("Duplicate SEC review");
  const site: string[] = [];
  const reviews: EventReview[] = [];
  const withheld: string[] = [];
  const pending: PendingEvent[] = [];
  const filedBasis: NotedEvent[] = [];
  // The filings the AI filing reader reads this week (filingReader.ts readerFiling): an 8-K or 8-K/A no rule covers that
  // no document settled, of a member, where an issuer hold is safe; and carried ones marked to be read again.
  const candidates: PendingEvent[] = [];
  /** The reader's decision on one candidate: published (no-impact), noted on the filed statements, or left unresolved. */
  const read = (row: EventReview, symbol: string, ticker: string, event: EventTarget) => {
    candidates.push({ symbol, ticker, event });
    if (!reader?.outcomes) return false;
    const outcome = reader.outcomes.get(key(symbol, event.accession));
    if (!outcome || outcome.outcome === "withhold") return true;
    if (outcome.eventDigest !== digest({ symbol, event })) throw Error(key(symbol, event.accession) + " reader decision is for another filing");
    if (outcome.outcome === "clear") Object.assign(row, { disposition: "no-impact", sources: outcome.sources, note: null });
    else {
      Object.assign(row, { disposition: "filed-basis", sources: outcome.sources,
        note: "Filing read by an AI model and checked in code (" + filingLabel(event) + "): " + outcome.note + ". Values stay on the filed statements and do not reflect it." });
      filedBasis.push({ symbol, ticker, event, reader: { note: outcome.note!, decision: outcome.decision } });
    }
    return true;
  };
  if (a.interrupted || a.checked !== a.expected || a.failures.length) site.push("Incomplete SEC event coverage");
  const coversArchive = a.previous <= previousClose && a.session >= reviewClose;
  const missing = new Set(coversArchive ? decemberReviews.map(row => key(row[0], row[1])) : []);
  const queue = [
    ...a.changes.map(change => ({ symbol: change.symbol, events: change.queue, reports: change.reports.map(r => r.target), carried: false })),
    ...pendingEvents(register).map(({ symbol, event }) => ({ symbol, events: [event], reports: [] as PeriodicTarget[], carried: true })),
  ];
  const seen = new Set<string>();
  for (const { symbol, events, reports, carried } of queue) {
    for (const event of events) {
      const id = key(symbol, event.accession);
      if (seen.has(id)) throw Error("Duplicate SEC event " + id);
      seen.add(id);
      // The issuer directory lists News Corp B first. The company workspace
      // and its filed diluted count are saved under A (workspaceTicker).
      const ticker = workspaceTicker(symbol, event.cik);
      const recorded = archive.get(id);
      const row: EventReview = { ...event, symbol, disposition: "unresolved", sources: [], note: null, periodicAccession: null };
      // Why a decision on record cannot stand. Each is a data integrity failure that holds the release.
      let rejected: string | null = null;
      if (recorded) {
        missing.delete(id);
        const decision = applyDecision(recorded, symbol, ticker, event, a.session, carried, reports);
        if (decision) {
          ({ rejected } = decision);
          Object.assign(row, { disposition: decision.disposition, sources: decision.sources, note: decision.note,
            periodicAccession: decision.periodicAccession });
          if (decision.withholds) withheld.push(ticker);
        }
      } else if (carried) {
        // A carried filing whose published reader decision decided nothing is read again; nothing else re-routes one.
        if (reader?.retry.has(readerKey(symbol, event.accession)) && readerFiling(event) && isMember(ticker) && !siteLevel(event, ticker, coversArchive))
          read(row, symbol, ticker, event);
      } else if (!carried && (!archive.size || a.previous !== previousClose || a.session !== reviewClose)) {
        // A carried filing is never re-routed by this week's classifier or
        // periodic reports. Only an explicit, evidence-bound review clears it.
        //
        // Amendments follow the standing rules like originals (filingRules.ts): an 8-K/A whose only items are 5.04,
        // 5.07 or 5.08 (with 9.01) clears as `governance`, a Schedule 13G/A as `historical`, an amended deal filing
        // takes the deal note, and a Schedule 13D/A or Form 25 amendment is read from its XML. An 8-K/A whose only
        // item is 5.02 (with at most 7.01 and 9.01) withholds unless the evidence screen finds its full text, explanatory note and exhibit describe
        // an officer or director change and state no transaction, money amount, share count or pay (eventEvidence.ts).
        // An amendment listing a tripwire item, or an unknown form's (OTHER/A), withholds only its issuer, under its
        // "/A" form (owner decision D1, Dec 17 2026); any other takes the generic note (D6). siteLevel holds the whole
        // release for a periodic report's amendment (20-F/A, 40-F/A). Some amendments never reach this queue
        // (submissionWindow.ts), like their originals: insider forms 3, 4, 5 and 144 and pricing supplements 424B2 and
        // FWP (the latter queued when the description names a transaction), and untagged 13F-HR, 11-K and ARS filings,
        // none a valuation input.
        row.disposition = route(event, reports);
        // A document may settle only a filing no rule withholds: never a tripwire item, a withheld form or an unknown one.
        const settles = ["document", "review"].includes(filingRoute(event).kind);
        if (row.disposition === "unresolved" && settles && documents.length) {
          const decision = reviewEventEvidence(symbol, event, documents);
          if (decision) Object.assign(row, decision);
        }
        // A filing no rule covers and no document cleared publishes on the filed statements with a generic cited note
        // (owner decision D6, Dec 17 2026), except where an issuer hold is the only safe outcome: a periodic report's
        // amendment, the receipt issuer and the December archive window keep the whole release held (siteLevel). With
        // the AI filing reader on, a member's 8-K or 8-K/A among them takes the reader's decision instead (plan Q1).
        let decided = false;
        if (row.disposition === "unresolved" && noteKind(event) === "filing" && !siteLevel(event, ticker, coversArchive)) {
          if (readerFiling(event) && isMember(ticker)) decided = read(row, symbol, ticker, event);
          if (!decided) row.disposition = "filed-basis";
        }
        if (row.disposition === "reconciled") row.periodicAccession = supersedingReport(event, reports)!.accession;
        if (row.disposition === "filed-basis" && !decided) {
          // Cited, so the page, the Terminal, the memo and the workbook name the filing they do not yet reflect.
          row.note = filedBasisNote(event);
          if (isMember(ticker)) filedBasis.push({ symbol, ticker, event });
        }
      }
      if (row.disposition === "unresolved") {
        // A review on record that no longer matches the filing is a data integrity failure, never an issuer hold.
        const level = rejected ?? (recorded ? "review no longer matches the filing" : siteLevel(event, ticker, coversArchive));
        if (level) site.push(unresolved(id, event) + level);
        else pending.push({ symbol, ticker, event });
      }
      reviews.push(row);
    }
  }
  if (missing.size) site.push("Missing reviewed SEC events: " + [...missing].join(", "));
  // No limit on withheld issuers (owner decision, Dec 16 2026): the release publishes unless a site-level check fails.
  const issuers = new Set(pending.map(row => row.ticker));
  // Issuers whose filings no longer await review. Only SEC review is settled here: an issuer the register also contains
  // for a failed check (plan P4) stays withheld until the stage settles its containment (containment.ts).
  const released = register.issuers.filter(i => i.events.length).map(i => i.ticker).filter(t => !issuers.has(t)).sort();
  reviews.sort((a,b) => key(a.symbol,a.accession).localeCompare(key(b.symbol,b.accession), "en-US"));
  pending.sort((a,b) => key(a.symbol,a.event.accession).localeCompare(key(b.symbol,b.event.accession), "en-US"));
  filedBasis.sort((a,b) => key(a.symbol,a.event.accession).localeCompare(key(b.symbol,b.event.accession), "en-US"));
  candidates.sort((a,b) => key(a.symbol,a.event.accession).localeCompare(key(b.symbol,b.event.accession), "en-US"));
  withheld.sort();
  site.sort();
  const holds = [...site, ...pending.map(p => unresolved(key(p.symbol, p.event.accession), p.event) + "withholds " + p.ticker +
    withholdRule(p.event))].sort();
  return { reviews, holds, site, withheld, pending, filedBasis, released, candidates, carried: pendingEvents(register).length,
    digest: digest({ previous: a.previous, session: a.session, reviews, holds: site, withheld, pending }) };
}

/**
 * What a reviewed decision on record does to its filing, or null when it no longer matches the filing (changed
 * metadata, sources that are not the filing's own, or a decision before the review window closed). A decision that
 * cannot stand leaves the filing unresolved with the reason in `rejected`.
 */
function applyDecision(recorded: ReviewedEvent, symbol: string, ticker: string, event: EventTarget, session: string,
  carried: boolean, reports: readonly PeriodicTarget[]) {
  if (digest(event) !== recorded[3] || session < reviewClose || !validSources(event.accession, recorded[4])) return null;
  const decision = { disposition: recorded[2] as Disposition | "unresolved", sources: recorded[4], note: null as string | null,
    periodicAccession: null as string | null, rejected: null as string | null, withholds: false };
  const reject = (reason: string) => Object.assign(decision, { disposition: "unresolved", rejected: reason });
  if (decision.disposition === "withhold" || decision.disposition === "filed-basis") {
    // The note must be written for exactly this filing. A note for an earlier filing of the same issuer
    // describes that filing, never this one (NWSA's note names the three reports it covers).
    const limitation = limitations[ticker];
    if (!noteCovers(limitation, event.accession)) reject("the decision has no transaction note for this accession");
    else if (!!limitation.withhold !== (decision.disposition === "withhold")) reject("the decision and its transaction note disagree on withholding");
    else Object.assign(decision, { note: limitation.text, withholds: !!limitation.withhold });
  }
  if (event.classification === "results" && decision.disposition === "reconciled") {
    // A results announcement reconciles only against its paired periodic report in the same window (the
    // December pairings). A carried filing has no report in the window: record filed-basis or no-impact.
    const pair = paired[symbol];
    const match = !carried && pair && reports.find(t => t.accession === pair[0] && t.period === pair[1]);
    if (match) decision.periodicAccession = match.accession;
    else reject(carried
      ? "a reconciled decision cannot clear a carried filing: record filed-basis or no-impact"
      : "a reconciled decision has no paired periodic report in this window");
  }
  return decision;
}

/**
 * Why a filing the published register carries has not been cleared in `session`, or null when a reviewed decision on
 * record clears it, by exactly the rule reviewTransactions applies to a carried filing. Nothing else clears one: a
 * carried filing is never re-routed by a later week's classifier or periodic reports.
 */
export function carriedClearance(symbol: string, event: EventTarget, session: string,
  decisions: readonly ReviewedEvent[] = reviewedEvents): string | null {
  const recorded = decisions.find(row => row[0] === symbol && row[1] === event.accession);
  if (!recorded) return "no reviewed decision on record";
  const decision = applyDecision(recorded, symbol, workspaceTicker(symbol, event.cik), event, session, true, []);
  if (!decision) return "the reviewed decision no longer matches the filing";
  return decision.disposition === "unresolved" ? decision.rejected : null;
}

/**
 * Completeness of a new register against the published one. Every filing that leaves it has a recorded reason: a
 * reviewed decision on record that clears it (carriedClearance), or the statements this release saves for its issuer
 * reflect it (`statements`: the issuer's own 10-Q or 10-K whose figures run latest, for a period ending on or after the
 * filing; filingReflected, plan P3), or the AI filing reader read it again this week and published or noted it
 * (`readerCleared`, from the decisions the caller recomputed, plan Q1). Every note that leaves it is reflected the same way. Neither the date the last
 * twelve months end nor a report's filing date is evidence, and a report for an older period clears nothing (audit I8). An empty register after a populated one therefore needs
 * evidence for each filing, and an entry it keeps must match the published entry in every field. Throws on the first gap.
 */
export function verifyCleared(register: PendingFilings, prior: PendingFilings,
  statements: (ticker: string) => Pick<StatementBasis, "covers"> | null,
  decisions: readonly ReviewedEvent[] = reviewedEvents,
  readerCleared: (symbol: string, event: EventTarget) => boolean = () => false) {
  // An entry the register keeps must be the published one exactly: its issuer and every field of the filing (the event
  // digest), so a changed filing date cannot retire a note, or a changed form or item re-route a filing, unseen.
  const kept = (rows: readonly { symbol: string; ticker: string; event: EventTarget }[]) =>
    new Map(rows.map(row => [key(row.symbol, row.event.accession), row]));
  const unchanged = (row: { ticker: string; event: EventTarget }, retained: { ticker: string; event: EventTarget }) => {
    if (retained.ticker !== row.ticker || digest(retained.event) !== digest(row.event))
      throw Error(row.ticker + " " + row.event.accession + " changed while it stayed in the register");
  };
  const listed = kept(pendingEvents(register));
  for (const row of pendingEvents(prior)) {
    const { symbol, ticker, event } = row;
    const retained = listed.get(key(symbol, event.accession));
    if (retained) { unchanged(row, retained); continue; }
    if (filingReflected(event, statements(ticker))) continue;
    // A carried filing the AI filing reader read again this week and published or noted (plan Q1).
    if (readerCleared(symbol, event)) continue;
    const reason = carriedClearance(symbol, event, register.asOf, decisions);
    if (reason) throw Error(ticker + " " + event.accession + " left the register without clearance: " + reason +
      ", and the saved statements include no 10-Q or 10-K for a period ending on or after " + event.filed);
  }
  const noted = kept(register.releases);
  for (const release of prior.releases) {
    const retained = noted.get(key(release.symbol, release.event.accession));
    if (retained) { unchanged(release, retained); continue; }
    if (!filingReflected(release.event, statements(release.ticker)))
      throw Error(release.ticker + " " + release.event.accession + " release note removed before a periodic report reflects it");
  }
}

/** The review's note for a filing on the filed statements, by the rule that put it there (filingRules.ts noteKind). */
function filedBasisNote(event: EventTarget) {
  const kind = noteKind(event);
  if (kind === "deal") return "Pending transaction filing (" + filingLabel(event) + "). Values stay standalone on the filed statements.";
  if (kind === "filing") return "Filing not yet reviewed (" + filingLabel(event) + "). Values stay on the filed statements and do not reflect it.";
  return "Results announcement only (" + filingLabel(event) + "). Retain filed statements until reconciled.";
}

const unresolved = (id: string, event: EventTarget) => id + " unresolved SEC event (" + event.form + " " + event.items.join(",") + "): ";
/** The standing rule that withholds a filing, when one does: " by rule (Item 2.01, completed acquisition or disposition)". */
function withholdRule(event: EventTarget) {
  const rule = filingRoute(event);
  return rule.kind === "withhold" ? " by rule (" + rule.rule + ")" : "";
}

/** A reviewed decision cites the filing's own documents on sec.gov by content hash. */
export function validSources(accession: string, sources: Evidence[]) {
  return sources.length > 0 && sources.every(([url, hash]) =>
    /^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/\d+\/\d{18}\/[A-Za-z0-9_.-]+$/.test(url) &&
    url.includes("/" + accession.replaceAll("-", "") + "/") && /^[0-9a-f]{64}$/.test(hash));
}
