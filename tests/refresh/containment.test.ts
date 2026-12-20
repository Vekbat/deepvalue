// Plan P4 (owner decision D2): a failure in one issuer's own model or report withholds that issuer at its last published
// value; the release holds only for a shared failure or when more than 10 issuers, or more than 3% of members, are newly
// contained in one run. Each week is synthetic, built on whichever release is committed (tests/helpers/containmentWeek.ts),
// so these run on the committed data and on the `npm run market:rehearse` tree alike.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import peersFile from "@/data/demo/peers.json";
import manifest from "@/data/universe/manifest.json";
import { containmentText, heldFor, heldValuation } from "@/data/universe/filingHolds";
import { perShare } from "@/workspace/format";
import { reviewChanges } from "../../scripts/refresh/liveStage";
import {
  CONTAINMENT_LIMIT, contain, containmentSummary, overLimit, unmappedIssue, verifyContainment, verifyGates, type Unmapped,
} from "../../scripts/refresh/containment";
import {
  carriedReview, checkKey, isMember, nextRegister, PendingFilings, publishedHeadlines, RECEIPT_ISSUERS, registerSummary, symbolFor, verifyRegister,
} from "../../scripts/refresh/pendingFilings";
import { proposalReview } from "../../scripts/refresh/proposalReview";
import { releaseModels, verifyComparison, verifyWithheld, type Models } from "../../scripts/refresh/verifyProposal";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";
import { Activity } from "../../scripts/refresh/secActivity";
import directory from "../../scripts/refresh/issuer-baseline.json";
import type { EventTarget } from "../../scripts/refresh/submissionWindow";
import { pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { registerLines } from "../../scripts/refresh/registerNote.mjs";
import {
  acceptanceWeek, company, headline, levels, members, only, placed, published, quiet, release, session, week, weekAfter, type Audit,
  type Next,
} from "../helpers/containmentWeek";

vi.mock("server-only", () => ({}));

/** A check beside the ones an issuer carries, in the register's order. */
const beside = (carried: readonly object[] | undefined, check: object) => [...(carried ?? []), check]
  .sort((a, b) => checkKey(a as never).localeCompare(checkKey(b as never)));
/**
 * The acceptance week's register with Progressive and the changed issuer contained for this week's two failures alone: a
 * known baseline for the weeks after it and for edits to their checks, whatever else the published register already
 * held them for (review of 7290d3c3: a Progressive report the register contained).
 */
const ownChecks = (one: Awaited<ReturnType<typeof acceptanceWeek>>) => PendingFilings.parse({
  ...one.register,
  issuers: one.register.issuers.map((i) => i.ticker === "PGR" || i.ticker === one.changer
    ? { ...i, checks: i.checks!.filter((c) => i.ticker === "PGR" ? c.kind === "check" && c.subject === one.gate : c.kind === "method") } : i),
});
const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);
/** The models main and the candidate compute for a synthetic week, as the verifier reconciles them on each tree. */
const modelsOf = (audit: Audit, w: { next: Next }): { prior: Models; candidate: Models } => ({
  prior: { headlines: audit.headlines as never, companies: audit.companies as never, betas: {} },
  candidate: { headlines: w.next.headlines as never, companies: w.next.companies as never, betas: {} } });
/** A later week's prior release: the week before it, as reconcile would audit it. */
const asAudit = (next: Next) => ({ companies: next.companies, headlines: next.headlines }) as unknown as Audit;
/** Members the comparison can contain: published, not the receipt issuer, not Progressive. */
async function containable(count: number) {
  const { audit } = await release();
  const held = new Set(published.issuers.map((i) => i.ticker));
  const tickers = audit.headlines.map((h) => h.ticker).filter((t) => isMember(t) && !held.has(t) && !RECEIPT_ISSUERS.includes(t) && t !== "PGR").sort();
  expect(tickers.length).toBeGreaterThanOrEqual(count);
  return tickers.slice(0, count);
}
/** A week in which each of `tickers` newly fails a synthetic model check. */
async function failing(tickers: readonly string[], gate = "output:syntheticCheck") {
  const { audit } = await release();
  const w = week(audit, (next) => { for (const t of tickers) company(next, t).warnings.push(gate); });
  return { w, issues: reviewChanges(w, []) };
}
const report = (ticker: string, period: string, n = 1): Unmapped["report"] => {
  const cik = manifest.entries.find((e) => e.ticker === ticker)!.cik;
  return { cik, accession: cik + "-" + session.slice(2, 4) + "-" + String(990000 + n), form: "10-Q", filed: addDays(session, -3),
    accepted: addDays(session, -3) + "T20:00:00.000Z", period };
};

