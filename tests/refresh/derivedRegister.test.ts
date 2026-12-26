// The proposal verifier derives the whole register itself (Astra 6.3 review of 9fd1a964). Before, it replayed the week's
// review, rebuilt the held values and containment, and checked every entry the proposed register kept, but never that the
// register kept every entry the review requires. A proposal that left out a member's generic note (owner decision D6),
// or the issuer hold an Item 2.01 8-K gives, passed verifyReview, verifyHeld, verifyWithheld and verifyContainment. Now the
// verifier writes the register as the stage writes it (nextRegister) and requires the proposal to equal it exactly. Each
// week is synthetic, built on whichever release is committed (tests/helpers/containmentWeek.ts); every accession is a fixture.
// The review of cc4e8ed3 found three more gaps, each covered below: the coverage that retires a hold came from the
// candidate's own statements, a review that holds the whole release was accepted, and a register whose filings are in
// another order, or which is dated for another session, was rejected without saying where.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { sha } from "@/data/contentDigest";
import { noteTitle, statementBasis, type SavedStatements } from "@/data/universe/filingHolds";
import manifest from "@/data/universe/manifest.json";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { contain, verifyContainment, verifyGates } from "../../scripts/refresh/containment";
import type { Coverage } from "../../scripts/refresh/coverage";
import { reviewChanges } from "../../scripts/refresh/liveStage";
import {
  checkKey, isMember, nextRegister, PendingFilings, RECEIPT_ISSUERS, symbolFor,
} from "../../scripts/refresh/pendingFilings";
import { Activity } from "../../scripts/refresh/secActivity";
import type { EventTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";
import {
  derivedRegister, proposalCoverage, registerDifferences, verifyDerivedRegister, verifyHeld, verifyReview, verifyWithheld,
} from "../../scripts/refresh/verifyProposal";
import populated from "../fixtures/populated-register.json";
import { acceptanceWeek, levels, members, published, release, session, week, weekAfter, type Week } from "../helpers/containmentWeek";

import { dec11File } from "../fixtures/dec11";

// File the synthetic deals against an open AEP and MMM, preserving every other hold and note. A real note of theirs would
// retire with the synthetic hold: AEP's 424B3 of Dec 21, 2026 failed the case below in the Dec 25 release's own checks.
vi.mock("@/data/universe/pending-filings.json", async original => {
  const { default: register } = await original<{ default: PendingFilings }>();
  const others = (row: { ticker: string }) => !["AEP", "MMM"].includes(row.ticker);
  return { default: { ...register, issuers: register.issuers.filter(others), releases: register.releases.filter(others) } };
});
vi.mock("server-only", () => ({}));

const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);
const none = { count: 0, example: null };
const expected = new Set(directory.map((r) => r.cik_str)).size;
type Filing = { symbol: string; event: EventTarget };

/** This week's SEC activity: each issuer's filings, queued as the SEC step queues them. */
function activityOf(filings: readonly Filing[], previous = published.asOf, at = session) {
  return Activity.parse({ schema: 2, previous, session: at, sampled: at + "T23:00:00.000Z", digest: "a".repeat(64), expected,
    checked: expected, interrupted: false, failures: [],
    changes: [...Map.groupBy(filings, (f) => f.symbol)].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, rows]) => {
      const queue = rows.map((r) => r.event).sort((a, b) => a.accession.localeCompare(b.accession));
      return { symbol, periodic: none, deferred: none, reports: [], events: { count: queue.length, example: queue[0].accession }, queue };
    }) });
}

