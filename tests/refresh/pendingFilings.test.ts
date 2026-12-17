// Holding the company, not the site: an unresolved SEC filing withholds only its issuer, at the values last
// published, until a reviewed decision clears it, an amended event filing (8-K/A) and an unknown form included. Since
// plan P1 and decision D6 (Dec 17 2026) the unresolved filings are those a standing rule withholds: a tripwire item, a
// withheld form or an unknown one. A filing no rule covers publishes with a generic cited note instead.
// Unreconciled periodic reports, a periodic report's amendment, the receipt issuer and a stale review still hold the
// whole release, and every valuation hold still applies to a withheld issuer's model.

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { digest } from "@/data/contentDigest";
import { HOLD_PREFIX, filingLink, holdNote, holdReason, pendingReleases, publishedRow, releaseNote, statementBasis } from "@/data/universe/filingHolds";
import { savedStatements, type Report } from "../helpers/savedStatements";
import members from "@/data/universe/manifest.json";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { ReviewHold } from "../../scripts/refresh/holds";
import { checkActivity } from "../../scripts/refresh/liveFilings";
import { explainChanges } from "../../scripts/refresh/liveStage";
import { carriedReview, clearanceRow, nextRegister, PendingFilings, pendingEvents, registerSummary, type FilingReview, type PendingEvent } from "../../scripts/refresh/pendingFilings";
import type { ReviewedEvent } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import type { EventTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions, verifyCleared } from "../../scripts/refresh/transactionReview";

const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };
const cikOf = (symbol: string) => String(directory.find(r => r.ticker === symbol)!.cik_str).padStart(10, "0");
const empty = (asOf: string): PendingFilings => ({ schema: 1, asOf, issuers: [], releases: [] });

/** A Dec 15 filing, after the Dec 11 release and before the Dec 18 close: by default a completed acquisition (Item 2.01),
 * which withholds its issuer by rule. */
function filing(symbol: string, n: number, change: Partial<EventTarget> = {}): EventTarget {
  const cik = cikOf(symbol);
  return { cik, accession: cik + "-26-" + String(900000 + n), filed: "2026-12-15", accepted: "2026-12-15T20:00:00.000Z",
    form: "8-K", period: "2026-12-15", classification: "transaction", items: ["2.01", "9.01"], ...change } as EventTarget;
}
type Change = { symbol: string; queue: EventTarget[]; reports?: Activity["changes"][number]["reports"] };
function week(changes: Change[], previous = "2026-12-11", session = "2026-12-18"): Activity {
  return Activity.parse({
    schema: 2, previous, session, sampled: session + "T23:00:00.000Z", digest: "a".repeat(64),
    expected, checked: expected, interrupted: false, failures: [],
    changes: changes.map(({ symbol, queue, reports = [] }) => ({
      symbol, deferred: none, reports, queue,
      periodic: { count: reports.length, example: reports[0]?.target.accession ?? null },
      events: { count: queue.length, example: queue[0]?.accession ?? null },
    })),
  });
}
/** What the SEC probe hands the filing review: every issuer matched, with this activity. */
const probe = (activity: Activity) => ({
  schema: 1, success: true, invalid: false, retryable: false, retrieved: "2026-12-18T22:00:00.000Z",
  digest: "b".repeat(64), expected: directory.length, matched: directory.length, blockers: [], error: null, activity,
});
const review = (result: ReturnType<typeof reviewTransactions>, statements: FilingReview["statements"] = {}): FilingReview =>
  ({ pending: result.pending, releases: result.filedBasis, statements });
/** The Dec 11 release's Terminal row for an issuer: what a new hold keeps. */
const published = (rows: { ticker: string; price: number | null; value: number | null; method: string | null; gap: number | null }[]) =>
  ({ date: "2026-12-11", rows });
const summaryFile = () => join(mkdtempSync(join(tmpdir(), "holds-")), "summary.md");

