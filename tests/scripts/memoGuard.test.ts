// What a memo proposal may change, the spending guard and its ledger, the paid-AI switch, the weekly status and the
// workflow's permissions. Offline: git runs only in a throwaway repository, and no step reaches the network.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ALLOWED_PATHS, BRIEFS, HISTORICAL_MEMOS, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten } from "../../scripts/memos/allowed.mjs";
import * as SET from "../../src/workspace/memoSet";
import { actualCost, affordable, allowance, draftCeiling, reviewCeiling, upCents } from "../../scripts/memos/budget";
import { LedgerError, ledgerName, mayHaveSpent, PAID_STEPS, readLedger, settleName, windowStart, type LaneJob, type LedgerRun } from "../../scripts/memos/ledger";
import { dollars, DRAFTER_MODEL, reviewerPrice, VERIFIED_PRICES } from "../../scripts/memos/config";
import { plan } from "../../scripts/memos/lane";
import { resultSummary, statusReport } from "../../scripts/memos/status";
import type { LaneResult } from "../../scripts/memos/lane";
import { controls, MEMO_AI_SWITCH, paidAI } from "../../scripts/refresh/policy";
import { listPrice } from "../../src/ai/spend";
import { MemoSchema } from "../../src/ai/memo";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { VERDICT_JSON_SCHEMA } from "../../scripts/memos/review";
import { config, KEYS, NAMES, SAVED, staleList, usage } from "../helpers/memoLane";
import { expectKeysScoped } from "../helpers/workflowSecrets";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const NO_CACHE = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };
const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;

// --- A proposal changes only the rewritten set and the index, and only the rewritten records ---------------------

const TICKERS = ["AAPL", "ABBV"];
// The historical set: the fixture every proposal is checked against, never changed.
const historical = JSON.stringify(SAVED, null, 1) + "\n";
const briefsBefore = readFileSync(BRIEFS, "utf8");
type Records = Record<string, Record<string, unknown>>;
const format = (records: unknown) => JSON.stringify(records, null, 1) + "\n";
/** A complete rewritten record for `ticker`, on its historical evidence moved to another close. */
function record(ticker: string, close = "Dec 18, 2026", savedOn = "2026-12-19"): Record<string, unknown> {
  const evidence = SAVED[ticker]!.evidence.replace("Dec 11, 2026", close);
  const digest = sha(evidence);
  return { digest, savedOn, model: "Claude Sonnet 5.5", reviewedBy: "Astra 6.3", reviewDigest: sha("review " + ticker + close),
    evidence, memo: SAVED[ticker]!.memo, basis: { digest, company: ticker } };
}
/** The rewritten set after this run rewrote TICKERS, on top of `earlier`, and the index re-pinned. */
function rewritten(edit: (records: Records) => void = () => undefined, earlier: Records = {}) {
  const next: Records = {};
  for (const ticker of Object.keys(SAVED)) {
    if (TICKERS.includes(ticker)) next[ticker] = record(ticker);
    else if (earlier[ticker]) next[ticker] = structuredClone(earlier[ticker]!);
  }
  edit(next);
  const memoSet = format(next);
  const briefs = JSON.parse(briefsBefore) as Record<string, unknown>;
  for (const ticker of TICKERS) briefs[ticker] = { digest: next[ticker]!.digest, reviewDigest: next[ticker]!.reviewDigest };
  return { memoSet, briefs: JSON.stringify(briefs, null, 2) + "\n" };
}

