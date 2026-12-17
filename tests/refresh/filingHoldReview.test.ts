// Regressions from the independent review of withheld issuers (Dec 16, 2026), one block per finding: amendments keep
// their identity, so an amended event filing withholds its issuer under its own form and a periodic report's amendment
// holds the release (6, as revised by owner decision D1, Dec 17 2026), a decision clears only the filing its note was written for (7), the
// register is rebuilt independently and a filing is never both pending and noted (8), only the issuer's own periodic
// report for a period ending on or after a filing retires its note (12, plan P3), a hold's evidence note is bounded however many filings wait (5), the proposal, the pull request
// and the coverage export cite every filing with the row that clears it (11), and an unusual count is flagged without
// holding the release.

import { expect, it } from "vitest";
import { digest } from "@/data/contentDigest";
import {
  CITED_FILINGS, filingLink, filingReflected, holdReason, pendingReleases, statementBasis, type FilingHold,
} from "@/data/universe/filingHolds";
import { MemoRequestSchema } from "@/ai/memo";
import apollo from "@/data/demo/APO.json";
import type { CompanyFinancials } from "@/data/model";
import { savedStatements, type Report } from "../helpers/savedStatements";
import { heldFacts } from "@/workspace/brief";
import directory from "../../scripts/refresh/issuer-baseline.json";
import members from "@/data/universe/manifest.json";
import {
  clearanceRow, nextRegister, PendingFilings, registerSummary, verifyRegister, withheldAnomaly, type FilingReview,
} from "../../scripts/refresh/pendingFilings";
import { proposalReview } from "../../scripts/refresh/proposalReview";
import { eventDigest, registerLines } from "../../scripts/refresh/registerNote.mjs";
import type { ReviewedEvent } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import { inspectFilingQueue, type EventTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";

const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };
const cikOf = (symbol: string) => String(directory.find(r => r.ticker === symbol)!.cik_str).padStart(10, "0");
const empty = (asOf: string): PendingFilings => ({ schema: 1, asOf, issuers: [], releases: [] });
function filing(symbol: string, n: number, change: Partial<EventTarget> = {}): EventTarget {
  const cik = cikOf(symbol);
  return { cik, accession: cik + "-26-" + String(900000 + n), filed: "2026-12-15", accepted: "2026-12-15T20:00:00.000Z",
    form: "8-K", period: "2026-12-15", classification: "other", items: ["8.01"], ...change } as EventTarget;
}
function week(changes: { symbol: string; queue: EventTarget[] }[], previous = "2026-12-11", session = "2026-12-18"): Activity {
  return Activity.parse({
    schema: 2, previous, session, sampled: session + "T23:00:00.000Z", digest: "a".repeat(64),
    expected, checked: expected, interrupted: false, failures: [],
    changes: changes.map(({ symbol, queue }) => ({ symbol, deferred: none, reports: [], queue, periodic: none,
      events: { count: queue.length, example: queue[0]?.accession ?? null } })),
  });
}
const source = (event: EventTarget): ReviewedEvent[4] => [["https://www.sec.gov/Archives/edgar/data/" + Number(event.cik) + "/" +
  event.accession.replaceAll("-", "") + "/primary.htm", "c".repeat(64)]];
const decide = (symbol: string, event: EventTarget, disposition: ReviewedEvent[2]): ReviewedEvent =>
  [symbol, event.accession, disposition, digest(event), source(event)];

