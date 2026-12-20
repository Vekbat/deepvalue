// One company's problem never holds the whole release (owner policy, Dec 20 2026). A member whose SEC identity the
// directory no longer confirms, or whose reviewed mapping rule stopped applying, is carried forward: every surface shows
// exactly what its last good release published, flagged with the reason and the date its values are from, while every
// other member updates. The proposal verifier derives the same carries from the evidence and main's release alone and
// rejects any other. An outside peer's or the receipt issuer's identity, and more than the containment limit of issuers
// newly contained or carried together, still hold the whole release.
//
// The trigger (weekly run 50550624715, Dec 18 2026): the SEC directory listed SYY under Sysco Holdings Corp (CIK 2134688)
// after an 8-K12B filed Dec 16, and the release stopped at "Check and map SEC reports" because of that one company.
// Nothing here names a value of the committed release: expectations are read from whichever release is committed.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import savedRegister from "@/data/universe/pending-filings.json";
import savedStore from "@/data/universe/carried.json";
import manifest from "@/data/universe/manifest.json";
import { lastSession } from "@/data/reference/exchangeCalendar";
import {
  CARRY_ESCALATION_WEEKS, carriedFlag, carriedIssuers, day, holdLead, holdNote, holdSummary, holdTitle, rowHold, type FilingHold,
  type FilingRegister,
} from "@/data/universe/filingHolds";
import { carriedCompany, carriedRow } from "@/data/universe/carried";
import { buildSnapshot } from "@/terminal/data";
import directory from "../../scripts/refresh/issuer-baseline.json";
import {
  CarriedStore, carriedSummary, carryReasons, nextCarry, nextStore, newlyCarried, verifyCarried, verifyCarriedActivity,
  type CarrySources,
} from "../../scripts/refresh/carried";
import { contain, verifyContainment } from "../../scripts/refresh/containment";
import { ReviewHold } from "../../scripts/refresh/holds";
import { checkActivity } from "../../scripts/refresh/liveFilings";
import { checkCarriedRow, checkCarriedStore } from "../../scripts/refresh/manifest";
import { overrideHolds, pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import { carriedReview, isMember, nextRegister, PendingFilings, publishedHeadlines, RECEIPT_ISSUERS } from "../../scripts/refresh/pendingFilings";
import { proposalReview } from "../../scripts/refresh/proposalReview";
import { Activity, inspectActivity, windowComplete } from "../../scripts/refresh/secActivity";
import { SecProbeReport, type Identity } from "../../scripts/refresh/secProbe";
import { derivedRegister, registerDifferences } from "../../scripts/refresh/verifyProposal";

vi.mock("server-only", () => ({}));

const published = PendingFilings.parse(savedRegister);
const priorStore = CarriedStore.parse(savedStore);
const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * 864e5).toISOString().slice(0, 10);
const weekAfter = (date: string) => lastSession(addDays(date, 7));
/** The published release, and this week's session after it. */
const previous = published.asOf, session = weekAfter(previous);
const expected = new Set(directory.map(r => r.cik_str)).size;
const cikOf = (symbol: string) => String(directory.find(r => r.ticker === symbol)!.cik_str).padStart(10, "0");
const members = manifest.entries.length;

