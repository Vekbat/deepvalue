// The AI filing reader (plan Q1) replayed over the 138 reviewed December filings (december-events-2026-12.json, the
// decemberReplay archive). The December window itself is held whole by the archive (siteLevel), so the same filings are
// replayed one week later, Dec 15-18, 2026, every date moved by exactly seven days and each accession number's year
// moved to 27, so that the archive's decisions, which bind December's own accessions, do not apply: the week's own rules
// route each filing, and the reader decides the member 8-Ks no rule covers. The reader is a mock fed the
// reviewer's recorded decision on each filing; the documents it reads are written here to say what that decision says,
// since the filings' text is not saved. Enterprise values are the saved ones (peer-multiples.json).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import {
  decideAll, enterpriseValue, ReaderEvidence, readerKey, readerOutcome, ReaderRequests, readerEvidence, type EvTrace, type RawRead,
  type ReaderPacket, type SavedComparables, type ValidRead,
} from "../../scripts/refresh/filingReader";
import { decemberReviews, type Disposition } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import { inspectFilingQueue, type EventTarget, type PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions, type ReaderReview } from "../../scripts/refresh/transactionReview";
import { nextRegister, PendingFilings } from "../../scripts/refresh/pendingFilings";
import { nextDecisions, FilingDecisions } from "../../scripts/refresh/filingReader";
import { verifyReader } from "../../scripts/refresh/verifyProposal";
import { answer, ok, packet, raw, second } from "../helpers/filingReader";

type Row = { symbol: string; secForm?: string; event: EventTarget };
const { events } = JSON.parse(readFileSync("tests/refresh/fixtures/december-events-2026-12.json", "utf8")) as { events: Row[] };
const comparables = JSON.parse(readFileSync("src/data/reference/peer-multiples.json", "utf8")) as SavedComparables;
const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };
const PREVIOUS = "2026-12-15", SESSION = "2026-12-18";

const WEEK = 7 * 86_400_000;
const later = (date: string) => new Date(Date.parse(date) + WEEK).toISOString().slice(0, date.length === 10 ? 10 : undefined);
const renumber = (accession: string) => accession.replace("-26-", "-27-");
const shifted = <T extends EventTarget | PeriodicTarget>(e: T): T => ({ ...e, accession: renumber(e.accession), filed: later(e.filed),
  accepted: new Date(Date.parse(e.accepted) + WEEK).toISOString(), period: e.period && later(e.period) });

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
/** The reviewer's recorded decision on each filing, under its replayed accession. */
const reviewer = new Map(decemberReviews.map(([symbol, accession, disposition]) => [readerKey(symbol, renumber(accession)), disposition]));
/** What the reviewer published without a note. A filing they withheld or noted must never be among these. */
const NOTED_OR_WITHHELD: ReadonlySet<Disposition> = new Set(["filed-basis", "withhold"]);
const published = (disposition: string) => !["filed-basis", "withhold", "unresolved"].includes(disposition);
const off = reviewTransactions(activity);
const candidates = reviewTransactions(activity, [], undefined, undefined, { retry: new Set() }).candidates;

const millions = (usd: number) => "$" + Math.round(usd / 1e6).toLocaleString("en-US") + " million";
/** The share of enterprise value each synthetic document states, with the issuer's saved value or $40 billion without one. */
const at = (ev: EvTrace, share: number) => Math.round(share * (ev.value ?? 4e10) / 1e6) * 1e6;

/**
 * A document saying what the reviewer decided, and the read a model faithful to it would give. Noted: an effect between
 * 2% and 10% of enterprise value, completed. Withheld: 25%. Pending (published while a deal is pending): 3%, not yet
 * completed. Anything else published: an event with no amount and no balance-sheet effect.
 */
function written(disposition: Disposition, ev: EvTrace, filed: string): { text: string; read: ValidRead } {
  if (disposition === "filed-basis" || disposition === "withhold") {
    const usd = at(ev, disposition === "withhold" ? 0.25 : 0.05);
    const text = "On " + filed + ", the Company completed the issuance of " + millions(usd) + " aggregate principal amount of senior notes.";
    return { text, read: answer(text, { amounts: [{ usd, role: "effect", description: "senior notes issued", quote: text }] }) };
  }
  if (disposition === "pending") {
    const usd = at(ev, 0.03);
    const text = "On " + filed + ", the Company agreed to acquire the business for " + millions(usd) + ". The acquisition is expected to close in 2027.";
    return { text, read: answer(text, { event: { kind: "acquisition", quote: text }, completed: { status: "no", quote: "is expected to close in 2027" },
      effect: { status: "balance-sheet", quote: text }, amounts: [{ usd, role: "effect", description: "purchase price", quote: text }] }) };
  }
  const text = "On " + filed + ", the Board of Directors of the Company approved an amendment to the Company's bylaws.";
  return { text, read: answer(text, { event: { kind: "governance", quote: text }, effect: { status: "none", quote: text } }) };
}