// ── 6. Amendments keep their identity ────────────────────────────────────────
const submissions = (form: string, n: number, tagged = true) => {
  const cik = "0000123456";
  const accession = "0001193125-26-" + String(n).padStart(6, "0");
  return { cik, accession, input: { cik, filings: { files: [], recent: {
    accessionNumber: [accession], filingDate: ["2026-12-24"], acceptanceDateTime: ["2026-12-24T16:00:00Z"], form: [form],
    reportDate: ["2026-09-30"], items: [""], primaryDocDescription: [""], isXBRL: [tagged ? 1 : 0], isInlineXBRL: [0],
  } } } };
};
it("keeps an unfamiliar amendment's identity, so the register and every surface name the amendment (6)", () => {
  // Regression: an unknown /A form was normalized to OTHER and became an issuer hold, cited as an original filing.
  for (const [n, form] of [[1, "11-K/A"], [2, "13F-HR/A"], [3, "S-3 MEF/A"]] as const) {
    const { cik, input } = submissions(form, n);
    expect(inspectFilingQueue(input, cik, "2026-12-18", "2026-12-24").events.map(e => e.form)).toEqual(["OTHER/A"]);
  }
  const { cik, input } = submissions("S-3 MEF", 4);
  expect(inspectFilingQueue(input, cik, "2026-12-18", "2026-12-24").events.map(e => e.form)).toEqual(["OTHER"]);

  const amended = filing("STE", 1, { form: "OTHER/A", items: [] });
  const passive = filing("ITW", 2, { form: "SCHEDULE 13G/A", items: [] });
  const original = filing("APD", 3, { form: "SCHEDULE 13G", items: [] });
  const annual = filing("PNW", 6, { form: "20-F/A", items: [], period: "2025-12-31" });
  const result = reviewTransactions(week([{ symbol: "STE", queue: [amended] }, { symbol: "ITW", queue: [passive] },
    { symbol: "APD", queue: [original] }, { symbol: "PNW", queue: [annual] }]), [], empty("2026-12-11"), []);
  // An amended event filing withholds only its issuer, as its original does (D1); a periodic report's amendment
  // holds the release. A passive holder's Schedule 13G clears by rule, original or amended (plan P1).
  expect(result.site).toEqual(["PNW/" + annual.accession + " unresolved SEC event (20-F/A ): unreviewed periodic report amendment"]);
  expect(result.pending).toEqual([{ symbol: "STE", ticker: "STE", event: amended }]);
  expect(result.reviews.find(r => r.symbol === "APD")?.disposition).toBe("historical");
  expect(result.reviews.find(r => r.symbol === "ITW")?.disposition).toBe("historical");
  // An unfamiliar original withholds only its issuer too (owner decision, Dec 16 2026).
  const unknown = filing("STE", 4, { form: "OTHER", items: [] });
  expect(reviewTransactions(week([{ symbol: "STE", queue: [unknown] }]), [], empty("2026-12-11"), []).pending
    .map(p => p.ticker)).toEqual(["STE"]);
  // The register keeps the amendment's form, and every surface says it is an amendment.
  const held = (event: EventTarget, ticker = "STE") => ({ ...empty("2026-12-18"), issuers: [{ ticker,
    held: { asOf: "2026-12-11", price: 1, value: 1, method: "DCF", gap: 0 }, events: [{ symbol: ticker, event }] }] });
  const register = PendingFilings.parse(held(amended));
  expect(register.issuers[0].events[0].event.form).toBe("OTHER/A");
  const label = "SEC filing amendment filed Dec 15, 2026 (SEC " + amended.accession + ")";
  expect(holdReason(register.issuers[0])).toContain("Awaiting review: " + label + " " + filingLink(amended) + ".");
  expect(registerSummary(register)).toContain("[" + label + "](" + filingLink(amended) + ")");
  expect(registerLines(register).join("\n")).toContain("  - SEC filing amendment " + amended.accession + " filed 2026-12-15 · clear with");
  expect(() => PendingFilings.parse(held(annual, "PNW"))).toThrow(/PNW unsupported form 20-F\/A/);
});

