import assert from "node:assert/strict";
import { z } from "zod";
import { digest } from "../../src/data/contentDigest";
import { closeInstant } from "../../src/data/reference/exchangeCalendar";
import { carryReasonText, containmentKey, containmentText, filingLabel, filingLink, filingReflected, heldValuation, noteTitle, REVIEWED_FIGURES, type Containment, type FilingRegister, type StatementBasis } from "../../src/data/universe/filingHolds";
import { EventEntry, PeriodicEntry, type EventTarget } from "./submissionWindow";
import { noteKind } from "../../src/data/universe/filingRules";
import { pastReview } from "./reviewedFigures";
import baseline from "./issuer-baseline.json";
import members from "../../src/data/universe/manifest.json";

/**
 * Issuers the public receipt (scripts/check/public.mjs) and the share image (scripts/universe/share-figures.ts)
 * value directly. Withholding one would break the post-release checks, so an unresolved filing for it holds the
 * release instead.
 */
export const RECEIPT_ISSUERS: readonly string[] = ["HCA"];
export const SOURCE_DATES = "filing:sourceDates";
/**
 * The containment check for a share split this run cannot confirm on its own (splitReview.ts): the price source lists it,
 * it is still due on the saved statements, and it was either first reported after the release it predates or has a ratio
 * that is not a regular share split. The statements are not restated for it.
 */
export const SHARE_SPLIT = "filing:shareSplit";
export const pendingPath = "universe/pending-filings";

/**
 * An amended periodic report: a 10-K, 10-Q or transition report, or a foreign issuer's annual 20-F or 40-F. It can
 * restate the statements every model rests on, so left unresolved it holds the whole release and never enters the
 * register. Any other amendment is an amended event filing (8-K/A, 6-K/A, an amended schedule, proxy or registration,
 * OTHER/A for an unfamiliar form): like its original it withholds only its issuer (owner decision D1, Dec 17 2026),
 * under its own "/A" form, so every surface names the amendment.
 */
export const PERIODIC_AMENDMENT = /^(?:10-(?:K|Q|KT|QT)|20-F|40-F)\/A$/;

const primary = new Map(members.entries.map(e => [e.cik, e.ticker]));
/** The SEC directory's first symbol for a CIK, as the submissions window names its issuer. */
export const symbolFor = (cik: string) => baseline.find(row => row.cik_str === Number(cik))?.ticker ?? "";
/** The company workspace an SEC issuer symbol belongs to: NWS files as News Corp, saved under NWSA. Outside peers keep their own. */
export function workspaceTicker(symbol: string, cik: string) {
  const match = baseline.find(row => row.cik_str === Number(cik) && row.ticker === symbol);
  assert(match, "Invalid SEC issuer for " + symbol);
  return primary.get(cik) ?? symbol;
}
export const isMember = (ticker: string) => members.entries.some(e => e.ticker === ticker);
/** Whether the SEC symbol is pinned to this CIK in the reviewed issuer baseline (issuer-baseline.json). */
export const pinnedIdentity = (symbol: string, cik: string) => baseline.some(row => row.ticker === symbol && row.cik_str === Number(cik));

const day = z.iso.date();
const money = z.number().finite().nullable();
/**
 * A method's or a state's name, as the trusted publisher writes it into the proposal's note (registerNote.mjs NAME, the
 * same pattern): the register admits nothing the note would refuse (Gemini G5).
 */