/** What the SEC directory listed for SYY on Dec 18 2026, and the successor's 8-K12B. */
const SYY: Identity = {
  ticker: "SYY", cik: cikOf("SYY"), listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }],
  filing: { form: "8-K12B", accession: "0001104659-26-137625", filed: "2026-12-16" },
};
/** A week's SEC submissions: every pinned CIK read but those whose identity was not confirmed (`carried`). */
function activity(carried: readonly string[], at = session, before = previous): Activity {
  return Activity.parse({
    schema: 2, previous: before, session: at, sampled: at + "T23:00:00.000Z", digest: "a".repeat(64),
    expected, checked: expected - carried.length, interrupted: false, failures: [], ...(carried.length ? { carried } : {}), changes: [],
  });
}
/** What the SEC probe hands the filing review: each identity not confirmed is a blocker, its CIK's submissions unread. */
function probe(identities: readonly Identity[], carried: readonly string[] = identities.map(i => i.ticker), at = session, before = previous) {
  return SecProbeReport.parse({
    schema: 1, success: true, invalid: false, retryable: false, retrieved: at + "T22:00:00.000Z", digest: "b".repeat(64),
    expected: directory.length, matched: directory.length - identities.length, blockers: identities.map(i => i.ticker),
    ...(identities.length ? { identities } : {}), error: null, activity: activity(carried, at, before),
  });
}
/** Each pinned issuer's saved period (its statements' latest filed period), as the stage reads it from the candidate. */
const savedPeriods: Record<string, string | undefined> = Object.fromEntries(Object.keys(pinnedPeriods).map(t =>
  [t, JSON.parse(readFileSync(join("src/data/demo", t + ".json"), "utf8")).financials.source.latestFiledPeriod]));
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Main's release: its Terminal rows and company files, what a carry that starts this week keeps. */
let world: Promise<{ rows: Awaited<ReturnType<typeof buildSnapshot>>["rows"]; sources: CarrySources }> | undefined;
const release = () => (world ??= buildSnapshot().then(({ rows, date }) => {
  expect(date).toBe(previous);
  return { rows, sources: {
    company: (t: string) => readFileSync(join("src/data/demo", t + ".json"), "utf8"),
    row: (t: string) => rows.find(r => r.ticker === t),
  } };
}));
/** This week's register and store for `sec` and `periods`, built as the stage builds them (stageData.ts). */
async function stage(sec: ReturnType<typeof probe>, periods = savedPeriods, prior = published, store = priorStore, at = session) {
  const { rows, sources } = await release();
  const { reasons, release: holds } = carryReasons(sec, periods);
  expect(holds).toEqual([]);
  const carries = nextCarry(at, reasons, prior, sources);
  const kept = Object.fromEntries(prior.issuers.filter(i => i.checks).map(i => [i.ticker, i.checks!]));
  const register = nextRegister(at, carriedReview(prior), prior, { date: prior.asOf, rows }, kept, carries);
  return { carries, register, store: nextStore(at, carries, store, sources), rows, sources, kept };
}
const issuer = (register: PendingFilings, ticker: string) => register.issuers.find(i => i.ticker === ticker)!;

