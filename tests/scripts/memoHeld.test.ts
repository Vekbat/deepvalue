// Memos held for a person to read (docs/memos.md, "Reading a held memo"). A pilot holds an edited memo that passes every
// check, and a weekly run fails it. run.ts `clear` proposes the last run's memos again with those a person has named, each
// as the very text they were shown. Driven one process a step with a fake `gh`: no key, no network and no model call.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { memoDigest, plain, unread } from "../../scripts/memos/allowed.mjs";
import { assemble, holdResult, type LaneResult, type Plan, type StaleList } from "../../scripts/memos/lane";
import { ledgerName } from "../../scripts/memos/ledger";
import { draftWork } from "../../scripts/memos/paid";
import { readingText } from "../../scripts/memos/reading";
import { pendingArtifact, resultArtifact } from "../../scripts/memos/records";
import type { ReviewState } from "../../scripts/memos/reviewBatch";
import { planRoot, withSeal } from "../../scripts/memos/seal";
import type { SlotVerdict } from "../../scripts/memos/slotPrompt";
import { slotIds } from "../../scripts/memos/slots";
import { resultSummary } from "../../scripts/memos/status";
import { approved, config, draftOptions, editing, goodReviewer, KEYS, laneplan, mockWriter, refused, reviewWork, SAVED, staleList, written } from "../helpers/memoLane";
import { host } from "./fixtures/memoSlots";
import { CLOCK_NOW, fakeGitHub, MONTH, REPO, runStep } from "../helpers/memoRun";

