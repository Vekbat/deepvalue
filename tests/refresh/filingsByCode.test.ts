// Filings are decided by code alone: the owner removed the AI filing reader (plan Q1) on Dec 20, 2026. The 138 reviewed
// December filings (december-events-2026-12.json) are replayed one week later, Dec 15-18, 2026, every date moved by
// seven days and each accession number's year moved to 27, so that the archive's decisions, which bind December's own
// accessions, do not apply and the week's own rules route each filing. A member's 8-K or 8-K/A that no rule covers and
// no document cleared publishes on the filed statements with the generic cited note (owner decision D6), as it did with
// the reader switched off; the proposal verifier replays that review from the screened documents.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sha } from "@/data/contentDigest";
import { filingLabel } from "@/data/universe/filingHolds";
import { noteKind } from "@/data/universe/filingRules";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { isMember, nextRegister, PendingFilings } from "../../scripts/refresh/pendingFilings";
import { decemberReviews } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import { inspectFilingQueue, type EventTarget, type PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";
import { derivedRegister, registerDifferences, verifyReview } from "../../scripts/refresh/verifyProposal";

type Row = { symbol: string; secForm?: string; event: EventTarget };
const { events } = JSON.parse(readFileSync("tests/refresh/fixtures/december-events-2026-12.json", "utf8")) as { events: Row[] };
const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };
const PREVIOUS = "2026-12-15", SESSION = "2026-12-18";

const WEEK = 7 * 86_400_000;
const later = (date: string) => new Date(Date.parse(date) + WEEK).toISOString().slice(0, date.length === 10 ? 10 : undefined);
const renumber = (accession: string) => accession.replace("-26-", "-27-");
const shifted = <T extends EventTarget | PeriodicTarget>(e: T): T => ({ ...e, accession: renumber(e.accession), filed: later(e.filed),
  accepted: new Date(Date.parse(e.accepted) + WEEK).toISOString(), period: e.period && later(e.period) });
const key = (symbol: string, accession: string) => symbol + "/" + accession;

const rows = events.map(row => ({ ...row, event: shifted(row.event) }));
const reports: Record<string, Row[]> = {
  "0000726958": [{ symbol: "CASY", event: shifted({ cik: "0000726958", accession: "0000726958-26-000094", filed: "2026-12-08",
    accepted: "2026-12-08T21:31:19.000Z", form: "10-Q", period: "2026-10-31", classification: "other", items: [] }) }],
  "0000936395": [{ symbol: "CIEN", event: shifted({ cik: "0000936395", accession: "0001628280-26-078523", filed: "2026-12-11",
    accepted: "2026-12-11T13:52:22.000Z", form: "10-K", period: "2026-10-31", classification: "other", items: [] }) }],
  "0001397187": [{ symbol: "LULU", event: shifted({ cik: "0001397187", accession: "0001397187-26-000150", filed: "2026-12-08",
    accepted: "2026-12-08T21:10:31.000Z", form: "10-Q", period: "2026-11-01", classification: "other", items: [] }) }],
};

function page(cik: string, listed: Row[]) {
  const column = <T,>(f: (row: Row) => T) => listed.map(f);
  return { cik, filings: { files: [], recent: {
    accessionNumber: column(r => r.event.accession), filingDate: column(r => r.event.filed),
    acceptanceDateTime: column(r => r.event.accepted), reportDate: column(r => r.event.period),
    form: column(r => r.secForm ?? r.event.form), items: column(r => r.event.items.join(",")),
    primaryDocDescription: column(() => ""),
  } } };
}

