import assert from "node:assert/strict";
import { z } from "zod";
import { digest } from "../../src/data/contentDigest";
import { closeInstant } from "../../src/data/reference/exchangeCalendar";
import { filingLabel, filingLink, filingReflected, heldValuation, noteTitle, type FilingRegister, type StatementBasis } from "../../src/data/universe/filingHolds";
import { EventEntry, type EventTarget } from "./submissionWindow";
import { noteKind } from "../../src/data/universe/filingRules";
import baseline from "./issuer-baseline.json";
import members from "../../src/data/universe/manifest.json";

/**
 * Issuers the public receipt (scripts/check/public.mjs) and the share image (scripts/universe/share-figures.ts)
 * value directly. Withholding one would break the post-release checks, so an unresolved filing for it holds the
 * release instead.
 */
export const RECEIPT_ISSUERS: readonly string[] = ["HCA"];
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
/** The company workspace an SEC issuer symbol belongs to: NWS files as News Corp, saved under NWSA. Outside peers keep their own. */
export function workspaceTicker(symbol: string, cik: string) {
  const match = baseline.find(row => row.cik_str === Number(cik) && row.ticker === symbol);
  assert(match, "Invalid SEC issuer for " + symbol);
  return primary.get(cik) ?? symbol;
}
export const isMember = (ticker: string) => members.entries.some(e => e.ticker === ticker);

const day = z.iso.date();
const money = z.number().finite().nullable();
const Held = z.strictObject({ asOf: day, price: money, value: money, method: z.string().min(1).max(80).nullable(), gap: money });
const Issuer = z.strictObject({
  ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/),
  held: Held.nullable(),
  events: z.array(z.strictObject({ symbol: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/), event: EventEntry })).min(1).max(200),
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
  for (const { ticker, held, events } of issuers) {
    if (RECEIPT_ISSUERS.includes(ticker)) fail(ticker + " anchors the public receipt and cannot be withheld");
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
  published: { date: string; rows: readonly Row[] }): PendingFilings {
  // A filing the issuer's saved statements now reflect leaves the register: its hold or note has expired (plan P3).
  const reflected = (row: PendingEvent) => filingReflected(row.event, review.statements[row.ticker]);
  const pending = review.pending.filter(row => !reflected(row));
  assert.equal(prior.asOf, published.date, "Register and published release differ");
  assert(session > prior.asOf, "Register session must advance");
  const byTicker = new Map<string, PendingEvent[]>();
  for (const row of pending) byTicker.set(row.ticker, [...byTicker.get(row.ticker) ?? [], row]);
  const issuers = [...byTicker.keys()].sort().map(ticker => {
    const carried = prior.issuers.find(i => i.ticker === ticker);
    let held: PendingFilings["issuers"][number]["held"] = null;
    if (carried) held = carried.held;
    else if (isMember(ticker)) {
      const row = published.rows.find(r => r.ticker === ticker);
      assert(row, ticker + " missing from the published release");
      held = { asOf: published.date, price: row.price, value: row.value, method: row.method, gap: row.gap };
    }
    const events = byTicker.get(ticker)!.map(({ symbol, event }) => ({ symbol, event }))
      .sort((a, b) => (a.symbol + "/" + a.event.accession).localeCompare(b.symbol + "/" + b.event.accession, "en-US"));
    return { ticker, held, events };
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
type Listed = { ticker: string; held?: FilingRegister["issuers"][number]["held"]; events: readonly { symbol: string; event: EventTarget }[] };
export function registerSummary(register: { issuers: readonly Listed[]; releases?: FilingRegister["releases"] },
  released: readonly string[] = [], anomaly: string | null = null) {
  const count = register.issuers.length;
  const lines = ["### Withheld issuers · " + count, ""];
  if (anomaly) lines.push("**" + clean(anomaly) + "**", "");
  if (!count) lines.push("None. Every issuer publishes this week's valuation.", "");
  for (const { ticker, held, events } of register.issuers) {
    // Before staging, a new hold's values are not yet read from the published release.
    lines.push("- **" + ticker + "** · " + clean(held === undefined ? "Newly withheld. Keeps its last published valuation." : heldValuation(held)));
    for (const { symbol, event } of events)
      lines.push("  - [" + clean(filingLabel(event)) + "](" + filingLink(event) + ") · " + event.classification +
        " · clear with `" + clearanceRow(symbol, event) + "` in scripts/refresh/reviewedEvents.ts");
  }
  if (count) lines.push("", "Withheld by the filing rules. The issuer keeps its last published valuation, marked as held, " +
    "until a reviewer records a decision or its saved statements include a 10-Q or 10-K for a period ending on or after " +
    "the filing. See docs/market-refresh.md, Withheld issuers.", "");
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