export const NAME = /^[A-Za-z0-9 /().,&%'+:_-]{1,80}$/;
const name = z.string().regex(NAME);
const Held = z.strictObject({ asOf: day, price: money, value: money, method: name.nullable(), gap: money });
export const CONTAINMENT_KINDS = ["method", "check", "availability", "sign", "beta", "report"] as const;
/** A beta input a containment may name (liveStage.ts reviewChanges): the value's beta step, a risk input or a regression. */
export const BETA_SUBJECT = /^(?:valuation|headline|peerBetaMedian|startingBeta|peerRiskPool|debt basis|(?:weekly|monthly)(?:\.(?:raw|unlevered))?)$/;
const availability = z.enum(["available", "unavailable"]);
/**
 * One check an issuer's own model or report failed (filingHolds.ts Containment, plan P4). Only the fields its kind uses,
 * and never a value: a method's name, a check's id, a field's name, a beta input's name or the report's SEC metadata.
 */
/** A check's subject: a method, a check's id, a field's or a beta input's name, or a report failure (registerNote.mjs SUBJECT). */
export const SUBJECT = /^[A-Za-z][A-Za-z0-9 :._-]{0,79}$/;
export const Reconciliation = z.strictObject({ gate: z.string().regex(SUBJECT), period: day });
/**
 * The split a SHARE_SPLIT check names: its effective date and ratio as the price source lists them, and why it is not
 * applied: `reportedAfter`, the release it predates that did not reflect it (null when it was reported in time), and
 * `irregular`, a ratio that is not a regular share split (splitReview.ts regularSplit). At least one applies.
 */
export const HeldSplit = z.strictObject({
  date: day,
  numerator: z.int().positive().max(Number.MAX_SAFE_INTEGER),
  denominator: z.int().positive().max(Number.MAX_SAFE_INTEGER),
  reportedAfter: day.nullable(),
  irregular: z.boolean(),
  reason: z.enum(["specialist restatement", "conflicting ratio", "unreconciled close"]).optional(),
}).refine(s => s.numerator !== s.denominator, "A split changes the share count")
  .refine(s => s.reportedAfter !== null || s.irregular || !!s.reason, "A held split names why it is held")
  .refine(s => s.reportedAfter === null || s.reportedAfter >= s.date, "A late split predates the release that missed it");
export type HeldSplit = z.infer<typeof HeldSplit>;
export const Check = z.strictObject({
  kind: z.enum(CONTAINMENT_KINDS),
  since: day,
  subject: z.string().regex(SUBJECT),
  from: name.nullable().optional(),
  to: name.nullable().optional(),
  report: PeriodicEntry.optional(),
  reconciliation: Reconciliation.optional(),
  split: HeldSplit.optional(),
}).superRefine((c, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message: c.kind + " " + c.subject + ": " + message });
  if (c.reconciliation && (c.kind !== "report" || c.subject !== "mapping")) fail("only mapped reports are reconciled");
  if ((c.kind === "check" && c.subject === SHARE_SPLIT) !== (c.split !== undefined)) fail("a split is named only by a share split check");
  if (c.split && c.split.date > c.since) fail("a split is held only from a run after it takes effect");
  const paired = c.from !== undefined && c.to !== undefined;
  const none = c.from === undefined && c.to === undefined;
  if ((c.kind === "report") !== (c.report !== undefined)) fail("a report is cited only for a report check");
  if (c.kind === "method" && (c.subject !== "method" || !paired || c.from === c.to)) fail("a method change names both methods");
  if (c.kind === "availability") {
    if (c.subject === "value" ? !(paired && availability.safeParse(c.from).success && availability.safeParse(c.to).success && c.from !== c.to) : !none)
      fail("the value's availability names both states, a field's neither");
  } else if (c.kind !== "method" && !none) fail("only a method or availability change names states");
  if (c.kind === "check" && !/^[a-z]+:[A-Za-z0-9-]+$/.test(c.subject)) fail("a check is named by its id");
  if (c.kind === "sign" && c.subject !== "value") fail("a sign change is the value's");
  if (c.kind === "beta" && !BETA_SUBJECT.test(c.subject)) fail("unknown beta input");
  if (c.kind === "report" && !["tie", "mapping", "multiple", "form"].includes(c.subject)) fail("unknown report failure");
  if (c.kind === "report" && c.report && (c.subject === "form") === /^10-[KQ]$/.test(c.report.form))
    fail("an amended or transition report, and only one, is contained for its form");
});
export type Check = z.infer<typeof Check>;
/**
 * A check's identity within its issuer: the same failure carried from week to week keeps the run that found it. An unread
 * report is keyed by its accession too, so an issuer with two unread reports keeps both: the next week's SEC coverage
 * accepts a lagging report only if the register contains it (secActivity.ts unreadReports).
 */
export const checkKey = containmentKey;

