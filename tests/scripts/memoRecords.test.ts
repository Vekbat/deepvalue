// Which review batches the collect step reads: only those this repository's memo lane runs on main left running,
// from every page of GitHub's listings, and only records that pass their schema and name their own run. run.ts is driven with
// a fake `gh` (canned API pages and artifacts) and a fake `fetch` for the OpenAI Batch API: no network, no key.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { draft, plan, submitReviewBatch, type ReviewBatch } from "../../scripts/memos/lane";
import { ledgerName, LedgerError, readLedger, settleName, type LedgerRun } from "../../scripts/memos/ledger";
import { batchFailure } from "../../scripts/memos/providers/anthropic";
import type { ReviewBatchClient } from "../../scripts/memos/providers/openai";
import { pendingArtifact, pendingBatches } from "../../scripts/memos/records";
import { approve, config, KEYS, mockDrafter, NAMES, reject, SAVED, staleList } from "../helpers/memoLane";

const REPO = "Vekbat/deepvalue";
const MONTH = new Date().toISOString().slice(0, 7);
const run = (id: number, artifacts: string[], extra: Partial<LedgerRun> = {}): LedgerRun & { live?: string[] } =>
  ({ id, attempts: 1, created: `2026-12-${String(10 + (id % 10)).padStart(2, "0")}T10:00:00Z`, lane: [], artifacts, main: true, ...extra });

