// Which lane records the status and the collect step read: only this repository's memo lane runs on main, every
// page of GitHub's listings, and only records that pass their schema and name their own run. run.ts is driven with
// a fake `gh` (canned API pages and artifacts) and a fake `fetch` for the OpenAI Batch API: no network, no key.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { upCents } from "../../scripts/memos/budget";
import { assemble, type Plan } from "../../scripts/memos/lane";
import { ledgerName, LedgerError, readLedger, settleName, type LedgerRun } from "../../scripts/memos/ledger";
import { draftWork } from "../../scripts/memos/paid";
import { pendingArtifact, pendingBatches, ResultRecord, resultArtifact, resultsOf } from "../../scripts/memos/records";
import type { ReviewBatch } from "../../scripts/memos/reviewBatch";
import { planRoot, withSeal } from "../../scripts/memos/seal";
import type { SlotVerdict } from "../../scripts/memos/slotPrompt";
import { config, draftOptions, faultFile, goodReviewer, KEYS, laneplan, mockWriter, requestIdOf, REVIEW_SNAPSHOT, reviewWork, SAVED, staleList } from "../helpers/memoLane";
import { CLOCK_NOW as NOW, fakeGitHub, MONTH, REPO, runStep } from "../helpers/memoRun";

// Every step here, in this process and in run.ts, reads one fixed clock (tests/helpers/fixedClock.mjs), whatever the real date.
const testNow = () => new Date(NOW);
const run = (id: number, artifacts: string[], extra: Partial<LedgerRun> = {}): LedgerRun & { live?: string[] } =>
  ({ id, attempts: 1, created: `2026-12-${String(10 + (id % 10)).padStart(2, "0")}T10:00:00Z`, lane: [], artifacts, main: true, ...extra });

describe("memo lane: which run's record is read", () => {
  it("takes the newest run on main, its latest attempt with a record, and nothing from other branches or forks", () => {
    const runs = [
      run(300, [resultArtifact(300, 1), resultArtifact(300, 2)], { attempts: 3, created: "2026-12-15T10:00:00Z" }),
      run(310, [resultArtifact(310, 1)], { created: "2026-12-16T10:00:00Z", main: false }),
      run(290, [resultArtifact(290, 1)], { created: "2026-12-14T10:00:00Z" }),
      run(320, [], { created: "2026-12-17T10:00:00Z" }),
    ];
    expect(resultsOf(runs).map((r) => r.artifact)).toEqual(["memo-result-300-2", "memo-result-300-1", "memo-result-290-1"]);
    expect(resultsOf(runs)[0]).toEqual({ run: 300, attempt: 2, artifact: "memo-result-300-2", created: "2026-12-15T10:00:00Z" });
    // An expired record is skipped for the next one on main.
    expect(resultsOf([{ ...runs[0]!, live: [] }, ...runs.slice(1)]).map((r) => r.run)).toEqual([290]);
    expect(resultsOf([runs[1]!])).toEqual([]);
  });

  it("ages and orders pending batches from the attempt's own lane start", () => {
    const started = "2026-12-18T13:00:00Z";
    const rerun = run(200, [pendingArtifact(200, 2)], { attempts: 2, lane: [
      { attempt: 2, started, completed: null, status: "in_progress", conclusion: null, steps: [] },
    ] });
    const earlier = run(205, [pendingArtifact(205, 1)]);
    expect(pendingBatches([rerun, earlier]).map(p => p.created)).toEqual([earlier.created, started]);
  });

  it("lists the review batches left running that no run on main has settled, oldest first", () => {
    const a = run(200, [pendingArtifact(200, 1)], { created: "2026-12-12T10:00:00Z" });
    const b = run(205, [pendingArtifact(205, 1)], { created: "2026-12-13T10:00:00Z" });
    const branch = run(206, [pendingArtifact(206, 1)], { created: "2026-12-11T10:00:00Z", main: false });
    expect(pendingBatches([b, branch, a]).map((p) => p.run)).toEqual([200, 205]);
    const settledA = run(210, [settleName(MONTH, "210", "1", { run: 200, attempt: 1, batch: "batch_a" }, 1234)], { created: "2026-12-14T10:00:00Z" });
    expect(pendingBatches([a, b, settledA]).map((p) => p.run)).toEqual([205]);
    // A settle from a branch run is not read, and one that names another run as its writer stops the ledger.
    expect(pendingBatches([a, { ...settledA, main: false }]).map((p) => p.run)).toEqual([200]);
    const forged = run(211, [settleName(MONTH, "210", "1", { run: 200, attempt: 1, batch: "batch_a" }, 1)]);
    expect(() => pendingBatches([a, forged])).toThrow(LedgerError);
    expect(() => readLedger([a, forged], MONTH, testNow())).toThrow(/Run 211 lists a ledger record for run 210/);
    // A re-run of an older run that collects a newer run's batch settles it: settles go by batch, not by run order.
    const older = run(190, [settleName(MONTH, "190", "2", { run: 200, attempt: 1, batch: "batch_a" }, 1)], { attempts: 2 });
    expect(pendingBatches([a, older]).map((p) => p.run)).toEqual([]);
    // Another attempt of the same run may settle it; an attempt never settles itself.
    expect(pendingBatches([{ ...a, attempts: 2, artifacts: [...a.artifacts, settleName(MONTH, "200", "2", { run: 200, attempt: 1, batch: "batch_a" }, 1)] }])).toEqual([]);
    expect(pendingBatches([{ ...a, artifacts: [...a.artifacts, settleName(MONTH, "200", "1", { run: 200, attempt: 1, batch: "batch_a" }, 1)] }]).map((p) => p.run)).toEqual([200]);
  });

  it("accepts a lane result only in the form the lane writes it", async () => {
    const stale = staleList(["AAPL"]), cfg = config(), p = laneplan(["AAPL"], { config: cfg, stale });
    const drafts = await draftWork(p, cfg, mockWriter().provider, draftOptions()), { reviews } = await reviewWork(p, drafts, cfg);
    const result = await assemble({ plan: p, drafts, reviews, stale, saved: SAVED, config: cfg, savedOn: "2026-12-18" });
    expect(result.decision).toBe("publish");
    const written = { ...result, base: "abc", run: "300" };
    expect(ResultRecord.safeParse(written).success).toBe(true);
    expect(ResultRecord.safeParse({ ...written, counts: { ...written.counts, pending: "0" } }).success).toBe(false);
    expect(ResultRecord.safeParse({ ...written, review: { ...written.review, effort: "turbo" } }).success).toBe(false);
    expect(ResultRecord.safeParse({ ...written, spend: { ...written.spend, total: -1 } }).success).toBe(false);
    expect(ResultRecord.safeParse({ ...written, history: { ...written.history, waiting: { AAPL: { runs: 0, outcome: "failed", reasons: [] } } } }).success).toBe(false);
  });
});