const CIK = z.string().regex(/^\d{10}$/).refine(c => Number(c) > 0);
const SHA256 = z.string().regex(/^[0-9a-f]{64}$/);
/**
 * A registrant's name as the SEC ticker directory gives it, in the only alphabet a page shows it in. A name outside it
 * is recorded as null: the note then names the registrant by CIK alone (secProbe.ts registrantTitle).
 */
export const REGISTRANT = /^[A-Za-z0-9 .,&'()/-]{1,120}$/;
/** A reviewed mapping rule's basis, as overrideGuards.ts pinnedPeriods names it. */
export const OVERRIDE_BASIS = /^[A-Za-z0-9 $,.()&%'+:/-]{1,120}$/;
/**
 * Why one issuer is not updated this week but carried forward from its last good release (owner policy, Dec 20 2026:
 * one company's problem never holds the whole release). Each reason is derived again by the proposal verifier from the
 * evidence it holds (carried.ts carryReasons), never taken from the proposal.
 * - identity: the SEC ticker directory no longer lists the issuer's symbol under its pinned CIK: `listed` is what it lists
 *   now (none: missing; one other CIK: changed; more than one: ambiguous), and `filing` the successor's 8-K12B or 8-K12G3
 *   when the SEC lists one. The issuer is never mapped to another CIK automatically.
 * - override: a reviewed mapping rule (overrideGuards.ts pinnedPeriods) applies through `through`, and the saved statements
 *   now run to `period`: the new statements wait for the rule to be reviewed.
 * - contained: this run contains the member for its own filing data (`check`, the same check its `checks` list): a periodic
 *   report the mapping could not read into its statements, saved statements with a figure no filing can date
 *   (SOURCE_DATES), or a share split the run cannot confirm (SHARE_SPLIT). The carry lasts while the containment does
 *   (carried.ts filingCarries). `rule` names the reviewed mapping rule an unread report runs past (liveFilings.ts
 *   checkMapped): the report waits for the rule to be reviewed.
 *   `reviewed` names the hand-reviewed figure sets it runs past, each with the period it was reviewed through
 *   (reviewedFigures.ts pastReview): the report waits for them to be reviewed again.
 */
export const CarryReason = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("identity"),
    symbol: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/),
    cik: CIK,
    listed: z.array(z.strictObject({ cik: CIK, title: z.string().regex(REGISTRANT).nullable() })).max(5),
    filing: z.strictObject({
      form: z.string().regex(/^8-K12(?:B|G3)(?:\/A)?$/), accession: z.string().regex(/^\d{10}-\d{2}-\d{6}$/), filed: day,
    }).nullable(),
  }),
  z.strictObject({ kind: z.literal("override"), basis: z.string().regex(OVERRIDE_BASIS), through: day, period: day.nullable() }),
  z.strictObject({ kind: z.literal("contained"), check: Check,
    rule: z.strictObject({ basis: z.string().regex(OVERRIDE_BASIS), through: day }).optional(),
    reviewed: z.array(z.strictObject({
      figures: z.enum(Object.keys(REVIEWED_FIGURES) as [keyof typeof REVIEWED_FIGURES, ...(keyof typeof REVIEWED_FIGURES)[]]),
      through: day,
    })).min(1).max(Object.keys(REVIEWED_FIGURES).length).optional() }),
]);
export type CarryReason = z.infer<typeof CarryReason>;
/** A reason's identity within its issuer, for sorting and comparing week to week. */
export const carryKey = (r: CarryReason): string =>
  r.kind === "identity" ? "identity/" + r.symbol : r.kind === "override" ? "override/" + r.through : "contained/" + checkKey(r.check);
/**
 * A containment for the issuer's own filing data rather than its model: every periodic report the mapping did not read
 * (review round 2: a report that does not tie, a second report in one week and an amended or transition report, besides
 * one the mapping could not read, liveFilings.ts readableReports and checkMapped), saved statements with impossible
 * source dates, or a share split the run cannot confirm, which leaves the share basis of the saved statements in doubt
 * (SHARE_SPLIT). A member contained for one is carried forward from its last good release (carried.ts filingCarries).
 */
