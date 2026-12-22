// =============================================================================
// GM's reviewed memo of the Dec 11, 2026 close gives net debt as consolidated debt less GM Financial's receivables, a
// calculation the DCF does not use (it nets the industrial business's own debt and cash: financeArmNotes.test.ts). It is
// withdrawn as a correction, named by its review checksum (CORRECTIONS in src/workspace/datedMemo.ts): GM's page shows
// the code-written brief and the withdrawal notice and no AI memo text, the memo lane may rewrite it, and a memo
// reviewed later in its place is not withdrawn.
// =============================================================================

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import archive from "@/data/briefs.json";
import { MemoTab } from "@/components/tabs/MemoTab";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { dec11Snapshot } from "../fixtures/dec11";
import { digestOf, reviewKey, type PublishedBrief, type SavedBrief } from "@/workspace/brief";
import {
  CORRECTIONS, STALE_CODES, STALE_TEXT, correction, isMemoDate, staleSentence, withdrawal, type DatedPin,
} from "@/workspace/datedMemo";
import { assembleWorkspace } from "@/workspace/load";
import { HISTORICAL_MEMOS, readMemoSet } from "@/workspace/memoSet";
import { datedMemoFor, savedMemoFor } from "@/workspace/savedMemos";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));

type Draft = SavedBrief & { evidence: string };
const drafts: Record<string, Draft> = JSON.parse(readFileSync(HISTORICAL_MEMOS, "utf8"));
const index = archive as Record<string, PublishedBrief>;
const GM = drafts.GM!;
const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const words = (text: string) => text.replace(/[^A-Za-z]+/g, " ").trim();
/** The operating workspace around its Memo tab. */
const withTab = (data: WorkspaceData) => ({ data, children: createElement(MemoTab) });
const historicalPin: DatedPin = {
  digest: GM.digest, reviewDigest: GM.reviewDigest!, asOf: "2026-12-11", cik: "0001467858", company: "General Motors",
};
const fixture = (dated: DatedPin): Record<string, PublishedBrief> => ({
  GM: { digest: "f".repeat(64), savedOn: "2026-12-18", model: null, dated,
    memo: { headline: "Brief", summary: "Check margins.", sections: [], caveats: [] } },
});

