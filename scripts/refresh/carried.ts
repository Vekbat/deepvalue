import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { canonical, digest, sha } from "../../src/data/contentDigest";
import { type Carry, type CarryReason, carryKey, checkKey, filingContainment, isMember, PendingFilings, pinnedIdentity, RECEIPT_ISSUERS,
  workspaceTicker } from "./pendingFilings";
import { contain, type Levels } from "./containment";
import type { Issue } from "./liveStage";
import { pinnedPeriods } from "./overrideGuards";
import { pastReview } from "./reviewedFigures";
import { isMarketDate } from "./marketData";
import type { SecProbeReport } from "./secProbe";
import { resumedWindows } from "./secActivity";

/**
 * Carried issuers (owner policy, Dec 20 2026: "never hold the whole release because of one company unless it breaks the
 * system"). A condition of one member's own identity or mapping that the weekly run cannot settle by itself no longer
 * holds the release. That member is carried forward instead: every surface shows exactly what its last good release
 * published (its company file, byte for byte, and its Terminal row), flagged "Not updated this week" with the reason and
 * the date the values are from. Its live inputs keep their weekly update underneath, so every other company's model,
 * the common price date and the peer files stay consistent; only what is published for the issuer is carried.
 *
 * Three conditions carry an issuer:
 * - identity: the SEC ticker directory lists its symbol missing, under another CIK, or more than once (secProbe.ts). The
 *   issuer's SEC filings are not read while it is carried (secActivity.ts skips its CIK), and it is never moved to another
 *   CIK automatically: a reviewed change to issuer-baseline.json and the membership ends it.
 * - override: a reviewed mapping rule (overrideGuards.ts pinnedPeriods) stopped applying because the saved statements now
 *   run past it. It ends when the rule is reviewed for the new period.
 * - contained: this run contains the member for its own filing data (PR #44, pendingFilings.ts filingContainment): a
 *   periodic report the mapping could not read, or saved statements with a figure no filing can date. It lasts while
 *   that containment does (filingCarries), and the issuer's statements stay as main saved them.
 *
 * An issuer the published release withheld (pending-filings.json, without a carry) has no good values to carry: it stays
 * withheld, with the reason added (`from: null`). The whole release still holds for anything that breaks the system: an
 * identity change of an outside peer (it feeds the peer medians and has no page to flag) or of the issuer the public
 * receipt values (HCA), and more than CONTAINMENT_LIMIT newly contained and carried issuers in one run, together
 * (containment.ts).
 */
export const carriedPath = "universe/carried";

const day = z.iso.date();
const ticker = z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/);
/** The US ten-year Treasury yield a release valued its members on (src/data/reference/yields.json USD). */
const RiskFree = z.strictObject({
  value: z.number().min(-0.05).max(0.5), asOf: day, source: z.string().min(1), url: z.url({ protocol: /^https$/ }),
});
/**
 * The stored values: each carried issuer's published company file (its text), Terminal row and the risk-free rate its
 * release valued it on, all from that release (src/data/universe/carried.ts). Every member reports in US dollars
 * (manifest.ts), so no exchange rate is carried.
 */
export const CarriedStore = z.strictObject({
  schema: z.literal(1),
  asOf: day,
  issuers: z.record(ticker, z.strictObject({
    company: z.string().min(2).max(2 * 1024 * 1024),
    row: z.record(z.string(), z.unknown()).refine(row => typeof row.ticker === "string"),
    riskFree: RiskFree,
    // The parts model embeds other companies' multiples. Repricing it later mixes releases.
    partsFigures: z.record(z.string(), z.number().finite().nullable()).optional(),
  })),
}).superRefine((store, ctx) => {
  for (const [t, { row, riskFree }] of Object.entries(store.issuers)) {
    if (row.ticker !== t) ctx.addIssue({ code: "custom", message: t + " carries another issuer's row" });
    if (riskFree.asOf > store.asOf) ctx.addIssue({ code: "custom", message: t + " carries a rate dated after its release" });
  }
});
export type CarriedStore = z.infer<typeof CarriedStore>;

/**
 * The prior release's own published values for an issuer newly carried: its company file's text, its Terminal row and
 * the release's risk-free rate (its reference/yields.json USD entry).
 */
export type CarrySources = { company(ticker: string): string; row(ticker: string): unknown; riskFree(): z.infer<typeof RiskFree>;
  partsFigures?(ticker: string): Record<string, number | null> | undefined };