describe("SYY, whose SEC identity changed (Dec 18 2026)", () => {
  it("passes the SEC step with SYY's submissions alone left unread (it held the whole release on main)", () => {
    // On main the probe reported this directory as a failure and checkActivity threw "SEC identity verification incomplete".
    const sec = probe([SYY]);
    const checked = checkActivity(sec, previous, session, [], undefined, published);
    expect(checked.sec.identities).toEqual([SYY]);
    expect(sec.activity!.carried).toEqual(["SYY"]);
    expect(windowComplete(sec.activity!)).toBe(true);
    expect(carryReasons(sec)).toEqual({ reasons: { SYY: [{ kind: "identity", symbol: "SYY", cik: SYY.cik, listed: SYY.listed, filing: SYY.filing }] },
      release: [] });
  });

  it("carries SYY with the published release's values and flag; every other member is updated", async () => {
    const { carries, register, store, rows } = await stage(probe([SYY]));
    const text = readFileSync("src/data/demo/SYY.json", "utf8");
    const row = rows.find(r => r.ticker === "SYY")!;
    expect(carries).toEqual({ SYY: { since: session, reasons: carryReasons(probe([SYY])).reasons.SYY,
      from: { asOf: previous, snapshot: sha(text), row: digest(json(row)) } } });
    // Only SYY joins the register; whatever the published register already held is unchanged.
    expect(register.issuers.map(i => i.ticker)).toEqual([...published.issuers.map(i => i.ticker), "SYY"].sort());
    expect(register.issuers.filter(i => i.carry).map(i => i.ticker)).toEqual(["SYY"]);
    const syy = issuer(register, "SYY");
    expect(syy.held).toEqual({ asOf: previous, price: row.price, value: row.value, method: row.method, gap: row.gap });
    expect(syy.events).toEqual([]);
    expect(Object.keys(store.issuers)).toEqual(["SYY"]);
    expect(store.issuers.SYY.company).toBe(text);
    expect(store.issuers.SYY.row).toEqual(json(row));
    expect(newlyCarried(carries, session)).toEqual(["SYY"]);

    // What every surface shows: the published row and company file exactly, flagged and dated.
    const hold = syy as unknown as FilingHold;
    const note = "Not updated this week: SEC now lists SYY under a different registrant (Sysco Holdings Corp, CIK 2134688) after an " +
      "8-K12B on Dec 16, 2026; the model waits for the successor's filings. Values are as of " + day(previous) + ".";
    expect(holdNote(hold, session)).toBe(note);
    const shown = await carriedRow(hold, store as never);
    expect(shown).toEqual({ ...json(row), state: "review", note, carriedAsOf: previous });
    expect(rowHold(shown!, register as FilingRegister)).toBe(hold);
    expect(await carriedCompany(hold, store as never)).toEqual(JSON.parse(text));
    expect(holdTitle(hold, session)).toBe("Not updated this week: values as of " + day(previous));
    expect(holdLead(hold, session)).toBe("Not updated this week. Values are as of " + day(previous) + ".");
    expect(holdSummary(hold, session)).toBe("Not updated this week. Values as of " + day(previous) + ", pending SEC identity review.");
    expect(carriedIssuers(register as FilingRegister)).toEqual([{ ticker: "SYY", asOf: previous, since: session }]);
    // The release's own checks (manifest.ts) accept exactly these values.
    expect(checkCarriedStore(register, store, session)).toEqual(store);
    expect(() => checkCarriedRow(shown, syy, store, session)).not.toThrow();
    expect(() => checkCarriedRow({ ...shown, price: (row.price ?? 0) + 1 }, syy, store, session)).toThrow(/differs from the one last published/);
    expect(() => checkCarriedStore(register, { ...store, issuers: {} }, session)).toThrow(/differ from the issuers carried/);
    expect(carriedSummary(carries, session)).toContain("**SYY** · carried this run · values as of " + previous + " · identity/SYY");
  }, 120_000);

  it("is derived again by the verifier, which rejects any other carry or carried value", async () => {
    const sec = probe([SYY]);
    const { register, store, sources } = await stage(sec);
    const base = { session, register, prior: published, sec, periods: savedPeriods, store, priorStore, sources };
    expect(verifyCarried(base).newly).toEqual(["SYY"]);

    const edit = (change: (r: PendingFilings) => void) => { const r = structuredClone(register); change(r); return r; };
    const carry = (r: PendingFilings) => issuer(r, "SYY").carry!;
    const rejects = (input: Partial<typeof base>, message: RegExp) => expect(() => verifyCarried({ ...base, ...input })).toThrow(message);
    rejects({ register: edit(r => { carry(r).from!.snapshot = "0".repeat(64); }) }, /SYY carry differs/);
    rejects({ register: edit(r => { carry(r).from!.row = "0".repeat(64); }) }, /SYY carry differs/);
    rejects({ register: edit(r => { const reason = carry(r).reasons[0]; if (reason.kind === "identity") reason.filing = null; }) }, /SYY carry differs/);
    rejects({ register: edit(r => { carry(r).since = previous; }) }, /carried values are not the ones it is held at|carry differs/);
    rejects({ register: edit(r => { r.issuers = r.issuers.filter(i => i.ticker !== "SYY"); }) }, /SYY identity\/SYY this run but is not carried/);
    // Another member carried without a condition this run.
    const other = manifest.entries.map(e => e.ticker).find(t => t !== "SYY" && !RECEIPT_ISSUERS.includes(t) && !register.issuers.some(i => i.ticker === t))!;
    const { rows } = await release();
    const row = rows.find(r => r.ticker === other)!;
    rejects({ register: edit(r => {
      r.issuers.push({ ticker: other, held: { asOf: previous, price: row.price, value: row.value, method: row.method, gap: row.gap }, events: [],
        carry: { since: session, reasons: [{ kind: "override", basis: pinnedPeriods.NVDA[1], through: pinnedPeriods.NVDA[0], period: null }], from: null } });
      r.issuers.sort((a, b) => a.ticker.localeCompare(b.ticker));
    }) }, new RegExp(other + " is carried without an identity or mapping condition this run"));

    // The store must hold main's published bytes: one byte more, another row value, or this week's company file is rejected,
    // even with the register's digests rewritten to match it.
    const values = (change: (s: CarriedStore) => void) => { const s = structuredClone(store); change(s); return s; };
    rejects({ store: values(s => { s.issuers.SYY.company += " "; }) }, /carried values differ from the ones last published/);
    rejects({ store: values(s => { s.issuers.SYY.row.price = Number(s.issuers.SYY.row.price) + 0.01; }) }, /carried values differ from the ones last published/);
    rejects({ store: values(s => { s.issuers = {}; }) }, /carried values differ from the ones last published/);
    const fresh = sources.company("SYY").replace(/"price":\s*([0-9.]+)/, (_, p) => '"price": ' + (Number(p) + 1));
    expect(fresh).not.toBe(sources.company("SYY"));
    rejects({ store: values(s => { s.issuers.SYY.company = fresh; }), register: edit(r => { carry(r).from!.snapshot = sha(fresh); }) },
      /SYY carry differs/);
    // The SEC submissions left unread must be SYY's alone.
    rejects({ sec: { ...sec, activity: { ...sec.activity!, carried: undefined, checked: expected } } },
      /The SEC submissions left unread differ from the identities not confirmed/);
  }, 120_000);

  it("is in the register the proposal verifier derives whole, which a proposal must equal", async () => {
    const { carries, register, rows, kept } = await stage(probe([SYY]));
    const review = carriedReview(published);
    const derive = (c = carries) => derivedRegister(session, { pending: review.pending, filedBasis: review.releases } as never, published,
      publishedHeadlines(rows), () => null, kept, c);
    expect(derive()).toEqual(register);
    expect(registerDifferences(register, derive())).toEqual([]);
    // Without its carry SYY has no other reason to be in the register: leaving it out, or changing it, is named.
    const without = PendingFilings.parse({ ...register, issuers: register.issuers.filter(i => i.ticker !== "SYY") });
    expect(registerDifferences(without, derive())).toEqual(["SYY must be withheld for carry identity/SYY, but the proposed register omits the hold"]);
    const reason = structuredClone(register);
    const syy = issuer(reason, "SYY").carry!.reasons[0];
    if (syy.kind === "identity") syy.listed = [];
    expect(registerDifferences(reason, derive())).toEqual(["SYY carry differs from this run's: identity/SYY since " + session +
      " against identity/SYY since " + session]);
    expect(registerDifferences(register, derive({}))).toEqual(["SYY is withheld for carry identity/SYY, but no unresolved filing or failed check withholds it"]);
  }, 120_000);

  it("keeps the first week's values and date while the carry continues, and escalates the flag after four weeks", async () => {
    const first = await stage(probe([SYY]));
    const next = weekAfter(session);
    // Main now serves the week-1 release: SYY's company file there took the week's quote; its carried values do not.
    const moved = first.sources.company("SYY").replace(/"price":\s*([0-9.]+)/, (_, p) => '"price": ' + (Number(p) + 1));
    const sources: CarrySources = { company: t => t === "SYY" ? moved : first.sources.company(t), row: first.sources.row };
    const sec = probe([SYY], ["SYY"], next, session);
    const { reasons } = carryReasons(sec, savedPeriods);
    const carries = nextCarry(next, reasons, first.register, sources);
    expect(carries.SYY).toEqual(issuer(first.register, "SYY").carry);
    const store = nextStore(next, carries, first.store, sources);
    expect(store.issuers.SYY).toEqual(first.store.issuers.SYY);
    expect(store.asOf).toBe(next);
    const kept = Object.fromEntries(first.register.issuers.filter(i => i.checks).map(i => [i.ticker, i.checks!]));
    const register = nextRegister(next, carriedReview(first.register), first.register, { date: session, rows: first.rows }, kept, carries);
    expect(issuer(register, "SYY").held).toEqual(issuer(first.register, "SYY").held);
    // A continuing carry is not new: it never counts toward the containment limit again.
    expect(verifyCarried({ session: next, register, prior: first.register, sec, periods: savedPeriods, store, priorStore: first.store, sources }).newly)
      .toEqual([]);
    expect(() => verifyCarried({ session: next, register, prior: first.register, sec, periods: savedPeriods,
      store: { ...store, issuers: { SYY: { ...store.issuers.SYY, company: moved } } }, priorStore: first.store, sources }))
      .toThrow(/carried values differ from the ones last published/);

    const hold = issuer(register, "SYY") as unknown as FilingHold;
    expect(holdNote(hold, next)).toMatch(new RegExp("^Not updated this week: .* Values are as of " + day(previous) + "\\.$"));
    const later = addDays(session, 7 * (CARRY_ESCALATION_WEEKS - 1));
    expect(carriedFlag(hold.carry!, addDays(later, -7))).toBe("Not updated this week");
    expect(carriedFlag(hold.carry!, later)).toBe("Not updated for " + CARRY_ESCALATION_WEEKS + " weeks");
    expect(holdNote(hold, later)).toMatch(new RegExp("^Not updated for 4 weeks: .* Values are as of " + day(previous) + "\\.$"));
  }, 120_000);

  it("withholds SYY with a note when the published release had no good values to carry", async () => {
    const { rows, sources } = await release();
    const row = rows.find(r => r.ticker === "SYY")!;
    // The published release withheld SYY for its own failed check, at a valuation published a week before it.
    const prior = PendingFilings.parse({ ...published, issuers: [...published.issuers.filter(i => i.ticker !== "SYY"),
      { ticker: "SYY", held: { asOf: addDays(previous, -7), price: row.price, value: row.value, method: row.method, gap: row.gap },
        events: [], checks: [{ kind: "sign", subject: "value", since: previous }] }].sort((a, b) => a.ticker.localeCompare(b.ticker)) });
    const sec = probe([SYY]);
    const { reasons } = carryReasons(sec, savedPeriods);
    const company = vi.fn(sources.company);
    const carries = nextCarry(session, reasons, prior, { company, row: sources.row });
    expect(carries.SYY.from).toBeNull();
    expect(company).not.toHaveBeenCalled();
    const store = nextStore(session, carries, priorStore, sources);
    expect(store.issuers).toEqual({});
    const kept = Object.fromEntries(prior.issuers.filter(i => i.checks).map(i => [i.ticker, i.checks!]));
    const register = nextRegister(session, carriedReview(prior), prior, { date: previous, rows }, kept, carries);
    const hold = issuer(register, "SYY") as unknown as FilingHold;
    expect(hold.held).toEqual(issuer(prior, "SYY").held);
    expect(holdNote(hold, session)).toMatch(/^Valuation withheld\. Not updated this week\. .*SEC now lists SYY under a different registrant/);
    expect(holdTitle(hold, session)).toBe("Valuation withheld pending SEC identity review");
    expect(await carriedRow(hold, store as never)).toBeNull();
    expect(await carriedCompany(hold, store as never)).toBeNull();
    expect(carriedIssuers(register as FilingRegister)).toEqual([{ ticker: "SYY", asOf: null, since: session }]);
    expect(verifyCarried({ session, register, prior, sec, periods: savedPeriods, store, priorStore, sources }).newly).toEqual(["SYY"]);
    expect(carriedSummary(carries, session)).toContain("no good values to carry, withheld");
  }, 120_000);
});

