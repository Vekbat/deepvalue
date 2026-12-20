import assert from "node:assert/strict";
import { z } from "zod";
import type { CompanyFinancials } from "../../src/data/model";
import { splitsToApply, type StockSplit } from "../../src/data/mapping/splits";
import type { SavedPeers } from "../../src/data/providers/demo";
import { peerEntryAt } from "../capture-peers";
import { applyMarketSplits } from "../universe/prices";
import { savedSplits } from "../universe/refreshLib";
import { checkKey, HeldSplit, type PendingFilings, RECEIPT_ISSUERS, SHARE_SPLIT } from "./pendingFilings";
import type { Issue } from "./liveStage";
import file from "./reviewedSplits.json";

/**
 * Share splits a weekly run does not apply on its own (owner policy, Dec 20 2026: one company's problem never holds the
 * whole release).
 *
 * The price source lists each security's splits with its daily history, and the run restates a company's share counts and
 * per-share figures for every split after its latest balance sheet (src/data/mapping/splits.ts). Two kinds of listed split
 * are not evidence enough to do that unattended:
 * - late: dated on or before the session of the release main publishes, which did not reflect it. The source reported it
 *   after that release (International Paper's 1118-for-1000 split effective Dec 7, 2026 first appeared in the Dec 18
 *   capture; the Dec 11 release had priced IP on Dec 11 without it, and its daily closes show no step at Dec 7).
 * - irregular: a ratio that is not a regular share split (regularSplit). The source lists a spin-off or distribution's
 *   price adjustment this way, and restating the share count for one misstates it by the ratio (11.8% for IP).
 *
 * Such a split is held instead: never applied, and, while it is still due on the issuer's statements, the issuer is
 * contained for its share basis (SHARE_SPLIT, a containment of its own filing data), so a member is carried forward from its
 * last good release (carried.ts filingCarries) and an outside peer is repriced on the share basis main published, contained.
 * The stage decides from the captured histories and main's release; the proposal verifier decides again from the histories
 * the evidence carries and main's checkout (verifyProposal.ts verifySplits). A reviewed decision (reviewedSplits.json)
 * applies or ignores one split; a 10-Q or 10-K for a period ending on or after it ends the hold, since its statements are
 * already on the new basis. A regular split reported in time is applied as before.
 */

/** The price source lists every split as new shares for old ones; a split in lowest terms, compared by ratio. */
const sameRatio = (a: Pick<StockSplit, "numerator" | "denominator">, b: Pick<StockSplit, "numerator" | "denominator">) =>
  a.numerator * b.denominator === b.numerator * a.denominator;
const sameSplit = (a: StockSplit, b: StockSplit) => a.date === b.date && sameRatio(a, b);
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;

/**
 * Whether a ratio is a regular share split or reverse split: in lowest terms n-for-1 or 1-for-n up to 100 (2-for-1,
 * 8-for-1, 50-for-1, 1-for-20), or both terms at most 10 (3-for-2, 5-for-4, 2-for-3). Anything else is how the price
 * source lists a spin-off or distribution adjustment (1118-for-1000), or a ratio unusual enough to review first (a 5%
 * stock dividend's 21-for-20).
 */
export function regularSplit({ numerator, denominator }: Pick<StockSplit, "numerator" | "denominator">): boolean {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || numerator <= 0 || denominator <= 0 ||
    numerator === denominator) return false;
  const g = gcd(numerator, denominator), n = numerator / g, d = denominator / g;
  return (Math.min(n, d) === 1 && Math.max(n, d) <= 100) || Math.max(n, d) <= 10;
}

const day = z.iso.date();
/** A reviewer's decision on one held split: `apply` restates the statements for it, `ignore` never does. */
export const ReviewedSplit = z.strictObject({
  ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/),
  date: day,
  numerator: z.int().positive().max(Number.MAX_SAFE_INTEGER),
  denominator: z.int().positive().max(Number.MAX_SAFE_INTEGER),
  decision: z.enum(["apply", "ignore"]),
  reviewed: day,
  basis: z.string().min(20).max(500),
}).refine(r => r.numerator !== r.denominator && r.reviewed >= r.date, "A reviewed split changes the share count and is reviewed after it");
export type ReviewedSplit = z.infer<typeof ReviewedSplit>;
export const REVIEWED_SPLITS: readonly ReviewedSplit[] = z.strictObject({ description: z.string(), reviews: z.array(ReviewedSplit) })
  .parse(file).reviews;

/** A security's splits this run: those the run applies (`confirmed`) and those it holds (`held`, each with why). */
export type SplitReview = { confirmed: StockSplit[]; held: HeldSplit[] };

/**
 * Each split a security's price history lists (`splits`), against the release main publishes: its session (`previous`) and
 * the splits its statements reflect (`reflected`, splitsOnMain). A split main reflects, a reviewed `apply` and a regular
 * split dated after `previous` are confirmed; a reviewed `ignore` is dropped; any other is held, late (`reportedAfter`, the
 * release that did not reflect it) or irregular, or both.
 */