/** The shifted week as the SEC step would list it: each filing read by the queue under the form the SEC gives it. */
function week() {
  const queues = new Map<string, EventTarget[]>();
  const periodic = new Map<string, PeriodicTarget[]>();
  for (const [cik, listed] of Map.groupBy(rows, row => row.event.cik)) {
    const unique = [...new Map([...listed, ...reports[cik] ?? []].map(row => [row.event.accession, row])).values()];
    const read = inspectFilingQueue(page(cik, unique), cik, PREVIOUS, SESSION);
    for (const row of listed) {
      const event = read.events.find(e => e.accession === row.event.accession);
      if (event) queues.set(row.symbol, [...queues.get(row.symbol) ?? [], event]);
    }
    if (read.periodic.length) periodic.set(listed[0].symbol, read.periodic);
  }
  return Activity.parse({ schema: 2, previous: PREVIOUS, session: SESSION, sampled: SESSION + "T23:00:00.000Z",
    digest: "a".repeat(64), expected, checked: expected, interrupted: false, failures: [],
    changes: [...queues].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, queue]) => {
      const filed = periodic.get(symbol) ?? [];
      return { symbol, deferred: none, reports: filed.map(target => ({ target, review: "not-requested" })),
        queue: queue.sort((a, b) => a.accession.localeCompare(b.accession)),
        periodic: { count: filed.length, example: filed[0]?.accession ?? null },
        events: { count: queue.length, example: queue[0].accession } };
    }) });
}

const activity = week();
const review = reviewTransactions(activity);
/** The reviewer's recorded decision on each filing, under its replayed accession. */
const reviewer = new Map(decemberReviews.map(([symbol, accession, disposition]) => [key(symbol, renumber(accession)), disposition]));

