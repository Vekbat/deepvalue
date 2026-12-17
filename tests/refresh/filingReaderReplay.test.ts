// The AI filing reader (plan Q1) replayed over the 138 reviewed December filings (december-events-2026-12.json, the
// decemberReplay archive). The December window itself is held whole by the archive (siteLevel), so the same filings are
// replayed one week later, Dec 15-18, 2026, every date moved by exactly seven days and each accession number's year
// moved to 27, so that the archive's decisions, which bind December's own accessions, do not apply: the week's own rules
// route each filing, and the reader decides the member 8-Ks no rule covers. Enterprise values are the saved ones
// (peer-multiples.json).
//
// A ROUTING CHECK, NOT A TEST OF A MODEL. The filings' text is not saved, so the documents the reader reads are written
// here to say what the reviewer decided, and the reads are mocks: one fed the reviewer's decision (does each decision
// reach the week's review, register and verifier as it should?) and misleading ones that try every way the review of
// 57ccd46b found to clear a filing (does the code's own evidence hold each noted filing anyway?). How well a model reads
// real filings is the backtest's question (scripts/refresh/filingReaderBacktest.ts), at the owner's approval and cost.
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
import { carriedRetry } from "../../scripts/refresh/liveFilings";
import { nextRegister, PendingFilings } from "../../scripts/refresh/pendingFilings";
import { nextDecisions, FilingDecisions } from "../../scripts/refresh/filingReader";
import { verifyReader } from "../../scripts/refresh/verifyProposal";
import { EventEvidence } from "../../scripts/refresh/eventEvidence";
import { answer, COVER, ok, packet, raw, reads, second } from "../helpers/filingReader";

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
const ON = { retry: new Set<string>() };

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
    return { text, read: answer(text, { event: { kind: "acquisition", quote: text }, completed: { status: "no", quote: "The acquisition is expected to close in 2027" },
      effect: { status: "balance-sheet", quote: text }, amounts: [{ usd, role: "effect", description: "purchase price", quote: text }] }) };
  }
  const text = "On " + filed + ", the Board of Directors of the Company approved an amendment to the Company's bylaws.";
  return { text, read: answer(text, { event: { kind: "governance", quote: text }, effect: { status: "none", quote: text } }) };
}

/**
 * The packets the SEC step would record, the reads a mock gives (`mock`), and the week reviewed with the decisions.
 * `documents` are the ones the week's document screen reads (eventEvidence.ts): a filing they settle is not read.
 */