describe("an issuer's own failure (plan P4)", () => {
  it("publishes a quiet week with nothing newly contained", async () => {
    const { audit } = await release();
    const w = week(audit);
    expect(reviewChanges(w, [])).toEqual([]);
    const d = contain(session, [], published, levels(w.gates), members);
    expect(d).toMatchObject({ newly: [], entered: [], release: [] });
    // Whatever the register already contains is kept or released by its own rule, unchanged.
    const order = (rows: { ticker: string; check: object }[]) => rows.map(({ ticker, check }) => ({ ticker, check }))
      .sort((a, b) => (a.ticker + JSON.stringify(a.check)).localeCompare(b.ticker + JSON.stringify(b.check)));
    expect(order([...d.kept, ...d.released]))
      .toEqual(order(published.issuers.flatMap((i) => (i.checks ?? []).map((check) => ({ ticker: i.ticker, check })))));
    for (const { ticker, check } of d.kept) expect(d.checks[ticker]).toContainEqual(check);
  }, 120_000);

  it("withholds exactly Progressive and the method change, at their last published values, and publishes the rest", async () => {
    const { screen, audit, gate, changer, from, to, issues, decision, register, week: w } = await acceptanceWeek();
    // The comparison raises the two failures and nothing else; each is the issuer's own.
    expect(issues.map((i) => [i.ticker, i.containment]).sort()).toEqual([
      [changer, { kind: "method", subject: "method", from, to }],
      ["PGR", { kind: "check", subject: gate }],
    ].sort());
    expect(decision.release).toEqual([]);
    // Newly contained: each of the two that the published register does not already contain for a check of its own
    // (Progressive may be: review of 7290d3c3, a PGR report not read). Each enters with its new check either way.
    const scenario = [changer, "PGR"].sort();
    const containedBefore = new Set(published.issuers.filter((i) => i.checks).map((i) => i.ticker));
    expect(decision.newly).toEqual(scenario.filter((t) => !containedBefore.has(t)));
    expect(decision.entered.map((e) => e.ticker).sort()).toEqual(scenario);
    // Anything else the register contains, these two's carried checks included, is carried exactly as a week without
    // these two failures carries it.
    const carried = quiet(w.gates);
    expect([decision.kept, decision.released]).toEqual([carried.kept, carried.released]);
    expect(only(decision.checks, scenario, false)).toEqual(only(carried.checks, scenario, false));

    // Exactly those two newly carry checks; every other issuer in the register is as the quiet week writes it.
    const quietRegister = nextRegister(session, carriedReview(published), published, { date: screen.date!, rows: screen.rows }, carried.checks);
    expect(register.issuers.filter((i) => i.checks).map((i) => i.ticker))
      .toEqual([...new Set([...Object.keys(carried.checks), ...scenario])].sort());
    expect(register.issuers.filter((i) => !scenario.includes(i.ticker)))
      .toEqual(quietRegister.issuers.filter((i) => !scenario.includes(i.ticker)));
    expect(register.issuers.find((i) => i.ticker === "PGR")!.checks)
      .toEqual(beside(carried.checks.PGR, { kind: "check", subject: gate, since: session }));
    expect(register.issuers.find((i) => i.ticker === changer)!.checks)
      .toEqual(beside(carried.checks[changer], { kind: "method", subject: "method", from, to, since: session }));

    // Held at the last published values, exactly: computed here from reconcile's own model headlines for the published
    // release (or the published register's held values for an issuer it already held), not from the Terminal rows the
    // register was written from.
    for (const ticker of [changer, "PGR"]) {
      const carried = published.issuers.find((i) => i.ticker === ticker);
      const h = audit.headlines.find((x) => x.ticker === ticker)!;
      const expected = carried?.held ?? { asOf: published.asOf, price: h.price, value: h.value, method: h.method, gap: h.gap };
      expect(register.issuers.find((i) => i.ticker === ticker)!.held, ticker).toEqual(expected);
      // A published value is a number or explicitly none: never a zero standing in for a missing one.
      if (expected!.value !== null) expect(Number.isFinite(expected!.value) && expected!.value !== 0).toBe(true);
    }
    verifyRegister(register, published, publishedHeadlines(screen.rows));
    // The verifier's own rebuild, from the comparison and levels the evidence records, agrees.
    expect(verifyContainment(register, published, issues, levels(w.gates), members)).toEqual(decision);

    // The proposal review names both as contained, in words, and holds nothing.
    // The saved statements' periods, as the stage reads them (liveStage.ts), for the pinned mapping overrides.
    const periods = Object.fromEntries(Object.keys(pinnedPeriods).map((t) => [t,
      JSON.parse(readFileSync("src/data/demo/" + t + ".json", "utf8")).financials.source.latestFiledPeriod as string]));
    const review = proposalReview({ rows: w.moves, coverageChanges: w.coverageChanges, withheld: [], holds: [], register,
      priorRegister: published }, periods, "s".repeat(64), []);
    expect(review.findings.filter((f) => f.severity === "hold")).toEqual([]);
    expect(review.review!.recommendation).toBe("accept");
    for (const ticker of [changer, "PGR"]) {
      const named = review.findings.filter((f) => f.security === ticker);
      const issuer = register.issuers.find((i) => i.ticker === ticker)!;
      // Model review, or SEC and model review where a filing holds it too, then each check, then each filing; and each
      // filing the published register's review released on the filed statements (the Dec 18 register released two of
      // Progressive's 8-Ks).
      expect(named[0].reason).toBe("withheld pending " + heldFor(issuer) + ". " + heldValuation(issuer.held));
      expect(named.filter((f) => f.reason.startsWith("contained: ")).map((f) => f.reason))
        .toEqual(issuer.checks!.map((c) => "contained: " + containmentText(c)));
      const released = register.releases.filter((r) => r.ticker === ticker);
      expect(named.filter((f) => f.reason.includes(" on the filed statements: ")).length).toBe(released.length);
      expect(named.length).toBe(1 + issuer.checks!.length + issuer.events.length + released.length);
      // Never a value this run computed (audit N3): the only figure is the published one.
      expect(named.every((f) => f.next === null)).toBe(true);
    }

    // No summary, note or finding states the changed issuer's value this week.
    const computed = headline(w.next, changer).value!;
    const texts = [containmentSummary(decision), registerSummary(register, [], null), registerLines(register).join("\n"),
      JSON.stringify(review.findings)];
    for (const text of texts) {
      expect(text).not.toContain(perShare(computed));
      expect(text).not.toContain(String(computed));
      expect(text).not.toContain(computed.toFixed(2));
    }
    expect(registerLines(register).join("\n")).toContain("  - model review: check " + gate + " · since the " + session + " run");
  }, 120_000);

  it("exempts Progressive's value-to-price check (owner decision D4): the acceptance week fails another of its checks", async () => {
    const { audit } = await release();
    const base = structuredClone(audit);
    const pgr = (base.companies as unknown as Next["companies"]).find((c) => c.ticker === "PGR")!;
    pgr.warnings = pgr.warnings.filter((g) => g !== "specialist:valueToPrice");
    const w = week(base, (next) => company(next, "PGR").warnings.push("specialist:valueToPrice"));
    expect(w.coverageChanges.filter((c) => c.ticker === "PGR").map((c) => c.after)).toEqual(["specialist:valueToPrice"]);
    expect(reviewChanges(w, [])).toEqual([]);
  }, 120_000);
});