/** An 8-K a member filed three days before this week's close, under the SEC directory's symbol for it. */
function filing(ticker: string, n: number, items: string[], classification: EventTarget["classification"]): Filing {
  const cik = manifest.entries.find((e) => e.ticker === ticker)!.cik;
  const filed = addDays(session, -3);
  return { symbol: symbolFor(cik), event: { cik, accession: cik + "-" + session.slice(2, 4) + "-" + String(990400 + n), filed,
    accepted: filed + "T21:00:00.000Z", form: "8-K", period: filed, classification, items } };
}
/** A member's 8-K no rule covers (Item 8.01): published on the filed statements with the generic note (D6). */
const generic = (ticker: string, n: number) => filing(ticker, n, ["8.01"], "other");
/** A member's 8-K reporting a completed acquisition (Item 2.01): withholds the issuer. */
const completed = (ticker: string, n: number) => filing(ticker, n, ["2.01", "9.01"], "transaction");

/**
 * Members a test may file for: AEP, as in the review's reproduction, then others, each published, not held by the
 * committed register, not the receipt issuer and not Progressive (the acceptance week's own).
 */
async function subjects(count: number, except: readonly string[] = []) {
  const { audit } = await release();
  const held = new Set(published.issuers.map((i) => i.ticker));
  const free = (t: string) => isMember(t) && !held.has(t) && !RECEIPT_ISSUERS.includes(t) && t !== "PGR" && !except.includes(t);
  const rest = audit.headlines.map((h) => h.ticker).filter((t) => t !== "AEP" && free(t)).sort();
  const picked = [...(free("AEP") ? ["AEP"] : []), ...rest].slice(0, count);
  expect(picked).toHaveLength(count);
  return picked;
}

/**
 * The week as the stage runs it: the SEC review against the committed register, the comparison (`w`, else a week whose
 * models do not change), the containment, and the register stageData writes (nextRegister over all three and the Terminal
 * rows main published). No report is read, so no issuer's saved statements change.
 */
async function staged(filings: readonly Filing[], w?: Week) {
  const { audit, screen } = await release();
  const activity = activityOf(filings);
  const documents = Buffer.from(JSON.stringify([]));
  const review = reviewTransactions(activity, [], published);
  expect(review.site).toEqual([]);
  const compared = w ?? week(audit);
  const decision = contain(session, reviewChanges(compared, review.withheld), published, levels(compared.gates), members);
  expect(decision.release).toEqual([]);
  const register = nextRegister(session, { pending: review.pending, releases: review.filedBasis, statements: {} }, published,
    { date: published.asOf, rows: screen.rows }, decision.checks);
  return { activity, documents, review, week: compared, register };
}
type Staged = Awaited<ReturnType<typeof staged>>;

/** Every register check the verifier ran before this change, in main()'s order (verifyProposal.ts). */
async function checksBefore(stage: Staged, proposed: PendingFilings) {
  const review = verifyReview({ digest: sha(stage.documents), documents: stage.documents, activity: stage.activity,
    priorRegister: published, eventReviews: JSON.parse(JSON.stringify(stage.review.reviews)), events: stage.review.digest });
  await verifyHeld(proposed, published, () => null);
  const withheld = verifyWithheld(stage.activity, published, stage.review.withheld);
  verifyGates(published, proposed, stage.week.gates, stage.week.coverageChanges);
  const contained = verifyContainment(proposed, published, reviewChanges(stage.week, withheld), levels(stage.week.gates), members);
  return { review, contained };
}
/**
 * The verifier's register checks now: the same, then the register derived from what they rebuilt. `statements` is each
 * issuer's coverage: by default none, as no report is read and no statements change.
 */
async function verify(stage: Staged, proposed: PendingFilings, statements: (ticker: string) => Coverage | null = () => null) {
  const { review, contained } = await checksBefore(stage, proposed);
  return verifyDerivedRegister(proposed, { session, review, priorRegister: published, statements, checks: contained.checks });
}
const edited = (register: PendingFilings, change: (r: PendingFilings) => void) => {
  const copy = structuredClone(register);
  change(copy);
  return PendingFilings.parse(copy);
};
const byTicker = (a: { ticker: string }, b: { ticker: string }) => a.ticker.localeCompare(b.ticker);

