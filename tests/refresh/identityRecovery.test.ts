// Review round 2, blocker 5: an issuer carried for its SEC identity has its submissions left unread. When the directory
// confirms it again, the next run read it only from main's release: SYY skipped in the Dec 18 release and read again on
// Dec 24 lost the Item 2.01 8-K it filed on Dec 16 (in the window from Dec 11, not from Dec 18), and a 10-Q it filed on
// Dec 14 fell before the window, unmapped, so it failed the whole window and held the release. The carry now records the
// release through which its submissions were last read (`observed`), the run that reads them again starts there, and
// the verifier requires exactly that. A report found then is this run's: read, or containing that issuer alone.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { filingCarries, nextCarry, verifyCarriedActivity } from "../../scripts/refresh/carried";
import { contain, unmappedIssue } from "../../scripts/refresh/containment";
import { massMismatch } from "../../scripts/refresh/secProbe";
import { mappingStart, readableReports } from "../../scripts/refresh/liveFilings";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";
import { Activity, inspectActivity, resumedWindows, windowComplete } from "../../scripts/refresh/secActivity";

vi.mock("server-only", () => ({}));

const cikOf = (symbol: string) => String(directory.find(r => r.ticker === symbol)!.cik_str).padStart(10, "0");
const syy = cikOf("SYY");
const identity = { kind: "identity" as const, symbol: "SYY", cik: syy, listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }],
  filing: { form: "8-K12B", accession: "0001104659-26-137625", filed: "2026-12-16" } };
/** SYY's filings while it was unread: a 10-Q on Dec 14 for a period after its saved statements, and an 8-K (Item 2.01) on Dec 16. */
const q = { accession: "0000096021-26-000071", filed: "2026-12-14", accepted: "2026-12-14T21:05:00.000Z", period: "2026-09-27" };
const k = { accession: "0000096021-26-000074", filed: "2026-12-16", accepted: "2026-12-16T21:10:00.000Z" };
const page = (cik: string) => Buffer.from(JSON.stringify({ cik, name: "x", filings: { files: [], recent: cik === syy ? {
  form: ["8-K", "10-Q", "4"], filingDate: [k.filed, q.filed, "2026-12-01"],
  acceptanceDateTime: [k.accepted, q.accepted, "2026-12-01T20:00:00.000Z"], reportDate: ["2026-12-16", q.period, "2026-11-28"],
  accessionNumber: [k.accession, q.accession, "0000096021-26-000060"], items: ["2.01,9.01", "", ""],
} : { form: ["4"], filingDate: ["2026-12-01"], acceptanceDateTime: ["2026-12-01T20:00:00.000Z"], reportDate: ["2026-11-28"],
  accessionNumber: [cik + "-26-000001"], items: [""] } } }));
/** Every pinned issuer's statements mapped through Jun 28 2026: SYY's 10-Q is a period after them. */
const periods = new Map(directory.map(r => [String(r.cik_str).padStart(10, "0"), "2026-06-28"]));
const dec11 = PendingFilings.parse({ schema: 1, asOf: "2026-12-11", issuers: [], releases: [] });
const row = { ticker: "SYY", price: 82.57, value: 84.12, method: "DCF", gap: 0.0188 };
const sources = { company: () => "{}\n", row: () => row, riskFree: () => ({ value: 0.0501, asOf: "2026-12-07", source: "x", url: "https://x.test" }) };

