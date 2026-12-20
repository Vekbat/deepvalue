// Review round 2, finding 7: a reviewed mapping rule (overrideGuards.ts pinnedPeriods) applies through one period. The
// stage leaves a pinned issuer's report for any other period unread (liveFilings.ts checkMapped), but on a81ec276 the
// proposal verifier did not check that on its own: a candidate that read a tied NVDA 10-Q past its reviewed period, with
// the accession in its saved statements, passed verifyReports and advanced proposalCoverage. Both now apply the rule.
import { describe, expect, it } from "vitest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { pastRule, pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { Activity } from "../../scripts/refresh/secActivity";
import type { PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { proposalCoverage, verifyCarriedEvidence, verifyReports } from "../../scripts/refresh/verifyProposal";

const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };
const cikOf = (symbol: string) => String(directory.find(r => r.ticker === symbol)!.cik_str).padStart(10, "0");
/** A fixture 10-Q filed in the Dec 11–18 window. */
const target = (symbol: string, n: number, period: string): PeriodicTarget =>
  ({ cik: cikOf(symbol), accession: cikOf(symbol) + "-26-" + String(900000 + n), filed: "2026-12-15", accepted: "2026-12-15T21:00:00.000Z",
    form: "10-Q", period });
const tied = (t: PeriodicTarget) => ({ ...t, digest: "d".repeat(64), evidence: 2, tags: ["Assets", "LiabilitiesAndStockholdersEquity"], balance: "tied" });
const activity = (reports: PeriodicTarget[]) => Activity.parse({
  schema: 2, previous: "2026-12-11", session: "2026-12-18", sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64),
  expected, checked: expected, interrupted: false, failures: [],
  changes: [{ symbol: "NVDA", deferred: none, queue: [], events: none, reports: reports.map(t => ({ target: t, review: tied(t) })),
    periodic: { count: reports.length, example: reports[0].accession } }],
});
const cites = (accessions: string[]) => (ticker: string) => ticker === "NVDA" ? new Set(accessions) : null;

describe("a pinned issuer's report past its reviewed mapping rule", () => {
  const [through, basis] = pinnedPeriods.NVDA;
  const past = target("NVDA", 1, "2026-11-29");
  const week = activity([past]);
  const reason = "NVDA 10-Q for 2026-11-29 runs past the reviewed mapping rule (" + basis + ", mapped through " + through + ")";

  it("is named by the rule the stage and the verifier share", () => {
    expect(pastRule("NVDA", past)).toBe(reason);
    expect(pastRule("NVDA", { form: "10-Q", period: through })).toBeNull();
    expect(pastRule("AAPL", past)).toBeNull();
  });

  it("is rejected by the verifier when the candidate reads it, though it ties and the statements cite it", () => {
    expect(() => verifyReports(week, [past], [], cites([past.accession]))).toThrow(reason + ", but the candidate reads it");
    expect(() => proposalCoverage({ activity: week, read: [past], candidate: () => null, published: () => null, session: "2026-12-18", tickers: [] }))
      .toThrow(reason + ", but the candidate reads it");
  });

  it("is accepted as the stage leaves it: not read, a mapping failure, the saved statements main's", () => {
    const failed = { ticker: "NVDA", subject: "mapping" as const, report: past };
    expect(verifyReports(week, [], [failed], cites([]))).toEqual([failed]);
    // Its period's own report is read as before.
    const own = target("NVDA", 2, through);
    expect(verifyReports(activity([own]), [own], [], cites([own.accession]))).toEqual([]);
  });
});

describe("the saved periods the stage records with its carries", () => {
  // A pinned issuer's saved period decides whether its mapping rule still applies (carried.ts carryReasons). On a81ec276
  // the verifier compared the stage's record of them with itself; it now reads them from the candidate's statements.
  const statements: Record<string, { source: { latestFiledPeriod?: string } }> = {
    NVDA: { source: { latestFiledPeriod: pinnedPeriods.NVDA[0] } }, AAPL: { source: { latestFiledPeriod: "2026-09-26" } }, NEW: { source: {} } };
  const company = (t: string) => statements[t] ?? null;
  const derived = { newly: [], issuers: [], contained: [] };
  const members = ["AAPL", "NEW", "NVDA"];

  it("must be the candidate's own", () => {
    expect(() => verifyCarriedEvidence({ periods: { NVDA: pinnedPeriods.NVDA[0], AAPL: "2026-09-26" }, ...derived }, members, company, derived)).not.toThrow();
    // A record that hides NVDA's newer statements behind its reviewed period, or leaves a member out, is rejected.
    statements.NVDA.source.latestFiledPeriod = "2027-01-25";
    expect(() => verifyCarriedEvidence({ periods: { NVDA: pinnedPeriods.NVDA[0], AAPL: "2026-09-26" }, ...derived }, members, company, derived))
      .toThrow("Carried issuers differ from the evidence");
    expect(() => verifyCarriedEvidence({ periods: { NVDA: "2027-01-25" }, ...derived }, members, company, derived)).toThrow();
    expect(() => verifyCarriedEvidence({ periods: { NVDA: "2027-01-25", AAPL: "2026-09-26" }, ...derived }, members, company, derived)).not.toThrow();
  });
});
