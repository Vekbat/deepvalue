// A memo written in slots, from its saved record to the page (src/workspace/slotMemo.ts): current, dated and withdrawn,
// beside a memo in plain text, which reads as it always did. On frozen evidence, with the issuer's own saved workspace.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MemoTab } from "@/components/tabs/MemoTab";
import { verifiedDated } from "@/components/tabs/DatedMemo";
import { useWorkspace, WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { resolveDataSources } from "@/data/sources";
import { digestOf, evidenceKey, publicBrief, reviewKey, type PublishedBrief, type SavedMemo } from "@/workspace/brief";
import { closeLabel, type DatedPin, type MemoBasis } from "@/workspace/datedMemo";
import { loadWorkspace } from "@/workspace/load";
import { memoFacts } from "@/workspace/memoFacts";
import { HISTORICAL_MEMOS, type SavedRecord } from "@/workspace/memoSet";
import { datedMemoFor, savedMemoFor } from "@/workspace/savedMemos";
import { fillMemo, marksIn, slotExtras, slotFacts, slotMemoProblem, slotSegments, type SlotRecord } from "@/workspace/slotMemo";
import { checkSlotDraft, slotRecord } from "../../scripts/memos/slots";
import { AMAT, host } from "../scripts/fixtures/memoSlots";

const TICKER = "AMAT";
const result = checkSlotDraft(host, AMAT, { issuer: { ticker: TICKER, company: "Applied Materials" } });
const memo = result.memo!;
const slots = slotRecord(result, AMAT, result);
const historical: Record<string, SavedRecord> = JSON.parse(readFileSync(HISTORICAL_MEMOS, "utf8"));
const source = resolveDataSources({ DATA_MODE: "demo" });
const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\u00a0/g, " ");

/** A view inside one company's workspace. */
const inWorkspace = (data: WorkspaceData, view: () => React.ReactNode) => { const props = { data, children: createElement(view) }; return createElement(WorkspaceProvider, props); };
async function html(props: { savedMemo?: (key: string) => SavedMemo; datedMemo?: Parameters<typeof verifiedDated>[0] }) {
  const loaded = await loadWorkspace(TICKER, source);
  if (!loaded.ok) throw new Error(TICKER);
  let key = "";
  function Key() { const w = useWorkspace(); key = evidenceKey(TICKER, memoFacts({ ...w, inputs: w.defaults })); return null; }
  renderToStaticMarkup(inWorkspace(loaded.data, Key));
  const data = { ...loaded.data, savedMemo: props.savedMemo?.(key), datedMemo: props.datedMemo };
  return { cik: loaded.data.company.identity.cik, page: renderToStaticMarkup(inWorkspace(data, MemoTab)) };
}
const savedAs = (record: SlotRecord | undefined, text = memo) => (key: string): SavedMemo => ({ ...publicBrief({ digest: "d", savedOn: "2026-12-23", model: "writer", reviewedBy: "reviewer", memo: text, ...(record ? { slots: record } : {}) })!, evidence: key });