export const filingContainment = (c: Check): boolean =>
  c.kind === "report" || (c.kind === "check" && (c.subject === SOURCE_DATES || c.subject === SHARE_SPLIT));
/**
 * An issuer not updated this run: since when, why, and the release its published values are carried from (`from`). `from`
 * names that release's date, the SHA-256 of the company file it published (src/data/demo/<ticker>.json, byte for byte)
 * and the digest of its Terminal row; the values themselves are in src/data/universe/carried.json. `from` is null when
 * the issuer had no good published values to carry (its last release withheld it): it is then withheld, with the reason.
 */
export const Carry = z.strictObject({
  since: day,
  reasons: z.array(CarryReason).min(1).max(10),
  from: z.strictObject({ asOf: day, snapshot: SHA256, row: SHA256 }).nullable(),
  /**
   * While an identity reason leaves the issuer's SEC submissions unread: the release through which they were last read.
   * The run that reads them again starts its window there (secActivity.ts resumedWindows), so no filing in between is
   * missed (review round 2: SYY skipped Dec 18 and read again Dec 24 lost a Dec 16 8-K).
   */
  observed: day.optional(),
}).refine(c => (c.observed !== undefined) === c.reasons.some(r => r.kind === "identity"),
  "A carry names when its SEC submissions were last read exactly while an identity reason leaves them unread");
export type Carry = z.infer<typeof Carry>;
const Issuer = z.strictObject({
  ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/),
  held: Held.nullable(),
  events: z.array(z.strictObject({ symbol: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/), event: EventEntry })).max(200),
  /** Checks its own model or report failed (plan P4). Absent, never empty, when only filings hold the issuer. */
  checks: z.array(Check).min(1).max(20).optional(),
  /** Carried forward from its last good release instead of updated (carried.ts). Absent when nothing carries it. */
  carry: Carry.optional(),
});
const Release = z.strictObject({
  ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/),
  symbol: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/),
  event: EventEntry,
});
/**
 * The committed register of unresolved SEC filings (src/data/universe/pending-filings.json). One entry per withheld
 * issuer, each with the headline the site published before the hold and every filing still awaiting review. Beside
 * them, `releases`: filings the standing rules route to the filed statements (an earnings release, a pending-deal
 * filing, a filing no rule covers), whose issuers publish normally with a cited note until a periodic report reflects
 * them.
 */