describe("a reviewed mapping rule that stopped applying", () => {
  it("carries that issuer alone (it held the whole release on main)", () => {
    expect(overrideHolds(savedPeriods)).toEqual([]);
    const periods = { ...savedPeriods, NVDA: "2027-01-25" };
    // On main the stage threw a ReviewHold for any of these (liveStage.ts overrideHolds).
    expect(overrideHolds(periods)).toEqual([expect.stringMatching(/^NVDA override requires review for 2027-01-25/)]);
    const [through, basis] = pinnedPeriods.NVDA;
    expect(carryReasons(probe([]), periods)).toEqual({ reasons: { NVDA: [{ kind: "override", basis, through, period: "2027-01-25" }] }, release: [] });
    expect(carryReasons(probe([]), { ...savedPeriods, NVDA: undefined }).reasons.NVDA).toEqual([{ kind: "override", basis, through, period: null }]);
    // Every pinned rule belongs to a member with a page to flag, so none of them holds the release.
    const expired = Object.fromEntries(Object.keys(pinnedPeriods).map(t => [t, "2027-06-30"]));
    expect(Object.keys(pinnedPeriods).every(t => isMember(t) && !RECEIPT_ISSUERS.includes(t))).toBe(true);
    expect(carryReasons(probe([]), expired)).toMatchObject({ release: [] });
    // Without the saved periods (the SEC step), identity only.
    expect(carryReasons(probe([]))).toEqual({ reasons: {}, release: [] });
  });

  it("is carried by the stage and verified like an identity carry", async () => {
    const sec = probe([]);
    const periods = { ...savedPeriods, NVDA: "2027-01-25" };
    const { register, store, sources } = await stage(sec, periods);
    expect(register.issuers.filter(i => i.carry).map(i => i.ticker)).toEqual(["NVDA"]);
    expect(Object.keys(store.issuers)).toEqual(["NVDA"]);
    expect(verifyCarried({ session, register, prior: published, sec, periods, store, priorStore, sources }).newly).toEqual(["NVDA"]);
    // The verifier reads the periods from the candidate: a rule that still applies carries nothing.
    expect(() => verifyCarried({ session, register, prior: published, sec, periods: savedPeriods, store, priorStore, sources }))
      .toThrow(/NVDA is carried without an identity or mapping condition this run/);
    // The proposal review names it for information only where the register carries it; otherwise it holds, as on main.
    const findings = (r?: PendingFilings) => proposalReview({ rows: [], coverageChanges: [], withheld: [], holds: [], register: r }, periods, "id", [])
      .findings.filter(f => f.step === "financials").map(f => f.severity);
    expect(findings(register)).toEqual(["info"]);
    expect(findings()).toEqual(["hold"]);
    expect(holdNote(issuer(register, "NVDA") as unknown as FilingHold, session)).toMatch(new RegExp("^Not updated this week: A reviewed " +
      "mapping rule \\(.*\\) applies through the period ended " + day(pinnedPeriods.NVDA[0]) + ", and the saved statements now run to the " +
      "period ended Jan 25, 2027; the new statements wait for the rule to be reviewed\\. Values are as of " + day(previous) + "\\.$"));
  }, 120_000);
});

