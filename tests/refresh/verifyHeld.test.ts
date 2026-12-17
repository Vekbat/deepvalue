// The proposal verifier's checks of a new register (round 3 review, item 5): held values are rebuilt from the release
// main serves, never from values the proposal supplies (a); every filing and release note leaving the register needs
// clearance on record (b); and only a plain earnings release is listed on the filed statements (c). The published
// register is mocked empty so the release main serves is this checkout's own models; every accession is a fixture.
import { describe, expect, it, vi } from "vitest";
import { digest } from "@/data/contentDigest";
import { screenRows } from "@/components/landing/screenData";
import { noteTitle, statementBasis } from "@/data/universe/filingHolds";
import type { CompanyFinancials } from "@/data/model";
import { readFileSync } from "node:fs";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { PendingFilings, pendingEvents, verifyRegister } from "../../scripts/refresh/pendingFilings";
import { reviewedEvents, type ReviewedEvent } from "../../scripts/refresh/reviewedEvents";
import type { EventTarget } from "../../scripts/refresh/submissionWindow";
import { carriedClearance, verifyCleared } from "../../scripts/refresh/transactionReview";
import { verifyHeld } from "../../scripts/refresh/verifyProposal";
import populated from "../fixtures/populated-register.json";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] } }));

const published: PendingFilings = { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] };
const saved = (ticker: string): CompanyFinancials => JSON.parse(readFileSync("src/data/demo/" + ticker + ".json", "utf8")).financials;
const cikOf = (symbol: string) => String(directory.find(r => r.ticker === symbol)!.cik_str).padStart(10, "0");
const filing = (symbol: string, n: number, change: Partial<EventTarget> = {}): EventTarget => ({
  cik: cikOf(symbol), accession: cikOf(symbol) + "-26-" + String(910000 + n), filed: "2026-12-15",
  accepted: "2026-12-15T20:00:00.000Z", form: "8-K", period: "2026-12-15", classification: "other", items: ["8.01"], ...change,
}) as EventTarget;
const decide = (symbol: string, event: EventTarget, disposition: ReviewedEvent[2]): ReviewedEvent => [symbol, event.accession,
  disposition, digest(event), [["https://www.sec.gov/Archives/edgar/data/" + Number(event.cik) + "/" + event.accession.replaceAll("-", "") + "/a.htm", "c".repeat(64)]]];

describe("held values come from the release main serves (a)", () => {
  it("rejects a new hold whose values differ from the published row, even when the proposal's own copy agrees", { timeout: 120_000 }, async () => {
    const apple = (await screenRows()).find(row => row.ticker === "AAPL")!;
    const event = filing("AAPL", 1);
    const candidate = (gap: number | null): PendingFilings => PendingFilings.parse({ schema: 1, asOf: "2026-12-18", releases: [],
      issuers: [{ ticker: "AAPL", events: [{ symbol: "AAPL", event }],
        held: { asOf: "2026-12-11", price: apple.price, value: apple.value, method: apple.method, gap } }] });
    await expect(verifyHeld(candidate(apple.gap), published, () => null)).resolves.toBeUndefined();
    // Regression: the verifier read the prior headlines from the proposal's evidence, so a 999 gap copied into both
    // passed. Read from the proposal, it still would; verifyHeld takes no headline from it.
    const forged = { ticker: "AAPL", price: apple.price, value: apple.value, method: apple.method, gap: 999 };
    expect(() => verifyRegister(candidate(999), published, [forged])).not.toThrow();
    await expect(verifyHeld(candidate(999), published, () => null)).rejects.toThrow(/AAPL held values differ from the prior release/);
    expect(verifyHeld.length).toBe(3);
  });
});