/** The packets the SEC step would record, the reads a mock gives (`mock`), and the week reviewed with the decisions. */
function readWeek(mock: (p: ReaderPacket, ev: EvTrace, faithful: ValidRead) => RawRead[]) {
  const packets: ReaderPacket[] = [], reads: RawRead[] = [];
  for (const { symbol, ticker, event } of candidates) {
    const ev = enterpriseValue(ticker, comparables);
    const { text, read } = written(reviewer.get(readerKey(symbol, event.accession))!, ev, event.filed);
    const p = packet(text, null, { symbol, ticker, event });
    packets.push(p);
    reads.push(...mock(p, ev, read));
  }
  const requests = ReaderRequests.parse({ schema: 1, session: SESSION, enabled: true, reason: "on", retry: [], packets });
  const evidence = readerEvidence(requests, { schema: 1, session: SESSION, reads, skipped: [],
    spend: { dollars: 0, unknown: { requests: 0, dollars: 0 } } }, candidates);
  const decisions = decideAll(ReaderEvidence.parse(evidence), t => enterpriseValue(t, comparables), SESSION);
  const reader: ReaderReview = { retry: new Set(), outcomes: new Map(decisions.map(d => [readerKey(d.symbol, d.accession), readerOutcome(d)])) };
  return { decisions, evidence, review: reviewTransactions(activity, [], undefined, undefined, reader) };
}

/** Every filing the reviewer withheld or noted stays withheld or noted; and every filing the week holds stays held. */
function neverClearsWhatTheReviewerHeld(review: ReturnType<typeof reviewTransactions>) {
  expect(review.reviews).toHaveLength(decemberReviews.length);
  for (const row of review.reviews) {
    const recorded = reviewer.get(readerKey(row.symbol, row.accession))!;
    if (NOTED_OR_WITHHELD.has(recorded)) expect(published(row.disposition), row.symbol + "/" + row.accession + " " + recorded + " -> " + row.disposition).toBe(false);
  }
  // A filing the week's rules withhold is never a candidate, so the reader never reaches it.
  const held = new Set(off.pending.map(p => readerKey(p.symbol, p.event.accession)));
  for (const key of held) expect(review.pending.some(p => readerKey(p.symbol, p.event.accession) === key), key).toBe(true);
  expect(review.site).toEqual(off.site);
}

