// A memo the memo lane rewrote (scripts/memos) carries its own basis, recorded while it was pinned. Once a later
// refresh dates it, the company page must read that basis, not the Dec 11 basis file, which knows only the memo it
// replaced.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { digestOf, reviewKey, type PublishedBrief, type SavedBrief } from "@/workspace/brief";
import type { DatedPin, MemoBasis } from "@/workspace/datedMemo";
import { readMemoBasis } from "@/workspace/memoBasis";
import { HISTORICAL_MEMOS } from "@/workspace/memoSet";
import { datedMemoFor, savedMemoFor } from "@/workspace/savedMemos";

type Draft = SavedBrief & { evidence: string; basis?: MemoBasis };
const drafts: Record<string, Draft> = JSON.parse(readFileSync(HISTORICAL_MEMOS, "utf8"));
const file = readMemoBasis();
const TICKER = "AAPL";

/** A record as the lane seals it (scripts/memos/lane.ts): the review digest binds its own basis. */
async function seal(record: Draft, basis: MemoBasis): Promise<Draft> {
  const sealed = { ...record, savedOn: "2026-12-19", model: "Claude Sonnet 5.5", reviewedBy: "Astra 6.3", basis };
  return { ...sealed, reviewDigest: await digestOf(reviewKey(TICKER, sealed)) };
}

/** The memo as the lane writes it, with a basis that differs from the file's record (a renamed issuer). */
const own: MemoBasis = { ...file.issuers[TICKER]!, company: "Apple Renamed" };
const rewritten: Record<string, Draft> = { [TICKER]: await seal(drafts[TICKER]!, own) };

function index(company: string, memos: Record<string, Draft> = rewritten): Record<string, PublishedBrief> {
  const draft = memos[TICKER]!;
  const dated: DatedPin = { digest: draft.digest, reviewDigest: draft.reviewDigest!, asOf: file.asOf, cik: own.cik, company };
  return { [TICKER]: { digest: "f".repeat(64), savedOn: "2026-12-25", model: null,
    memo: { headline: "Brief", summary: "Check margins.", sections: [{ heading: "Forecast", paragraphs: ["Review the base case."] }], caveats: [] }, dated } };
}

describe("a rewritten memo's own basis", () => {
  it("is what the dated memo is verified against", async () => {
    const result = await datedMemoFor(TICKER, own.cik, index("Apple Renamed"), rewritten);
    expect(result && "dated" in result ? result.dated.company : null).toBe("Apple Renamed");
  });

  it("replaces the basis file's record for that memo, which no longer matches", async () => {
    expect(await datedMemoFor(TICKER, own.cik, index(file.issuers[TICKER]!.company), rewritten)).toBeUndefined();
    // Without its own basis the Dec 11 memo reads the file's record, as every unrewritten memo does.
    const original = { [TICKER]: drafts[TICKER]! };
    expect(await datedMemoFor(TICKER, own.cik, index("Apple Renamed", original), original)).toBeUndefined();
    const plain = await datedMemoFor(TICKER, own.cik, index(file.issuers[TICKER]!.company, original), original);
    expect(plain && "dated" in plain).toBe(true);
  });

  it("must be bound to the memo's own evidence", async () => {
    const unbound = { [TICKER]: await seal(drafts[TICKER]!, { ...own, digest: "0".repeat(64) }) };
    expect(await datedMemoFor(TICKER, own.cik, index("Apple Renamed", unbound), unbound)).toBeUndefined();
  });

  it("is bound by the review digest: no field of it changes without a fresh review", async () => {
    const report = own.report ?? { form: "10-Q", accession: "0000320193-26-000001", filed: "2026-11-01" };
    for (const change of [{ report: { ...report, accession: "0000320193-99-999999" } }, { report: null }, { transaction: "A new note." },
      { method: "evEbitda" }, { multiple: null }, { cik: "0000000001" }, { company: "Apple Inc. (edited)" }] as Partial<MemoBasis>[]) {
      // The repro: only the basis changes, and both digests are kept.
      const edited = { [TICKER]: { ...rewritten[TICKER]!, basis: { ...own, ...change } } };
      const company = edited[TICKER]!.basis!.company;
      expect(await datedMemoFor(TICKER, edited[TICKER]!.basis!.cik, index(company, edited), edited), JSON.stringify(change)).toBeUndefined();
      expect(await savedMemoFor(TICKER, { [TICKER]: { digest: own.digest, reviewDigest: rewritten[TICKER]!.reviewDigest! } }, edited), JSON.stringify(change)).toBeUndefined();
    }
    // The sealed record itself is served, current and dated.
    expect(await savedMemoFor(TICKER, { [TICKER]: { digest: own.digest, reviewDigest: rewritten[TICKER]!.reviewDigest! } }, rewritten)).toMatchObject({ digest: own.digest });
    // A Dec 11 record keeps its original review digest, and gains no basis without a fresh review.
    const original = drafts[TICKER]!;
    expect(original.basis).toBeUndefined();
    expect(original.reviewDigest).toBe(await digestOf(reviewKey(TICKER, original)));
    const pin = { [TICKER]: { digest: original.digest, reviewDigest: original.reviewDigest! } };
    expect(await savedMemoFor(TICKER, pin, { [TICKER]: original })).toBeDefined();
    expect(await savedMemoFor(TICKER, pin, { [TICKER]: { ...original, basis: own } })).toBeUndefined();
  });
});