/** The pinned CIKs whose SEC filings are not read this run: every symbol the directory comparison could not confirm. */
export function identityCiks(sec: Pick<SecProbeReport, "identities">): Set<string> {
  return new Set((sec.identities ?? []).map(i => i.cik));
}

/**
 * This run's carry reasons by workspace ticker, derived from evidence alone: the SEC directory comparison (`sec`) and
 * each pinned issuer's saved period in the candidate (`periods`, its statements' latestFiledPeriod). `release` names what
 * holds the whole release instead: an identity change or expired rule of an outside peer or of the receipt issuer.
 */
export function carryReasons(sec: Pick<SecProbeReport, "identities">, periods?: Readonly<Record<string, string | undefined>>,
  contained: Readonly<Record<string, readonly CarryReason[]>> = {}) {
  const reasons: Record<string, CarryReason[]> = {};
  const release: string[] = [];
  const carry = (ticker: string, reason: CarryReason, what: string) => {
    if (!isMember(ticker)) release.push(ticker + " " + what + ": an outside peer feeds the peer medians and has no page to flag");
    else if (RECEIPT_ISSUERS.includes(ticker)) release.push(ticker + " " + what + ": it anchors the public receipt");
    else (reasons[ticker] ??= []).push(reason);
  };
  for (const { ticker: symbol, cik, listed, filing } of sec.identities ?? []) {
    assert(pinnedIdentity(symbol, cik), symbol + " identity evidence names an unpinned CIK");
    const changed = listed.length === 0 ? "is missing from" : listed.length === 1 ? "changed in" : "is ambiguous in";
    carry(workspaceTicker(symbol, cik), { kind: "identity", symbol, cik, listed, filing }, symbol + " " + changed + " the SEC ticker directory");
  }
  // Without the saved periods (the SEC step, before any report is mapped), identity only.
  if (periods) for (const [t, [through, basis]] of Object.entries(pinnedPeriods)) {
    const period = periods[t];
    if (period && isMarketDate(period) && period === through) continue;
    carry(t, { kind: "override", basis, through, period: period && isMarketDate(period) ? period : null },
      "override requires review for " + (period ?? "missing period") + " (" + basis + ", mapped through " + through + ")");
  }
  // A containment for the issuer's filing data (filingCarries): only a member's, and never the receipt issuer's, reaches here.
  for (const [t, list] of Object.entries(contained)) for (const reason of list) {
    assert(reason.kind === "contained" && isMember(t) && !RECEIPT_ISSUERS.includes(t), t + " cannot be carried for " + carryKey(reason));
    (reasons[t] ??= []).push(reason);
  }
  for (const list of Object.values(reasons)) list.sort((a, b) => carryKey(a).localeCompare(carryKey(b)));
  return { reasons: Object.fromEntries(Object.entries(reasons).sort(([a], [b]) => a.localeCompare(b))), release };
}

/**
 * The members this run contains for their own filing data (pendingFilings.ts filingContainment), each with a carry reason
 * per such check: by contain()'s own rules, from the issues that raise them (`issues`: the unread reports, unmappedIssue,
 * and the saved statements' source dates, savedSourceIssue) and main's register, with this run's backed coverage
 * (`statements`) deciding whether an unread report's check still applies. The stage and the proposal verifier both derive
 * them before the comparison, from inputs each has on its own; contain() later puts the same checks in the register,
 * which verifyCarried requires. An outside peer stays contained only (no page to carry), and the receipt issuer's issue
 * holds the release (containment.ts).
 */
