// Which lane records the status and the collect step read: only this repository's memo lane runs on main, every
// page of GitHub's listings, and only records that pass their schema and name their own run. run.ts is driven with
// a fake `gh` (canned API pages and artifacts) and a fake `fetch` for the OpenAI Batch API: no network, no key.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { assemble, draft, plan, submitReviewBatch, type ReviewBatch, type ReviewState } from "../../scripts/memos/lane";
import { ledgerName, LedgerError, readLedger, settleName, type LedgerRun } from "../../scripts/memos/ledger";
import { batchFailure } from "../../scripts/memos/providers/anthropic";
import type { ReviewBatchClient } from "../../scripts/memos/providers/openai";
import { latestResult, pendingArtifact, pendingBatches, ResultRecord, resultArtifact } from "../../scripts/memos/records";
import { upCents } from "../../scripts/memos/budget";
import { approve, config, KEYS, mockDrafter, NAMES, reject, requestIdOf, REVIEW_SNAPSHOT, SAVED, staleList } from "../helpers/memoLane";
import { REWRITTEN_MEMOS } from "../../scripts/memos/allowed.mjs";
import type { Verdict } from "../../scripts/memos/review";

const REPO = "Vekbat/deepvalue";
// Every step here, in this process and in run.ts, reads one fixed clock (tests/helpers/fixedClock.mjs), whatever the real date.
const NOW = Date.parse("2026-12-18T15:00:00Z");
const testNow = () => new Date(NOW);
const MONTH = "2026-12";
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
    expect(latestResult(runs)).toEqual({ run: 300, attempt: 2, artifact: "memo-result-300-2", created: "2026-12-15T10:00:00Z" });
    // An expired record is skipped for the next one on main.
    expect(latestResult([{ ...runs[0]!, live: [] }, ...runs.slice(1)])).toMatchObject({ run: 290, attempt: 1 });
    expect(latestResult([runs[1]!])).toBeNull();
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
    const stale = staleList(["AAPL"]);
    const cfg = config();
    const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "r", month: "2026-12" });
    const drafts = await draft(p, stale.rewrite, cfg, mockDrafter().provider, { deadline: new Date(NOW + 3_600_000), classify: batchFailure, now: testNow });
    const result = await assemble({ plan: p, drafts, reviews: { schema: 1, records: [], spent: 0, usage: drafts.usage, unknown: { requests: 0, dollars: 0 } },
      stale, saved: SAVED, config: cfg, savedOn: "2026-12-18" });
    const written = { ...result, base: "abc", run: "300" };
    expect(ResultRecord.safeParse(written).success).toBe(true);
    expect(ResultRecord.safeParse({ ...written, counts: { ...written.counts, pending: "0" } }).success).toBe(false);
    expect(ResultRecord.safeParse({ ...written, review: { ...written.review, effort: "turbo" } }).success).toBe(false);
    expect(ResultRecord.safeParse({ ...written, spend: { ...written.spend, total: -1 } }).success).toBe(false);
  });
});

// --- run.ts against a fake GitHub and a fake OpenAI -----------------------------------------------------------------

