// The reviewed memo as dated research once a refresh moves its evidence: what the server serves (savedMemos.ts) and
// what the Memo tab shows (MemoTab.tsx, SavedBrief.tsx, DatedMemo.tsx). Two parts, so the suite passes on any snapshot
// a refresh can publish (the committed Dec 11 one, a later week, any hold register):
// - the reviewed Dec 11 memos are fixed, so a refreshed index built from them is a fixture here;
// - the published index (briefs.json), the live brief's close and the holds are read from the snapshot under test.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import archive from "@/data/briefs.json";
import { memoScale, memoSegments, memoText } from "@/ai/memoText";
import { MemoTab } from "@/components/tabs/MemoTab";
import { KindWorkspace } from "@/components/workspace/KindWorkspace";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { resolveDataSources } from "@/data/sources";
import { filingHold } from "@/data/universe/filingHolds";
import type { PublishedBrief, SavedBrief } from "@/workspace/brief";
import { closeLabel, memoAnchor, staleCodes, storedEvidence, type DatedMemo, type DatedPin, type MemoRefresh } from "@/workspace/datedMemo";
import { longDate } from "@/workspace/format";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { loadCompany } from "@/workspace/load";
import { readMemoBasis } from "@/workspace/memoBasis";
import { datedMemoFor, savedMemoFor } from "@/workspace/savedMemos";
import { HISTORICAL_MEMOS, readMemoSet } from "@/workspace/memoSet";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));

type Draft = SavedBrief & { evidence: string };
const drafts: Record<string, Draft> = JSON.parse(readFileSync(HISTORICAL_MEMOS, "utf8"));
const index = archive as Record<string, PublishedBrief>;
/** The memos served with the index under test: the Dec 11 set with any the memo lane rewrote in place. */
const servedSet = readMemoSet().memos;
/** The close the served memo for an issuer was written on: Dec 11, or a rewritten memo's own. */
const writtenOn = (ticker: string) => storedEvidence(servedSet[ticker]!.evidence)!.asOf;
const source = resolveDataSources({ DATA_MODE: "demo" });
const basis = readMemoBasis();
/** The close the memo set was reviewed on: fixed, whatever the snapshot under test. */
const REVIEWED = basis.asOf;
const held = (ticker: string) => filingHold(ticker) !== undefined;
/**
 * A subject the snapshot under test publishes: the preferred issuer unless the hold register withholds it, otherwise
 * the first unheld issuer of the same kind (and, where asked, the same trait), so each case keeps its coverage.
 */
function subject(preferred: string, same: (ticker: string) => boolean): string {
  const found = [preferred, ...Object.keys(basis.issuers).sort()].find((t) => !held(t) && Object.hasOwn(drafts, t) && same(t));
  if (!found) throw new Error("No unheld subject like " + preferred);
  return found;
}
const kindOf = (ticker: string) => basis.issuers[ticker]!.kind;
const headlineWithheld = (ticker: string) => memoAnchor(storedEvidence(drafts[ticker]!.evidence)!, basis.issuers[ticker]!)?.headline === null;
const OPERATING = [subject("APD", (t) => kindOf(t) === "operating" && !headlineWithheld(t)),
  subject("COST", (t) => kindOf(t) === "operating" && !headlineWithheld(t) && t !== "APD"),
  // A memo written while the valuation was withheld: no headline in its stored evidence.
  subject("MRNA", (t) => kindOf(t) === "operating" && headlineWithheld(t))];
const SPECIALISTS = [subject("WFC", (t) => kindOf(t) === "bank"), subject("PLD", (t) => kindOf(t) === "reit"), subject("BX", (t) => kindOf(t) === "parts")];
/** The operating workspace around its Memo tab. */
const withTab = (data: WorkspaceData) => ({ data, children: createElement(MemoTab) });
const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const words = (text: string) => text.replace(/[^A-Za-z]+/g, " ").trim();