describe("an issuer read again after its identity carry", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") }); });
  afterEach(() => { vi.useRealTimers(); });

  // The Dec 18 release: SYY carried for its identity, its submissions last read through the Dec 11 release.
  const carries = nextCarry("2026-12-18", { SYY: [identity] }, dec11, sources);
  const dec18 = PendingFilings.parse({ schema: 1, asOf: "2026-12-18", releases: [],
    issuers: [{ ticker: "SYY", held: { asOf: "2026-12-11", price: row.price, value: row.value, method: row.method, gap: row.gap }, events: [],
      carry: carries.SYY }] });

  it("counts only newly unconfirmed issuers toward the directory limit", () => {
    const fresh = [...new Map(directory.filter(r => r.ticker !== "SYY").map(r => [r.cik_str, r.ticker])).values()].slice(0, 11);
    expect(massMismatch(["SYY", ...fresh.slice(0, 10)], dec18)).toBe(false);
    expect(massMismatch(["SYY", ...fresh], dec18)).toBe(true);
  });

  it("starts periodic mapping at the issuer's observed date only for a resumed window", () => {
    const activity = { previous: dec18.asOf, resumed: [{ symbol: "SYY", previous: dec11.asOf }] };
    expect(mappingStart(activity, "SYY")).toBe(dec11.asOf);
    expect(mappingStart(activity, "AAPL")).toBe(dec18.asOf);
  });

  it("records the release its submissions were last read through, and keeps it while the carry continues", () => {
    expect(carries.SYY.observed).toBe("2026-12-11");
    expect(nextCarry("2026-12-24", { SYY: [identity] }, dec18, sources).SYY.observed).toBe("2026-12-11");
    // Only an identity reason leaves the submissions unread.
    const override = { kind: "override" as const, basis: "b", through: "2026-09-30", period: "2026-12-27" };
    expect(nextCarry("2026-12-18", { SYY: [override] }, dec11, sources).SYY.observed).toBeUndefined();
    expect(() => PendingFilings.parse({ ...dec18, issuers: [{ ...dec18.issuers[0], carry: { ...carries.SYY, observed: undefined } }] })).toThrow();
  });

  it("reads it from there, so the 8-K and the 10-Q it filed while unread are this run's and the window is complete", async () => {
    const resume = resumedWindows(dec18, new Set());
    expect(resume).toEqual([{ cik: syy, symbol: "SYY", previous: "2026-12-11" }]);
    const window = await inspectActivity("2026-12-18", "2026-12-24", async (id) => page(id), undefined, periods, new Set(), new Set(), resume);
    expect(window.failures).toEqual([]);
    expect(windowComplete(window)).toBe(true);
    expect(window.resumed).toEqual([{ symbol: "SYY", previous: "2026-12-11" }]);
    const change = window.changes.find(c => c.symbol === "SYY")!;
    expect(change.queue.map(e => [e.accession, e.classification])).toEqual([[k.accession, "transaction"]]);
    expect(change.reports.map(r => r.target.accession)).toEqual([q.accession]);
    expect(() => Activity.parse(window)).not.toThrow();
    expect(() => verifyCarriedActivity({ identities: [], activity: window }, dec18)).not.toThrow();

    // a81ec276 read SYY from main's release alone: the 8-K was never seen, and the 10-Q failed the whole window.
    const before = await inspectActivity("2026-12-18", "2026-12-24", async (id) => page(id), undefined, periods, new Set(), new Set(), []);
    expect(before.failures).toEqual(["SYY"]);
    expect(windowComplete(before)).toBe(false);
    expect(() => verifyCarriedActivity({ identities: [], activity: before }, dec18)).toThrow(/read again differ/);
    // An activity that reads an issuer from an earlier release than its carry names, or one main never carried, is rejected.
    expect(() => verifyCarriedActivity({ identities: [], activity: { ...window, resumed: [{ symbol: "SYY", previous: "2026-12-04" }] } }, dec18))
      .toThrow(/read again differ/);
    expect(() => verifyCarriedActivity({ identities: [], activity: window }, dec11)).toThrow(/read again differ/);
    // A filing before the resumed start is still outside the window.
    expect(Activity.safeParse({ ...window, resumed: undefined }).success).toBe(false);
  }, 60_000);

  it("contains or carries that issuer alone for a report it cannot read", async () => {
    const window = await inspectActivity("2026-12-18", "2026-12-24", async (id) => page(id), undefined, periods, new Set(), new Set(),
      resumedWindows(dec18, new Set()));
    const changes = structuredClone(window.changes);
    changes.find(c => c.symbol === "SYY")!.reports[0].review = "invalid";
    const { unmapped } = readableReports(changes);
    expect(unmapped.map(u => [u.ticker, u.subject, u.report.accession])).toEqual([["SYY", "mapping", q.accession]]);
    const issues = unmapped.map(unmappedIssue);
    const decision = contain("2026-12-24", issues, dec18, { gates: {}, statements: () => null }, 503);
    expect(decision.release).toEqual([]);
    expect(Object.keys(decision.checks)).toEqual(["SYY"]);
    expect(Object.keys(filingCarries("2026-12-24", issues, dec18, () => null))).toEqual(["SYY"]);
  }, 60_000);

  it("still leaves an issuer whose identity is not confirmed unread, from the same release", () => {
    expect(resumedWindows(dec18, new Set([syy]))).toEqual([]);
  });
});
