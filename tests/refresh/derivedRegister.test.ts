// The proposal verifier derives the whole register itself (Astra 6.3 review of 9fd1a964). Before, it replayed the week's
// review, rebuilt the held values and containment, and checked every entry the proposed register kept, but never that the
// register kept every entry the review requires. A proposal that left out a member's generic note (owner decision D6),
// or the issuer hold an Item 2.01 8-K gives, passed verifyReview, verifyHeld, verifyWithheld and verifyContainment. Now the
// verifier writes the register as the stage writes it (nextRegister) and requires the proposal to equal it exactly. Each
// week is synthetic, built on whichever release is committed (tests/helpers/containmentWeek.ts); every accession is a fixture.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { sha } from "@/data/contentDigest";
import { noteTitle } from "@/data/universe/filingHolds";
import manifest from "@/data/universe/manifest.json";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { contain, verifyContainment, verifyGates } from "../../scripts/refresh/containment";
import { reviewChanges } from "../../scripts/refresh/liveStage";
import {
  checkKey, isMember, nextRegister, PendingFilings, RECEIPT_ISSUERS, symbolFor,
} from "../../scripts/refresh/pendingFilings";
import { Activity } from "../../scripts/refresh/secActivity";
import type { EventTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";
import {
  derivedRegister, registerDifferences, verifyDerivedRegister, verifyHeld, verifyReview, verifyWithheld,
} from "../../scripts/refresh/verifyProposal";
import populated from "../fixtures/populated-register.json";
import { acceptanceWeek, levels, members, published, release, session, week, weekAfter, type Week } from "../helpers/containmentWeek";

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
    priorRegister: published, eventReviews: JSON.parse(JSON.stringify(stage.review.reviews)) });
  await verifyHeld(proposed, published, () => null);
  const withheld = verifyWithheld(stage.activity, published, stage.review.withheld);
  verifyGates(published, proposed, stage.week.gates, stage.week.coverageChanges);
  const contained = verifyContainment(proposed, published, reviewChanges(stage.week, withheld), levels(stage.week.gates), members);
  return { review, contained };
}
/** The verifier's register checks now: the same, then the register derived from what they rebuilt. */
async function verify(stage: Staged, proposed: PendingFilings) {
  const { review, contained } = await checksBefore(stage, proposed);
  return verifyDerivedRegister(proposed, { session, review, priorRegister: published, statements: () => null, checks: contained.checks });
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
    expect(differences).toContain(withheld + " " + deal.event.accession + " (8-K) is noted on the filed statements, but the review notes no such filing");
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
      "AAPL " + apple.event.accession + " (8-K) is noted on the filed statements, but the review notes no such filing",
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
      .toEqual(["The proposed register's order or date differs from the derived one"]);
  });
});

it("runs in the proposal verifier after containment, on the review it replayed", () => {
  const source = readFileSync("scripts/refresh/verifyProposal.ts", "utf8");
  const run = source.slice(source.indexOf("async function main()"));
  expect(run).toMatch(/const review=verifyReview\(/);
  expect(run).toMatch(/const contained=verifyContainment\([^]*await verifyDerivedRegister\(register,\{session:snapshot\.date,review,priorRegister,statements:saved,checks:contained\.checks\}\);[^]*settle\(decision\)/);
});
