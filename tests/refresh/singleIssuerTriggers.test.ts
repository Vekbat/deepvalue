// Review round 2, blocker 6: single-company problems that still held the whole release, or withheld a member with this
// week's quote, on a81ec276. Each now contains its issuer and carries a member forward from its last good release:
// - an amended or transition periodic report (10-K/A, 10-Q/A, 10-KT, 10-QT): readableReports threw a ReviewHold;
// - a 10-Q or 10-K whose balance sheet does not tie, and two periodic reports in one week: contained, but not carried
//   (filingContainment named only a report the mapping could not read), so the member showed a fresh quote.
// HCA, which the public receipt values directly, still holds the release for any of them; an outside peer, which has
// no page of its own, is contained only; and the containment limit counts every such issuer newly contained or carried.
import { describe, expect, it } from "vitest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import manifest from "@/data/universe/manifest.json";
import { containmentText } from "@/data/universe/filingHolds";
import { filingCarries, newlyCarried, nextCarry } from "../../scripts/refresh/carried";
import { contain, CONTAINMENT_LIMIT, unmappedIssue } from "../../scripts/refresh/containment";
import { readableReports } from "../../scripts/refresh/liveFilings";
import { Check, filingContainment, PendingFilings, RECEIPT_ISSUERS } from "../../scripts/refresh/pendingFilings";
import { Activity } from "../../scripts/refresh/secActivity";
import type { PeriodicTarget } from "../../scripts/refresh/submissionWindow";

const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };
const cikOf = (symbol: string) => String(directory.find(r => r.ticker === symbol)!.cik_str).padStart(10, "0");
/** A fixture report filed in the Dec 11–18 window. */
const target = (symbol: string, n: number, form = "10-Q", period = "2026-09-30"): PeriodicTarget => ({ cik: cikOf(symbol),
  accession: cikOf(symbol) + "-26-" + String(900000 + n), filed: "2026-12-15", accepted: "2026-12-15T21:00:00.000Z", form, period });
type Balance = "tied" | "failed" | "missing";
const review = (t: PeriodicTarget, balance: Balance) => ({ ...t, digest: "d".repeat(64), evidence: balance === "missing" ? 0 : 2,
  tags: balance === "missing" ? [] : ["Assets", "LiabilitiesAndStockholdersEquity"], balance });
const week = (changes: { symbol: string; reports: { target: PeriodicTarget; balance: Balance }[] }[]) => Activity.parse({
  schema: 2, previous: "2026-12-11", session: "2026-12-18", sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64),
  expected, checked: expected, interrupted: false, failures: [],
  changes: changes.map(({ symbol, reports }) => ({ symbol, deferred: none, queue: [], events: none,
    reports: reports.map(r => ({ target: r.target, review: review(r.target, r.balance) })),
    periodic: { count: reports.length, example: reports[0].target.accession } })),
}).changes;
const empty = PendingFilings.parse({ schema: 1, asOf: "2026-12-11", issuers: [], releases: [] });
const members = manifest.entries.length;
/** The saved statements, as each issuer's coverage gives them: every one covering Sep 30 2026. */
const covering = (period = "2026-09-30") => ({ gates: {}, statements: () => ({ covers: { form: "10-Q", accession: "x", period } }) });
const row = { ticker: "STE", price: 1, value: 2, method: "DCF", gap: 1 };
const sources = { company: () => "{}\n", row: () => row, riskFree: () => ({ value: 0.05, asOf: "2026-12-11", source: "x", url: "https://x.test" }) };