export function filingCarries(session: string, issues: readonly Issue[], prior: PendingFilings,
  statements: Levels["statements"], rejected?: import("./liveFilings").Updates): Record<string, CarryReason[]> {
  const { checks } = contain(session, issues, prior, { gates: {}, statements }, Number.MAX_SAFE_INTEGER);
  return Object.fromEntries(Object.entries(checks).flatMap(([t, list]) => {
    const own = list.filter(filingContainment);
    // An unread report past a reviewed mapping rule or reviewed figures (liveFilings.ts checkMapped rejects it) names the
    // rule and the figure sets it waits for.
    const pin = (pinnedPeriods as Readonly<Record<string, readonly [string, string]>>)[t];
    const reason = (check: (typeof own)[number]): CarryReason => {
      const contained = {kind:"contained" as const, check};
      if (check.subject !== "mapping" || !check.report || check.reconciliation) return contained;
      // A continuing check keeps its original cause. A provider failure never reached checkMapped.
      if (check.since !== session) {
        const previous = prior.issuers.find(i=>i.ticker===t)?.carry?.reasons.find(r=>
          r.kind==="contained" && checkKey(r.check)===checkKey(check));
        if (previous?.kind==="contained") return {...previous,check};
      }
      if (rejected && !Object.hasOwn(rejected,t)) return contained;
      const sets = pastReview(t, check.report, rejected?.[t]);
      return {...contained, ...(pin && check.report.period !== pin[0] && {rule:{basis:pin[1],through:pin[0]}}),
        ...(sets.length && {reviewed:sets})};
    };
    return own.length && isMember(t) && !RECEIPT_ISSUERS.includes(t) ? [[t, own.map(reason)]] : [];
  }));
}

/**
 * Each issuer's carry this run. A carry that continues keeps its first run and the release it carries from; a new one
 * carries the release main publishes (`prior.asOf`), with the digests of that release's company file and Terminal row
 * (`sources`). An issuer main's register withholds without a carry has no good values to carry: it is withheld with the
 * reason (`from: null`).
 */
export function nextCarry(session: string, reasons: Readonly<Record<string, readonly CarryReason[]>>, prior: PendingFilings,
  sources: CarrySources): Record<string, Carry> {
  const out: Record<string, Carry> = {};
  for (const [t, list] of Object.entries(reasons)) {
    const before = prior.issuers.find(i => i.ticker === t);
    const from = before?.carry ? before.carry.from : before ? null
      : { asOf: prior.asOf, snapshot: sha(sources.company(t)), row: digest(json(sources.row(t))) };
    // An identity reason leaves its submissions unread from this run: they were last read through main's release.
    const observed = list.some(r => r.kind === "identity") ? before?.carry?.observed ?? prior.asOf : undefined;
    out[t] = { since: before?.carry?.since ?? session, reasons: [...list], from, ...(observed ? { observed } : {}) };
  }
  return out;
}
/** A row as JSON carries it: what the Terminal file published, without undefined fields. */
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/**
 * The store this run publishes: for each issuer carried with values, its company file text, Terminal row and risk-free
 * rate, kept from main's store while the carry continues, or taken from main's release when it starts. Every entry
 * matches its digests. With nothing carried this run or before, main's store is published unchanged: an empty store is
 * not rewritten each week (its date is then the last release that carried anything, or the first).
 */
export function nextStore(session: string, carries: Readonly<Record<string, Carry>>, priorStore: CarriedStore,
  sources: CarrySources): CarriedStore {
  const issuers: CarriedStore["issuers"] = {};
  for (const [t, carry] of Object.entries(carries).sort(([a], [b]) => a.localeCompare(b))) {
    if (!carry.from) continue;
    const partsFigures = carry.since === session ? sources.partsFigures?.(t) : undefined;
    const entry = carry.since === session
      ? { company: sources.company(t), row: json(sources.row(t)) as CarriedStore["issuers"][string]["row"], riskFree: sources.riskFree(),
          ...(partsFigures ? { partsFigures } : {}) }
      : priorStore.issuers[t];
    assert(entry, t + " carry continues without its stored values");
    assert(sha(entry.company) === carry.from.snapshot && digest(entry.row) === carry.from.row,
      t + " carried values differ from the release they are carried from");
    issuers[t] = entry;
  }
  if (!Object.keys(issuers).length && !Object.keys(priorStore.issuers).length) {
    assert(priorStore.asOf <= session, "Main's carried values are dated after this run");
    return CarriedStore.parse(priorStore);
  }
  return CarriedStore.parse({ schema: 1, asOf: session, issuers });
}

/** Issuers carried this run that main's register does not carry: they count toward the containment limit. */
export const newlyCarried = (carries: Readonly<Record<string, Carry>>, session: string): string[] =>
  Object.entries(carries).filter(([, c]) => c.since === session).map(([t]) => t).sort();

/**
 * The SEC submissions this run did not read must be exactly those of the issuers whose identity it could not confirm
 * (secActivity.ts `carried`): a carry never hides another issuer's filings. And each issuer main's release left unread
 * (`prior`, its identity carries) whose identity this run confirms again is read from the release through which it was
 * last read (secActivity.ts resumedWindows), never from main's release alone, so no filing made while it was unread is lost.
 */