describe("the whole release", () => {
  it("holds at more than 10 issuers or more than 3% of members newly contained", () => {
    expect(CONTAINMENT_LIMIT).toEqual({ issuers: 10, share: 0.03 });
    expect([overLimit(10, 500), overLimit(11, 500)]).toEqual([false, true]);
    // 3% of 300 members is 9: nine publish, ten hold.
    expect([overLimit(9, 300), overLimit(10, 300)]).toEqual([false, true]);
    expect([overLimit(0, 1), overLimit(1, 33), overLimit(1, 34)]).toEqual([false, true, false]);
    // At the committed membership the 10-issuer limit binds first.
    expect(0.03 * members).toBeGreaterThan(10);
    expect(() => overLimit(-1, 500)).toThrow();
  });

  it("publishes 10 newly contained issuers and holds at 11", async () => {
    const eleven = await containable(11);
    const ten = await failing(eleven.slice(0, 10));
    const allowed = contain(session, ten.issues, published, levels(ten.w.gates), members);
    expect([allowed.newly, allowed.release]).toEqual([eleven.slice(0, 10), []]);
    const register = nextRegister(session, carriedReview(published), published, { date: published.asOf, rows: (await release()).screen.rows }, allowed.checks);
    expect(verifyContainment(register, published, ten.issues, levels(ten.w.gates), members).newly).toHaveLength(10);

    const more = await failing(eleven);
    const held = contain(session, more.issues, published, levels(more.w.gates), members);
    expect(held.newly).toEqual(eleven);
    expect(held.release[0]).toBe("11 issuers newly contained in one run, more than 10 or 3% of " + members + " members: " + eleven.join(", "));
    // The operator sees each issuer's own reason too.
    expect(held.release).toHaveLength(12);
    expect(() => verifyContainment(register, published, more.issues, levels(more.w.gates), members)).toThrow("The release holds");
  }, 120_000);

  it("applies the 3% limit on a smaller membership", async () => {
    const ten = await containable(10);
    const nine = await failing(ten.slice(0, 9));
    expect(contain(session, nine.issues, published, levels(nine.w.gates), 300).release).toEqual([]);
    const all = await failing(ten);
    expect(contain(session, all.issues, published, levels(all.w.gates), 300).release[0]).toMatch(/^10 issuers newly contained in one run, more than 10 or 3% of 300 members/);
  }, 120_000);

  it("holds when 30 issuers' checks fail in one week", async () => {
    const thirty = await containable(30);
    const { issues, w } = await failing(thirty);
    const decision = contain(session, issues, published, levels(w.gates), members);
    expect(decision.newly).toHaveLength(30);
    expect(decision.release[0]).toMatch(/^30 issuers newly contained in one run/);
    for (const ticker of thirty) expect(decision.release.join("\n")).toContain(ticker + " gate new failed check");
  }, 120_000);

  it("counts only newly contained issuers against the limit", async () => {
    const twenty = await containable(20);
    const first = await failing(twenty.slice(0, 10));
    const decided = contain(session, first.issues, published, levels(first.w.gates), members);
    const r1 = nextRegister(session, carriedReview(published), published, { date: published.asOf, rows: (await release()).screen.rows }, decided.checks);
    // The next week ten more fail and the first ten still do: ten newly, twenty contained, published.
    const next = weekAfter(session);
    const w2 = week(asAudit(first.w.next), (n) => { for (const t of twenty.slice(10)) company(n, t).warnings.push("output:syntheticCheck"); });
    const second = contain(next, reviewChanges(w2, []), r1, levels(w2.gates), members);
    expect([second.newly, second.release, Object.keys(only(second.checks, twenty)).length]).toEqual([twenty.slice(10), [], 20]);
    expect(placed(second.kept, twenty).map((k) => k.check.since)).toEqual(Array(10).fill(session));
  }, 120_000);

  it("holds for a shared input or integrity failure, whatever else is contained", async () => {
    const { audit, screen } = await release();
    const { changer, gate } = await acceptanceWeek();
    // A rates measurement missing for an issuer: its attribution is incomplete.
    const rates = week(audit, (next) => { company(next, "PGR").warnings.push(gate); },
      (next) => ["quotes, actions and filings", "rates", "betas", "minority claims"].map((group) =>
        ({ group, rows: group === "rates" ? next.headlines.filter((h) => h.ticker !== changer) : next.headlines })));
    const missing = contain(session, reviewChanges(rates, []), published, levels(rates.gates), members);
    expect(missing.release).toEqual(expect.arrayContaining([changer + " incomplete attribution", changer + " missing attribution"]));
    // A membership change.
    const added = week(audit, (next) => { next.headlines.push({ ...next.headlines.find((h) => h.ticker === changer)!, ticker: "ZZZZ" }); });
    expect(contain(session, reviewChanges(added, []), published, levels(added.gates), members).release).toContain("ZZZZ addition");
    // An outside peer's beta regression: it has no published value of its own, but feeds the peer medians.
    const outside = Object.keys(peersFile.peers).find((t) => !isMember(t))!;
    const peerIssue = reviewChanges({ moves: [], coverageChanges: [{ ticker: outside, field: "weekly", before: "2026-12-04",
      after: "2026-11-27", reason: "window regressed", blocking: true }] }, []);
    expect(peerIssue).toEqual([{ ticker: outside, text: outside + " weekly window regressed", containment: null }]);
    // The receipt issuer's own method change and its unread report.
    const hca = week(audit, (next) => { headline(next, "HCA").method = "Peer EV / EBITDA"; });
    expect(reviewChanges(hca, []).map((i) => [i.ticker, i.containment])).toEqual([["HCA", null]]);
    expect(unmappedIssue({ ticker: "HCA", subject: "tie", report: report("HCA", "2026-09-30") }).containment).toBeNull();
    // An outside peer keeps its saved filings under a report check.
    expect(unmappedIssue({ ticker: outside, subject: "mapping", report: report(changer, "2026-09-30") }).containment?.kind).toBe("report");
    // With Progressive's own failure in the same week (beside any check it already carries), the release still holds.
    expect(missing.checks.PGR).toEqual(beside(quiet(rates.gates).checks.PGR, { kind: "check", subject: gate, since: session }));
    const register = nextRegister(session, carriedReview(published), published, { date: published.asOf, rows: screen.rows }, missing.checks);
    expect(() => verifyContainment(register, published, reviewChanges(rates, []), levels(rates.gates), members)).toThrow("The release holds");
  }, 120_000);
});