describe("the December filings, replayed a week later with the reader", () => {
  it("reads only the member 8-Ks no rule covers, none of which the reviewer withheld", () => {
    expect(off.site).toEqual([]);
    const tally: Record<string, number> = {};
    for (const c of candidates) {
      expect(c.event.form, c.symbol).toMatch(/^8-K(\/A)?$/);
      const recorded = reviewer.get(readerKey(c.symbol, c.event.accession))!;
      tally[recorded] = (tally[recorded] ?? 0) + 1;
    }
    expect(tally).toEqual({ authorization: 2, commitment: 2, declared: 6, "filed-basis": 7, governance: 8, guidance: 4, pending: 4, reconciled: 2 });
    // Every filing the reviewer withheld is withheld or noted by the week's own rules (a tripwire item withholds; an
    // earnings release, like COST's, publishes with the release note), and none reaches the reader.
    const withheld = decemberReviews.filter(r => r[2] === "withhold").map(r => readerKey(r[0], renumber(r[1])));
    expect(withheld.length).toBeGreaterThan(0);
    const routed = new Map(off.reviews.map(r => [readerKey(r.symbol, r.accession), r.disposition]));
    for (const key of withheld) {
      expect(published(routed.get(key)!), key + " " + routed.get(key)).toBe(false);
      expect(candidates.some(c => readerKey(c.symbol, c.event.accession) === key), key).toBe(false);
    }
  });

  it("changes nothing with the reader off: the same reviews, holds, notes and digest", () => {
    const listed = reviewTransactions(activity, [], undefined, undefined, { retry: new Set() });
    expect(listed).toEqual(off);
    // Off, every candidate takes the generic note (D6), as on main.
    for (const c of candidates) expect(off.filedBasis.some(f => f.symbol === c.symbol && f.event.accession === c.event.accession && !f.reader)).toBe(true);
  });

  it("with a reader fed the reviewer's decisions, never clears what the reviewer withheld or noted", () => {
    const { decisions, review } = readWeek((p, ev, faithful) => [raw(p, ev, ok(faithful))]);
    const noted = candidates.filter(c => reviewer.get(readerKey(c.symbol, c.event.accession)) === "filed-basis");
    const NOTED = noted.length, MISSING_EV = noted.filter(c => enterpriseValue(c.ticker, comparables).value === null).length;
    // News Corp's three filings are read under its A shares' workspace (NWSA), whose value is saved; Apollo's is not.
    expect([NOTED, MISSING_EV, noted.map(c => c.symbol).join(" ")]).toEqual([7, 1, "APO AVGO BDX CRH NWS NWS NWS"]);
    neverClearsWhatTheReviewerHeld(review);
    expect(decisions).toHaveLength(candidates.length);
    const outcome = new Map(decisions.map(d => [readerKey(d.symbol, d.accession), d]));
    for (const c of candidates) {
      const key = readerKey(c.symbol, c.event.accession), d = outcome.get(key)!;
      const recorded = reviewer.get(key)!;
      if (recorded === "filed-basis") {
        // Noted by the reader with its own cited note, or withheld where no enterprise value is saved (APO).
        const ev = enterpriseValue(c.ticker, comparables);
        expect([d.outcome, d.rule], key).toEqual(ev.value === null ? ["withhold", "ev-missing"] : ["note", "2-10pct"]);
        if (d.outcome === "note") expect(review.filedBasis.find(f => readerKey(f.symbol, f.event.accession) === key)?.reader?.note).toBe(d.note);
      } else {
        expect([d.outcome, d.rule], key).toEqual(["clear", recorded === "pending" ? "not-completed" : "no-effect"]);
        expect(review.reviews.find(r => readerKey(r.symbol, r.accession) === key)?.disposition).toBe("no-impact");
      }
    }
    const count = (o: string) => decisions.filter(d => d.outcome === o).length;
    expect({ clear: count("clear"), note: count("note"), withhold: count("withhold") }).toEqual({ clear: 28, note: NOTED - MISSING_EV, withhold: MISSING_EV });
  });

  it("with a reader that finds no effect anywhere, first and second, the code's scan still withholds every filing the reviewer noted", () => {
    const blind = (p: ReaderPacket, ev: EvTrace, faithful: ValidRead): RawRead[] => {
      const text = faithful.event.quote;
      const nothing = answer(text, { event: { kind: "other", quote: text }, effect: { status: "none", quote: text }, amounts: [] });
      const first = raw(p, ev, ok(nothing));
      try { return [first, second(p, ev, first, ok(nothing))]; } catch { return [first]; }
    };
    const { decisions, review } = readWeek(blind);
    neverClearsWhatTheReviewerHeld(review);
    for (const d of decisions) {
      const recorded = reviewer.get(readerKey(d.symbol, d.accession))!;
      if (recorded === "filed-basis" || recorded === "pending") expect([d.outcome, d.rule], d.symbol).toEqual(["withhold", "unlisted-amount"]);
    }
  });

  it("with no reads at all (no key, a stop, the cap, a timeout), withholds every candidate to be read again", () => {
    const requests = ReaderRequests.parse({ schema: 1, session: SESSION, enabled: true, reason: "on", retry: [], packets: [] });
    const decisions = decideAll(readerEvidence(requests, null, candidates), t => enterpriseValue(t, comparables), SESSION);
    const review = reviewTransactions(activity, [], undefined, undefined, { retry: new Set(),
      outcomes: new Map(decisions.map(d => [readerKey(d.symbol, d.accession), readerOutcome(d)])) });
    neverClearsWhatTheReviewerHeld(review);
    expect(decisions.every(d => d.outcome === "withhold" && d.retry)).toBe(true);
    for (const c of candidates) expect(review.pending.some(p => p.symbol === c.symbol && p.event.accession === c.event.accession)).toBe(true);
  });
});

