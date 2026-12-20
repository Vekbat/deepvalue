// Plan P4: a newly filed 10-Q or 10-K that does not tie, cannot be read, or arrives with a second report in the same
// week is not read into the issuer's statements; the issuer is contained instead of the whole release holding. An
// amended periodic report still holds the release (owner decision D1). The proposal verifier classifies every report in
// the window itself, from the SEC activity: read and in the saved statements, or not read and contained.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import type { CompanyFinancials } from "@/data/model";
import { adjustedMapping, applyReports, checkMapped, containedFailure, newExceptions, readableReports, reportTicker } from "../../scripts/refresh/liveFilings";
import { ReviewHold } from "../../scripts/refresh/holds";
import { Activity, inspectActivity, reportKey, reviewCounts, unreadReports } from "../../scripts/refresh/secActivity";
import type { PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { contain, unmappedIssue, verifyContainment, type Unmapped } from "../../scripts/refresh/containment";
import { coveringCitation } from "@/data/universe/filingHolds";
import { backedCoverage, checkSourceDates } from "../../scripts/refresh/coverage";
import { Audit, statements } from "../../scripts/refresh/reconcileStatements";
import { containmentEvidence, type Issue } from "../../scripts/refresh/liveStage";
import { proposalCoverage, verifyRejected, verifyReports, verifySummaries } from "../../scripts/refresh/verifyProposal";
import { carriedReview, nextRegister, type PendingFilings } from "../../scripts/refresh/pendingFilings";
import { IssuerDataError, ProviderUnavailableError } from "@/data/providers/types";

const expected = new Set(directory.map((r) => r.cik_str)).size;
const none = { count: 0, example: null };
const cikOf = (symbol: string) => String(directory.find((r) => r.ticker === symbol)!.cik_str).padStart(10, "0");
const target = (symbol: string, n: number, form = "10-Q", accepted = "2026-12-15T21:00:00.000Z", period = "2026-09-30"): PeriodicTarget =>
  ({ cik: cikOf(symbol), accession: cikOf(symbol) + "-26-" + String(900000 + n), filed: "2026-12-15", accepted, form, period });
type Balance = "tied" | "failed" | "missing" | "exception" | "invalid" | "interrupted";
const review = (t: PeriodicTarget, balance: Balance) => balance === "invalid" || balance === "interrupted" ? balance : {
  ...t, digest: "d".repeat(64), evidence: ["tied", "failed"].includes(balance) ? 2 : 0,
  tags: ["tied", "failed"].includes(balance) ? ["Assets", "LiabilitiesAndStockholdersEquity"] : [], balance };
const activity = (changes: { symbol: string; reports: { target: PeriodicTarget; balance: Balance }[] }[]) => Activity.parse({
  schema: 2, previous: "2026-12-11", session: "2026-12-18", sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64),
  expected, checked: expected, interrupted: false, failures: [],
  changes: changes.map(({ symbol, reports }) => ({ symbol, deferred: none, queue: [], events: none,
    reports: reports.map((r) => ({ target: r.target, review: review(r.target, r.balance) })),
    periodic: { count: reports.length, example: reports[0].target.accession } })),
});
const week = (changes: Parameters<typeof activity>[0]) => activity(changes).changes;
/** The candidate's saved statements: the accessions each issuer's cite. */
const saved = (cites: Record<string, string[]>) => (ticker: string) => new Set(cites[ticker] ?? []);