describe("filings no rule covers, decided by code alone", () => {
  it("publishes every member 8-K or 8-K/A no rule covers on the filed statements with the generic cited note (D6)", () => {
    expect(review.reviews).toHaveLength(decemberReviews.length);
    expect(review.site).toEqual([]);
    // The generic note also covers other forms no rule covers (a 424B3, say) and outside issuers, which the register
    // does not list; these are the members' current reports.
    const listedFor = (r: { symbol: string; accession: string }) => review.filedBasis.find(f => f.symbol === r.symbol && f.event.accession === r.accession);
    const generic = review.reviews.filter(r => r.disposition === "filed-basis" && r.note?.startsWith("Filing not yet reviewed (") &&
      /^8-K(\/A)?$/.test(listedFor(r)?.event.form ?? ""));
    // The 35 filings the reader would have read (its December replay, tallied by the reviewer's decision): the reviewer
    // published 28 of them in other ways and noted 7.
    const tally: Record<string, number> = {};
    for (const r of generic) {
      const recorded = reviewer.get(key(r.symbol, r.accession))!;
      tally[recorded] = (tally[recorded] ?? 0) + 1;
    }
    expect(tally).toEqual({ authorization: 2, commitment: 2, declared: 6, "filed-basis": 7, governance: 8, guidance: 4, pending: 4, reconciled: 2 });
    for (const r of generic) {
      const listed = listedFor(r);
      expect(listed!.event.form).toMatch(/^8-K(\/A)?$/);
      expect(noteKind(listed!.event)).toBe("filing");
      expect(isMember(listed!.ticker)).toBe(true);
      expect(r.note).toBe("Filing not yet reviewed (" + filingLabel(listed!.event) + "). Values stay on the filed statements and do not reflect it.");
      // A noted filing carries its citation and nothing else: no model's decision, digest or quote.
      expect(Object.keys(listed!).sort()).toEqual(["event", "symbol", "ticker"]);
    }
    // Nothing the reviewer withheld is published by the rules.
    for (const r of review.reviews)
      if (reviewer.get(key(r.symbol, r.accession)) === "withhold") expect(["filed-basis", "withhold", "unresolved"]).toContain(r.disposition);
  });

  it("keeps the register's notes to the filing's citation: a note with any other field does not parse", () => {
    const listed = review.filedBasis[0];
    const register = { schema: 1, asOf: SESSION, issuers: [], releases: [listed] };
    expect(PendingFilings.parse(register).releases).toEqual([listed]);
    expect(() => PendingFilings.parse({ ...register, releases: [{ ...listed, reader: { note: "x", decision: "a".repeat(64) } }] })).toThrow();
  });

  it("verifies a proposal's review by replaying it from the screened documents bound in the evidence", () => {
    const prior = PendingFilings.parse({ schema: 1, asOf: PREVIOUS, issuers: [], releases: [] });
    const documents = Buffer.from(JSON.stringify([]));
    const replay = reviewTransactions(activity, [], prior);
    const eventReviews = JSON.parse(JSON.stringify(replay.reviews));
    const input = { digest: sha(documents), documents, activity, priorRegister: prior, eventReviews, events: replay.digest };
    expect(() => verifyReview(input)).not.toThrow();
    expect(() => verifyReview({ ...input, digest: sha("[ ]") })).toThrow("The screened filing documents differ from the evidence");
    const changed = structuredClone(eventReviews);
    const at = changed.findIndex((r: { note: string | null }) => r.note?.startsWith("Filing not yet reviewed ("));
    changed[at] = { ...changed[at], disposition: "no-impact", note: null };
    expect(() => verifyReview({ ...input, eventReviews: changed })).toThrow("The week's filing review differs from the one its documents give");
    // Regression (review of cc4e8ed3): the review's digest in the evidence (`events`) was never compared with the replay.
    expect(() => verifyReview({ ...input, events: "0".repeat(64) })).toThrow("The week's filing review digest differs from the evidence");
  });

  it("derives the register the stage writes from the replayed review, so no note or hold can be left out (review of 9fd1a964)", () => {
    const prior = PendingFilings.parse({ schema: 1, asOf: PREVIOUS, issuers: [], releases: [] });
    const documents = Buffer.from(JSON.stringify([]));
    const replay = reviewTransactions(activity, [], prior);
    const replayed = verifyReview({ digest: sha(documents), documents, activity, priorRegister: prior,
      eventReviews: JSON.parse(JSON.stringify(replay.reviews)), events: replay.digest });
    // A new hold keeps the headline the release published: one per member the week withholds (values are fixtures).
    const headlines = [...new Set(replayed.pending.map(p => p.ticker))].filter(isMember)
      .map(ticker => ({ ticker, price: 100, value: 90, method: "DCF", gap: -0.1 }));
    // What the stage writes (stageData.ts): no report is read in the replay, so no statements retire anything.
    const staged = nextRegister(SESSION, { pending: replayed.pending, releases: replayed.filedBasis, statements: {} }, prior,
      { date: PREVIOUS, rows: headlines });
    const derived = derivedRegister(SESSION, replayed, prior, headlines, () => null, {});
    expect(derived).toEqual(staged);
    expect(registerDifferences(staged, derived)).toEqual([]);
    // Every member's generic note is in it, and each one, or each hold, left out is named.
    expect(derived.releases.filter(r => noteKind(r.event) === "filing").length).toBeGreaterThanOrEqual(35);
    for (const [at, note] of derived.releases.entries())
      expect(registerDifferences({ ...staged, releases: staged.releases.filter((_, i) => i !== at) }, derived))
        .toEqual([note.ticker + " " + note.event.accession + " (" + note.event.form + ") must be noted on the filed statements, but the proposed register omits the note"]);
    expect(derived.issuers.length).toBeGreaterThan(0);
    for (const [at, hold] of derived.issuers.entries())
      expect(registerDifferences({ ...staged, issuers: staged.issuers.filter((_, i) => i !== at) }, derived))
        .toEqual([hold.ticker + " must be withheld for " + hold.events.map(e => e.event.accession + " (" + e.event.form + ")").join(", ") +
          ", but the proposed register omits the hold"]);
  });
});

describe("no AI in the weekly refresh", () => {
  it("gives the refresh workflow no AI key, switch or environment, and sends the screened documents with the proposal", () => {
    const workflow = readFileSync(".github/workflows/refresh.yml", "utf8");
    expect(workflow).not.toMatch(/_API_KEY|ANTHROPIC|OPENAI|DEEPVALUE_FILING_AI|environment:/);
    expect(workflow).toContain("            ${{ runner.temp }}/filing-documents.json\n");
    // And the SEC identity comparison's bytes, which the verifier replays (secProbe.ts IdentityEvidence).
    expect(workflow).toContain("            ${{ runner.temp }}/sec-identity.json\n");
  });

  it("calls no model from the refresh scripts", () => {
    for (const entry of readdirSync("scripts/refresh", { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:[cm]?[jt]s)$/.test(entry.name)) continue;
      const text = readFileSync(join(entry.parentPath, entry.name), "utf8");
      // No AI SDK, and nothing of the memo lane's (its providers, ledger and budget), imported (statically or dynamically) or required.
      expect(text, entry.name).not.toMatch(/(?:from|import\s*\(?|require\s*\()\s*["'](?:@anthropic-ai\/|openai|[./]*\/memos\/)/);
    }
  });
});