describe("an unresolved transaction filing (review 5)", () => {
  it("withholds only its issuer, at its last published value, and the release publishes", async () => {
    const { audit, screen } = await release();
    // A member the register does not already hold files an 8-K reporting a completed acquisition (Item 2.01) that no
    // decision on record settles, under the SEC directory's symbol for it.
    const [ticker] = await containable(1);
    const cik = manifest.entries.find((e) => e.ticker === ticker)!.cik;
    const symbol = symbolFor(cik);
    const filed = addDays(session, -3);
    const event: EventTarget = { cik, accession: cik + "-" + session.slice(2, 4) + "-990201", filed, accepted: filed + "T21:00:00.000Z",
      form: "8-K", period: filed, classification: "transaction", items: ["2.01", "9.01"] };
    const none = { count: 0, example: null };
    const expected = new Set(directory.map((r) => r.cik_str)).size;
    const activity = Activity.parse({ schema: 2, previous: published.asOf, session, sampled: session + "T23:00:00.000Z",
      digest: "a".repeat(64), expected, checked: expected, interrupted: false, failures: [],
      changes: [{ symbol, periodic: none, deferred: none, reports: [], events: { count: 1, example: event.accession }, queue: [event] }] });
    const review = reviewTransactions(activity, [], published);
    // The filings the published register already waits on are reviewed again beside it, as a week without it reviews them
    // (review of 7290d3c3: another issuer's unresolved 8-K in the register).
    const carried = reviewTransactions(Activity.parse({ ...activity, changes: [] }), [], published);
    expect(review.reviews.filter((r) => r.accession === event.accession).map((r) => [r.symbol, r.disposition])).toEqual([[symbol, "unresolved"]]);
    expect(review.reviews.filter((r) => r.accession !== event.accession)).toEqual(carried.reviews);
    // Not the site's (no release hold) and not a reviewed decision's: pending, which withholds the issuer alone.
    expect([review.site, review.withheld]).toEqual([carried.site, carried.withheld]);
    expect(review.pending.filter((p) => p.event.accession === event.accession).map((p) => p.ticker)).toEqual([ticker]);
    expect(review.pending.filter((p) => p.event.accession !== event.accession)).toEqual(carried.pending);
    const w = week(audit);
    const issues = reviewChanges(w, review.withheld);
    expect(issues).toEqual([]);
    const decision = contain(session, issues, published, levels(w.gates), members);
    expect([decision.release, decision.newly]).toEqual([[], []]);
    const register = nextRegister(session, { pending: review.pending, releases: review.filedBasis, statements: {} }, published,
      { date: published.asOf, rows: screen.rows }, decision.checks);
    const held = register.issuers.find((i) => i.ticker === ticker)!;
    expect(held.events.map((e) => e.event.accession)).toEqual([event.accession]);
    expect(held.checks).toBeUndefined();
    const row = screen.rows.find((r) => r.ticker === ticker)!;
    expect(held.held).toEqual({ asOf: published.asOf, price: row.price, value: row.value, method: row.method, gap: row.gap });
    // Every other issuer is as the published register carries it.
    expect(register.issuers.filter((i) => i.ticker !== ticker))
      .toEqual(nextRegister(session, carriedReview(published), published, { date: published.asOf, rows: screen.rows }, decision.checks).issuers);
    verifyRegister(register, published, publishedHeadlines(screen.rows));
    expect(registerSummary(register, [], null)).not.toMatch(/release (holds|is held)/i);

    // The integrity check is another case: an issuer a reviewed decision withholds whose model still shows a value.
    const text = ticker + " valued though a reviewed decision withholds it";
    expect(reviewChanges(w, [ticker])).toEqual([{ ticker, text, containment: null }]);
    expect(contain(session, reviewChanges(w, [ticker]), published, levels(w.gates), members).release).toEqual([text]);
  }, 120_000);
});