export const PendingFilings = z.strictObject({
  schema: z.literal(1), asOf: day, issuers: z.array(Issuer).max(1000), releases: z.array(Release).max(1000),
}).superRefine(({ asOf, issuers, releases }, ctx) => {
  const end = closeInstant(asOf);
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  const tickers = issuers.map(i => i.ticker);
  if (new Set(tickers).size !== tickers.length) fail("Duplicate withheld issuer");
  if (tickers.join() !== [...tickers].sort().join()) fail("Unsorted withheld issuers");
  const ids = issuers.flatMap(i => i.events.map(e => e.symbol + "/" + e.event.accession));
  if (new Set(ids).size !== ids.length) fail("Duplicate pending filing");
  for (const { ticker, held, events, checks, carry } of issuers) {
    if (RECEIPT_ISSUERS.includes(ticker)) fail(ticker + " anchors the public receipt and cannot be withheld");
    if (!events.length && !checks && !carry) fail(ticker + " is withheld for nothing");
    if (carry) {
      // Only a member has a page to carry, and a carry dates from a run after the values it carries.
      if (!held || !isMember(ticker)) fail(ticker + " carried without a published valuation");
      if (carry.since > asOf) fail(ticker + " carried from a later run");
      if (carry.from && (!held || carry.from.asOf !== held.asOf || carry.from.asOf >= carry.since))
        fail(ticker + " carried values are not the ones it is held at");
      const keys = carry.reasons.map(carryKey);
      if (new Set(keys).size !== keys.length || keys.join() !== [...keys].sort().join()) fail(ticker + " duplicate or unsorted carry reasons");
      for (const reason of carry.reasons) {
        if (reason.kind === "identity") {
          // A prior register still names the predecessor after a reviewed remap. Only accept its
          // sole listed successor when both reviewed files now bind that CIK to this workspace.
          const successor = reason.listed.length === 1 ? reason.listed[0].cik : undefined;
          const remapped = successor && successor !== reason.cik && pinnedIdentity(reason.symbol, successor) &&
            primary.get(successor) === ticker && !baseline.some(row => row.cik_str === Number(reason.cik));
          if (!remapped && (!pinnedIdentity(reason.symbol, reason.cik) || workspaceTicker(reason.symbol, reason.cik) !== ticker))
            fail(ticker + " carried for another issuer's SEC identity");
        }
        if (reason.kind === "contained" && !filingContainment(reason.check)) fail(ticker + " carried for a containment of its model, not its filing data");
        if (reason.kind === "contained" && (reason.reviewed || reason.rule) && (reason.check.subject !== "mapping" || reason.check.reconciliation))
          fail(ticker + " review is not the cause of containment");
        if (reason.kind === "contained" && reason.rule && (reason.check.kind !== "report" || reason.check.report?.period === reason.rule.through))
          fail(ticker + " carried for a mapping rule its unread report does not run past");
        if (reason.kind === "contained" && reason.reviewed) {
          const { check } = reason, sets = reason.reviewed.map(r => r.figures);
          // A replacement accession can invalidate a review even at the same period.
          const samePeriod = reason.reviewed.filter(r => r.through === check.report?.period);
          const replaced = samePeriod.length && check.report ? pastReview(ticker, check.report) : [];
          if (check.kind !== "report" || samePeriod.some(r => !replaced.some(s => s.figures === r.figures && s.through === r.through)))
            fail(ticker + " carried for reviewed figures its unread report does not run past");
          if (new Set(sets).size !== sets.length || sets.join() !== [...sets].sort().join()) fail(ticker + " duplicate or unsorted reviewed figures");
        }
      }
    }
    if (checks) {
      // An outside peer has no model headline. Only its own filing data can be contained.
      if (!held && checks.some(c => !filingContainment(c)))
        fail(ticker + " failed model checks for an issuer with no published valuation");
      const keys = checks.map(checkKey);
      if (new Set(keys).size !== keys.length || keys.join() !== [...keys].sort().join()) fail(ticker + " duplicate or unsorted checks");
      for (const c of checks) {
        if (c.since > asOf || (held && held.asOf >= c.since)) fail(ticker + " " + checkKey(c) + " is not dated between its held value and this release");
        if (c.report && (c.report.filed > asOf || c.report.accepted > end || workspaceTicker(symbolFor(c.report.cik), c.report.cik) !== ticker))
          fail(ticker + " " + checkKey(c) + " cites another issuer's or a later report");
      }
    }
    // A member always carries what was last published, even when that was no value. An outside peer never does.
    if ((held === null) === isMember(ticker)) fail(ticker + " held valuation does not match membership");
    if (held && held.asOf >= asOf) fail(ticker + " held valuation is not from an earlier release");
    for (const { symbol, event } of events) {
      // A periodic amendment holds the whole release. It never enters the register; an amended event filing does.
      if (PERIODIC_AMENDMENT.test(event.form)) fail(ticker + " unsupported form " + event.form);
      if (event.accepted > end || event.filed > asOf) fail(ticker + " filing after the close");
      if (workspaceTicker(symbol, event.cik) !== ticker) fail(ticker + " issuer mismatch");
    }
  }
  // A filing is either pending review or an earnings release on the filed statements, never both.
  const pendingAccessions = new Set(issuers.flatMap(i => i.events.map(e => e.event.accession)));
  for (const { ticker, event } of releases)
    if (pendingAccessions.has(event.accession)) fail(ticker + " " + event.accession + " is both pending review and a filed-basis release");
  const listed = releases.map(r => r.symbol + "/" + r.event.accession);
  if (new Set(listed).size !== listed.length) fail("Duplicate filed-basis release");
  if (listed.join() !== [...listed].sort((a, b) => a.localeCompare(b, "en-US")).join()) fail("Unsorted filed-basis releases");
  for (const { ticker, symbol, event } of releases) {
    // Only a filing a standing rule publishes with a note is listed (src/data/universe/filingRules.ts, the rules
    // transactionReview's route applies), and only a member has a page to note it on.
    const kind = noteKind(event);
    if (kind === null) fail(ticker + " " + event.form + " is not a filing the rules publish with a note");
    // A filing no rule covers is noted only where an issuer hold would be safe (transactionReview.ts siteLevel).
    if (kind === "filing" && (PERIODIC_AMENDMENT.test(event.form) || RECEIPT_ISSUERS.includes(ticker)))
      fail(ticker + " " + event.form + " holds the release and cannot be noted");
    if (!isMember(ticker)) fail(ticker + " filed-basis release for a non-member");
    if (event.accepted > end || event.filed > asOf) fail(ticker + " release after the close");
    if (workspaceTicker(symbol, event.cik) !== ticker) fail(ticker + " release issuer mismatch");
  }
});
export type PendingFilings = z.infer<typeof PendingFilings>;
export type PendingEvent = { symbol: string; ticker: string; event: EventTarget };
type Row = { ticker: string; price: number | null; value: number | null; method: string | null; gap: number | null };