describe("a note or hold the week's review requires (review of 9fd1a964)", () => {
  it("rejects a register that omits a member's generic note (D6)", async () => {
    const [ticker] = await subjects(1);
    const note = generic(ticker, 1);
    const stage = await staged([note]);
    expect(stage.review.filedBasis.map((f) => [f.ticker, f.event.accession])).toEqual([[ticker, note.event.accession]]);
    expect(stage.register.releases.filter((r) => r.event.accession === note.event.accession)).toEqual([{ ticker, ...note }]);
    expect(noteTitle(note.event)).toBe("SEC filing");
    const omitted = edited(stage.register, (r) => { r.releases = r.releases.filter((x) => x.event.accession !== note.event.accession); });
    // The gap: every check before this change passes the register without the note.
    await expect(checksBefore(stage, omitted)).resolves.toBeDefined();
    // The register the stage writes passes, and is the one the verifier derives; the one without the note does not.
    await expect(verify(stage, stage.register)).resolves.toEqual(stage.register);
    await expect(verify(stage, omitted)).rejects.toThrow(ticker + " " + note.event.accession +
      " (8-K) must be noted on the filed statements, but the proposed register omits the note");
  }, 180_000);

  it("rejects a register that omits the issuer hold an Item 2.01 8-K gives", async () => {
    const [ticker] = await subjects(1);
    const deal = completed(ticker, 2);
    const stage = await staged([deal]);
    expect(stage.review.pending.map((p) => [p.ticker, p.event.accession])).toContainEqual([ticker, deal.event.accession]);
    const hold = stage.register.issuers.find((i) => i.ticker === ticker)!;
    expect(hold.events).toEqual([deal]);
    const omitted = edited(stage.register, (r) => { r.issuers = r.issuers.filter((i) => i.ticker !== ticker); });
    await expect(checksBefore(stage, omitted)).resolves.toBeDefined();
    await expect(verify(stage, stage.register)).resolves.toEqual(stage.register);
    await expect(verify(stage, omitted)).rejects.toThrow(ticker + " must be withheld for " + deal.event.accession +
      " (8-K), but the proposed register omits the hold");
  }, 180_000);

  it("rejects a fabricated hold or pending filing and an altered note, and names each", async () => {
    const [noted, withheld, stray] = await subjects(3);
    const note = generic(noted, 3), deal = completed(withheld, 4);
    const stage = await staged([note, deal]);
    await expect(verify(stage, stage.register)).resolves.toEqual(stage.register);
    const { screen } = await release();

    // A hold no filing or check calls for, at the values the release published, so every check before this change passes.
    const fake = completed(stray, 5);
    const row = screen.rows.find((r) => r.ticker === stray)!;
    const fabricated = edited(stage.register, (r) => {
      r.issuers = [...r.issuers, { ticker: stray, held: { asOf: published.asOf, price: row.price, value: row.value, method: row.method,
        gap: row.gap }, events: [fake] }].sort(byTicker);
    });
    await expect(checksBefore(stage, fabricated)).resolves.toBeDefined();
    await expect(verify(stage, fabricated)).rejects.toThrow(stray + " is withheld for " + fake.event.accession +
      " (8-K), but no unresolved filing or failed check withholds it");

    // A filing the review never saw, added to a hold it does call for.
    const extra = completed(withheld, 6);
    const padded = edited(stage.register, (r) => { r.issuers.find((i) => i.ticker === withheld)!.events.push(extra); });
    await expect(checksBefore(stage, padded)).resolves.toBeDefined();
    await expect(verify(stage, padded)).rejects.toThrow(withheld + " " + extra.event.accession +
      " (8-K) is listed as awaiting review, but the review leaves no such filing unresolved");

    // The note's filing altered so every page words it as a plain earnings release ("Results announcement only").
    const relabelled = edited(stage.register, (r) => {
      Object.assign(r.releases.find((x) => x.event.accession === note.event.accession)!.event, { items: ["2.02", "9.01"], classification: "results" });
    });
    expect(noteTitle(relabelled.releases.find((x) => x.event.accession === note.event.accession)!.event)).toBe("Earnings release");
    await expect(checksBefore(stage, relabelled)).resolves.toBeDefined();
    await expect(verify(stage, relabelled)).rejects.toThrow(noted + " " + note.event.accession +
      " (8-K) note differs from the review's filing: event.classification, event.items");
    // Or dated earlier, so a report already saved would retire it.
    const backdated = edited(stage.register, (r) => {
      Object.assign(r.releases.find((x) => x.event.accession === note.event.accession)!.event,
        { filed: addDays(session, -60), accepted: addDays(session, -60) + "T21:00:00.000Z", period: addDays(session, -60) });
    });
    await expect(verify(stage, backdated)).rejects.toThrow(noted + " " + note.event.accession +
      " (8-K) note differs from the review's filing: event.accepted, event.filed, event.period");

    // A filing pending review listed as a note instead releases its issuer: the schema allows it, the derived register not.
    const released = edited(stage.register, (r) => {
      r.issuers = r.issuers.filter((i) => i.ticker !== withheld);
      r.releases = [...r.releases, { ticker: withheld, ...generic(withheld, 4) }]
        .sort((a, b) => (a.symbol + "/" + a.event.accession).localeCompare(b.symbol + "/" + b.event.accession, "en-US"));
    });
    const differences = registerDifferences(released, stage.register);
    expect(differences).toContain(withheld + " must be withheld for " + deal.event.accession + " (8-K), but the proposed register omits the hold");
    expect(differences).toContain(withheld + " " + deal.event.accession + " (8-K) is noted on the filed statements, but the derived register has no current note for it");
  }, 240_000);
});