describe("containment expires by rule", () => {
  it("keeps a failed check while it fails, releases a method change after a week without one, and keeps its first run", async () => {
    const one = await acceptanceWeek();
    const { gate, changer } = one;
    const r1 = ownChecks(one);
    const s2 = weekAfter(session), s3 = weekAfter(s2);
    // Week two: nothing changes. Progressive still fails the check; no method change is raised.
    const w2 = week(asAudit(one.week.next));
    const i2 = reviewChanges(w2, []);
    expect(i2).toEqual([]);
    const d2 = contain(s2, i2, r1, levels(w2.gates), members);
    // These two issuers; anything else the register carried is kept or released by its own rule (quiet), not asserted here.
    const scenario = [changer, "PGR"];
    expect(only(d2.checks, scenario)).toEqual({ PGR: [{ kind: "check", subject: gate, since: session }] });
    expect(placed(d2.kept, scenario).map((k) => [k.ticker, k.reason])).toEqual([["PGR", "the check still fails"]]);
    expect(placed(d2.released, scenario).map((k) => [k.ticker, k.reason])).toEqual([[changer, "this run's comparison raises no method change"]]);
    const r2 = nextRegister(s2, carriedReview(r1), r1, { date: r1.asOf, rows: [] }, d2.checks);
    expect(verifyContainment(r2, r1, i2, levels(w2.gates), members)).toEqual(d2);
    // The issuer that left is no longer in the register; Progressive keeps the value it was held at.
    expect(r2.issuers.find((i) => i.ticker === changer)).toEqual(published.issuers.find((i) => i.ticker === changer));
    expect(r2.issuers.find((i) => i.ticker === "PGR")!.held).toEqual(r1.issuers.find((i) => i.ticker === "PGR")!.held);
    verifyRegister(r2, r1, []);

    // Week three: the check passes again, so Progressive publishes.
    const w3 = week(asAudit(w2.next), (next) => { company(next, "PGR").warnings = company(next, "PGR").warnings.filter((g) => g !== gate); });
    const i3 = reviewChanges(w3, []);
    expect(i3).toEqual([]);
    const d3 = contain(s3, i3, r2, levels(w3.gates), members);
    expect([only(d3.checks, scenario), placed(d3.released, scenario).map((k) => [k.ticker, k.reason])])
      .toEqual([{}, [["PGR", "this run's model passes the check"]]]);

    // Raised again in week two, the method change keeps the run that first found it and is not newly contained.
    const again = week(asAudit(one.week.next), (next) => { headline(next, changer).method = one.from; });
    const d2b = contain(s2, reviewChanges(again, []), r1, levels(again.gates), members);
    expect(d2b.checks[changer]).toEqual([{ kind: "method", subject: "method", from: one.to, to: one.from, since: session }]);
    expect(d2b.newly).toEqual([]);
  }, 120_000);

  it("keeps an unread report until the statements cover its period", async () => {
    const { audit, screen } = await release();
    const [ticker] = await containable(1);
    const w = week(audit);
    const unread = report(ticker, "2026-09-30");
    const issues = [unmappedIssue({ ticker, subject: "tie", report: unread })];
    const d1 = contain(session, issues, published, levels(w.gates), members);
    expect(d1.checks[ticker]).toEqual([{ kind: "report", subject: "tie", report: unread, since: session }]);
    const r1 = nextRegister(session, carriedReview(published), published, { date: published.asOf, rows: screen.rows }, d1.checks);
    const s2 = weekAfter(session);
    // This issuer's statements; any other issuer the register contains keeps whatever it had.
    const covers = (period: string) => (t: string) => t === ticker ? { covers: { form: "10-Q", accession: unread.accession, period } } : null;
    expect(placed(contain(s2, [], r1, levels(w.gates, covers("2026-06-30")), members).kept, [ticker]).map((k) => k.reason))
      .toEqual(["no later 10-Q or 10-K is read into the statements yet"]);
    expect(contain(s2, [], r1, levels(w.gates, () => null), members).checks[ticker]).toHaveLength(1);
    const released = contain(s2, [], r1, levels(w.gates, covers("2026-09-30")), members);
    expect([only(released.checks, [ticker]), placed(released.released, [ticker]).map((k) => k.reason)])
      .toEqual([{}, ["the saved statements cover a period ending on or after the report's"]]);
    expect(only(released.checks, [ticker], false)).toEqual(only(quiet(w.gates, r1, s2).checks, [ticker], false));
  }, 120_000);

  it("requires a reason for every issuer entering, staying in or leaving containment (verifyProposal)", async () => {
    const one = await acceptanceWeek();
    const { changer, gate } = one;
    const r1 = ownChecks(one);
    const s2 = weekAfter(session);
    const w2 = week(asAudit(one.week.next));
    const i2 = reviewChanges(w2, []);
    const d2 = contain(s2, i2, r1, levels(w2.gates), members);
    const good = nextRegister(s2, carriedReview(r1), r1, { date: r1.asOf, rows: [] }, d2.checks);
    const verify = (register: typeof good) => verifyContainment(register, r1, i2, levels(w2.gates), members);
    expect(verify(good)).toEqual(d2);
    const pgr = good.issuers.find((i) => i.ticker === "PGR")!;
    const edited = (issuers: typeof good.issuers) => PendingFilings.parse({ ...good, issuers });
    // Entering without a failure this run.
    const [other] = await containable(1);
    const row = one.screen.rows.find((r) => r.ticker === other)!;
    const stray = { ticker: other, held: { asOf: published.asOf, price: row.price, value: row.value, method: row.method, gap: row.gap },
      events: [], checks: [{ kind: "check" as const, subject: gate, since: s2 }] };
    expect(() => verify(edited([...good.issuers, stray].sort((a, b) => a.ticker.localeCompare(b.ticker)))))
      .toThrow(other + " is contained without a failure this run or a carried check that still applies");
    // Leaving while its check still fails.
    expect(() => verify(edited(good.issuers.filter((i) => i.ticker !== "PGR")))).toThrow("PGR failed check/" + gate + " this run but is not contained");
    // Staying past its rule: the method change expired this week.
    const kept = r1.issuers.find((i) => i.ticker === changer)!;
    expect(() => verify(edited([...good.issuers.filter((i) => i.ticker !== changer), { ...kept, checks: kept.checks }]
      .sort((a, b) => a.ticker.localeCompare(b.ticker))))).toThrow(changer + " is contained without a failure");
    // Re-dated: a carried check keeps its first run.
    expect(() => verify(edited(good.issuers.map((i) => i === pgr ? { ...pgr, checks: [{ ...pgr.checks![0], since: s2 }] } : i))))
      .toThrow("PGR containment differs from this run's checks");
  }, 120_000);
});