// ── 7. A decision clears only the filing its note was written for ──────────────
it("never lets an earlier filing's note clear a new event, groups NWS explicitly and rejects reconciled carried rows (7)", () => {
  // Regression: APO's December note (0001858681-26-000074) cleared any later APO filing recorded as filed-basis.
  const later = filing("APO", 5);
  const stale = reviewTransactions(week([{ symbol: "APO", queue: [later] }]), [], empty("2026-12-11"),
    [decide("APO", later, "filed-basis")]);
  expect(stale.reviews[0]).toMatchObject({ disposition: "unresolved", note: null });
  expect(stale.site).toEqual(["APO/" + later.accession + " unresolved SEC event (8-K 8.01): the decision has no transaction note for this accession"]);
  // A withholding decision against a note for a filing-basis disposition disagrees and is rejected too.
  const disagree = reviewTransactions(week([{ symbol: "APO", queue: [later] }]), [], empty("2026-12-11"),
    [decide("APO", later, "withhold")]);
  expect(disagree.site[0]).toContain("the decision has no transaction note for this accession");

  // NWSA's note names the three daily reports it covers; a fourth NWS report is not covered.
  const nws = (n: number) => ({ ...filing("NWS", 0), accession: "0001564708-26-" + String(n).padStart(6, "0") });
  const covered = [278, 279, 280].map(nws);
  const grouped = reviewTransactions(week([{ symbol: "NWS", queue: covered }]), [], empty("2026-12-11"),
    covered.map(e => decide("NWS", e, "filed-basis")));
  expect(grouped.reviews.map(r => [r.accession, r.disposition, !!r.note])).toEqual(covered.map(e => [e.accession, "filed-basis", true]));
  expect(grouped.site).toEqual([]);
  const fourth = nws(281);
  expect(reviewTransactions(week([{ symbol: "NWS", queue: [fourth] }]), [], empty("2026-12-11"),
    [decide("NWS", fourth, "filed-basis")]).site[0]).toContain("no transaction note for this accession");

  // A carried results release has no periodic report in the window, so "reconciled" can never stand: said so.
  const release = filing("STE", 6, { classification: "results", items: ["2.02", "9.01"] });
  const held = PendingFilings.parse({ ...empty("2026-12-18"), issuers: [{ ticker: "STE",
    held: { asOf: "2026-12-11", price: 200, value: 210, method: "DCF", gap: 0.05 }, events: [{ symbol: "STE", event: release }] }] });
  const carried = reviewTransactions(week([], "2026-12-18", "2026-12-24"), [], held, [decide("STE", release, "reconciled")]);
  expect(carried.site).toEqual(["STE/" + release.accession + " unresolved SEC event (8-K 2.02,9.01): " +
    "a reconciled decision cannot clear a carried filing: record filed-basis or no-impact"]);
  // Recorded as no-impact, the same carried filing clears and the issuer is released.
  const cleared = reviewTransactions(week([], "2026-12-18", "2026-12-24"), [], held, [decide("STE", release, "no-impact")]);
  expect([cleared.site, cleared.pending, cleared.released]).toEqual([[], [], ["STE"]]);
});

// ── 8. The register is rebuilt independently ──────────────────────────────────
const apdEvent = filing("APD", 7);
const itwEvent = filing("ITW", 8, { filed: "2026-12-09", accepted: "2026-12-09T20:00:00.000Z", period: "2026-12-09" });
const prior = PendingFilings.parse({ ...empty("2026-12-11"), issuers: [{ ticker: "ITW",
  held: { asOf: "2026-12-04", price: 260.12, value: 275.5, method: "DCF", gap: 275.5 / 260.12 - 1 },
  events: [{ symbol: "ITW", event: itwEvent }] }] });