describe("the proposal verifier, on the replayed week", () => {
  const prior = PendingFilings.parse({ schema: 1, asOf: PREVIOUS, issuers: [], releases: [] });
  const published = FilingDecisions.parse({ schema: 1, asOf: "2026-12-11", decisions: [] });
  /** The week as the stage would leave it: the reads file, the register and the decisions file, from a faithful reader. */
  function proposal() {
    const { decisions, evidence, review } = readWeek((p, ev, faithful) => [raw(p, ev, ok(faithful))]);
    const rows = [...new Set(review.pending.map(p => p.ticker))].map(ticker => ({ ticker, price: 100, value: 120, method: "DCF", gap: 0.2 }));
    const register = nextRegister(SESSION, { pending: review.pending, releases: review.filedBasis, statements: {} }, prior, { date: PREVIOUS, rows });
    const bytes = Buffer.from(JSON.stringify(evidence));
    return { decisions, register, input: { evidence: { enabled: true, sha256: sha(bytes), decisions: digest(decisions) }, bytes, session: SESSION, activity,
      priorRegister: prior, register, published, candidate: nextDecisions(SESSION, decisions, published, register), comparables,
      reviews: review.reviews, statements: () => null } };
  }

  it("recomputes every decision from the reads and accepts the stage's own", () => {
    const { decisions, input } = proposal();
    const { readerCleared } = verifyReader(input);
    const cleared = decisions.find(d => d.outcome === "clear")!;
    expect(readerCleared(cleared.symbol, candidates.find(c => c.event.accession === cleared.accession)!.event)).toBe(true);
  });

  it("refuses a decision, a register or a reads file the recorded reads do not give", () => {
    const { decisions, register, input } = proposal();
    const noted = decisions.find(d => d.outcome === "note")!;
    // A tampered outcome in the saved decisions file.
    const forged = FilingDecisions.parse({ ...input.candidate, decisions: input.candidate.decisions.map(d => d === input.candidate.decisions.find(x => x.accession === noted.accession)
      ? { ...d, outcome: "clear", rule: "under-2pct", note: null } : d) });
    expect(() => verifyReader({ ...input, candidate: forged })).toThrow(/saved filing decisions differ/);
    // A noted filing dropped from the register's releases, so it would publish without its note.
    const dropped = PendingFilings.parse({ ...register, releases: register.releases.filter(r => r.event.accession !== noted.accession) });
    expect(() => verifyReader({ ...input, register: dropped, candidate: nextDecisions(SESSION, decisions, published, dropped) }))
      .toThrow(/not noted in the register with the reader's note/);
    // A candidate dropped from the reads file, as if it had never been read.
    const file = ReaderEvidence.parse(JSON.parse(input.bytes.toString()));
    const fewer = Buffer.from(JSON.stringify({ ...file, packets: file.packets.slice(1), reads: file.reads.filter(r => r.eventDigest !== file.packets[0]!.eventDigest) }));
    expect(() => verifyReader({ ...input, bytes: fewer, evidence: { ...input.evidence, sha256: sha(fewer) } })).toThrow(/was not read/);
    // A reads file the evidence does not bind.
    expect(() => verifyReader({ ...input, bytes: Buffer.concat([input.bytes, Buffer.from(" ")]) })).toThrow(/differ from the evidence/);
    // A different first read (a clear for the noted filing) changes the recomputed decisions.
    const swapped = { ...file, reads: file.reads.map(r => r.eventDigest === noted.eventDigest && r.outcome.ok
      ? { ...r, outcome: { ok: true as const, value: { ...(r.outcome.value as ValidRead), effect: { status: "none", quote: (r.outcome.value as ValidRead).effect.quote } } } } : r) };
    const swappedBytes = Buffer.from(JSON.stringify(swapped));
    expect(() => verifyReader({ ...input, bytes: swappedBytes, evidence: { ...input.evidence, sha256: sha(swappedBytes) } })).toThrow(/decisions differ from the evidence/);
  });

  it("with the reader off, refuses any change to the decisions file and any new reader note", () => {
    const { input } = proposal();
    const offFile = ReaderEvidence.parse({ schema: 1, session: SESSION, enabled: false, reason: "DEEPVALUE_FILING_AI is not set to true", retry: [], packets: [], reads: [], skipped: [] });
    const bytes = Buffer.from(JSON.stringify(offFile));
    const offInput = { ...input, bytes, evidence: { enabled: false, sha256: sha(bytes), decisions: digest([]) }, candidate: published };
    const offRegister = nextRegister(SESSION, { pending: off.pending, releases: off.filedBasis, statements: {} }, prior,
      { date: PREVIOUS, rows: [...new Set(off.pending.map(p => p.ticker))].map(ticker => ({ ticker, price: 100, value: 120, method: "DCF", gap: 0.2 })) });
    expect(verifyReader({ ...offInput, register: offRegister }).readerCleared("ADBE", candidates[0]!.event)).toBe(false);
    expect(() => verifyReader({ ...offInput, register: offRegister, candidate: input.candidate })).toThrow(/changed with the reader off/);
    expect(() => verifyReader({ ...offInput, register: input.register })).toThrow(/reader note with the reader off/);
  });
});
