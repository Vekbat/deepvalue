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
import { resultArtifact } from "../../scripts/memos/records";
import { planRoot, withSeal } from "../../scripts/memos/seal";
import { KEYS, config, draftOptions, laneplan, mockWriter, reviewWork, SAVED, staleList } from "../helpers/memoLane";
import { CLOCK_NOW, fakeGitHub, MONTH, runStep } from "../helpers/memoRun";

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

/** Run 400, dispatched to leave companies out of run 300. `runs`: later records on main. */
function dispatch(own: { files?: Record; runs?: [number, Record][]; open?: string; main?: string; env?: { [name: string]: string } } = {}) {
  const root = mkdtempSync(join(scratch, "run-")), gh = fakeGitHub(root), records: [number, Record][] = [[300, own.files ?? record], ...(own.runs ?? [])];
  gh.settled(own.main ?? MAIN, own.open);
  gh.runs([...records.map(([id], n) => ({ id, created: `${MONTH}-1${n + 1}T10:00:00Z`, artifacts: [resultArtifact(id, 1)] })), { id: 400, created: new Date(CLOCK_NOW - 60_000).toISOString(), artifacts: [] }]);
  for (const [id, files] of records) gh.artifact(id, resultArtifact(id, 1), files);
  writeFileSync(join(root, "stale.json"), JSON.stringify(stale));
  const env = { STALE_FILE: join(root, "stale.json"), GITHUB_SHA: MAIN, GITHUB_EVENT_NAME: "workflow_dispatch", MEMO_MODE: "exclude", DEEPVALUE_MEMO_AI: "true", EXCLUDE_RUN: "300", EXCLUDE_TICKERS: "ABBV", EXCLUDE_REASON: "its headline is thin", ...own.env };
  return { root, gh, step: (args: string[], more = {}) => { rmSync(join(root, "output"), { force: true }); return runStep(root, gh.bin, args, { ...env, ...more }); } };
}

describe("memo lane: leaving a memo out by hand", () => {
  it("takes the last run's records as they were sealed, and spends, reserves and calls nothing", () => {
    const run = dispatch({ env: { EXCLUDE_TICKERS: " abbv,abbv " } }), ready = run.step(["exclude"]);
    expect(ready.out.status, ready.summary + ready.out.stderr).toBe(0);
    expect(ready.output).toBe("ready=true\n");
    expect(ready.summary).toContain("**Memo lane: proposing run 300's memos again without ABBV.** No calls are made");
    for (const name of ["plan.json", "drafts.json", "reviews.json"]) expect(ready.lane(name)).toEqual(record[name]);
    expect(ready.lane("again.json")).toEqual({ run: "300", attempt: "1", by: { run: 400, attempt: 1 }, reproposed: { run: "300", attempt: "1", planned: { run: "300", attempt: "1" }, excluded: { ABBV: "its headline is thin" } } });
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

  it("refuses, in red and with the reason, whatever it cannot answer for", () => {
    const with_ = (name: string, edit: (x: { [key: string]: unknown }) => void) => { const files = structuredClone(record); edit(files[name] as { [key: string]: unknown }); return files; };
    const cases: [string, Parameters<typeof dispatch>[0], RegExp][] = [
      ["no reason", { env: { EXCLUDE_REASON: " " } }, /Give the run's number, the companies to leave out and why/],
      ["no company", { env: { EXCLUDE_TICKERS: "" } }, /Give the run's number/],
      ["something that is not a ticker", { env: { EXCLUDE_TICKERS: "ABBV; rm" } }, /Give the run's number/],
      ["paid AI off", { env: { DEEPVALUE_MEMO_AI: "false" } }, /Paid AI is off/],
      ["a company the run did not write for", { env: { EXCLUDE_TICKERS: "ABBV, MSFT" } }, /MSFT is not among run 300's memos \(AAPL, ABBV, ABT\)/],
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