/**
 * This week's register: issuers with filings still unresolved after review and not yet reflected in their saved
 * statements. An issuer already held keeps the values it was held at. A newly held member takes the headline from the
 * release the site still serves (`published`), so a hold never shows a figure that was not published.
 */
export type FilingReview = {
  /** This week's unresolved filings, carried ones included (reviewTransactions' `pending`). */
  pending: readonly PendingEvent[];
  /** This week's filings routed automatically to the filed statements with a note (reviewTransactions' `filedBasis`). */
  releases: readonly PendingEvent[];
  /**
   * Each issuer's statements in this week's saved data (statementBasis `covers`: its own 10-Q or 10-K whose figures run
   * latest, and the period they end): a hold or note they reflect retires (filingReflected, plan P3). An issuer absent
   * here retires none.
   */
  statements: Readonly<Record<string, Pick<StatementBasis, "covers">>>;
};
/** A rehearsal reviews no filings: the published register is carried forward exactly. */
export const carriedReview = (register: PendingFilings): FilingReview => ({
  pending: pendingEvents(register),
  releases: register.releases.map(({ ticker, symbol, event }) => ({ ticker, symbol, event })),
  statements: {},
});

export function nextRegister(session: string, review: FilingReview, prior: PendingFilings,
  published: { date: string; rows: readonly Row[] }, containment: Readonly<Record<string, readonly Check[]>> = {},
  carries: Readonly<Record<string, Carry>> = {}): PendingFilings {
  // A filing the issuer's saved statements now reflect leaves the register: its hold or note has expired (plan P3).
  const reflected = (row: PendingEvent) => filingReflected(row.event, review.statements[row.ticker]);
  const pending = review.pending.filter(row => !reflected(row));
  assert.equal(prior.asOf, published.date, "Register and published release differ");
  assert(session > prior.asOf, "Register session must advance");
  const byTicker = new Map<string, PendingEvent[]>();
  for (const row of pending) byTicker.set(row.ticker, [...byTicker.get(row.ticker) ?? [], row]);
  // An issuer whose own model or report failed a check this run is held beside them (plan P4, containment.ts).
  const checked = Object.entries(containment).filter(([, checks]) => checks.length);
  // And an issuer carried forward from its last good release this run (carried.ts nextCarry).
  const tickers = [...new Set([...byTicker.keys(), ...checked.map(([ticker]) => ticker), ...Object.keys(carries)])].sort();
  const issuers = tickers.map(ticker => {
    const carried = prior.issuers.find(i => i.ticker === ticker);
    let held: PendingFilings["issuers"][number]["held"] = null;
    if (carried) held = carried.held;
    else if (isMember(ticker)) {
      const row = published.rows.find(r => r.ticker === ticker);
      assert(row, ticker + " missing from the published release");
      held = { asOf: published.date, price: row.price, value: row.value, method: row.method, gap: row.gap };
    }
    const events = (byTicker.get(ticker) ?? []).map(({ symbol, event }) => ({ symbol, event }))
      .sort((a, b) => (a.symbol + "/" + a.event.accession).localeCompare(b.symbol + "/" + b.event.accession, "en-US"));
    const checks = [...containment[ticker] ?? []].sort((a, b) => checkKey(a).localeCompare(checkKey(b)));
    const carry = carries[ticker];
    return { ticker, held, events, ...(checks.length ? { checks } : {}), ...(carry ? { carry } : {}) };
  });
  // A filing stays noted until the saved statements reflect it.
  const id = (r: { symbol: string; event: { accession: string } }) => r.symbol + "/" + r.event.accession;
  const current = review.releases.filter(r => isMember(r.ticker));
  const seen = new Set(current.map(id));
  const releases = [...current, ...prior.releases.filter(r => !seen.has(id(r)))]
    .filter(r => !reflected(r))
    .map(({ ticker, symbol, event }) => ({ ticker, symbol, event }))
    .sort((a, b) => id(a).localeCompare(id(b), "en-US"));
  return PendingFilings.parse({ schema: 1, asOf: session, issuers, releases });
}