it("withholds only the issuer of an 8-K a rule withholds, publishes the rest and cites the filing", () => {
  const release = filing("STE", 1);
  const activity = week([{ symbol: "STE", queue: [release] }]);
  const summary = summaryFile();
  const { events } = checkActivity(probe(activity), "2026-12-11", "2026-12-18", [], summary, empty("2026-12-11"));
  expect(events.site).toEqual([]);
  expect(events.withheld).toEqual([]);
  expect(events.pending).toEqual([{ symbol: "STE", ticker: "STE", event: release }]);
  // Everything a reviewer must settle is still listed.
  expect(events.holds).toEqual([expect.stringContaining(release.accession)]);
  const text = readFileSync(summary, "utf8");
  // Before the stage settles containment, the SEC review says only which filings await review (secReviewSummary).
  expect(text).toContain("### Filings awaiting SEC review · 1\n");
  expect(text).toContain(filingLink(release));
  expect(text).toContain("clear with `" + clearanceRow("STE", release) + "`");
  expect(text).not.toContain("SEC review required before publication");

  const register = nextRegister("2026-12-18", review(events), empty("2026-12-11"),
    published([{ ticker: "STE", price: 210.5, value: 250.25, method: "DCF", gap: 250.25 / 210.5 - 1 }]));
  const hold = register.issuers[0];
  expect(hold).toEqual({ ticker: "STE", held: { asOf: "2026-12-11", price: 210.5, value: 250.25, method: "DCF", gap: 250.25 / 210.5 - 1 },
    events: [{ symbol: "STE", event: release }] });

  // The published row: no current value, the cited note with the held value, the filing and its link.
  const row = { ticker: "STE", state: "ok", note: null as string | null, value: 262.1, method: "DCF", gap: 0.18, price: 214,
    valuation: { dcf: 262.1, evEbitda: 240, priceEarnings: 19, review: null } };
  const shown = publishedRow(row, hold);
  expect(shown).toMatchObject({ state: "review", value: null, method: null, gap: null, price: 214,
    valuation: { dcf: null, evEbitda: null, priceEarnings: null, review: holdReason(hold) } });
  expect(shown.note).toBe(holdNote(hold));
  expect(shown.note!.startsWith(HOLD_PREFIX)).toBe(true);
  expect(shown.note).toContain("Last published Dec 11, 2026: $250.25 per share (DCF) against a $210.50 close.");
  expect(shown.note).toContain("8-K items 2.01, 9.01 filed Dec 15, 2026 (SEC " + release.accession + ")");
  expect(shown.note).toContain(filingLink(release));
  expect(shown.note).not.toContain("262.1");
  // Any other issuer publishes this week's row unchanged: explicitly unheld, whatever the saved register says.
  const other = { ...row, ticker: "ITW" };
  expect(publishedRow(other, null)).toBe(other);
});

it("holds the whole release for an unreconciled periodic report, with or without withheld issuers", () => {
  const target = { cik: cikOf("ITW"), accession: cikOf("ITW") + "-26-900100", form: "10-Q", filed: "2026-12-15",
    accepted: "2026-12-15T21:00:00.000Z", period: "2026-09-30" };
  const unreconciled = [{ symbol: "ITW", queue: [], reports: [{ target, review: "not-requested" as const }] }];
  expect(() => checkActivity(probe(week(unreconciled)), "2026-12-11", "2026-12-18", [], undefined, empty("2026-12-11")))
    .toThrow("Unreconciled periodic reports");
  expect(() => checkActivity(probe(week([...unreconciled, { symbol: "STE", queue: [filing("STE", 1)] }])), "2026-12-11", "2026-12-18",
    [], undefined, empty("2026-12-11"))).toThrow("Unreconciled periodic reports");
});

it("holds the whole release for a periodic report's amendment, the receipt issuer and a review that no longer matches", () => {
  const amended = (form: string) => filing("STE", 2, { form, items: [], classification: "other", period: "2025-12-31" });
  const cases: [Change, string][] = [
    [{ symbol: "STE", queue: [amended("20-F/A")] }, "unreviewed periodic report amendment"],
    [{ symbol: "STE", queue: [amended("40-F/A")] }, "unreviewed periodic report amendment"],
    [{ symbol: "HCA", queue: [filing("HCA", 4)] }, "issuer anchors the public receipt"],
    // An amended event filing for the receipt issuer still holds the release, as its original does.
    [{ symbol: "HCA", queue: [filing("HCA", 5, { form: "8-K/A", items: ["5.02"], classification: "other" })] }, "issuer anchors the public receipt"],
  ];
  for (const [change, reason] of cases) {
    const result = reviewTransactions(week([change]));
    expect(result.pending, reason).toEqual([]);
    expect(result.site, reason).toEqual([expect.stringContaining(reason)]);
    expect(() => checkActivity(probe(week([change])), "2026-12-11", "2026-12-18", [], undefined, empty("2026-12-11")))
      .toThrow(ReviewHold);
  }
  // A recorded decision whose filing changed is an integrity failure, never an issuer hold.
  const event = filing("STE", 5);
  const stale: ReviewedEvent = ["STE", event.accession, "governance", digest({ ...event, items: ["2.02"] }), source(event)];
  const result = reviewTransactions(week([{ symbol: "STE", queue: [event] }]), [], undefined, [stale]);
  expect(result.site).toEqual([expect.stringContaining("review no longer matches the filing")]);
  expect(result.pending).toEqual([]);
});