describe("an issuer contained for its own model (PR #33) and withheld for a filing", () => {
  it("derives the containment the verifier rebuilds beside the filings, so neither can be dropped", async () => {
    const one = await acceptanceWeek();
    const { changer, gate } = one;
    const [noted] = await subjects(1, [changer]);
    const note = generic(noted, 7), deal = completed(changer, 8);
    const stage = await staged([note, deal], one.week);
    // The method change contains the changer, which its Item 2.01 8-K withholds too: one entry, with both.
    const both = stage.register.issuers.find((i) => i.ticker === changer)!;
    expect(both.events).toEqual([deal]);
    expect(both.checks!.map(checkKey)).toContain("method/method");
    expect(stage.register.issuers.find((i) => i.ticker === "PGR")!.checks!.map(checkKey)).toContain("check/" + gate);
    await expect(verify(stage, stage.register)).resolves.toEqual(stage.register);

    // Its filing dropped and its containment kept: verifyContainment passes, the derived register does not.
    const dropped = edited(stage.register, (r) => { r.issuers.find((i) => i.ticker === changer)!.events = []; });
    await expect(checksBefore(stage, dropped)).resolves.toBeDefined();
    await expect(verify(stage, dropped)).rejects.toThrow(changer + " " + deal.event.accession + " (8-K) awaits review and must withhold " +
      changer + ", but the proposed register omits it");
    // Progressive's containment dropped: verifyContainment already rejects it, and the derived register names it too.
    const uncontained = edited(stage.register, (r) => { r.issuers = r.issuers.filter((i) => i.ticker !== "PGR"); });
    await expect(checksBefore(stage, uncontained)).rejects.toThrow("PGR failed check/" + gate + " this run but is not contained");
    expect(registerDifferences(uncontained, stage.register).join("; ")).toMatch(new RegExp("^PGR must be withheld for .*check check/" +
      gate.replace(/[.:]/g, "\\$&") + ".*, but the proposed register omits the hold"));
  }, 240_000);
});

