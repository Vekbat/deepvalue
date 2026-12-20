import type { CompanyFinancials } from "../../src/data/model";
import { splitsToApply, type StockSplit } from "../../src/data/mapping/splits";
import type { SavedPeers } from "../../src/data/providers/demo";
import { peerEntryAt } from "../capture-peers";
import { applyMarketSplits } from "../universe/prices";
import { savedSplits } from "../universe/refreshLib";
import { checkKey, HeldSplit, type PendingFilings, RECEIPT_ISSUERS, SHARE_SPLIT } from "./pendingFilings";
import type { MarketHistory } from "./marketData";
import type { Issue } from "./liveStage";
import { reviewedSplit, sameSplit, REVIEWED_SPLITS, ReviewedSplit } from "./splitDecisions";
export { REVIEWED_SPLITS, ReviewedSplit };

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
 * last good release (carried.ts filingCarries) and an outside peer keeps its entire last published entry.
 * The stage decides from the captured histories and main's release; the proposal verifier decides again from the histories
 * the evidence carries and main's checkout (verifyProposal.ts verifySplits). A reviewed decision (reviewedSplits.json)
 * applies or ignores one split; a 10-Q or 10-K for a period ending on or after it ends the hold, since its statements are
 * already on the new basis. A regular split reported in time is applied as before.
 */

/** The price source lists every split as new shares for old ones; a split in lowest terms, compared by ratio. */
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

export type SplitReview = { confirmed: StockSplit[]; held: HeldSplit[]; unknownBasis?: true };

export function reviewSplits(ticker: string, splits: readonly StockSplit[], previous: string, reflected: readonly StockSplit[],
  decisions: readonly ReviewedSplit[] = REVIEWED_SPLITS): SplitReview {
  const confirmed: StockSplit[] = [], held: HeldSplit[] = [];
  for (const split of splits) {
    const decision = reviewedSplit(ticker, split, decisions);
    if (reflected.some(r => sameSplit(r, split))) { confirmed.push(split); continue; }
    if (decision === "ignore") continue;
    const late = split.date <= previous, irregular = !regularSplit(split);
    const conflict = reflected.some(r => r.date === split.date);
    if (!conflict && (decision === "apply" || !(late || irregular))) confirmed.push(split);
    else held.push(HeldSplit.parse({ ...split, reportedAfter: late ? previous : null, irregular,
      ...(conflict && { reason: "conflicting ratio" }) }));
  }
  return { confirmed, held };
}

// Checking a hold must never try to apply a conflicting ratio to main's already restated figures.
export function heldDue(f: CompanyFinancials, held: readonly HeldSplit[], session: string): HeldSplit[] {
  const balance = f.ltm.balanceSheet?.date ?? f.annual.balanceSheets.at(-1)?.date ?? "";
  return held.filter(s => s.date > balance && s.date <= session && !savedSplits(f).some(r => sameSplit(r, s)));
}

export type Release = {
  company(ticker: string): CompanyFinancials | null;
  outside: Readonly<Record<string, CompanyFinancials>>;
  peers: Readonly<SavedPeers["peers"]>;
  prior?: PendingFilings;
  price?: (ticker: string) => number | undefined;
};

/** Outside filings are as filed. Require a unique reproduction at the published close, within floating point
 * rounding (one part per trillion, less than one share even at 100 billion shares). Never choose the nearest miss. */
export function splitsOnMain(ticker: string, splits: readonly StockSplit[], previous: string, release: Release): StockSplit[] | null {
  const company = release.company(ticker);
  if (company) return savedSplits(company);
  const outside = release.outside[ticker], entry = release.peers[ticker];
  const published = entry?.figures.dilutedShares;
  if (!outside || !entry?.quote || !published || published <= 0) return null;
  const due = splitsToApply(outside, splits, entry.quote.asOf ?? previous);
  if (due.length > 4) return null;
  let match: StockSplit[] | null = null;
  for (let mask = 0; mask < 1 << due.length; mask++) {
    const subset = due.filter((_, i) => mask & (1 << i));
    const financials = structuredClone(outside);
    applyMarketSplits({ financials, quote: null }, subset, previous);
    const shares = peerEntryAt(financials, entry.quote.price).dilutedShares;
    if (shares !== null && Math.abs(shares - published) <= published * 1e-12) {
      if (match) return null;
      match = subset;
    }
  }
  return match;
}