// --- run.ts against a fake GitHub and a fake OpenAI -----------------------------------------------------------------

const NO_TOKENS = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };
/** A run's result as the run seals it. `named`: the run it says it is. */
const resultFor = (id: number, attempt: number, reasons: string[], over: object = {}, named = id) => withSeal({
  schema: 1, decision: "none", reasons, held: [], notes: [], memos: [], faults: [], codeFaults: [], run: String(named), base: "abc",
  counts: { attempted: 0, rewritten: 0, rejected: 0, failed: 0, deferred: 0, pending: 0, dated: 0, withdrawn: 0 },
  spend: { drafts: 0, reviews: 0, total: 0, allowance: null, usage: { drafts: NO_TOKENS, reviews: NO_TOKENS }, unknown: { requests: 0, dollars: 0 } },
  reserved: 0, review: { mode: "batch", model: "gpt-6.3-astra", effort: "low", batch: null, collected: null },
  rates: { reviewed: 0, reject: null, redraft: null }, reasoning: null, records: {}, ...over,
}, planRoot({ run: id, attempt }));
/** The lane on, with both keys, dispatched by hand. */
const READY = { DEEPVALUE_MEMO_AI: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_SHA: "a".repeat(40) };
/** GitHub's own word on whether the paid steps ran, which the workflow passes to assemble. */
const SKIPPED = { DRAFT_STEP: "skipped", REVIEW_STEP: "skipped" };

