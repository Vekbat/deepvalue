// A memo the memo lane rewrote (scripts/memos) carries its own basis, recorded while it was pinned. Once a later
// refresh dates it, the company page must read that basis, not the Dec 11 basis file, which knows only the memo it
// replaced.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { PublishedBrief, SavedBrief } from "@/workspace/brief";
import type { DatedPin, MemoBasis } from "@/workspace/datedMemo";
import { readMemoBasis } from "@/workspace/memoBasis";
import { datedMemoFor } from "@/workspace/savedMemos";

type Draft = SavedBrief & { evidence: string; basis?: MemoBasis };
const drafts: Record<string, Draft> = JSON.parse(readFileSync("src/ai/saved/memos-2026-12-11.json", "utf8"));
const file = readMemoBasis();
const TICKER = "AAPL";

/** The memo as the lane writes it, with a basis that differs from the file's record (a renamed issuer). */
const own: MemoBasis = { ...file.issuers[TICKER]!, company: "Apple Renamed" };
const rewritten: Record<string, Draft> = { [TICKER]: { ...drafts[TICKER]!, basis: own } };

function index(company: string, digest = drafts[TICKER]!.digest): Record<string, PublishedBrief> {
  const draft = drafts[TICKER]!;
  const dated: DatedPin = { digest, reviewDigest: draft.reviewDigest!, asOf: file.asOf, cik: own.cik, company };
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
    // Without its own basis the same memo reads the file's record, as every unrewritten memo does.
    expect(await datedMemoFor(TICKER, own.cik, index("Apple Renamed"), { [TICKER]: drafts[TICKER]! })).toBeUndefined();
    const plain = await datedMemoFor(TICKER, own.cik, index(file.issuers[TICKER]!.company), { [TICKER]: drafts[TICKER]! });
    expect(plain && "dated" in plain).toBe(true);
  });

  it("must be bound to the memo's own evidence", async () => {
    const unbound = { [TICKER]: { ...rewritten[TICKER]!, basis: { ...own, digest: "0".repeat(64) } } };
    expect(await datedMemoFor(TICKER, own.cik, index("Apple Renamed"), unbound)).toBeUndefined();
  });
});