/** The first n members, each with its own filing this week (HCA, the receipt issuer, left out): by default a
 * non-reliance notice (Item 4.02), which withholds by rule. */
const backlog = (n: number, items = ["4.02"]) => members.entries.map(e => e.ticker)
  .filter(t => t !== "HCA" && directory.some(r => r.ticker === t && String(r.cik_str).padStart(10, "0") === members.entries.find(e => e.ticker === t)!.cik))
  .slice(0, n).map((symbol, i) => ({ symbol, queue: [filing(symbol, 10 + i, { items, classification: "other" })] }));

it("withholds any number of issuers, and an unknown form withholds only its issuer", () => {
  // No limit (owner decision, Dec 16 2026): a Dec 8-11-sized backlog of 58 issuers still publishes.
  const n = 60;
  const at = reviewTransactions(week(backlog(n)));
  expect(at.site).toEqual([]);
  expect(new Set(at.pending.map(p => p.ticker)).size).toBe(n);
  const rows = at.pending.map(p => ({ ticker: p.ticker, price: 10, value: 12, method: "DCF", gap: 0.2 }));
  const register = nextRegister("2026-12-18", review(at), empty("2026-12-11"), published(rows));
  expect(register.issuers).toHaveLength(n);
  expect(PendingFilings.safeParse(register).success).toBe(true);
  expect(() => checkActivity(probe(week(backlog(n))), "2026-12-11", "2026-12-18", [], undefined, empty("2026-12-11")))
    .not.toThrow();
  // An unknown form is withheld like any other unresolved event, and its register entry parses.
  const unknown = filing("STE", 3, { form: "OTHER", items: [], classification: "other" });
  const other = reviewTransactions(week([{ symbol: "STE", queue: [unknown] }]));
  expect(other.site).toEqual([]);
  expect(other.pending.map(p => [p.ticker, p.event.form])).toEqual([["STE", "OTHER"]]);
  const held = nextRegister("2026-12-18", review(other), empty("2026-12-11"),
    published([{ ticker: "STE", price: 210.5, value: 250.25, method: "DCF", gap: 0.19 }]));
  expect(held.issuers.map(i => i.ticker)).toEqual(["STE"]);
  expect(PendingFilings.safeParse(held).success).toBe(true);
  expect(registerSummary(held)).toContain("[SEC filing filed ");
  // A periodic report's amendment never enters the register; an amended event filing does, under its own form.
  const as = (form: string, change: Partial<EventTarget> = {}) =>
    ({ ...held, issuers: held.issuers.map(i => ({ ...i, events: i.events.map(e => ({ ...e, event: { ...e.event, form, ...change } })) })) });
  for (const form of ["20-F/A", "40-F/A"]) {
    const parsed = PendingFilings.safeParse(as(form, { period: "2025-12-31" }));
    expect(parsed.success, form).toBe(false);
    expect(parsed.error?.issues.map(i => i.message), form).toContain("STE unsupported form " + form);
  }
  for (const form of ["8-K/A", "6-K/A", "SCHEDULE 13D/A", "OTHER/A"]) expect(PendingFilings.safeParse(as(form)).success, form).toBe(true);
});

