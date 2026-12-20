// One company's questionable share split carries that company; it never holds the whole release (owner policy, Dec 20
// 2026). The Dec 18 2026 weekly run (50615327425) proposed codex/market-2026-12-18-10d441c26a38e30d, whose publish step
// threw at coverage.ts backedCoverage: "IP changed its filing basis or figures without a report read this week". Yahoo
// had begun listing a 1118-for-1000 International Paper split effective Dec 7, before the Dec 11 release, which had priced
// IP without it. The collector restated IP's share count for it (529,602,540 to 592,095,639.72). The verifier replayed only
// splits after Dec 11, and the evidence did not even carry IP's history, so it found IP's statements changed with no report
// read. IP's closes show no step at Dec 7, and IP's Dec 11 8-K (items 2.01, 2.06, 5.02, 7.01) points to a distribution:
// the listing is a price adjustment, not a share split.
//
// Everything here is frozen: IP's company file as the Dec 11 release published it (tests/fixtures/dec11/IP.json), an
// outside peer's statements from the rehearsal fixture, and synthetic daily histories. No committed weekly data is read.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { GET as peerApi } from "@/app/api/peer/[ticker]/route";
import * as demo from "@/data/providers/demo";
import { sha, digest } from "@/data/contentDigest";
import type { CompanyFinancials } from "@/data/model";
import type { SavedPeers } from "@/data/providers/demo";
import { sessions } from "@/data/reference/exchangeCalendar";
import { carryReasonText, containmentText, holdEnds, holdNote, type FilingHold } from "@/data/universe/filingHolds";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { dec11Snapshot } from "../fixtures/dec11";
import { peerEntryAt, repricePeers } from "../../scripts/capture-peers";
import { applyMarketSplits } from "../../scripts/universe/prices";
import { outsideSeed } from "../../scripts/universe/peer-multiples";
import { savedSplits } from "../../scripts/universe/refreshLib";
import { betaHistoryRequest } from "../../scripts/universe/betas";
import { CarriedStore, carryReasons, filingCarries, nextCarry, nextStore, newlyCarried, verifyCarried } from "../../scripts/refresh/carried";
import { contain, verifyContainment } from "../../scripts/refresh/containment";
import { backedCoverage } from "../../scripts/refresh/coverage";
import { applyReports } from "../../scripts/refresh/liveFilings";
import { calculateSecurities } from "../../scripts/refresh/construct";
import { minorityFixture } from "../../scripts/refresh/minoritiesFixture";
import { marketProof, priorClose, type Issue } from "../../scripts/refresh/liveStage";
import { pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { MARKET_ADJUSTMENT, marketQuote, type MarketHistory, usMarketSecurity } from "../../scripts/refresh/marketData";
import { carriedReview, type Check, HeldSplit, nextRegister, PendingFilings, SHARE_SPLIT } from "../../scripts/refresh/pendingFilings";
import { registerLines } from "../../scripts/refresh/registerNote.mjs";
import { Activity } from "../../scripts/refresh/secActivity";
import { SecProbeReport } from "../../scripts/refresh/secProbe";
import {
  heldDue, regularSplit, type Release, ReviewedSplit, reviewAgainst, reviewHistory, reviewSplits, splitIssue, splitsOnMain,
} from "../../scripts/refresh/splitReview";
import { verifyMarketProof, verifySplits } from "../../scripts/refresh/verifyProposal";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: { schema: 1, asOf: "2026-12-18", issuers: [], releases: [] } }));
vi.mock("../../scripts/refresh/reviewedSplits.json", () => ({ default: { description: "Test decisions", reviews: [
  { ticker: "TEST", date: "2026-12-07", numerator: 21, denominator: 20, decision: "ignore", reviewed: "2026-12-12",
    basis: "Fixture review of a distribution adjustment." },
] } }));
// Restrict the universe only. Exercise the actual collector, pricing, evidence builder and verifier.
vi.mock("../../scripts/capture-peers", async importOriginal => ({
  ...await importOriginal<typeof import("../../scripts/capture-peers")>(),
  requiredOutsidePeers: () => ["AAL"],
}));

const previous = "2026-12-11", session = "2026-12-18", next = "2026-12-24";
const none = () => null;
const levels = { gates: {}, statements: none };
const empty = (asOf: string) => PendingFilings.parse({ schema: 1, asOf, issuers: [], releases: [] });
const prior = empty(previous);
const json = (value: unknown) => JSON.parse(JSON.stringify(value));

