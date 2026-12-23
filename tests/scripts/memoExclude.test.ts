// Leaving a memo out by hand (docs/memos.md): run.ts `exclude` takes the last lane run's own records, each with its seal,
// and assemble settles them again without the companies named. Driven one process a step with a fake `gh`: no key and no
// network, and any model call would fail. What it refuses, and that a run held for its finished set can be proposed this way.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { assemble, holdResult, type LaneResult, type Plan } from "../../scripts/memos/lane";
import { draftWork } from "../../scripts/memos/paid";
import { ledgerName } from "../../scripts/memos/ledger";
import { pendingArtifact, resultArtifact } from "../../scripts/memos/records";
import { planRoot, withSeal } from "../../scripts/memos/seal";
import { approved, KEYS, config, draftOptions, goodReviewer, laneplan, mockWriter, refused, reviewWork, SAVED, staleList, written } from "../helpers/memoLane";
import { CLOCK_NOW, fakeGitHub, MONTH, REPO, runStep } from "../helpers/memoRun";

vi.setConfig({ testTimeout: 60_000 });
const MAIN = "a".repeat(40), TICKERS = ["AAPL", "ABBV", "ABT"], stale = staleList(TICKERS), scratch = mkdtempSync(join(tmpdir(), "memo-exclude-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Record = { [file: string]: object };
/** Run 300's record, as its steps sealed it: three memos that passed. */
let record: Record, result: LaneResult, p: Plan;
const sealedResult = (r: LaneResult, run = 300, attempt = 1) => withSeal({ ...r, base: MAIN, run: String(run) }, planRoot({ run, attempt }));
beforeAll(async () => {
  const cfg = config();
  p = { ...laneplan(TICKERS, { config: cfg, stale }), seal: { from: "r300-a1" } };
  const drafts = await draftWork(p, cfg, mockWriter().provider, draftOptions()), { reviews } = await reviewWork(p, drafts, cfg, { ref: { run: "300", attempt: "1" } });
  result = await assemble({ plan: p, drafts, reviews, stale, saved: SAVED, config: cfg, savedOn: "2026-12-18" });
  expect(result.counts.rewritten).toBe(3);
  const plan = withSeal({ ...p, config: cfg, keys: KEYS }, planRoot({ run: 300, attempt: 1 })), made = withSeal(drafts, plan.seal.digest);
  record = { "plan.json": plan, "drafts.json": made, "reviews.json": withSeal(reviews!, made.seal.digest), "result.json": sealedResult(result) };
});

/** Run 400, or `me`, dispatched to leave companies out of run 300. `runs`: later records on main. `also`: what else run 300 left. */
function dispatch(own: { me?: number; files?: Record; also?: string[]; runs?: [number, Record][]; open?: string; main?: string; env?: { [name: string]: string } } = {}) {
  const root = mkdtempSync(join(scratch, "run-")), gh = fakeGitHub(root), records: [number, Record][] = [[300, own.files ?? record], ...(own.runs ?? [])];
  gh.settled(own.main ?? MAIN, own.open);
  gh.runs([...records.map(([id], n) => ({ id, created: `${MONTH}-1${n + 1}T10:00:00Z`, artifacts: [resultArtifact(id, 1), ...(id === 300 ? own.also ?? [] : [])] })), { id: own.me ?? 400, created: new Date(CLOCK_NOW - 60_000).toISOString(), artifacts: [] }]);
  for (const [id, files] of records) gh.artifact(id, resultArtifact(id, 1), files);
  writeFileSync(join(root, "stale.json"), JSON.stringify(stale));
  const env = { STALE_FILE: join(root, "stale.json"), GITHUB_SHA: MAIN, GITHUB_EVENT_NAME: "workflow_dispatch", MEMO_MODE: "exclude", DEEPVALUE_MEMO_AI: "true", EXCLUDE_RUN: "300", EXCLUDE_TICKERS: "ABBV", EXCLUDE_REASON: "its headline is thin", GITHUB_RUN_ID: String(own.me ?? 400), ...own.env };
  return { root, gh, step: (args: string[], more = {}) => { rmSync(join(root, "output"), { force: true }); return runStep(root, gh.bin, args, { ...env, ...more }); } };
}

describe("memo lane: leaving a memo out by hand", () => {
  it("takes the last run's records as they were sealed, and spends, reserves and calls nothing", () => {
    const run = dispatch({ env: { EXCLUDE_TICKERS: " abbv,abbv " } }), ready = run.step(["exclude"]);
    expect(ready.out.status, ready.summary + ready.out.stderr).toBe(0);
    expect(ready.output).toBe("ready=true\n");
    expect(ready.summary).toContain("**Memo lane: proposing run 300's memos again without ABBV.** No calls are made");
    for (const name of ["plan.json", "drafts.json", "reviews.json"]) expect(ready.lane(name)).toEqual(record[name]);
    expect(ready.lane("again.json")).toEqual({ run: "300", attempt: "1", by: { run: 400, attempt: 1 }, reproposed: { run: "300", attempt: "1", planned: { run: "300", attempt: "1" }, excluded: { ABBV: "its headline is thin" } }, memos: result.memos, accepted: ["AAPL", "ABBV", "ABT"] });
    // Whatever step is reached with these records, none pays: there is no reserve of this run's own.
    for (const [step, key] of [["draft", "ANTHROPIC_API_KEY"], ["review", "OPENAI_API_KEY"]] as const) {
      const paid = run.step([step], { [key]: "sk-test" });
      expect(paid.out.status, step).toBe(1);
      expect(paid.out.stderr).toMatch(/is not the one this run reserved/);
    }
    expect(run.step(["ledger", "confirm"]).out.stderr).toContain("This run finishes another run's work, so it spends nothing of its own");
    expect(run.step(["ledger", "actual"]).output).toBe("");
    expect(existsSync(join(run.root, "lane/reserve.json"))).toBe(false);
  });

  it("rescues a run held only because its finished set failed memos:check", () => {
    const held = holdResult(result, p, "The finished set failed memos:check or the site build, so nothing is proposed.");
    const run = dispatch({ files: { ...record, "result.json": sealedResult(held) } });
    expect(run.step(["exclude"]).output).toBe("ready=true\n");
  });

  it("never adds a memo the last run failed, rejected or put off, over one exclusion or two in a row", async () => {
    // Run 300 accepted AAPL, ABBV and ADI. ABT repeats ABBV's headline, the reviewer rejected ADBE, and ACN's data had changed.
    const tickers = ["AAPL", "ABBV", "ABT", "ACN", "ADBE", "ADI"], all = staleList(tickers), cfg = config(), plan: Plan = { ...laneplan(tickers, { config: cfg, stale: all }), seal: { from: "r300-a1" } };
    const drafts = await draftWork(plan, cfg, mockWriter((ticker) => (ticker === "ABT" ? written("ABBV") : null)).provider, draftOptions()), good = goodReviewer(plan.file!);
    const answer = (id: string) => (id.startsWith("p") ? good(id) : plan.jobs[Number(id.slice(1)) - 1]!.ticker === "ADBE" ? refused("s1.p1.1: wrong") : approved());
    const { reviews } = await reviewWork(plan, drafts, cfg, { answer, ref: { run: "300", attempt: "1" } });
    const then = structuredClone(all);
    then.rewrite.ACN!.digest = "0".repeat(64);
    const first = await assemble({ plan, drafts, reviews, stale: then, saved: SAVED, config: cfg, savedOn: "2026-12-18" }), outcomes = (r: LaneResult) => Object.fromEntries(r.memos.map((m) => [m.ticker, m.outcome]));
    expect(outcomes(first)).toEqual({ AAPL: "rewritten", ABBV: "rewritten", ABT: "failed", ACN: "deferred", ADBE: "rejected", ADI: "rewritten" });
    const made = withSeal({ ...plan, config: cfg, keys: KEYS }, planRoot({ run: 300, attempt: 1 })), wrote = withSeal(drafts, made.seal.digest);
    const files = { "plan.json": made, "drafts.json": wrote, "reviews.json": withSeal(reviews!, wrote.seal.digest), "result.json": sealedResult(first) };
    /** Excludes, then assembles as the next step does, on data where ACN's is back as it was drafted from. Not that step itself: it writes the memo set. */
    const settle = async (id: number, run: ReturnType<typeof dispatch>) => {
      const ready = run.step(["exclude"]);
      expect(ready.output, ready.summary).toBe("ready=true\n");
      const made = await assemble({ plan, drafts, reviews, stale: all, saved: SAVED, config: cfg, savedOn: "2026-12-18", again: ready.lane("again.json") });
      expect(made.decision).toBe("publish");
      return sealedResult(made, id);
    };
    const second = await settle(400, dispatch({ files }));
    expect(outcomes(second)).toEqual({ AAPL: "rewritten", ABBV: "excluded", ABT: "failed", ACN: "deferred", ADBE: "rejected", ADI: "rewritten" });
    expect(Object.keys(second.records).sort()).toEqual(["AAPL", "ADI"]);
    const third = await settle(500, dispatch({ files, me: 500, runs: [[400, { ...files, "result.json": second }]], env: { EXCLUDE_RUN: "400", EXCLUDE_TICKERS: "AAPL" } }));
    expect(outcomes(third)).toEqual({ AAPL: "excluded", ABBV: "excluded", ABT: "failed", ACN: "deferred", ADBE: "rejected", ADI: "rewritten" });
    expect(Object.keys(third.records)).toEqual(["ADI"]);
    // Nor can one of them be named, and one exclusion too many leaves nothing to propose.
    for (const [ticker, why] of [["ABT", /ABT is not among the memos run 500 accepted \(ADI\)/], ["ADI", /That leaves none of the memos run 500 accepted \(ADI\)/]] as const) {
      const none = dispatch({ files, me: 600, runs: [[400, { ...files, "result.json": second }], [500, { ...files, "result.json": third }]], env: { EXCLUDE_RUN: "500", EXCLUDE_TICKERS: ticker } }).step(["exclude"]);
      expect(none.output).toBe("ready=false\n");
      expect(none.summary).toMatch(why);
    }
  }, 120_000);

  it("proposes nothing while the month's ledger cannot be verified, or while a review batch is not settled", () => {
    const run = dispatch();
    // Run 300 itself ran a paid step and left no ledger record.
    run.gh.api(`repos/${REPO}/actions/runs/300/jobs?filter=all&per_page=100&page=1`, { total_count: 1, jobs: [{ id: 1, name: "lane", run_attempt: 1, status: "completed", conclusion: "success", started_at: `${MONTH}-11T10:00:00Z`, completed_at: `${MONTH}-11T11:00:00Z`,
      steps: [{ name: "Draft (Anthropic Batches)", status: "completed", conclusion: "success" }] }] });
    const unknown = run.step(["exclude"]);
    expect(unknown.out.status).toBe(1);
    expect(unknown.output).toBe("ready=false\n");
    expect(unknown.summary).toContain("The month's ledger cannot be verified (Run 300 attempt 1 ran a paid step and has no ledger record)");
    // Collected, and its settle never uploaded: the next run collects it again, and with it the memo left out here.
    const waits = dispatch({ also: [ledgerName(MONTH, "300", "1", "pending", 900, "batch_77"), pendingArtifact(300, 1)] }).step(["exclude"]);
    expect(waits.output).toBe("ready=false\n");
    expect(waits.summary).toContain("Run 300's review batch is not settled yet");
  });

  it("refuses, in red and with the reason, whatever it cannot answer for", () => {
    const with_ = (name: string, edit: (x: { [key: string]: unknown }) => void) => { const files = structuredClone(record); edit(files[name] as { [key: string]: unknown }); return files; };
    const cases: [string, Parameters<typeof dispatch>[0], RegExp][] = [
      ["no reason", { env: { EXCLUDE_REASON: " " } }, /Give the run's number, the companies to leave out and why/],
      ["no company", { env: { EXCLUDE_TICKERS: "" } }, /Give the run's number/],
      ["something that is not a ticker", { env: { EXCLUDE_TICKERS: "ABBV; rm" } }, /Give the run's number/],
      ["paid AI off", { env: { DEEPVALUE_MEMO_AI: "false" } }, /Paid AI is off/],
      ["a company the run did not write for", { env: { EXCLUDE_TICKERS: "ABBV, MSFT" } }, /MSFT is not among the memos run 300 accepted \(AAPL, ABBV, ABT\)/],
      ["a run that is not the last", { runs: [[310, { "result.json": sealedResult(result, 310) }]] }, /Run 300 is not the last run that wrote memos: that is run 310/],
      ["its proposal still open", { open: "https://example.invalid/pr" }, /Its proposal is still open \(https:\/\/example\.invalid\/pr\)\. Close it first/],
      ["main moved", { main: "b".repeat(40) }, /Main has moved/],
      ["reviews still running", { files: { ...record, "result.json": sealedResult({ ...result, counts: { ...result.counts, pending: 3 } }) } }, /Run 300's reviews are still running/],
      ["a verdict changed after it was saved", { files: with_("reviews.json", (x) => { x.spent = 0; }) }, /What run 300 saved was changed after it was saved/],
      ["drafts of another plan", { files: with_("drafts.json", (x) => { Object.assign(x, withSeal(x, "0".repeat(64))); }) }, /was made from another record, or by another run/],
      ["a result changed after it was saved", { files: with_("result.json", (x) => { x.reasons = ["other"]; }) }, /The record of run 300 could not be read or verified/],
      ["a result with no seal", { files: with_("result.json", (x) => { delete x.seal; }) }, /Run 300's record has no seal/],
    ];
    for (const [name, own, why] of cases) {
      const run = dispatch(own), out = run.step(["exclude"]);
      expect(out.out.status, name + out.out.stderr).toBe(1);
      expect(out.output, name).toBe("ready=false\n");
      expect(out.summary, name).toMatch(why);
      expect(existsSync(join(run.root, "lane/again.json")), name).toBe(false);
    }
  });
});