it("assembles a clean pre-draft guard stop without counting failed attempts, and never takes a step's silence for its not having run", () => {
  const root = mkdtempSync(join(tmpdir(), "guard-stop-"));
  try {
    const gh = fakeGitHub(root);
    gh.settled("new-main");
    const cfg = config(), stale = staleList(["AAPL"]), p = laneplan(["AAPL"], { config: cfg, stale });
    mkdirSync(join(root, "lane"));
    writeFileSync(join(root, "lane/plan.json"), JSON.stringify(withSeal({ ...p, config: cfg }, planRoot({ run: 400, attempt: 1 }))));
    writeFileSync(join(root, "lane/stale.json"), JSON.stringify(stale));
    expect(runStep(root, gh.bin, ["guard"], { GITHUB_SHA: "old-main" }).output).toBe("ok=false\n");
    const assembled = runStep(root, gh.bin, ["assemble"], SKIPPED);
    expect(assembled.out.status, assembled.out.stderr).toBe(0);
    expect(assembled.lane("result.json")).toMatchObject({ decision: "none", held: [], counts: { attempted: 0, deferred: 1 }, spend: { total: 0 }, history: { waiting: { AAPL: { runs: 1, outcome: "deferred" } } } });
    expect(assembled.lane("result.json").reasons.join(" ")).toContain("Main has moved");
    // The draft step started, or GitHub does not say it was skipped: what it cost is unknown, so the run is held at its whole draft reserve.
    writeFileSync(join(root, "lane/draft.started"), "started");
    const lost = runStep(root, gh.bin, ["assemble"], SKIPPED);
    expect(lost.out.status).toBe(1);
    expect(lost.lane("result.json")).toMatchObject({ decision: "none", held: [expect.stringContaining("The draft step ran and its record cannot be read")], spend: { drafts: p.reserves.drafts } });
    rmSync(join(root, "lane/draft.started"));
    expect(runStep(root, gh.bin, ["assemble"], { DRAFT_STEP: "failure", REVIEW_STEP: "skipped" }).out.status).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 60_000);

describe("memo lane: what a plan takes from the run before", () => {
  const stale = staleList(["AAPL", "ABBV", "ABT"]);
  const history = { waiting: { ABT: { runs: 2, outcome: "failed", reasons: ["draft: checks: [advice] section 1 paragraph 1"] } }, score: { answers: { "subtle-1": true }, last: null, alarms: 0 } };
  /** A plan made after these runs, newest last. Each is a day's run with its record. */
  const planAfter = (records: [id: number, result: object | null][], env: Record<string, string> = {}) => {
    const root = mkdtempSync(join(tmpdir(), "memo-history-")), gh = fakeGitHub(root);
    gh.settled(READY.GITHUB_SHA);
    gh.runs([...records.map(([id], n) => ({ id, created: `${MONTH}-0${n + 1}T10:00:00Z`, artifacts: [resultArtifact(id, 1)] })), { id: 400, created: new Date(NOW - 60_000).toISOString(), artifacts: [] }]);
    for (const [id, result] of records) gh.artifact(id, resultArtifact(id, 1), { "plan.json": { keys: KEYS }, ...(result ? { "result.json": result } : {}) });
    writeFileSync(join(root, "stale.json"), JSON.stringify(stale));
    writeFileSync(join(root, "faults.json"), JSON.stringify(faultFile()));
    const step = runStep(root, gh.bin, ["plan"], { STALE_FILE: join(root, "stale.json"), MEMO_FAULTS_FILE: join(root, "faults.json"), ...READY, ...env });
    expect(step.out.status, step.out.stderr).toBe(0);
    return { summary: step.summary, plan: step.lane("plan.json") as Plan };
  };

  it("puts a failed memo first with its reasons, reading past the runs that made no calls and the probes", () => {
    const probe = resultFor(320, 1, [], { probe: { state: "reviewed", verdict: "go", measures: [], held: [], notes: [], memos: [], faults: [], codeFaults: [], skipped: [], cost: { anthropic: { reserved: 0, spent: 0, unusable: 0, unknown: 0 }, openai: { reserved: 0, spent: 0, unusable: 0, unknown: 0 } }, blocked: {}, release: { saved: { snapshot: "s", close: "2026-12-18" }, live: null } } });
    const { plan, summary } = planAfter([[300, resultFor(300, 1, [], { history: { ...history, waiting: {} } })], [310, resultFor(310, 1, [], { history })], [320, probe], [330, null]]);
    expect(plan.jobs.map((j) => j.ticker)).toEqual(["ABT", "AAPL", "ABBV"]);
    expect(plan.jobs[0]!.last).toEqual(history.waiting.ABT);
    expect(plan.file!.faults.filter((f) => f.kind === "subtle").map((f) => f.id)).toEqual(["subtle-2", "subtle-3", "subtle-4", "subtle-5", "subtle-6"]);
    expect(summary).toContain("- ABT, 2 run(s) waited, failed: draft: checks: (advice) section 1 paragraph 1");
  }, 60_000);

  it("uses no record that was changed, names another run or carries no seal, and says so", () => {
    const { seal, ...unsealed } = resultFor(310, 1, [], { history });
    const changed = { ...unsealed, seal, history: { ...history, waiting: { AAPL: { runs: 9, outcome: "failed", reasons: [] } } } }, older = resultFor(300, 1, [], { history: { ...history, waiting: { ABBV: { runs: 1, outcome: "rejected", reasons: ["x"] } } } });
    for (const bad of [changed, resultFor(310, 1, [], { history }, 309), resultFor(311, 1, [], { history }, 310)]) {
      const { plan, summary } = planAfter([[300, older], [310, bad]]);
      expect(plan.jobs.map((j) => j.ticker)).toEqual(["ABBV", "AAPL", "ABT"]);
      expect(summary).toContain("The record of run 310 could not be read or verified, so it is not used. Who waited longest and the reviewer's score come from run 300 instead.");
    }
    expect(planAfter([[310, unsealed]]).plan.jobs.map((j) => j.last)).toEqual([undefined, undefined, undefined]);
  }, 60_000);
});

describe("memo lane: the weekly status reads only a verified record of a run on main", () => {
  it("pages through every run, skips branch and fork runs, and refuses a record that names another run", () => {
    const root = mkdtempSync(join(tmpdir(), "memo-status-"));
    const gh = fakeGitHub(root);
    const day = (n: number) => `${MONTH}-${String(n).padStart(2, "0")}T06:41:00Z`;
    // 150 daily runs with nothing in them (two pages), then the runs with records.
    const filler = Array.from({ length: 150 }, (_, n) => ({ id: 1000 + n, created: day(1), artifacts: [] }));
    gh.runs([...filler,
      { id: 3000, created: day(2), attempts: 2, artifacts: [resultArtifact(3000, 1), resultArtifact(3000, 2)] },
      { id: 3100, created: day(3), branch: "feature", artifacts: [resultArtifact(3100, 1)] },
      { id: 3200, created: day(4), fork: true, artifacts: [resultArtifact(3200, 1)] },
    ]);
    gh.artifact(3000, "memo-result-3000-2", { "result.json": resultFor(3000, 2, ["THE MAIN RECORD."]), "plan.json": { keys: { anthropic: true, openai: false } } });
    gh.artifact(3000, "memo-result-3000-1", { "result.json": resultFor(3000, 1, ["AN OLDER ATTEMPT."]) });
    gh.artifact(3100, "memo-result-3100-1", { "result.json": resultFor(3100, 1, ["A BRANCH RECORD."]) });
    gh.artifact(3200, "memo-result-3200-1", { "result.json": resultFor(3200, 1, ["A FORK RECORD."]) });
    writeFileSync(join(root, "stale.json"), JSON.stringify(staleList([])));
    const { out, summary } = runStep(root, gh.bin, ["status"], { STALE_FILE: join(root, "stale.json") });
    expect(out.status, out.stderr).toBe(0);
    expect(summary).toContain("THE MAIN RECORD.");
    expect(summary).toContain("Anthropic present, OpenAI missing");
    for (const other of ["AN OLDER ATTEMPT.", "A BRANCH RECORD.", "A FORK RECORD."]) expect(summary).not.toContain(other);
    expect(summary).toContain("across 0 run attempt(s)");

    // The same record claiming another run is not shown.
    gh.artifact(3000, "memo-result-3000-2", { "result.json": resultFor(3000, 2, ["THE MAIN RECORD."], {}, 2999) });
    const forged = runStep(mkdtempSync(join(tmpdir(), "memo-status-")), gh.bin, ["status"], { STALE_FILE: join(root, "stale.json") });
    expect(forged.out.status, forged.out.stderr).toBe(0);
    expect(forged.summary).toContain("The record of run 3000 could not be read or verified, so it is not used.");
    expect(forged.summary).not.toContain("THE MAIN RECORD.");
  }, 120_000);
});

describe("memo lane: the collect step", () => {
  /** What identifies run 200's batch to OpenAI: the file it uploaded, the endpoint, and the run, attempt and month. */
  const IDENTITY = { input_file_id: "file-in", endpoint: "/v1/responses", metadata: { run: "200", attempt: "1", month: MONTH } };
  /** The records run 200 seals and leaves with its batch, each made from the one before. */
  const sealed = <P extends object, D extends object, B extends object>({ p, drafts, batch }: { p: P; drafts: D; batch: B }) => {
    const plan = withSeal(p, planRoot({ run: 200, attempt: 1 })), made = withSeal(drafts, plan.seal.digest);
    return { p: plan, drafts: made, batch: withSeal(batch, made.seal.digest) };
  };
  /** Run 200's pending record, from a real plan, drafts and batch submission against a fake Batch API. */
  async function pendingRun(endsAt: "running" | "completed", answer?: (id: string) => SlotVerdict) {
    const tickers = ["AAPL", "ABBV"], stale = staleList(tickers), cfg = config();
    const p: Plan = { ...laneplan(tickers, { config: cfg, stale }), seal: { from: "r200-a1" } };
    const drafts = await draftWork(p, cfg, mockWriter().provider, draftOptions());
    const { batch: left, sent } = await reviewWork(p, drafts, cfg, { ended: false, ref: { run: "200", attempt: "1" } });
    const batch: ReviewBatch = { ...left, batch: "batch_77" }, says = answer ?? goodReviewer(p.file!);
    // What the fake OpenAI answers when the next run reads the batch.
    const rows = (sent as { custom_id: string; body: { reasoning: unknown } }[]).map(({ custom_id: id, body }) => JSON.stringify({ custom_id: id,
      response: { status_code: 200, body: { model: REVIEW_SNAPSHOT, status: "completed", reasoning: body.reasoning, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(says(requestIdOf(id))) }] }],
        usage: { input_tokens: 5000, output_tokens: 2000, output_tokens_details: { reasoning_tokens: 1500 } } } }, error: null })).join("\n");
    return { ...sealed({ p: { ...p, config: cfg, keys: KEYS }, drafts, batch }), stale, rows, status: endsAt === "running" ? "in_progress" : "completed" };
  }

  function fetchMock(root: string, status: string, rows: string): string {
    const path = join(root, "fetch-mock.mjs");
    writeFileSync(path, `globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith("/batches/batch_77")) return new Response(JSON.stringify({ id: "batch_77", status: ${JSON.stringify(status)}, ...${JSON.stringify(IDENTITY)}, output_file_id: "file-out", error_file_id: null }), { status: 200 });
  if (u.endsWith("/files/file-out/content")) return new Response(${JSON.stringify(rows)}, { status: 200 });
  return new Response("{}", { status: 404 });
};
`);
    return path;
  }

  /** The lane on: the switches the workflow passes to the collect steps. */
  const ON = { DEEPVALUE_MEMO_AI: "true" };

  /** The find part with the fake GitHub and no key, then the read part with the fake OpenAI and a `gh` that only records being called. */
  function collect(root: string, bin: string, env: Record<string, string>) {
    env = { ...ON, ...env };
    const find = runStep(root, bin, ["collect", "find"], { STALE_FILE: env.STALE_FILE!, DEEPVALUE_MEMO_AI: env.DEEPVALUE_MEMO_AI ?? "", DEEPVALUE_STOP: env.DEEPVALUE_STOP ?? "", MEMO_MODE: env.MEMO_MODE ?? "" });
    expect(find.out.status, find.out.stderr).toBe(0);
    if (find.output !== "mode=read\n") return { find, read: null };
    rmSync(join(root, "output"));
    const trap = join(root, "trap");
    mkdirSync(trap, { recursive: true });
    writeFileSync(join(trap, "gh"), `#!/bin/sh\ntouch "${root}/gh-called"\nexit 1\n`, { mode: 0o700 });
    const read = runStep(root, trap, ["collect", "read"], env);
    expect(read.out.status, read.out.stderr).toBe(0);
    expect(existsSync(join(root, "gh-called")), "the read part never calls GitHub").toBe(false);
    return { find, read };
  }

  it("reads a finished batch a run on main left running, writes its reviews and a settle record, and hands the run to assembly", async () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    const left = await pendingRun("completed");
    const pendingCents = upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
    gh.runs([{ id: 200, created: `${MONTH}-02T10:00:00Z`, artifacts: [ledgerName(MONTH, "200", "1", "pending", pendingCents, "batch_77"), pendingArtifact(200, 1)] },
      // A branch run's pending record is never collected.
      { id: 201, created: `${MONTH}-01T10:00:00Z`, branch: "feature", artifacts: [pendingArtifact(201, 1)] }]);
    gh.artifact(200, pendingArtifact(200, 1), { "plan.json": left.p, "drafts.json": left.drafts, "review-batch.json": left.batch });
    writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
    const { find, read } = collect(root, gh.bin, { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, left.status, left.rows) });
    expect(find.lane("collecting.json")).toMatchObject({ month: MONTH, target: { run: 200, attempt: 1 }, batch: { batch: "batch_77" } });
    const step = read!;
    const settle = step.lane("settle.json") as { name: string; cents: number; settled: { run: number; attempt: number } };
    const reviews = step.lane("reviews.json");
    expect(reviews.records.every((r: { status: string; effort: string; reasoningTokens: number }) => r.status === "reviewed" && r.effort === "low" && r.reasoningTokens === 1500)).toBe(true);
    expect(settle.settled).toEqual({ run: 200, attempt: 1, batch: "batch_77" });
    expect(settle.cents).toBe(Math.ceil(Math.round((left.drafts.spent + reviews.spent) * 1e6) / 1e4));
    expect(settle.cents).toBeLessThan(pendingCents);
    expect(step.output).toBe(`settle=${settle.name}\nmode=assemble\n`);
    expect(settle.name).toBe(settleName(MONTH, "400", "1", { run: 200, attempt: 1, batch: "batch_77" }, settle.cents));
    expect(step.lane("collected.json")).toMatchObject({ run: "200", attempt: "1", batch: "batch_77", by: { run: 400, attempt: 1 } });
    expect(step.lane("plan.json").jobs).toEqual(left.p.jobs);
    expect(step.summary).toContain("**Memo lane: collected review batch batch_77** from run 200");
    expect(find.out.stderr + find.out.stdout + step.out.stderr + step.out.stdout + step.summary).not.toContain("sk-test");
  }, 120_000);

  it("does not collect the lane's own batch in a run dispatched as a probe, which could not propose its memos", async () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    const left = await pendingRun("completed");
    const pendingCents = upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
    gh.runs([{ id: 200, created: `${MONTH}-02T10:00:00Z`, artifacts: [ledgerName(MONTH, "200", "1", "pending", pendingCents, "batch_77"), pendingArtifact(200, 1)] }]);
    gh.artifact(200, pendingArtifact(200, 1), { "plan.json": left.p, "drafts.json": left.drafts, "review-batch.json": left.batch });
    writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
    const { find, read } = collect(root, gh.bin, { STALE_FILE: join(root, "stale.json"), MEMO_MODE: "probe" });
    expect(read).toBeNull();
    expect(find.output).toBe("mode=wait\n");
    expect(find.summary).toContain("**Memo probe: not started.** Run 200 left a review batch of the lane's own running.");
    expect(existsSync(join(root, "lane", "collecting.json"))).toBe(false);
  }, 60_000);

  it("never trusts a pending record that was changed after its run: lowered spend, a lowered price, ceilings moved between requests and an edited draft all wait", async () => {
    const left = await pendingRun("completed");
    const pendingCents = upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
    const scratch = mkdtempSync(join(tmpdir(), "memo-collect-"));
    try {
      type Carried = Pick<typeof left, "p" | "drafts" | "batch">;
      const collectWith = (carried: Carried, created = new Date(NOW - 3_600_000).toISOString()) => {
        const root = mkdtempSync(join(scratch, "case-"));
        const gh = fakeGitHub(root);
        gh.runs([{ id: 200, created, artifacts: [ledgerName(MONTH, "200", "1", "pending", pendingCents, "batch_77"), pendingArtifact(200, 1)] }]);
        gh.artifact(200, pendingArtifact(200, 1), { "plan.json": carried.p, "drafts.json": carried.drafts, "review-batch.json": carried.batch });
        writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
        return collect(root, gh.bin, { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, left.status, left.rows) });
      };
      const honest = collectWith(left).read!;
      const honestCents = (honest.lane("settle.json") as { cents: number }).cents;
      expect(honestCents).toBeGreaterThan(0);

      // Changed after it was sealed, whatever the change: not read.
      const touched = structuredClone(left);
      touched.p.config.reviewer.effort = "high" as "low";
      expect(collectWith(touched).find.output).toBe("mode=wait\n");
      // Sealed again after the change, as someone who can write the files could: the drafts' spend and the reviews' ceilings
      // lowered no longer add up to what run 200 counted, so the record is not read either.
      const lowered = structuredClone(left);
      for (const r of lowered.drafts.records) for (const a of r.attempts) a.cost = 0;
      for (const r of lowered.batch.requests) r.ceiling = 0;
      Object.assign(lowered, sealed(lowered));
      const waiting = collectWith(lowered);
      expect(waiting.read).toBeNull();
      expect(waiting.find.output).toBe("mode=wait\n");
      expect(waiting.find.summary).toContain("could not be read or verified yet");
      // A day after it was sent, it is settled at the whole amount run 200 counted for it, never at the lowered one.
      const late = collectWith(lowered, `${MONTH}-02T10:00:00Z`);
      expect(late.find.lane("settle.json")).toMatchObject({ cents: pendingCents, settled: { run: 200, attempt: 1, batch: "batch_77" } });

      // Each request's ceiling is recomputed from the text it reviewed, at the plan's reviewer: so the reviewer's price
      // lowered to nothing, one memo's ceiling moved onto the other's with the total unchanged, or a draft edited after
      // its review was sent (its text, and so its ceiling and digest, no longer the request's) is not read either.
      const free = structuredClone(left);
      free.p.config.reviewer.price = { input: 0, output: 0, cache: { read: 0, write: 0 } };
      const moved = structuredClone(left);
      const [a, b] = moved.batch.requests.filter((r) => !r.planted);
      expect(a!.ceiling).not.toBe(b!.ceiling);
      [a!.ceiling, b!.ceiling] = [b!.ceiling, a!.ceiling];
      expect(upCents(moved.drafts.spent + moved.batch.requests.reduce((s, r) => s + r.ceiling, 0))).toBe(pendingCents);
      const edited = structuredClone(left);
      const attempt = edited.drafts.records.find((r) => r.status === "passed")!.attempts[0]!, answer = attempt.answer as { summary: string };
      answer.summary = answer.summary.replace(/\.$/, ", and more.");
      for (const change of [free, moved, edited]) {
        const changed: Carried = sealed(change);
        const waits = collectWith(changed);
        expect(waits.read).toBeNull();
        expect(waits.find.output).toBe("mode=wait\n");
        // Nothing is read, so nothing publishes; a day after it was sent, it is settled at the whole amount run 200 counted.
        expect(collectWith(changed, `${MONTH}-02T10:00:00Z`).find.lane("settle.json")).toMatchObject({ cents: pendingCents, settled: { run: 200, attempt: 1, batch: "batch_77" } });
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 240_000);

  it("waits, calling nothing new, while the batch still runs; plans when nothing is pending", async () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    const left = await pendingRun("running");
    const pendingCents = upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
    gh.runs([{ id: 200, created: new Date(NOW - 3_600_000).toISOString(), artifacts: [ledgerName(MONTH, "200", "1", "pending", pendingCents, "batch_77"), pendingArtifact(200, 1)] }]);
    gh.artifact(200, pendingArtifact(200, 1), { "plan.json": left.p, "drafts.json": left.drafts, "review-batch.json": left.batch });
    writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
    const waiting = collect(root, gh.bin, { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, "in_progress", "") }).read!;
    expect(waiting.output).toBe("mode=wait\n");
    expect(waiting.summary).toContain("Review batch batch_77 from run 200");

    const clean = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const none = fakeGitHub(clean);
    none.runs([{ id: 200, created: `${MONTH}-02T10:00:00Z`, artifacts: [ledgerName(MONTH, "200", "1", "actual", 500)] }]);
    const plain = collect(clean, none.bin, { STALE_FILE: join(root, "stale.json") }).find;
    expect(plain.output).toBe("mode=plan\n");
    // Its listing is not kept: the plan's caps are checked against one of its own.
    expect(existsSync(join(clean, "lane", "runs.json"))).toBe(false);
  }, 120_000);

  it("with the stop switch on or paid AI off, reads no run, no batch and no provider, and settles nothing", async () => {
    const left = await pendingRun("completed");
    const pendingCents = upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
    for (const switches of [{ DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "true" }, { DEEPVALUE_MEMO_AI: "false" }] as Record<string, string>[]) {
      const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
      // A finished batch is waiting, and a day-old unreadable one: either would be read or settled with the lane on.
      const trap = join(root, "trap");
      mkdirSync(trap, { recursive: true });
      writeFileSync(join(trap, "gh"), `#!/bin/sh\ntouch "${root}/gh-called"\nexit 1\n`, { mode: 0o700 });
      const mock = join(root, "fetch-trap.mjs");
      writeFileSync(mock, `import { writeFileSync } from "node:fs";\nglobalThis.fetch = async () => { writeFileSync(${JSON.stringify(join(root, "fetch-called"))}, ""); return new Response("{}", { status: 500 }); };\n`);
      writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
      const find = runStep(root, trap, ["collect", "find"], { STALE_FILE: join(root, "stale.json"), ...switches });
      expect(find.out.status, find.out.stderr).toBe(0);
      expect(find.output).toBe("mode=plan\n");
      expect(find.summary).toMatch(/^\*\*Memo lane: no calls\.\*\* Paid AI is off \((DEEPVALUE_STOP is true|DEEPVALUE_MEMO_AI is not set to true)\): no review batch is read or settled/);
      // The read part, even if reached with a batch in hand and the key, reads nothing.
      mkdirSync(join(root, "lane"), { recursive: true });
      writeFileSync(join(root, "lane", "collecting.json"), JSON.stringify({ month: MONTH, target: { run: 200, attempt: 1 }, plan: left.p, drafts: left.drafts, batch: left.batch }));
      rmSync(join(root, "output"));
      const read = runStep(root, trap, ["collect", "read"], { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: mock, ...switches });
      expect(read.out.status, read.out.stderr).toBe(0);
      expect(read.output).toBe("mode=wait\n");
      for (const called of ["gh-called", "fetch-called"]) expect(existsSync(join(root, called)), called).toBe(false);
      expect(existsSync(join(root, "lane", "settle.json"))).toBe(false);
      expect(existsSync(join(root, "lane", "reviews.json"))).toBe(false);
    }
    // The same batch with the lane on is read (the control).
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    gh.runs([{ id: 200, created: `${MONTH}-02T10:00:00Z`, artifacts: [ledgerName(MONTH, "200", "1", "pending", pendingCents, "batch_77"), pendingArtifact(200, 1)] }]);
    gh.artifact(200, pendingArtifact(200, 1), { "plan.json": left.p, "drafts.json": left.drafts, "review-batch.json": left.batch });
    writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
    expect(collect(root, gh.bin, { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, left.status, left.rows) }).read!.output).toMatch(/mode=assemble\n$/);
  }, 240_000);

  it("waits if a recent rerun's batch cannot be downloaded, even on a days-old run", () => {
    const root = mkdtempSync(join(tmpdir(), "memo-rerun-"));
    try {
      const gh = fakeGitHub(root);
      gh.runs([{ id: 200, attempts: 2, created: "2026-12-10T10:00:00Z",
        artifacts: [ledgerName(MONTH, "200", "2", "pending", 4321, "batch_77"), pendingArtifact(200, 2)] }]);
      gh.api(`repos/${REPO}/actions/runs/200/jobs?filter=all&per_page=100&page=1`, { total_count: 1, jobs: [
        { id: 1, name: "lane", run_attempt: 2, started_at: new Date(NOW - 3_600_000).toISOString() },
      ] });
      const step = runStep(root, gh.bin, ["collect", "find"], ON);
      expect(step.out.status, step.out.stderr).toBe(0);
      expect(step.output).toBe("mode=wait\n");
      expect(step.summary).toContain("could not be read or verified yet");
      expect(existsSync(join(root, "lane", "settle.json"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);

  it("settles a batch whose record cannot be read a day after it was sent at what its run counted, and plans", () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    gh.runs([{ id: 200, created: new Date(NOW - 30 * 3_600_000).toISOString(), artifacts: [ledgerName(MONTH, "200", "1", "pending", 4321, "batch_77"), pendingArtifact(200, 1)] }]);
    // The artifact is listed but cannot be downloaded (deleted, expired, or not in the form the lane writes).
    writeFileSync(join(root, "stale.json"), JSON.stringify(staleList([])));
    const step = collect(root, gh.bin, { STALE_FILE: join(root, "stale.json") }).find;
    expect(step.lane("settle.json")).toMatchObject({ cents: 4321, settled: { run: 200, attempt: 1, batch: "batch_77" } });
    expect(step.output).toBe(`settle=${settleName(MONTH, "400", "1", { run: 200, attempt: 1, batch: "batch_77" }, 4321)}\nmode=plan\n`);
  }, 120_000);
});