/** A daily history from Nov 2 2026 through `through`, every session a bar at `close(date)`, listing `splits`. */
function history(ticker: string, through: string, close: (date: string) => number, splits: MarketHistory["splits"]): MarketHistory {
  const first = "2026-11-02";
  return {
    symbol: usMarketSecurity(ticker).symbol, currency: "USD", provider: "fixture", firstSession: first,
    exchangeTimezone: "America/New_York", adjustment: MARKET_ADJUSTMENT, splits,
    bars: sessions(first, through).map(date => {
      const c = close(date);
      return { date, open: c, high: c, low: c, close: c, adjustedClose: c };
    }),
  };
}
const shares = (f: CompanyFinancials) => f.ltm.balanceSheet!.sharesOutstanding!.value;

// International Paper, as the Dec 11 release published it, and the split Yahoo listed for it on Dec 18.
const IP = dec11Snapshot("IP");
const LISTED = { date: "2026-12-07", numerator: 1118, denominator: 1000 };
/** IP's closes: no step at Dec 7 (Dec 4 closed at 32.73, Dec 7 at 32.05), 30.31 on Dec 11, 29.15 on Dec 18. */
const ipClose = (date: string) => date < "2026-12-07" ? 32.73 : date < "2026-12-11" ? 32.05 : date === "2026-12-11" ? 30.31 : 29.15;
const ipHistory = history("IP", session, ipClose, [LISTED]);
/** Main's release with IP alone: its company file, no outside peers. */
const mainIP: Release = { company: t => t === "IP" ? IP.financials : null, outside: {}, peers: {} };
const HELD = HeldSplit.parse({ ...LISTED, reportedAfter: previous, irregular: true });
const CHECK: Check = { kind: "check", subject: SHARE_SPLIT, split: HELD, since: session };

describe("which listed splits are regular share splits", () => {
  it("keeps n-for-1 and 1-for-n up to 100 and ratios of small terms, and holds the rest for review", () => {
    for (const [n, d] of [[2, 1], [3, 2], [1, 10], [8, 1], [50, 1], [1, 100], [5, 4], [2, 3], [4, 2], [3000, 1000]])
      expect(regularSplit({ numerator: n, denominator: d }), n + "-for-" + d).toBe(true);
    // A spin-off or distribution adjustment, a 5% stock dividend, an extreme ratio, and no change at all.
    for (const [n, d] of [[1118, 1000], [21, 20], [101, 1], [1, 101], [11, 3], [1, 1], [0, 1], [1.5, 1]])
      expect(regularSplit({ numerator: n, denominator: d }), n + "-for-" + d).toBe(false);
  });
  it("requires review on or after the effective date", () => {
    expect(() => ReviewedSplit.parse({ ticker: "IP", ...LISTED, decision: "apply", reviewed: "2026-12-06", basis: "x".repeat(20) })).toThrow();
  });
});