it("withholds only the issuer of an unresolved amended event filing, under its own form, until a decision clears it", () => {
  // Owner decision D1 (Dec 17 2026): an amendment a rule withholds (one listing a tripwire item, or an unknown form's,
  // like PNW's Form D/A of Dec 11-15 queued as OTHER/A) withholds its issuer instead of holding the release. Since D6
  // an amendment no rule covers, such as the 8-K/A officer notices of Dec 11-15, takes the generic note instead.
  const officer = filing("STE", 30, { form: "8-K/A", items: ["2.01", "9.01"], classification: "transaction" });
  const unknown = filing("ITW", 31, { form: "OTHER/A", items: [], classification: "other" });
  const activity = week([{ symbol: "STE", queue: [officer] }, { symbol: "ITW", queue: [unknown] }]);
  const summary = summaryFile();
  const { events } = checkActivity(probe(activity), "2026-12-11", "2026-12-18", [], summary, empty("2026-12-11"));
  expect(events.site).toEqual([]);
  expect(events.pending).toEqual([{ symbol: "ITW", ticker: "ITW", event: unknown }, { symbol: "STE", ticker: "STE", event: officer }]);
  expect(events.holds).toEqual([
    "ITW/" + unknown.accession + " unresolved SEC event (OTHER/A ): withholds ITW by rule (unrecognised SEC form)",
    "STE/" + officer.accession + " unresolved SEC event (8-K/A 2.01,9.01): withholds STE by rule (Item 2.01, completed acquisition or disposition)",
  ]);
  const text = readFileSync(summary, "utf8");
  expect(text).toContain("### Filings awaiting SEC review · 2\n");
  expect(text).toContain("[8-K/A items 2.01, 9.01 filed Dec 15, 2026 (SEC " + officer.accession + ")](" + filingLink(officer) + ")");
  expect(text).toContain("[SEC filing amendment filed Dec 15, 2026 (SEC " + unknown.accession + ")](" + filingLink(unknown) + ")");
  expect(text).toContain("clear with `" + clearanceRow("STE", officer) + "`");

  const register = nextRegister("2026-12-18", review(events), empty("2026-12-11"), published([
    { ticker: "ITW", price: 260.12, value: 275.5, method: "DCF", gap: 275.5 / 260.12 - 1 },
    { ticker: "STE", price: 210.5, value: 250.25, method: "DCF", gap: 250.25 / 210.5 - 1 }]));
  expect(PendingFilings.parse(register)).toEqual(register);
  expect(register.issuers.map(i => [i.ticker, i.events.map(e => e.event.form)])).toEqual([["ITW", ["OTHER/A"]], ["STE", ["8-K/A"]]]);
  // The held row names the amendment, with its link, and states no current value.
  const [itw, ste] = register.issuers;
  const row = { ticker: "STE", state: "ok", note: null as string | null, value: 262.1, method: "DCF", gap: 0.18, price: 214 };
  expect(publishedRow(row, ste)).toMatchObject({ state: "review", value: null, method: null, gap: null, note: holdNote(ste) });
  expect(holdNote(ste)).toContain("Awaiting review: 8-K/A items 2.01, 9.01 filed Dec 15, 2026 (SEC " + officer.accession + ") " + filingLink(officer) + ".");
  expect(holdNote(itw)).toContain("Awaiting review: SEC filing amendment filed Dec 15, 2026 (SEC " + unknown.accession + ")");
  expect(holdNote(ste)).not.toContain("262.1");

  // Carried the next week, never re-routed by that week's rules, and released only by a reviewed decision.
  const quiet = week([], "2026-12-18", "2026-12-24");
  expect(reviewTransactions(quiet, [], register, [])).toMatchObject({ site: [], carried: 2, released: [],
    pending: [{ ticker: "ITW", event: unknown }, { ticker: "STE", event: officer }] });
  const decided: ReviewedEvent = ["STE", officer.accession, "governance", digest(officer), source(officer)];
  const cleared = reviewTransactions(quiet, [], register, [decided]);
  expect(cleared).toMatchObject({ site: [], released: ["STE"], pending: [{ ticker: "ITW", event: unknown }] });
});

function source(event: EventTarget): ReviewedEvent[4] {
  const folder = "https://www.sec.gov/Archives/edgar/data/" + Number(event.cik) + "/" + event.accession.replaceAll("-", "") + "/";
  return [[folder + "release.htm", "c".repeat(64)]];
}