const headlines = [
  { ticker: "APD", value: 301.25, method: "DCF", price: 280, gap: 301.25 / 280 - 1 },
  { ticker: "ITW", value: 999, method: "DCF", price: 274.45, gap: 999 / 274.45 - 1 },
];
const built = nextRegister("2026-12-18", { pending: [
  { symbol: "APD", ticker: "APD", event: apdEvent }, { symbol: "ITW", ticker: "ITW", event: itwEvent },
], releases: [], statements: {} }, prior, { date: "2026-12-11", rows: headlines });
it("rebuilds each held value from the prior register and the prior release's headlines, and rejects any other (8)", () => {
  expect(() => verifyRegister(built, prior, headlines)).not.toThrow();
  // Regression: a held APD gap of 999 passed every check.
  const forged = { ...built, issuers: built.issuers.map(i => i.ticker === "APD" ? { ...i, held: { ...i.held!, gap: 999 } } : i) };
  expect(() => verifyRegister(forged, prior, headlines)).toThrow(/APD held values differ from the prior release/);
  const moved = { ...built, issuers: built.issuers.map(i => i.ticker === "ITW" ? { ...i, held: { ...i.held!, value: 999 } } : i) };
  expect(() => verifyRegister(moved, prior, headlines)).toThrow(/ITW held values changed while withheld/);
  expect(() => verifyRegister(built, prior, headlines.filter(h => h.ticker !== "APD"))).toThrow(/APD missing from the prior release/);
});
it("never accepts the same accession as both pending review and a filed-basis release (8)", () => {
  const release = filing("APD", 7, { classification: "results", items: ["2.02", "9.01"] });
  const pending = { ...built, issuers: [{ ...built.issuers[0], events: [{ symbol: "APD", event: release }] }], releases: [] };
  expect(() => PendingFilings.parse(pending)).not.toThrow();
  expect(() => PendingFilings.parse({ ...pending, releases: [{ ticker: "APD", symbol: "APD", event: release }] }))
    .toThrow(/both pending review and a filed-basis release/);
});

// ── 12. Only the issuer's own report for a period ending on or after a filing retires its note (plan P3, audit I8) ──
it("keeps a release note until a report for a period ending on or after it is saved, whatever else is filed (12)", () => {
  // Apple's fiscal year ended Sep 26, 2026; its results release of Oct 30 announces that year.
  const release = { ticker: "AAPL", symbol: "AAPL", event: filing("AAPL", 9, { classification: "results", items: ["2.02", "9.01"],
    filed: "2026-10-30", accepted: "2026-10-30T20:30:00.000Z", period: "2026-10-30" }) };
  const register = { ...empty("2026-12-18"), releases: [release] };
  const company = (ltm: string, reports: Report[]) => savedStatements("0000320193", ltm, reports);
  const tenQ = { form: "10-Q", accession: "0000320193-26-000020", filed: "2026-08-01", period: "2026-06-27" };
  // Regression: an 8-K the statements cite, filed after the release, removed the note.
  const eightK = { form: "8-K", accession: "0000320193-26-000031", filed: "2026-11-16" };
  const basis = statementBasis(company("2026-06-27", [tenQ, eightK]));
  expect(basis).toEqual({ form: "10-Q", accession: tenQ.accession, filed: "2026-08-01", period: "2026-06-27",
    covers: { form: "10-Q", accession: tenQ.accession, period: "2026-06-27" } });
  expect(pendingReleases("AAPL", basis, register)).toEqual([release]);
  // Regression (audit I8): any 10-K/A or 10-Q/A filed after the release retired it, whatever period it covers. One for
  // an older period retires nothing, with figures or without.
  for (const form of ["10-Q/A", "10-K/A"]) for (const period of ["2026-06-27", undefined]) {
    const amendment = { form, accession: "0000320193-26-000040", filed: "2026-11-10", period };
    expect(pendingReleases("AAPL", statementBasis(company("2026-06-27", [tenQ, eightK, amendment])), register), form).toEqual([release]);
  }
  // Regression (review of bd9f9a51): the 10-K for the year the release announces, filed the next day, retired it: the
  // statements ended Sep 26, 34 days before the release. A release's own period is not in its metadata, so only a
  // report for a period ending on or after the release (Dec 26) reflects it. In the same window the review supersedes
  // the release by that 10-K instead (decision D5, supersedingReport): never later, from the register.
  const tenK = { form: "10-K", accession: "0000320193-26-000026", filed: "2026-10-31", period: "2026-09-26" };
  expect(pendingReleases("AAPL", statementBasis(company("2026-09-26", [tenQ, eightK, tenK])), register)).toEqual([release]);
  const q1 = { form: "10-Q", accession: "0000320193-27-000002", filed: "2027-01-30", period: "2026-12-26" };
  expect(pendingReleases("AAPL", statementBasis(company("2026-12-26", [tenQ, eightK, tenK, q1])), register)).toEqual([]);
  // Regression (review of bd9f9a51): a later last-twelve-months date with no periodic report behind it retired the note.
  expect(statementBasis(company("2026-12-26", [tenQ, eightK, tenK])).covers?.period).toBe("2026-09-26");
  expect(pendingReleases("AAPL", statementBasis(company("2026-12-26", [tenQ, eightK, tenK])), register)).toEqual([release]);
  // The weekly register applies the same rule through each issuer's saved statements.
  const review = (statements: FilingReview["statements"]): FilingReview => ({ pending: [], releases: [release], statements });
  const next = (statements: FilingReview["statements"]) =>
    nextRegister("2026-12-18", review(statements), empty("2026-12-11"), { date: "2026-12-11", rows: [] }).releases;
  expect(next({ AAPL: basis })).toEqual([release]);
  expect(next({ AAPL: statementBasis(company("2026-09-26", [tenQ, eightK, tenK])) })).toEqual([release]);
  expect(next({ AAPL: statementBasis(company("2026-12-26", [tenQ, eightK, tenK, q1])) })).toEqual([]);
  const covers = (period: string) => ({ covers: { form: "10-Q", accession: q1.accession, period } });
  expect(filingReflected(release.event, covers("2026-12-26"))).toBe(true);
  expect(filingReflected(release.event, covers("2026-10-30"))).toBe(true);
  expect(filingReflected(release.event, covers("2026-10-29"))).toBe(false);
  // No statements, or none a report dates, reflect nothing.
  expect(filingReflected(release.event, null)).toBe(false);
  expect(filingReflected(release.event, { covers: null })).toBe(false);
});