/** The prior release's headline for an issuer: its published Terminal row's close, value, method and gap. */
export type PublishedHeadline = { ticker: string; value: number | null; method: string | null; price: number | null; gap: number | null };
export const publishedHeadlines = (rows: readonly PublishedHeadline[]): PublishedHeadline[] =>
  rows.map(({ ticker, value, method, price, gap }) => ({ ticker, value, method, price, gap }));
/**
 * Rebuild every held valuation independently of the stage that wrote the register: a carried hold keeps exactly the
 * prior register's values; a new hold takes exactly the headline the prior release published (`headlines`: the proposal
 * verifier reads them from the release main serves, never from the proposal). An outside peer holds nothing. Throws on
 * the first difference. verifyCleared (transactionReview.ts) checks that every filing leaving the register was cleared.
 */
export function verifyRegister(register: PendingFilings, prior: PendingFilings, headlines: readonly PublishedHeadline[]) {
  PendingFilings.parse(register);
  PendingFilings.parse(prior);
  assert(register.asOf > prior.asOf, "Register does not follow the published one");
  const byTicker = new Map(headlines.map(h => [h.ticker, h]));
  assert.equal(byTicker.size, headlines.length, "Duplicate published headline");
  for (const { ticker, held } of register.issuers) {
    const carried = prior.issuers.find(i => i.ticker === ticker);
    if (carried) {
      assert.deepEqual(held, carried.held, ticker + " held values changed while withheld");
      continue;
    }
    if (!isMember(ticker)) {
      assert.equal(held, null, ticker + " outside peer carries a held value");
      continue;
    }
    const published = byTicker.get(ticker);
    assert(published, ticker + " missing from the prior release");
    assert.deepEqual(held, { asOf: prior.asOf, price: published.price, value: published.value, method: published.method, gap: published.gap },
      ticker + " held values differ from the prior release");
  }
}

/**
 * An unusual number of withheld issuers, for the operator's attention only: the owner set no limit (Dec 16, 2026), so
 * this never holds the release. Fires at 20% of members, or when the count at least doubles and rises by 10 or more.
 */
type Named = { issuers: readonly { ticker: string }[] };
export function withheldAnomaly(register: Named, prior: Named): string | null {
  const count = (r: Named) => r.issuers.filter(i => isMember(i.ticker)).length;
  const now = count(register), before = count(prior), total = members.entries.length;
  const share = now / total;
  if (share < 0.2 && !(now >= 2 * before && now - before >= 10)) return null;
  return "Anomaly (informational, does not hold the release): " + now + " of " + total + " members withheld (" +
    Math.round(share * 100) + "%), against " + before + " at the published release. Check the SEC review for a systematic cause.";
}

/** The reviewedEvents row that clears a pending filing: the reviewer adds the disposition and the sec.gov sources. */
export const clearanceRow = (symbol: string, event: EventTarget) =>
  '["' + symbol + '", "' + event.accession + '", <disposition>, "' + digest(event) + '", <sec.gov sources>]';

/** Flatten a register back into issuer-accession rows for the next week's review. */
export const pendingEvents = (register: PendingFilings): PendingEvent[] =>
  register.issuers.flatMap(({ ticker, events }) => events.map(({ symbol, event }) => ({ symbol, ticker, event })));

