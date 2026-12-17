// Plan P4: a newly filed 10-Q or 10-K that does not tie, cannot be read, or arrives with a second report in the same
// week is not read into the issuer's statements; the issuer is contained instead of the whole release holding. An
// amended periodic report still holds the release (owner decision D1). The proposal verifier accounts for every report
// in the window: read and tied, or contained.
import { describe, expect, it } from "vitest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { readableReports } from "../../scripts/refresh/liveFilings";
import { ReviewHold } from "../../scripts/refresh/holds";
import { Activity } from "../../scripts/refresh/secActivity";
import type { PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { unmappedIssue } from "../../scripts/refresh/containment";
import { verifyReports } from "../../scripts/refresh/verifyProposal";

const expected = new Set(directory.map((r) => r.cik_str)).size;
const none = { count: 0, example: null };
const cikOf = (symbol: string) => String(directory.find((r) => r.ticker === symbol)!.cik_str).padStart(10, "0");
const target = (symbol: string, n: number, form = "10-Q", accepted = "2026-12-15T21:00:00.000Z"): PeriodicTarget =>
  ({ cik: cikOf(symbol), accession: cikOf(symbol) + "-26-" + String(900000 + n), filed: "2026-12-15", accepted, form, period: "2026-09-30" });
type Balance = "tied" | "failed" | "missing" | "exception" | "invalid";
const review = (t: PeriodicTarget, balance: Balance) => balance === "invalid" ? "invalid" as const : {
  ...t, digest: "d".repeat(64), evidence: ["tied", "failed"].includes(balance) ? 2 : 0,
  tags: ["tied", "failed"].includes(balance) ? ["Assets", "LiabilitiesAndStockholdersEquity"] : [], balance };
const week = (changes: { symbol: string; reports: { target: PeriodicTarget; balance: Balance }[] }[]) => Activity.parse({
  schema: 2, previous: "2026-12-11", session: "2026-12-18", sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64),
  expected, checked: expected, interrupted: false, failures: [],
  changes: changes.map(({ symbol, reports }) => ({ symbol, deferred: none, queue: [], events: none,
    reports: reports.map((r) => ({ target: r.target, review: review(r.target, r.balance) })),
    periodic: { count: reports.length, example: reports[0].target.accession } })),
}).changes;

describe("this week's periodic reports", () => {
  it("reads a tied report and contains the issuer of each one it cannot read", () => {
    const ste = target("STE", 1), itw = target("ITW", 2), jpm = target("JPM", 3), apd = target("APD", 4), mmm = target("MMM", 5);
    const first = target("DIS", 6, "10-K", "2026-12-14T21:00:00.000Z"), second = target("DIS", 7, "10-Q");
    const { reports, unmapped, reviewed } = readableReports(week([
      { symbol: "STE", reports: [{ target: ste, balance: "tied" }] },
      { symbol: "ITW", reports: [{ target: itw, balance: "failed" }] },
      { symbol: "JPM", reports: [{ target: jpm, balance: "missing" }] },
      { symbol: "APD", reports: [{ target: apd, balance: "exception" }] },
      { symbol: "MMM", reports: [{ target: mmm, balance: "invalid" }] },
      { symbol: "DIS", reports: [{ target: first, balance: "tied" }, { target: second, balance: "tied" }] },
    ]));
    expect(reports.map((r) => r.symbol)).toEqual(["STE"]);
    expect(unmapped).toEqual([
      { ticker: "ITW", subject: "tie", report: itw },
      { ticker: "JPM", subject: "tie", report: jpm },
      { ticker: "APD", subject: "mapping", report: apd },
      { ticker: "MMM", subject: "mapping", report: mmm },
      // Two reports in one week: the later is cited, and neither is read.
      { ticker: "DIS", subject: "multiple", report: second },
    ]);
    expect(unmapped.map(unmappedIssue).every((i) => i.containment?.kind === "report")).toBe(true);
    expect(reviewed).toHaveLength(7);

    // The verifier: every report is read and tied, or its issuer is contained for one of this window's reports.
    const filings = [ste];
    expect(() => verifyReports(reviewed, filings, unmapped, 7)).not.toThrow();
    expect(() => verifyReports(reviewed, filings, unmapped, 8)).toThrow("Periodic reports differ from the window");
    expect(() => verifyReports(reviewed, filings, unmapped.filter((u) => u.ticker !== "ITW"), 7))
      .toThrow("ITW " + itw.accession + " was neither read nor contained");
    // A report read into the statements that did not tie.
    expect(() => verifyReports(reviewed, [ste, itw], unmapped, 7)).toThrow("read without tying");
    // Contained for a report that is not in this window.
    expect(() => verifyReports(reviewed, filings, [...unmapped, { ticker: "MSFT", subject: "tie", report: target("MSFT", 9) }], 7))
      .toThrow("MSFT contained for a report not in this window");
    // Read, but also contained.
    expect(() => verifyReports(reviewed, filings, [...unmapped, { ticker: "STE", subject: "tie", report: ste }], 7))
      .toThrow("STE " + ste.accession + " read without tying");
  });

  it("still holds the whole release for an amended periodic report", () => {
    for (const form of ["10-Q/A", "10-K/A"])
      expect(() => readableReports(week([{ symbol: "STE", reports: [{ target: target("STE", 1, form), balance: "tied" }] }])))
        .toThrow(ReviewHold);
  });

  it("holds the release for a report the receipt issuer or an outside peer files that cannot be read", () => {
    const { unmapped } = readableReports(week([{ symbol: "HCA", reports: [{ target: target("HCA", 1), balance: "failed" }] }]));
    expect(unmapped.map(unmappedIssue).map((i) => i.containment)).toEqual([null]);
  });
});