describe("a member's own periodic report the model does not read", () => {
  const cases: [string, Parameters<typeof week>[0][number]["reports"], string][] = [
    ["an amended 10-K", [{ target: target("STE", 1, "10-K/A", "2026-03-31"), balance: "tied" }], "form"],
    ["an amended 10-Q", [{ target: target("STE", 2, "10-Q/A"), balance: "tied" }], "form"],
    ["a transition report", [{ target: target("STE", 3, "10-KT"), balance: "tied" }], "form"],
    ["a 10-Q whose balance sheet does not tie", [{ target: target("STE", 4), balance: "failed" }], "tie"],
    ["a 10-Q without both totals", [{ target: target("STE", 5), balance: "missing" }], "tie"],
    ["two reports in one week", [{ target: target("STE", 6), balance: "tied" }, { target: target("STE", 7, "10-K", "2026-06-30"), balance: "tied" }], "multiple"],
  ];
  for (const [name, reports, subject] of cases) it("contains and carries the member for " + name, () => {
    const { unmapped } = readableReports(week([{ symbol: "STE", reports }]));
    expect(unmapped.map(u => u.subject)).toEqual(reports.map(() => subject));
    const issues = unmapped.map(unmappedIssue);
    const decision = contain("2026-12-18", issues, empty, covering(), members);
    expect(decision.release).toEqual([]);
    expect(Object.keys(decision.checks)).toEqual(["STE"]);
    expect(decision.checks.STE.every(filingContainment)).toBe(true);
    // Carried from its last good release: on a81ec276 a tie or a second report contained the member with this week's quote.
    const reasons = filingCarries("2026-12-18", issues, empty, covering().statements);
    expect(Object.keys(reasons)).toEqual(["STE"]);
    const carry = nextCarry("2026-12-18", reasons, empty, sources).STE;
    expect(carry.from?.asOf).toBe("2026-12-11");
    expect(newlyCarried({ STE: carry }, "2026-12-18")).toEqual(["STE"]);
  });

  it("names an amended or transition report as such, and the register accepts only that pairing", () => {
    const report = target("STE", 1, "10-K/A", "2026-03-31");
    expect(containmentText({ kind: "report", since: "2026-12-18", subject: "form", report })).toBe("The 10-K/A for the period ended " +
      "Mar 31, 2026, filed Dec 15, 2026 (SEC " + report.accession + ") is an amended or transition report, which the model does not " +
      "read automatically. It is not read into the statements.");
    expect(Check.safeParse({ kind: "report", since: "2026-12-18", subject: "form", report }).success).toBe(true);
    expect(Check.safeParse({ kind: "report", since: "2026-12-18", subject: "form", report: target("STE", 2) }).success).toBe(false);
    expect(Check.safeParse({ kind: "report", since: "2026-12-18", subject: "tie", report }).success).toBe(false);
  });

  it("keeps an amended report contained until a report for a later period is read", () => {
    const report = target("STE", 1, "10-Q/A");
    const first = contain("2026-12-18", readableReports(week([{ symbol: "STE", reports: [{ target: report, balance: "tied" }] }])).unmapped
      .map(unmappedIssue), empty, covering(), members);
    const register = PendingFilings.parse({ schema: 1, asOf: "2026-12-18", releases: [],
      issuers: [{ ticker: "STE", held: { asOf: "2026-12-11", price: 1, value: 2, method: "DCF", gap: 1 }, events: [], checks: first.checks.STE }] });
    // Statements still covering the amended period keep it; a later 10-Q read releases it.
    expect(contain("2026-12-24", [], register, covering("2026-09-30"), members).checks.STE).toEqual(first.checks.STE);
    expect(contain("2026-12-24", [], register, covering("2026-12-31"), members).checks).toEqual({});
  });
});

describe("what still holds the release", () => {
  it("holds it for HCA, which the public receipt values directly (the deliberate exception)", () => {
    expect(RECEIPT_ISSUERS).toEqual(["HCA"]);
    for (const [form, balance] of [["10-K/A", "tied"], ["10-Q", "failed"]] as const) {
      const { unmapped } = readableReports(week([{ symbol: "HCA", reports: [{ target: target("HCA", 1, form), balance }] }]));
      const issues = unmapped.map(unmappedIssue);
      expect(contain("2026-12-18", issues, empty, covering(), members).release).toHaveLength(1);
      expect(filingCarries("2026-12-18", issues, empty, covering().statements)).toEqual({});
    }
  });

  it("holds it when more than the containment limit are newly contained or carried together", () => {
    const symbols = manifest.entries.map(e => e.ticker).filter(t => !RECEIPT_ISSUERS.includes(t) && directory.some(r => r.ticker === t))
      .slice(0, CONTAINMENT_LIMIT.issuers + 1);
    const changes = week(symbols.map((symbol, i) => ({ symbol, reports: [{ target: target(symbol, i, "10-K/A", "2026-03-31"), balance: "tied" as const }] })));
    const issues = readableReports(changes).unmapped.map(unmappedIssue);
    const decision = contain("2026-12-18", issues, empty, covering(), members, Object.keys(filingCarries("2026-12-18", issues, empty, covering().statements)));
    expect(decision.release[0]).toMatch(new RegExp("^" + (CONTAINMENT_LIMIT.issuers + 1) + " issuers newly contained or carried in one run"));
    // At the limit it publishes.
    const within = issues.filter(i => i.ticker !== symbols.at(-1));
    expect(contain("2026-12-18", within, empty, covering(), members).release).toEqual([]);
  });
});