describe("entries carried from main's register", () => {
  // A published register with seven held issuers and two notes (every value and accession a fixture), a week with no
  // new filings, and saved statements that now cover ITW and Apple: their hold and note retire, the rest carry exactly.
  const prior = PendingFilings.parse(populated);
  const next = weekAfter(prior.asOf);
  const review = reviewTransactions(activityOf([], prior.asOf, next), [], prior);
  const covered = new Set(["ITW", "AAPL"]);
  const statements = (ticker: string) => covered.has(ticker) ? { covers: { form: "10-Q", accession: "0000000001-27-000001", period: "2026-12-31" } } : null;
  const derive = () => derivedRegister(next, review, prior, [], statements, {});

  it("carries each hold and note the statements do not reflect, and retires the rest", () => {
    const derived = derive();
    expect(derived.issuers.map((i) => i.ticker)).toEqual(prior.issuers.map((i) => i.ticker).filter((t) => !covered.has(t)));
    expect(derived.issuers).toEqual(prior.issuers.filter((i) => !covered.has(i.ticker)));
    expect(derived.releases).toEqual(prior.releases.filter((r) => !covered.has(r.ticker)));
    expect(registerDifferences(derived, derived)).toEqual([]);
  });

  it("rejects a retired hold or note kept, and a carried one dropped", () => {
    const derived = derive();
    const itw = prior.issuers.find((i) => i.ticker === "ITW")!;
    const stale = PendingFilings.parse({ ...derived, issuers: [...derived.issuers, itw].sort(byTicker), releases: prior.releases });
    const apple = prior.releases.find((r) => r.ticker === "AAPL")!;
    expect(registerDifferences(stale, derived)).toEqual([
      "AAPL " + apple.event.accession + " (8-K) is noted on the filed statements, but the derived register has no current note for it",
      "ITW is withheld for " + itw.events.map((e) => e.event.accession + " (" + e.event.form + ")").join(", ") +
        ", but no unresolved filing or failed check withholds it",
    ]);
    const pld = derived.releases.find((r) => r.ticker === "PLD")!;
    expect(registerDifferences(PendingFilings.parse({ ...derived, releases: [] }), derived))
      .toEqual(["PLD " + pld.event.accession + " (8-K) must be noted on the filed statements, but the proposed register omits the note"]);
    const apd = derived.issuers.find((i) => i.ticker === "APD")!;
    expect(registerDifferences(PendingFilings.parse({ ...derived, issuers: derived.issuers.filter((i) => i !== apd) }), derived))
      .toEqual(["APD must be withheld for " + apd.events[0].event.accession + " (8-K), but the proposed register omits the hold"]);
    // A held value changed, or a register dated for another session, is named too.
    const moved = structuredClone(derived);
    moved.issuers.find((i) => i.ticker === "APD")!.held!.value = 1;
    expect(registerDifferences(PendingFilings.parse(moved), derived)).toEqual(["APD held values differ from the ones last published"]);
    expect(registerDifferences(PendingFilings.parse({ ...derived, asOf: weekAfter(next) }), derived))
      .toEqual(["The proposed register is dated " + weekAfter(next) + ", the derived one " + next]);
  });
});