/** A `gh` that answers `gh api <path>` from files and `gh run download` from folders, and nothing else. */
function fakeGitHub(root: string) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), `#!/bin/sh
D="${root}/gh"
if [ "$1" = api ]; then
  key=$(printf '%s' "$2" | tr '/?&=%' '_____')
  [ -f "$D/api/$key" ] || { echo "no fixture for $2" >&2; exit 1; }
  cat "$D/api/$key"; exit 0
fi
if [ "$1" = run ] && [ "$2" = download ]; then
  r="$3"; shift 3
  while [ $# -gt 0 ]; do case "$1" in -n) n="$2"; shift 2;; -D) d="$2"; shift 2;; *) shift;; esac; done
  [ -d "$D/artifacts/$r/$n" ] || exit 1
  mkdir -p "$d"; cp -R "$D/artifacts/$r/$n/." "$d/"; exit 0
fi
exit 1
`, { mode: 0o700 });
  const api = (path: string, body: unknown) => {
    mkdirSync(join(root, "gh", "api"), { recursive: true });
    writeFileSync(join(root, "gh", "api", path.replace(/[/?&=%]/g, "_")), JSON.stringify(body));
  };
  const artifact = (runId: number, name: string, files: Record<string, unknown>) => {
    const into = join(root, "gh", "artifacts", String(runId), name);
    mkdirSync(into, { recursive: true });
    for (const [file, value] of Object.entries(files)) writeFileSync(join(into, file), JSON.stringify(value));
  };
  /** The workflow's runs since the ledger window opens, in pages of 100, each with its jobs and artifacts. */
  const runs = (list: { id: number; created: string; branch?: string; fork?: boolean; attempts?: number; artifacts: string[] }[]) => {
    const since = encodeURIComponent(">=" + windowStartOf(MONTH));
    const pages = Math.max(1, Math.ceil(list.length / 100));
    for (let page = 1; page <= pages; page++) {
      api(`repos/${REPO}/actions/workflows/memos.yml/runs?created=${since}&per_page=100&page=${page}`, { total_count: list.length,
        workflow_runs: list.slice((page - 1) * 100, page * 100).map((r) => ({ id: r.id, run_attempt: r.attempts ?? 1, path: ".github/workflows/memos.yml", created_at: r.created,
          head_branch: r.branch ?? "main", repository: { full_name: REPO }, head_repository: { full_name: r.fork ? "someone/deepvalue" : REPO } })) });
    }
    for (const r of list) {
      api(`repos/${REPO}/actions/runs/${r.id}/jobs?filter=all&per_page=100&page=1`, { total_count: 0, jobs: [] });
      api(`repos/${REPO}/actions/runs/${r.id}/artifacts?per_page=100&page=1`, { total_count: r.artifacts.length,
        artifacts: r.artifacts.map((name, n) => ({ id: r.id * 100 + n, name, expired: false, workflow_run: { id: r.id } })) });
    }
  };
  return { bin, api, artifact, runs };
}

/** Thirty-five days before the month: GitHub re-runs a run up to 30 days after it was created, under that date. */
function windowStartOf(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m - 1, 1) - 35 * 86_400_000).toISOString().slice(0, 10);
}

const CLOCK = join(process.cwd(), "tests/helpers/fixedClock.mjs");

function runStep(root: string, bin: string, step: string[], env: Record<string, string> = {}) {
  const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "--import", CLOCK, ...(env.FETCH_MOCK ? ["--import", env.FETCH_MOCK] : []),
    "scripts/memos/run.ts", ...step], {
    encoding: "utf8", timeout: 120_000,
    env: { NODE_ENV: "test", FAKE_NOW: new Date(NOW).toISOString(), PATH: `${bin}:${process.env.PATH}`, HOME: root, MEMO_LANE_DIR: join(root, "lane"), GITHUB_OUTPUT: join(root, "output"),
      GITHUB_STEP_SUMMARY: join(root, "summary"), GITHUB_REPOSITORY: REPO, GITHUB_RUN_ID: "400", GITHUB_RUN_ATTEMPT: "1", ...env },
  });
  const read = (name: string) => { try { return readFileSync(join(root, name), "utf8"); } catch { return ""; } };
  return { out, output: read("output"), summary: read("summary"), lane: (name: string) => JSON.parse(readFileSync(join(root, "lane", name), "utf8")) };
}

const resultFor = (id: number, reasons: string[]) => ({
  schema: 1, decision: "none", reasons, memos: [], planted: [], run: String(id), base: "abc",
  counts: { attempted: 0, rewritten: 0, rejected: 0, failed: 0, deferred: 0, pending: 0, dated: 0, withdrawn: 0 },
  spend: { drafts: 0, reviews: 0, total: 0, allowance: null, usage: { drafts: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 },
    reviews: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 } }, unknown: { requests: 0, dollars: 0 } },
  reserved: 0, review: { mode: "batch", model: "gpt-6.3-astra", effort: "medium", batch: null, collected: null },
  rates: { reviewed: 0, reject: null, redraft: null }, reasoning: null,
});