describe("International Paper's 1118-for-1000 split, first listed after the Dec 11 release", () => {
  it("reproduces the Dec 18 failure: the collector restated IP, the verifier saw no split, and coverage held the release", () => {
    // construct.ts before this change: every listed split due on the statements.
    const candidate = structuredClone(IP);
    expect(applyMarketSplits(candidate, ipHistory.splits, session)).toEqual([LISTED]);
    expect(shares(IP.financials)).toBe(529_602_540);
    expect(shares(candidate.financials)).toBeCloseTo(592_095_639.72, 2);
    // verifyProposal.ts before this change: main restated only for splits after main's release, here none.
    const main = structuredClone(IP);
    applyMarketSplits(main, ipHistory.splits.filter(s => s.date > previous), session);
    expect(() => backedCoverage("IP", candidate.financials, main.financials, [], session))
      .toThrow("IP changed its filing basis or figures without a report read this week");
  });

  it("holds the split, keeps main's statements byte for byte and carries IP, saying why", async () => {
    const review = reviewAgainst("IP", ipHistory.splits, previous, mainIP);
    expect(review).toEqual({ confirmed: [], held: [HELD] });
    expect(heldDue(IP.financials, review.held, session)).toEqual([HELD]);
    // The stage restates only the confirmed splits: IP's statements stay main's, so coverage holds without a report.
    const candidate = structuredClone(IP);
    expect(applyMarketSplits(candidate, review.confirmed, session)).toEqual([]);
    expect(JSON.stringify(candidate.financials)).toBe(JSON.stringify(IP.financials));
    expect(backedCoverage("IP", candidate.financials, IP.financials, [], session)?.covers).toBeTruthy();
    // The prior close still matches: the source did not adjust IP's closes for the listing.
    expect(() => priorClose(ipHistory, previous, IP.quote!.price, review.confirmed)).not.toThrow();
    expect(() => priorClose(ipHistory, previous, 33.89, review.confirmed)).toThrow("IP prior close mismatch");

    const issue = splitIssue("IP", HELD, prior);
    expect(issue).toEqual({ ticker: "IP", text: "IP 1118-for-1000 share split effective 2026-12-07 held (reported after the " +
      "2026-12-11 release, irregular ratio)", containment: { kind: "check", subject: SHARE_SPLIT, split: HELD } });
    // A containment of IP's own filing data, so the member is carried, and it counts once toward the containment limit.
    expect(filingCarries(session, [issue], prior, none)).toEqual({ IP: [{ kind: "contained", check: CHECK }] });
    const decision = contain(session, [issue], prior, levels, 503, ["IP"]);
    expect(decision).toMatchObject({ checks: { IP: [CHECK] }, newly: ["IP"], release: [] });

    const reason = { kind: "contained" as const, check: CHECK };
    const text = "The price source reported a 1118-for-1000 share split effective Dec 7, 2026 only after the Dec 11, 2026 " +
      "release, and its ratio is not a regular share split (it may be a spin-off or distribution adjustment). Share counts and " +
      "per-share figures are not restated for it until it is reviewed.";
    expect(carryReasonText(reason)).toBe(text);
    expect(containmentText(CHECK)).toBe(text);
    const { register } = await week(session, [issue], prior);
    const hold = register.issuers[0] as unknown as FilingHold;
    expect(hold).toMatchObject({ ticker: "IP", checks: [CHECK], carry: { since: session, reasons: [reason] } });
    expect(holdNote(hold, session)).toBe("Not updated this week: " + text + " Values are as of Dec 11, 2026.");
    const pending = { ...hold, events: [{ event: { form: "8-K", filed: "2026-12-11" } },
      { event: { form: "SCHEDULE 13D", filed: "2026-12-14" } }] } as FilingHold;
    expect(holdNote(pending, session)).toContain("8-K filed Dec 11, 2026 and SCHEDULE 13D filed Dec 14, 2026");
    expect(holdEnds(hold)).toBe("a reviewer records a decision on the share split, or a 10-Q or 10-K for a period ending on or " +
      "after Dec 7, 2026 is read into the statements");
    expect(registerLines(register).join("\n")).toContain("model review: check filing:shareSplit · 1118-for-1000 split effective " +
      "2026-12-07 (reported after the 2026-12-11 release, irregular ratio), or a reviewed decision in scripts/refresh/reviewedSplits.json");
  });

  it("is decided again by the verifier, from the evidence's history and main's checkout", () => {
    const input = { histories: { IP: ipHistory }, previous, session, prior, release: mainIP, members: ["IP"],
      candidate: (t: string) => t === "IP" ? IP.financials : null, peers: () => ({}) };
    const check = verifySplits(input);
    expect(check.issues).toEqual([splitIssue("IP", HELD, prior)]);
    expect(check.confirmed("IP")).toEqual([]);
    expect(check.held("IP")).toEqual([HELD]);
    // The candidate the Dec 18 collector built, restated for the held split, is rejected outright.
    const restated = structuredClone(IP);
    applyMarketSplits(restated, [LISTED], session);
    const candidate = (t: string) => t === "IP" ? restated.financials : null;
    expect(() => verifySplits({ ...input, candidate })).toThrow("IP is restated for the 1118-for-1000 share split effective " +
      "2026-12-07, which this run cannot confirm");
    // So it is when the evidence leaves IP's history out, as the Dec 18 evidence did.
    expect(() => verifySplits({ ...input, histories: {}, candidate })).toThrow("IP missing market history");
  });

  it("rejects a release that carries or contains IP without the held split, or drops it", async () => {
    const issue = splitIssue("IP", HELD, prior);
    const { register, contained, store, sources } = await week(session, [issue], prior);
    const input = { session, register, prior, sec: probe(session, previous), periods: PINNED, contained, store, priorStore: store0(previous), sources };
    expect(verifyCarried(input).newly).toEqual(["IP"]);
    expect(verifyContainment(register, prior, [issue], levels, 503, ["IP"]).checks).toEqual({ IP: [CHECK] });
    // Carried and contained without the cause: the verifier, which derives no held split, rejects both.
    expect(() => verifyCarried({ ...input, contained: {} }))
      .toThrow("IP is carried without an identity, mapping rule or filing containment condition this run");
    expect(() => verifyContainment(register, prior, [], levels, 503, ["IP"]))
      .toThrow("IP is contained without a failure this run or a carried check that still applies");
    // Held but published as updated: no carry, no containment.
    const quiet = (await week(session, [], prior)).register;
    expect(() => verifyContainment(quiet, prior, [issue], levels, 503, [])).toThrow(/IP/);
    expect(() => verifyCarried({ ...input, register: quiet })).toThrow("IP contained/check/filing:shareSplit/2026-12-07 this run but is not carried");
  });

  it("keeps the release it was first reported after, and ends on a reviewed decision or statements on the new basis", async () => {
    const first = await week(session, [splitIssue("IP", HELD, prior)], prior);
    // A week later the Dec 7 split predates the Dec 18 release too, which main published without it, still not reflected.
    const later = history("IP", next, d => d <= session ? ipClose(d) : 29.5, [LISTED]);
    const review = reviewAgainst("IP", later.splits, session, mainIP);
    expect(review.held).toEqual([{ ...HELD, reportedAfter: session }]);
    const issue = splitIssue("IP", review.held[0], first.register);
    expect(issue.containment).toEqual({ kind: "check", subject: SHARE_SPLIT, split: HELD });
    const kept = contain(next, [issue], first.register, levels, 503);
    expect(kept).toMatchObject({ checks: { IP: [CHECK] }, newly: [], release: [] });
    // Never before held, a regular split reported late keeps only that: once held it is not late again by itself.
    expect(splitIssue("IP", { ...HELD, irregular: false, reportedAfter: session }, empty(session)).text).toMatch(/reported after the 2026-12-18 release\)$/);

    // A reviewer's decision: `ignore` drops the split, `apply` restates the statements for it.
    const decide = (decision: "apply" | "ignore") => [ReviewedSplit.parse({ ticker: "IP", ...LISTED, decision, reviewed: "2026-12-21",
      basis: "IP's Dec 11 8-K reports a distribution, not a share split; its share count is unchanged." })];
    expect(reviewSplits("IP", later.splits, session, [], decide("ignore"))).toEqual({ confirmed: [], held: [] });
    expect(reviewSplits("IP", later.splits, session, [], decide("apply"))).toEqual({ confirmed: [LISTED], held: [] });
    // A listing disappearing is not a reviewed decision. Both independent checks reject the dropped hold.
    const missing = verifySplits({ histories: { IP: history("IP", next, ipClose, []) }, previous: session, session: next,
      prior: first.register, release: mainIP, members: ["IP"], candidate: () => IP.financials, peers: () => ({}) });
    expect(missing.issues).toEqual([issue]);
    expect(contain(next, [], first.register, levels, 503).checks).toEqual({ IP: [CHECK] });
    expect(() => verifyContainment(empty(next), first.register, missing.issues, levels, 503)).toThrow(/IP/);
    expect(filingCarries(next, [], first.register, none)).toEqual(first.contained);
    expect(reviewAgainst("IP", [], session, { ...mainIP, prior: first.register }, decide("ignore")).held).toEqual([]);
    expect(reviewAgainst("IP", [], session, { ...mainIP, prior: first.register }, decide("apply")).confirmed).toEqual([LISTED]);
    const released = contain(next, [], first.register, { gates: {}, statements: () => ({
      covers: { accession: "0000000000-27-000001", form: "10-K", period: LISTED.date },
    }) }, 503);
    expect(released.checks).toEqual({});
    expect(released.released).toEqual([{ ticker: "IP", check: CHECK, reason: "a reviewed decision settles the share split, or the " +
      "saved statements are no longer due to be restated for it" }]);
    // Statements on the new basis: a balance sheet after the split date is not due to be restated for it.
    const filed = structuredClone(IP.financials);
    filed.ltm.balanceSheet!.date = "2026-12-31";
    expect(heldDue(filed, review.held, "2027-02-26")).toEqual([]);
  });

  it("does not read a mapped report while the held split is still due on it", () => {
    const t = "IP", old = IP.financials, period = "2026-11-30";
    // A report for a period before the split, filed this week, mapped into the statements on the old share basis.
    const target = { cik: old.identity.cik, accession: old.identity.cik + "-26-990001", form: "10-Q", filed: "2026-12-16",
      accepted: "2026-12-16T20:00:00.000Z", period };
    const mapped = structuredClone(old);
    mapped.filings.push({ accession: target.accession, form: target.form, filed: target.filed, accepted: target.accepted } as never);
    const filing = mapped.filings.length - 1;
    // Its quarter's revenue, cited to it: the figures run to its period, so it covers the report.
    const quarter = structuredClone(mapped.quarterly!.incomeStatements.at(-1)!);
    quarter.date = period;
    quarter.revenue = { value: quarter.revenue!.value, source: { ...quarter.revenue!.source, filing, start: "2026-10-01", end: period } } as never;
    mapped.quarterly!.incomeStatements.push(quarter);
    mapped.ltm.incomeStatement!.date = period;
    mapped.ltm.balanceSheet!.date = period;
    mapped.source.latestFiledPeriod = period;
    const filed = [{ symbol: t, queue: [], reports: [{ target, balance: "tied" }] }] as unknown as Parameters<typeof applyReports>[0];
    const options = { splits: () => [], audit: () => new Map() };
    // Without a held split it passes every check of the report itself and reaches the reconciliation, which this synthetic
    // quarter does not satisfy (a reviewed exception would be needed): the held split is checked before that.
    const read = applyReports(filed, { [t]: structuredClone(mapped) }, [], [], { [t]: structuredClone(old) }, {}, session, options);
    expect(read).toEqual({ reports: [], unmapped: [{ ticker: t, subject: "mapping", report: target,
      reconciliation: { gate: "history", period } }] });
    const snapshots = { [t]: old };
    expect(applyReports(filed, { [t]: structuredClone(mapped) }, [], [], snapshots, {}, session,
      { ...options, held: (_, f) => heldDue(f, [HELD], session) })).toEqual({ reports: [], unmapped: [{ ticker: t, subject: "mapping", report: target }] });
    expect(snapshots[t]).toBe(old);
  });
});