vi.setConfig({ testTimeout: 90_000 });
const MAIN = "a".repeat(40), PILOT = config({ DEEPVALUE_MEMO_PILOT: "true" }), scratch = mkdtempSync(join(tmpdir(), "memo-held-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** What the reviewer said of each company's memo. Two are approved, three edited in ways every check passes, one edited past what may be, one rejected. */
const CUT = editing({ id: "s2.p2.2", action: "delete", text: null });
const SAID: { [ticker: string]: SlotVerdict } = {
  AAPL: approved(), ABBV: approved(),
  ABT: { ...CUT, reasons: ["s2.p2.2: it leans on a figure the page does not carry"] },
  ACN: CUT,
  // Code refuses the wording, and takes the sentence out itself.
  ADBE: { ...CUT, reasons: ["s2.p2.2: it should be a question"], edits: [{ id: "s2.p2.2", action: "replace", text: "Is the terminal value most of the total?" }] },
  ADI: editing({ id: "headline", action: "delete", text: null }),
  ADM: refused("s1.p1.1: the claim is backwards"),
};
const TICKERS = Object.keys(SAID), stale = staleList(TICKERS), HELD = ["ABT", "ACN", "ADBE"];
const outcomes = (r: LaneResult) => Object.fromEntries(r.memos.map((m) => [m.ticker, m.outcome]));
const why = (r: LaneResult, ticker: string) => r.memos.find((m) => m.ticker === ticker)!.detail.join(" ");
type Files = { [file: string]: object };
const sealedResult = (r: LaneResult, run: number) => withSeal({ ...r, base: MAIN, run: String(run) }, planRoot({ run, attempt: 1 }));

/** A run of the lane on those answers. `faults`: what the reviewer says of the test faults instead. `writer`: other drafts. */
async function laneRun(cfg = PILOT, faults?: (id: string) => SlotVerdict, writer?: Parameters<typeof mockWriter>[0]) {
  const p: Plan = { ...laneplan(TICKERS, { config: cfg, stale }), seal: { from: "r300-a1" } }, good = goodReviewer(p.file!);
  const drafts = await draftWork(p, cfg, mockWriter(writer).provider, draftOptions());
  const { reviews } = await reviewWork(p, drafts, cfg, { ref: { run: "300", attempt: "1" }, answer: (id) => (id.startsWith("p") ? faults?.(id) ?? good(id) : SAID[p.jobs[Number(id.slice(1)) - 1]!.ticker]!) });
  const settle = (more: { again?: Parameters<typeof assemble>[0]["again"]; stale?: StaleList; reviews?: ReviewState } = {}) => assemble({ plan: p, drafts, reviews, stale, saved: SAVED, config: cfg, savedOn: "2026-12-18", ...more });
  const result = await settle(), plan = withSeal({ ...p, config: cfg, keys: KEYS }, planRoot({ run: 300, attempt: 1 })), made = withSeal(drafts, plan.seal.digest);
  const files: Files = { "plan.json": plan, "drafts.json": made, "reviews.json": withSeal(reviews!, made.seal.digest), "result.json": sealedResult(result, 300) };
  return { p, result, settle, files };
}
/** Run 300: the pilot. */
let first: Awaited<ReturnType<typeof laneRun>>;
beforeAll(async () => { first = await laneRun(); });

interface Again { mode: "clear" | "exclude"; me: number; from?: [number, LaneResult][]; files?: Files; also?: string[]; open?: string; main?: string; env?: { [name: string]: string } }
/** Run `me`, dispatched by hand on the last of the runs `from` (run 300 unless given), each of which kept run 300's records beside its own result. */
function dispatch({ mode, me, from = [], files = first.files, also = [], open, main = MAIN, env = {} }: Again) {
  const root = mkdtempSync(join(scratch, "run-")), gh = fakeGitHub(root), kept: [number, Files][] = [[300, files], ...from.map(([id, r]): [number, Files] => [id, { ...files, "result.json": sealedResult(r, id) }])];
  gh.settled(main, open);
  gh.runs([...kept.map(([id], n) => ({ id, created: `${MONTH}-1${n + 1}T10:00:00Z`, artifacts: [resultArtifact(id, 1), ...(id === 300 ? also : [])] })), { id: me, created: new Date(CLOCK_NOW - 60_000).toISOString(), artifacts: [] }]);
  for (const [id, record] of kept) gh.artifact(id, resultArtifact(id, 1), record);
  writeFileSync(join(root, "stale.json"), JSON.stringify(stale));
  const own = { STALE_FILE: join(root, "stale.json"), GITHUB_SHA: MAIN, GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_ACTOR: "a-person", MEMO_MODE: mode, DEEPVALUE_MEMO_AI: "true", GITHUB_RUN_ID: String(me), AGAIN_RUN: String(kept.at(-1)![0]), ...env };
  return { root, gh, step: () => runStep(root, gh.bin, [mode], own) };
}
/** That run, and what it then proposes: the step after it is `assemble`, called here since that step writes the memo set. */
async function propose(own: Again, tickers: string, over: { stale?: StaleList } = {}) {
  const run = dispatch({ ...own, env: { AGAIN_TICKERS: tickers, ...(own.mode === "exclude" ? { AGAIN_REASON: "a wrong claim" } : {}), ...own.env } }), ready = run.step();
  expect(ready.output, ready.summary + ready.out.stderr).toBe("ready=true\n");
  // Nothing is called or reserved, and the records it was paid for are the ones it takes.
  expect(existsSync(join(run.root, "lane/reserve.json"))).toBe(false);
  for (const name of ["plan.json", "drafts.json", "reviews.json"]) expect(ready.lane(name)).toEqual(first.files[name]);
  return { again: ready.lane("again.json"), summary: ready.summary, result: await first.settle({ again: ready.lane("again.json"), ...over }) };
}

describe("a pilot holds an edited memo for a person, and a weekly run fails it", () => {
  it("holds it only where it passes every check, proposes the others without it, and says so", () => {
    const { result } = first;
    expect(outcomes(result)).toEqual({ AAPL: "rewritten", ABBV: "rewritten", ABT: "held", ACN: "held", ADBE: "held", ADI: "failed", ADM: "rejected" });
    expect(result).toMatchObject({ decision: "publish", held: [], accepted: ["AAPL", "ABBV"], counts: { attempted: 7, rewritten: 2, held: 3, failed: 1, rejected: 1 } });
    expect(Object.keys(result.records).sort()).toEqual(["AAPL", "ABBV"]);
    expect(Object.values(result.records).every((r) => r.slots!.cleared === undefined && !unread({ memo: r.memo, slots: r.slots! }))).toBe(true);
    expect(why(result, "ABT")).toBe("held for a person to read: 1 edit(s) (s2.p2.2), and code cannot prove what they leave unchanged");
    expect(resultSummary(result)).toContain("Attempted 7: rewritten 2, rejected 1, failed 1, held for reading 3.");
  });

  it("fails each of them in a weekly run, where nobody reads", async () => {
    const { result } = await laneRun(config());
    expect(outcomes(result)).toEqual({ AAPL: "rewritten", ABBV: "rewritten", ABT: "failed", ACN: "failed", ADBE: "failed", ADI: "failed", ADM: "rejected" });
    expect(result.reading).toBeUndefined();
    for (const t of HELD) expect(why(result, t)).toContain("no edited memo is published unless a person has read it, which only a pilot asks for");
  });

  it("puts it first in the next run, before one that failed or was never tried", () => {
    const { history } = first.result, next = laneplan(["A", ...TICKERS], { history });
    expect(history!.waiting.ACN).toMatchObject({ runs: 1, outcome: "held" });
    expect(next.jobs.map((j) => j.ticker)).toEqual(["ABT", "ACN", "ADBE", "ADI", "ADM", "A", "AAPL", "ABBV"]);
  });

  it("never holds one for want of a headline of its own, or on evidence that has changed", async () => {
    const changed = structuredClone(stale);
    changed.rewrite.ABT!.digest = "0".repeat(64);
    expect(outcomes(await first.settle({ stale: changed })).ABT).toBe("deferred");
    // Two companies' memos share a headline: the one a person would have to read gives way, though it comes first.
    const twins = laneplan(["A", "AAPL"], { config: PILOT }), drafts = await draftWork(twins, PILOT, mockWriter(() => host).provider, draftOptions());
    const { reviews } = await reviewWork(twins, drafts, PILOT, { answer: (id) => (id === "m001" ? CUT : goodReviewer(twins.file!)(id)) });
    const result = await assemble({ plan: twins, drafts, reviews, stale: staleList(["A", "AAPL"]), saved: SAVED, config: PILOT, savedOn: "2026-12-18" });
    expect(outcomes(result)).toEqual({ A: "failed", AAPL: "rewritten" });
    expect(why(result, "A")).toContain("it repeats another memo's headline or summary");
  });

  it("never holds a test fault: it is scored, and there is nothing of it to read or name", async () => {
    // The reviewer edits another sentence of every faulty memo and leaves the fault standing.
    const { result, files, settle } = await laneRun(PILOT, () => CUT);
    expect(result.faults.map((f) => f.caught)).toEqual(Array(8).fill(false));
    expect(result.reading!.map((r) => r.ticker)).toEqual(HELD);
    expect(JSON.stringify(result.reading)).not.toMatch(/XXA|Example A/);
    expect(result).toMatchObject({ decision: "none", records: {}, held: [expect.stringContaining("obvious test faults")] });
    for (const ticker of [...new Set(result.faults.map((f) => f.ticker))]) {
      const none = dispatch({ mode: "clear", me: 400, files, env: { AGAIN_TICKERS: ticker } }).step();
      expect(none.output).toBe("ready=false\n");
      expect(none.summary).toContain(`${ticker} is not among the memos run 300 held for reading (ABT, ACN, ADBE)`);
    }
    // Clearing one of its memos gets that run no further: the reviewer it leaned on is judged again.
    const run = dispatch({ mode: "clear", me: 400, files, env: { AGAIN_TICKERS: "ABT" } }).step();
    expect(run.output).toBe("ready=true\n");
    expect(await settle({ again: run.lane("again.json") })).toMatchObject({ decision: "none", records: {}, held: [expect.stringContaining("obvious test faults")] });
  });
});

describe("what a person is given to judge a held memo", () => {
  it("gives every edit before and after, the reviewer's reason, why code cannot prove it, and the whole memo, with the counts first", () => {
    const { result } = first, page = readingText(result, "300"), of = (t: string) => result.reading!.find((r) => r.ticker === t)!.report;
    expect(result.reading!.map((r) => r.ticker)).toEqual(HELD);
    expect(page.split("\n\n").slice(0, 2)).toEqual(["## 3 memo(s) held for reading, run 300", "**Accepted 2, held for reading 3, failed 1, rejected 1, of 7 attempted.**"]);
    expect(page).toContain('choose mode "clear", and give run 300 and the tickers');
    for (const t of HELD) {
      expect(page).toContain(of(t));
      // The sentence that went, in full, and that it is gone.
      expect(of(t)).toMatch(/- Before: The terminal value share of base-case DCF enterprise value is [\d.]+%\.\n- After: nothing, the sentence is gone\./);
      expect(of(t)).toMatch(/- Why code cannot prove it safe: \S+/);
    }
    expect(of("ABT")).toContain("**Edit 1 of 1, section 2 paragraph 2 (s2.p2.2): deleted by Astra**");
    expect(of("ABT")).toContain("- Astra asked to delete it: s2.p2.2: it leans on a figure the page does not carry.");
    // A reason that names no sentence is still given, once, above the edits.
    expect(of("ACN")).toContain("Astra also said:\n\n- Unsupported");
    // Code, not the reviewer, took this one out, and what the reviewer asked for is there to compare.
    expect(of("ADBE")).toContain("DELETED BY CODE, NOT BY ASTRA");
    expect(of("ADBE")).toContain('- Astra asked for "Is the terminal value most of the total?": s2.p2.2: it should be a question.');
    expect(of("ADBE")).toContain("Code did not do that: Its replacement is not the sentence's own words less a clause at the end. So it took the whole sentence out instead.");
  });

  it("says what code took out of the draft before the reviewer read it", async () => {
    // ABT's draft with "well below" where its relation says "below" (or the other way round): code takes "well" out.
    const { evidence } = first.p.file!.subjects[first.p.file!.requests.find((r) => r.ticker === "ABT")!.subject]!, ids = slotIds(evidence);
    const { atoms: [a, b], direction } = evidence.relations.find((r) => r.kind === "compare" && r.size === "clear" && r.atoms.length === 2)!, named = (key: string) => `${evidence.atoms.find((x) => x.key === key)!.phrase.replace(/^the /, "")} {${ids.name(key)}}`;
    const draft = structuredClone(written("ABT"));
    draft.sections[2]!.paragraphs[1] += ` The ${named(a!)} is well ${direction} the ${named(b!)}.`;
    const { result } = await laneRun(PILOT, undefined, (ticker) => (ticker === "ABT" ? draft : null)), of = (t: string) => result.reading!.find((r) => r.ticker === t)!.report;
    expect(outcomes(result)).toMatchObject({ ABT: "held", ACN: "held" });
    expect(of("ABT")).toMatch(new RegExp(`\\*\\*TAKEN OUT BY CODE BEFORE ASTRA READ IT\\*\\*[^\\n]*\\n\\n- section 3 paragraph 2: "well" out of "The .* is well ${direction} `));
    expect(of("ACN")).not.toContain("TAKEN OUT BY CODE");
    // It survives the proposal's own cleaning of each line.
    for (const line of of("ABT").split("\n")) expect(plain(line)).toBe(line.trim());
  });

  it("writes out the very memo that would be published, every sentence of it", async () => {
    const { result } = await propose({ mode: "clear", me: 400 }, HELD.join(" "));
    for (const { ticker, memo, report } of first.result.reading!) {
      const record = result.records[ticker]!;
      expect(memoDigest(record.memo, record.slots!.keyed)).toBe(memo);
      for (const words of [record.memo.headline, record.memo.summary, ...record.memo.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...record.memo.caveats]) expect(report.replace(/\\/g, "")).toContain(plain(words));
    }
  });
});

describe("clearing held memos by hand", () => {
  it("proposes exactly those named beside what was accepted, records who cleared them and when, and still holds the rest", async () => {
    const { again, summary, result } = await propose({ mode: "clear", me: 400 }, " abt, ABT");
    expect(again.reproposed.cleared).toEqual({ ABT: { by: "a-person", at: expect.stringMatching(/^2026-12-18T15:0\d:\d\d\.\d{3}Z$/), run: "400", memo: first.result.reading![0]!.memo } });
    expect(summary).toContain("**Memo lane: proposing run 300's memos again with ABT, which a person has read.** No calls are made");
    expect(outcomes(result)).toEqual({ ...outcomes(first.result), ABT: "rewritten" });
    expect(Object.keys(result.records).sort()).toEqual(["AAPL", "ABBV", "ABT"]);
    expect(result.reading!.map((r) => r.ticker)).toEqual(["ACN", "ADBE"]);
    expect(result.accepted).toEqual(["AAPL", "ABBV", "ABT"]);
    // In the saved record itself, bound to its text, and in what the run says.
    const record = result.records.ABT!;
    expect(record.slots!.cleared).toEqual(again.reproposed.cleared.ABT);
    expect(unread({ memo: record.memo, slots: record.slots! })).toBeNull();
    expect(unread({ memo: { ...record.memo, summary: record.memo.summary + " It is." }, slots: record.slots! })).toBe("it is not the text that was read and cleared");
    expect(why(result, "ABT")).toMatch(/read and cleared by a-person on 2026-12-18 15:0\d UTC, run 400/);
    expect(result.records.AAPL).toEqual(first.result.records.AAPL);
    expect(result.spend).toEqual(first.result.spend);
  });

  it("proposes only the cleared ones once the first pull request is merged, and says where the others are", async () => {
    const merged = structuredClone(stale);
    for (const t of ["AAPL", "ABBV"]) { delete merged.stale[t]; delete merged.rewrite[t]; }
    const { result } = await propose({ mode: "clear", me: 400 }, "ABT ACN", { stale: merged });
    expect(Object.keys(result.records).sort()).toEqual(["ABT", "ACN"]);
    expect(result.notes).toContain("Accepted or cleared before, and not proposed here: AAPL, ABBV. Why: it is no longer withdrawn: its new memo is already on main.");
  });

  it("refuses the text a person did not read, and never publishes a held memo that today's code would accept", async () => {
    const { again } = await propose({ mode: "clear", me: 400 }, "ABT"), other = structuredClone(again);
    other.reproposed.cleared.ABT.memo = "0".repeat(64);
    const result = await first.settle({ again: other });
    expect(outcomes(result).ABT).toBe("failed");
    expect(why(result, "ABT")).toContain("it is not the text that was read and cleared");
    expect(result.notes).toContainEqual(expect.stringMatching(/^Accepted or cleared before, and not proposed here: ABT\. Why: .*read and cleared/));
    // The review is now one of approval, which could only be so if code had changed: the run held it, so a person still decides.
    const reviews = { ...(first.files["reviews.json"] as unknown as ReviewState) }, ids = first.p.jobs.findIndex((j) => j.ticker === "ACN") + 1;
    const approving = structuredClone(reviews);
    approving.records.find((r) => r.id === `m00${ids}`)!.slot = approved();
    expect(outcomes(await first.settle({ again, reviews: approving })).ACN).toBe("held");
  });

  it("ends with the set people have named, however clearing and leaving out are mixed or repeated", async () => {
    const set = (r: LaneResult) => Object.keys(r.records).sort().join(" "), from: [number, LaneResult][] = [];
    const next = async (mode: Again["mode"], tickers: string) => {
      const me = 400 + 100 * from.length, { result } = await propose({ mode, me, from }, tickers);
      from.push([me, result]);
      return result;
    };
    const refusedOn = (mode: Again["mode"], tickers: string) => dispatch({ mode, me: 900, from, env: { AGAIN_TICKERS: tickers, AGAIN_REASON: "again" } }).step().summary;
    expect(set(await next("clear", "ABT"))).toBe("AAPL ABBV ABT");
    expect(set(await next("exclude", "AAPL"))).toBe("ABBV ABT");
    // A cleared memo may be left out again. It is then neither accepted nor held, so no later clearing brings it back.
    const without = await next("exclude", "ABT");
    expect(set(without)).toBe("ABBV");
    expect(outcomes(without)).toMatchObject({ AAPL: "excluded", ABT: "excluded", ACN: "held", ADBE: "held" });
    const third = await next("clear", "ACN");
    expect(set(third)).toBe("ABBV ACN");
    expect(outcomes(third)).toEqual({ AAPL: "excluded", ABBV: "rewritten", ABT: "excluded", ACN: "rewritten", ADBE: "held", ADI: "failed", ADM: "rejected" });
    expect(third.reproposed).toMatchObject({ run: "600", planned: { run: "300" }, excluded: { AAPL: "a wrong claim", ABT: "a wrong claim" }, cleared: { ABT: { run: "400" }, ACN: { run: "700" } } });
    expect(resultSummary(third)).toMatch(/proposed again without AAPL \(a wrong claim\), ABT \(a wrong claim\), and with ACN \(read and cleared by a-person on 2026-12-18 15:0\d UTC, run 700\), which a person has read/);
    // Naming one twice, or in the wrong list, changes nothing and says why.
    expect(refusedOn("clear", "ACN")).toContain("ACN is not among the memos run 700 held for reading (ADBE)");
    expect(refusedOn("clear", "ABT ADBE")).toContain("ABT is not among the memos run 700 held for reading (ADBE)");
    expect(refusedOn("exclude", "ADBE")).toContain("ADBE is not among the memos run 700 accepted (ABBV, ACN)");
    expect(refusedOn("exclude", "ABBV ACN")).toContain("That leaves none of the memos run 700 accepted (ABBV, ACN)");
  });

  it("can be the first proposal of a run whose every memo was held, and of one held for its finished set", async () => {
    // Nothing was accepted: that run opened no pull request.
    const own = staleList(HELD), p: Plan = { ...laneplan(HELD, { config: PILOT, stale: own }), seal: { from: "r300-a1" } }, drafts = await draftWork(p, PILOT, mockWriter().provider, draftOptions()), good = goodReviewer(p.file!);
    const { reviews } = await reviewWork(p, drafts, PILOT, { ref: { run: "300", attempt: "1" }, answer: (id) => (id.startsWith("p") ? good(id) : CUT) });
    const settle = (more = {}) => assemble({ plan: p, drafts, reviews, stale: own, saved: SAVED, config: PILOT, savedOn: "2026-12-18", ...more }), all = await settle();
    expect(all).toMatchObject({ decision: "none", records: {}, held: [], reasons: [expect.stringContaining("No memo passed without being read. Held for a person to read: 3.")] });
    const plan = withSeal({ ...p, config: PILOT, keys: KEYS }, planRoot({ run: 300, attempt: 1 })), made = withSeal(drafts, plan.seal.digest);
    const files = { "plan.json": plan, "drafts.json": made, "reviews.json": withSeal(reviews!, made.seal.digest), "result.json": sealedResult(all, 300) };
    const ready = dispatch({ mode: "clear", me: 400, files, env: { AGAIN_TICKERS: "ACN" } }).step();
    expect(ready.output, ready.summary).toBe("ready=true\n");
    expect(Object.keys((await settle({ again: ready.lane("again.json") })).records)).toEqual(["ACN"]);
    const broke = holdResult(first.result, first.p, "The finished set failed memos:check or the site build, so nothing is proposed.");
    expect(broke.reading).toEqual(first.result.reading);
    expect(dispatch({ mode: "clear", me: 400, files: { ...first.files, "result.json": sealedResult(broke, 300) }, env: { AGAIN_TICKERS: "ABT" } }).step().output).toBe("ready=true\n");
  });

  it("refuses, in red and with the reason, whatever it cannot answer for", () => {
    const edited = structuredClone(first.files), result = edited["result.json"] as unknown as LaneResult;
    result.reading![0]!.memo = "0".repeat(64);
    const cases: [string, Partial<Again>, RegExp][] = [
      ["no company", { env: { AGAIN_TICKERS: " " } }, /Give the run's number and the companies whose held memos you have read/],
      ["a memo it accepted", { env: { AGAIN_TICKERS: "ABT AAPL" } }, /AAPL is not among the memos run 300 held for reading \(ABT, ACN, ADBE\)/],
      ["one it failed and one it rejected", { env: { AGAIN_TICKERS: "ADI,ADM" } }, /ADI, ADM are not among the memos run 300 held for reading/],
      ["a company it did not write for", { env: { AGAIN_TICKERS: "MSFT" } }, /MSFT is not among/],
      ["a bot", { env: { AGAIN_TICKERS: "ABT", GITHUB_ACTOR: "github-actions[bot]" } }, /Only a person clears a held memo/],
      ["no name", { env: { AGAIN_TICKERS: "ABT", GITHUB_ACTOR: "" } }, /Only a person clears a held memo/],
      ["a schedule", { env: { AGAIN_TICKERS: "ABT", GITHUB_EVENT_NAME: "schedule" } }, /Only a person clears a held memo/],
      ["paid AI off", { env: { AGAIN_TICKERS: "ABT", DEEPVALUE_MEMO_AI: "false" } }, /Paid AI is off/],
      ["a run that is not the last", { from: [[310, first.result]], env: { AGAIN_TICKERS: "ABT", AGAIN_RUN: "300" } }, /Run 300 is not the last run that wrote memos: that is run 310/],
      ["its proposal still open", { open: "https://example.invalid/pr", env: { AGAIN_TICKERS: "ABT" } }, /Its proposal is still open \(https:\/\/example\.invalid\/pr\)\. Merge or close it first/],
      ["main moved", { main: "b".repeat(40), env: { AGAIN_TICKERS: "ABT" } }, /Main has moved/],
      ["the text it held changed after it was saved", { files: edited, env: { AGAIN_TICKERS: "ABT" } }, /The record of run 300 could not be read or verified/],
      ["a review batch not settled", { also: [ledgerName(MONTH, "300", "1", "pending", 900, "batch_77"), pendingArtifact(300, 1)], env: { AGAIN_TICKERS: "ABT" } }, /Run 300's review batch is not settled yet.*Clear the memo from that run instead/],
    ];
    for (const [name, own, reason] of cases) {
      const run = dispatch({ mode: "clear", me: 400, ...own }), out = run.step();
      expect(out.out.status, name + out.out.stderr).toBe(1);
      expect(out.output, name).toBe("ready=false\n");
      expect(out.summary, name).toMatch(reason);
      expect(existsSync(join(run.root, "lane/again.json")), name).toBe(false);
    }
    // The whole ledger is verified first: a run with a paid step and no record of its cost stops it.
    const run = dispatch({ mode: "clear", me: 400, env: { AGAIN_TICKERS: "ABT" } });
    run.gh.api(`repos/${REPO}/actions/runs/300/jobs?filter=all&per_page=100&page=1`, { total_count: 1, jobs: [{ id: 1, name: "lane", run_attempt: 1, status: "completed", conclusion: "success", started_at: `${MONTH}-11T10:00:00Z`, completed_at: `${MONTH}-11T11:00:00Z`, steps: [{ name: "Draft (Anthropic Batches)", status: "completed", conclusion: "success" }] }] });
    const unknown = run.step();
    expect(unknown.output).toBe("ready=false\n");
    expect(unknown.summary).toContain("The month's ledger cannot be verified (Run 300 attempt 1 ran a paid step and has no ledger record)");
  });
});