const clean = (text: string) => text.replace(/[^a-zA-Z0-9 $/.,:;()_+&%'-]/g, " ");
/** Markdown for the GitHub step summary: who is withheld, at what, why, and how to clear each one. */
type Listed = { ticker: string; held?: FilingRegister["issuers"][number]["held"]; events: readonly { symbol: string; event: EventTarget }[];
  checks?: readonly Containment[]; carry?: Carry };
/**
 * The SEC review's own summary, written before the stage settles containment (liveFilings.ts checkActivity): which
 * issuers' filings await review and which were cleared, never which issuers publish, since an issuer cleared of SEC review
 * may still be contained for a failed check (plan P4). The stage's registerSummary says who publishes.
 */
export function secReviewSummary(pending: readonly Listed[], releases: FilingRegister["releases"], cleared: readonly string[],
  anomaly: string | null = null) {
  const lines = ["### Filings awaiting SEC review · " + pending.length, ""];
  if (anomaly) lines.push("**" + clean(anomaly) + "**", "");
  if (!pending.length) lines.push("None. No issuer's filing awaits SEC review. Model review follows in the stage.", "");
  for (const { ticker, events } of pending) {
    lines.push("- **" + ticker + "**");
    for (const { symbol, event } of events)
      lines.push("  - [" + clean(filingLabel(event)) + "](" + filingLink(event) + ") · " + event.classification +
        " · clear with `" + clearanceRow(symbol, event) + "` in scripts/refresh/reviewedEvents.ts");
  }
  if (cleared.length) lines.push("", "Cleared of SEC review after a decision or by saved statements: " + cleared.join(", ") +
    ". Whether each publishes is settled by the stage's model review.", "");
  if (releases.length) lines.push("", "Filings noted on the filed statements: " + releases.length + ", listed in the stage's summary.", "");
  return lines.join("\n");
}

export function registerSummary(register: { issuers: readonly Listed[]; releases?: FilingRegister["releases"] },
  released: readonly string[] = [], anomaly: string | null = null) {
  const count = register.issuers.length;
  const lines = ["### Withheld issuers · " + count, ""];
  if (anomaly) lines.push("**" + clean(anomaly) + "**", "");
  if (!count) lines.push("None. Every issuer publishes this week's valuation.", "");
  for (const { ticker, held, events, checks, carry } of register.issuers) {
    // Before staging, a new hold's values are not yet read from the published release.
    lines.push("- **" + ticker + "** · " + (carry?.from ? "Carried forward, values as of " + carry.from.asOf + " · " : carry ? "Carried without good values, withheld · " : "") +
      clean(held === undefined ? "Newly withheld. Keeps its last published valuation." : heldValuation(held)));
    for (const reason of carry?.reasons ?? []) lines.push("  - Not updated · " + clean(carryReasonText(reason)));
    for (const { symbol, event } of events)
      lines.push("  - [" + clean(filingLabel(event)) + "](" + filingLink(event) + ") · " + event.classification +
        " · clear with `" + clearanceRow(symbol, event) + "` in scripts/refresh/reviewedEvents.ts");
    for (const check of checks ?? []) lines.push("  - Model review · " + clean(containmentText(check)));
  }
  if (count) lines.push("", "Withheld by the filing rules or a failed model check. The issuer keeps its last published " +
    "valuation, marked as held, until a reviewer records a decision or its saved statements include a 10-Q or 10-K for a " +
    "period ending on or after the filing, and a later weekly run's checks pass for it. See docs/market-refresh.md, " +
    "Withheld issuers and Contained issuers.", "");
  if (released.length) lines.push("Released after review or by saved statements: " + released.join(", ") + ".", "");
  const notes = register.releases ?? [];
  if (notes.length) {
    lines.push("### Filings noted on the filed statements · " + notes.length, "",
      "These issuers publish normally. Each page notes the filing until a 10-Q or 10-K that reflects it is saved.", "");
    for (const { ticker, event } of notes)
      lines.push("- **" + ticker + "** · " + noteTitle(event) + " · [" + clean(filingLabel(event)) + "](" + filingLink(event) + ")");
    lines.push("");
  }
  return lines.join("\n");
}