describe("every filing and note leaving the register is cleared (b)", () => {
  const prior = PendingFilings.parse(populated);
  const emptied: PendingFilings = { schema: 1, asOf: "2026-12-18", issuers: [], releases: prior.releases };
  const cleared = pendingEvents(prior).map(({ symbol, event }) => decide(symbol, event, "no-impact"));

  it("fails an empty register after a populated one without a reviewed decision for each filing", () => {
    // Regression: the register check alone accepted it, so a proposal could release every withheld issuer at once.
    expect(() => verifyRegister(emptied, prior, [])).not.toThrow();
    expect(() => verifyCleared(emptied, prior, () => null)).toThrow(/left the register without clearance: no reviewed decision on record/);
    // One filing short still fails: ITW waits on five.
    expect(() => verifyCleared(emptied, prior, () => null, [...reviewedEvents, ...cleared.slice(1)])).toThrow(/left the register/);
    verifyCleared(emptied, prior, () => null, [...reviewedEvents, ...cleared]);
    // A filing still listed needs nothing.
    verifyCleared({ ...prior, asOf: "2026-12-18" }, prior, () => null, []);
  });

  it("applies the carried-filing rule: the decision must match the filing and stand on its own", () => {
    const [{ symbol, event }] = pendingEvents(prior);
    expect(carriedClearance(symbol, event, "2026-12-18", [decide(symbol, event, "no-impact")])).toBeNull();
    expect(carriedClearance(symbol, event, "2026-12-18", [decide(symbol, { ...event, items: ["2.01"] }, "no-impact")]))
      .toBe("the reviewed decision no longer matches the filing");
    expect(carriedClearance(symbol, event, "2026-12-18", [decide(symbol, event, "withhold")]))
      .toBe("the decision has no transaction note for this accession");
    const results = pendingEvents(prior).find(row => row.event.classification === "results")!;
    expect(carriedClearance(results.symbol, results.event, "2026-12-18", [decide(results.symbol, results.event, "reconciled")]))
      .toMatch(/cannot clear a carried filing/);
  });

  // The issuer's own 10-Q or 10-K whose figures run to `period` (statementBasis `covers`): the only evidence of expiry.
  const dated = (period: string) => () => ({ covers: { form: "10-Q", accession: "0000000001-26-000001", period } });

  it("keeps a release note until a report for a period ending on or after it is saved", () => {
    // Both notes in the fixture are earnings releases filed Dec 10.
    const withoutNotes = { ...emptied, releases: [] };
    expect(() => verifyCleared(withoutNotes, prior, () => null, cleared)).toThrow(/release note removed before a periodic report reflects it/);
    expect(() => verifyCleared(withoutNotes, prior, () => ({ covers: null }), cleared)).toThrow(/release note removed/);
    // Regression (review of bd9f9a51): the Sep 30 10-Q, filed Dec 15, retired the Dec 10 notes under the release
    // exception (a period ending at most 100 days before it). A release's own period is not in its metadata: only a
    // report for a period ending on or after it is evidence.
    expect(() => verifyCleared(withoutNotes, prior, dated("2026-09-30"), cleared)).toThrow(/release note removed/);
    // Regression (audit I8): a report filed after the release for an older period retired the note.
    expect(() => verifyCleared(withoutNotes, prior, dated("2026-06-30"), cleared)).toThrow(/release note removed/);
    expect(() => verifyCleared(withoutNotes, prior, dated("2026-12-09"), cleared)).toThrow(/release note removed/);
    verifyCleared(withoutNotes, prior, dated("2026-12-10"), cleared);
    verifyCleared(withoutNotes, prior, dated("2026-12-31"), cleared);
  });

  it("lets a filing leave without a decision only once the saved statements cover a period ending on or after it (P3)", () => {
    // Every held filing in the fixture was filed Dec 9 or 10: a 10-K or 10-Q for a period ending Dec 31 covers each.
    verifyCleared(emptied, prior, dated("2026-12-31"), []);
    // A period ending before a filing covers none of it, however late the report was filed (a prior-year 10-K/A).
    expect(() => verifyCleared(emptied, prior, dated("2026-12-08"), []))
      .toThrow(/left the register without clearance: no reviewed decision on record, and the saved statements include no 10-Q or 10-K/);
    // Statements for one issuer clear only its own filings.
    expect(() => verifyCleared(emptied, prior, t => t === "ITW" ? dated("2026-12-31")() : null, [])).toThrow(/left the register/);
  });

  it("reads expiry from the issuer's saved statements, never from their last twelve months' date (review of bd9f9a51)", () => {
    // APD's saved statements as the proposal verifier reads them (statementBasis): its fiscal 2026 10-K dates them Sep 30
    // (or a later report, none of which ends on or after Dec 9 before February).
    const apd = structuredClone(saved("APD"));
    const leaving = { ...prior, asOf: "2026-12-18", issuers: prior.issuers.filter(i => i.ticker !== "APD") };
    const verify = (company: CompanyFinancials) => verifyCleared(leaving, prior, t => t === "APD" ? statementBasis(company) : null, []);
    expect(() => verify(apd)).toThrow(/APD .* left the register without clearance/);
    // Regression: the last twelve months moved to Dec 31 with no periodic report behind them released APD's Dec 9 hold.
    const moved = structuredClone(apd);
    moved.ltm.incomeStatement!.date = "2026-12-31";
    expect(statementBasis(moved).covers).toEqual(statementBasis(apd).covers);
    expect(() => verify(moved)).toThrow(/APD 0000002969-26-900101 left the register without clearance: no reviewed decision on record, and the saved statements include no 10-Q or 10-K for a period ending on or after 2026-12-09/);
    // APD's own 10-Q for the quarter ended Dec 31, with its figures, releases it.
    const quarter = structuredClone(moved);
    quarter.filings.push({ form: "10-Q", accession: "0000002969-27-000005", filed: "2027-02-05" });
    quarter.quarterly.incomeStatements.push({ ...quarter.quarterly.incomeStatements.at(-1)!, date: "2026-12-31",
      revenue: { value: 1, source: { kind: "reported", taxonomy: "us-gaap", tag: "Revenues", filing: quarter.filings.length - 1,
        start: "2026-10-01", end: "2026-12-31" } } });
    expect(statementBasis(quarter).covers).toEqual({ form: "10-Q", accession: "0000002969-27-000005", period: "2026-12-31" });
    verify(quarter);
    // The same 10-Q filed by another registrant (a subsidiary's, cited in APD's statements) releases nothing.
    const other = structuredClone(quarter);
    other.filings.at(-1)!.cik = "0000000001";
    expect(() => verify(other)).toThrow(/APD .* left the register without clearance/);
  });
});