describe("this week's periodic reports", () => {
  it("reads a tied report and contains the issuer of each one it cannot read", () => {
    const ste = target("STE", 1), itw = target("ITW", 2), jpm = target("JPM", 3), apd = target("APD", 4), mmm = target("MMM", 5);
    const first = target("DIS", 6, "10-K", "2026-12-14T21:00:00.000Z"), second = target("DIS", 7, "10-Q");
    const a = activity([
      { symbol: "STE", reports: [{ target: ste, balance: "tied" }] },
      { symbol: "ITW", reports: [{ target: itw, balance: "failed" }] },
      { symbol: "JPM", reports: [{ target: jpm, balance: "missing" }] },
      { symbol: "APD", reports: [{ target: apd, balance: "exception" }] },
      { symbol: "MMM", reports: [{ target: mmm, balance: "invalid" }] },
      { symbol: "DIS", reports: [{ target: second, balance: "tied" }, { target: first, balance: "tied" }] },
    ]);
    const { reports, unmapped, reviewed } = readableReports(a.changes);
    expect(reports.map((r) => r.symbol)).toEqual(["STE"]);
    expect(unmapped).toEqual([
      { ticker: "ITW", subject: "tie", report: itw },
      { ticker: "JPM", subject: "tie", report: jpm },
      { ticker: "APD", subject: "mapping", report: apd },
      { ticker: "MMM", subject: "mapping", report: mmm },
      // Two reports in one week: neither is read, and each is kept, oldest first.
      { ticker: "DIS", subject: "multiple", report: first },
      { ticker: "DIS", subject: "multiple", report: second },
    ]);
    expect(unmapped.map(unmappedIssue).every((i) => i.containment?.kind === "report")).toBe(true);
    expect(reviewed).toHaveLength(7);

    // The verifier classifies the same reports from the activity, and requires the read one in the saved statements.
    const cites = saved({ STE: [ste.accession] });
    expect(verifyReports(a, [ste], [], cites)).toEqual(unmapped);
    // A report read into the statements that did not tie.
    expect(() => verifyReports(a, [ste, itw], [], cites)).toThrow("Reports read differ from the window's readable reports");
    // A readable report neither read nor named a mapping failure.
    expect(() => verifyReports(a, [], [], cites)).toThrow("Reports read differ from the window's readable reports");
    // A mapping failure for a report that is not this window's, or that did not need mapping.
    const msft = target("MSFT", 9);
    expect(() => verifyReports(a, [], [{ ticker: "MSFT", subject: "mapping", report: msft }], cites))
      .toThrow("MSFT " + msft.accession + " is not a readable report of this window");
    expect(() => verifyReports(a, [], [{ ticker: "ITW", subject: "mapping", report: itw }], cites)).toThrow("is not a readable report");
    // A mapping failure leaves the report out of the statements and contains its issuer.
    expect(verifyReports(a, [], [{ ticker: "STE", subject: "mapping", report: ste }], saved({})))
      .toEqual([...unmapped, { ticker: "STE", subject: "mapping", report: ste }]);
    // A report not read that the saved statements cite anyway.
    expect(() => verifyReports(a, [ste], [], saved({ STE: [ste.accession], ITW: [itw.accession] })))
      .toThrow("ITW " + itw.accession + " in the saved statements without tying");
  });

  it("rejects a report read that the candidate's saved statements do not cite (review 4a)", () => {
    // A tied HCA report, claimed as read, absent from the saved financials.
    const hca = target("HCA", 1);
    const a = activity([{ symbol: "HCA", reports: [{ target: hca, balance: "tied" }] }]);
    expect(() => verifyReports(a, [hca], [], saved({}))).toThrow("HCA " + hca.accession + " read but not in the saved statements");
    expect(verifyReports(a, [hca], [], saved({ HCA: [hca.accession] }))).toEqual([]);
  });

  it("counts each report once and rejects one interrupted or not requested (review 4b)", () => {
    const ste = target("STE", 1);
    // An interrupted review is a gap in coverage, never contained, however the stage lists it.
    const interrupted = activity([{ symbol: "STE", reports: [{ target: ste, balance: "interrupted" }] }]);
    expect(() => verifyReports(interrupted, [], [{ ticker: "STE", subject: "mapping", report: ste }], saved({})))
      .toThrow("Unreconciled periodic reports");
    // The same report twice in the stage's lists is caught by accession.
    const a = activity([{ symbol: "STE", reports: [{ target: ste, balance: "tied" }] }]);
    const twice: Unmapped = { ticker: "STE", subject: "mapping", report: ste };
    expect(() => verifyReports(a, [], [twice, twice], saved({}))).toThrow("is not a readable report of this window");
    expect(() => verifyReports(a, [ste, ste], [], saved({ STE: [ste.accession] }))).toThrow("A report is read twice");
    // Two entries for one report cannot enter the activity itself.
    expect(() => activity([{ symbol: "STE", reports: [{ target: ste, balance: "tied" }, { target: ste, balance: "tied" }] }])).toThrow();
    expect(() => activity([{ symbol: "STE", reports: [{ target: ste, balance: "interrupted" }] },
      { symbol: "STE", reports: [{ target: ste, balance: "interrupted" }] }])).toThrow();
  });

  it("reads two co-registrants' reports filed as one accession (review of 7290d3c3, P2)", () => {
    // A combined report is filed once under each co-registrant's CIK, with one accession: each is its own issuer's report.
    const statements = (ticker: string) => JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8")).financials as CompanyFinancials;
    const old = { STE: statements("STE"), ITW: statements("ITW") };
    const at = (ticker: "STE" | "ITW") => old[ticker].ltm.incomeStatement!.date;
    const ste = target("STE", 1, "10-Q", undefined, at("STE")), itw = { ...target("ITW", 2, "10-Q", undefined, at("ITW")), accession: ste.accession };
    const a = activity([{ symbol: "STE", reports: [{ target: ste, balance: "tied" }] },
      { symbol: "ITW", reports: [{ target: itw, balance: "tied" }] }]);
    const { reports: filed } = readableReports(a.changes);
    expect(filed.map(reportTicker)).toEqual(["STE", "ITW"]);
    expect(verifyReports(a, [ste, itw], [], saved({ STE: [ste.accession], ITW: [ste.accession] }))).toEqual([]);
    // One of the two fails mapping: only that issuer is contained, and only the other is read.
    const itwFailed: Unmapped = { ticker: "ITW", subject: "mapping", report: itw };
    expect(verifyReports(a, [ste], [itwFailed], saved({ STE: [ste.accession] }))).toEqual([itwFailed]);
    expect(() => verifyReports(a, [ste], [], saved({ STE: [ste.accession] }))).toThrow("Reports read differ");
    // The stage applies each under its own issuer.
    const mapped = (ticker: "STE" | "ITW", t: PeriodicTarget) => {
      const f = structuredClone(old[ticker]);
      Object.assign(f.filings[coveringCitation(f)!.index], t);
      f.source = { ...f.source, latestFiledPeriod: t.period };
      return f;
    };
    const both = applyReports(filed, { STE: mapped("STE", ste), ITW: mapped("ITW", itw) }, [], [], { ...old }, {}, "2026-12-18");
    expect([both.reports.length, both.unmapped]).toEqual([2, []]);
    const one = applyReports(filed, { STE: mapped("STE", ste) }, [itwFailed], [], { ...old }, {}, "2026-12-18");
    expect([one.reports.map(reportTicker), one.unmapped]).toEqual([["STE"], [itwFailed]]);
    // The register's unread report for one co-registrant does not excuse the other's.
    expect([...unreadReports({ issuers: [{ checks: [{ kind: "report", report: itw }] }] })]).toEqual([reportKey(itw)]);
    expect(reportKey(itw)).not.toBe(reportKey(ste));
  }, 120_000);

  it("contains the issuer of an amended or transition report instead of holding the whole release (review round 2)", () => {
    // Owner policy (Dec 20 2026) replaces decision D1 here: a member's amended report is that member's problem. It is not
    // read, and the issuer is contained and carried (tests/refresh/singleIssuerTriggers.test.ts); HCA's still holds.
    for (const form of ["10-Q/A", "10-K/A", "10-KT", "10-QT"]) {
      const report = target("STE", 1, form);
      expect(readableReports(week([{ symbol: "STE", reports: [{ target: report, balance: "tied" }] }])).unmapped)
        .toEqual([{ ticker: "STE", subject: "form", report }]);
    }
  });

  it("holds the release for a report the receipt issuer files that cannot be read", () => {
    const { unmapped } = readableReports(week([{ symbol: "HCA", reports: [{ target: target("HCA", 1), balance: "failed" }] }]));
    expect(unmapped.map(unmappedIssue).map((i) => i.containment)).toEqual([null]);
  });
});