export function reviewSplits(ticker: string, splits: readonly StockSplit[], previous: string, reflected: readonly StockSplit[],
  decisions: readonly ReviewedSplit[] = REVIEWED_SPLITS): SplitReview {
  const confirmed: StockSplit[] = [], held: HeldSplit[] = [];
  for (const split of splits) {
    const decision = decisions.find(d => d.ticker === ticker && sameSplit(d, split))?.decision;
    if (decision === "ignore") continue;
    const late = split.date <= previous && !reflected.some(r => sameSplit(r, split));
    const irregular = !regularSplit(split);
    if (decision === "apply" || !(late || irregular)) confirmed.push(split);
    else held.push(HeldSplit.parse({ date: split.date, numerator: split.numerator, denominator: split.denominator,
      reportedAfter: late ? previous : null, irregular }));
  }
  return { confirmed, held };
}

/** The held splits still due on `financials` at `session` (splitsToApply): the ones its statements would be restated for. */
export function heldDue(financials: CompanyFinancials, held: readonly HeldSplit[], session: string): HeldSplit[] {
  return held.filter(split => splitsToApply(financials, [split], session).length);
}

/** Main's release, as its checkout commits it: each member's statements, the outside peers' statements and peer entries. */
export type Release = {
  company(ticker: string): CompanyFinancials | null;
  outside: Readonly<Record<string, CompanyFinancials>>;
  peers: Readonly<SavedPeers["peers"]>;
};

/**
 * The splits main's release reflects for a security. A member's company file records each split it was restated for (its
 * share-split-applied warning). An outside peer's statements are saved as filed and repriced every week, restated for each
 * split its price history then listed (capture-peers.ts repricePeers), so nothing records which: of the splits dated on or
 * before `previous` and due on main's statements there, the set main applied is the one whose diluted shares, at main's own
 * close, come nearest the diluted shares main published. An outside peer main published no entry for has no basis to
 * compare, and nothing is late for it.
 */
export function splitsOnMain(ticker: string, splits: readonly StockSplit[], previous: string, release: Release): StockSplit[] {
  const company = release.company(ticker);
  if (company) return savedSplits(company);
  const outside = release.outside[ticker], entry = release.peers[ticker];
  const before = splits.filter(s => s.date <= previous);
  const published = entry?.figures.dilutedShares ?? null;
  if (!outside || !entry?.quote || published === null || !(published > 0)) return before;
  const due = splitsToApply(outside, before, previous);
  assert(due.length <= 4, ticker + " lists more splits since its latest balance sheet than can be compared");
  let best: StockSplit[] = [], gap = Infinity;
  for (let mask = 0; mask < 1 << due.length; mask++) {
    const subset = due.filter((_, i) => mask & (1 << i));
    const financials = structuredClone(outside);
    applyMarketSplits({ financials, quote: null }, subset, previous);
    const shares = peerEntryAt(financials, entry.quote.price).dilutedShares;
    const distance = shares !== null && shares > 0 ? Math.abs(Math.log(shares / published)) : Infinity;
    if (distance < gap) [best, gap] = [subset, distance];
  }
  return best;
}

/** One security's review against main's release: splitsOnMain, then reviewSplits. */
export function reviewAgainst(ticker: string, splits: readonly StockSplit[], previous: string, release: Release,
  decisions: readonly ReviewedSplit[] = REVIEWED_SPLITS): SplitReview {
  return reviewSplits(ticker, splits, previous, splitsOnMain(ticker, splits, previous, release), decisions);
}

/**
 * The containment a held split still due on an issuer's statements raises (SHARE_SPLIT): a member is carried for it
 * (carried.ts filingCarries), an outside peer is contained, and the issuer the public receipt values holds the release. A
 * split main's register already holds keeps why it was first held: once held, it is dated before every later release
 * without being reflected, which does not make it late.
 */
export function splitIssue(ticker: string, split: HeldSplit, prior: PendingFilings): Issue {
  const key = checkKey({ kind: "check", subject: SHARE_SPLIT, split });
  const before = prior.issuers.find(i => i.ticker === ticker)?.checks?.find(c => checkKey(c) === key)?.split;
  const reportedAfter = before ? before.reportedAfter ?? (split.irregular ? null : split.reportedAfter) : split.reportedAfter;
  const held = HeldSplit.parse({ ...split, reportedAfter });
  const why = [held.reportedAfter && "reported after the " + held.reportedAfter + " release", held.irregular && "irregular ratio"]
    .filter(Boolean).join(", ");
  return { ticker, text: ticker + " " + held.numerator + "-for-" + held.denominator + " share split effective " + held.date +
    " held (" + why + ")",
    containment: RECEIPT_ISSUERS.includes(ticker) ? null : { kind: "check", subject: SHARE_SPLIT, split: held } };
}