describe("a correction withdraws exactly the memo it names", () => {
  it("names GM's Dec 11 memo by its review checksum, worked here from the saved memo", async () => {
    expect(await digestOf(reviewKey("GM", GM))).toBe(GM.reviewDigest);
    expect(CORRECTIONS[GM.reviewDigest!]!.ticker).toBe("GM");
    // What the memo says, which the DCF does not do.
    expect(JSON.stringify(GM.memo)).toMatch(/deducts the finance arm’s receivables of 91,432 million from consolidated debt/);
  });

  it("applies to that memo of that issuer only, never to a memo reviewed in its place", () => {
    expect(correction("GM", GM.reviewDigest)).toMatchObject({ code: "correction" });
    expect(correction("GM", GM.reviewDigest)!.detail).toMatch(/consolidated debt less GM Financial's receivables: a calculation the DCF does not use/);
    expect(correction("GM", "c".repeat(64))).toBeUndefined();
    expect(correction("GM", undefined)).toBeUndefined();
    expect(correction("F", GM.reviewDigest)).toBeUndefined();
  });

  it("says why in plain words, first among the reasons", () => {
    expect(STALE_CODES[0]).toBe("correction");
    expect(STALE_TEXT.correction).not.toMatch(/[$\d]/);
    expect(staleSentence(["correction"])).toBe("a later check found that it described part of the valuation incorrectly");
    expect(staleSentence(["correction", "price-move"])).toBe(
      "a later check found that it described part of the valuation incorrectly and the share price moved more than 10%");
  });

  it("is one-way for that memo, and does not carry to a new one", () => {
    const memo = { digest: GM.digest, reviewDigest: GM.reviewDigest! };
    const first = withdrawal(undefined, memo, ["correction"], "2026-12-18")!;
    expect(first).toEqual({ stale: ["correction"], withdrawn: "2026-12-18" });
    const pin: DatedPin = { ...memo, asOf: "2026-12-11", cik: "0001467858", company: "General Motors", ...first };
    // A later week whose rules find nothing keeps it withdrawn, since the same close; a rule that fires joins it.
    expect(withdrawal(pin, memo, [], "2026-12-24")).toEqual(first);
    expect(withdrawal(pin, memo, ["price-move"], "2026-12-24")).toEqual({ stale: ["correction", "price-move"], withdrawn: "2026-12-18" });
    // A memo reviewed in its place starts afresh.
    expect(withdrawal(pin, { digest: "d".repeat(64), reviewDigest: "c".repeat(64) }, [], "2026-12-24")).toBeUndefined();
  });
});

describe("the published index and GM's page", () => {
  it("keeps the corrected checksum withdrawn for as long as the index carries it", async () => {
    const entry = index.GM;
    if (!entry) return;
    expect(entry.reviewDigest).not.toBe(GM.reviewDigest);
    const pin = "memo" in entry ? entry.dated : undefined;
    if (readMemoSet().memos.GM?.reviewDigest === GM.reviewDigest) expect(pin?.reviewDigest).toBe(GM.reviewDigest);
    if (!pin || pin.reviewDigest !== GM.reviewDigest) return;
    expect(pin).toMatchObject(historicalPin);
    expect(pin.stale).toContain("correction");
    expect(isMemoDate(pin.withdrawn) && pin.withdrawn >= pin.asOf).toBe(true);
    expect(await savedMemoFor("GM")).toBeUndefined();
    expect(await datedMemoFor("GM", pin.cik)).toEqual({ refresh: { asOf: pin.asOf, since: pin.withdrawn, reasons: pin.stale } });
  });

  it("shows the Dec 18 notice and the code-written brief without the corrected text on an unheld page", async () => {
    const { financials, quote } = dec11Snapshot("GM");
    const workspace = await assembleWorkspace(financials, { ...quote!, asOf: "2026-12-18" },
      { financials: "fixture", prices: "fixture", demoFinancials: true, demoPrices: true });
    const pin = { ...historicalPin, stale: ["correction"], withdrawn: "2026-12-18" };
    const entry = fixture(pin);
    expect(await savedMemoFor("GM", entry, drafts)).toBeUndefined();
    const result = await datedMemoFor("GM", pin.cik, entry, drafts);
    expect(result).toEqual({ refresh: { asOf: "2026-12-11", since: "2026-12-18", reasons: ["correction"] } });
    if (!result || !("refresh" in result)) throw new Error("Expected a withdrawal");
    const data = { ...workspace, memoRefresh: result.refresh };
    const text = visible(renderToStaticMarkup(createElement(WorkspaceProvider, withTab(data))));
    expect(text).toContain(`The reviewed memo from the Dec 11, 2026 close has been withdrawn since the Dec 18, 2026 close, until a new memo `
      + "is reviewed: a later check found that it described part of the valuation incorrectly. This brief is calculated from the latest close.");
    expect(text).toContain("Current model brief");
    expect(text).not.toContain("Reviewed memo · ");
    expect(text).not.toContain("Reviewed by AI");
    expect(words(text)).not.toContain(words(GM.memo.headline));
    expect(words(text)).not.toContain(words(GM.memo.summary));
    expect(text).not.toMatch(/receivables/);
  });

  it("never serves the corrected memo, even from an index that does not yet withdraw it", async () => {
    const cik = "0001467858";
    // Pinned as the current memo, on exactly its evidence.
    expect(await savedMemoFor("GM", { GM: { digest: GM.digest, reviewDigest: GM.reviewDigest! } } as Record<string, PublishedBrief>, drafts)).toBeUndefined();
    // Pinned as dated research, not withdrawn.
    const entry = fixture(historicalPin);
    expect(await datedMemoFor("GM", cik, entry, drafts)).toBeUndefined();
  });
});