describe("two unread reports (review 3)", () => {
  // Ross Stores files two 10-Qs after its last mapped period in one week. Neither is read; the next week both lag behind
  // its saved statements, and the coverage check accepts that only because the register contains each one.
  const cik = cikOf("ROST");
  const q2 = target("ROST", 50, "10-Q", "2026-12-15T20:00:00.000Z", "2026-08-01");
  const q3 = target("ROST", 51, "10-Q", "2026-12-15T21:00:00.000Z", "2026-10-31");
  const page = (id: string) => Buffer.from(JSON.stringify({ cik: id, name: "x", filings: { files: [], recent: id === cik ? {
    form: ["10-Q", "10-Q"], filingDate: [q3.filed, q2.filed], acceptanceDateTime: [q3.accepted, q2.accepted],
    reportDate: [q3.period, q2.period], accessionNumber: [q3.accession, q2.accession], items: ["", ""],
  } : { form: ["4"], filingDate: ["2026-12-15"], acceptanceDateTime: ["2026-12-15T20:59:00Z"], reportDate: ["2026-09-30"],
    accessionNumber: [id + "-26-123456"], items: [""] } } }));
  const periods = new Map(directory.map((r) => [String(r.cik_str).padStart(10, "0"), "2026-05-02"]));
  const empty: PendingFilings = { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] };
  // Both windows have closed.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") }); });
  afterEach(() => { vi.useRealTimers(); });

  it("contains the issuer for each report, so the next week's coverage finds both", async () => {
    // Week one: both reports are this window's.
    const first = await inspectActivity("2026-12-11", "2026-12-18", async (id) => page(id), undefined, periods, new Set());
    expect(first.failures).toEqual([]);
    const rost = first.changes.find((c) => c.symbol === "ROST")!;
    expect(rost.reports.map((r) => r.target.accession).sort()).toEqual([q2.accession, q3.accession]);
    const { unmapped } = readableReports(first.changes);
    expect(unmapped.map((u) => [u.ticker, u.subject, u.report.accession])).toEqual([
      ["ROST", "multiple", q2.accession], ["ROST", "multiple", q3.accession]]);
    const decision = contain("2026-12-18", unmapped.map(unmappedIssue), empty, { gates: {}, statements: () => null }, 503);
    const row = { ticker: "ROST", price: 150, value: 160, method: "DCF", gap: 160 / 150 - 1 };
    const register = nextRegister("2026-12-18", carriedReview(empty), empty, { date: "2026-12-11", rows: [row] }, decision.checks);
    expect(register.issuers[0].checks!.map((c) => c.report!.accession)).toEqual([q2.accession, q3.accession]);

    // Week two: both reports are before the window and behind the saved statements. Each is contained, so no gap.
    const second = await inspectActivity("2026-12-18", "2026-12-24", async (id) => page(id), undefined, periods, unreadReports(register));
    expect(second.failures).toEqual([]);
    // Keeping only the latest report, as before, left the other one a coverage gap that held the site.
    const latestOnly = new Set([reportKey(q3)]);
    expect((await inspectActivity("2026-12-18", "2026-12-24", async (id) => page(id), undefined, periods, latestOnly)).failures).toEqual(["ROST"]);
    // Both stay contained until a report for a period ending on or after Oct 31 is read.
    const covering = (period: string) => ({ gates: {}, statements: () => ({ covers: { form: "10-Q", accession: "x", period } }) });
    expect(contain("2026-12-24", [], register, covering("2026-05-02"), 503).checks.ROST.map((c) => c.report!.accession))
      .toEqual([q2.accession, q3.accession]);
    expect(contain("2026-12-24", [], register, covering("2026-08-01"), 503).checks.ROST.map((c) => c.report!.accession))
      .toEqual([q3.accession]);
    const cleared = contain("2026-12-24", [], register, covering("2026-10-31"), 503);
    expect([cleared.checks, cleared.released.length]).toEqual([{}, 2]);
  });
});