describe("a slot memo as it is saved", () => {
  it("fills to exactly its plain text, every figure with its own label, period and source", () => {
    expect(fillMemo(slots)).toEqual(memo);
    expect(slotMemoProblem(memo, slots)).toBeNull();
    expect(Object.keys(slots.figures)).toEqual(marksIn(slots.text));
    expect(marksIn(slots.text).length).toBeGreaterThan(5);
    for (const [key, figure] of Object.entries(slots.figures)) {
      const atom = AMAT.atoms.find((a) => a.key === key)!;
      expect(figure).toEqual({ label: atom.label, text: atom.text, period: atom.period, source: atom.source });
    }
    // What code printed keeps its marks as well: no figure in the memo is typed.
    expect(JSON.stringify(slots.text)).not.toMatch(/\$\d|\d%/);
    expect(slots.keyed.evidence).toBe(result.evidence);
  });
  it("reads each text as words and figures, in order", () => {
    const segments = slotSegments("Worth {a.b}, or {c.d} at {a.b}.", { text: memo, figures: { "a.b": slots.figures["market.price"]!, "c.d": { ...slots.figures["market.price"]!, text: "$2" } } });
    const price = slots.figures["market.price"]!.text;
    expect(segments).toEqual([{ kind: "text", text: "Worth " }, { kind: "figure", text: price, fact: 0 }, { kind: "text", text: ", or " }, { kind: "figure", text: "$2", fact: 1 }, { kind: "text", text: " at " }, { kind: "figure", text: price, fact: 0 }, { kind: "text", text: "." }]);
    expect(slotFacts(slots)).toHaveLength(Object.keys(slots.figures).length);
  });
  it("names the figures the model's facts do not list, and no other", () => {
    const [first, ...rest] = slotFacts(slots);
    expect(slotExtras(slots, slotFacts(slots))).toEqual([]);
    expect(slotExtras(slots, rest)).toEqual([first]);
  });
  it.each<[string, (s: SlotRecord) => void]>([
    ["a figure changed", (s) => { s.figures["market.price"]!.text = "$1.00"; }],
    ["a figure without a source", (s) => { delete (s.figures["market.price"] as { source?: unknown }).source; }],
    ["a figure nothing marks", (s) => { s.figures["dcf.other"] = s.figures["market.price"]!; }],
    ["a mark that stands for nothing", (s) => { s.text.summary += " {dcf.other}"; }],
    ["other words", (s) => { s.text.summary += " And more."; }],
    ["no figures at all", (s) => { (s as { figures?: unknown }).figures = undefined; }],
  ])("is refused with %s", (_, change) => {
    const copy = structuredClone(slots);
    change(copy);
    expect(slotMemoProblem(memo, copy)).not.toBeNull();
  });
  it("binds its template and sources to its review, and leaves the key of a memo in plain text as it was", async () => {
    const brief = { digest: "d", savedOn: "2026-12-23", model: "w", reviewedBy: "r", memo };
    const moved = structuredClone(slots);
    moved.figures["market.price"]!.label = "Another label";
    expect(new Set([brief, { ...brief, slots }, { ...brief, slots: moved }].map((b) => reviewKey(TICKER, b))).size).toBe(3);
    for (const ticker of ["APD", "AAPL"]) expect(await digestOf(reviewKey(ticker, historical[ticker]!))).toBe(historical[ticker]!.reviewDigest);
  });
});

