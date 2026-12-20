// The coverage a hold, a note or an unread report's containment expires on, backed independently of the candidate
// (Astra 6.3 review of cc4e8ed3). The proposal verifier took each issuer's coverage from the candidate's own statements,
// so re-dating one figure in a saved 10-Q retired a hold no new report reflects. Now the candidate's coverage stands only
// where main's statements or a report read this week back it, and every figure's dates must be possible. AEP's saved
// statements are the committed ones; every appended filing, accession and date below is a fixture.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { coveringReport, filingReflected, statementBasis, type SavedStatements } from "@/data/universe/filingHolds";
import { backedCoverage, backedStatements, checkSourceDates } from "../../scripts/refresh/coverage";
import type { PeriodicTarget } from "../../scripts/refresh/submissionWindow";

const session = "2026-12-18";
const main = (): SavedStatements => JSON.parse(readFileSync("src/data/demo/AEP.json", "utf8")).financials;
type Figure = { source: { kind: string; filing: number; start: string; end: string } };
/** The latest quarter's income statement, whose revenue the review re-dated. */
const latest = (s: SavedStatements) => s.quarterly!.incomeStatements.at(-1) as { revenue: Figure };

describe("AEP's committed statements", () => {
  it("cite its Q3 10-Q, filed Oct 28, for revenue ending Sep 30, which is what they cover", () => {
    const saved = main();
    const revenue = latest(saved).revenue.source;
    expect(revenue).toMatchObject({ kind: "reported", filing: 9, end: "2026-09-30" });
    expect(saved.filings[9]).toEqual({ accession: "0000004904-26-000072", form: "10-Q", filed: "2026-10-28" });
    expect(coveringReport(saved)).toEqual({ form: "10-Q", accession: "0000004904-26-000072", period: "2026-09-30" });
    expect(() => checkSourceDates("AEP", saved, session)).not.toThrow();
    expect(backedCoverage("AEP", saved, saved, [], session)).toEqual({ covers: coveringReport(saved) });
  });
});