it("carries a withheld issuer at its held values every week until a reviewed decision clears it", () => {
  const release = filing("STE", 1);
  const first = reviewTransactions(week([{ symbol: "STE", queue: [release] }]));
  const dec18 = nextRegister("2026-12-18", review(first), empty("2026-12-11"),
    published([{ ticker: "STE", price: 210.5, value: 250.25, method: "DCF", gap: 0.19 }]));

  // Dec 24: nothing new for STE. The filing stays pending, never re-routed; the row the site published for it on
  // Dec 18 was the held row (no value), so the register keeps the Dec 11 values, not the masked ones.
  const quiet = week([{ symbol: "ITW", queue: [filing("ITW", 2, { items: ["5.07"], classification: "other", filed: "2026-12-22", accepted: "2026-12-22T20:00:00.000Z", period: "2026-12-22" })] }], "2026-12-18", "2026-12-24");
  const carried = reviewTransactions(quiet, [], dec18, []);
  expect(carried).toMatchObject({ site: [], carried: 1, released: [], pending: [{ ticker: "STE", event: release }] });
  expect(carried.reviews.find(r => r.symbol === "STE")).toMatchObject({ disposition: "unresolved" });
  const dec24 = nextRegister("2026-12-24", review(carried), dec18,
    { date: "2026-12-18", rows: [{ ticker: "STE", price: 214, value: null, method: null, gap: null }] });
  expect(dec24.issuers).toEqual([{ ...dec18.issuers[0] }]);
  expect(dec24.issuers[0].held).toEqual({ asOf: "2026-12-11", price: 210.5, value: 250.25, method: "DCF", gap: 0.19 });
  // Each week's register must follow the release it was published with.
  expect(() => reviewTransactions(quiet, [], dec24, [])).toThrow("previous session");

  // A reviewer records a decision bound to the filing's digest and its sec.gov sources: the issuer is released.
  const decision: ReviewedEvent = ["STE", release.accession, "governance", digest(release), source(release)];
  const after = week([{ symbol: "ITW", queue: [filing("ITW", 3, { items: ["5.07"], classification: "other", filed: "2026-12-29", accepted: "2026-12-29T20:00:00.000Z", period: "2026-12-29" })] }], "2026-12-24", "2026-12-31");
  const cleared = reviewTransactions(after, [], dec24, [decision]);
  expect(cleared).toMatchObject({ site: [], pending: [], released: ["STE"], carried: 1 });
  expect(cleared.reviews.find(r => r.symbol === "STE")).toMatchObject({ disposition: "governance" });
  expect(nextRegister("2026-12-31", review(cleared), dec24, { date: "2026-12-24", rows: [] }).issuers).toEqual([]);
  // Sources that are not the filing's own documents on sec.gov clear nothing.
  const unsourced: ReviewedEvent = [...decision.slice(0, 4), [["https://example.org/release.htm", "c".repeat(64)]]] as ReviewedEvent;
  expect(reviewTransactions(after, [], dec24, [unsourced]).site).toEqual([expect.stringContaining("review no longer matches")]);
  // A rehearsal reviews nothing and carries the register forward as published.
  expect(nextRegister("2026-12-31", carriedReview(dec24), dec24, { date: "2026-12-24", rows: [] }).issuers).toEqual(dec24.issuers);
});

it("keeps every valuation hold on a withheld issuer's model", () => {
  const result = reviewTransactions(week([{ symbol: "STE", queue: [filing("STE", 1)] }]));
  // A pending filing is not a reviewed transaction withhold: it earns no exemption from the move checks.
  expect(result.withheld).toEqual([]);
  const moves = [{ ticker: "STE", before: 50, after: null, quote: 0.1, change: null, reasons: ["availability", "method"], contributions: {} }];
  expect(explainChanges({ moves, coverageChanges: [] }, result.withheld)).not.toHaveLength(0);
  const beta = [{ ticker: "STE", before: 50, after: 60, quote: 0.01, change: 0.2, reasons: ["beta"], contributions: { beta: 0.15, market: 0.01, rates: 0.01, filings: 0.01, other: 0.02 } }];
  expect(explainChanges({ moves: beta, coverageChanges: [] }, result.withheld).join(" ")).toContain("STE");
  const coverage = [{ ticker: "STE", field: "method", reason: "method changed", before: "DCF", after: "Peer P/E", blocking: true }];
  expect(explainChanges({ moves: [], coverageChanges: coverage }, result.withheld)).toEqual(["STE method method changed"]);
});