describe("a slot memo on its company page", () => {
  it("leads while the model still gives its evidence, each figure opening its own source", async () => {
    const { page } = await html({ savedMemo: savedAs(slots) });
    expect(visible(page)).toContain("Saved AI memo · Reviewed by AI");
    for (const text of [memo.summary, ...memo.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...memo.caveats]) expect(visible(page)).toContain(text);
    expect(page).not.toMatch(/\{[a-z]|memo-unsupported/);
    const label = slots.figures["dcf.value.base"]!.label.replace(/&/g, "&amp;");
    expect(page).toContain(`${slots.figures["dcf.value.base"]!.text}: ${label}. Show where it comes from.`);
    expect(page.match(/data-cell-id="memo\//g)!.length).toBe([slots.text.headline, slots.text.summary, ...slots.text.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...slots.text.caveats].join(" ").match(/\{/g)!.length);
    expect(visible(page)).toContain(`Cited figures(${Object.keys(slots.figures).length})`);
    // The full evidence names every figure in the memo: with the model's own, or under them.
    const all = visible(page.slice(page.indexOf("data-memo-evidence")));
    expect(all).toContain("Also cited in this memo");
    for (const fact of slotFacts(slots)) expect(all).toContain(fact.label);
  });
  it("gives way to the model brief when its template and text disagree, and never shows a mark", async () => {
    const broken = structuredClone(slots);
    broken.figures["market.price"]!.text = "$1.00";
    const { page } = await html({ savedMemo: savedAs(broken) });
    expect(visible(page)).toContain("Current model brief");
    expect(visible(page)).not.toContain("Reviewed by AI");
    expect(page).not.toMatch(/\{[a-z]+\./);
  });
  it("stands beneath the live brief once dated, with the figures it was written from", async () => {
    const { cik } = await html({});
    const dated = { cik, company: "Applied Materials", asOf: "2026-12-18", savedOn: "2026-12-23", model: "AI", reviewedBy: "AI", memo, slots: { text: slots.text, figures: slots.figures }, facts: [{ label: "Share price", value: "$1" }] };
    const { page } = await html({ datedMemo: dated });
    const at = page.indexOf("data-dated-memo-label");
    expect(visible(page.slice(0, at))).toContain("Current model brief");
    expect(visible(page.slice(at))).toContain(memo.sections[0]!.paragraphs[0]!);
    expect(page.slice(at)).toContain(`${slots.figures["market.price"]!.text}: ${slots.figures["market.price"]!.label}, at the ${closeLabel("2026-12-18")}. Show the stored evidence.`);
    // The stored evidence holds what the memo was written from, then each figure in it that was not already there, once.
    const stored = page.slice(page.indexOf("data-dated-memo-evidence"));
    for (const fact of [...dated.facts, ...slotExtras(slots, dated.facts)]) expect(visible(stored).split(fact.label + fact.value)).toHaveLength(2);
    expect(verifiedDated({ ...dated, memo: { ...memo, summary: "Other words." } }, cik)).toBeUndefined();
    expect(verifiedDated(dated, "0000000001")).toBeUndefined();
  });
});

describe("a slot memo as the server gives it to a page", () => {
  const facts = [{ label: "Share price, Dec 18, 2026", value: "$1.00" }];
  const evidence = evidenceKey(TICKER, facts);
  const basisOf = (digest: string): MemoBasis => ({ digest, cik: "0000006951", company: "Applied Materials", kind: "operating", method: "dcf", multiple: null, report: null, transaction: null });
  const record = async (change: Partial<SavedRecord> = {}): Promise<SavedRecord> => {
    const digest = await digestOf(evidence);
    const sealed = { digest, savedOn: "2026-12-23", model: "w", reviewedBy: "r", evidence, memo, basis: basisOf(digest), slots, ...change };
    return { ...sealed, reviewDigest: await digestOf(reviewKey(TICKER, sealed)) };
  };
  const pinned = (r: SavedRecord): Record<string, PublishedBrief> => ({ [TICKER]: { digest: r.digest, reviewDigest: r.reviewDigest! } });

  it("sends the template and the figures, and not what the review alone needs", async () => {
    const r = await record();
    const served = await savedMemoFor(TICKER, pinned(r), { [TICKER]: r });
    expect(served).toEqual({ digest: r.digest, savedOn: r.savedOn, memo, slots: { text: slots.text, figures: slots.figures }, model: "AI", reviewedBy: "AI", evidence });
    expect(served!.slots).not.toHaveProperty("keyed");
  });
  it("sends nothing when a template was changed after its review, or sealed not matching its text", async () => {
    const r = await record();
    const moved = structuredClone(slots);
    moved.figures["market.price"]!.label = "Another label";
    expect(await savedMemoFor(TICKER, pinned(r), { [TICKER]: { ...r, slots: moved } })).toBeUndefined();
    const other = await record({ memo: { ...memo, summary: "Other words." } });
    expect(await savedMemoFor(TICKER, pinned(other), { [TICKER]: other })).toBeUndefined();
  });
  it("sends a dated one with its template, and a withdrawn one as its reasons alone", async () => {
    const r = await record({});
    const pin = (more: Partial<DatedPin> = {}): Record<string, PublishedBrief> => ({ [TICKER]: { digest: "f".repeat(64), savedOn: "2026-12-25", model: null, memo: { headline: "Brief", summary: "Check margins.", sections: [], caveats: [] },
      dated: { digest: r.digest, reviewDigest: r.reviewDigest!, asOf: "2026-12-18", cik: "0000006951", company: "Applied Materials", ...more } } });
    expect(await datedMemoFor(TICKER, "0000006951", pin(), { [TICKER]: r })).toMatchObject({ dated: { memo, slots: { text: slots.text, figures: slots.figures }, asOf: "2026-12-18" } });
    expect(await datedMemoFor(TICKER, "0000006951", pin({ stale: ["price-move"], withdrawn: "2026-12-25" }), { [TICKER]: r })).toEqual({ refresh: { asOf: "2026-12-18", since: "2026-12-25", reasons: ["price-move"] } });
  });
});