describe("a report filed under a share class's SEC symbol (review 2)", () => {
  // Alphabet, Fox and News Corp file under GOOG, FOX and NWS, the SEC directory's first symbol for each CIK; their
  // statements are saved under GOOGL, FOXA and NWSA. A report is mapped and applied under the workspace, by CIK.
  const statements = (ticker: string) => JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8")).financials as CompanyFinancials;
  for (const [symbol, workspace] of [["GOOG", "GOOGL"], ["FOX", "FOXA"], ["NWS", "NWSA"]]) {
    it(symbol + " reports are applied to " + workspace, () => {
      const old = statements(workspace);
      const period = old.ltm.incomeStatement!.date;
      const report = target(symbol, 70, "10-Q", "2026-12-15T21:00:00.000Z", period);
      const a = activity([{ symbol, reports: [{ target: report, balance: "tied" }] }]);
      const { reports: filed, unmapped: untied } = readableReports(a.changes);
      expect(filed.map(reportTicker)).toEqual([workspace]);
      const mapped = structuredClone(old);
      Object.assign(mapped.filings[coveringCitation(mapped)!.index], report);
      mapped.source = { ...mapped.source, latestFiledPeriod: period };
      const snapshots = { [workspace]: old };
      const { reports, unmapped } = applyReports(filed, { [workspace]: mapped }, [], untied, snapshots, {}, "2026-12-18");
      expect([reports.length, unmapped]).toEqual([1, []]);
      expect(snapshots[workspace]).toBe(mapped);

      // Statements that do not cite the report leave the saved ones and contain the issuer.
      const stale = { [workspace]: old };
      const missing = applyReports(filed, { [workspace]: structuredClone(old) }, [], untied, stale, {}, "2026-12-18");
      expect(missing.unmapped).toEqual([{ ticker: workspace, subject: "mapping", report }]);
      expect(stale[workspace]).toBe(old);
      // Statements keyed by the SEC symbol, or mapped for another issuer, stop the stage: never an issuer hold.
      expect(() => applyReports(filed, { [symbol]: mapped }, [], untied, { [workspace]: old }, {}, "2026-12-18"))
        .toThrow("Mapped statements differ from the reports read");
      const other = { ...structuredClone(mapped), identity: { ...mapped.identity, ticker: symbol } };
      expect(() => applyReports(filed, { [workspace]: other }, [], untied, { [workspace]: old }, {}, "2026-12-18"))
        .toThrow(workspace + " mapped statements are another issuer's or in another currency");
      expect(() => applyReports(filed, { [workspace]: mapped }, [], untied, {}, {}, "2026-12-18")).toThrow(workspace + " has no saved statements");
    }, 120_000);
  }

  it("contains an issuer only for a condition of its own SEC data", () => {
    expect(containedFailure(new IssuerDataError("Unbalanced instance 0001652044-26-900070"))).toBe(true);
    // A plain Error is no longer taken for the issuer's data (review of 7290d3c3): a reversed window, an outage, a page that
    // is not the document asked for and an error in the code all stop the step.
    for (const error of [Error("Reversed filing window"), Error("Unbalanced instance 0001652044-26-900070"),
      new TypeError("Cannot read properties of undefined (reading 'identity')"), new SyntaxError("Unexpected token '<'"),
      new ReviewHold("x"), new ProviderUnavailableError("SEC unavailable"), new RangeError("x"), "text"])
      expect(containedFailure(error)).toBe(false);
  });
});