describe("a regular split after the release", () => {
  const SPLIT = { date: "2026-12-15", numerator: 2, denominator: 1 };
  // Normalized by the source: the closes before the split are on the new basis.
  const h = history("IP", session, d => d < "2026-12-15" ? 15.15 : 15.2, [SPLIT]);

  it("is still applied, by the stage and by the verifier alike", () => {
    const review = reviewAgainst("IP", h.splits, previous, mainIP);
    expect(review).toEqual({ confirmed: [SPLIT], held: [] });
    const candidate = structuredClone(IP);
    expect(applyMarketSplits(candidate, review.confirmed, session)).toEqual([SPLIT]);
    expect(shares(candidate.financials)).toBe(2 * shares(IP.financials));
    expect(() => priorClose(h, previous, 30.3, review.confirmed)).not.toThrow();
    const check = verifySplits({ histories: { IP: h }, previous, session, prior, release: mainIP, members: ["IP"],
      candidate: t => t === "IP" ? candidate.financials : null, peers: () => ({}) });
    expect(check.issues).toEqual([]);
    // The verifier restates main's statements for the confirmed split, which the candidate must equal (coverage).
    const onMain = structuredClone(IP);
    applyMarketSplits(onMain, check.confirmed("IP"), session);
    expect(JSON.stringify(onMain.financials)).toBe(JSON.stringify(candidate.financials));
    expect(() => backedCoverage("IP", candidate.financials, onMain.financials, [], session)).not.toThrow();
    // Published, it is main's next week, and confirmed again there: main reflects it, so it is not late.
    const published: Release = { ...mainIP, company: t => t === "IP" ? candidate.financials : null };
    expect(savedSplits(candidate.financials)).toEqual([SPLIT]);
    expect(reviewAgainst("IP", h.splits, session, published)).toEqual({ confirmed: [SPLIT], held: [] });
  });

  it("contains a new ratio that does not explain the prior close, leaving unrelated price checks strict", () => {
    const release = { ...mainIP, price: () => 45 };
    expect(reviewHistory("IP", h, previous, release).held[0].reason).toBe("unreconciled close");
    expect(() => reviewHistory("IP", { ...h, splits: [] }, previous, release)).toThrow("prior close mismatch");
  });

  it("is held when it was listed only after the release it predates", () => {
    const late = { ...SPLIT, date: "2026-12-08" };
    const review = reviewAgainst("IP", [late], previous, mainIP);
    const held = { ...late, reportedAfter: previous, irregular: false };
    expect(review).toEqual({ confirmed: [], held: [held] });
    expect(containmentText({ kind: "check", subject: SHARE_SPLIT, split: held, since: session })).toBe("The price source reported a " +
      "2-for-1 share split effective Dec 8, 2026 only after the Dec 11, 2026 release. Share counts and per-share figures are not " +
      "restated for it until it is reviewed.");
  });
});