describe("a comparison that leaves out or relabels a reason (review 4c)", () => {
  it("is rejected, and its issuer's containment is raised from the figures anyway", async () => {
    const { screen, audit, changer, from, gate } = await acceptanceWeek();
    // The changer's value becomes unavailable this week: its availability and its method change, both its own.
    const gone = week(audit, (next) => {
      company(next, "PGR").warnings.push(gate);
      Object.assign(headline(next, changer), { value: null, method: null, gap: null });
    });
    const move = gone.moves.find((m) => m.ticker === changer)!;
    expect([move.reasons, move.methods]).toEqual([["availability", "method"], [from, null]]);
    // The honest 500-row comparison starts from every model main computes and ends at the candidate's, naming every reason.
    const models = modelsOf(audit, gone);
    expect(gone.moves.length).toBe(screen.rows.length);
    expect(verifyComparison(gone.moves, gone.coverageChanges, models.prior, models.candidate)).toEqual(gone.gates);
    const honest = reviewChanges(gone, []);
    expect(honest.filter((i) => i.ticker === changer).map((i) => i.containment)).toEqual([
      { kind: "availability", subject: "value", from: "available", to: "unavailable" },
      { kind: "method", subject: "method", from, to: null },
    ]);
    const decision = contain(session, honest, published, levels(gone.gates), members);
    expect(decision.release).toEqual([]);
    const register = nextRegister(session, carriedReview(published), published, { date: published.asOf, rows: screen.rows }, decision.checks);

    // The tampered comparison drops the availability reason and keeps the method change; the register it came with
    // contains the issuer for the method change alone.
    const rows = gone.moves.map((m) => m.ticker === changer ? { ...m, reasons: m.reasons.filter((r) => r !== "availability") } : m);
    const partial = PendingFilings.parse({ ...register, issuers: register.issuers.map((i) => i.ticker === changer
      ? { ...i, checks: i.checks!.filter((c) => c.kind === "method") } : i) });
    expect(() => verifyComparison(rows, gone.coverageChanges, models.prior, models.candidate)).toThrow(changer + " comparison omits availability");
    // The review raises the availability containment from the figures, so the partial register fails the rebuild...
    const issues = reviewChanges({ ...gone, moves: rows }, []);
    const byText = (list: typeof issues) => [...list].sort((a, b) => a.text.localeCompare(b.text));
    expect(byText(issues)).toEqual(byText(honest));
    expect(() => verifyContainment(partial, published, issues, levels(gone.gates), members))
      .toThrow(changer + " containment differs from this run's checks");
    // ...and the proposal review holds on it.
    const review = proposalReview({ rows, coverageChanges: gone.coverageChanges, withheld: [], holds: [], register: partial,
      priorRegister: published }, {}, "s".repeat(64), []);
    expect(review.findings.filter((f) => f.severity === "hold").map((f) => f.reason)).toContain(changer + " availability");
    expect(review.review!.recommendation).not.toBe("accept");

    // A comparison that starts from another value than the one published.
    const moved = gone.moves.map((m) => m.ticker === "PGR" ? { ...m, before: m.before! * 1.01 } : m);
    expect(() => verifyComparison(moved, gone.coverageChanges, models.prior, models.candidate)).toThrow("PGR comparison does not start from main's model");
    // A coverage change relabelled as one that holds less: Progressive's newly failed check as resolved.
    const failed = gone.coverageChanges.find((c) => c.ticker === "PGR" && c.field === "gate")!;
    expect(failed).toMatchObject({ after: gate, reason: "new failed check", blocking: true });
    const relabelled = gone.coverageChanges.map((c) => c === failed ? { ...c, reason: "resolved check", blocking: false } : c);
    expect(() => verifyComparison(gone.moves, relabelled, models.prior, models.candidate)).toThrow("PGR gate resolved check does not match its values");
    expect(() => verifyComparison(gone.moves, gone.coverageChanges.map((c) => c === failed ? { ...c, blocking: false } : c), models.prior, models.candidate))
      .toThrow("does not match its values");
    // A coverage change left out, or a failed check the candidate's model does not have.
    expect(() => verifyComparison(gone.moves, gone.coverageChanges.filter((c) => c !== failed), models.prior, models.candidate))
      .toThrow("The coverage comparison differs from the models");
  }, 120_000);

  it("is rebuilt from the models, so a method change cannot be left out (review of 7290d3c3)", async () => {
    // The reviewer's case: the changer moves from its method to another at +5%, and the comparison deletes the method
    // change and its reason, beside an empty register. The candidate's model still changes method.
    const { audit, changer, from, to, week: w } = await acceptanceWeek();
    const models = modelsOf(audit, w);
    const move = w.moves.find((m) => m.ticker === changer)!;
    expect([move.reasons, move.methods]).toEqual([["method"], [from, to]]);
    const suppressed = w.moves.map((m) => m.ticker === changer ? { ...m, reasons: [], methods: undefined } : m);
    expect(() => verifyComparison(suppressed, w.coverageChanges, models.prior, models.candidate))
      .toThrow(changer + " comparison does not end at the candidate's model");
    // Keeping the methods but dropping the reason is caught too.
    expect(() => verifyComparison(w.moves.map((m) => m.ticker === changer ? { ...m, reasons: [] } : m), w.coverageChanges, models.prior, models.candidate))
      .toThrow(changer + " comparison omits method");
    // A row left out, or one for an issuer the models do not have.
    expect(() => verifyComparison(w.moves.filter((m) => m.ticker !== changer), w.coverageChanges, models.prior, models.candidate))
      .toThrow("The comparison's issuers differ from the models");
  }, 120_000);

  it("is rebuilt from the models, so values cannot be withdrawn by listing issuers as withheld (Gemini review of 7290d3c3)", async () => {
    // 15 members set to no value, with the availability and method reasons a reviewed decision would excuse, listed as
    // withheld beside an empty register. The candidate's models still value them, and no decision on record withholds them.
    const { audit } = await release();
    const w = week(audit);
    const models = modelsOf(audit, w);
    const fifteen = (await containable(15));
    const blanked = w.moves.map((m) => fifteen.includes(m.ticker) ? { ...m, after: null, change: null, reasons: ["availability", "method"],
      methods: [headline(w.next, m.ticker).method, null] as [string | null, string | null] } : m);
    expect(() => verifyComparison(blanked, w.coverageChanges, models.prior, models.candidate))
      .toThrow(fifteen[0] + " comparison does not end at the candidate's model");
    const activity = Activity.parse({ schema: 2, previous: published.asOf, session, sampled: session + "T23:00:00.000Z",
      digest: "a".repeat(64), expected: new Set(directory.map((r) => r.cik_str)).size, checked: new Set(directory.map((r) => r.cik_str)).size,
      interrupted: false, failures: [], changes: [] });
    expect(() => verifyWithheld(activity, published, fifteen)).toThrow("Withheld issuers differ from the decisions on record");
    expect(verifyWithheld(activity, published, reviewTransactions(activity, [], published).withheld))
      .toEqual(reviewTransactions(activity, [], published).withheld);
  }, 120_000);

  it("starts every move, a held issuer's included, from main's own model (Gemini review of 7290d3c3)", async () => {
    // The verifier skipped the baseline of an issuer the prior register held. Each held issuer's move now starts from
    // main's unmasked model like every other; a held issuer is chosen if the release has one, else any member.
    const { audit } = await release();
    const w = week(audit);
    const models = modelsOf(audit, w);
    const ticker = published.issuers.find((i) => isMember(i.ticker) && w.moves.some((m) => m.ticker === i.ticker && m.before !== null))?.ticker ??
      w.moves.find((m) => m.before !== null)!.ticker;
    const shifted = w.moves.map((m) => m.ticker === ticker ? { ...m, before: m.before! * 1.2 } : m);
    expect(() => verifyComparison(shifted, w.coverageChanges, models.prior, models.candidate)).toThrow(ticker + " comparison does not start from main's model");
  }, 120_000);
});

