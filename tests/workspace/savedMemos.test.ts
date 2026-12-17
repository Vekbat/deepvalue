import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import archive from "@/data/briefs.json";
import { resolveDataSources } from "@/data/sources";
import { MemoTab } from "@/components/tabs/MemoTab";
import { useWorkspace, WorkspaceProvider } from "@/components/workspace/WorkspaceProvider";
import { evidenceKey, matchingMemo, type PublishedBrief, type SavedBrief, type SavedMemo } from "@/workspace/brief";
import { memoFacts } from "@/workspace/memoFacts";
import { loadWorkspace } from "@/workspace/load";
import { savedMemoFor } from "@/workspace/savedMemos";
import { HISTORICAL_MEMOS, readMemoSet } from "@/workspace/memoSet";

vi.mock("server-only", () => ({}));
type Draft = SavedBrief & { evidence: string };
const index = archive as Record<string, PublishedBrief>;
// Fixtures from the fixed Dec 11 set; the published index is checked against the memos actually served (memoSet.ts).
const drafts: Record<string, Draft> = JSON.parse(readFileSync(HISTORICAL_MEMOS, "utf8"));
const servedSet = readMemoSet().memos;
// Keep a real reviewed fixture even when a later close replaces every pin.
const draft = drafts.APD!;
const pin = { digest: draft.digest, reviewDigest: draft.reviewDigest! };
const local = { digest: "a".repeat(64), savedOn: "2026-12-18", model: null, memo: draft.memo };
const source = resolveDataSources({ DATA_MODE: "demo" });

/** The model brief itself: its byline, an article and no unavailable-state alert. */
function expectModelBrief(html: string, ticker = "") {
  expect(html, ticker).toMatch(/<p class="[^"]*text-claret">Current model brief(?: · Price on [^<]+)?<\/p>/);
  expect(html, ticker).toContain("<article");
  expect(html, ticker).not.toContain("Current model brief unavailable");
  expect(html, ticker).not.toContain('role="alert"');
  expect(html, ticker).not.toContain("Reviewed by AI");
}

/** The text a reader sees: tags removed and entities decoded. */
const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function CurrentEvidence() {
  const workspace = useWorkspace();
  return evidenceKey(workspace.company.identity.ticker, memoFacts({ ...workspace, inputs: workspace.defaults }));
}

async function memoHtml(ticker: string, savedMemo?: SavedMemo, child: () => React.ReactNode = MemoTab) {
  const loaded = await loadWorkspace(ticker, source);
  if (!loaded.ok) throw new Error(ticker);
  const props = { data: { ...loaded.data, savedMemo }, children: createElement(child) };
  return renderToStaticMarkup(createElement(WorkspaceProvider, props));
}

describe("reviewed memos for the current snapshot", () => {
  it("serves every published pin and no local brief as a saved memo", async () => {
    for (const [ticker, entry] of Object.entries(index)) {
      const served = await savedMemoFor(ticker);
      if ("memo" in entry) {
        expect(entry.model, ticker).toBeNull();
        expect(served, ticker).toBeUndefined();
      } else {
        expect(served, ticker).toMatchObject({ model: "AI", reviewedBy: "AI", digest: entry.digest, evidence: servedSet[ticker]!.evidence });
        expect(served!.memo, ticker).toEqual(servedSet[ticker]!.memo);
      }
    }
  });

  it("serves only a memo whose evidence, text, issuer and pin all agree", async () => {
    const ticker = "APD";
    const pinned = { APD: pin };
    const served = await savedMemoFor(ticker, pinned, drafts);
    expect(served).toMatchObject({ model: "AI", reviewedBy: "AI", digest: draft.digest, evidence: draft.evidence });
    expect(served!.memo).toEqual(draft.memo);
    const tampered = (change: Partial<Draft>) => savedMemoFor(ticker, pinned, { [ticker]: { ...draft, ...change } });
    expect(await tampered({ evidence: draft.evidence + " " })).toBeUndefined();
    expect(await tampered({ memo: { ...draft.memo, summary: draft.memo.summary + " Revised." } })).toBeUndefined();
    expect(await tampered({ reviewedBy: "another reviewer" })).toBeUndefined();
    expect(await savedMemoFor("LIN", { LIN: pin }, { LIN: draft })).toBeUndefined();
    expect(await savedMemoFor(ticker, { [ticker]: { ...draft, model: null } as PublishedBrief }, drafts)).toBeUndefined();
    expect(await savedMemoFor(ticker, pinned, {})).toBeUndefined();
  });

  it("allows an archived draft to outlive its pin and renders the current brief", async () => {
    expect(await savedMemoFor("APD", {}, drafts)).toBeUndefined();
    expect(await savedMemoFor("APD", { APD: { ...pin, digest: local.digest } }, drafts)).toBeUndefined();
    const saved = await savedMemoFor("APD", { APD: local }, drafts);
    expect(saved).toBeUndefined();
    const html = await memoHtml("APD", saved);
    expectModelBrief(html);
    expect(html).not.toContain("memo-unsupported");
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
      // Exercise the matching and tamper paths even after a quote roll.
      // A fixture with no numeric claims can use the new model evidence.
      const saved = await savedMemoFor(ticker) ?? {
        model: "AI", reviewedBy: "AI", digest: local.digest, savedOn: local.savedOn,
        evidence: visible(await memoHtml(ticker, undefined, CurrentEvidence)),
        memo: { headline: "Review", summary: "Check the assumptions.", caveats: [],
          sections: [{ heading: "Operating assumptions", paragraphs: ["Check margins."] }] },
      };
      const html = await memoHtml(ticker, saved);
      expect(html, ticker).toContain("Saved AI memo · Reviewed by AI");
      expect(visible(html), ticker).toContain(saved.memo.sections[0]!.heading);
      expect(html, ticker).not.toContain("memo-unsupported");
      expect(html, ticker).not.toContain('role="alert"');
      // Figures render as linked cells, so compare the words: this memo's summary, not another issuer's.
      const words = (text: string) => text.replace(/[^A-Za-z]+/g, " ").trim();
      expect(words(visible(html)), ticker).toContain(words(saved.memo.summary));
      // Changed evidence: the model brief stands in.
      const moved = await memoHtml(ticker, { ...saved, evidence: saved.evidence.replace(/\]\]$/, "],[\"x\",\"y\"]]") });
      expectModelBrief(moved, ticker);
      // A figure the evidence does not hold: never a partly struck memo, the model brief instead.
      const invented = { ...saved, memo: { ...saved.memo, summary: saved.memo.summary + " It trades at 99.9x." } };
      const refused = await memoHtml(ticker, invented);
      expectModelBrief(refused, ticker);
      expect(refused, ticker).not.toContain("99.9x");
    }
  });
});
