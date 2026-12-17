// The reviewed memo as dated research once a refresh moves its evidence: what the server serves (savedMemos.ts) and
// what the Memo tab shows (MemoTab.tsx, SavedBrief.tsx, DatedMemo.tsx). The refreshed index here is a fixture: the
// committed briefs.json pins every memo on its current evidence, which must serve exactly what it served before.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import archive from "@/data/briefs.json";
import { memoSegments, memoText } from "@/ai/memoText";
import { MemoTab } from "@/components/tabs/MemoTab";
import { KindWorkspace } from "@/components/workspace/KindWorkspace";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { resolveDataSources } from "@/data/sources";
import type { PublishedBrief, SavedBrief } from "@/workspace/brief";
import { storedEvidence, type DatedMemo, type DatedPin, type MemoRefresh } from "@/workspace/datedMemo";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { loadCompany } from "@/workspace/load";
import { datedMemoFor, savedMemoFor } from "@/workspace/savedMemos";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));

type Draft = SavedBrief & { evidence: string };
const drafts: Record<string, Draft> = JSON.parse(readFileSync("src/ai/saved/memos-2026-12-11.json", "utf8"));
const index = archive as Record<string, PublishedBrief>;
const source = resolveDataSources({ DATA_MODE: "demo" });
/** The operating workspace around its Memo tab. */
const withTab = (data: WorkspaceData) => ({ data, children: createElement(MemoTab) });
const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const words = (text: string) => text.replace(/[^A-Za-z]+/g, " ").trim();

/** A Dec 18 index entry: the local brief for the new evidence, pinned to the Dec 11 memo it replaces. */
function refreshed(ticker: string, stale?: DatedPin["stale"]): Record<string, PublishedBrief> {
  const draft = drafts[ticker]!;
  const dated: DatedPin = { digest: draft.digest, reviewDigest: draft.reviewDigest!, asOf: "2026-12-11", ...(stale ? { stale } : {}) };
  return { [ticker]: { digest: "f".repeat(64), savedOn: "2026-12-18", model: null, memo: { headline: "Brief", summary: "Check margins.",
    sections: [{ heading: "Forecast", paragraphs: ["Review the base case."] }], caveats: [] }, dated } };
}

async function served(ticker: string, entry = refreshed(ticker), memos: Record<string, Draft> = drafts) {
  const loaded = await loadCompany(ticker, source);
  if (!loaded.ok) throw new Error(ticker);
  return { loaded, result: await datedMemoFor(ticker, loaded.data.company.identity.name, entry, memos) };
}

async function operatingHtml(ticker: string, extra: Partial<WorkspaceData>) {
  const loaded = await loadCompany(ticker, source);
  if (!loaded.ok || loaded.kind !== "operating") throw new Error(ticker);
  const data = { ...(loaded.data as WorkspaceData), savedMemo: undefined, ...extra };
  return renderToStaticMarkup(createElement(WorkspaceProvider, withTab(data)));
}

async function kindHtml(ticker: string, extra: Partial<KindWorkspaceData>) {
  const loaded = await loadCompany(ticker, source);
  if (!loaded.ok || loaded.kind === "operating") throw new Error(ticker);
  const data = { ...(loaded.data as KindWorkspaceData), savedMemo: undefined, ...extra };
  return renderToStaticMarkup(createElement(KindWorkspace, { data, initialView: "memo" }));
}