describe("an entry the register keeps is the published entry exactly", () => {
  const prior = PendingFilings.parse(populated);
  const next = (change: (register: PendingFilings) => void) => {
    const register = PendingFilings.parse({ ...structuredClone(prior), asOf: "2026-12-18" });
    change(register);
    return PendingFilings.parse(register);
  };
  it("rejects a retained release or filing whose fields changed under the same accession", () => {
    verifyCleared(next(() => {}), prior, () => null, []);
    // Regression: Apple's release was matched by symbol and accession only, so moving its filing date back to before
    // the saved 10-Q passed and the release note silently disappeared from every page.
    const moved = next(r => Object.assign(r.releases.find(x => x.ticker === "AAPL")!.event,
      { filed: "2026-10-01", accepted: "2026-10-01T21:05:00.000Z", period: "2026-10-01" }));
    expect(() => verifyCleared(moved, prior, () => ({ covers: { form: "10-K", accession: "0000320193-26-000026", period: "2026-09-27" } }), []))
      .toThrow(/AAPL 0000320193-26-900112 changed while it stayed in the register/);
    // A carried filing likewise: a changed form, item or date is a different filing.
    const [{ ticker }] = pendingEvents(prior);
    for (const change of [{ items: ["8.01", "9.01"] }, { accepted: "2026-12-09T23:05:00.000Z" },
      { filed: "2026-12-01", accepted: "2026-12-01T21:05:00.000Z", period: "2026-12-01" }])
      expect(() => verifyCleared(next(r => Object.assign(r.issuers.find(i => i.ticker === ticker)!.events[0].event, change)), prior, () => null, []),
        JSON.stringify(change)).toThrow(new RegExp(ticker + " .* changed while it stayed in the register"));
  });
});

describe("a filing is listed on the filed statements only under the note its rule gives (c)", () => {
  const listed = (items: string[], classification: EventTarget["classification"] = "results") => ({ ...published, releases: [{ ticker: "AAPL", symbol: "AAPL",
    event: filing("AAPL", 2, { classification, items, filed: "2026-12-10", accepted: "2026-12-10T20:00:00.000Z", period: "2026-12-10" }) }] });
  it("titles only Item 2.02 with 7.01 and 9.01 at most as an earnings release, notes the residue and lists no tripwire", () => {
    // Decision D5: a release furnished under Item 7.01 too is still a release.
    for (const items of [["2.02"], ["2.02", "9.01"], ["2.02", "7.01", "9.01"], ["2.02", "7.01"]]) {
      expect(() => PendingFilings.parse(listed(items)), items.join()).not.toThrow();
      expect(noteTitle(listed(items).releases[0].event), items.join()).toBe("Earnings release");
    }
    // Regression: a release that also carried another item was listed, and worded, as a plain earnings release. Since
    // D6 it is listed as a filing no rule covers, under the generic note.
    for (const items of [["2.02", "8.01"], ["2.02", "5.02", "9.01"], ["2.02", "7.01", "8.01", "9.01"]]) {
      expect(() => PendingFilings.parse(listed(items)), items.join()).not.toThrow();
      expect(noteTitle(listed(items).releases[0].event), items.join()).toBe("SEC filing");
    }
    for (const [items, classification] of [[["2.01", "2.02"], "transaction"], [["2.02", "3.02"], "financing"], [["4.02"], "other"]] as const)
      expect(() => PendingFilings.parse(listed([...items], classification)), items.join()).toThrow(/is not a filing the rules publish with a note/);
  });
});