describe("the models the verifier compares", () => {
  const git = (...args: string[]) => { try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };
  // A data tree copied without its repository (the rehearsal's extra-pending trees) has no candidate to check out.
  it.skipIf(git("rev-parse", "--is-inside-work-tree") !== "true")("are reconciled on each tree in its own process, with the network off", async () => {
    const { audit } = await release();
    const home = mkdtempSync(join(tmpdir(), "verify-models-"));
    try {
      const models = releaseModels(git("write-tree")!, home);
      // Main's side is this checkout, as the stage reconciled it; the candidate is the tree in the index, checked out apart.
      expect(models.prior.headlines).toEqual(audit.headlines);
      expect(models.candidate.headlines.map((h) => h.ticker)).toEqual(audit.headlines.map((h) => h.ticker));
      expect(readdirSync(home)).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }, 240_000);
});

describe("the failing checks the evidence records", () => {
  it("must agree with the comparison for every check either register carries", async () => {
    const one = await acceptanceWeek();
    const { gate, register: r1 } = one;
    // Each issuer either register contains for a failed check, with its failing checks: Progressive, and any other.
    const named = [...new Set([...published.issuers, ...r1.issuers].filter((i) => i.checks?.some((c) => c.kind === "check")).map((i) => i.ticker))];
    const gates = (w: { gates: Record<string, string[]> }) => Object.fromEntries(named.map((t) => [t, w.gates[t] ?? []]));
    // Week one raises the check; the evidence lists Progressive's failing checks with it.
    expect(() => verifyGates(published, r1, gates(one.week), one.week.coverageChanges)).not.toThrow();
    expect(() => verifyGates(published, r1, only(gates(one.week), ["PGR"], false), one.week.coverageChanges))
      .toThrow("PGR failed checks are missing from the evidence");
    expect(() => verifyGates(published, r1, { ...gates(one.week), PGR: one.week.gates.PGR.filter((g) => g !== gate) }, one.week.coverageChanges))
      .toThrow("PGR " + gate + " differs from the comparison");
    // Week two: nothing changes, so the check still fails; leaving it out of the evidence would release it.
    const w2 = week(asAudit(one.week.next));
    expect(() => verifyGates(r1, r1, gates(w2), w2.coverageChanges)).not.toThrow();
    expect(() => verifyGates(r1, r1, { ...gates(w2), PGR: w2.gates.PGR.filter((g) => g !== gate) }, w2.coverageChanges)).toThrow("differs from the comparison");
    // Week three: the check passes and the comparison resolves it; keeping it in the evidence would keep it contained.
    const w3 = week(asAudit(w2.next), (next) => { company(next, "PGR").warnings = company(next, "PGR").warnings.filter((g) => g !== gate); });
    expect(() => verifyGates(r1, r1, gates(w3), w3.coverageChanges)).not.toThrow();
    expect(() => verifyGates(r1, r1, { ...gates(w3), PGR: [...w3.gates.PGR, gate] }, w3.coverageChanges)).toThrow("differs from the comparison");
  }, 120_000);
});

describe("the register's checks", () => {
  it("validates each check against its issuer and the release", async () => {
    const one = await acceptanceWeek();
    const { changer } = one;
    const register = ownChecks(one);
    const parse = (edit: (r: typeof register) => void) => {
      const r = structuredClone(register);
      edit(r);
      return PendingFilings.safeParse(r).success;
    };
    const pgr = (r: typeof register) => r.issuers.find((i) => i.ticker === "PGR")!;
    expect(parse(() => {})).toBe(true);
    expect(parse((r) => { pgr(r).checks = []; })).toBe(false);
    expect(parse((r) => { delete pgr(r).checks; pgr(r).events = []; })).toBe(false);
    expect(parse((r) => { pgr(r).checks![0].since = addDays(r.asOf, 1); })).toBe(false);
    expect(parse((r) => { pgr(r).checks![0].since = pgr(r).held!.asOf; })).toBe(false);
    expect(parse((r) => { pgr(r).checks![0].subject = "combined ratio"; })).toBe(false);
    expect(parse((r) => { pgr(r).checks!.push({ ...pgr(r).checks![0] }); })).toBe(false);
    expect(parse((r) => { pgr(r).checks!.unshift({ kind: "sign", subject: "value", since: r.asOf }); })).toBe(false);
    expect(parse((r) => { pgr(r).checks!.push({ kind: "sign", subject: "value", since: r.asOf }); })).toBe(true);
    expect(parse((r) => { pgr(r).checks![0] = { kind: "beta", subject: "slope", since: r.asOf }; })).toBe(false);
    expect(parse((r) => { pgr(r).checks![0] = { kind: "method", subject: "method", from: "DCF", to: "DCF", since: r.asOf }; })).toBe(false);
    expect(parse((r) => { pgr(r).checks![0] = { kind: "availability", subject: "value", from: "available", to: "unavailable", since: r.asOf }; })).toBe(true);
    // A report check cites the issuer's own report, filed by the close.
    const own = report("PGR", "2026-09-30");
    expect(parse((r) => { pgr(r).checks![0] = { kind: "report", subject: "tie", report: own, since: r.asOf }; })).toBe(true);
    expect(parse((r) => { pgr(r).checks![0] = { kind: "report", subject: "tie", report: report(changer, "2026-09-30"), since: r.asOf }; })).toBe(false);
    expect(parse((r) => { pgr(r).checks![0] = { kind: "report", subject: "tie", report: { ...own, filed: addDays(r.asOf, 1) }, since: r.asOf }; })).toBe(false);
    expect(parse((r) => { pgr(r).checks![0] = { kind: "check", subject: "tie", report: own, since: r.asOf } as never; })).toBe(false);
    // Only a member, with a published valuation to keep, is contained; the receipt issuer never is.
    expect(parse((r) => { pgr(r).held = null; })).toBe(false);
  }, 120_000);
});