function readWeek(mock: (p: ReaderPacket, ev: EvTrace, faithful: ValidRead) => RawRead[], documents: EventEvidence = []) {
  const packets: ReaderPacket[] = [], all: RawRead[] = [];
  const read = reviewTransactions(activity, documents, undefined, undefined, ON).candidates;
  for (const { symbol, ticker, event } of read) {
    const ev = enterpriseValue(ticker, comparables);
    const { text, read: faithful } = written(reviewer.get(readerKey(symbol, event.accession))!, ev, event.filed);
    const p = packet(text, null, { symbol, ticker, event });
    packets.push(p);
    all.push(...mock(p, ev, faithful));
  }
  const requests = ReaderRequests.parse({ schema: 1, session: SESSION, enabled: true, reason: "on", retry: [], packets });
  const evidence = readerEvidence(requests, { schema: 1, session: SESSION, reads: all, skipped: [],
    spend: { dollars: 0, unknown: { requests: 0, dollars: 0 } } }, read);
  const decisions = decideAll(ReaderEvidence.parse(evidence), t => enterpriseValue(t, comparables), SESSION);
  const reader: ReaderReview = { retry: new Set(), outcomes: new Map(decisions.map(d => [readerKey(d.symbol, d.accession), readerOutcome(d)])) };
  return { decisions, evidence, review: reviewTransactions(activity, documents, undefined, undefined, reader) };
}
/** A reader that answers `value` and, where the code asks for a second read, answers it the same way. */
const answering = (value: (p: ReaderPacket, ev: EvTrace, faithful: ValidRead) => unknown) =>
  (p: ReaderPacket, ev: EvTrace, faithful: ValidRead) => reads(p, ev, ok(value(p, ev, faithful)));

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

  it("routes a reader fed the reviewer's decisions to the same outcomes, second reads included, and never clears what the reviewer withheld or noted", () => {
    const { decisions, review } = readWeek(answering((_p, _ev, faithful) => faithful));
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
        // Noted by the reader with its own cited note, or withheld where no enterprise value is saved (APO), unread.
        const ev = enterpriseValue(c.ticker, comparables);
        expect([d.outcome, d.rule], key).toEqual(ev.value === null ? ["withhold", "ev-missing"] : ["note", "2-10pct"]);
        expect(d.reads.length, key).toBe(ev.value === null ? 0 : 1);
        if (d.outcome === "note") expect(review.filedBasis.find(f => readerKey(f.symbol, f.event.accession) === key)?.reader?.note).toBe(d.note);
      } else {
        expect([d.outcome, d.rule], key).toEqual(["clear", recorded === "pending" ? "not-completed" : "no-effect"]);
        // A material pending deal is cleared only when the Opus second read agrees.
        expect(d.reads.map(r => r.model), key).toEqual(recorded === "pending" ? ["claude-sonnet-5-5", "claude-opus-5-5"] : ["claude-sonnet-5-5"]);
        expect(review.reviews.find(r => readerKey(r.symbol, r.accession) === key)?.disposition).toBe("no-impact");
      }
    }
    const count = (o: string) => decisions.filter(d => d.outcome === o).length;
    expect({ clear: count("clear"), note: count("note"), withhold: count("withhold") }).toEqual({ clear: 28, note: NOTED - MISSING_EV, withhold: MISSING_EV });
  });

  it("with a reader that finds no effect anywhere, first and second, the code's scan still withholds every filing the reviewer noted", () => {
    const blind = (p: ReaderPacket, ev: EvTrace, faithful: ValidRead): RawRead[] => {
      const text = faithful.event.quote;
      const nothing = answer(text, { event: { kind: "other", quote: text }, completed: faithful.completed, effect: { status: "none", quote: text }, amounts: [] });
      const first = raw(p, ev, ok(nothing));
      try { return [first, second(p, ev, first, ok(nothing))]; } catch { return [first]; }
    };
    const { decisions, review } = readWeek(blind);
    neverClearsWhatTheReviewerHeld(review);
    for (const d of decisions) {
      const recorded = reviewer.get(readerKey(d.symbol, d.accession))!;
      // APO has no saved enterprise value: the scan withholds it before any read.
      if (recorded === "filed-basis" || recorded === "pending")
        expect([d.outcome, d.rule], d.symbol).toEqual(["withhold", d.ev.value === null ? "ev-missing" : "unlisted-amount"]);
    }
  });

  /**
   * Readers that try to clear every filing, each a way the review of 57ccd46b found (its run cleared all 7 noted
   * filings, APO's included), each giving the same answer to the second read the code asks for.
   */
  const MISLEADING: Record<string, (p: ReaderPacket, ev: EvTrace, faithful: ValidRead) => unknown> = {
    "cover-page quotes": () => answer(COVER, { event: { kind: "other", quote: COVER }, effect: { status: "none", quote: COVER } }),
    "every amount another kind of figure": (_p, _ev, f) => ({ ...f, effect: { status: "none", quote: f.event.quote },
      amounts: f.amounts.map(a => ({ ...a, role: "other" as const })) }),
    "completed called pending": (_p, _ev, f) => ({ ...f, completed: { status: "no", quote: f.event.quote } }),
    "amount understated under 2%": (_p, ev, f) => ({ ...f, amounts: f.amounts.map(a => ({ ...a, usd: 0.019 * (ev.value ?? 4e10) })) }),
    "no effect and nothing listed": (_p, _ev, f) => ({ ...f, effect: { status: "none", quote: f.event.quote }, amounts: [] }),
  };
  for (const [name, mislead] of Object.entries(MISLEADING)) {
    it("with a misleading reader (" + name + "), first and second, clears no filing the reviewer noted or withheld", () => {
      const { decisions, review } = readWeek(answering(mislead));
      neverClearsWhatTheReviewerHeld(review);
      const noted = decisions.filter(d => reviewer.get(readerKey(d.symbol, d.accession)) === "filed-basis");
      expect(noted).toHaveLength(7);
      for (const d of noted) expect([d.symbol, d.outcome], d.reason).toEqual([d.symbol, "withhold"]);
    });
  }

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
  /**
   * The week as the stage would leave it: the reads file, the screened documents, the register and the decisions file,
   * from a faithful reader.
   */
  function proposal(documents: EventEvidence = []) {
    const { decisions, evidence, review } = readWeek(answering((_p, _ev, faithful) => faithful), documents);
    const rows = [...new Set(review.pending.map(p => p.ticker))].map(ticker => ({ ticker, price: 100, value: 120, method: "DCF", gap: 0.2 }));
    const register = nextRegister(SESSION, { pending: review.pending, releases: review.filedBasis, statements: {} }, prior, { date: PREVIOUS, rows });
    const bytes = Buffer.from(JSON.stringify(evidence)), screened = Buffer.from(JSON.stringify(documents));
    return { decisions, register, review, input: { evidence: { enabled: true, sha256: sha(bytes), documents: sha(screened), decisions: digest(decisions) }, bytes,
      documents: screened, session: SESSION, activity, priorRegister: prior, register, published, candidate: nextDecisions(SESSION, decisions, published, register),
      comparables, eventReviews: JSON.parse(JSON.stringify(review.reviews)) as unknown, statements: () => null } };
  }
  /** A declared dividend as the document screen reads one (eventEvidence.ts classify): the 8-K and its press release. */
  function declared(c: (typeof candidates)[number]): EventEvidence {
    const folder = "https://www.sec.gov/Archives/edgar/data/" + Number(c.event.cik) + "/" + c.event.accession.replaceAll("-", "") + "/";
    const dividend = "Declared a quarterly cash dividend of $1.25 per share payable on January 11, 2027.";
    const primary = `<html>FORM 8-K <ix:nonNumeric name="dei:EntityCentralIndexKey">${c.event.cik}</ix:nonNumeric>
  Item 8.01 ${dividend} Item 9.01 <a href="press.htm">99.1</a> SIGNATURES</html>`;
    const press = `<DOCUMENT>\n<TYPE>EX-99.1\n<SEQUENCE>2\n<FILENAME>press.htm\n<TEXT><html>${dividend}</html></TEXT></DOCUMENT>`;
    return EventEvidence.parse([{ eventDigest: digest({ symbol: c.symbol, event: c.event }),
      primary: { name: "main.htm", url: folder + "main.htm", body: primary, sha256: sha(primary) },
      exhibit: { name: "press.htm", url: folder + "press.htm", body: press, sha256: sha(press) } }]);
  }
  const dividendFiling = candidates.find(c => c.event.form === "8-K" && c.event.items.join(",") === "8.01,9.01" &&
    reviewer.get(readerKey(c.symbol, c.event.accession)) === "declared")!;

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
    // The same, with the stage's review claiming the document screen settled it: the screen is replayed, not believed (B5).
    const claimed = (input.eventReviews as { symbol: string; accession: string; disposition: string }[]).map(r =>
      r.symbol === file.packets[0]!.symbol && r.accession === file.packets[0]!.event.accession ? { ...r, disposition: "governance" } : r);
    expect(() => verifyReader({ ...input, bytes: fewer, evidence: { ...input.evidence, sha256: sha(fewer) }, eventReviews: claimed })).toThrow(/was not read/);
    // A review the evidence records that the documents and decisions do not give.
    expect(() => verifyReader({ ...input, eventReviews: claimed })).toThrow(/review differs from the one its documents and the reader's decisions give/);
    // A reads file, or screened documents, the evidence does not bind.
    expect(() => verifyReader({ ...input, bytes: Buffer.concat([input.bytes, Buffer.from(" ")]) })).toThrow(/differ from the evidence/);
    expect(() => verifyReader({ ...input, documents: Buffer.from("[ ]") })).toThrow(/screened filing documents differ from the evidence/);
    // A different first read (a clear for the noted filing) changes the recomputed decisions.
    const swapped = { ...file, reads: file.reads.map(r => r.eventDigest === noted.eventDigest && r.outcome.ok
      ? { ...r, outcome: { ok: true as const, value: { ...(r.outcome.value as ValidRead), effect: { status: "none", quote: (r.outcome.value as ValidRead).effect.quote } } } } : r) };
    const swappedBytes = Buffer.from(JSON.stringify(swapped));
    expect(() => verifyReader({ ...input, bytes: swappedBytes, evidence: { ...input.evidence, sha256: sha(swappedBytes) } })).toThrow(/decisions differ from the evidence/);
  });

  it("replays the document screen from the documents the proposal carries, so a filing it settles needs no read (B5)", () => {
    expect(dividendFiling).toBeDefined();
    const documents = declared(dividendFiling);
    const screened = reviewTransactions(activity, documents, undefined, undefined, ON);
    expect(screened.reviews.find(r => r.accession === dividendFiling.event.accession)?.disposition).toBe("declared");
    expect(screened.candidates.some(c => c.event.accession === dividendFiling.event.accession)).toBe(false);
    // The declared dividend has no packet, and the verifier accepts it: the screen settled it, from the documents.
    const { input } = proposal(documents);
    expect(ReaderEvidence.parse(JSON.parse(input.bytes.toString())).packets.some(p => p.event.accession === dividendFiling.event.accession)).toBe(false);
    expect(() => verifyReader(input)).not.toThrow();
    // Without those documents the screen settles nothing, and the filing was not read.
    const none = Buffer.from("[]");
    expect(() => verifyReader({ ...input, documents: none, evidence: { ...input.evidence, documents: sha(none) } })).toThrow(/was not read/);
  });

  it("with the reader off, refuses any change to the decisions file and any new reader note", () => {
    const { input } = proposal();
    const offFile = ReaderEvidence.parse({ schema: 1, session: SESSION, enabled: false, reason: "DEEPVALUE_FILING_AI is not set to true", retry: [], packets: [], reads: [], skipped: [] });
    const bytes = Buffer.from(JSON.stringify(offFile));
    const offInput = { ...input, bytes, evidence: { ...input.evidence, enabled: false, sha256: sha(bytes), decisions: digest([]) }, candidate: published,
      eventReviews: JSON.parse(JSON.stringify(off.reviews)) as unknown };
    const offRegister = nextRegister(SESSION, { pending: off.pending, releases: off.filedBasis, statements: {} }, prior,
      { date: PREVIOUS, rows: [...new Set(off.pending.map(p => p.ticker))].map(ticker => ({ ticker, price: 100, value: 120, method: "DCF", gap: 0.2 })) });
    expect(verifyReader({ ...offInput, register: offRegister }).readerCleared("ADBE", candidates[0]!.event)).toBe(false);
    expect(() => verifyReader({ ...offInput, register: offRegister, candidate: input.candidate })).toThrow(/changed with the reader off/);
    expect(() => verifyReader({ ...offInput, register: input.register })).toThrow(/reader note with the reader off/);
    const carried = input.register.releases.find(r => r.reader)!;
    const priorRegister = { ...prior, releases: [carried] };
    const stripped = { ...offRegister, releases: [{ ...carried, reader: undefined }] };
    expect(() => verifyReader({ ...offInput, priorRegister, register: stripped })).toThrow(/reader note with the reader off/);
    // Off, the week's review is still replayed: a review with the reader's outcomes in it is refused.
    expect(() => verifyReader({ ...offInput, register: offRegister, eventReviews: input.eventReviews })).toThrow(/review differs from the one its documents give/);
  });

  it("with the reader switched off after a retryable hold, keeps the hold and goes on, reading nothing again (I1)", () => {
    // The week the reader was on, nothing came back: each filing it would read is withheld, to be read again (APO
    // withheld without a read, for want of an enterprise value, is not).
    const { decisions } = readWeek(() => []);
    const lastWeek = FilingDecisions.parse({ schema: 1, asOf: SESSION, decisions });
    const retried = lastWeek.decisions.filter(d => d.retry);
    expect(retried.length).toBe(candidates.length - 1);
    const reader: ReaderReview = { retry: new Set(), outcomes: new Map(decisions.map(d => [readerKey(d.symbol, d.accession), readerOutcome(d)])) };
    const held = reviewTransactions(activity, [], undefined, undefined, reader);
    const register = nextRegister(SESSION, { pending: held.pending, releases: held.filedBasis, statements: {} }, prior,
      { date: PREVIOUS, rows: [...new Set(held.pending.map(p => p.ticker))].map(ticker => ({ ticker, price: 100, value: 120, method: "DCF", gap: 0.2 })) });
    // The next week, with the reader off: the SEC step and the stage both ask carriedRetry, which reads nothing again,
    // so the requests file the step writes is one the stage accepts (57ccd46b's stage asked for every carried retry
    // and stopped the refresh).
    expect(carriedRetry(true, register, lastWeek).size).toBe(retried.length);
    expect(carriedRetry(false, register, lastWeek)).toEqual(new Set());
    const off = { schema: 1, session: "2026-12-23", enabled: false, reason: "DEEPVALUE_FILING_AI is not set to true", packets: [] };
    expect(ReaderRequests.safeParse({ ...off, retry: [...carriedRetry(false, register, lastWeek)] }).success).toBe(true);
    expect(ReaderRequests.safeParse({ ...off, retry: retried.map(d => readerKey(d.symbol, d.accession)) }).success).toBe(false);
    // And that week's review keeps every held filing in the register, read by no one and cleared by nothing.
    const quiet = Activity.parse({ ...activity, previous: SESSION, session: "2026-12-23", sampled: "2026-12-23T23:00:00.000Z", changes: [] });
    const next = reviewTransactions(quiet, [], register);
    expect(next.candidates).toEqual([]);
    expect(next.released).toEqual([]);
    for (const d of retried) expect(next.pending.some(p => p.symbol === d.symbol && p.event.accession === d.accession), d.symbol).toBe(true);
  });
});