it("never retires a Mar 31 release on the prior year's 10-K amended Apr 5 (review of bd9f9a51)", () => {
  // Regression: the 10-K/A for the year ended Dec 31 was filed after the release, for a period 90 days before it, so
  // the earnings-release exception retired the note. An amendment of an older period reflects nothing.
  const release = { ticker: "AAPL", symbol: "AAPL", event: filing("AAPL", 10, { classification: "results", items: ["2.02", "9.01"],
    filed: "2027-03-31", accepted: "2027-03-31T20:30:00.000Z", period: "2027-03-31" }) };
  const register = { ...empty("2027-04-09"), releases: [release] };
  const tenK = { form: "10-K", accession: "0000320193-27-000010", filed: "2027-02-20", period: "2026-12-31" };
  const amended = { form: "10-K/A", accession: "0000320193-27-000020", filed: "2027-04-05", period: "2026-12-31" };
  const basis = statementBasis(savedStatements("0000320193", "2026-12-31", [tenK, amended]));
  expect([basis.form, basis.filed, basis.covers?.period]).toEqual(["10-K/A", "2027-04-05", "2026-12-31"]);
  expect(pendingReleases("AAPL", basis, register)).toEqual([release]);
  expect(nextRegister("2027-04-16", { pending: [], releases: [release], statements: { AAPL: basis } }, empty("2027-04-09"),
    { date: "2027-04-09", rows: [] }).releases).toEqual([release]);
  // The 10-Q for the quarter ended Mar 31 dates the statements to the release date: it reflects it.
  const q1 = { form: "10-Q", accession: "0000320193-27-000030", filed: "2027-05-01", period: "2027-03-31" };
  expect(pendingReleases("AAPL", statementBasis(savedStatements("0000320193", "2027-03-31", [tenK, amended, q1])), register)).toEqual([]);
});