/** The dated section: after the live brief, its close first, every figure a stored-evidence cell at that close. */
function expectDated(html: string, dated: DatedMemo, ticker: string) {
  const at = html.indexOf('id="reviewed-memo"');
  expect(at, ticker).toBeGreaterThan(html.indexOf("Current model brief"));
  const section = html.slice(at);
  const label = section.indexOf("Reviewed memo · Dec 11, 2026 close");
  expect(label, ticker).toBeGreaterThan(0);
  expect(label, ticker).toBeLessThan(section.indexOf("<h2"));
  expect(html, ticker).toContain('href="#reviewed-memo"');
  expect(html, ticker).not.toContain("memo-unsupported");
  expect(html, ticker).not.toContain('role="alert"');
  expect(words(visible(section)), ticker).toContain(words(dated.memo.summary));
  expect(visible(section), ticker).toContain("Saved AI memo · Reviewed by AI");
  const request = { company: "", asOf: dated.asOf, facts: dated.facts };
  const figures = memoSegments(memoText(dated.memo), request).filter((s) => s.kind === "figure");
  const cells = [...section.matchAll(/data-cell-id="dated\/[^"]+"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]!);
  expect(cells.length, ticker).toBe(figures.length);
  for (const label of cells) expect(label, ticker).toMatch(/, at the Dec 11, 2026 close\. Show the stored evidence\.$/);
  // Each is marked as stored with the memo, never as an entry the analyst made.
  const marks = [...section.matchAll(/data-cell-id="dated\/[^"]+"[^>]*data-source="([^"]+)"/g)].map((m) => m[1]);
  expect(marks.length, ticker).toBe(figures.length);
  expect(new Set(marks), ticker).toEqual(new Set(["stored"]));
  // Nothing in the dated memo is drawn from the model on screen.
  expect(section, ticker).not.toMatch(/data-cell-id="memo\//);
}

describe("dated memos on the committed snapshot", () => {
  it("serves no dated memo while every reviewed memo is pinned on its current evidence", async () => {
    for (const [ticker, entry] of Object.entries(index)) {
      expect("reviewDigest" in entry && !("memo" in entry), ticker).toBe(true);
      expect(await datedMemoFor(ticker, "Any"), ticker).toBeUndefined();
    }
  });
});

describe("a reviewed memo after a refresh moves its evidence", () => {
  it("is served as dated research with its stored evidence, and no longer as the current memo", async () => {
    for (const ticker of ["APD", "WFC", "PLD", "BX", "COST"]) {
      const entry = refreshed(ticker);
      expect(await savedMemoFor(ticker, entry, drafts), ticker).toBeUndefined();
      const { result } = await served(ticker, entry);
      expect(result && "dated" in result, ticker).toBe(true);
      const dated = (result as { dated: DatedMemo }).dated;
      expect(dated).toMatchObject({ asOf: "2026-12-11", savedOn: drafts[ticker]!.savedOn, model: "AI", reviewedBy: "AI" });
      expect(dated.memo, ticker).toEqual(drafts[ticker]!.memo);
      expect(dated.facts, ticker).toEqual(storedEvidence(drafts[ticker]!.evidence)!.facts);
    }
  });

  it("is withdrawn with its reasons, and never its text, once a rule marks it stale", async () => {
    const { result } = await served("APD", refreshed("APD", ["new-report", "price-move"]));
    expect(result).toEqual({ refresh: { asOf: "2026-12-11", reasons: ["new-report", "price-move"] } satisfies MemoRefresh });
    // Reasons that cannot be read withdraw the memo without a notice: never its text, never an empty explanation.
    for (const stale of [[], ["not-a-rule"], ["age", "not-a-rule"]]) {
      expect((await served("APD", refreshed("APD", stale))).result, JSON.stringify(stale)).toBeUndefined();
    }
  });

  it("is not served when the pin, digests, review or date do not verify", async () => {
    const draft = drafts.APD!;
    const entry = refreshed("APD");
    const pin = (entry.APD as { dated: DatedPin }).dated;
    const withPin = (change: Partial<DatedPin>) => ({ APD: { ...entry.APD!, dated: { ...pin, ...change } } as PublishedBrief });
    expect((await served("APD", withPin({ reviewDigest: "0".repeat(64) }))).result).toBeUndefined();
    expect((await served("APD", withPin({ digest: "0".repeat(64) }))).result).toBeUndefined();
    expect((await served("APD", withPin({ asOf: "2026-12-10" }))).result).toBeUndefined();
    const tampered = (change: Partial<Draft>) => served("APD", entry, { APD: { ...draft, ...change } });
    expect((await tampered({ evidence: draft.evidence + " " })).result).toBeUndefined();
    expect((await tampered({ memo: { ...draft.memo, summary: draft.memo.summary + " Revised." } })).result).toBeUndefined();
    expect((await tampered({ reviewedBy: "another reviewer" })).result).toBeUndefined();
    // Another issuer's pin, or none.
    expect((await served("APD", { APD: refreshed("LIN").LIN! })).result).toBeUndefined();
    expect((await served("APD", {})).result).toBeUndefined();
    // A stale pin still has to belong to the reviewed memo before its reasons are shown.
    expect((await served("APD", { APD: { ...entry.APD!, dated: { ...pin, stale: ["age"], reviewDigest: "0".repeat(64) } } as PublishedBrief })).result).toBeUndefined();
  });

  it("shows beneath an operating company's live brief, every figure linked to its stored evidence at its close", async () => {
    for (const ticker of ["APD", "COST", "MRNA"]) {
      const { result } = await served(ticker);
      const dated = (result as { dated: DatedMemo }).dated;
      const html = await operatingHtml(ticker, { datedMemo: dated });
      expect(html, ticker).toMatch(/<p class="[^"]*text-claret">Current model brief · Price on Dec 11, 2026<\/p>/);
      expectDated(html, dated, ticker);
      expect(html, ticker).toContain("Stored evidence · Dec 11, 2026 close");
      expect(html, ticker).not.toContain("withdrawn while it is refreshed");
    }
  });

  it("shows beneath a specialist's live brief the same way", async () => {
    for (const ticker of ["WFC", "PLD", "BX"]) {
      const { result } = await served(ticker);
      const dated = (result as { dated: DatedMemo }).dated;
      const html = await kindHtml(ticker, { datedMemo: dated });
      expect(html, ticker).toContain("Current model brief · Price on Dec 11, 2026");
      expectDated(html, dated, ticker);
    }
  });

  it("is replaced by a short notice, in words only, while it is refreshed", async () => {
    const refresh: MemoRefresh = { asOf: "2026-12-11", reasons: ["price-move", "transaction-note"] };
    const operating = visible(await operatingHtml("APD", { memoRefresh: refresh }));
    const specialist = visible(await kindHtml("WFC", { memoRefresh: refresh }));
    for (const [text, ticker] of [[operating, "APD"], [specialist, "WFC"]] as const) {
      expect(text, ticker).toContain("The reviewed memo from the Dec 11, 2026 close is withdrawn while it is refreshed: "
        + "the share price moved more than 10% and a transaction note changed. This brief is calculated from the latest close.");
      expect(text, ticker).toContain("Current model brief");
      expect(text, ticker).not.toContain("Reviewed memo · Dec 11, 2026 close");
      expect(words(text), ticker).not.toContain(words(drafts[ticker]!.memo.summary));
    }
  });

  it("is never shown partly: a figure its stored evidence does not hold drops the whole dated memo", async () => {
    const { result } = await served("APD");
    const dated = (result as { dated: DatedMemo }).dated;
    const invented = { ...dated, memo: { ...dated.memo, summary: dated.memo.summary + " It trades at 99.9x." } };
    const html = await operatingHtml("APD", { datedMemo: invented });
    expect(html).not.toContain('id="reviewed-memo"');
    expect(html).not.toContain("99.9x");
    expect(html).not.toContain('href="#reviewed-memo"');
    const undated = { ...dated, memo: { ...dated.memo, summary: dated.memo.summary + " Since Dec 1, 2026 it has fallen." } };
    expect(await operatingHtml("APD", { datedMemo: undated })).not.toContain('id="reviewed-memo"');
  });

  it("leaves the Memo tab as it was when there is no reviewed memo at all", async () => {
    const html = await operatingHtml("APD", {});
    expect(html).toContain("Current model brief");
    expect(html).not.toContain("reviewed-memo");
    expect(html).not.toContain("withdrawn while it is refreshed");
    expect(html).not.toContain("data-dated-memo-evidence");
  });
});