describe("what still holds the whole release", () => {
  const outside = directory.find(r => !isMember(r.ticker))!;
  it("an outside peer's or the receipt issuer's SEC identity", () => {
    const peer: Identity = { ticker: outside.ticker, cik: cikOf(outside.ticker), listed: [], filing: null };
    const hca: Identity = { ticker: "HCA", cik: cikOf("HCA"), listed: [{ cik: "0009999999", title: null }], filing: null };
    for (const [identity, reason] of [[peer, /an outside peer feeds the peer medians/], [hca, /it anchors the public receipt/]] as const) {
      const sec = probe([identity]);
      expect(carryReasons(sec).release).toEqual([expect.stringMatching(reason)]);
      expect(() => checkActivity(sec, previous, session, [], undefined, published)).toThrow(ReviewHold);
    }
  });

  it("an expired mapping rule of the receipt issuer or an outside peer has no carry", () => {
    // pinnedPeriods names neither today; the rule is the same as for an identity.
    expect(RECEIPT_ISSUERS.filter(t => t in pinnedPeriods)).toEqual([]);
  });

  it("more than the containment limit newly contained or carried together, each issuer once", () => {
    const empty = PendingFilings.parse({ schema: 1, asOf: previous, issuers: [], releases: [] });
    const levels = { gates: {}, statements: () => null };
    const pool = manifest.entries.map(e => e.ticker).filter(t => !RECEIPT_ISSUERS.includes(t)).slice(0, 12);
    const sign = (t: string) => ({ ticker: t, text: t + " value changed sign", containment: { kind: "sign" as const, subject: "value" } });
    expect(contain(session, [], empty, levels, members, pool.slice(0, 10)).release).toEqual([]);
    expect(contain(session, [], empty, levels, members, pool.slice(0, 11)).release[0])
      .toMatch(/^11 issuers newly contained or carried in one run, more than 10 or 3% of \d+ members: /);
    // Five contained and six carried hold; an issuer both contained and carried counts once.
    expect(contain(session, pool.slice(0, 5).map(sign), empty, levels, members, pool.slice(5, 11)).release[0]).toMatch(/^11 issuers newly contained or carried/);
    expect(contain(session, pool.slice(0, 5).map(sign), empty, levels, members, pool.slice(4, 10)).release).toEqual([]);
    // The verifier applies the same limit.
    const register = PendingFilings.parse({ ...empty, asOf: session });
    expect(() => verifyContainment(register, empty, [], levels, members, pool.slice(0, 11))).toThrow(/11 issuers newly contained or carried/);
    // Without carried issuers the message is unchanged from PR #33.
    expect(contain(session, pool.slice(0, 11).map(sign), empty, levels, members).release[0]).toMatch(/^11 issuers newly contained in one run/);
  });

  it("an SEC window that reads a carried issuer's filings, or skips another's", async () => {
    const syy = cikOf("SYY");
    // Each issuer's submissions with one Form 4 in the window (tests/refresh/secActivity.test.ts).
    const load = vi.fn(async (cik: string) => Buffer.from(JSON.stringify({ cik, filings: { files: [], recent: {
      form: ["4"], filingDate: [session], acceptanceDateTime: [session + "T20:59:00Z"], reportDate: ["2026-09-30"],
      accessionNumber: [cik + "-26-123456"], items: [""] } } })));
    const window = await inspectActivity(previous, session, load, undefined, undefined, undefined, new Set([syy]));
    expect(window.carried).toEqual(["SYY"]);
    expect(window.checked).toBe(expected - 1);
    expect(windowComplete(window)).toBe(true);
    expect(load.mock.calls.map(([cik]) => cik)).not.toContain(syy);
    const sec = { identities: [SYY], activity: window };
    expect(() => verifyCarriedActivity(sec)).not.toThrow();
    expect(() => verifyCarriedActivity({ identities: [], activity: window })).toThrow(/differ from the identities not confirmed/);
    const read = activity([]);
    expect(() => verifyCarriedActivity({ identities: [SYY], activity: read })).toThrow(/differ from the identities not confirmed/);
    // An incomplete window is never complete because an issuer was carried.
    expect(windowComplete({ ...window, checked: window.checked - 1 })).toBe(false);
  }, 60_000);
});