describe("memo lane: the proposal guard", () => {
  it("names the files the memo system serves, and never the historical set", () => {
    expect(ALLOWED_PATHS).toEqual(["src/ai/saved/memos-rewritten.json", "src/data/briefs.json"]);
    expect(ALLOWED_PATHS).not.toContain(HISTORICAL_MEMOS);
    // The same files the site and memos:check read (src/workspace/memoSet.ts).
    expect([HISTORICAL_MEMOS, REWRITTEN_MEMOS]).toEqual([SET.HISTORICAL_MEMOS, SET.REWRITTEN_MEMOS]);
  });

  it("accepts the first rewrite, which adds the rewritten set, complete and re-pinned", () => {
    const { memoSet, briefs } = rewritten();
    expect(checkRewritten(historical, null, memoSet, TICKERS)).toEqual(TICKERS);
    expect(() => checkBriefs(briefsBefore, briefs, memoSet, TICKERS)).not.toThrow();
  });

  it("accepts a later rewrite that replaces an earlier one and keeps the others exactly", () => {
    const earlier: Records = { AAPL: record("AAPL", "Dec 4, 2026", "2026-12-05"), ABT: record("ABT", "Dec 4, 2026", "2026-12-05") };
    const { memoSet } = rewritten(undefined, earlier);
    expect(checkRewritten(historical, format(earlier), memoSet, TICKERS)).toEqual(TICKERS);
    expect(Object.keys(JSON.parse(memoSet))).toEqual(["AAPL", "ABBV", "ABT"]);
    // On the evidence of the earlier rewrite it replaces, not the historical memo's.
    const same = rewritten((r) => { r.AAPL = { ...earlier.AAPL!, savedOn: "2026-12-19", reviewDigest: sha("again") }; }, earlier).memoSet;
    expect(() => checkRewritten(historical, format(earlier), same, TICKERS)).toThrow(/AAPL's new memo is on the evidence of the memo it replaces/);
    // An earlier rewrite this run did not redo stays exactly as it was, and stays in the set.
    expect(() => checkRewritten(historical, format(earlier), rewritten((r) => { r.ABT!.savedOn = "2026-12-19"; }, earlier).memoSet, TICKERS))
      .toThrow(/ABT was not rewritten/);
    expect(() => checkRewritten(historical, format(earlier), rewritten((r) => { delete r.ABT; }, earlier).memoSet, TICKERS))
      .toThrow(/gains, loses or reorders/);
  });

  it.each([
    ["another issuer's record", (r: Records) => { r.ABT = record("ABT"); }, /gains, loses or reorders/],
    ["a record without its basis", (r: Records) => { delete r.AAPL!.basis; }, /does not have exactly/],
    ["evidence that does not hash to its digest", (r: Records) => { r.AAPL!.evidence += " "; }, /does not match its digest/],
    ["a basis bound to other evidence", (r: Records) => { r.AAPL!.basis = { digest: "0".repeat(64) }; }, /basis is not bound/],
    ["no reviewer", (r: Records) => { r.AAPL!.reviewedBy = ""; }, /attribution/],
    ["an issuer with no historical memo", (r: Records) => { r.ZZZZ = r.AAPL!; }, /gains, loses or reorders/],
    ["issuers out of the historical order", (r: Records) => { const a = r.AAPL!; delete r.AAPL; r.AAPL = a; }, /gains, loses or reorders/],
  ])("refuses %s", (_, edit, reason) => {
    expect(() => checkRewritten(historical, null, rewritten(edit).memoSet, TICKERS)).toThrow(reason);
  });

  it("refuses a memo on the evidence it replaces, a reformatted file, an unrewritten issuer and a base it cannot read", () => {
    const same = { AAPL: { ...SAVED.AAPL!, savedOn: "2026-12-19", reviewedBy: "Astra 6.3", basis: { digest: SAVED.AAPL!.digest } } };
    expect(() => checkRewritten(historical, null, format(same), ["AAPL"])).toThrow(/evidence of the memo it replaces/);
    expect(() => checkRewritten(historical, null, JSON.stringify(JSON.parse(rewritten().memoSet), null, 2) + "\n", TICKERS)).toThrow(/own format/);
    expect(() => checkRewritten(historical, null, rewritten().memoSet, ["AAPL"])).toThrow(/gains, loses or reorders/);
    expect(() => checkRewritten(historical, null, format({}), TICKERS)).toThrow(/gains, loses or reorders/);
    expect(() => checkRewritten(historical, format({ ZZZZ: record("AAPL") }), rewritten().memoSet, TICKERS)).toThrow(/ZZZZ has no historical memo/);
    const earlier = { AAPL: record("AAPL", "Dec 4, 2026") };
    expect(() => checkRewritten(historical, format(earlier), format(earlier), [])).toThrow(/no memo changed/);
  });

  it("refuses an index that leaves a rewritten memo unpinned or changes another entry", () => {
    const { memoSet } = rewritten();
    expect(() => checkBriefs(briefsBefore, briefsBefore, memoSet, TICKERS)).toThrow(/AAPL is not pinned to its new memo/);
    const other = JSON.parse(rewritten().briefs);
    other.ABT = { digest: "f".repeat(64), reviewDigest: "f".repeat(64) };
    expect(() => checkBriefs(briefsBefore, JSON.stringify(other, null, 2) + "\n", memoSet, TICKERS)).toThrow(/ABT's entry changed/);
    expect(() => checkBriefs(briefsBefore, rewritten().briefs, format({}), TICKERS)).toThrow(/AAPL is not in the rewritten memo set/);
  });

  it("refuses a patch that touches any other path, the historical set included, or deletes, renames or changes a mode", () => {
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nM\t${BRIEFS}`, "")).not.toThrow();
    // The first rewrite adds the rewritten set, and only it.
    expect(() => checkPaths(`A\t${REWRITTEN_MEMOS}\nM\t${BRIEFS}`, ` create mode 100644 ${REWRITTEN_MEMOS}\n`)).not.toThrow();
    expect(() => checkPaths(`A\t${REWRITTEN_MEMOS}`, ` create mode 100755 ${REWRITTEN_MEMOS}\n`)).toThrow(/mode or name/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nM\t${HISTORICAL_MEMOS}`, "")).toThrow(/memos-2026-12-11.json is outside/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nM\tsrc/ai/client.ts`, "")).toThrow(/src\/ai\/client.ts is outside/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}\nA\t${BRIEFS}`, "")).toThrow(/is added/);
    expect(() => checkPaths(`D\t${BRIEFS}\nM\t${REWRITTEN_MEMOS}`, "")).toThrow(/is deleted/);
    expect(() => checkPaths(`D\t${REWRITTEN_MEMOS}`, ` delete mode 100644 ${REWRITTEN_MEMOS}`)).toThrow(/is deleted/);
    expect(() => checkPaths(`R100\t${REWRITTEN_MEMOS}\t${BRIEFS}`, "")).toThrow(/is outside/);
    expect(() => checkPaths(`M\t${REWRITTEN_MEMOS}`, ` mode change 100644 => 100755 ${REWRITTEN_MEMOS}`)).toThrow(/mode or name/);
    expect(() => checkPaths(`M\t${BRIEFS}`, "")).toThrow(/does not change the rewritten memo set/);
    expect(() => checkPaths("", "")).toThrow(/changes nothing/);
  });

  function scratchProposal() {
    const repo = mkdtempSync(join(tmpdir(), "memo-guard-"));
    onTestFinished(() => rmSync(repo, { recursive: true, force: true }));
    const git = (...args: string[]) => {
      const out = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: { NODE_ENV: "test", PATH: process.env.PATH, HOME: repo, GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } });
      expect(out.status, out.stderr).toBe(0);
      return out.stdout;
    };
    git("init", "-q");
    for (const [path, text] of [[HISTORICAL_MEMOS, historical], [BRIEFS, briefsBefore], [".github/workflows/ci.yml", "name: CI\n"]] as const) {
      mkdirSync(join(repo, path, ".."), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git("add", "-A");
    git("commit", "-qm", "base");
    const { memoSet, briefs } = rewritten();
    writeFileSync(join(repo, REWRITTEN_MEMOS), memoSet);
    writeFileSync(join(repo, BRIEFS), briefs);
    return { repo, git, memoSet };
  }

  it.each(["success", "refused", "dispatch failure", "stopped"])(
    "checks page two, pushes the bound tree locally and settles after proposal (%s)", scenario => {
    const { repo, git, memoSet } = scratchProposal();
    const at = (path: string) => join(repo, path);
    git("init", "-q", "--bare", "remote.git");
    git("remote", "add", "origin", at("remote.git"));
    git("add", "src");
    const base = git("rev-parse", "HEAD").trim(), tree = git("write-tree").trim(), patch = git("diff", "--cached", "--binary");
    // A comparison pilot's run: its review spend split by effort, which the settle record must keep.
    const byEffort = [
      { effort: "medium", requests: 13, spent: 0.5, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0 }, unknown: { requests: 0, dollars: 0 } },
      { effort: "low", requests: 13, spent: 0.3, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0 }, unknown: { requests: 1, dollars: 0.1 } },
    ];
    const result = JSON.stringify({ decision: "publish", records: JSON.parse(memoSet), spend: { total: 1, reviews: 0.8, drafts: 0.2, byEffort },
      planted: ["advice", "comparison", "figure"].map(fault => ({ fault, code: "caught", reviewer: "reject", reviewerCaught: true })),
      memos: TICKERS.map(ticker => ({ ticker, outcome: "rewritten" })), review: { batch: "batch_77", collected: { run: "200", attempt: "1" } } });
    mkdirSync(at("proposal"));
    writeFileSync(at("proposal/result.json"), result);
    writeFileSync(at("proposal/memo.patch"), patch);
    writeFileSync(at("gh"), `#!/usr/bin/env node
const fs = require("node:fs");
const path = process.argv[3].replace("repos/Vekbat/deepvalue/", "");
if (path === "commits/main") console.log(JSON.stringify({ sha: process.env.BASE }));
else if (path.startsWith("pulls?") && path.endsWith("&page=1")) console.log(JSON.stringify(Array(100).fill({ head: { ref: "other" } })));
else if (path.startsWith("pulls?") && path.endsWith("&page=2")) console.log(JSON.stringify(process.env.OPEN ? [{ head: { ref: "memos/open" }, user: { login: "github-actions[bot]" } }] : []));
else if (path.startsWith("git/ref/heads/")) process.exit(1);
else if (path === "pulls" && !fs.existsSync("settle/settle.json")) {
  fs.writeFileSync("pull.json", fs.readFileSync(0));
  console.log(JSON.stringify({ number: 42, html_url: "https://example.invalid/pr" }));
} else if (path === "actions/workflows/ci.yml/dispatches" && fs.existsSync("settle/settle.json")) {
  fs.writeFileSync("dispatch.json", fs.readFileSync(0));
  if (process.env.SCENARIO === "dispatch failure") process.exit(1);
} else if (path === "actions/workflows/memos.yml") console.log(JSON.stringify({ state: "active" }));
else if (path === "actions/variables/DEEPVALUE_MEMO_AI") console.log(JSON.stringify({ name: "DEEPVALUE_MEMO_AI", value: "true" }));
else if (path === "actions/variables/DEEPVALUE_STOP") {
  const stopped = process.env.SCENARIO === "stopped" && fs.existsSync("run.json");
  console.log(JSON.stringify({ name: "DEEPVALUE_STOP", value: String(stopped) }));
} else if (path.startsWith("actions/workflows/ci.yml/runs?event=pull_request&head_sha=") && fs.existsSync("dispatch.json")) {
  // The pull request's own CI run, held for approval, beside a fork's held run at the same commit, which is newer.
  const head_sha = path.split("head_sha=")[1].split("&")[0], head_branch = JSON.parse(fs.readFileSync("pull.json")).head;
  const repo = { full_name: "Vekbat/deepvalue" };
  const run = { id: 77, event: "pull_request", path: ".github/workflows/ci.yml", head_sha, head_branch, repository: repo, head_repository: repo,
    pull_requests: [{ number: 42, head: { ref: head_branch, sha: head_sha }, base: { ref: "main", sha: process.env.BASE } }],
    triggering_actor: { login: "github-actions[bot]" }, actor: { login: "github-actions[bot]" }, status: "completed", conclusion: "action_required", run_attempt: 1, html_url: "https://example.invalid/runs/77" };
  fs.writeFileSync("run.json", JSON.stringify(run));
  console.log(JSON.stringify({ workflow_runs: [{ ...run, id: 78, head_repository: { full_name: "fork/deepvalue" }, actor: { login: "fork" } }, run] }));
} else if (path === "actions/runs/77") console.log(fs.readFileSync("run.json", "utf8"));
else if (path === "pulls/42") {
  const run = JSON.parse(fs.readFileSync("run.json"));
  console.log(JSON.stringify({ ...run.pull_requests[0], user: run.actor, state: "open", draft: false,
    head: { ...run.pull_requests[0].head, repo: run.repository } }));
} else if (path === "actions/runs/77/approve" && !fs.existsSync("approved.json")) {
  if (process.env.SCENARIO === "refused") { console.error("gh: Forbidden (HTTP 403)"); process.exit(1); }
  fs.writeFileSync("approved.json", fs.readFileSync(0));
}
else process.exit(2);
`, { mode: 0o700 });
    const settled = { run: 200, attempt: 1, batch: "batch_77" };
    const settle = settleName("2026-12", "400", "1", settled, 100), snapshot = "c".repeat(64);
    const propose = (open: string) => spawnSync(process.execPath, [join(process.cwd(), "scripts/memos/propose.mjs")], {
      cwd: repo, encoding: "utf8", env: { NODE_ENV: "test", PATH: repo + ":" + process.env.PATH, TMPDIR: repo, HOME: repo, GIT_CONFIG_NOSYSTEM: "1",
        GIT_ALLOW_PROTOCOL: "file", OPEN: open, GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "Vekbat/deepvalue",
        GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: "schedule", GITHUB_RUN_ID: "400", GITHUB_RUN_ATTEMPT: "1", GITHUB_SHA: base,
        DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "false", SCENARIO: scenario, GITHUB_STEP_SUMMARY: at("summary"), RUNNER_TEMP: repo, BASE: base, TREE: tree, SNAPSHOT: snapshot, PATCH: sha(patch), RESULT: sha(result),
        SETTLE: settle, GITHUB_OUTPUT: at("out") } });
    expect(propose("yes").stderr).toContain("A memo proposal is already open");
    expect(existsSync(at("settle/settle.json"))).toBe(false);
    const done = propose("");
    expect(done.status, done.stderr).toBe(scenario === "success" ? 0 : 1);
    const json = (path: string) => JSON.parse(readFileSync(at(path), "utf8"));
    const branch = "memos/2026-12-19-" + tree.slice(0, 16);
    const head = git("--git-dir=remote.git", "rev-parse", "refs/heads/" + branch).trim();
    expect(git("rev-parse", head + "^{tree}").trim()).toBe(tree);
    expect(git("rev-parse", head + "^").trim()).toBe(base);
    expect(json("pull.json")).toMatchObject({ head: branch, base: "main" });
    expect(json("dispatch.json")).toEqual({ ref: branch, inputs: { snapshot, tree } });
    expect(json("settle/settle.json")).toEqual({ name: settle, settled, cents: 100, note: "collected and proposed in https://example.invalid/pr", byEffort });
    expect(readFileSync(at("out"), "utf8")).toBe(`pr=https://example.invalid/pr\nhead=${head}\nsettle=${settle}\n`);
    // GitHub holds the pull request's own CI for approval: the bot's run at the pushed head is approved, once, and the
    // fork's held run is not.
    if (scenario === "refused" || scenario === "stopped") {
      expect(existsSync(at("approved.json"))).toBe(false);
      const message = "Memo proposal CI not started. " + (scenario === "refused" ? "GitHub refused to approve CI run" : "Publishing blocked by DEEPVALUE_STOP");
      expect(done.stdout).toContain(message);
      expect(readFileSync(at("summary"), "utf8")).toContain(message);
      return;
    }
    if (scenario === "dispatch failure") expect(done.stdout).toContain("CI dispatch failed");
    expect(json("approved.json")).toEqual({});
    expect(json("run.json")).toMatchObject({ head_sha: head, head_branch: branch });
    expect(done.stdout).toContain("Approved CI run https://example.invalid/runs/77 for " + head + " in https://example.invalid/pr.");
  }, 30_000);

  it("refuses, through git, a real patch that also touches the historical set or a workflow", () => {
    const { repo, git } = scratchProposal();
    // As run.ts patch does for the first rewrite: the new file is intended, so the diff and the patch carry it.
    git("add", "--intent-to-add", "--", REWRITTEN_MEMOS);
    expect(git("diff", "--name-status", "HEAD")).toBe(`A\t${REWRITTEN_MEMOS}\nM\t${BRIEFS}\n`);
    expect(() => checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"))).not.toThrow();
    writeFileSync(join(repo, HISTORICAL_MEMOS), historical.replace("Dec 11, 2026", "Dec 18, 2026"));
    expect(() => checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"))).toThrow(/memos-2026-12-11\.json is outside/);
    writeFileSync(join(repo, HISTORICAL_MEMOS), historical);
    writeFileSync(join(repo, ".github/workflows/ci.yml"), "name: CI\npermissions: write-all\n");
    expect(() => checkPaths(git("diff", "--name-status", "HEAD"), git("diff", "--summary", "HEAD"))).toThrow(/\.github\/workflows\/ci\.yml is outside/);
  });
});