describe("a hold retired on the candidate's own statements (review of cc4e8ed3)", () => {
  const onMain = (t = "AEP"): SavedStatements => JSON.parse(dec11File(t)).financials;
  /** The last quarter's revenue, the figure the review re-dated. */
  const revenue = (s: SavedStatements) =>
    (s.quarterly!.incomeStatements.at(-1) as { revenue: { source: { filing: number; start: string; end: string } } }).revenue.source;
  const only = (statements: SavedStatements, ticker = "AEP") => (t: string) => t === ticker ? statements : null;
  const coverageOf = (candidate: SavedStatements, activity: Activity, read: { cik: string; accession: string }[] = [], ticker = "AEP") =>
    proposalCoverage({ activity, read, candidate: only(candidate, ticker), published: only(onMain(ticker), ticker), session, tickers: [ticker] });

  it("keeps the AEP hold a re-dated figure in its saved 10-Q retired", async () => {
    expect(await subjects(1)).toEqual(["AEP"]);
    const deal = completed("AEP", 9);
    const stage = await staged([deal]);
    expect(stage.register.issuers.find((i) => i.ticker === "AEP")!.events).toEqual([deal]);
    const omitted = edited(stage.register, (r) => { r.issuers = r.issuers.filter((i) => i.ticker !== "AEP"); });
    const saved = onMain();
    expect(saved.filings[revenue(saved).filing]).toEqual({ accession: "0000004904-26-000072", form: "10-Q", filed: "2026-10-28" });
    // The review's reproduction: only the last quarter's revenue re-dated, to end the day the 8-K was filed.
    const forged = onMain();
    revenue(forged).end = deal.event.filed;
    // As cc4e8ed3 composed it, coverage from the candidate's own statements retired the hold, so leaving it out passed.
    await expect(verify(stage, omitted, (t) => t === "AEP" ? statementBasis(forged) : null)).resolves.toEqual(omitted);
    // Now the figure's dates are checked first: it ends after the 10-Q it cites was filed.
    expect(() => coverageOf(forged, stage.activity)("AEP")).toThrow("AEP 10-Q 0000004904-26-000072 has a figure ending " +
      deal.event.filed + ", after the filing was filed (2026-10-28)");
    // Re-dating the filing too still cannot change a quiet issuer's basis.
    const redated = onMain();
    revenue(redated).end = deal.event.filed;
    redated.filings = redated.filings.map((f) => f.accession === "0000004904-26-000072" ? { ...f, filed: deal.event.filed } : f);
    expect(() => coverageOf(redated, stage.activity)).toThrow("statement date");
    const coverage = coverageOf(onMain(), stage.activity);
    expect(coverage("AEP")).toEqual({ covers: { form: "10-Q", accession: "0000004904-26-000072", period: "2026-09-30" } });
    await expect(verify(stage, omitted, coverage)).rejects.toThrow("AEP must be withheld for " + deal.event.accession +
      " (8-K), but the proposed register omits the hold");
    await expect(verify(stage, stage.register, coverage)).resolves.toEqual(stage.register);
  }, 180_000);

  // AEP's own 10-Q for that quarter is never read since its utility figures were reviewed through Sep 30
  // (reviewedFigures.ts): the review's case is shown on MMM, an issuer with no reviewed figures, and AEP's refusal last.
  it("retires it on a 10-Q the SEC activity lists and the proposal read, and on nothing less", async () => {
    const t = "MMM";
    const deal = completed(t, 13);
    const stage = await staged([deal]);
    const omitted = edited(stage.register, (r) => { r.issuers = r.issuers.filter((i) => i.ticker !== t); });
    // A 10-Q for a quarter ending the day the 8-K was filed, filed the day before this week's close, and read: the
    // candidate's statements cite it, as the SEC lists it, for the quarter's revenue.
    const filed = addDays(session, -1);
    const report = { cik: deal.event.cik, accession: deal.event.cik + "-26-880001", form: "10-Q", filed, accepted: filed + "T20:00:00.000Z",
      period: deal.event.filed };
    const listing = (balance: "tied" | "failed") => Activity.parse({ ...stage.activity, changes: stage.activity.changes.map((c) =>
      c.symbol !== deal.symbol ? c : { ...c, periodic: { count: 1, example: report.accession },
        reports: [{ target: report, review: { ...report, digest: "b".repeat(64), evidence: 2, tags: ["Assets", "LiabilitiesAndStockholdersEquity"], balance } }] }) });
    const reading = (ticker: string, read = report) => {
      const candidate = onMain(ticker);
      candidate.filings = [...candidate.filings, { accession: read.accession, form: read.form, filed, accepted: read.accepted } as SavedStatements["filings"][number]];
      Object.assign(revenue(candidate), { filing: candidate.filings.length - 1, start: addDays(deal.event.filed, -90), end: deal.event.filed });
      Object.assign(candidate.quarterly!.incomeStatements.at(-1)!, { date: report.period });
      candidate.ltm.incomeStatement!.date = candidate.source!.latestFiledPeriod = report.period;
      return candidate;
    };
    const candidate = reading(t);
    const read = [report];
    const backed = coverageOf(candidate, listing("tied"), read, t);
    expect(backed(t)).toEqual({ covers: { form: "10-Q", accession: report.accession, period: deal.event.filed } });
    // The 10-Q reflects the 8-K, so the hold retires: the register without it is the one the verifier derives.
    await expect(verify(stage, omitted, backed)).resolves.toEqual(omitted);
    await expect(verify(stage, stage.register, backed)).rejects.toThrow(t + " is withheld for " + deal.event.accession +
      " (8-K), but no unresolved filing or failed check withholds it");
    // Unread reports cannot change the filing basis, including for an issuer with no pending hold.
    expect(() => coverageOf(candidate, listing("failed"), read, t)).toThrow("without a report");
    expect(() => coverageOf(candidate, listing("tied"), [], t)).toThrow("without a report");
    // AEP's 10-Q for the same quarter, read the same way, runs past its reviewed utility figures: it is refused.
    const aep = completed("AEP", 13);
    const own = { ...report, cik: aep.event.cik, accession: aep.event.cik + "-26-880001", period: aep.event.filed };
    const { activity: aepActivity } = await staged([aep]);
    const aepWeek = Activity.parse({ ...aepActivity, changes: aepActivity.changes.map((c) =>
      c.symbol !== aep.symbol ? c : { ...c, periodic: { count: 1, example: own.accession },
        reports: [{ target: own, review: { ...own, digest: "b".repeat(64), evidence: 2, tags: ["Assets", "LiabilitiesAndStockholdersEquity"], balance: "tied" } }] }) });
    // On e020512b this read was accepted: the statements cover the report.
    expect(() => coverageOf(reading("AEP", own), aepWeek, [own])).toThrow("AEP 10-Q for " + own.period +
      " runs past reviewed figures (utility through 2026-09-30), but the candidate reads it");
  }, 180_000);
});