it("notes an earnings release routed to the filed statements until a periodic report reflects it", () => {
  const release = filing("ITW", 7, { items: ["2.02", "9.01"], classification: "results" });
  // The filed-basis route itself belongs to the filing routes (transactionReview.ts route()); its output is simulated.
  const routed: PendingEvent[] = [{ symbol: "ITW", ticker: "ITW", event: release }];
  const outside: PendingEvent[] = [{ symbol: "ZZZZ", ticker: "ZZZZ", event: release }];
  const covers = (period: string) => ({ covers: { form: "10-Q", accession: "0000049826-26-000123", period } });
  const base = { pending: [], releases: [...routed, ...outside], statements: { ITW: covers("2026-09-30") } };
  const dec18 = nextRegister("2026-12-18", base, empty("2026-12-11"), published([]));
  expect(dec18.releases).toEqual(routed.map(({ ticker, symbol, event }) => ({ ticker, symbol, event })));
  expect(dec18.issuers).toEqual([]);
  const summary = registerSummary(dec18);
  expect(summary).toContain("Filings noted on the filed statements · 1");
  expect(summary).toContain("**ITW** · Earnings release · [8-K items 2.02, 9.01 filed Dec 15, 2026");
  expect(summary).toContain(filingLink(release));
  // Still unreflected next week: carried. Only the issuer's own report for a period ending on or after the release
  // reflects it: a report for the quarter before, however late it was filed, never does (audit I8, review of bd9f9a51).
  const next = (statements: FilingReview["statements"]) => nextRegister("2026-12-24", { pending: [], releases: [],
    statements }, dec18, { date: "2026-12-18", rows: [] }).releases;
  expect(next({ ITW: covers("2026-09-30") })).toEqual(dec18.releases);
  expect(next({ ITW: covers("2026-06-30") })).toEqual(dec18.releases);
  expect(next({ ITW: { covers: null } })).toEqual(dec18.releases);
  expect(next({})).toEqual(dec18.releases);
  expect(next({ ITW: covers("2026-12-31") })).toEqual([]);
  expect(releaseNote(dec18.releases[0], { form: "10-Q", accession: "0000049826-26-000123", filed: "2026-11-05", period: "2026-09-30" }))
    .toBe("Earnings release 8-K items 2.02, 9.01 filed Dec 15, 2026 (SEC " + release.accession + ") is not read into the model. " +
      "Values use the filed statements for the period ended Sep 30, 2026, last filed Nov 5, 2026 (10-Q, SEC 0000049826-26-000123), which end before the release date.");
  for (const period of [null, release.filed, "2026-12-31"]) {
    const note = releaseNote(dec18.releases[0], { form: "10-Q", accession: null, filed: "2026-12-18", period });
    expect(note).toContain("is not read into the model.");
    expect(note).not.toContain("before the release date");
  }
  // Only a results 8-K can be listed.
  const wrong = { ...dec18, releases: [{ ...dec18.releases[0], event: { ...release, form: "10-Q" } }] };
  expect(PendingFilings.safeParse(wrong).success).toBe(false);
});

it("publishes a filing no rule covers on the filed statements with a generic cited note (D6)", () => {
  // Owner decision D6 (Dec 17 2026): 60 members each with an Item 8.01 notice, a busy week's residue, withhold nobody.
  const n = 60;
  const at = reviewTransactions(week(backlog(n, ["8.01", "9.01"])));
  expect([at.site, at.pending, at.holds]).toEqual([[], [], []]);
  expect(at.filedBasis).toHaveLength(n);
  expect(at.reviews.every(r => r.disposition === "filed-basis" && r.note!.startsWith("Filing not yet reviewed (8-K items 8.01, 9.01 filed Dec 15, 2026"))).toBe(true);
  const register = nextRegister("2026-12-18", review(at), empty("2026-12-11"), published([]));
  expect([register.issuers, register.releases.length]).toEqual([[], n]);
  expect(PendingFilings.safeParse(register).success).toBe(true);
  expect(() => checkActivity(probe(week(backlog(n, ["8.01", "9.01"]))), "2026-12-11", "2026-12-18", [], undefined, empty("2026-12-11")))
    .not.toThrow();
  const noted = register.releases[0];
  expect(registerSummary(register)).toContain("**" + noted.ticker + "** · SEC filing · [8-K items 8.01, 9.01 filed Dec 15, 2026");
  expect(releaseNote(noted, { form: "10-Q", accession: "0000049826-26-000123", filed: "2026-11-05", period: "2026-09-30" }))
    .toBe("8-K items 8.01, 9.01 filed Dec 15, 2026 (SEC " + noted.event.accession + ") has not been reviewed. Values use the filed " +
      "statements for the period ended Sep 30, 2026, last filed Nov 5, 2026 (10-Q, SEC 0000049826-26-000123), and do not reflect it.");
  // A tripwire item still withholds, whatever else the filing lists, and an amendment no rule covers is noted too.
  const mixed = reviewTransactions(week([{ symbol: "STE", queue: [filing("STE", 40, { items: ["1.01", "2.03", "3.02", "8.01", "9.01"], classification: "financing" })] },
    { symbol: "ITW", queue: [filing("ITW", 41, { form: "8-K/A", items: ["7.01", "9.01"], classification: "other" })] }]));
  expect([mixed.pending.map(p => p.ticker), mixed.filedBasis.map(p => [p.ticker, p.event.form])]).toEqual([["STE"], [["ITW", "8-K/A"]]]);
  expect(mixed.holds).toEqual([expect.stringContaining("withholds STE by rule (Item 3.02, unregistered sale of equity)")]);
  // The receipt issuer and a periodic report's amendment still hold the whole release: an issuer note is not safe there.
  const unsafe: [Change, string][] = [
    [{ symbol: "HCA", queue: [filing("HCA", 42, { items: ["8.01"], classification: "other" })] }, "issuer anchors the public receipt"],
    [{ symbol: "STE", queue: [filing("STE", 43, { form: "20-F/A", items: [], classification: "other", period: "2025-12-31" })] }, "unreviewed periodic report amendment"]];
  for (const [change, reason] of unsafe) {
    const result = reviewTransactions(week([change]));
    expect([result.site, result.filedBasis], reason).toEqual([[expect.stringContaining(reason)], []]);
  }
  // Only a filing the rules note can be listed: never one a rule withholds or clears, nor a periodic amendment.
  for (const event of [filing("ITW", 44), filing("ITW", 45, { form: "DEF 14A", items: [], classification: "other" }),
    filing("ITW", 46, { form: "20-F/A", items: [], classification: "other", period: "2025-12-31" })]) {
    const parsed = PendingFilings.safeParse({ ...empty("2026-12-18"), releases: [{ ticker: "ITW", symbol: "ITW", event }] });
    expect(parsed.success, event.form + " " + event.items.join()).toBe(false);
  }
});

