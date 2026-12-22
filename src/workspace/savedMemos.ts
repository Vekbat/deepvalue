import "server-only";
import { createHash } from "node:crypto";
import published from "@/data/briefs.json";
import { publicBrief, resolveBrief, unsupportedDates, type PublishedBrief, type SavedMemo } from "./brief";
import { memoSegments, memoText } from "@/ai/memoText";
import { readMemoBasis } from "./memoBasis";
import { readMemoSet, type SavedRecord } from "./memoSet";
import { slotMemoProblem } from "./slotMemo";
import { correction, isMemoDate, staleCodes, storedEvidence, type DatedMemo, type MemoRefresh } from "./datedMemo";

// Reviewed memos: the fixed Dec 11 set with the memo lane's rewritten records in place (memoSet.ts). Read from disk at
// request time, as the company snapshots are, so the company route does not compile them in. The publication index
// (briefs.json) pins each one by evidence and review digest. A memo whose evidence, text or attribution changed is
// never served.
// A memo the memo lane rewrote carries its own basis, recorded while it was pinned (scripts/briefs.ts); the rest of
// the set reads theirs from the checksummed basis file.
type Draft = SavedRecord;
let basis: ReturnType<typeof readMemoBasis> | undefined;
let cached: Record<string, Draft> | undefined;
const drafts = () => (cached ??= readMemoSet().memos);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** The published, reviewed memo for an issuer, with the evidence it was written from, or nothing. */
export async function savedMemoFor(ticker: string, index: Record<string, PublishedBrief> = published as Record<string, PublishedBrief>,
  memos: Record<string, Draft> = drafts()): Promise<SavedMemo | undefined> {
  if (!Object.hasOwn(index, ticker) || !Object.hasOwn(memos, ticker)) return undefined;
  const draft = memos[ticker]!;
  if (typeof draft.evidence !== "string" || sha(draft.evidence) !== draft.digest) return undefined;
  // A memo a later check found wrong (datedMemo.ts CORRECTIONS) is never served as current, whatever the index says.
  if (correction(ticker, draft.reviewDigest)) return undefined;
  if (draft.slots && slotMemoProblem(draft.memo, draft.slots)) return undefined;
  const brief = publicBrief(await resolveBrief(ticker, index[ticker], draft));
  return brief?.model ? { ...brief, evidence: draft.evidence } : undefined;
}

/**
 * Once a refresh moves the evidence, the reviewed memo the issuer's local brief is pinned to (briefs.json `dated`):
 * dated research with the stored evidence it was written from, or, when a rule has withdrawn it, only its close and
 * the rules' reasons. Nothing when the page's issuer is not the one the memo is about (its SEC CIK), or when the pin,
 * digests, review or any figure or date in it fails to verify against its own stored evidence and the issuer's name
 * at that close. A held issuer's page never asks (src/app/company/[ticker]/page.tsx).
 */
export async function datedMemoFor(ticker: string, cik: string, index: Record<string, PublishedBrief> = published as Record<string, PublishedBrief>,
  memos: Record<string, Draft> = drafts()): Promise<{ dated: DatedMemo } | { refresh: MemoRefresh } | undefined> {
  if (!Object.hasOwn(index, ticker) || !Object.hasOwn(memos, ticker)) return undefined;
  const entry = index[ticker]!;
  const pin = "memo" in entry ? entry.dated : undefined;
  if (!pin || typeof pin.cik !== "string" || pin.cik !== cik || typeof pin.company !== "string" || !pin.company.trim()) return undefined;
  const draft = memos[ticker]!;
  if (typeof draft.evidence !== "string" || sha(draft.evidence) !== draft.digest) return undefined;
  const fixed = draft.basis !== undefined ? draft.basis : (basis ??= readMemoBasis()).issuers[ticker];
  if (!fixed || fixed.cik !== pin.cik || fixed.company !== pin.company || fixed.digest !== pin.digest) return undefined;
  const stored = storedEvidence(draft.evidence);
  if (!stored || stored.ticker !== ticker || stored.asOf !== pin.asOf) return undefined;
  const brief = publicBrief(await resolveBrief(ticker, { digest: pin.digest, reviewDigest: pin.reviewDigest }, draft));
  if (!brief?.model) return undefined;
  if (pin.stale !== undefined || pin.withdrawn !== undefined) {
    // A withdrawn memo shows only why and since when; reasons or a close that cannot be read show nothing.
    const reasons = pin.stale === undefined ? undefined : staleCodes(pin.stale);
    const since = pin.withdrawn;
    return reasons && isMemoDate(since) && since >= pin.asOf ? { refresh: { asOf: pin.asOf, since, reasons } } : undefined;
  }
  // A corrected memo is only ever shown withdrawn: an index that does not yet say so shows nothing.
  if (correction(ticker, pin.reviewDigest)) return undefined;
  const request = { company: pin.company, asOf: stored.asOf, facts: stored.facts };
  const text = memoText(brief.memo);
  // A slot memo's figures come with their sources, and code wrote its dates in: nothing in its prose is left to look up.
  if (brief.slots ? slotMemoProblem(brief.memo, brief.slots)
    : memoSegments(text, request).some(s => s.kind === "figure" && s.fact === null) || unsupportedDates(text, request).length) return undefined;
  return { dated: { cik: pin.cik, company: pin.company, asOf: stored.asOf, savedOn: brief.savedOn, model: brief.model, ...(brief.reviewedBy ? { reviewedBy: brief.reviewedBy } : {}),
    memo: brief.memo, ...(brief.slots ? { slots: brief.slots } : {}), facts: stored.facts } };
}