describe("a review that holds the whole release (review of cc4e8ed3)", () => {
  it("fails the replay, whatever the register says", async () => {
    // An Item 2.01 8-K from the issuer the public receipt values directly: the stage stops (liveFilings.ts checkActivity),
    // and the issuer cannot be withheld, so the replay's register is the one main published.
    expect(RECEIPT_ISSUERS).toContain("HCA");
    const deal = completed("HCA", 10);
    const activity = activityOf([deal]);
    const documents = Buffer.from(JSON.stringify([]));
    const review = reviewTransactions(activity, [], published);
    expect(review.site).toEqual([expect.stringContaining(deal.event.accession)]);
    expect(review.site[0]).toMatch(/issuer anchors the public receipt$/);
    // Nothing of HCA's is pending: whatever is, the published register already held, as a week without the filing has it.
    expect(review.pending).toEqual(reviewTransactions(activityOf([]), [], published).pending);
    expect(JSON.stringify(review.pending)).not.toContain(deal.event.accession);
    const { screen } = await release();
    const register = nextRegister(session, { pending: review.pending, releases: review.filedBasis, statements: {} }, published,
      { date: published.asOf, rows: screen.rows }, {});
    // The derived register agrees with it, so only the replay can stop the proposal.
    await expect(verifyDerivedRegister(register, { session, review, priorRegister: published, statements: () => null, checks: {} }))
      .resolves.toEqual(register);
    expect(() => verifyReview({ digest: sha(documents), documents, activity, priorRegister: published,
      eventReviews: JSON.parse(JSON.stringify(review.reviews)), events: review.digest }))
      .toThrow("The week's filing review holds the release: " + review.site.join("; "));
  }, 180_000);
});