/** Reconsider the published hold even if the vendor stopped listing it. Reviewed applications remain evidence
 * for outside peers on later runs, since their statements are stored as filed. */
export function reviewAgainst(ticker: string, splits: readonly StockSplit[], previous: string, release: Release,
  decisions: readonly ReviewedSplit[] = REVIEWED_SPLITS): SplitReview {
  const prior = release.prior?.issuers.find(i => i.ticker === ticker)?.checks?.flatMap(c => c.split ? [c.split] : []) ?? [];
  const events = new Map(splits.map(s => [s.date, s]));
  for (const s of [...prior, ...decisions.filter(d => d.ticker === ticker && d.decision === "apply" && d.date <= previous)]) {
    if (!events.has(s.date)) events.set(s.date, { date: s.date, numerator: s.numerator, denominator: s.denominator });
  }
  const listed = [...events.values()];
  const main = splitsOnMain(ticker, listed, previous, release);
  const review = reviewSplits(ticker, listed, previous, main ?? [], decisions);
  const company = release.company(ticker);
  if (company?.sector || (company?.kind && company.kind !== "operating")) {
    for (const s of splitsToApply(company, review.confirmed, listed.map(s => s.date).sort().at(-1) ?? previous)) {
      review.confirmed = review.confirmed.filter(r => r.date !== s.date);
      review.held.push({ ...s, reportedAfter: null, irregular: !regularSplit(s), reason: "specialist restatement" });
    }
  }
  for (const s of prior) {
    if (reviewedSplit(ticker, s, decisions)) continue;
    review.confirmed = review.confirmed.filter(r => r.date !== s.date);
    review.held = review.held.filter(r => r.date !== s.date);
    review.held.push(s);
  }
  if (main === null) review.unknownBasis = true;
  return review;
}

/** Closes are saved to cents. The provider may normalize for all events or only actual splits. */
export function matchesPriorClose(history: MarketHistory, previous: string, price: number, confirmed: readonly StockSplit[]) {
  const from = history.bars.find(b => b.date === previous);
  const ratio = (events: readonly StockSplit[]) => events.filter(s => s.date > previous)
    .reduce((r, s) => r * s.numerator / s.denominator, 1);
  return from && [ratio(history.splits), ratio(confirmed)].some(r => Math.abs(from.close * r - price) <= 0.0051);
}

// A stale peer is already on a dated basis. A fresh split whose adjustment does not explain the
// prior close needs issuer review. A changed close unrelated to any split remains an integrity error.
export function reviewHistory(ticker: string, history: MarketHistory, previous: string, release: Release) {
  const review = reviewAgainst(ticker, history.splits, previous, release);
  const price = release.price?.(ticker);
  if (price === undefined || review.unknownBasis || (release.peers[ticker]?.quote?.asOf ?? previous) < previous) return review;
  if (matchesPriorClose(history, previous, price, review.confirmed)) return review;
  const original = release.company(ticker) ?? release.outside[ticker];
  const due = heldDue(original, review.held, history.bars.at(-1)!.date);
  const fresh = review.confirmed.filter(s => s.date > previous);
  if (!history.bars.some(b => b.date === previous) || (!due.length && !fresh.length)) throw Error(ticker + " prior close mismatch");
  for (const s of fresh) review.held.push({ ...s, irregular: !regularSplit(s), reportedAfter: null, reason: "unreconciled close" });
  review.confirmed = review.confirmed.filter(s => s.date <= previous);
  return review;
}

export function unresolvedBasis(review: SplitReview, current: CompanyFinancials, previous: CompanyFinancials) {
  const period = current.source.latestFiledPeriod, prior = previous.source.latestFiledPeriod;
  return review.unknownBasis && !(period && prior && period > prior);
}

// No split date or ratio can be inferred when a previously applied listing vanishes altogether.
export const peerBasisIssue = (ticker: string): Issue => ({ ticker, text: ticker + " published share basis cannot be reproduced",
  containment: { kind: "check", subject: "filing:peerBasis" } });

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
  const why = [held.reportedAfter && "reported after the " + held.reportedAfter + " release", held.irregular && "irregular ratio", held.reason]
    .filter(Boolean).join(", ");
  return { ticker, text: ticker + " " + held.numerator + "-for-" + held.denominator + " share split effective " + held.date +
    " held (" + why + ")",
    containment: RECEIPT_ISSUERS.includes(ticker) ? null : { kind: "check", subject: SHARE_SPLIT, split: held } };
}
