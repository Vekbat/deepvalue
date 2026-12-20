// One company's problem never holds the whole release (owner policy, Dec 20 2026). A member whose SEC identity the
// directory no longer confirms, or whose reviewed mapping rule stopped applying, is carried forward: every surface shows
// exactly what its last good release published, flagged with the reason and the date its values are from, while every
// other member updates. The proposal verifier derives the same carries from the evidence and main's release alone and
// rejects any other. An outside peer's or the receipt issuer's identity, and more than the containment limit of issuers
// newly contained or carried together, still hold the whole release.
//
// The trigger (weekly run 50550624715, Dec 18 2026): the SEC directory listed SYY under Sysco Holdings Corp (CIK 2134688)
// after an 8-K12B filed Dec 16, and the release stopped at "Check and map SEC reports" because of that one company.
// Nothing here names a value of the committed release: expectations are read from whichever release is committed, taken
// as one that carries nothing (the suite stages the first week of each carry). A committed release that already carries an
// issuer, the state review round 2 reproduced with SYY carried from Dec 8, is tests/workspace/continuingCarry.test.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dec11File } from "../fixtures/dec11";
import { describe, expect, it, vi } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import savedRegister from "@/data/universe/pending-filings.json";
import savedStore from "@/data/universe/carried.json";
import manifest from "@/data/universe/manifest.json";
import { closeInstant, lastSession } from "@/data/reference/exchangeCalendar";
import {
  CARRY_ESCALATION_WEEKS, carriedFlag, carriedIssuers, carryReasonText, day, holdEnds, holdLead, holdNote, holdParts, holdSummary, holdTitle, rowHold,
  type FilingHold, type FilingRegister,
} from "@/data/universe/filingHolds";
import { carriedCompany, carriedRow } from "@/data/universe/carried";
import { buildSnapshot } from "@/terminal/data";
import directory from "../../scripts/refresh/issuer-baseline.json";
import {
  CarriedStore, carriedSummary, carryReasons, filingCarries, nextCarry, nextStore, newlyCarried, verifyCarried, verifyCarriedActivity,
  type CarrySources,
} from "../../scripts/refresh/carried";
import { contain, savedSourceIssue, type Unmapped, unmappedIssue, verifyContainment } from "../../scripts/refresh/containment";
import { ReviewHold } from "../../scripts/refresh/holds";
import { applyReports, checkActivity, newExceptions } from "../../scripts/refresh/liveFilings";
import { backedCoverage } from "../../scripts/refresh/coverage";
import { checkCarriedRow, checkCarriedStore } from "../../scripts/refresh/manifest";
import { overrideHolds, pinnedPeriods } from "../../scripts/refresh/overrideGuards";
import {
  carriedReview, filingContainment, isMember, nextRegister, PendingFilings, publishedHeadlines, RECEIPT_ISSUERS, SOURCE_DATES,
} from "../../scripts/refresh/pendingFilings";
import { proposalReview } from "../../scripts/refresh/proposalReview";
import { Activity, inspectActivity, resumedWindows, unreadReports, windowComplete } from "../../scripts/refresh/secActivity";
import { SecProbeReport, type Identity } from "../../scripts/refresh/secProbe";
import { derivedRegister, proposalCoverage, registerDifferences } from "../../scripts/refresh/verifyProposal";
import type { Issue } from "../../scripts/refresh/liveStage";

vi.mock("server-only", () => ({}));
// The committed register with any carry it holds taken out: an issuer it carried is published here as its saved file. On
// a81ec276 the suite read the committed register as it is, and failed once a release carried SYY. A carried issuer's
// containment for its own filing data goes with its carry (pendingFilings.ts filingContainment: an unread report, saved
// statements no filing can date, or a share split the run holds): the stage carries every member it contains for one, so
// a register that kept the check would carry the issuer again (the Dec 18 release carried DE, GIS, ORCL and SNPS for
// unread reports). Its other holds, a filing or a check of its model, stay; an issuer left with none is published.
vi.mock("@/data/universe/pending-filings.json", async (original) => {
  type Check = { kind: string; subject: string };
  const saved = (await original<{ default: { issuers: { ticker: string; carry?: unknown; events: unknown[]; checks?: Check[] }[] } }>()).default;
  const filingData = (c: Check) => c.kind === "report" || (c.kind === "check" && ["filing:sourceDates", "filing:shareSplit"].includes(c.subject));
  return { default: { ...saved, issuers: saved.issuers.flatMap(({ carry, checks, ...i }) => {
    // Start first-week cases with their subjects published, even if Friday already held them.
    if (["SYY", "NVDA", "DE", "SNPS", "MSFT"].includes(i.ticker)) return [];
    if (!carry) return [{ ...i, ...(checks && { checks }) }];
    const kept = checks?.filter(c => !filingData(c)) ?? [];
    return i.events.length || kept.length ? [{ ...i, ...(kept.length && { checks: kept }) }] : [];
  }) } };
});