describe("a register that differs only in order or date (review of cc4e8ed3)", () => {
  it("names the issuer and the filings listed in another order", async () => {
    const [ticker] = await subjects(1);
    const first = completed(ticker, 11), second = completed(ticker, 12);
    const stage = await staged([second, first]);
    expect(stage.register.issuers.find((i) => i.ticker === ticker)!.events).toEqual([first, second]);
    const reversed = edited(stage.register, (r) => { r.issuers.find((i) => i.ticker === ticker)!.events.reverse(); });
    const named = ticker + " lists its filings as " + second.symbol + "/" + second.event.accession + ", " + first.symbol + "/" +
      first.event.accession + ", the derived register as " + first.symbol + "/" + first.event.accession + ", " + second.symbol + "/" + second.event.accession;
    expect(registerDifferences(reversed, stage.register)).toEqual([named]);
    await expect(verify(stage, reversed)).rejects.toThrow(named);
  }, 180_000);
});

it("runs in the proposal verifier after containment, on the review it replayed", () => {
  const source = readFileSync("scripts/refresh/verifyProposal.ts", "utf8");
  const run = source.slice(source.indexOf("async function main()"));
  expect(run).toMatch(/const review=verifyReview\(/);
  expect(run).toMatch(/const review=verifyReview\(\{[^]*events:z\.string\(\)\.parse\(report\.events\)\}\);/);
  // Every consumer of the statements takes the backed coverage, never the candidate's own (review of cc4e8ed3).
  expect(run).toMatch(/const coverage=proposalCoverage\(\{activity:sec\.activity,read:report\.filings,candidate:company,published:onMain,session:snapshot\.date,\s*tickers:\[\.\.\.members,\.\.\.requiredOutsidePeers\(members\)\],savedIssues\}\);/);
  expect(run).toMatch(/await verifyHeld\(register,priorRegister,coverage\);/);
  // Newly carried issuers (carried.ts) count toward the limit with the newly contained.
  expect(run).toMatch(/\{gates,statements:coverage\},members\.length,carried\.newly\)/);
  // And so do the issuers it holds a share split of (verifySplits), with the rest.
  expect(run).toMatch(/\.\.\.savedIssues,\.\.\.splitCheck\.issues\],\s*\{gates,statements:coverage\},members\.length,carried\.newly\)/);
  expect(run).not.toMatch(/statementBasis\(/);
  // The stage backs its coverage the same way, so the register both derive is the same.
  const stage = readFileSync("scripts/refresh/liveStage.ts", "utf8");
  expect(stage).toMatch(/const coverage=backedStatements\(\{candidate:t=>snapshots\[t\] \?\? filingData\[t\] \?\? null,published:t=>before\[t\]\?\.financials \?\? publishedOutside\[t\] \?\? null,/);
  expect(stage).not.toMatch(/statementBasis\(/);
  // A member contained for its own filing data is carried, derived by both from the same issues (carried.ts filingCarries).
  // So is one whose share split the run holds (splitReview.ts), which both decide on their own: the stage from its captured
  // histories, the verifier from the evidence's (verifySplits).
  expect(stage).toMatch(/const filingContained=filingCarries\(session,\[\.\.\.unmapped\.map\(unmappedIssue\),\.\.\.savedIssues,\.\.\.splitIssues\],published,\s*levelsFor\(\{\}\)\.statements,rejected\);/);
  // The carries go into the derived register with the containment (carried.ts verifyCarried, through nextRegister).
  expect(run).toMatch(/const filingContained=filingCarries\(snapshot\.date,\[\.\.\.unmapped\.map\(unmappedIssue\),\.\.\.savedIssues,\.\.\.splitCheck\.issues\],priorRegister,coverage,rejected\);\s*const carried=await verifyCarriedRelease\(\{tree,session:snapshot\.date,register,priorRegister,sec,periods,contained:filingContained\}\);[^]*const contained=verifyContainment\([^]*await verifyDerivedRegister\(register,\{session:snapshot\.date,review,priorRegister,statements:coverage,checks:contained\.checks,\s*carries:carried\.carries\}\);[^]*settle\(decision\)/);
});