describe("a candidate's coverage, backed or not", () => {
  it("rejects a figure re-dated past its filing's filing date (the review's reproduction)", () => {
    const forged = main();
    latest(forged).revenue.source.end = "2026-12-15";
    // As the verifier composed it at cc4e8ed3, the candidate's own statements retired a Dec 15 hold.
    expect(statementBasis(forged).covers).toEqual({ form: "10-Q", accession: "0000004904-26-000072", period: "2026-12-15" });
    expect(filingReflected({ filed: "2026-12-15" } as never, statementBasis(forged))).toBe(true);
    expect(() => backedCoverage("AEP", forged, main(), [], session))
      .toThrow("AEP 10-Q 0000004904-26-000072 has a figure ending 2026-12-15, after the filing was filed (2026-10-28)");
  });

  it("rejects a figure ending after the session, or citing a filing the statements do not list", () => {
    const late = main();
    late.filings = [...late.filings, { accession: "0000004904-26-990001", form: "10-Q", filed: "2026-12-30" }];
    Object.assign(latest(late).revenue.source, { filing: late.filings.length - 1, end: "2026-12-21" });
    expect(() => backedCoverage("AEP", late, main(), [], session))
      .toThrow("AEP 10-Q 0000004904-26-990001 has a figure ending 2026-12-21, after this release's session (2026-12-18)");
    const unlisted = main();
    latest(unlisted).revenue.source.filing = 99;
    expect(() => backedCoverage("AEP", unlisted, main(), [], session)).toThrow("AEP cites filing 99, which its statements do not list");
  });

  // A 10-Q appended to the candidate, with revenue for a quarter ending Dec 12 read from it. Possible dates throughout.
  const appended = { accession: "0000004904-26-990002", form: "10-Q", filed: "2026-12-16", accepted: "2026-12-16T20:00:00.000Z" };
  const advanced = () => {
    const candidate = main();
    candidate.filings = [...candidate.filings, appended];
    Object.assign(latest(candidate).revenue.source, { filing: candidate.filings.length - 1, start: "2026-09-13", end: "2026-12-12" });
    Object.assign(latest(candidate), { date: "2026-12-12" });
    candidate.ltm.incomeStatement!.date = candidate.source!.latestFiledPeriod = "2026-12-12";
    return candidate;
  };
  const read: PeriodicTarget = { cik: "0000004904", accession: appended.accession, form: "10-Q", filed: appended.filed,
    accepted: appended.accepted, period: "2026-12-12" };

  it("rejects a quiet Deere revenue edit even when coverage is unchanged", () => {
    const old = JSON.parse(readFileSync("src/data/demo/DE.json", "utf8")).financials;
    const changed = structuredClone(old);
    changed.annual.incomeStatements[0].revenue.value += 1e6;
    expect(() => backedCoverage("DE", changed, old, [], session)).toThrow(/without a report/);
  });

  it("rejects a change to the filing basis without a read", () => {
    const candidate = advanced();
    expect(coveringReport(candidate)).toEqual({ form: "10-Q", accession: appended.accession, period: "2026-12-12" });
    expect(() => backedCoverage("AEP", candidate, main(), [], session)).toThrow("without a report");
    // An issuer main saves no statements for has no coverage until a report read this week gives it some.
    expect(() => backedCoverage("AEP", candidate, null, [], session)).toThrow("without a report");
    // Re-dating the filing too, so every date is possible, backs nothing either.
    const redated = main();
    redated.filings = redated.filings.map((f, i) => i === 9 ? { ...f, filed: "2026-12-16" } : f);
    latest(redated).revenue.source.end = "2026-12-15";
    Object.assign(latest(redated), { date: "2026-12-15" });
    expect(() => checkSourceDates("AEP", redated, session)).not.toThrow();
    expect(() => backedCoverage("AEP", redated, main(), [], session)).toThrow("without a report");
  });

  it("advances to a report read this week only when the statements cite it as the SEC lists it", () => {
    const candidate = advanced();
    const covers = { form: "10-Q", accession: appended.accession, period: "2026-12-12" };
    expect(backedCoverage("AEP", candidate, main(), [read], session)).toEqual({ covers });
    expect(backedCoverage("AEP", candidate, null, [read], session)).toEqual({ covers });
    // Any field the SEC lists differently, another issuer's report, or a period ending before the figures, backs nothing.
    for (const differs of [{ filed: "2026-12-17", accepted: "2026-12-17T20:00:00.000Z" }, { form: "10-K" },
      { accepted: "2026-12-16T21:00:00.000Z" }, { period: "2026-12-11" }, { cik: "0000000001" }, { accession: "0000004904-26-990003" }])
      expect(() => backedCoverage("AEP", candidate, main(), [{ ...read, ...differs }], session)).toThrow("AEP");
    // Nor does a citation that leaves out when the report was accepted.
    const unaccepted = advanced();
    unaccepted.filings = unaccepted.filings.map((f) => f.accession === appended.accession ? { accession: f.accession, form: f.form, filed: f.filed } : f);
    expect(() => backedCoverage("AEP", unaccepted, main(), [read], session)).toThrow("AEP");
  });

  it("rejects a quiet rollback of the published filing basis", () => {
    const saved = main();
    expect(() => backedCoverage("AEP", saved, advanced(), [], session)).toThrow("without a report");
  });

  it("is computed once per issuer, from the candidate, main and the week's reads", () => {
    let calls = 0;
    const coverage = backedStatements({ candidate: (t) => { calls++; return t === "AEP" ? advanced() : null; },
      published: (t) => t === "AEP" ? main() : null, read: (t) => t === "AEP" ? [read] : [], session });
    expect(coverage("AEP")).toEqual({ covers: { form: "10-Q", accession: appended.accession, period: "2026-12-12" } });
    expect(coverage("AEP")).toBe(coverage("AEP"));
    expect(coverage("XYZ")).toBeNull();
    expect(calls).toBe(2);
  });
});