const published = PendingFilings.parse(savedRegister);
/** The store such a release writes: none of its issuers carried (the saved store may hold some). */
const priorStore = CarriedStore.parse({ ...savedStore, asOf: published.asOf, issuers: {} });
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
    riskFree: () => JSON.parse(readFileSync("src/data/reference/yields.json", "utf8")).USD,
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

it("starts from a published register that carries nothing and contains no member for its own filing data", () => {
  // What the register mock above takes out, by the stage's own rule: whatever the committed release carries.
  expect(published.issuers.filter(i => i.carry || (isMember(i.ticker) && i.checks?.some(filingContainment))).map(i => i.ticker)).toEqual([]);
  expect(published.asOf).toBe(JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8")).asOf);
});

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
      from: { asOf: previous, snapshot: sha(text), row: digest(json(row)) }, observed: previous } });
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
    expect(carriedIssuers(register as FilingRegister)).toEqual([{ ticker: "SYY", asOf: previous, since: session, flag: "Not updated this week",
      reasons: [carryReasonText(carries.SYY.reasons[0])] }]);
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
    }) }, new RegExp(other + " is carried without an identity, mapping rule or filing containment condition this run"));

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
    const sources: CarrySources = { ...first.sources, company: t => t === "SYY" ? moved : first.sources.company(t) };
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
    const carries = nextCarry(session, reasons, prior, { ...sources, company });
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
    expect(carriedIssuers(register as FilingRegister)).toEqual([{ ticker: "SYY", asOf: null, since: session, flag: "Withheld",
      reasons: [carryReasonText(carries.SYY.reasons[0])] }]);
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
      .toThrow(/NVDA is carried without an identity, mapping rule or filing containment condition this run/);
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
    // The stage reads the window once this week's session has closed: a week after the committed release, which may
    // still be ahead of the real clock (the Dec 18 release's week ends Dec 24).
    const fake = vi.isFakeTimers(), priorTime = Date.now();
    if (!fake) vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(closeInstant(session)) + 3_600_000);
    const skip = new Set([syy]);
    const window = await inspectActivity(previous, session, load, undefined, undefined, unreadReports(published), skip,
      resumedWindows(published, skip)).finally(() => fake ? vi.setSystemTime(priorTime) : vi.useRealTimers());
    expect(window.carried).toEqual(["SYY"]);
    expect(window.checked).toBe(expected - 1);
    expect(windowComplete(window)).toBe(true);
    expect(load.mock.calls.map(([cik]) => cik)).not.toContain(syy);
    const sec = { identities: [SYY], activity: window };
    expect(() => verifyCarriedActivity(sec, published)).not.toThrow();
    expect(() => verifyCarriedActivity({ identities: [], activity: window }, published)).toThrow(/differ from the identities not confirmed/);
    const read = activity([]);
    expect(() => verifyCarriedActivity({ identities: [SYY], activity: read }, published)).toThrow(/differ from the identities not confirmed/);
    // An incomplete window is never complete because an issuer was carried.
    expect(windowComplete({ ...window, checked: window.checked - 1 })).toBe(false);
  }, 60_000);
});