// ── Routine forms skip their amendments too (policy, Dec 16 2026) ────────────
it("skips an amended insider or pricing-supplement form exactly as it skips the original", () => {
  // 3, 4, 5 and 144 report insider holdings and sales; 424B2 and FWP price structured notes. None is a model input, in
  // an original or an amendment, so both leave the queue alike (docs/market-refresh.md). A transaction description
  // keeps a pricing supplement, original or amended, for review; an insider form never is.
  const page = (form: string, description: string) => {
    const { cik, input } = submissions(form, 700);
    input.filings.recent.primaryDocDescription = [description];
    return { cik, input };
  };
  const queued = (form: string, description = "") => {
    const { cik, input } = page(form, description);
    return inspectFilingQueue(input, cik, "2026-12-18", "2026-12-24").events.map(e => e.form);
  };
  for (const form of ["3", "4", "5", "144", "424B2", "FWP"]) {
    expect([queued(form), queued(form + "/A")], form).toEqual([[], []]);
    const deal = "Merger consideration";
    expect(queued(form + "/A", deal), form).toEqual(queued(form, deal).map(f => f + "/A"));
  }
  expect(queued("FWP/A", "Merger consideration")).toEqual(["FWP/A"]);
  expect(queued("4/A", "Merger consideration")).toEqual([]);
  // Any other amendment keeps its identity and stays queued.
  expect(queued("8-K/A")).toEqual(["8-K/A"]);
});