describe("coverage integrity before a proposal can become next week's baseline", () => {
  const session = "2026-12-18";
  const main = (): CompanyFinancials => JSON.parse(readFileSync("src/data/demo/MSFT.json", "utf8")).financials;
  const latest = (f: CompanyFinancials) => f.quarterly.incomeStatements.at(-1)!;
  const source = (f: CompanyFinancials) => latest(f).revenue!.source as { filing: number; end: string };
  const read = target("MSFT", 83, "10-Q", undefined, "2026-12-12");
  const listed = activity([{ symbol: "MSFT", reports: [{ target: read, balance: "tied" }] }]);
  const mapped = () => {
    const f = main();
    const { accession, filed, form, accepted } = read;
    const filing = { accession, filed, form, accepted };
    source(f).filing = f.filings.push(filing) - 1;
    source(f).end = latest(f).date = f.ltm.incomeStatement!.date = f.source.latestFiledPeriod = read.period;
    return f;
  };
  const apply = (f: CompanyFinancials) => {
    const old = main(), snapshots = { MSFT: old };
    const result = applyReports(listed.changes, { MSFT: f }, [], [], snapshots, {}, session);
    return { ...result, unchanged: snapshots.MSFT === old };
  };
  for (const date of [session, "2099-12-31"]) it("rejects a quiet MSFT re-dated to " + date + " before any register lookup", () => {
    const f = main();
    f.filings[source(f).filing].filed = source(f).end = date;
    const audit = new Audit("MSFT", f.ltm.incomeStatement!.date);
    statements(audit, f);
    expect(audit.issues).toEqual([]);
    expect(() => proposalCoverage({ activity: activity([]), read: [], candidate: () => f, published: main, session,
      tickers: ["MSFT"] })).toThrow(/MSFT/);
  });
  it("rejects a quiet outside peer advancing even with individually possible dates", () => {
    const old = JSON.parse(readFileSync("src/data/reference/outside-filings.json", "utf8")).AAL;
    const f = structuredClone(old);
    f.filings[source(f).filing].filed = source(f).end = latest(f).date = session;
    expect(() => proposalCoverage({ activity: activity([]), read: [], candidate: () => f, published: () => old,
      session, tickers: ["AAL"] })).toThrow(/AAL/);
  });
  it("rebuilds a saved-date containment and releases it only after repair", () => {
    const bad = main();
    source(bad).end = "2026-12-15";
    const savedIssues: Issue[] = [];
    const coverage = proposalCoverage({ activity: activity([]), read: [], candidate: () => structuredClone(bad),
      published: () => bad, session, tickers: ["MSFT"], savedIssues });
    expect(coverage("MSFT")).toBeNull();
    expect(savedIssues).toHaveLength(1);
    const prior: PendingFilings = { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] };
    const levels = { gates: {}, statements: coverage };
    const result = contain(session, savedIssues, prior, levels, 500);
    const row = { ticker: "MSFT", price: 100, value: 90, gap: -0.1, method: "DCF" };
    const register = nextRegister(session, carriedReview(prior), prior, { date: prior.asOf, rows: [row] }, result.checks);
    expect(register.issuers[0].checks?.[0].subject).toBe("filing:sourceDates");
    expect(verifyContainment(register, prior, savedIssues, levels, 500).release).toEqual([]);
    expect(contain("2026-12-24", savedIssues, register, levels, 500).kept).toHaveLength(1);
    expect(contain("2026-12-24", [], register, levels, 500).released).toHaveLength(1);
  });
  it("contains an outside peer's unread report without inventing a held valuation", () => {
    const prior: PendingFilings = { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] };
    const issues = [unmappedIssue({ ticker: "AAL", subject: "mapping", report: target("AAL", 82) })];
    const levels = { gates: {}, statements: () => null };
    const decision = contain(session, issues, prior, levels, 500);
    const register = nextRegister(session, carriedReview(prior), prior, { date: prior.asOf, rows: [] }, decision.checks);
    expect(register.issuers[0]).toMatchObject({ ticker: "AAL", held: null, checks: [{ kind: "report" }] });
    expect(verifyContainment(register, prior, issues, levels, 500).release).toEqual([]);
  });
  it("verifies every operator summary and rejects unexpected containment fields", () => {
    const priorRegister: PendingFilings = { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] };
    const register = { ...priorRegister, asOf: session };
    const contained = contain(session, [], priorRegister, { gates: {}, statements: () => null }, 500);
    const context = { activity: listed, priorRegister, register, contained, unmapped: [], gates: {} };
    const sec = { schema: 1, success: true, invalid: false, retryable: false, retrieved: listed.sampled, digest: "b".repeat(64),
      matched: directory.length, expected: directory.length, blockers: [], error: null, activity: listed };
    const containment = { ...containmentEvidence(contained, [], {}, priorRegister, register), failed: [], sec };
    const report = { details: reviewCounts(listed), released: [], findings: [], holds: [], rows: [], containment };
    expect(() => verifySummaries(report, context)).not.toThrow();
    for (const key of ["details", "released", "findings", "holds"])
      expect(() => verifySummaries({ ...report, [key]: ["MSFT"] }, context)).toThrow();
    const entry = { ticker: "MSFT", check: { kind: "sign", subject: "value", since: session } };
    const placed = { ...entry, reason: "raised again this run" };
    for (const edit of [{ extra: true }, { newly: ["MSFT"] }, { entered: [entry] }, { kept: [placed] },
      { released: [placed] }, { gates: { MSFT: [] } }])
      expect(() => verifySummaries({ ...report, containment: { ...containment, ...edit } }, context)).toThrow();
  });
  it("restates a new pre-split mapping once, including splits from the previous release", () => {
    const split = {date:"2026-11-20",numerator:8,denominator:1};
    const fresh = main();
    const shares = fresh.ltm.balanceSheet!.sharesOutstanding!.value;
    const prior = adjustedMapping(fresh, fresh, session, [split]);
    expect(prior.ltm.balanceSheet!.sharesOutstanding!.value).toBe(shares*8);
    expect(adjustedMapping(fresh, prior, session, [])).toEqual(prior);
    expect(adjustedMapping(prior, prior, session, [split])).toEqual(prior);
    expect(fresh).toEqual(main());
  });
  it("leaves a tied MSFT quarter without D&A or EBITDA unread", () => {
    const f = mapped();
    const report = {...read, period:"2026-12-17", filed:session, accepted:session+"T21:00:00.000Z"};
    const a = activity([{symbol:"MSFT",reports:[{target:report,balance:"tied"}]}]);
    Object.assign(f.filings.at(-1)!,report);
    f.quarterly.incomeStatements.splice(-1,0,latest(main()));
    source(f).end = latest(f).date = f.ltm.incomeStatement!.date = f.source.latestFiledPeriod = report.period;
    f.ltm.balanceSheet!.date = f.ltm.cashFlowStatement!.date = report.period;
    f.ltm.incomeStatement!.depreciationAndAmortization = null;
    f.ltm.incomeStatement!.ebitda = null;
    f.ltm.cashFlowStatement!.depreciationAndAmortization = null;
    expect(newExceptions("MSFT",f,main())).toEqual([]);
    const snapshots = {MSFT:main()};
    expect(applyReports(a.changes,{MSFT:f},[],[],snapshots,{},session)).toMatchObject({
      reports:[],unmapped:[{reconciliation:{gate:"company",period:report.period}}]});
    expect(snapshots.MSFT).toEqual(main());
  }, 120_000);

  it("replays rejected mappings and rejects missing, added and edited findings", () => {
    const f = mapped(), failed = apply(f).unmapped;
    const options = {splits:()=>[], audit:()=>new Map()};
    const rejected = {MSFT:f};
    expect(failed[0].reconciliation).toEqual({gate:"history",period:read.period});
    expect(() => verifyRejected(listed,failed,rejected,session,options)).not.toThrow();
    expect(() => verifyRejected(listed,failed,{},session,options)).toThrow(/retained mapping/);
    for (const reconciliation of [undefined,{gate:"cash",period:read.period},{gate:"history",period:"2025-12-31"}])
      expect(() => verifyRejected(listed,[{...failed[0],reconciliation}],rejected,session,options)).toThrow(/reconciliation evidence/);
  });
  it("contains a bad XBRL end at mapping and keeps the saved statements", () => {
    const f = mapped();
    source(f).end = "2026-12-16";
    expect(apply(f)).toEqual({ reports: [], unchanged: true, unmapped: [{ ticker: "MSFT", subject: "mapping", report: read }] });
  });
  it("rejects a read accession pasted onto an earlier statement even if arithmetic ties", () => {
    const f = mapped();
    latest(f).date = f.ltm.incomeStatement!.date = f.source.latestFiledPeriod = "2026-09-30";
    const audit = new Audit("MSFT", f.ltm.incomeStatement!.date);
    statements(audit, f);
    expect(audit.issues).toEqual([]);
    expect(() => checkSourceDates("MSFT", f, session)).toThrow(/statement/);
    for (const field of ["ltm", "source"]) {
      const stale = mapped();
      if (field === "ltm") stale.ltm.incomeStatement!.date = "2026-09-30";
      else stale.source.latestFiledPeriod = "2026-09-30";
      expect(() => backedCoverage("MSFT", stale, main(), [read], session)).toThrow(/MSFT.*period/);
    }
  });
  for (const flaw of ["missing acceptance", "duplicate", "foreign", "no coverage"]) it("rejects " + flaw + " in a read report", () => {
    const f = mapped();
    const cited = f.filings.at(-1)!;
    if (flaw === "missing acceptance") Reflect.deleteProperty(cited, "accepted");
    if (flaw === "duplicate") f.filings.push({ ...cited });
    if (flaw === "foreign") Object.assign(cited, { cik: cikOf("STE") });
    if (flaw === "no coverage") f.filings.forEach(x => Object.assign(x, { form: "8-K" }));
    expect(() => backedCoverage("MSFT", f, main(), [read], session)).toThrow(/MSFT/);
    expect(apply(f).unchanged).toBe(true);
  });
  it("accepts equal instants with different precision in the filing reference", () => {
    const f = mapped();
    Object.assign(f.filings.at(-1)!, { accepted: read.accepted.replace(".000Z", "Z") });
    expect(checkMapped("MSFT", f, main(), listed.changes[0] as never, session)).toBeNull();
    // The fixture re-dates MSFT's last quarter without its balance sheet, which the reconciliation would reject: since
    // Dec 20 applyReports leaves such statements unread and contains the member, instead of the reconciliation stopping
    // the whole release (liveFilings.ts newExceptions).
    expect(newExceptions("MSFT", f, main())).toEqual(["history 2026-12-12", "latest.balance 2026-12-12"]);
    expect(apply(f)).toMatchObject({ reports: [], unchanged: true });
    expect(backedCoverage("MSFT", f, main(), [read], session)?.covers?.period).toBe(read.period);
    Object.assign(f.filings.at(-1)!, { accepted: read.accepted.replace(".000Z", ".0001Z") });
    expect(() => backedCoverage("MSFT", f, main(), [read], session)).toThrow("citation differs");
  });
  for (const edit of [{ form: "10-K" }, { filed: "2026-12-16" }, { period: "2026-12-11" },
    { accepted: "2026-12-15T20:00:00.000Z" }, { extra: true }]) it("rejects report evidence changing " + Object.keys(edit)[0], () => {
    expect(() => verifyReports(listed, [{ ...read, ...edit }], [], saved({ MSFT: [read.accession] }))).toThrow();
  });
});