// PR #44 (claude/verify-register 7d5fc0d4) contains a member for its own filing data instead of stopping the stage: a report
// the mapping could not read (liveFilings.ts checkMapped, e.g. a figure ending after the filing it cites was filed) and
// saved statements with a figure no filing can date (SOURCE_DATES). There it is withheld at its held headline with this
// week's quote beside it. Under the owner policy it is carried forward from its last good release and flagged, like SYY.
describe("a member PR #44 contains for its own filing data", () => {
  const subject = "MSFT"; // Published by the register fixture above, as in PR #44.
  const cik = manifest.entries.find(e => e.ticker === subject)!.cik;
  /** A 10-Q the mapping could not read into MSFT's statements this week. */
  const report: Unmapped["report"] = { cik, accession: cik + "-26-990001", form: "10-Q", filed: addDays(session, -4),
    accepted: addDays(session, -4) + "T20:00:00.000Z", period: addDays(session, -18) };
  const unread = (t = subject, r = report): Issue => unmappedIssue({ ticker: t, subject: "mapping", report: r });
  const none = () => null;
  /** This week's register, store and carries as the stage builds them: the carries first, the containment after it. */
  async function staged(issues: readonly Issue[], statements: (t: string) => ReturnType<typeof none> | { covers: { form: string; accession: string; period: string } | null } = none,
    prior = published, store = priorStore, at = session) {
    const { rows, sources } = await release();
    const contained = filingCarries(at, issues, prior, statements);
    const { reasons } = carryReasons(probe([], [], at, prior.asOf), savedPeriods, contained);
    const carries = nextCarry(at, reasons, prior, sources);
    const decision = contain(at, issues, prior, { gates: {}, statements }, members, newlyCarried(carries, at));
    const register = nextRegister(at, carriedReview(prior), prior, { date: prior.asOf, rows }, decision.checks, carries);
    return { contained, carries, decision, register, store: nextStore(at, carries, store, sources), rows, sources };
  }

  it("carries a member whose report could not be mapped, where PR #44 alone withheld it with a fresh quote", async () => {
    const check = { kind: "report", subject: "mapping", report, since: session };
    expect(filingCarries(session, [unread()], published, none)).toEqual({ [subject]: [{ kind: "contained", check }] });
    // What 7d5fc0d4 does: the containment alone, no carry (the issuer would show this week's quote beside held values).
    expect(carryReasons(probe([]), savedPeriods).reasons[subject]).toBeUndefined();
    const background = contain(session, [], published, { gates: {}, statements: none }, members).checks;
    expect(contain(session, [unread()], published, { gates: {}, statements: none }, members).checks)
      .toEqual({ ...background, [subject]: [check] });

    const { carries, decision, register, store, rows } = await staged([unread()]);
    const text = readFileSync(join("src/data/demo", subject + ".json"), "utf8");
    const row = rows.find(r => r.ticker === subject)!;
    expect(carries[subject]).toEqual({ since: session, reasons: [{ kind: "contained", check }],
      from: { asOf: previous, snapshot: sha(text), row: digest(json(row)) } });
    // Contained and carried at once, counted once toward the limit; nothing else joins the register, and whatever the
    // published register holds is as a week without this failure writes it.
    expect(decision.newly).toEqual([subject]);
    expect(decision.release).toEqual([]);
    const quiet = await staged([]);
    expect(register.issuers.map(i => i.ticker)).toEqual([...quiet.register.issuers.map(i => i.ticker), subject].sort());
    expect(register.issuers.filter(i => i.ticker !== subject)).toEqual(quiet.register.issuers);
    expect(issuer(register, subject).checks).toEqual([check]);
    expect(store.issuers[subject].company).toBe(text);

    // The flag: why, and the date its values are from; the check is not repeated as a model review.
    const hold = issuer(register, subject) as unknown as FilingHold;
    expect(holdNote(hold, session)).toBe("Not updated this week: The 10-Q for the period ended " + day(report.period) + ", filed " +
      day(report.filed) + " (SEC " + report.accession + ") could not be read into the statements; the model waits for a report it " +
      "can read. Values are as of " + day(previous) + ".");
    expect(holdTitle(hold, session)).toBe("Not updated this week: values as of " + day(previous));
    expect(holdSummary(hold)).toMatch(/pending filing data review/);
    expect(holdParts(hold).filter(p => p.label === "Model review")).toEqual([]);
    expect(holdEnds(hold)).toBe("a 10-Q or 10-K for a period ending on or after " + day(report.period) + " is read into the statements");
  }, 120_000);

  it("is derived again by the verifier, which rejects a missing, extra or altered filing carry", async () => {
    const { contained, register, store, sources } = await staged([unread()]);
    const sec = probe([]);
    const input = { session, register, prior: published, sec, periods: savedPeriods, contained, store, priorStore, sources };
    expect(verifyCarried(input).newly).toEqual([subject]);
    // Carried without this run's containment behind it.
    expect(() => verifyCarried({ ...input, contained: {} })).toThrow(new RegExp(subject + " is carried without an identity, mapping " +
      "rule or filing containment condition this run"));
    // Contained but not carried: the register 7d5fc0d4 writes.
    const bare = PendingFilings.parse({ ...register, issuers: register.issuers.map(i => { const kept = { ...i }; delete kept.carry; return kept; }) });
    expect(() => verifyCarried({ ...input, register: bare, store: priorStore })).toThrow(new RegExp(subject + " contained/report/mapping"));
    // A carry naming a containment the register does not hold.
    const unbacked = structuredClone(register);
    delete issuer(unbacked, subject).checks;
    PendingFilings.parse(unbacked);
    expect(() => verifyCarried({ ...input, register: unbacked })).toThrow(/which the register does not contain it for/);
    // Another report in the reason.
    const moved = structuredClone(register);
    const reason = issuer(moved, subject).carry!.reasons[0];
    if (reason.kind === "contained") reason.check.report!.period = addDays(session, -11);
    expect(() => verifyCarried({ ...input, register: moved })).toThrow(new RegExp(subject + " carry differs from this run's"));
    // Only a containment of the filing data carries: a model check never does.
    const model = structuredClone(register);
    const own = issuer(model, subject);
    own.checks = [{ kind: "sign", subject: "value", since: session }];
    own.carry!.reasons = [{ kind: "contained", check: own.checks[0] }];
    expect(() => PendingFilings.parse(model)).toThrow(/carried for a containment of its model, not its filing data/);
  }, 120_000);

  it("carries a member whose saved statements give a figure no filing can date, found as the verifier finds it", async () => {
    // PR #44's fixture: one revenue figure re-dated to end after the 10-Q it cites was filed.
    const main = () => JSON.parse(readFileSync(join("src/data/demo", subject + ".json"), "utf8")).financials;
    const bad = main();
    const revenue = bad.quarterly.incomeStatements.at(-1).revenue.source;
    revenue.end = addDays(session, -3);
    const savedIssues: Issue[] = [];
    const coverage = proposalCoverage({ activity: activity([]), read: [], candidate: () => structuredClone(bad), published: () => bad,
      session, tickers: [subject], savedIssues });
    expect(coverage(subject)).toBeNull();
    expect(savedIssues.map(i => i.containment)).toEqual([{ kind: "check", subject: SOURCE_DATES }]);
    const check = { kind: "check", subject: SOURCE_DATES, since: session };
    expect(filingCarries(session, savedIssues, published, coverage)).toEqual({ [subject]: [{ kind: "contained", check }] });
    const { register } = await staged(savedIssues, coverage);
    const hold = issuer(register, subject) as unknown as FilingHold;
    expect(holdNote(hold, session)).toBe("Not updated this week: A figure in the saved statements has dates no filing can give: it " +
      "cites a filing the statements do not list, or ends after its filing was filed or after the week's close; the model waits " +
      "for statements it can date. Values are as of " + day(previous) + ".");
    expect(holdParts(hold).filter(p => p.label === "Model review")).toEqual([]);
  }, 120_000);

  it("keeps its first week's values and date while contained, and publishes again when the containment ends", async () => {
    const first = await staged([unread()]);
    const next = weekAfter(session);
    // No new failure this week: the unread report's check stays until a report as late is read, and so does the carry.
    const second = await staged([], none, first.register, first.store, next);
    expect(second.carries[subject]).toEqual(first.carries[subject]);
    expect(second.store).toEqual({ ...first.store, asOf: next });
    expect(newlyCarried(second.carries, next)).toEqual([]);
    expect(holdNote(issuer(second.register, subject) as unknown as FilingHold, next)).toMatch(/^Not updated this week: /);
    // A 10-Q for that period or later read into the statements ends both.
    const covered = () => ({ covers: { form: "10-Q", accession: cik + "-26-990002", period: report.period } });
    const third = await staged([], covered, first.register, first.store, next);
    expect(third.carries).toEqual({});
    // The register is then the one the same two weeks write without the unread report.
    const quiet = await staged([]);
    expect(third.register.issuers).toEqual((await staged([], covered, quiet.register, quiet.store, next)).register.issuers);
    expect(third.register.issuers.map(i => i.ticker)).not.toContain(subject);
    // A saved-date containment is raised again each run while the dates are wrong, and ends the run they are not.
    const dated = [savedSourceIssue(subject, subject + " saved statements have a figure no filing can date")];
    const once = await staged(dated);
    expect((await staged([], none, once.register, once.store, next)).carries).toEqual({});
    expect((await staged(dated, none, once.register, once.store, next)).carries[subject]).toEqual(once.carries[subject]);
  }, 120_000);

  it("keeps main's statements for a report past a reviewed mapping rule, and carries the member naming the rule", async () => {
    const t = "NVDA", [through, basis] = pinnedPeriods.NVDA;
    const old = JSON.parse(readFileSync(join("src/data/demo", t + ".json"), "utf8")).financials;
    const bytes = JSON.stringify(old);
    const target: Unmapped["report"] = { cik: old.identity.cik, accession: old.identity.cik + "-26-990009", form: "10-Q",
      filed: addDays(session, -4), accepted: addDays(session, -4) + "T20:00:00.000Z", period: addDays(session, -19) };
    expect(target.period).not.toBe(through);
    // The mapping step's result for that report, whatever it computed: the rule is checked before anything else.
    const mapped = { ...structuredClone(old), source: { ...old.source, latestFiledPeriod: target.period } };
    const snapshots = { [t]: old };
    const filed = [{ symbol: t, queue: [], reports: [{ target, balance: "tied" }] }] as unknown as Parameters<typeof applyReports>[0];
    expect(applyReports(filed, { [t]: mapped }, [], [], snapshots, {}, session)).toEqual({ reports: [],
      unmapped: [{ ticker: t, subject: "mapping", report: target }] });
    // Main's statements, the same object and the same bytes: the saved period still matches the rule, so nothing else carries it.
    expect(snapshots[t]).toBe(old);
    expect(JSON.stringify(snapshots[t])).toBe(bytes);
    expect(carryReasons(probe([]), savedPeriods).reasons[t]).toBeUndefined();

    const issues = [unmappedIssue({ ticker: t, subject: "mapping", report: target })];
    const check = { kind: "report", subject: "mapping", report: target, since: session };
    expect(filingCarries(session, issues, published, none)).toEqual({ [t]: [{ kind: "contained", check, rule: { basis, through } }] });
    const { contained, register, store, sources } = await staged(issues);
    const hold = issuer(register, t) as unknown as FilingHold;
    expect(holdNote(hold, session)).toBe("Not updated this week: The 10-Q for the period ended " + day(target.period) + ", filed " +
      day(target.filed) + " (SEC " + target.accession + ") runs past a reviewed mapping rule (" + basis + "), which applies through " +
      "the period ended " + day(through) + "; the statements wait for the rule to be reviewed. Values are as of " + day(previous) + ".");
    expect(holdSummary(hold)).toMatch(/pending mapping review/);
    expect(holdEnds(hold)).toBe("the mapping rule is reviewed for the new statements, and a 10-Q or 10-K for a period ending on or " +
      "after " + day(target.period) + " is read into the statements");
    const input = { session, register, prior: published, sec: probe([]), periods: savedPeriods, contained, store, priorStore, sources };
    expect(verifyCarried(input).newly).toEqual([t]);
    // The rule is part of the reason the verifier derives: dropping it, or naming it for a report it does not run past, fails.
    const plain = structuredClone(register);
    const reason = issuer(plain, t).carry!.reasons[0];
    if (reason.kind === "contained") delete reason.rule;
    expect(() => verifyCarried({ ...input, register: plain })).toThrow(new RegExp(t + " carry differs from this run's"));
    const wrong = structuredClone(register);
    const named = issuer(wrong, t).carry!.reasons[0];
    if (named.kind === "contained") named.rule = { basis, through: target.period };
    expect(() => PendingFilings.parse(wrong)).toThrow(/carried for a mapping rule its unread report does not run past/);
  }, 120_000);

  // The Dec 18 2026 weekly run (50584737283 on e020512b) stopped at "Rebuild all companies": Deere's FY2026 10-K mapped,
  // tied and was read, so DE's balance sheet moved to Nov 1, past the captive finance figures reviewed through Aug 2, and
  // lens-figures.ts --multiples-only failed "DE stale captive finance basis" for the whole release. A report past
  // hand-reviewed figures is now left unread like one past a reviewed mapping rule, and the member carried and flagged.
  it("keeps main's statements for a report past reviewed figures (DE's FY2026 10-K), and carries the member naming them", async () => {
    const t = "DE";
    const old = JSON.parse(dec11File(t)).financials;
    const bytes = JSON.stringify(old);
    // Deere's 10-K as the SEC listed it on Dec 17 2026.
    const target: Unmapped["report"] = { cik: old.identity.cik, accession: "0001104659-26-138268", form: "10-K",
      filed: "2026-12-17", accepted: "2026-12-17T16:13:02.000Z", period: "2026-11-01" };
    // Filed in the week the Dec 18 run read, after the Dec 11 release: whichever release is committed, an unread report
    // on or before this week's close.
    expect(target.filed > "2026-12-11" && target.filed <= session).toBe(true);
    // The mapping step's statements for it: the new fiscal year, its revenue cited to the 10-K, which covers the report.
    const mapped = structuredClone(old);
    mapped.filings.push({ accession: target.accession, form: target.form, filed: target.filed, accepted: target.accepted });
    const year = { ...structuredClone(old.annual.incomeStatements.at(-1)), date: target.period };
    year.revenue = { value: year.revenue.value, source: { ...year.revenue.source, filing: mapped.filings.length - 1, start: "2025-11-03", end: target.period } };
    mapped.annual.incomeStatements.push(year);
    mapped.annual.balanceSheets.push({ ...structuredClone(old.ltm.balanceSheet), date: target.period });
    mapped.ltm.incomeStatement = structuredClone(year);
    mapped.ltm.balanceSheet = { ...mapped.ltm.balanceSheet, date: target.period };
    mapped.source.latestFiledPeriod = target.period;
    const snapshots = { [t]: old };
    const filed = [{ symbol: t, queue: [], reports: [{ target, balance: "tied" }] }] as unknown as Parameters<typeof applyReports>[0];
    // On e020512b they were read: they cover the report and match its filing.
    expect(backedCoverage(t, mapped, old, [target], session)).toEqual({ covers: { form: "10-K", accession: target.accession, period: target.period } });
    expect(applyReports(filed, { [t]: mapped }, [], [], snapshots, {}, session)).toEqual({ reports: [],
      unmapped: [{ ticker: t, subject: "mapping", report: target }] });
    expect(snapshots[t]).toBe(old);
    expect(JSON.stringify(snapshots[t])).toBe(bytes);

    const issues = [unmappedIssue({ ticker: t, subject: "mapping", report: target })];
    const check = { kind: "report", subject: "mapping", report: target, since: session };
    const reviewed = [{ figures: "captive-finance", through: "2026-08-02" }];
    expect(filingCarries(session, issues, published, none)).toEqual({ [t]: [{ kind: "contained", check, reviewed }] });
    const { contained, register, store, sources } = await staged(issues);
    const hold = issuer(register, t) as unknown as FilingHold;
    expect(holdNote(hold, session)).toBe("Not updated this week: The 10-K for the period ended Nov 1, 2026, filed Dec 17, 2026 (SEC " +
      target.accession + ") is not read into the statements: the reviewed captive finance figures apply through the period ended " +
      "Aug 2, 2026 and await re-review. Values are as of " + day(previous) + ".");
    expect(holdSummary(hold)).toMatch(/pending figure review/);
    expect(holdEnds(hold)).toBe("the captive finance figures are reviewed for the new statements, and a 10-Q or 10-K for a period " +
      "ending on or after Nov 1, 2026 is read into the statements");
    expect(store.issuers[t].company).toBe(readFileSync(join("src/data/demo", t + ".json"), "utf8"));
    const input = { session, register, prior: published, sec: probe([]), periods: savedPeriods, contained, store, priorStore, sources };
    expect(verifyCarried(input).newly).toEqual([t]);
    // The figure sets are part of the reason the verifier derives: dropping them, naming another set or another period, or
    // naming them for a report that does not run past them, fails.
    for (const change of [
      (r: { reviewed?: unknown }) => { delete r.reviewed; },
      (r: { reviewed?: unknown }) => { r.reviewed = [{ figures: "utility", through: "2026-08-02" }]; },
      (r: { reviewed?: unknown }) => { r.reviewed = [{ figures: "captive-finance", through: "2026-05-03" }]; },
    ]) {
      const forged = structuredClone(register);
      change(issuer(forged, t).carry!.reasons[0] as { reviewed?: unknown });
      expect(() => verifyCarried({ ...input, register: forged })).toThrow(new RegExp(t + " carry differs from this run's"));
    }
    const wrong = structuredClone(register);
    const named = issuer(wrong, t).carry!.reasons[0];
    if (named.kind === "contained") named.reviewed = [{ figures: "captive-finance", through: target.period }];
    expect(() => PendingFilings.parse(wrong)).toThrow(/carried for reviewed figures its unread report does not run past/);
    for (const sets of [[{ figures: "reit-ffo", through: "2025-12-31" }, { figures: "reit-affo", through: "2025-12-31" }],
      [{ figures: "reit-ffo", through: "2025-12-31" }, { figures: "reit-ffo", through: "2025-12-31" }]] as const) {
      const listed = structuredClone(register);
      const reason = issuer(listed, t).carry!.reasons[0];
      if (reason.kind === "contained") reason.reviewed = [...sets];
      expect(() => PendingFilings.parse(listed)).toThrow(/duplicate or unsorted reviewed figures/);
    }
    // A carry without its containment (the report read after all) is rejected as before.
    expect(() => verifyCarried({ ...input, contained: {} })).toThrow();
  }, 120_000);

  it("keeps a same-period replacement distinct from a failed provider read", async () => {
    const target = {...report,cik:"0000315189",period:"2026-08-02",accession:"0000315189-26-990001"};
    const issue = unread("DE",target);
    const {register} = await staged([issue]);
    expect(issuer(register,"DE").carry!.reasons[0]).toMatchObject({
      reviewed:[{figures:"captive-finance",through:target.period}]});
    expect(filingCarries(session,[issue],published,none,{}).DE[0]).not.toHaveProperty("reviewed");
  },120_000);

  it("preserves the actual cause of a filing containment", () => {
    for (const subject of ["tie","multiple","form"] as const) {
      const row = {ticker:"DE",subject,report:{...report,cik:"0000315189",form:subject==="form"?"10-K/A":"10-Q",period:"2025-11-02"}};
      expect(filingCarries(session,[unmappedIssue(row)],published,none).DE).toEqual([
        {kind:"contained",check:{kind:"report",subject,since:session,report:row.report}}
      ]);
    }
  });

  // The same week, run through the whole stage with DE carried: the final reconciliation stopped the release on GIS, ORCL
  // and SNPS, each report needing a reviewed cash exception not on record (reconcileLimits.ts known). SNPS's FY2026 10-K
  // carries its FY2025 unexplained cash movement into a new year; GIS's and ORCL's 10-Qs change the fingerprint of the
  // FY2026 exception on record. Each such report is now left unread and its member carried.
  it("keeps main's statements for a report that needs a reconciliation exception not on record (SNPS's FY2026 10-K)", async () => {
    const t = "SNPS";
    const old = JSON.parse(dec11File(t)).financials;
    const bytes = JSON.stringify(old);
    // Synopsys's 10-K as the SEC listed it on Dec 17 2026.
    const target: Unmapped["report"] = { cik: old.identity.cik, accession: "0000883241-26-000027", form: "10-K",
      filed: "2026-12-17", accepted: "2026-12-17T22:21:31.000Z", period: "2026-10-31" };
    const mapped = structuredClone(old);
    mapped.filings.push({ accession: target.accession, form: target.form, filed: target.filed, accepted: target.accepted });
    const year = { ...structuredClone(old.annual.incomeStatements.at(-1)), date: target.period };
    year.fiscalYear = 2026;
    year.revenue = { value: year.revenue.value, source: { ...year.revenue.source, filing: mapped.filings.length - 1, start: "2025-11-01", end: target.period } };
    mapped.annual.incomeStatements.push(year);
    mapped.annual.balanceSheets.push({ ...structuredClone(old.annual.balanceSheets.at(-1)), date: target.period });
    mapped.annual.cashFlowStatements.push({ ...structuredClone(old.annual.cashFlowStatements.at(-1)), date: target.period });
    mapped.ltm.incomeStatement = structuredClone(year);
    mapped.ltm.balanceSheet = { ...mapped.ltm.balanceSheet, date: target.period };
    mapped.source.latestFiledPeriod = target.period;
    // The statements cover the report and match its filing: on e020512b applyReports read them.
    expect(backedCoverage(t, mapped, old, [target], session)).toEqual({ covers: { form: "10-K", accession: target.accession, period: target.period } });
    const snapshots = { [t]: old };
    const filed = [{ symbol: t, queue: [], reports: [{ target, balance: "tied" }] }] as unknown as Parameters<typeof applyReports>[0];
    const result = applyReports(filed, { [t]: mapped }, [], [], snapshots, {}, session);
    const reconciliation = {gate:"cash",period:target.period};
    expect(result).toEqual({ reports: [], unmapped: [{ ticker:t, subject:"mapping", report:target, reconciliation }] });
    const issue = unmappedIssue(result.unmapped[0]);
    const held = await staged([issue]);
    const why = issuer(held.register,t) as unknown as FilingHold;
    expect(holdNote(why,session)).toContain("a new reconciliation finding (cash, period ended Oct 31, 2026) awaits review");
    expect(holdEnds(why)).toContain("the new reconciliation finding is reviewed");
    expect(JSON.stringify(snapshots[t])).toBe(bytes);
    // Read, it raises a cash finding for the new year that no reviewed exception matches.
    expect(newExceptions(t, mapped, old)).toContain("cash 2026-10-31");
    expect(newExceptions(t, old, old)).toEqual([]);
    // An outside peer is not reconciled, so the audit does not keep its report out.
    const outside = { [t]: old };
    expect(applyReports(filed, { [t]: mapped }, [], [], {}, outside, session)).toMatchObject({ unmapped: [] });
    expect(outside[t]).toBe(mapped);
    // Carried like any report the mapping does not read, with no reviewed figures named.
    const check = { kind: "report", subject: "mapping", report: target, since: session };
    expect(filingCarries(session, [unmappedIssue({ ticker: t, subject: "mapping", report: target })], published, none))
      .toEqual({ [t]: [{ kind: "contained", check }] });
  }, 120_000);

  it("leaves an outside peer contained and holds the release for HCA, as PR #44 does", () => {
    const outside = Object.keys(JSON.parse(readFileSync("src/data/reference/outside-filings.json", "utf8"))).find(t => !isMember(t))!;
    const issues = [savedSourceIssue(outside, outside + " saved statements have a figure no filing can date"),
      savedSourceIssue("HCA", "HCA saved statements have a figure no filing can date")];
    expect(filingCarries(session, issues, published, none)).toEqual({});
    const decision = contain(session, issues, published, { gates: {}, statements: none }, members);
    const background = contain(session, [], published, { gates: {}, statements: none }, members).checks;
    expect(Object.keys(decision.checks).sort()).toEqual([...new Set([...Object.keys(background), outside])].sort());
    const existing = issuer(published, outside)?.checks?.find(c => c.kind === "check" && c.subject === SOURCE_DATES);
    expect(decision.checks[outside]).toContainEqual({ kind: "check", subject: SOURCE_DATES, since: existing?.since ?? session });
    expect(decision.release).toEqual(["HCA saved statements have a figure no filing can date"]);
    expect(() => carryReasons(probe([]), savedPeriods, { HCA: [{ kind: "contained", check: { kind: "check", subject: SOURCE_DATES, since: session } }] }))
      .toThrow("HCA cannot be carried for contained/check/" + SOURCE_DATES);
  });

  it("counts toward the containment limit once per issuer, contained and carried alike", () => {
    const tickers = manifest.entries.map(e => e.ticker).filter(t => !RECEIPT_ISSUERS.includes(t) && !issuer(published, t)?.checks?.length).slice(0, 11).sort();
    const issues = tickers.map((t, n) => {
      const c = manifest.entries.find(e => e.ticker === t)!.cik;
      return unread(t, { ...report, cik: c, accession: c + "-26-99" + String(n).padStart(4, "0") });
    });
    const contained = filingCarries(session, issues, published, none);
    expect(Object.keys(contained)).toEqual([...tickers].sort());
    const at = (n: number) => contain(session, issues.slice(0, n), published, { gates: {}, statements: none }, members,
      Object.keys(contained).slice(0, n));
    expect(at(10).release).toEqual([]);
    expect(at(11).release[0]).toBe("11 issuers newly contained or carried in one run, more than 10 or 3% of " + members + " members: " +
      [...tickers].sort().join(", "));
  });
});