// ── Round 3, 6. Only the issuer's own periodic report retires a release note ──
it("never retires a release note on a report another registrant filed (Athene's in Apollo's statements)", () => {
  // Apollo's saved statements cite Athene's own 10-Ks (CIK 0001527469); four saved companies cite another registrant.
  const apo = (apollo as { financials: CompanyFinancials }).financials;
  const athene = apo.filings.find(f => f.cik && f.cik !== apo.identity.cik)!;
  expect(athene.cik).toBe("0001527469");
  // Apollo's own latest periodic report, read from its saved statements, so the case survives its next 10-Q or 10-K.
  const own = apo.filings.filter(f => f.cik === undefined && /^10-[KQ]/.test(f.form))
    .reduce((a, b) => (b.filed > a.filed ? b : a));
  const day = (from: string, days: number) => new Date(Date.parse(from + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
  const asOf = [day(own.filed, 2), "2026-12-11"].sort().at(-1)!;
  const filed = day(asOf, -1), after = day(asOf, 4);
  const release = { ticker: "APO", symbol: "APO", event: filing("APO", 31, { classification: "results", items: ["2.02", "9.01"],
    filed, accepted: filed + "T20:00:00.000Z", period: filed }) };
  const register = { ...empty(asOf), releases: [release] };
  // Athene files a 10-Q after Apollo's release; Apollo's own latest report is still the one saved.
  const later = { ...athene, form: "10-Q", accession: "0001527469-26-000099", filed: after };
  const statements = { ...apo, filings: [...apo.filings, later] };
  const basis = statementBasis(statements);
  expect([basis.form, basis.filed, basis.accession]).toEqual([own.form, own.filed, own.accession]);
  expect(pendingReleases("APO", basis, register)).toEqual([release]);
  // The weekly register reads the same basis (scripts/refresh/liveStage.ts), so the note is carried.
  const review: FilingReview = { pending: [], releases: [], statements: { APO: basis } };
  expect(nextRegister(day(asOf, 7), review, register, { date: asOf, rows: [] }).releases).toEqual([release]);
  // Athene's 10-Q dated past the release, figures and all, still retires nothing: only Apollo's own report counts.
  const quarter = (index: number) => ({ date: after, revenue: { value: 1, source: { kind: "reported", taxonomy: "us-gaap",
    tag: "Revenues", filing: index, start: day(after, -90), end: after } } });
  const dated = (filings: CompanyFinancials["filings"]) => ({ ...statements, filings,
    quarterly: { ...apo.quarterly, incomeStatements: [...apo.quarterly.incomeStatements, quarter(filings.length - 1)] } });
  const athenes = statementBasis(dated([...apo.filings, later]));
  expect(athenes.covers?.accession).not.toBe(later.accession);
  expect(pendingReleases("APO", athenes, register)).toEqual([release]);
  // Apollo's own 10-Q for a period ending on or after the release retires it.
  const next = { form: "10-Q", accession: "0001858681-26-000099", filed: after };
  const own10Q = statementBasis(dated([...apo.filings, next]));
  expect(own10Q.covers).toEqual({ form: "10-Q", accession: next.accession, period: after });
  expect(pendingReleases("APO", own10Q, register)).toEqual([]);
});

// ── 5. A hold's evidence note is bounded ──────────────────────────────────────
it("bounds a hold's cited reason however many filings wait, and keeps it within the memo evidence limit (5)", () => {
  const events = Array.from({ length: 40 }, (_, n) => ({ symbol: "ITW", event: filing("ITW", 100 + n,
    { items: ["1.01", "2.03", "3.02", "5.02", "7.01", "8.01", "9.01"], form: "8-K" }) }));
  const hold: FilingHold = { ticker: "ITW", held: { asOf: "2026-12-11", price: 1234.56, value: 12345.67,
    method: "x".repeat(80), gap: 9 }, events };
  const reason = holdReason(hold);
  expect(reason.length).toBeLessThan(1000);
  for (const { event } of events.slice(0, CITED_FILINGS)) expect(reason).toContain(filingLink(event));
  expect(reason).not.toContain(events[CITED_FILINGS].event.accession);
  expect(reason).toContain("and " + (40 - CITED_FILINGS) + " more SEC filings, each listed on the company page");
  // The memo evidence quotes it as one fact, beside a reporting-basis note, and still parses.
  const facts = [{ label: "Caveat", value: "Valuation withheld. " + reason + " " + "b".repeat(550) },
    { label: "Share price", value: "$274.45" }, { label: "Revenue", value: "$16,646 million" }];
  expect(MemoRequestSchema.safeParse({ company: "Illinois Tool Works", ticker: "ITW", asOf: "2026-12-18", facts }).success).toBe(true);
  // A held specialist's brief evidence is the hold alone, with the share price: it parses, and states no other figure.
  const held = [...heldFacts(hold), { group: "Dec 18, 2026", label: "Share price", value: "$274.45" }];
  expect(MemoRequestSchema.safeParse({ company: "JPMorgan Chase", ticker: "JPM", asOf: "2026-12-18", facts: held }).success).toBe(true);
  // The value last published is stated once: the reason's own parts follow it without repeating it (holdParts).
  expect(held.flatMap((f) => f.value.match(/\$[\d,]+\.\d{2}/g) ?? [])).toEqual(["$12,345.67", "$1,234.56", "$274.45"]);
});

// ── 11. Every citation reaches the operator ──────────────────────────────────
const nwsEvent = { ...filing("NWS", 0), accession: "0001564708-26-000290" };
const register = PendingFilings.parse({ ...empty("2026-12-18"), issuers: [
  { ticker: "NWSA", held: { asOf: "2026-12-11", price: 30.1, value: 32.4, method: "DCF", gap: 32.4 / 30.1 - 1 },
    events: [{ symbol: "NWS", event: nwsEvent }] },
  { ticker: "STE", held: { asOf: "2026-12-11", price: 240, value: 251.5, method: "DCF", gap: 251.5 / 240 - 1 },
    events: Array.from({ length: 6 }, (_, n) => ({ symbol: "STE", event: filing("STE", 20 + n,
      { items: ["1.01", "2.03", "3.02", "5.02", "7.01", "8.01", "9.01"], classification: "financing" }) })) },
] });
it("lists each pending filing in the proposal with its link and the SEC symbol that clears it (11)", () => {
  const review = proposalReview({ rows: [], coverageChanges: [], withheld: [], holds: [], register, priorRegister: empty("2026-12-11") },
    {}, "s".repeat(64), []);
  const filings = review.findings.filter(f => f.step === "filings");
  // Regression: one finding per issuer joined every filing and was cut at 300 characters.
  for (const { events } of register.issuers) for (const { symbol, event } of events) {
    const row = filings.find(f => f.reason.includes(event.accession));
    expect(row?.reason).toContain(filingLink(event));
    expect(row?.reason).toContain("clear with a " + symbol + " row");
    expect(row!.reason.length).toBeLessThanOrEqual(300);
  }
  expect(filings.find(f => f.reason.includes(nwsEvent.accession))?.security).toBe("NWSA");
  expect(filings.filter(f => f.reason.startsWith("withheld pending SEC review. Last published Dec 11, 2026"))).toHaveLength(2);
});
it("writes each held figure and the exact clearing row into the pull request (11)", () => {
  const lines = registerLines(register).join("\n");
  expect(lines).toContain("earnings releases, pending deals, unreviewed filings");
  const unread = structuredClone(register);
  Object.assign(unread.issuers[0].events[0].event, { form: "8-K", unreadItems: true });
  expect(registerLines(unread).join("\n")).toContain("8-K (item list unreadable)");
  expect(lines).toContain("- NWSA held at $32.40 (DCF) published 2026-12-11 against a $30.10 close");
  expect(eventDigest(nwsEvent)).toBe(digest(nwsEvent));
  expect(lines).toContain('`["NWS", "' + nwsEvent.accession + '", <disposition>, "' + digest(nwsEvent) + '", <sec.gov sources>]`');
  expect(registerSummary(register)).toContain(clearanceRow("NWS", nwsEvent));
  expect(() => registerLines({ ...register, issuers: [{ ...register.issuers[0], ticker: "nwsa" }] })).toThrow();
});

// ── Anomaly: informational only ───────────────────────────────────────────────
it("flags a sharp rise or a fifth of members withheld, without holding the release", () => {
  const tickers = members.entries.map(e => e.ticker).filter(t => t !== "HCA" && t !== "NWSA").sort();
  const named = (n: number) => tickers.slice(0, n).map(ticker => ({ ticker }));
  expect(withheldAnomaly({ issuers: named(12) }, { issuers: named(10) })).toBeNull();
  expect(withheldAnomaly({ issuers: named(25) }, { issuers: named(10) })).toMatch(/^Anomaly \(informational, does not hold the release\)/);
  expect(withheldAnomaly({ issuers: named(110) }, { issuers: named(105) })).toContain("110 of 500 members withheld (22%)");
  // Ten new holds against none last week: an info line in the proposal, and the verdict's holds are unchanged.
  const ten = PendingFilings.parse({ ...empty("2026-12-18"), issuers: tickers.slice(0, 10).map((ticker, n) => ({ ticker,
    held: { asOf: "2026-12-11", price: 10, value: 11, method: "DCF", gap: 0.1 }, events: [{ symbol: ticker, event: filing(ticker, 300 + n) }] })) });
  const input = { rows: [], coverageChanges: [], withheld: [], holds: [], register: ten };
  const flagged = proposalReview({ ...input, priorRegister: empty("2026-12-11") }, {}, "s".repeat(64), []);
  const anomaly = flagged.findings.filter(f => f.reason.startsWith("Anomaly"));
  expect(anomaly.map(f => f.severity)).toEqual(["info"]);
  expect(flagged.review?.gaps).toBeInstanceOf(Array);
  expect(flagged.review?.gaps).toEqual(proposalReview(input, {}, "s".repeat(64), []).review?.gaps);
});