it("assembles a clean pre-draft guard stop without counting failed attempts", () => {
  const root = mkdtempSync(join(tmpdir(), "guard-stop-"));
  try {
    const gh = fakeGitHub(root);
    gh.api(`repos/${REPO}/commits/main`, { sha: "new-main" });
    const cfg = config(), stale = staleList(["AAPL"]);
    const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "g", month: MONTH });
    expect(p.decision).toBe("go");
    mkdirSync(join(root, "lane"));
    writeFileSync(join(root, "lane/plan.json"), JSON.stringify({ ...p, config: cfg }));
    writeFileSync(join(root, "lane/stale.json"), JSON.stringify(stale));
    expect(runStep(root, gh.bin, ["guard"], { GITHUB_SHA: "old-main" }).output).toBe("ok=false\n");
    const assembled = runStep(root, gh.bin, ["assemble"]);
    expect(assembled.out.status, assembled.out.stderr).toBe(0);
    expect(assembled.lane("result.json")).toMatchObject({ decision: "none", counts: { attempted: 0, deferred: 1 }, spend: { total: 0 } });
    expect(assembled.lane("result.json").reasons.join(" ")).toContain("Main has moved");
    writeFileSync(join(root, "lane/draft.started"), "started");
    expect(runStep(root, gh.bin, ["assemble"]).out.status).toBe(1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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
    gh.artifact(3000, "memo-result-3000-2", { "result.json": resultFor(3000, ["THE MAIN RECORD."]), "plan.json": { keys: { anthropic: true, openai: false } } });
    gh.artifact(3000, "memo-result-3000-1", { "result.json": resultFor(3000, ["AN OLDER ATTEMPT."]) });
    gh.artifact(3100, "memo-result-3100-1", { "result.json": resultFor(3100, ["A BRANCH RECORD."]) });
    gh.artifact(3200, "memo-result-3200-1", { "result.json": resultFor(3200, ["A FORK RECORD."]) });
    writeFileSync(join(root, "stale.json"), JSON.stringify(staleList([])));
    const { out, summary } = runStep(root, gh.bin, ["status"], { STALE_FILE: join(root, "stale.json") });
    expect(out.status, out.stderr).toBe(0);
    expect(summary).toContain("THE MAIN RECORD.");
    expect(summary).toContain("Anthropic present, OpenAI missing");
    for (const other of ["AN OLDER ATTEMPT.", "A BRANCH RECORD.", "A FORK RECORD."]) expect(summary).not.toContain(other);
    expect(summary).toContain("across 0 run attempt(s)");

    // The same record claiming another run is not shown.
    gh.artifact(3000, "memo-result-3000-2", { "result.json": resultFor(2999, ["THE MAIN RECORD."]) });
    const forged = runStep(mkdtempSync(join(tmpdir(), "memo-status-")), gh.bin, ["status"], { STALE_FILE: join(root, "stale.json") });
    expect(forged.out.status, forged.out.stderr).toBe(0);
    expect(forged.summary).toContain("The latest lane record (run 3000) could not be read or verified, so it is not shown.");
    expect(forged.summary).not.toContain("THE MAIN RECORD.");
  }, 120_000);
});