describe("memo lane: which review batches are left to collect", () => {
  it("lists the review batches left running that no run on main has settled, oldest first", () => {
    const a = run(200, [pendingArtifact(200, 1)], { created: "2026-12-12T10:00:00Z" });
    const b = run(205, [pendingArtifact(205, 1)], { created: "2026-12-13T10:00:00Z" });
    const branch = run(206, [pendingArtifact(206, 1)], { created: "2026-12-11T10:00:00Z", main: false });
    expect(pendingBatches([b, branch, a]).map((p) => p.run)).toEqual([200, 205]);
    const settledA = run(210, [settleName(MONTH, "210", "1", { run: 200, attempt: 1 }, 1234)], { created: "2026-12-14T10:00:00Z" });
    expect(pendingBatches([a, b, settledA]).map((p) => p.run)).toEqual([205]);
    // A settle from a branch run is not read, and one that names another run as its writer stops the ledger.
    expect(pendingBatches([a, { ...settledA, main: false }]).map((p) => p.run)).toEqual([200]);
    const forged = run(211, [settleName(MONTH, "210", "1", { run: 200, attempt: 1 }, 1)]);
    expect(() => pendingBatches([a, forged])).toThrow(LedgerError);
    expect(() => readLedger([a, forged], MONTH, new Date())).toThrow(/Run 211 lists a ledger record for run 210/);
    // A settle only ever names an earlier run.
    const backwards = run(199, [settleName(MONTH, "199", "1", { run: 200, attempt: 1 }, 1)]);
    expect(pendingBatches([a, backwards]).map((p) => p.run)).toEqual([200]);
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

function windowStartOf(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 10);
}

function runStep(root: string, bin: string, step: string[], env: Record<string, string> = {}) {
  const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", ...(env.FETCH_MOCK ? ["--import", env.FETCH_MOCK] : []), "scripts/memos/run.ts", ...step], {
    encoding: "utf8", timeout: 120_000,
    env: { NODE_ENV: "test", PATH: `${bin}:${process.env.PATH}`, HOME: root, MEMO_LANE_DIR: join(root, "lane"), GITHUB_OUTPUT: join(root, "output"),
      GITHUB_STEP_SUMMARY: join(root, "summary"), GITHUB_REPOSITORY: REPO, GITHUB_RUN_ID: "400", GITHUB_RUN_ATTEMPT: "1", ...env },
  });
  const read = (name: string) => { try { return readFileSync(join(root, name), "utf8"); } catch { return ""; } };
  return { out, output: read("output"), summary: read("summary"), lane: (name: string) => JSON.parse(readFileSync(join(root, "lane", name), "utf8")) };
}

describe("memo lane: the collect step", () => {
  /** Run 200's pending record, from a real plan, drafts and batch submission against a fake Batch API. */
  async function pendingRun(endsAt: "running" | "completed") {
    const stale = staleList(["AAPL", "ABBV"]);
    const cfg = config();
    const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "c", month: MONTH });
    const drafts = await draft(p, stale.rewrite, cfg, mockDrafter().provider, { deadline: new Date(Date.now() + 3_600_000), classify: batchFailure });
    let uploaded = "";
    const client: ReviewBatchClient = {
      upload: async (jsonl) => { uploaded = jsonl; return { id: "file-in" }; },
      create: async () => ({ id: "batch_77", status: "in_progress" }),
      retrieve: async () => ({ id: "batch_77", status: "in_progress" }),
      cancel: async () => ({ id: "batch_77", status: "cancelling" }), content: async () => "",
    };
    const { batch } = await submitReviewBatch(p, drafts, stale.rewrite, cfg, client, { deadline: new Date(Date.now() + 1000), run: "200", attempt: "1",
      sleep: async () => {}, save: () => {} });
    // What the fake OpenAI answers when the next run reads the batch.
    const rows = uploaded.split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { custom_id: string }).custom_id).map((id) => JSON.stringify({ custom_id: id,
      response: { status_code: 200, body: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(id.startsWith("p") ? reject() : approve()) }] }],
        usage: { input_tokens: 5000, output_tokens: 2000, output_tokens_details: { reasoning_tokens: 1500 } } } }, error: null })).join("\n");
    return { p: { ...p, config: cfg, keys: KEYS }, drafts, batch, stale, rows, status: endsAt === "running" ? "in_progress" : "completed" };
  }

  function fetchMock(root: string, status: string, rows: string): string {
    const path = join(root, "fetch-mock.mjs");
    writeFileSync(path, `globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.endsWith("/batches/batch_77")) return new Response(JSON.stringify({ id: "batch_77", status: ${JSON.stringify(status)}, output_file_id: "file-out", error_file_id: null }), { status: 200 });
  if (u.endsWith("/files/file-out/content")) return new Response(${JSON.stringify(rows)}, { status: 200 });
  return new Response("{}", { status: 404 });
};
`);
    return path;
  }

  it("reads a finished batch a run on main left running, writes its reviews and a settle record, and hands the run to assembly", async () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    const left = await pendingRun("completed");
    const pendingCents = Math.ceil((left.drafts.spent + left.batch.requests.reduce((s, r) => s + r.ceiling, 0)) * 100);
    gh.runs([{ id: 200, created: `${MONTH}-02T10:00:00Z`, artifacts: [ledgerName(MONTH, "200", "1", "pending", pendingCents), pendingArtifact(200, 1)] },
      // A branch run's pending record is never collected.
      { id: 201, created: `${MONTH}-01T10:00:00Z`, branch: "feature", artifacts: [pendingArtifact(201, 1)] }]);
    gh.artifact(200, pendingArtifact(200, 1), { "plan.json": left.p, "drafts.json": left.drafts, "review-batch.json": left.batch });
    writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
    const step = runStep(root, gh.bin, ["collect"], { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, left.status, left.rows) });
    expect(step.out.status, step.out.stderr).toBe(0);
    const settle = step.lane("settle.json") as { name: string; cents: number; settled: { run: number; attempt: number } };
    const reviews = step.lane("reviews.json");
    expect(reviews.records.every((r: { status: string; effort: string; reasoningTokens: number }) => r.status === "reviewed" && r.effort === "medium" && r.reasoningTokens === 1500)).toBe(true);
    expect(settle.settled).toEqual({ run: 200, attempt: 1 });
    expect(settle.cents).toBe(Math.ceil(Math.round((left.drafts.spent + reviews.spent) * 1e6) / 1e4));
    expect(settle.cents).toBeLessThan(pendingCents);
    expect(step.output).toBe(`settle=${settle.name}\nmode=assemble\n`);
    expect(settle.name).toBe(settleName(MONTH, "400", "1", { run: 200, attempt: 1 }, settle.cents));
    expect(step.lane("collected.json")).toEqual({ run: "200", attempt: "1", batch: "batch_77" });
    expect(step.lane("plan.json").jobs).toEqual(left.p.jobs);
    expect(step.summary).toContain("**Memo lane: collected review batch batch_77** from run 200");
    expect(step.out.stderr + step.out.stdout + step.summary).not.toContain("sk-test");
  }, 120_000);

  it("waits, calling nothing new, while the batch still runs; plans when nothing is pending", async () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    const left = await pendingRun("running");
    gh.runs([{ id: 200, created: new Date(Date.now() - 3_600_000).toISOString(), artifacts: [ledgerName(MONTH, "200", "1", "pending", 500), pendingArtifact(200, 1)] }]);
    gh.artifact(200, pendingArtifact(200, 1), { "plan.json": left.p, "drafts.json": left.drafts, "review-batch.json": left.batch });
    writeFileSync(join(root, "stale.json"), JSON.stringify(left.stale));
    const waiting = runStep(root, gh.bin, ["collect"], { STALE_FILE: join(root, "stale.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, "in_progress", "") });
    expect(waiting.out.status, waiting.out.stderr).toBe(0);
    expect(waiting.output).toBe("mode=wait\n");
    expect(waiting.summary).toContain("Review batch batch_77 from run 200");

    const clean = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const none = fakeGitHub(clean);
    none.runs([{ id: 200, created: `${MONTH}-02T10:00:00Z`, artifacts: [ledgerName(MONTH, "200", "1", "actual", 500)] }]);
    const plain = runStep(clean, none.bin, ["collect"], { STALE_FILE: join(root, "stale.json") });
    expect(plain.out.status, plain.out.stderr).toBe(0);
    expect(plain.output).toBe("mode=plan\n");
    // The plan reuses this listing instead of reading every run again.
    expect(plain.lane("runs.json").runs.map((r: { id: number }) => r.id)).toEqual([200]);
  }, 120_000);

  it("settles a batch whose record cannot be read a day after it was sent at what its run counted, and plans", () => {
    const root = mkdtempSync(join(tmpdir(), "memo-collect-"));
    const gh = fakeGitHub(root);
    gh.runs([{ id: 200, created: new Date(Date.now() - 30 * 3_600_000).toISOString(), artifacts: [ledgerName(MONTH, "200", "1", "pending", 4321), pendingArtifact(200, 1)] }]);
    // The artifact is listed but cannot be downloaded (deleted, expired, or not in the form the lane writes).
    writeFileSync(join(root, "stale.json"), JSON.stringify(staleList([])));
    const step = runStep(root, gh.bin, ["collect"], { STALE_FILE: join(root, "stale.json") });
    expect(step.out.status, step.out.stderr).toBe(0);
    expect(step.lane("settle.json")).toMatchObject({ cents: 4321, settled: { run: 200, attempt: 1 } });
    expect(step.output).toBe(`settle=${settleName(MONTH, "400", "1", { run: 200, attempt: 1 }, 4321)}\nmode=plan\n`);
  }, 120_000);
});

export type { ReviewBatch };