export function verifyCarriedActivity(sec: Pick<SecProbeReport, "identities" | "activity">, prior: Parameters<typeof resumedWindows>[0]) {
  const activity = sec.activity;
  assert(activity, "Missing SEC submissions window");
  const skipped = new Set(activity.carried ?? []);
  const ciks = identityCiks(sec);
  assert.equal(skipped.size, (activity.carried ?? []).length, "Duplicate issuer left unread");
  assert.equal(skipped.size, ciks.size, "The SEC submissions left unread differ from the identities not confirmed");
  for (const cik of ciks) assert([...skipped].some(symbol => pinnedIdentity(symbol, cik)),
    "CIK " + Number(cik) + " was read though its SEC identity is not confirmed");
  assert.deepEqual(activity.resumed ?? [], resumedWindows(prior, ciks).map(({ symbol, previous }) => ({ symbol, previous })),
    "The SEC submissions read again differ from the identity carries main's release ends");
}

/**
 * The proposal verifier's check (verifyProposal.ts), and the stage's own before it writes evidence: rebuild this run's
 * carries from the evidence (the SEC comparison and the candidate's saved periods), main's register and main's own
 * release (`sources`), and require the register and the store to carry exactly them, the store byte for byte. Returns
 * the carries and the issuers newly carried, which count toward the containment limit with the newly contained.
 */
export function verifyCarried(input: { session: string; register: PendingFilings; prior: PendingFilings;
  sec: Pick<SecProbeReport, "identities" | "activity">; periods: Readonly<Record<string, string | undefined>>;
  contained?: Readonly<Record<string, readonly CarryReason[]>>; store: unknown; priorStore: unknown; sources: CarrySources }) {
  const register = PendingFilings.parse(input.register), prior = PendingFilings.parse(input.prior);
  verifyCarriedActivity(input.sec, input.prior);
  const { reasons, release } = carryReasons(input.sec, input.periods, input.contained);
  assert.deepEqual(release, [], "The release holds: " + release.join("; "));
  const want = nextCarry(input.session, reasons, prior, input.sources);
  const have = Object.fromEntries(register.issuers.filter(i => i.carry).map(i => [i.ticker, i.carry!]));
  for (const t of new Set([...Object.keys(have), ...Object.keys(want)])) {
    assert(want[t], t + " is carried without an identity, mapping rule or filing containment condition this run");
    assert(have[t], t + " " + want[t].reasons.map(carryKey).join(", ") + " this run but is not carried");
    assert(isDeepStrictEqual(have[t], want[t]), t + " carry differs from this run's: " + JSON.stringify(have[t]) + " against " +
      JSON.stringify(want[t]));
  }
  // A carry for a containment mirrors a check the register contains the issuer for, exactly.
  for (const [t, carry] of Object.entries(want)) for (const reason of carry.reasons) if (reason.kind === "contained")
    assert(register.issuers.find(i => i.ticker === t)?.checks?.some(c => isDeepStrictEqual(c, reason.check)),
      t + " is carried for " + checkKey(reason.check) + ", which the register does not contain it for");
  const store = CarriedStore.parse(input.store);
  assert.equal(canonical(store), canonical(nextStore(input.session, want, CarriedStore.parse(input.priorStore), input.sources)),
    "The carried values differ from the ones last published");
  return { carries: want, newly: newlyCarried(want, input.session) };
}

/** The step summary's lines: who is carried, from which release, and why; never a value this run computed. */
export function carriedSummary(carries: Readonly<Record<string, Carry>>, session: string): string {
  const rows = Object.entries(carries);
  const lines = ["### Carried issuers · " + rows.length, ""];
  if (!rows.length) lines.push("None. Every member's identity and mapping rules were confirmed.", "");
  for (const [t, carry] of rows) {
    const from = carry.from ? "values as of " + carry.from.asOf : "no good values to carry, withheld";
    lines.push("- **" + t + "** · " + (carry.since === session ? "carried this run" : "carried since " + carry.since) + " · " + from +
      " · " + carry.reasons.map(carryKey).join(", "));
  }
  if (rows.length) lines.push("", "A carried issuer shows its last good release's published values, flagged with their date, until the " +
    "condition is resolved. See docs/market-refresh.md, Carried issuers.", "");
  return lines.join("\n");
}