// --- Spending -------------------------------------------------------------------------------------------------------

describe("memo lane: the spending guard", () => {
  const cfg = config();

  it("prices drafts at the in-app list price, halved for Batches, and refuses an unknown model", () => {
    expect(listPrice("claude-sonnet-5-6")).toMatchObject({ input: 2, output: 10 });
    expect(listPrice("gpt-6.3-astra")).toBeNull();
    expect(listPrice("constructor")).toBeNull();
    // 1,000 bytes in, plus the schema and framing, at $2 and 16,000 tokens out at $10 per million, halved.
    const schema = (value: unknown) => Buffer.byteLength(JSON.stringify(value)) + 1000;
    expect(cfg.drafter.overheadTokens).toBe(schema(zodOutputFormat(MemoSchema).schema));
    expect(cfg.reviewer.overheadTokens).toBe(schema(VERDICT_JSON_SCHEMA));
    expect(cfg.drafter.overheadTokens).toBeGreaterThan(1500);
    expect(draftCeiling(cfg.drafter, "x".repeat(400), "y".repeat(600))).toBeCloseTo(((1000 + cfg.drafter.overheadTokens) * 2 + 16000 * 10) / 1e6 / 2, 12);
    expect(draftCeiling({ ...cfg.drafter, price: null }, "", "")).toBe(Infinity);
    // The reviewer's reservation uses its whole 25,000-token output limit, reasoning included.
    expect(cfg.reviewer.maxOutputTokens).toBe(25_000);
    expect(reviewCeiling(cfg.reviewer, "x".repeat(400), "y".repeat(600))).toBeCloseTo(((1000 + cfg.reviewer.overheadTokens) * 4 + 25000 * 20) / 1e6, 12);
    // Sonnet 5.6 bills a cache read at $0.10 a million, 5% of its input price, not a tenth (re-review): as configured
    // and as the fallback for a price without cache multiples.
    expect(cfg.drafter.price!.cache).toEqual({ read: 0.05, write: 1.25 });
    const million = { inputTokens: 1e6, outputTokens: 1e6, cachedInputTokens: 1e6, cacheWriteTokens: 1e6 };
    expect(actualCost(cfg.drafter.price!, million, 0.5)).toBeCloseTo((2 + 10 + 0.1 + 2.5) / 2, 9);
    expect(actualCost(cfg.drafter.price!, { ...NO_CACHE, cachedInputTokens: 1e6 })).toBeCloseTo(listPrice(DRAFTER_MODEL)!.cachedInput, 9);
    expect(actualCost({ input: 2, output: 10 }, million, 0.5)).toBeCloseTo((2 + 10 + 0.1 + 2.5) / 2, 9);
  });

  it("takes the reviewer's price only for exactly its model, and caps only as plain dollar amounts", () => {
    expect(reviewerPrice("gpt-6.3-astra:8/40", "gpt-6.3-astra")).toEqual({ input: 8, output: 40, cache: { read: 0.05, write: 1.25 } });
    expect(reviewerPrice("gpt-6.3-astra:0/40", "gpt-6.3-astra")).toBeNull();
    expect(reviewerPrice("gpt-6.3:8/40", "gpt-6.3-astra")).toBeNull();
    expect(reviewerPrice(undefined, "gpt-6.3-astra")).toBeNull();
    expect(dollars(undefined, 60)).toBe(60);
    expect(dollars(" 75.50 ", 60)).toBe(75.5);
    for (const bad of ["1e9", "60 USD", "$60", "-1", "Infinity"]) expect(() => dollars(bad, 60)).toThrow();
    expect(config()).toMatchObject({ runCap: 100, monthCap: 120, maxFailureShare: 0.2, pilot: false, maxMemos: 300 });
    expect(config({ DEEPVALUE_MEMO_RUN_CAP_USD: "25", DEEPVALUE_MEMO_MONTH_CAP_USD: "80" })).toMatchObject({ runCap: 25, monthCap: 80 });
  });

  it("refuses a price below the verified rate unless the override is set, and then says so (the 4/2 repro)", () => {
    // At 4/2 the guard would admit 298 memos for $99.87 that cost about $150 at the real 4/20.
    expect(() => config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/2" }))
      .toThrow("The reviewer's Batch price gpt-6.3-astra 4/2 is below its verified rate of 4/20 dollars per million tokens. Set DEEPVALUE_MEMO_REVIEWER_PRICE to at least that, or set DEEPVALUE_MEMO_PRICE_OVERRIDE to true to use it anyway");
    expect(() => config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:3.99/40" })).toThrow(/below its verified rate/);
    expect(() => config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/2", DEEPVALUE_MEMO_PRICE_OVERRIDE: "yes" })).toThrow(/DEEPVALUE_MEMO_PRICE_OVERRIDE must be one of true, false/);
    const overridden = config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/2", DEEPVALUE_MEMO_PRICE_OVERRIDE: "true" });
    expect(overridden.reviewer.price).toMatchObject({ input: 4, output: 2 });
    expect(overridden.overrides).toEqual(["The reviewer's Batch price gpt-6.3-astra 4/2 is below its verified rate of 4/20 dollars per million tokens; used because DEEPVALUE_MEMO_PRICE_OVERRIDE is true"]);
    // At the verified rate, or above it, nothing is overridden; the drafter's list price is at its verified rate.
    expect(config().overrides).toEqual([]);
    expect(config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:8/40" }).overrides).toEqual([]);
    expect(listPrice(DRAFTER_MODEL)).toMatchObject(VERIFIED_PRICES.drafterList);
    // The verified price admits far fewer memos than the underpriced one would have.
    const stale = staleList(Object.keys(SAVED).slice(0, 300));
    const at = (cfg: ReturnType<typeof config>) => plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "floor", month: "2026-12" });
    expect(at(overridden).jobs.length).toBeGreaterThan(250);
    expect(at(config()).jobs.length).toBeLessThan(160);
  });

  it("allows the smaller of the run cap and what is left of the month, and fits items in order", () => {
    expect(allowance(60, 200, 0).dollars).toBe(60);
    expect(allowance(60, 200, 170).dollars).toBe(30);
    expect(allowance(60, 200, 230).dollars).toBe(0);
    expect(affordable([1, 1, 1], 0.5, 2.6)).toBe(2);
    expect(affordable([1], 3, 2)).toBe(0);
    expect(affordable([Infinity], 0, 100)).toBe(0);
    expect(upCents(0.101)).toBe(11);
    expect(upCents(0.1)).toBe(10);
  });

});

// --- The ledger -----------------------------------------------------------------------------------------------------

const paidJob = (attempt: number, started: string, completed: string | null = started.replace(/T\d\d/, "T23"), ran = true): LaneJob => ({
  attempt, status: completed ? "completed" : "in_progress", conclusion: completed ? "success" : null, started, completed,
  steps: [{ name: "Plan", status: "completed", conclusion: "success" },
    ...PAID_STEPS.map((name) => ({ name, status: ran ? "completed" : "completed", conclusion: ran ? "success" : "skipped" }))],
});
const lane = (id: number, attempts: LaneJob[], records: [string, "reserve" | "actual" | "unknown", number, number?][], created = attempts[0]?.started ?? "2026-12-10T01:00:00Z"): LedgerRun => ({
  id, attempts: Math.max(1, ...attempts.map((a) => a.attempt)), created, lane: attempts,
  artifacts: [...records.map(([month, kind, cents, attempt = 1]) => ledgerName(month, String(id), String(attempt), kind, cents)), `memo-result-${id}-1`],
});
const NOW = new Date("2026-12-20T12:00:00Z");

describe("memo lane: the ledger", () => {
  it("counts each attempt's actual spend, else its whole reserve, from this workflow's runs", () => {
    const runs = [
      lane(100, [paidJob(1, "2026-12-01T10:00:00Z")], [["2026-12", "reserve", 6000], ["2026-12", "actual", 1234]]),
      lane(101, [paidJob(1, "2026-12-02T10:00:00Z")], [["2026-12", "reserve", 6000]]), // stopped before recording: counts in full
      lane(102, [paidJob(1, "2026-12-03T10:00:00Z", undefined, false), paidJob(2, "2026-12-03T12:00:00Z")], [["2026-12", "reserve", 2500, 2], ["2026-12", "actual", 0, 2]]),
      lane(90, [paidJob(1, "2026-11-05T10:00:00Z")], [["2026-11", "actual", 9999]]), // November
    ];
    const ledger = readLedger(runs, "2026-12", NOW);
    expect(ledger.dollars).toBe(72.34);
    expect(ledger.entries.map((e) => [e.run, e.attempt, e.kind, e.cents])).toEqual([[100, 1, "actual", 1234], [101, 1, "reserve", 6000], [102, 2, "actual", 0]]);
    expect(readLedger([], "2026-12", NOW)).toEqual({ dollars: 0, attempts: 0, entries: [] });
    expect(readLedger(runs, "2026-11", NOW).dollars).toBe(99.99);
  });

  it("refuses a record listed under another run than the one it names, the forged zero (repro)", () => {
    // Run 200 reserved $60. A record claiming run 200 spent nothing, uploaded by another run, must not cancel it.
    const reserved = lane(200, [paidJob(1, "2026-12-05T10:00:00Z")], [["2026-12", "reserve", 6000]]);
    const forger: LedgerRun = { ...lane(201, [], [], "2026-12-06T10:00:00Z"), artifacts: [ledgerName("2026-12", "200", "1", "actual", 0)] };
    expect(() => readLedger([reserved, forger], "2026-12", NOW)).toThrow(new LedgerError("Run 201 lists a ledger record for run 200"));
    // Alone, run 200 counts its full reserve.
    expect(readLedger([reserved], "2026-12", NOW).dollars).toBe(60);
    // A record for an attempt the run never had is refused too.
    const extra = { ...reserved, artifacts: [...reserved.artifacts, ledgerName("2026-12", "200", "3", "actual", 0)] };
    expect(() => readLedger([extra], "2026-12", NOW)).toThrow(/attempt 3, which it never had/);
  });

  it("refuses a history where an attempt ran a paid step and has no record, the deleted ledger (repro)", () => {
    const deleted = lane(300, [paidJob(1, "2026-12-07T10:00:00Z")], []);
    expect(() => readLedger([deleted], "2026-12", NOW)).toThrow(new LedgerError("Run 300 attempt 1 ran a paid step and has no ledger record"));
    // A run whose paid steps were skipped, or whose lane job never ran, spent nothing and needs no record.
    expect(readLedger([lane(301, [paidJob(1, "2026-12-07T10:00:00Z", undefined, false)], [])], "2026-12", NOW).dollars).toBe(0);
    expect(readLedger([lane(302, [], [], "2026-12-07T10:00:00Z")], "2026-12", NOW).dollars).toBe(0);
    // Once that month is over, it no longer blocks the next one.
    expect(readLedger([deleted], "2027-01", new Date("2027-01-05T00:00:00Z")).dollars).toBe(0);
  });

  it("treats a lane job that ran with no step list as one that may have spent", () => {
    const job: LaneJob = { attempt: 1, status: "completed", conclusion: "failure", started: "2026-12-08T10:00:00Z", completed: "2026-12-08T11:00:00Z", steps: [] };
    expect(mayHaveSpent(job)).toBe(true);
    expect(mayHaveSpent({ ...job, conclusion: "skipped", started: null })).toBe(false);
    expect(mayHaveSpent({ ...job, steps: [{ name: "Draft (Anthropic Batches)", status: "in_progress", conclusion: null }] })).toBe(true);
    expect(mayHaveSpent({ ...job, steps: [{ name: "Review (OpenAI)", status: "queued", conclusion: null }] })).toBe(false);
  });

  it("counts a run that crosses the end of a month against both months (repro)", () => {
    const crossing = lane(400, [paidJob(1, "2026-11-30T22:00:00Z", "2026-12-01T03:00:00Z")], [["2026-11", "reserve", 6000], ["2026-11", "actual", 4321]]);
    expect(readLedger([crossing], "2026-11", NOW).dollars).toBe(43.21);
    expect(readLedger([crossing], "2026-12", NOW).entries).toEqual([{ run: 400, attempt: 1, kind: "actual", cents: 4321, months: ["2026-11", "2026-12"] }]);
    // Still running at the turn of the month: it counts in the new one too.
    const running = lane(401, [paidJob(1, "2026-11-30T23:00:00Z", null)], [["2026-11", "reserve", 6000]]);
    expect(readLedger([running], "2026-12", new Date("2026-12-01T00:30:00Z")).dollars).toBe(60);
    // 35 days back: past the previous month's first day, and far enough for a run re-run up to 30 days after it was created.
    expect(windowStart("2026-12")).toBe("2026-10-27");
    expect(windowStart("2027-01")).toBe("2026-11-27");
    expect(windowStart("2027-03")).toBe("2027-01-25");
  });

  it("keeps every attempt without a clean actual in the next month for the day it could still bill (the $100 run at 23:00 on Dec 31)", () => {
    const late = (records: [string, "reserve" | "actual" | "unknown", number][], completed = "2026-12-31T23:40:00Z") =>
      lane(700, [paidJob(1, "2026-12-31T23:00:00Z", completed)], records);
    const january = new Date("2027-01-01T06:00:00Z");
    // Only its reserve: it stopped before recording (a crash before the batch id was saved, say). All $100 counts in January too.
    expect(readLedger([late([["2026-12", "reserve", 10000]])], "2027-01", january)).toMatchObject({ dollars: 100, entries: [{ kind: "reserve", months: ["2026-12", "2027-01"] }] });
    // Its spend includes requests of unknown billing (a batch create that timed out): counted in January too, at that spend.
    expect(readLedger([late([["2026-12", "reserve", 10000], ["2026-12", "unknown", 9500]])], "2027-01", january))
      .toMatchObject({ dollars: 95, entries: [{ kind: "unknown", months: ["2026-12", "2027-01"] }] });
    // Still in January's count once the day is over: the month it may have been billed in keeps it.
    expect(readLedger([late([["2026-12", "unknown", 9500]])], "2027-01", new Date("2027-01-20T00:00:00Z")).dollars).toBe(95);
    // A clean actual ends with its job, and a run that ended more than a day before the month began is not January's.
    expect(readLedger([late([["2026-12", "reserve", 10000], ["2026-12", "actual", 9500]])], "2027-01", january).dollars).toBe(0);
    expect(readLedger([late([["2026-12", "reserve", 10000]], "2026-12-30T22:00:00Z")], "2027-01", january).dollars).toBe(0);
    // A reserve whose paid steps never started spent nothing after its job: no tail.
    expect(readLedger([lane(701, [paidJob(1, "2026-12-31T23:00:00Z", "2026-12-31T23:40:00Z", false)], [["2026-12", "reserve", 10000]])], "2027-01", january).dollars).toBe(0);
    // The name of an unknown record, and of a pending one, which names its batch.
    expect(ledgerName("2026-12", "700", "1", "unknown", 9500)).toBe("memo-ledger-2026-12-r700-a1-unknown-9500");
    expect(ledgerName("2026-12", "700", "1", "pending", 9500, "batch_x1")).toBe("memo-ledger-2026-12-r700-a1-pending-batch_x1-9500");
    expect(() => ledgerName("2026-12", "700", "1", "pending", 9500)).toThrow(LedgerError);
    expect(() => ledgerName("2026-12", "700", "1", "actual", 9500, "batch_x1")).toThrow(LedgerError);
  });

  it("finds a run created on Jan 31 and re-run on March 1, and counts the re-run in March", () => {
    const rerun = lane(950, [paidJob(1, "2027-01-31T10:00:00Z"), paidJob(2, "2027-03-01T08:00:00Z")], [["2027-01", "actual", 100, 1], ["2027-03", "actual", 2500, 2]]);
    // GitHub lists runs by their first creation date: March's query must reach back to it.
    expect(windowStart("2027-03") <= rerun.created.slice(0, 10)).toBe(true);
    expect(readLedger([rerun], "2027-03", new Date("2027-03-02T00:00:00Z"))).toMatchObject({ dollars: 25, entries: [{ run: 950, attempt: 2, kind: "actual", cents: 2500 }] });
    // And any run re-run up to 30 days after it was created, in any month.
    for (const month of ["2026-12", "2027-01", "2027-03", "2028-03"]) {
      const [year, m] = month.split("-").map(Number) as [number, number];
      const earliest = new Date(Date.UTC(year, m - 1, 1) - 31 * 86_400_000 - 31 * 3_600_000).toISOString().slice(0, 10);
      expect(windowStart(month) <= earliest, month).toBe(true);
    }
  });

  it("settles a pending batch by its id, whichever run is older (an old re-run collecting a newer run's batch)", () => {
    const newer: LedgerRun = { ...lane(900, [paidJob(1, "2026-12-10T10:00:00Z")], [["2026-12", "reserve", 10000]]), main: true };
    newer.artifacts.push(ledgerName("2026-12", "900", "1", "pending", 7300, "batch_new"));
    expect(readLedger([newer], "2026-12", NOW).dollars).toBe(73);
    // Run 850's second attempt, a re-run days later, collected run 900's batch: $12.
    const older: LedgerRun = { ...lane(850, [paidJob(1, "2026-12-05T10:00:00Z"), paidJob(2, "2026-12-12T10:00:00Z", undefined, false)], [["2026-12", "actual", 500, 1]]), main: true };
    const collected = { ...older, artifacts: [...older.artifacts, settleName("2026-12", "850", "2", { run: 900, attempt: 1, batch: "batch_new" }, 1200)] };
    expect(readLedger([newer, collected], "2026-12", NOW)).toMatchObject({ dollars: 17,
      entries: expect.arrayContaining([expect.objectContaining({ run: 900, kind: "settled", cents: 1200 }), expect.objectContaining({ run: 850, kind: "actual", cents: 500 })]) });
    // A settle for another batch, from a run not on main, or by the attempt itself never replaces the pending count.
    const otherBatch = { ...older, artifacts: [...older.artifacts, settleName("2026-12", "850", "2", { run: 900, attempt: 1, batch: "batch_old" }, 1200)] };
    expect(readLedger([newer, otherBatch], "2026-12", NOW).dollars).toBe(78);
    expect(readLedger([newer, { ...collected, main: false }], "2026-12", NOW).dollars).toBe(78);
    const itself = { ...newer, artifacts: [...newer.artifacts, settleName("2026-12", "900", "1", { run: 900, attempt: 1, batch: "batch_new" }, 1)] };
    expect(readLedger([itself], "2026-12", NOW).dollars).toBe(73);
    // An attempt cannot leave two batches pending.
    const two = { ...newer, artifacts: [...newer.artifacts, ledgerName("2026-12", "900", "1", "pending", 100, "batch_two")] };
    expect(() => readLedger([two], "2026-12", NOW)).toThrow(/left two review batches pending/);
  });

  it("leaves out only the attempt reading it, and refuses a malformed listing", () => {
    const run = lane(500, [paidJob(1, "2026-12-09T10:00:00Z"), paidJob(2, "2026-12-09T14:00:00Z", null, false)], [["2026-12", "actual", 500]]);
    expect(readLedger([run], "2026-12", NOW, { run: 500, attempt: 2 }).dollars).toBe(5);
    expect(() => readLedger([run, run], "2026-12", NOW)).toThrow(/repeats/);
    const twoMonths = { ...run, artifacts: [ledgerName("2026-12", "500", "1", "reserve", 1), ledgerName("2026-11", "500", "1", "actual", 1)] };
    expect(() => readLedger([twoMonths], "2026-12", NOW)).toThrow(/two months/);
  });
});

describe("memo lane: the paid-AI switch", () => {
  it("is off unless the memo switch is exactly true and the operator stop is not", () => {
    expect(MEMO_AI_SWITCH).toBe("DEEPVALUE_MEMO_AI");
    expect(paidAI(env({})).memos).toBe(false);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "TRUE" })).memos).toBe(false);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "1" })).memos).toBe(false);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "true" })).memos).toBe(true);
    expect(paidAI(env({ DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "true" }))).toEqual({ memos: false, reason: "DEEPVALUE_STOP is true" });
    // The weekly refresh itself never makes a paid call, whatever the memo switch says.
    expect(controls(env({ DEEPVALUE_MEMO_AI: "true" })).paidAI).toBe(false);
  });
});