it("releases a hold and retires a note once the saved statements cover a period ending on or after the filing (P3)", () => {
  // Plan P3: STE completes an acquisition on Dec 14 (Item 2.01, withheld by rule) and DoorDash-style deal talk (a 425)
  // is noted the same day. Neither waits for a reviewer once a 10-K for the year ended Dec 31 is saved.
  const acquisition = filing("STE", 50, { filed: "2026-12-14", accepted: "2026-12-14T20:00:00.000Z", period: "2026-12-14" });
  const deal = filing("ITW", 51, { form: "425", items: [], classification: "transaction", filed: "2026-12-14",
    accepted: "2026-12-14T21:00:00.000Z", period: "2026-12-14" });
  const first = reviewTransactions(week([{ symbol: "STE", queue: [acquisition] }, { symbol: "ITW", queue: [deal] }]));
  expect([first.pending.map(p => p.ticker), first.filedBasis.map(p => p.ticker)]).toEqual([["STE"], ["ITW"]]);
  const rows = [{ ticker: "STE", price: 210.5, value: 250.25, method: "DCF", gap: 0.19 }];
  const dec18 = nextRegister("2026-12-18", review(first), empty("2026-12-11"), published(rows));
  expect([dec18.issuers.map(i => i.ticker), dec18.releases.map(r => r.ticker)]).toEqual([["STE"], ["ITW"]]);

  // Dec 24: each files a 10-K/A for the prior year. The statements' last twelve months still end Sep 30: nothing retires.
  const company = (cik: string, ltm: string, reports: Report[]) => statementBasis(savedStatements(cik, ltm, reports));
  const q3 = { form: "10-Q", accession: "0000000001-26-000001", filed: "2026-11-05", period: "2026-09-30" };
  const amended = { form: "10-K/A", accession: "0000000001-26-000002", filed: "2026-12-22", period: "2025-12-31" };
  const priorYear = { STE: company(acquisition.cik, "2026-09-30", [q3, amended]), ITW: company(deal.cik, "2026-09-30", [q3, amended]) };
  expect(priorYear.STE).toMatchObject({ filed: "2026-12-22", period: "2026-09-30", covers: { accession: q3.accession, period: "2026-09-30" } });
  const carried = reviewTransactions(week([], "2026-12-18", "2026-12-24"), [], dec18, []);
  const dec24 = nextRegister("2026-12-24", review(carried, priorYear), dec18, { date: "2026-12-18", rows: [] });
  expect([dec24.issuers.map(i => i.ticker), dec24.releases.map(r => r.ticker)]).toEqual([["STE"], ["ITW"]]);
  expect(pendingReleases("ITW", priorYear.ITW, dec24)).toHaveLength(1);
  // A register that drops them on that basis is rejected: no decision on record and no statements that reflect them.
  const dropped = { ...dec24, asOf: "2026-12-31", issuers: [], releases: [] };
  expect(() => verifyCleared(dropped, dec24, t => priorYear[t as "STE" | "ITW"] ?? null, []))
    .toThrow(/STE .* left the register without clearance: no reviewed decision on record, and the saved statements include no 10-Q or 10-K for a period ending on or after 2026-12-14/);

  // Feb 12, 2027: the 10-K for the year ended Dec 31, 2026 is saved for both. The hold and the note retire by themselves.
  const tenK = { form: "10-K", accession: "0000000001-27-000003", filed: "2027-02-10", period: "2026-12-31" };
  const fiscal = { STE: company(acquisition.cik, "2026-12-31", [q3, amended, tenK]), ITW: company(deal.cik, "2026-12-31", [q3, amended, tenK]) };
  const feb = nextRegister("2027-02-12", { pending: pendingEvents(dec24), releases: [], statements: fiscal }, dec24, { date: "2026-12-24", rows: [] });
  expect([feb.issuers, feb.releases]).toEqual([[], []]);
  expect(() => verifyCleared(feb, dec24, t => fiscal[t as "STE" | "ITW"] ?? null, [])).not.toThrow();
  expect(pendingReleases("ITW", fiscal.ITW, dec24)).toEqual([]);
  // Regression (review of bd9f9a51): statements whose last twelve months were moved to Dec 31 with no report behind
  // them released the hold. Only a report dated by its own figures is evidence.
  const undated = { STE: company(acquisition.cik, "2026-12-31", [q3, amended]), ITW: company(deal.cik, "2026-12-31", [q3, amended]) };
  expect(undated.STE.covers?.period).toBe("2026-09-30");
  expect(nextRegister("2027-02-12", { pending: pendingEvents(dec24), releases: [], statements: undated }, dec24,
    { date: "2026-12-24", rows: [] }).issuers.map(i => i.ticker)).toEqual(["STE"]);
  expect(() => verifyCleared(feb, dec24, t => undated[t as "STE" | "ITW"] ?? null, [])).toThrow(/STE .* left the register/);
  // Only the issuer's own statements count: another issuer's 10-K releases nothing.
  expect(() => verifyCleared(feb, dec24, t => t === "ITW" ? fiscal.ITW : priorYear.STE, [])).toThrow(/STE .* left the register/);
  // A deal note likewise: a 10-Q filed after it for a period ending the day before does not retire it.
  expect(nextRegister("2027-02-12", { pending: [], releases: [], statements: { ITW: company(deal.cik, "2026-12-13",
    [{ form: "10-Q", accession: "0000000001-27-000004", filed: "2027-01-05", period: "2026-12-13" }]) } },
    dec24, { date: "2026-12-24", rows: [] }).releases.map(r => r.ticker)).toEqual(["ITW"]);
});