describe("memo lane: the collect step", () => {
  /** What identifies run 200's batch to OpenAI: the file it uploaded, the endpoint, and the run, attempt and month. */
  const IDENTITY = { input_file_id: "file-in", endpoint: "/v1/responses", metadata: { run: "200", attempt: "1", month: MONTH } };
  /** Run 200's pending record, from a real plan, drafts and batch submission against a fake Batch API. */
  async function pendingRun(endsAt: "running" | "completed", env: Record<string, string> = {}, answer: (id: string) => Verdict = (id) => (id.startsWith("p") ? reject() : approve())) {
    const stale = staleList(["AAPL", "ABBV"]);
    const cfg = config(env);
    const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "c", month: MONTH });
    const drafts = await draft(p, stale.rewrite, cfg, mockDrafter().provider, { deadline: new Date(NOW + 3_600_000), classify: batchFailure, now: testNow });
    let uploaded = "";
    const view = (status: string) => ({ id: "batch_77", status, ...IDENTITY });
    const client: ReviewBatchClient = {
      upload: async (jsonl) => { uploaded = jsonl; return { id: "file-in" }; },
      create: async () => view("in_progress"), retrieve: async () => view("in_progress"), cancel: async () => view("cancelling"), content: async () => "",
    };
    let t = NOW;
    const { batch } = await submitReviewBatch(p, drafts, stale.rewrite, cfg, client, { deadline: new Date(NOW + 1000), run: "200", attempt: "1",
      now: () => new Date(t), sleep: async (ms) => { t += Math.max(ms, 1); }, save: () => {} });
    // What the fake OpenAI answers when the next run reads the batch.
    const rows = uploaded.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { custom_id: string; body: { reasoning: unknown } }).map(({ custom_id: id, body }) => JSON.stringify({ custom_id: id,
      response: { status_code: 200, body: { model: REVIEW_SNAPSHOT, status: "completed", reasoning: body.reasoning, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(answer(requestIdOf(id))) }] }],
        usage: { input_tokens: 5000, output_tokens: 2000, output_tokens_details: { reasoning_tokens: 1500 } } } }, error: null })).join("\n");
    return { p: { ...p, config: cfg, keys: KEYS }, drafts, batch, stale, rows, status: endsAt === "running" ? "in_progress" : "completed" };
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
    const find = runStep(root, bin, ["collect", "find"], { STALE_FILE: env.STALE_FILE!, DEEPVALUE_MEMO_AI: env.DEEPVALUE_MEMO_AI ?? "", DEEPVALUE_STOP: env.DEEPVALUE_STOP ?? "" });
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
    expect(reviews.records.every((r: { status: string; effort: string; reasoningTokens: number }) => r.status === "reviewed" && r.effort === "medium" && r.reasoningTokens === 1500)).toBe(true);
    expect(settle.settled).toEqual({ run: 200, attempt: 1, batch: "batch_77" });
    expect(settle.cents).toBe(Math.ceil(Math.round((left.drafts.spent + reviews.spent) * 1e6) / 1e4));
    expect(settle.cents).toBeLessThan(pendingCents);
    expect(step.output).toBe(`settle=${settle.name}\nmode=assemble\n`);
    expect(settle.name).toBe(settleName(MONTH, "400", "1", { run: 200, attempt: 1, batch: "batch_77" }, settle.cents));
    expect(step.lane("collected.json")).toEqual({ run: "200", attempt: "1", batch: "batch_77" });
    expect(step.lane("plan.json").jobs).toEqual(left.p.jobs);
    expect(step.summary).toContain("**Memo lane: collected review batch batch_77** from run 200");
    expect(find.out.stderr + find.out.stdout + step.out.stderr + step.out.stdout + step.summary).not.toContain("sk-test");
  }, 120_000);

  it("never trusts a pending record that was changed after its run: lowered spend, a lowered price, ceilings moved between requests and an edited draft all wait", async () => {
    const left = await pendingRun("completed");
    const pendingCents = upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
    const scratch = mkdtempSync(join(tmpdir(), "memo-collect-"));
    try {
      const collectWith = (carried: { p: typeof left.p; drafts: typeof left.drafts; batch: typeof left.batch }, created = new Date(NOW - 3_600_000).toISOString()) => {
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

      // The drafts' spend and the reviews' ceilings lowered: they no longer add up to what run 200 counted, so the record is not read.
      const lowered = structuredClone(left);
      lowered.drafts.spent = 0;
      for (const r of lowered.batch.requests) r.ceiling = 0;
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
      const record = edited.drafts.records.find((r) => r.status === "drafted")!;
      record.memo!.summary = record.memo!.summary.replace(/\.$/, ", and more.");
      for (const changed of [free, moved, edited]) {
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

  it("collects a comparison pilot's batch: both efforts pass the record's checks, the settle splits by effort, and assemble writes the report", async () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    try {
      const gh = fakeGitHub(root);
      // Medium rejects both memos, so nothing publishes (and no memo file is written); low approves them.
      const left = await pendingRun("completed", { DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_PILOT_COMPARE: "low" },
        (id) => (id.startsWith("p") ? reject() : id.endsWith("-low") ? approve() : reject([4])));
      expect(left.batch).toMatchObject({ effort: "medium", compare: "low" });
      expect(left.batch.requests.filter((r) => r.effort === "low")).toHaveLength(5);
      const pendingCents = upCents(left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0));
      const listing = [{ id: 200, created: new Date(NOW - 3_600_000).toISOString(), artifacts: [ledgerName(MONTH, "200", "1", "pending", pendingCents, "batch_77"), pendingArtifact(200, 1)] }];
      writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
      const env = { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, left.status, left.rows) };

      // A record whose plan no longer names the comparison its batch was sent with is not read: the run waits. Nor is
      // one whose low review's ceiling was moved onto its medium one, or onto another memo's, the total unchanged.
      const movedOnto = (to: (r: (typeof left.batch.requests)[number]) => boolean) => {
        const batch = structuredClone(left.batch);
        const low = batch.requests.find((r) => r.id === "m001" && r.effort === "low")!, target = batch.requests.find(to)!;
        target.ceiling += low.ceiling;
        low.ceiling = 0;
        return batch;
      };
      for (const [plan, batch] of [[{ ...left.p, config: { ...left.p.config, compare: null } }, left.batch], [left.p, movedOnto((r) => r.id === "m001" && !r.effort)],
        [left.p, movedOnto((r) => r.id === "m002" && !r.effort)]] as const) {
        const changed = mkdtempSync(join(tmpdir(), "memo-collect-"));
        try {
          const other = fakeGitHub(changed);
          other.runs(listing);
          other.artifact(200, pendingArtifact(200, 1), { "plan.json": plan, "drafts.json": left.drafts, "review-batch.json": batch });
          const waiting = collect(changed, other.bin, env);
          expect(waiting.read).toBeNull();
          expect(waiting.find.output).toBe("mode=wait\n");
        } finally {
          rmSync(changed, { recursive: true, force: true });
        }
      }

      gh.runs(listing);
      gh.artifact(200, pendingArtifact(200, 1), { "plan.json": left.p, "drafts.json": left.drafts, "review-batch.json": left.batch });
      const { find, read } = collect(root, gh.bin, env);
      expect(find.output).toBe("mode=read\n");
      const step = read!;
      const reviews = step.lane("reviews.json") as ReviewState;
      expect(reviews.records.map((r) => `${r.id}/${r.effort}/${r.verdict?.verdict}`)).toEqual(["p1/medium/reject", "p2/medium/reject", "p3/medium/reject", "m001/medium/reject", "m002/medium/reject"]);
      expect(reviews.comparison!.records.map((r) => `${r.id}/${r.effort}/${r.verdict?.verdict}`)).toEqual(["p1/low/reject", "p2/low/reject", "p3/low/reject", "m001/low/approve", "m002/low/approve"]);
      // The settle carries the whole cost, as before, and what each effort's reviews cost of it.
      const settle = step.lane("settle.json") as { cents: number; byEffort: { effort: string; requests: number; spent: number; usage: { reasoningTokens: number } }[] };
      expect(settle.cents).toBe(upCents(left.drafts.spent + reviews.spent));
      expect(settle.byEffort.map((e) => [e.effort, e.requests, e.usage.reasoningTokens])).toEqual([["medium", 5, 7500], ["low", 5, 7500]]);
      expect(settle.byEffort[0]!.spent + settle.byEffort[1]!.spent).toBeCloseTo(reviews.spent, 9);

      rmSync(join(root, "output"));
      const assembled = runStep(root, join(root, "trap"), ["assemble"], ON);
      // Medium's verdicts decide: both memos rejected, so nothing publishes and the step ends red, whatever low said.
      expect(assembled.out.status).toBe(1);
      expect(assembled.output).toBe("publish=false\ndiscard=true\n");
      expect(existsSync(REWRITTEN_MEMOS)).toBe(false);
      const report = assembled.lane("pilot-report.json");
      expect(report).toMatchObject({ run: "400", attempt: "1", collected: { run: "200", attempt: "1" }, agreement: { sent: 2, compared: 2, agreed: 0, rate: 0, required: 2 },
        lenientOverRejected: 2, primary: { effort: "medium", requests: { total: 5, reported: 5 }, canaries: { caught: 3 } },
        comparison: { effort: "low", requests: { total: 5, reported: 5 }, canaries: { caught: 3 } }, rule: { verdict: "no", eligible: false } });
      // The result carries the same split, for the propose job's settle when a collected batch's memos publish.
      expect(assembled.lane("result.json").spend.byEffort).toEqual(settle.byEffort);
      expect(report.disagreements).toEqual(["AAPL", "ABBV"].map((ticker) => ({ ticker, primary: { verdict: "reject", rules: [4] }, comparison: { verdict: "approve", rules: [] } })));
      const markdown = readFileSync(join(root, "lane", "pilot-report.md"), "utf8");
      expect(markdown).toContain("| AAPL | reject (rules 4 (caveats)) | approve (no rule cited) |");
      expect(assembled.summary).toContain(markdown.trimEnd());
    } finally {
      rmSync(root, { recursive: true, force: true });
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
    // The plan reuses this listing instead of reading every run again.
    expect(plain.lane("runs.json").runs.map((r: { id: number }) => r.id)).toEqual([200]);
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

describe("memo lane: a comparison pilot in run.ts", () => {
  const COMPARE = { DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_PILOT_COMPARE: "low" };

  it("plans both reviews of each memo at their full ceilings and says how many memos the $25 cap admits", () => {
    const root = mkdtempSync(join(tmpdir(), "memo-plan-"));
    try {
      const gh = fakeGitHub(root);
      // Main has not moved, no refresh runs, no proposal is open, and the month's ledger is empty.
      const raw = (name: string, body: string) => { mkdirSync(join(root, "gh", "api"), { recursive: true }); writeFileSync(join(root, "gh", "api", name), body); };
      raw(`repos/${REPO}/commits/main`.replace(/[/?&=%]/g, "_"), "sha-main\n");
      raw(`repos/${REPO}/actions/workflows/refresh.yml/runs?per_page=30`.replace(/[/?&=%]/g, "_"), "0\n");
      raw("--paginate", "");
      mkdirSync(join(root, "lane"));
      writeFileSync(join(root, "lane", "runs.json"), JSON.stringify({ month: MONTH, runs: [] }));
      const stale = staleList(Object.keys(SAVED));
      writeFileSync(join(root, "stale.json"), JSON.stringify(stale));
      const step = runStep(root, gh.bin, ["plan"], { ...COMPARE, STALE_FILE: join(root, "stale.json"), DEEPVALUE_MEMO_AI: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true",
        GITHUB_SHA: "sha-main" });
      expect(step.out.status, step.out.stderr).toBe(0);
      expect(step.output).toMatch(/^go=true\nreserve=memo-ledger-/);
      const planned = step.lane("plan.json");
      // The same plan, made here with the run's seed: each memo's draft and both its reviews, and six planted reviews, within $25.
      const cfg = config(COMPARE);
      const expected = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "400-1", month: MONTH });
      expect(planned.config).toMatchObject({ pilot: true, compare: "low", runCap: 25 });
      expect(planned.jobs).toEqual(expected.jobs);
      expect(planned.ceiling).toBeCloseTo(expected.ceiling, 9);
      expect(planned.ceiling).toBeLessThanOrEqual(25);
      const n = expected.jobs.length;
      expect(n).toBeGreaterThan(10);
      expect(n).toBeLessThan(plan({ config: config({ DEEPVALUE_MEMO_PILOT: "true" }), stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "400-1", month: MONTH }).jobs.length);
      expect(step.summary).toContain(`**Comparison pilot:** every memo and planted fault is reviewed twice in one batch, at medium effort (which alone decides publication) and at low effort (recorded and never acted on). Both reviews are reserved in full, so the $25.00 pilot cap admits ${n} memo(s) and ${2 * (n + 3)} reviews.`);
      expect(step.summary).toContain(`Attempting ${n} memo(s) and 3 planted faults.`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 120_000);

  /** Run 400's lane folder: its plan and drafts, and its review batch, ended (with reviews) or still running. */
  async function laneFolder(endsAt: "running" | "completed") {
    const stale = staleList(["AAPL", "ABBV"]);
    const cfg = config(COMPARE);
    const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "l", month: MONTH });
    const drafts = await draft(p, stale.rewrite, cfg, mockDrafter().provider, { deadline: new Date(NOW + 3_600_000), classify: batchFailure, now: testNow });
    let uploaded = "";
    const identity = { input_file_id: "file-in", endpoint: "/v1/responses", metadata: { run: "400", attempt: "1", month: MONTH } };
    const view = () => ({ id: "batch_88", status: endsAt === "running" ? "in_progress" : "completed", ...identity, output_file_id: endsAt === "running" ? null : "file-out", error_file_id: null });
    // Medium reasons for 2,000 tokens and low for 500; both answer the same.
    const client: ReviewBatchClient = {
      upload: async (jsonl) => { uploaded = jsonl; return { id: "file-in" }; },
      create: async () => view(), retrieve: async () => view(), cancel: async () => view(),
      content: async () => uploaded.split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { custom_id: string; body: { reasoning: { effort: string } } })).map((line) => JSON.stringify({
        custom_id: line.custom_id, error: null, response: { status_code: 200, body: { model: REVIEW_SNAPSHOT, status: "completed", reasoning: line.body.reasoning,
          output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(requestIdOf(line.custom_id).startsWith("p") ? reject() : approve()) }] }],
          usage: { input_tokens: 5000, output_tokens: line.body.reasoning.effort === "low" ? 900 : 2400, output_tokens_details: { reasoning_tokens: line.body.reasoning.effort === "low" ? 500 : 2000 } } } } })).join("\n"),
    };
    let t = NOW;
    const { batch, reviews } = await submitReviewBatch(p, drafts, stale.rewrite, cfg, client, { deadline: new Date(NOW + 60_000), run: "400", attempt: "1",
      now: () => new Date(t), sleep: async (ms) => { t += Math.max(ms, 1); }, save: () => {} });
    const root = mkdtempSync(join(tmpdir(), "memo-ledger-"));
    mkdirSync(join(root, "lane"));
    const put = (name: string, value: unknown) => writeFileSync(join(root, "lane", name), JSON.stringify(value));
    put("plan.json", { ...p, config: cfg, keys: KEYS });
    put("drafts.json", drafts);
    put("review-batch.json", batch);
    if (reviews) put("reviews.json", reviews);
    return { root, drafts, batch, reviews };
  }

  it("records each effort's reviews in the ledger: what each cost and used, and each one's ceilings while the batch runs", async () => {
    const done = await laneFolder("completed");
    try {
      const step = runStep(done.root, join(done.root, "bin"), ["ledger", "actual"]);
      expect(step.out.status, step.out.stderr).toBe(0);
      const actual = step.lane("actual.json");
      const total = done.drafts.spent + done.reviews!.spent;
      expect(step.output).toBe(`actual=${ledgerName(MONTH, "400", "1", "actual", upCents(total))}\n`);
      expect(actual).toMatchObject({ kind: "actual", month: MONTH, reviewer: { effort: "medium", compare: "low", mode: "batch" }, batch: "batch_88" });
      expect(actual.reviews).toBeCloseTo(done.reviews!.spent, 12);
      // Five reviews at each effort (three planted, two memos), each effort's usage and cost apart.
      const price = { input: 4, output: 20 };
      const each = (output: number) => 5 * (5000 * price.input + output * price.output) / 1e6;
      expect(actual.byEffort).toEqual([
        { effort: "medium", requests: 5, spent: expect.closeTo(each(2400), 12), usage: { inputTokens: 25000, outputTokens: 12000, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 10000 },
          unknown: { requests: 0, dollars: 0 } },
        { effort: "low", requests: 5, spent: expect.closeTo(each(900), 12), usage: { inputTokens: 25000, outputTokens: 4500, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 2500 },
          unknown: { requests: 0, dollars: 0 } },
      ]);
      expect(actual.byEffort[0].spent + actual.byEffort[1].spent).toBeCloseTo(actual.reviews, 12);
    } finally {
      rmSync(done.root, { recursive: true, force: true });
    }
    const running = await laneFolder("running");
    try {
      expect(running.reviews).toBeNull();
      const step = runStep(running.root, join(running.root, "bin"), ["ledger", "actual"]);
      expect(step.out.status, step.out.stderr).toBe(0);
      const actual = step.lane("actual.json");
      const held = (effort?: string) => running.batch.requests.filter((r) => r.effort === effort).reduce((sum, r) => sum + r.ceiling, 0);
      expect(step.output).toBe(`actual=${ledgerName(MONTH, "400", "1", "pending", upCents(running.drafts.spent + held() + held("low")), "batch_88")}\npending=true\n`);
      expect(actual).toMatchObject({ kind: "pending", byEffort: [{ effort: "medium", requests: 5, held: expect.closeTo(held(), 12) }, { effort: "low", requests: 5, held: expect.closeTo(held("low"), 12) }] });
      expect(held("low")).toBeCloseTo(held(), 12);
    } finally {
      rmSync(running.root, { recursive: true, force: true });
    }
  }, 120_000);
});

export type { ReviewBatch };