// --- Status ---------------------------------------------------------------------------------------------------------

const last: LaneResult = {
  schema: 1, decision: "none", reasons: ["The reviewer approved the planted advice fault."],
  memos: [{ ticker: "ABBV", outcome: "rejected", detail: ["reviewer rejected: wrong | direction"] }, { ticker: "ACN", outcome: "deferred", detail: ["withheld"] }],
  planted: [{ fault: "advice", ticker: "KO", code: "caught", reviewer: "approve", reviewerCaught: false }],
  counts: { attempted: 2, rewritten: 0, rejected: 1, failed: 1, deferred: 1, pending: 0, dated: 4, withdrawn: 3 },
  spend: { drafts: 0.1, reviews: 0.25, total: 0.35, allowance: 60, usage: { drafts: usage(1, 1), reviews: usage(1, 1) }, unknown: { requests: 0, dollars: 0 } },
  reserved: 1.6,
  review: { mode: "batch", model: "gpt-6.3-astra", effort: "medium", batch: "batch_abc", collected: null },
  rates: { reviewed: 1, reject: 1, redraft: 0.5 },
  reasoning: { reviews: 4, total: 9000, max: 4000 },
  records: {},
};

describe("memo lane: status", () => {
  it("reports the switches, spend, memo counts, withheld issuers and notes", () => {
    const citation = { cik: "1", accession: "0000000001-26-000001", form: "8-K", filed: "2026-12-16", items: ["4.02"], classification: "restatement" };
    const text = statusReport({
      stale: { ...staleList(["AAPL"], ["ACN"]), dated: ["MSFT", "KO"], unbound: ["XYZ"] },
      register: { schema: 1, asOf: "2026-12-18", issuers: [{ ticker: "ACN", held: { asOf: "2026-12-11", price: 1, value: 1, method: "dcf", gap: 0 }, events: [{ symbol: "ACN", event: citation }] }],
        releases: [{ ticker: "KO", symbol: "KO", event: { ...citation, items: ["2.02"] } }] },
      ledger: { dollars: 0.35, attempts: 1, entries: [] },
      last, config: config({ DEEPVALUE_MEMO_AI: "false" }), keys: { anthropic: false, openai: true }, current: 497, month: "2026-12",
    });
    expect(text).toContain("Paid AI: **off** (DEEPVALUE_MEMO_AI is not set to true)");
    expect(text).toContain("Anthropic missing, OpenAI present");
    expect(text).toContain("price $4.00 in / $20.00 out per million tokens");
    expect(text).toContain("Caps: $100.00 a run, $120.00 a month.");
    expect(text).toContain("Reviews: Astra 6.3 (gpt-6.3-astra), medium effort, through OpenAI's Batch API, up to 25,000 output tokens");
    // What the pilot measures, from the last run's record.
    expect(text).toContain("Reviews: OpenAI Batch (batch_abc), gpt-6.3-astra at medium effort.");
    expect(text).toContain("Reasoning tokens: 9,000 over 4 review(s), 2,250 on average, at most 4,000.");
    expect(text).toContain("Reject rate 100% of 1 reviewed draft(s); redraft rate 50%.");
    expect(text).toContain("Actual $0.35 against $1.60 reserved for the first attempts (allowance $60.00).");
    expect(text).toContain("$0.35 this month across 1 run attempt(s)");
    expect(text).toContain("Current: 497. Dated and still shown: 2. Withdrawn: 2. Not attached because the ticker now names another issuer: 1.");
    expect(text).toContain("attempted 2, rewritten 0, rejected 1, failed 1, deferred 1");
    expect(text).toContain("advice on KO: code checks caught, reviewer approve (not caught)");
    expect(text).toContain("| ACN | 2026-12-11 | 8-K items 4.02 filed 2026-12-16 (SEC 0000000001-26-000001) |");
    expect(text).toContain("| KO | 8-K items 2.02 filed 2026-12-16 (SEC 0000000001-26-000001) |");
  });

  it("says plainly when the ledger cannot be read, the price is missing, or no run is on record", () => {
    const text = statusReport({ stale: staleList([]), register: { schema: 1, asOf: "2026-12-18", issuers: [], releases: [] },
      ledger: { error: "Run 300 attempt 1 ran a paid step and has no ledger record" }, last: null,
      config: config({ DEEPVALUE_MEMO_REVIEWER_PRICE: "astra" }), keys: null, month: "2026-12" });
    expect(text).toContain("The ledger could not be read or verified: Run 300 attempt 1 ran a paid step and has no ledger record. The lane spends nothing until it can be.");
    expect(text).toContain("**not configured**, so the lane will not call it");
    expect(text).toContain("not yet checked (no lane run is on record)");
    expect(text).toContain("None at the 2026-12-18 close.");
    expect(text).toContain("No memo lane run is on record.");
    const pilot = statusReport({ stale: staleList([]), register: { schema: 1, asOf: "2026-12-18", issuers: [], releases: [] }, ledger: { dollars: 0, attempts: 0, entries: [] },
      last: null, config: config({ DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_PILOT_COMPARE: "low" }), keys: null, month: "2026-12" });
    expect(pilot).toContain("Caps: $25.00 a run, $120.00 a month. **Pilot**: at most 25 memos a run, each also reviewed at low effort for comparison (recorded only).");
    expect(statusReport({ stale: staleList([]), register: { schema: 1, asOf: "x", issuers: [], releases: [] }, ledger: { dollars: 0, attempts: 0, entries: [] }, last: null, config: null, keys: null, month: "2026-12" }))
      .toContain("A memo lane repository variable is malformed");
  });

  it("summarises a run without breaking its table on a reviewer's text", () => {
    const text = resultSummary(last);
    expect(text).toContain("**Memo lane: nothing published.**");
    expect(text).toContain("| ABBV | rejected | reviewer rejected: wrong / direction |");
    expect(text).not.toContain("| ACN |");
  });
});

