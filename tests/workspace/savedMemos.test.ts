import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import archive from "@/data/briefs.json";
import { resolveDataSources } from "@/data/sources";
import { MemoTab } from "@/components/tabs/MemoTab";
import { WorkspaceProvider } from "@/components/workspace/WorkspaceProvider";
import { matchingMemo, type PublishedBrief, type SavedBrief, type SavedMemo } from "@/workspace/brief";
import { loadWorkspace } from "@/workspace/load";
import { savedMemoFor } from "@/workspace/savedMemos";

vi.mock("server-only", () => ({}));
type Draft = SavedBrief & { evidence: string };
const index = archive as Record<string, PublishedBrief>;
const drafts: Record<string, Draft> = JSON.parse(readFileSync("src/ai/saved/memos-2026-12-11.json", "utf8"));
const pinned = Object.keys(index).filter(t => "reviewDigest" in index[t]!);
const source = resolveDataSources({ DATA_MODE: "demo" });

/** The text a reader sees: tags removed and entities decoded. */
const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

async function memoHtml(ticker: string, savedMemo: SavedMemo | undefined) {
  const loaded = await loadWorkspace(ticker, source);
  if (!loaded.ok) throw new Error(ticker);
  const props = { data: { ...loaded.data, savedMemo }, children: createElement(MemoTab) };
  return renderToStaticMarkup(createElement(WorkspaceProvider, props));
}

describe("reviewed memos for the current snapshot", () => {
  it("pins a reviewed memo for every published issuer", () => {
    expect(pinned.length).toBe(Object.keys(index).length);
    expect(Object.keys(drafts).sort()).toEqual(Object.keys(index).sort());
  });

  it("serves only a memo whose evidence, text, issuer and pin all agree", async () => {
    const ticker = "APD";
    const served = await savedMemoFor(ticker);
    expect(served).toMatchObject({ model: "AI", reviewedBy: "AI", digest: drafts[ticker]!.digest, evidence: drafts[ticker]!.evidence });
    const draft = drafts[ticker]!;
    const tampered = (change: Partial<Draft>) => savedMemoFor(ticker, index, { [ticker]: { ...draft, ...change } });
    expect(await tampered({ evidence: draft.evidence + " " })).toBeUndefined();
    expect(await tampered({ memo: { ...draft.memo, summary: draft.memo.summary + " Revised." } })).toBeUndefined();
    expect(await tampered({ reviewedBy: "another reviewer" })).toBeUndefined();
    expect(await savedMemoFor("LIN", index, { LIN: draft })).toBeUndefined();
    expect(await savedMemoFor(ticker, { [ticker]: { ...draft, model: null } as PublishedBrief }, drafts)).toBeUndefined();
    expect(await savedMemoFor(ticker, index, {})).toBeUndefined();
  });

  it("matches the evidence key exactly, never a near miss", () => {
    const saved = { ...drafts.APD!, evidence: JSON.stringify(["EX", [["A", "1.0%"]]]) } as SavedMemo;
    expect(matchingMemo(saved, "EX", [{ label: "A", value: "1.0%" }])).toBe(saved);
    expect(matchingMemo(saved, "EX", [{ label: "A", value: "1.1%" }])).toBeUndefined();
    expect(matchingMemo(saved, "EY", [{ label: "A", value: "1.0%" }])).toBeUndefined();
    expect(matchingMemo(undefined, "EX", [{ label: "A", value: "1.0%" }])).toBeUndefined();
  });

  it("opens on the reviewed memo while the model matches its evidence, and on the model brief otherwise", async () => {
    for (const ticker of ["APD", "HCA", "TSLA"]) {
      const saved = await savedMemoFor(ticker);
      expect(saved, ticker).toBeDefined();
      const html = await memoHtml(ticker, saved);
      expect(html, ticker).toContain("Saved AI memo · Reviewed by AI");
      expect(visible(html), ticker).toContain(saved!.memo.sections[0]!.heading);
      expect(html, ticker).not.toContain("memo-unsupported");
      // Changed evidence: the model brief stands in.
      const moved = await memoHtml(ticker, { ...saved!, evidence: saved!.evidence.replace(/\]\]$/, "],[\"x\",\"y\"]]") });
      expect(moved, ticker).toContain("Current model brief");
      expect(moved, ticker).not.toContain("Reviewed by AI");
      // A figure the evidence does not hold: never a partly struck memo, the model brief instead.
      const invented = { ...saved!, memo: { ...saved!.memo, summary: saved!.memo.summary + " It trades at 99.9x." } };
      const refused = await memoHtml(ticker, invented);
      expect(refused, ticker).toContain("Current model brief");
      expect(refused, ticker).not.toContain("99.9x");
    }
  });
});