it("says only which filings await SEC review: an issuer contained for a model check is the stage's to settle (review 9)", () => {
  // The published register contains Alphabet for an unread report alone, and this week brings no filing.
  const cik = cikOf("GOOGL");
  const prior = PendingFilings.parse({ schema: 1, asOf: "2026-12-11", releases: [], issuers: [{ ticker: "GOOGL",
    held: { asOf: "2026-12-04", price: 300.12, value: 264.67, method: "DCF", gap: 264.67 / 300.12 - 1 }, events: [],
    checks: [{ kind: "report", subject: "tie", since: "2026-12-11", report: { cik, accession: cik + "-26-990001", form: "10-Q",
      filed: "2026-12-09", accepted: "2026-12-09T21:00:00.000Z", period: "2026-09-30" } }] }] });
  const summary = summaryFile();
  const { events } = checkActivity(probe(week([])), "2026-12-11", "2026-12-18", [], summary, prior);
  // Nothing awaits SEC review, and nothing was cleared of it: the contained issuer is not "released".
  expect([events.site, events.pending, events.released]).toEqual([[], [], []]);
  const text = readFileSync(summary, "utf8");
  expect(text).toContain("### Filings awaiting SEC review · 0\n");
  expect(text).toContain("None. No issuer's filing awaits SEC review. Model review follows in the stage.");
  // No claim about who publishes: the stage's containment settles Alphabet.
  expect(text).not.toMatch(/publishes|released|GOOGL/i);
});