describe("an outside peer with a late split", () => {
  const t = "AAL";
  const statements = (JSON.parse(readFileSync("tests/fixtures/refresh/outside-filings.json", "utf8")) as Record<string, CompanyFinancials>)[t];
  const LATE = { date: "2026-12-08", numerator: 2, denominator: 1 };
  const h = history(t, session, d => d <= previous ? 12.5 : 12.8, [LATE]);
  const quote = (at: string) => marketQuote(betaHistoryRequest(usMarketSecurity(t), at), history(t, at, d => d <= previous ? 12.5 : 12.8, [LATE]));
  /** Main's release with the peer priced at the Dec 11 close, restated for `splits`. */
  const main = (splits: typeof LATE[]): Release => {
    const financials = structuredClone(statements);
    applyMarketSplits({ financials, quote: null }, splits, previous);
    return { company: none, outside: { [t]: statements }, peers: { [t]: { figures: peerEntryAt(financials, 12.5), quote: quote(previous) } } as SavedPeers["peers"] };
  };

  it("retains the entire published peer and rejects either repricing", () => {
    expect(splitsOnMain(t, [LATE], previous, main([]))).toEqual([]);
    const review = reviewAgainst(t, h.splits, previous, main([]));
    const held = { ...LATE, reportedAfter: previous, irregular: false };
    expect(review).toEqual({ confirmed: [], held: [held] });
    expect(heldDue(statements, review.held, session)).toEqual([held]);
    const repriced = repricePeers({ [t]: statements }, { [t]: quote(session) }, { [t]: review.confirmed }, session, [t]);
    const before = repricePeers({ [t]: statements }, { [t]: quote(session) }, { [t]: h.splits }, session, [t]);
    expect(before.peers[t].figures.dilutedShares).toBeCloseTo(2 * repriced.peers[t].figures.dilutedShares!, 0);

    const input = { histories: { [t]: h }, previous, session, prior, release: main([]), members: [] as string[],
      candidate: (s: string) => s === t ? statements : null, peers: () => main([]).peers };
    expect(() => verifySplits({ ...input, histories: {} })).toThrow("AAL missing market history");
    expect(() => verifySplits({ ...input, peers: () => repriced.peers })).toThrow("held outside peer");
    const check = verifySplits(input);
    const issue: Issue = splitIssue(t, held, prior);
    expect(check.issues).toEqual([issue]);
    // An outside peer is contained, never carried, and counts toward the limit as newly contained.
    expect(filingCarries(session, [issue], prior, none)).toEqual({});
    const decision = contain(session, [issue], prior, levels, 503);
    expect(decision).toMatchObject({ newly: [t], release: [] });
    const register = PendingFilings.parse({ schema: 1, asOf: session, releases: [],
      issuers: [{ ticker: t, held: null, events: [], checks: decision.checks[t] }] });
    expect(verifyContainment(register, prior, [issue], levels, 503).newly).toEqual([t]);
    // Priced with the held split anyway (the collector before this change), the candidate is rejected.
    expect(() => verifySplits({ ...input, peers: () => before.peers })).toThrow("held outside peer");
  });

  it("returns the same dated hold through the peer API and seed", async () => {
    const entry = main([]).peers.AAL;
    const saved = vi.spyOn(demo, "savedPeer").mockResolvedValue(entry);
    vi.stubEnv("DATA_MODE", "demo");
    try {
      const response = await peerApi(new Request("http://localhost/api/peer/AAL"), { params: Promise.resolve({ ticker: t }) });
      const { peer } = await response.json();
      const seed = outsideSeed(t, entry, session);
      expect(peer).toMatchObject({ price: 12.5, priceAsOf: previous, carriedAsOf: previous, carried: seed.carried,
        dilutedShares: entry.figures.dilutedShares });
    } finally {
      saved.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("requires a unique basis, contains relisted ratios and bounds the subset search", () => {
    const revised = { ...LATE, numerator: 3, denominator: 2 };
    const extra = { ...LATE, date: "2026-12-09" };
    for (const events of [[revised], [LATE, extra], [], [7, 8, 9, 10, 11].map(d => ({
      ...LATE, date: "2026-12-" + String(d).padStart(2, "0"),
    }))]) {
      const release = main([LATE]);
      expect(splitsOnMain(t, events, previous, release)).toBeNull();
      const result = verifySplits({ histories: { AAL: history(t, session, () => 12.5, events) }, previous, session, prior,
        release, members: [], candidate: () => statements, peers: () => release.peers });
      expect(result.issues[0].containment).toBeTruthy();
    }
    expect(reviewAgainst(t, [LISTED], previous, main([LISTED]))).toEqual({ confirmed: [LISTED], held: [] });
  });

  it("collects complete proof, freezes a normalized peer, and verifies every share basis", () => {
    const release = { ...main([]), company: mainIP.company };
    const members = { description: "fixture", source: "fixture", asOf: previous,
      entries: [{ ticker: "IP", cik: IP.financials.identity.cik }] } as Parameters<typeof calculateSecurities>[0]["members"];
    const split = { date: "2026-12-15", numerator: 21, denominator: 20 };
    const collect = (events: typeof split[]) => {
      const get = (symbol: string) => {
        const full = history(symbol, session, () => 10, []);
        const bars = sessions(betaHistoryRequest(usMarketSecurity(symbol), session).from, session).map((date, i) => {
          const c = (symbol === t ? 12.5 / 1.05 : 30) * (1 + Math.sin(i) * 0.001);
          return { date, open: c, high: c, low: c, close: c, adjustedClose: c };
        });
        return { ...full, bars, firstSession: "2019-01-02", splits: symbol === "IP" ? [LISTED] : symbol === t ? events : [] };
      };
      const result = calculateSecurities({ origin: "fixture", friday: session, previousSession: previous, prior: members, members,
        sec: directory, announcements: [], snapshots: { IP: IP.financials }, outside: { AAL: statements }, release,
        history: get, subsidiaries: minorityFixture(session), collected: session + "T23:45:00Z" });
      const histories = marketProof(result.hashes, get);
      const verify = (peers = result.peers.peers) => verifySplits({ histories, previous, session, prior, release, members: ["IP"],
        candidate: s => s === t ? statements : result.snapshots.IP.financials, peers: () => peers });
      return { result, histories, verify };
    };
    const { result, histories, verify } = collect([split]);
    expect(result.snapshots.IP.financials).toEqual(IP.financials);
    expect(result.held.IP).toEqual([HELD]);
    expect(result.peers.peers.AAL).toEqual(release.peers.AAL);
    expect(verify().issues.map(i => i.ticker)).toEqual(["AAL", "IP"]);
    const seed = outsideSeed(t, result.peers.peers.AAL, session);
    expect(seed).toMatchObject({ price: 12.5, carriedAsOf: previous, priceAsOf: previous,
      carried: "Share basis under review. Values are as of Dec 11, 2026." });
    expect(seed.multiples).toEqual(outsideSeed(t, release.peers.AAL, previous).multiples);
    const mixed = structuredClone(release.peers);
    mixed.AAL.quote = marketQuote(betaHistoryRequest(usMarketSecurity(t), session), histories.AAL);
    expect(() => verify(mixed)).toThrow("held outside peer");
    verifyMarketProof(histories, result.hashes, ["IP"], session);
    for (const symbol of ["IP", t, "^GSPC"]) {
      const omitted = { ...histories };
      delete omitted[symbol];
      expect(() => verifyMarketProof(omitted, result.hashes, ["IP"], session)).toThrow("Incomplete market histories");
    }
    expect(() => verifyMarketProof({ ...histories, IP: { ...histories.IP, splits: [] } }, result.hashes, ["IP"], session))
      .toThrow("IP history differs");
    const quiet = collect([]);
    const changed = structuredClone(quiet.result.peers.peers);
    changed.AAL.figures.dilutedShares! *= 2;
    expect(() => quiet.verify(changed)).toThrow("AAL outside peer is not priced");
    const regular = collect([{ ...split, numerator: 2, denominator: 1 }]);
    expect(regular.verify().issues.map(i => i.ticker)).toEqual(["IP"]);
    expect(regular.result.peers.peers.AAL.figures.dilutedShares).toBeCloseTo(changed.AAL.figures.dilutedShares!, 0);
    expect(() => regular.verify(quiet.result.peers.peers)).toThrow("AAL outside peer is not priced");
  });

  it("is confirmed when main already priced the peer with it", () => {
    expect(splitsOnMain(t, [LATE], previous, main([LATE]))).toEqual([LATE]);
    expect(reviewAgainst(t, h.splits, previous, main([LATE]))).toEqual({ confirmed: [LATE], held: [] });
    const repriced = repricePeers({ [t]: statements }, { [t]: quote(session) }, { [t]: [LATE] }, session, [t]);
    const check = verifySplits({ histories: { [t]: h }, previous, session, prior, release: main([LATE]), members: [],
      candidate: s => s === t ? statements : null, peers: () => repriced.peers });
    expect(check.issues).toEqual([]);
  });
});

it("keeps an applied irregular ratio and contains revised and specialist splits without restating them", () => {
  const published = structuredClone(IP);
  applyMarketSplits(published, [LISTED], previous);
  const revised = { ...LISTED, numerator: 7, denominator: 1 };
  const release = { ...mainIP, company: () => published.financials };
  expect(reviewAgainst("IP", [LISTED], previous, release)).toEqual({ confirmed: [LISTED], held: [] });
  const check = (event: typeof LISTED) => verifySplits({ histories: { IP: history("IP", session, ipClose, [event]) },
    previous, session, prior, release, members: ["IP"], candidate: release.company, peers: () => ({}) });
  expect(check(revised).issues[0].containment?.split?.reason).toBe("conflicting ratio");
  published.financials.kind = "bank";
  expect(check({ date: "2026-12-15", numerator: 2, denominator: 1 }).issues[0].containment?.split?.reason)
    .toBe("specialist restatement");
});

describe("the containment limit", () => {
  it("counts issuers held for a split with every other issuer newly contained or carried", () => {
    const tickers = ["AAPL", "AMZN", "CVS", "DIS", "GE", "IP", "META", "MMM", "NFLX", "QCOM", "VZ"];
    const issues = tickers.map(t => splitIssue(t, HELD, prior));
    expect(contain(session, issues.slice(0, 10), prior, levels, 503, tickers.slice(0, 10)).release).toEqual([]);
    expect(contain(session, issues, prior, levels, 503, tickers).release[0]).toBe("11 issuers newly contained or carried in one run, " +
      "more than 10 or 3% of 503 members: " + tickers.join(", "));
  });
  it("holds the release for the issuer the public receipt values", () => {
    expect(splitIssue("HCA", HELD, prior).containment).toBeNull();
    expect(contain(session, [splitIssue("HCA", HELD, prior)], prior, levels, 503).release).toHaveLength(1);
  });
});

/** One week's register, store and carries for `issues`, as the stage builds them (liveStage.ts, stageData.ts). */
async function week(at: string, issues: readonly Issue[], before: PendingFilings) {
  const sources = {
    company: (s: string) => (expect(s).toBe("IP"), JSON.stringify(IP, null, 2)),
    row: (s: string) => ({ ticker: s, price: IP.quote!.price, value: 41.2, method: "DCF", gap: 0.3593 }),
    riskFree: () => JSON.parse(readFileSync("tests/fixtures/dec11/yields.json", "utf8")).USD,
  };
  const contained = filingCarries(at, issues, before, none);
  const { reasons } = carryReasons(probe(at, before.asOf), PINNED, contained);
  const carries = nextCarry(at, reasons, before, sources);
  const decision = contain(at, issues, before, levels, 503, newlyCarried(carries, at));
  const register = nextRegister(at, carriedReview(before), before, { date: before.asOf, rows: [sources.row("IP")] }, decision.checks, carries);
  if (carries.IP?.since === at) expect(carries.IP.from).toEqual({ asOf: before.asOf, snapshot: sha(sources.company("IP")), row: digest(json(sources.row("IP"))) });
  return { register, contained, carries, store: nextStore(at, carries, store0(before.asOf), sources), sources };
}
/** Every issuer with a reviewed mapping rule at the period the rule applies through: none is carried for its rule. */
const PINNED = Object.fromEntries(Object.entries(pinnedPeriods).map(([t, [through]]) => [t, through]));
const store0 = (asOf: string) => CarriedStore.parse({ schema: 1, asOf, issuers: {} });
/** A week's SEC probe with every pinned issuer's identity confirmed and its submissions read. */
function probe(at: string, before: string) {
  const expected = new Set(directory.map(r => r.cik_str)).size;
  return SecProbeReport.parse({
    schema: 1, success: true, invalid: false, retryable: false, retrieved: at + "T22:00:00.000Z", digest: "b".repeat(64),
    expected: directory.length, matched: directory.length, blockers: [], error: null,
    activity: Activity.parse({ schema: 2, previous: before, session: at, sampled: at + "T23:00:00.000Z", digest: "a".repeat(64),
      expected, checked: expected, interrupted: false, failures: [], changes: [] }),
  });
}