// --- The run.ts plan step with no keys: green, a clear summary, no network ----------------------------------------

describe("memo lane: the plan step with no keys", () => {
  it("exits green with a summary and makes no call", () => {
    const dir = mkdtempSync(join(tmpdir(), "memo-plan-"));
    const shims = join(dir, "bin");
    mkdirSync(shims);
    for (const cmd of ["gh", "curl", "git"]) writeFileSync(join(shims, cmd), `#!/bin/sh\ntouch "${join(dir, "attempted")}"\nexit 1\n`, { mode: 0o700 });
    writeFileSync(join(dir, "stale.json"), JSON.stringify(staleList(["AAPL", "ABBV"])));
    const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/memos/run.ts", "plan"], {
      encoding: "utf8", timeout: 120_000,
      env: { NODE_ENV: "test", PATH: `${shims}:${process.env.PATH}`, HOME: dir, MEMO_LANE_DIR: join(dir, "lane"), STALE_FILE: join(dir, "stale.json"),
        GITHUB_OUTPUT: join(dir, "output"), GITHUB_STEP_SUMMARY: join(dir, "summary"), GITHUB_REPOSITORY: "Vekbat/deepvalue",
        DEEPVALUE_MEMO_AI: "true", DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:4/20", HAS_ANTHROPIC_KEY: "false", HAS_OPENAI_KEY: "false" },
    });
    expect(out.status, out.stderr).toBe(0);
    expect(existsSync(join(dir, "attempted"))).toBe(false);
    expect(readFileSync(join(dir, "output"), "utf8")).toBe("go=false\n");
    const summary = readFileSync(join(dir, "summary"), "utf8");
    expect(summary).toContain("**Memo lane plan: no calls.**");
    expect(summary).toContain("No ANTHROPIC_API_KEY or OPENAI_API_KEY in the memo-ai environment. No calls were made.");
    expect(JSON.parse(readFileSync(join(dir, "lane", "plan.json"), "utf8"))).toMatchObject({ decision: "stop", jobs: [], keys: { anthropic: false, openai: false } });
    expect(existsSync(join(dir, "lane", "reserve.json"))).toBe(false);
  }, 120_000);

  // A malformed cap fails the run only when the lane could otherwise spend: off, or without its keys, it is idle.
  function planWith(extra: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "memo-plan-"));
    const shims = join(dir, "bin");
    mkdirSync(shims);
    for (const cmd of ["gh", "curl", "git"]) writeFileSync(join(shims, cmd), `#!/bin/sh\ntouch "${join(dir, "attempted")}"\nexit 1\n`, { mode: 0o700 });
    writeFileSync(join(dir, "stale.json"), JSON.stringify(staleList(["AAPL"])));
    const out = spawnSync(process.execPath, ["--conditions=react-server", "--import", "tsx", "scripts/memos/run.ts", "plan"], {
      encoding: "utf8", timeout: 120_000,
      env: { NODE_ENV: "test", PATH: `${shims}:${process.env.PATH}`, HOME: dir, MEMO_LANE_DIR: join(dir, "lane"), STALE_FILE: join(dir, "stale.json"),
        GITHUB_OUTPUT: join(dir, "output"), GITHUB_STEP_SUMMARY: join(dir, "summary"), GITHUB_REPOSITORY: "Vekbat/deepvalue",
        DEEPVALUE_MEMO_RUN_CAP_USD: "sixty", ...extra },
    });
    return { out, attempted: existsSync(join(dir, "attempted")), output: readFileSync(join(dir, "output"), "utf8"), summary: readFileSync(join(dir, "summary"), "utf8") };
  }

  it.each([
    ["the switch is off", { HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" }, "Paid AI is off (DEEPVALUE_MEMO_AI is not set to true)"],
    ["the stop is set", { DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" }, "Paid AI is off (DEEPVALUE_STOP is true)"],
    ["a key is missing", { DEEPVALUE_MEMO_AI: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "false" }, "A key is missing in the memo-ai environment"],
  ])("a malformed cap ends green when %s, naming the setting to fix", (_, extra, reason) => {
    const { out, attempted, output, summary } = planWith(extra);
    expect(out.status, out.stderr).toBe(0);
    expect(attempted).toBe(false);
    expect(output).toBe("go=false\n");
    expect(summary).toContain(`**Memo lane: no calls.** ${reason}. No calls were made. Fix this setting before turning the lane on: `);
    expect(summary).toContain("DEEPVALUE_MEMO_RUN_CAP_USD");
  }, 120_000);

  it("a malformed cap fails the run when the lane is on and has both keys", () => {
    const { out, attempted, output, summary } = planWith({ DEEPVALUE_MEMO_AI: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" });
    expect(out.status).toBe(1);
    expect(attempted).toBe(false);
    expect(output).toBe("go=false\n");
    expect(summary).toContain("**Memo lane: no calls.** DEEPVALUE_MEMO_RUN_CAP_USD");
  }, 120_000);

  it("a comparison pilot switch outside a pilot fails the run when the lane is on, and is named when it is idle", () => {
    const on = planWith({ DEEPVALUE_MEMO_RUN_CAP_USD: "", DEEPVALUE_MEMO_PILOT_COMPARE: "low", DEEPVALUE_MEMO_AI: "true", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" });
    expect(on.out.status).toBe(1);
    expect(on.attempted).toBe(false);
    expect(on.output).toBe("go=false\n");
    expect(on.summary).toContain("**Memo lane: no calls.** DEEPVALUE_MEMO_PILOT_COMPARE is only valid in a pilot: set DEEPVALUE_MEMO_PILOT to true, or clear it.");
    const idle = planWith({ DEEPVALUE_MEMO_RUN_CAP_USD: "", DEEPVALUE_MEMO_PILOT_COMPARE: "low", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" });
    expect(idle.out.status, idle.out.stderr).toBe(0);
    expect(idle.summary).toContain("Fix this setting before turning the lane on: DEEPVALUE_MEMO_PILOT_COMPARE is only valid in a pilot");
  }, 120_000);
});

// --- The workflow -----------------------------------------------------------------------------------------------

const workflow = readFileSync(".github/workflows/memos.yml", "utf8");
function job(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  expect(start, name).toBeGreaterThan(0);
  const rest = workflow.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}
const permissions = (block: string) => /\n {4}permissions:\n((?: {6}.+\n)+)/.exec(block)?.[1]?.trim().split("\n").map((l) => l.trim()).sort() ?? [];
function step(block: string, name: string): string {
  const start = block.indexOf(`- name: ${name}\n`);
  expect(start, name).toBeGreaterThan(0);
  const rest = block.slice(start);
  const end = rest.slice(1).search(/\n {6}- /);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

describe("memo lane: the workflow", () => {
  it("runs after a data release, weekly and by dispatch, with no default permissions", () => {
    expect(workflow).toMatch(/workflow_run:\n {4}workflows: \["Refresh S&P 500 data"\]\n {4}types: \[completed\]\n {4}branches: \[main\]/);
    expect(readFileSync(".github/workflows/refresh.yml", "utf8")).toMatch(/^name: Refresh S&P 500 data$/m);
    expect(workflow).toMatch(/\npermissions: \{\}\n/);
    expect(workflow).toContain("options: [status, rewrite]");
  });

  it("gives each job only what it needs", () => {
    expect(permissions(job("lane"))).toEqual(["actions: read", "contents: read", "pull-requests: read"]);
    expect(permissions(job("propose"))).toEqual(["actions: write", "contents: write", "pull-requests: write"]);
    expect(permissions(job("status"))).toEqual(["actions: read", "contents: read"]);
    expect(permissions(job("post-status"))).toEqual(["actions: read", "issues: write"]);
  });

  it("exposes each key only to the steps that call its service, in the one job with the environment", () => {
    expectKeysScoped(workflow, "lane", "memo-ai", { ANTHROPIC_API_KEY: ["Draft (Anthropic Batches)"],
      OPENAI_API_KEY: ["Read that batch (OpenAI, no paid call)", "Review (OpenAI)"] });
    for (const name of ["propose", "status", "post-status"]) expect(job(name)).not.toMatch(/secrets\.|environment:/);
  });

  it("reserves the allowance before the first call and records actual spend even after a failure", () => {
    const lane = job("lane");
    expect(lane.indexOf("Reserve this run's allowance")).toBeLessThan(lane.indexOf("Draft (Anthropic Batches)"));
    expect(step(lane, "Reserve this run's allowance in the ledger")).toContain("if-no-files-found: error");
    // The reserve must be listed under this run, and main and the refresh settled, before each paid step.
    const order = ["Reserve this run's allowance in the ledger", "Confirm the reserve is in the ledger", "Check main and the data refresh before drafting",
      "Draft (Anthropic Batches)", "Check main and the data refresh before reviewing", "Review (OpenAI)"];
    expect(order.map((name) => lane.indexOf("- name: " + name))).toEqual([...order.map((name) => lane.indexOf("- name: " + name))].sort((a, b) => a - b));
    expect(step(lane, "Confirm the reserve is in the ledger")).toContain("run.ts ledger confirm");
    expect(step(lane, "Draft (Anthropic Batches)")).toContain("if: steps.settled-draft.outputs.ok == 'true'");
    expect(step(lane, "Check main and the data refresh before drafting")).toContain("if: steps.confirm.outputs.confirmed == 'true'");
    expect(step(lane, "Review (OpenAI)")).toContain("if: steps.settled-review.outputs.ok == 'true'");
    // The ledger knows the paid steps by these names.
    for (const name of PAID_STEPS) expect(lane).toContain("- name: " + name + "\n");
    expect(step(lane, "Record actual spend")).toContain("always()");
  });

  it("passes the comparison pilot switch to the lane and the status, and keeps the pilot report with the run's record", () => {
    for (const name of ["lane", "status"]) expect(job(name)).toContain("      DEEPVALUE_MEMO_PILOT_COMPARE: ${{ vars.DEEPVALUE_MEMO_PILOT_COMPARE }}\n");
    const record = step(job("lane"), "Upload the lane's record for the status report");
    expect(record).toContain("${{ runner.temp }}/memo-lane/pilot-report.json");
    expect(record).toContain("${{ runner.temp }}/memo-lane/pilot-report.md");
    expect(record).toContain("if-no-files-found: ignore");
  });

  it("holds one workflow lock through proposal and settlement, independent of weekly status", () => {
    const [header, jobs] = workflow.split("\njobs:\n");
    expect(header).toContain("concurrency:\n  group: ${{ (github.event.schedule == '0 14 * * 1' || inputs.mode == 'status') && 'deepvalue-memo-status' || 'deepvalue-memo-lane' }}\n  cancel-in-progress: false");
    expect(jobs).not.toContain("concurrency:");
  });

  it("proposes from the trusted branch only, never checking out the proposal, installing packages or merging", () => {
    const propose = job("propose");
    expect(propose).toContain("needs.lane.outputs.publish == 'true'");
    expect(propose).toContain("vars.DEEPVALUE_MEMO_AI == 'true' && vars.DEEPVALUE_STOP != 'true'");
    expect(propose).not.toMatch(/npm |ref:|merge/);
    expect(propose).toContain("node scripts/memos/propose.mjs");
    const script = readFileSync("scripts/memos/propose.mjs", "utf8");
    expect(script.match(/^import .*$/gm)).toEqual([
      'import assert from "node:assert/strict";', 'import { execFileSync } from "node:child_process";', 'import { createHash } from "node:crypto";',
      'import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";', 'import { tmpdir } from "node:os";', 'import { join } from "node:path";',
      'import { setTimeout as sleep } from "node:timers/promises";', 'import { memoGuard, pullRequestCi } from "../refresh/publishControls.mjs";',
      'import { BRIEFS, HISTORICAL_MEMOS, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten } from "./allowed.mjs";',
    ]);
    // The shared approval of the pull request's own CI is plain Node too.
    expect(readFileSync("scripts/refresh/publishControls.mjs", "utf8").match(/^import .*$/gm)).toEqual(['import assert from "node:assert/strict";']);
    expect(script).not.toMatch(/\/merge|merge_method/);
    expect(readFileSync("scripts/memos/allowed.mjs", "utf8").match(/^import .*$/gm)).toEqual(['import { createHash } from "node:crypto";']);
  });

  it("refuses, before any git or network call, a result whose planted faults were not each rejected outright", () => {
    const base = "a".repeat(40);
    const planted = (over: Record<string, unknown> = {}) => [
      { fault: "figure", ticker: "KO", code: "caught", reviewer: "reject", reviewerCaught: true },
      { fault: "comparison", ticker: "PEP", code: "caught", reviewer: "reject", reviewerCaught: true },
      { fault: "advice", ticker: "MO", code: "caught", reviewer: "reject", reviewerCaught: true, ...over },
    ];
    const attempt = (plants: unknown[], extra: { event?: string; review?: unknown; settle?: string; spend?: unknown } = {}) => {
      const temp = mkdtempSync(join(tmpdir(), "memo-propose-test-"));
      mkdirSync(join(temp, "proposal"));
      const result = JSON.stringify({ decision: "publish", planted: plants, memos: [{ ticker: "AAPL", outcome: "rewritten", detail: [] }], ...(extra.spend ? { spend: extra.spend } : {}),
        review: extra.review ?? { mode: "batch", model: "gpt-6.3-astra", effort: "medium", batch: "batch_1", collected: null } });
      writeFileSync(join(temp, "proposal", "result.json"), result);
      writeFileSync(join(temp, "proposal", "memo.patch"), "not a patch\n");
      // An empty PATH apart from node: git and gh cannot run, so the refusal must come before either.
      return spawnSync(process.execPath, ["scripts/memos/propose.mjs"], { encoding: "utf8", env: {
        NODE_ENV: "test", PATH: "", GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "Vekbat/deepvalue", GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: extra.event ?? "workflow_run",
        GITHUB_RUN_ID: "400", GITHUB_RUN_ATTEMPT: "1", DEEPVALUE_MEMO_AI: "true", RUNNER_TEMP: temp, BASE: base, GITHUB_SHA: base, TREE: "b".repeat(40), SNAPSHOT: "c".repeat(64),
        PATCH: sha("not a patch\n"), RESULT: sha(result), ...(extra.settle === undefined ? {} : { SETTLE: extra.settle }) } });
    };
    // The reviewer "fixed" the advice plant into other advice: edits never count.
    const edited = attempt(planted({ reviewer: "edits", reviewerCaught: true }));
    expect(edited.status).not.toBe(0);
    expect(edited.stderr).toMatch(/A planted fault was not caught by the code checks and rejected outright by the reviewer/);
    const twice = attempt([...planted().slice(0, 2), { ...planted()[0], ticker: "MO" }]);
    expect(twice.stderr).toMatch(/did not plant exactly one fault of each type/);
    expect(attempt(planted().slice(0, 2)).stderr).toMatch(/did not plant exactly one fault of each type/);
    // With all three rejected outright it gets past the planted check, to the patch, and stops there (git is not on PATH).
    const valid = attempt(planted());
    expect(valid.status).not.toBe(0);
    expect(valid.stderr).not.toMatch(/planted/);
    expect(valid.stderr).toMatch(/ENOENT|spawnSync git/);

    // The daily collection proposes the memos of a batch it collected, with a settle naming this run and that batch.
    const collected = { mode: "batch", model: "gpt-6.3-astra", effort: "medium", batch: "batch_77", collected: { run: "200", attempt: "1" } };
    const good = settleName("2026-12", "400", "1", { run: 200, attempt: 1, batch: "batch_77" }, 1234);
    const daily = attempt(planted(), { event: "schedule", review: collected, settle: good });
    expect(daily.stderr).not.toMatch(/AssertionError/);
    expect(daily.stderr).toMatch(/ENOENT|spawnSync git/);
    // Nothing else on that schedule, and never a settle that names another run, attempt or batch, or none at all.
    expect(attempt(planted(), { event: "schedule" }).stderr).toMatch(/The daily run proposes only the memos of a review batch it collected/);
    for (const wrong of [settleName("2026-12", "401", "1", { run: 200, attempt: 1, batch: "batch_77" }, 1234), settleName("2026-12", "400", "1", { run: 199, attempt: 1, batch: "batch_77" }, 1234),
      settleName("2026-12", "400", "1", { run: 200, attempt: 1, batch: "batch_78" }, 1234), settleName("2026-12", "400", "1", { run: 200, attempt: 1, batch: null }, 1234), ""]) {
      expect(attempt(planted(), { event: "schedule", review: collected, settle: wrong }).stderr, wrong).toMatch(/The settle record does not name this run and the review batch it collected/);
    }
    expect(attempt(planted(), { settle: good }).stderr).toMatch(/A settle record for a run that collected no review batch/);

    // A comparison's spend by effort is medium and low once each, and adds up to the reviews' spend; else nothing is proposed.
    const share = (effort: unknown, spent: unknown, requests: unknown = 10) => ({ effort, requests, spent });
    const split = (...byEffort: unknown[]) => attempt(planted(), { event: "schedule", review: collected, settle: good, spend: { total: 1, reviews: 0.8, drafts: 0.2, byEffort } });
    const fine = split(share("medium", 0.5), share("low", 0.3));
    expect(fine.stderr).not.toMatch(/AssertionError/);
    expect(fine.stderr).toMatch(/ENOENT|spawnSync git/);
    for (const bad of [[share("medium", 0.8)], [share("medium", 0.5), share("medium", 0.3)], [share("high", 0.5), share("medium", 0.3)], [share("medium", 0.5), share("low", 0.3, 1.5)],
      [share("medium", 0.9), share("low", -0.1)], [share("medium", 0.5), share("low", "0.3")], [share("medium", 0.5), null]]) {
      expect(split(...bad).stderr, JSON.stringify(bad)).toMatch(/The result's spend by effort is malformed/);
    }
    expect(split(share("medium", 0.5), share("low", 0.2)).stderr).toMatch(/The result's spend by effort does not add up to its review spend/);
  });

  it("settles a collected batch only once its memos are in a pull request, or found to publish nothing", () => {
    const lane = job("lane");
    // Nothing uploads the collected batch's settle before its memos are assembled, and nothing waits for a settle first.
    expect(workflow).not.toContain("ledger settled");
    const steps = lane.slice(lane.indexOf("\n    steps:\n"));
    const assembleAt = steps.indexOf("- name: Apply edits, re-check and decide");
    const uses = [...steps.matchAll(/steps\.collect\.outputs\.settle \}\}/g)].map((m) => m.index!);
    expect(uses.length).toBeGreaterThan(0);
    for (const n of uses) expect(n).toBeGreaterThan(assembleAt);
    expect(step(lane, "Settle an unreadable batch at what its run counted")).toContain("name: ${{ steps.find.outputs.settle }}");
    const discard = step(lane, "Settle the collected batch, whose memos publish nothing");
    expect(discard).toContain("if: ${{ always() && steps.assemble.outputs.discard == 'true' && steps.collect.outputs.settle != '' }}");
    expect(step(lane, "Apply edits, re-check and decide")).toContain("steps.collect.outputs.mode == 'assemble'");
    expect(lane).toContain("settle: ${{ steps.collect.outputs.settle }}");
    // In the propose job: after the pull request exists, from the file propose.mjs writes then.
    const propose = job("propose");
    expect(propose).toContain("SETTLE: ${{ needs.lane.outputs.settle }}");
    const settle = step(propose, "Settle the collected batch, whose memos are proposed");
    expect(propose.indexOf("- name: Settle the collected batch")).toBeGreaterThan(propose.indexOf("node scripts/memos/propose.mjs"));
    expect(settle).toContain("if: ${{ always() && steps.propose.outputs.pr != '' && steps.propose.outputs.settle != '' }}");
    expect(settle).toContain("name: ${{ steps.propose.outputs.settle }}");
    // The daily collection runs the lane only with paid AI on, and the propose job does not exclude it.
    expect(job("lane")).toContain("(github.event_name == 'schedule' && github.event.schedule == '41 6 * * *' && vars.DEEPVALUE_MEMO_AI == 'true')");
    expect(propose).not.toContain("event_name");
    const script = readFileSync("scripts/memos/propose.mjs", "utf8");
    expect(script).toContain('["workflow_run", "workflow_dispatch", "schedule"].includes(env.GITHUB_EVENT_NAME)');
    expect(script.indexOf('output("settle"')).toBeGreaterThan(script.indexOf('const pr = api("pulls"'));
  });

  it("pins every action and never persists checkout credentials", () => {
    for (const uses of workflow.match(/uses: \S+/g)!) expect(uses).toMatch(/@[a-f0-9]{40}$/);
    expect(workflow.match(/uses: actions\/checkout@/g)!.length).toBe(workflow.match(/persist-credentials: false/g)!.length);
    expect(job("post-status")).not.toContain("actions/checkout");
  });
});