/** A Dec 18 index entry: the local brief for the new evidence, pinned to the Dec 11 memo it replaces. */
function refreshed(ticker: string, stale?: DatedPin["stale"], withdrawn = "2026-12-18"): Record<string, PublishedBrief> {
  const draft = drafts[ticker]!;
  const { cik, company } = basis.issuers[ticker]!;
  const dated: DatedPin = { digest: draft.digest, reviewDigest: draft.reviewDigest!, asOf: REVIEWED, cik, company, ...(stale ? { stale, withdrawn } : {}) };
  return { [ticker]: { digest: "f".repeat(64), savedOn: "2026-12-18", model: null, memo: { headline: "Brief", summary: "Check margins.",
    sections: [{ heading: "Forecast", paragraphs: ["Review the base case."] }], caveats: [] }, dated } };
}

async function served(ticker: string, entry = refreshed(ticker), memos: Record<string, Draft> = drafts, cik?: string) {
  const loaded = await loadCompany(ticker, source);
  if (!loaded.ok) throw new Error(ticker);
  return { loaded, result: await datedMemoFor(ticker, cik ?? loaded.data.company.identity.cik, entry, memos) };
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

/** The live brief's own label: the close of the snapshot under test, not the memo's. */
async function liveLabel(ticker: string) {
  const loaded = await loadCompany(ticker, source);
  if (!loaded.ok || !loaded.data.quote) throw new Error(ticker);
  return "Current model brief · Price on " + longDate(loaded.data.quote.asOf);
}

/**
 * Every inline figure of a kind ("dated/" or "memo/") is named and selected with the scale written after it, as Cited
 * figures lists it: "$1,340 million", never "$1,340". Returns how many carried a scale.
 */
function expectScaled(html: string, kind: string, ticker: string): number {
  let scaled = 0;
  const cells = [...html.matchAll(new RegExp(`<button[^>]*data-cell-id="${kind}[^"]*"[^>]*aria-label="([^"]+)"[^>]*>([^<]+)</button>([^<]*)`, "g"))];
  // A dated memo always states figures; a live brief with its valuation withheld can state none.
  if (kind === "dated/") expect(cells.length, ticker + " " + kind).toBeGreaterThan(0);
  for (const [, label, text, after] of cells) {
    const amount = text! + memoScale(after!);
    if (amount !== text) scaled++;
    expect(label!.startsWith(amount + ": "), `${ticker} ${label}`).toBe(true);
  }
  return scaled;
}

/** The dated section: after the live brief, its close first, every figure a stored-evidence cell at that close. */
function expectDated(html: string, dated: DatedMemo, ticker: string) {
  const at = html.indexOf('id="reviewed-memo"');
  expect(at, ticker).toBeGreaterThan(html.indexOf("Current model brief"));
  const section = html.slice(at);
  const label = section.indexOf("Reviewed memo · " + closeLabel(REVIEWED));
  expect(label, ticker).toBeGreaterThan(0);
  expect(label, ticker).toBeLessThan(section.indexOf("<h2"));
  expect(html, ticker).toContain('href="#reviewed-memo"');
  expect(html, ticker).toContain("Dec 11 memo · Jump to reviewed memo from the " + closeLabel(REVIEWED));
  expect(visible(section.split("<article")[0]!).split(closeLabel(REVIEWED)), ticker).toHaveLength(2);
  expect(html, ticker).not.toContain("memo-unsupported");
  expect(html, ticker).not.toContain('role="alert"');
  expect(words(visible(section)), ticker).toContain(words(dated.memo.summary));
  expect(visible(section), ticker).toContain("Saved AI memo · Reviewed by AI");
  const request = { company: dated.company, asOf: dated.asOf, facts: dated.facts };
  const figures = memoSegments(memoText(dated.memo), request).filter((s) => s.kind === "figure");
  const cells = [...section.matchAll(/data-cell-id="dated\/[^"]+"[^>]*aria-label="([^"]+)"/g)].map((m) => m[1]!);
  expect(cells.length, ticker).toBe(figures.length);
  for (const label of cells) expect(label.endsWith(", at the " + closeLabel(REVIEWED) + ". Show the stored evidence."), ticker + " " + label).toBe(true);
  // Each is marked as stored with the memo, never as an entry the analyst made.
  const marks = [...section.matchAll(/data-cell-id="dated\/[^"]+"[^>]*data-source="([^"]+)"/g)].map((m) => m[1]);
  expect(marks.length, ticker).toBe(figures.length);
  expect(new Set(marks), ticker).toEqual(new Set(["stored"]));
  // Nothing in the dated memo is drawn from the model on screen.
  expect(section, ticker).not.toMatch(/data-cell-id="memo\//);
}

/** Each issuer's identity and close in the snapshot under test, as its page loads them. */
type Snapshot = { quote: { asOf: string }; financials: { identity: { name: string; cik: string } } };
let snapshots: Map<string, Snapshot> | undefined;
const snapshot = (ticker: string): Snapshot => (snapshots ??= new Map(Object.keys(index).map((t) =>
  [t, JSON.parse(readFileSync(`src/data/demo/${t}.json`, "utf8")) as Snapshot]))).get(ticker)!;

describe("the published index on the snapshot under test", () => {
  it("pins every unheld, never-withdrawn memo while the snapshot is still at the close the memos were reviewed on", async () => {
    // Unchanged evidence serves exactly what it served before: the reviewed memo as the current one, nothing dated.
    for (const ticker of Object.keys(servedSet)) {
      if (snapshot(ticker).quote.asOf !== writtenOn(ticker) || held(ticker)) continue;
      const entry = index[ticker]!;
      if ("memo" in entry && entry.dated?.withdrawn) {
        expect(entry.dated.withdrawn, ticker).toBe(writtenOn(ticker));
        expect(entry.dated.stale?.some(code => code === "filing-hold" || code === "correction"), ticker).toBe(true);
        expect(await savedMemoFor(ticker), ticker).toBeUndefined();
        continue;
      }
      expect("reviewDigest" in entry && !("memo" in entry), ticker).toBe(true);
    }
  });

  it("serves each issuer exactly what its entry says: the current memo, a dated one, a withdrawal or nothing", async () => {
    for (const [ticker, entry] of Object.entries(index)) {
      const result = await datedMemoFor(ticker, snapshot(ticker).financials.identity.cik);
      const pin = "memo" in entry ? entry.dated : undefined;
      if (!pin) {
        expect(result, ticker).toBeUndefined();
        continue;
      }
      expect(pin.asOf, ticker).toBe(writtenOn(ticker));
      if (pin.stale !== undefined) {
        expect(result, ticker).toEqual({ refresh: { asOf: pin.asOf, since: pin.withdrawn, reasons: staleCodes(pin.stale) } });
        // A held issuer's memo is always withdrawn by its hold; its page never asks (page.tsx).
        if (held(ticker)) expect(pin.stale, ticker).toContain("filing-hold");
        continue;
      }
      expect(held(ticker), ticker).toBe(false);
      expect(result && "dated" in result && result.dated.asOf, ticker).toBe(writtenOn(ticker));
    }
  });
});

describe("a reviewed memo after a refresh moves its evidence", () => {
  it("is served as dated research with its stored evidence, and no longer as the current memo", async () => {
    for (const ticker of [...OPERATING, ...SPECIALISTS]) {
      const entry = refreshed(ticker);
      expect(await savedMemoFor(ticker, entry, drafts), ticker).toBeUndefined();
      const { result } = await served(ticker, entry);
      expect(result && "dated" in result, ticker).toBe(true);
      const dated = (result as { dated: DatedMemo }).dated;
      expect(dated).toMatchObject({ cik: basis.issuers[ticker]!.cik, company: basis.issuers[ticker]!.company, asOf: REVIEWED,
        savedOn: drafts[ticker]!.savedOn, model: "AI", reviewedBy: "AI" });
      expect(dated.memo, ticker).toEqual(drafts[ticker]!.memo);
      expect(dated.facts, ticker).toEqual(storedEvidence(drafts[ticker]!.evidence)!.facts);
    }
  });

  it("is withdrawn with its reasons, and never its text, once a rule marks it stale", async () => {
    const { result } = await served("APD", refreshed("APD", ["new-report", "price-move"]));
    expect(result).toEqual({ refresh: { asOf: REVIEWED, since: "2026-12-18", reasons: ["new-report", "price-move"] } satisfies MemoRefresh });
    // Reasons or a close that cannot be read withdraw the memo without a notice: never its text, never an empty explanation.
    for (const stale of [[], ["not-a-rule"], ["age", "not-a-rule"]]) {
      expect((await served("APD", refreshed("APD", stale))).result, JSON.stringify(stale)).toBeUndefined();
    }
    expect((await served("APD", refreshed("APD", ["filing-hold"], REVIEWED))).result)
      .toEqual({ refresh: { asOf: REVIEWED, since: REVIEWED, reasons: ["filing-hold"] } });
    for (const withdrawn of ["", "Dec 18, 2026", "2026-12-10", "2027-02-29", "2026-13-01"]) {
      expect((await served("APD", refreshed("APD", ["age"], withdrawn))).result, withdrawn).toBeUndefined();
    }
    const entry = refreshed("APD", ["age"]);
    const unexplained: DatedPin = { ...(entry.APD as { dated: DatedPin }).dated, stale: undefined };
    expect((await served("APD", { APD: { ...entry.APD!, dated: unexplained } as PublishedBrief })).result).toBeUndefined();
  });

  it("is not served when the pin, digests, review or date do not verify", async () => {
    const draft = drafts.APD!;
    const entry = refreshed("APD");
    const pin = (entry.APD as { dated: DatedPin }).dated;
    const withPin = (change: Partial<DatedPin>) => ({ APD: { ...entry.APD!, dated: { ...pin, ...change } } as PublishedBrief });
    expect((await served("APD", withPin({ reviewDigest: "0".repeat(64) }))).result).toBeUndefined();
    expect((await served("APD", withPin({ digest: "0".repeat(64) }))).result).toBeUndefined();
    expect((await served("APD", withPin({ asOf: "2026-12-10" }))).result).toBeUndefined();
    expect((await served("APD", withPin({ company: "Unrelated issuer" }))).result).toBeUndefined();
    expect((await served("APD", withPin({ cik: "0000000001" }), drafts, "0000000001")).result).toBeUndefined();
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

  it("is never attached to another issuer that holds the ticker later", async () => {
    const ticker = OPERATING[0]!;
    const entry = refreshed(ticker);
    const pin = (entry[ticker] as { dated: DatedPin }).dated;
    // The page's issuer is another company (another CIK): nothing, dated or withdrawn.
    expect((await served(ticker, entry, drafts, "0000000001")).result).toBeUndefined();
    expect((await served(ticker, refreshed(ticker, ["age"]), drafts, "0000000001")).result).toBeUndefined();
    // A pin naming another issuer, or none, is refused too.
    for (const change of [{ cik: "0000000001" }, { cik: undefined }, { company: "" }]) {
      const tampered = { [ticker]: { ...entry[ticker]!, dated: { ...pin, ...change } } as PublishedBrief };
      expect((await served(ticker, tampered)).result, JSON.stringify(change)).toBeUndefined();
    }
    // And the Memo tab drops a dated memo handed to it for another issuer.
    const { result } = await served(ticker);
    const dated = (result as { dated: DatedMemo }).dated;
    expect(await operatingHtml(ticker, { datedMemo: { ...dated, cik: "0000000001" } })).not.toContain('id="reviewed-memo"');
  });

  it("is read against the issuer's name at its close, so a rename later does not drop it", async () => {
    // A name with a number in it is a figure unless the name is known: the memo was checked against this one.
    const ticker = subject("PSX", (t) => kindOf(t) === "operating" && /\d/.test(basis.issuers[t]!.company));
    const { result } = await served(ticker);
    const dated = (result as { dated: DatedMemo }).dated;
    expect(dated.company, ticker).toBe(basis.issuers[ticker]!.company);
    const loaded = await loadCompany(ticker, source);
    if (!loaded.ok || loaded.kind !== "operating") throw new Error(ticker);
    const renamed = { ...loaded.data.company, identity: { ...loaded.data.company.identity, name: "Renamed Holdings" } };
    const html = await operatingHtml(ticker, { company: renamed, datedMemo: dated });
    expectDated(html, dated, ticker);
  });

  it("shows beneath an operating company's live brief, every figure linked to its stored evidence at its close", async () => {
    let scaled = 0;
    for (const ticker of OPERATING) {
      const { result } = await served(ticker);
      const dated = (result as { dated: DatedMemo }).dated;
      const html = await operatingHtml(ticker, { datedMemo: dated });
      expect(html, ticker).toMatch(new RegExp(`<p class="[^"]*text-claret">${await liveLabel(ticker)}</p>`));
      expectDated(html, dated, ticker);
      expect(html, ticker).toContain("Stored evidence · " + closeLabel(REVIEWED));
      scaled += expectScaled(html, "dated/", ticker) + expectScaled(html, "memo/", ticker);
      expect(html, ticker).not.toContain("has been withdrawn since");
    }
    // The memos state amounts in millions: some figure in them carried its scale.
    expect(scaled).toBeGreaterThan(0);
  });

  it("shows beneath a specialist's live brief the same way", async () => {
    for (const ticker of SPECIALISTS) {
      const { result } = await served(ticker);
      const dated = (result as { dated: DatedMemo }).dated;
      const html = await kindHtml(ticker, { datedMemo: dated });
      expect(html, ticker).toContain(await liveLabel(ticker));
      expectScaled(html, "memo/", ticker);
      expectDated(html, dated, ticker);
    }
  });

  it("is replaced by a short notice, in words only, until a new memo is reviewed", async () => {
    const refresh: MemoRefresh = { asOf: REVIEWED, since: "2026-12-18", reasons: ["price-move", "transaction-note"] };
    const [company, specialistTicker] = [OPERATING[0]!, SPECIALISTS[0]!];
    const operating = visible(await operatingHtml(company, { memoRefresh: refresh }));
    const specialist = visible(await kindHtml(specialistTicker, { memoRefresh: refresh }));
    for (const [text, ticker] of [[operating, company], [specialist, specialistTicker]] as const) {
      expect(text, ticker).toContain("The reviewed memo from the " + closeLabel(REVIEWED) + " has been withdrawn since the Dec 18, 2026 close, "
        + "until a new memo is reviewed: the share price moved more than 10% and a transaction note changed. "
        + "This brief is calculated from the latest close.");
      expect(text, ticker).toContain("Current model brief");
      expect(text, ticker).not.toContain("Reviewed memo · " + closeLabel(REVIEWED));
      expect(words(text), ticker).not.toContain(words(drafts[ticker]!.memo.summary));
    }
  });

  it("is never shown partly: a figure its stored evidence does not hold drops the whole dated memo", async () => {
    const ticker = OPERATING[0]!;
    const { result } = await served(ticker);
    const dated = (result as { dated: DatedMemo }).dated;
    const invented = { ...dated, memo: { ...dated.memo, summary: dated.memo.summary + " It trades at 99.9x." } };
    const html = await operatingHtml(ticker, { datedMemo: invented });
    expect(html).not.toContain('id="reviewed-memo"');
    expect(html).not.toContain("99.9x");
    expect(html).not.toContain('href="#reviewed-memo"');
    const undated = { ...dated, memo: { ...dated.memo, summary: dated.memo.summary + " Since Dec 1, 2026 it has fallen." } };
    expect(await operatingHtml(ticker, { datedMemo: undated })).not.toContain('id="reviewed-memo"');
  });

  it("leaves the Memo tab as it was when there is no reviewed memo at all", async () => {
    const html = await operatingHtml(OPERATING[0]!, {});
    expect(html).toContain("Current model brief");
    expect(html).not.toContain("reviewed-memo");
    expect(html).not.toContain("has been withdrawn since");
    expect(html).not.toContain("data-dated-memo-evidence");
  });
});
