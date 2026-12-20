// `publish.mjs merge` end to end, as the publish job runs it, against a scripted GitHub (a fake `gh` on PATH) and a
// scripted production status (a preloaded fetch). It covers the Dec 20 stop (run 50630870640): the bot's pull request
// stays blocked while GitHub holds its pull_request CI run, and the publisher now approves exactly that run. The clean
// path, a refused approval and every check around the pinned merge are run through the real script.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const roots: string[] = [];
afterAll(() => { for (const root of roots) rmSync(root, { recursive: true, force: true }); });
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const HEAD = "b894d8b267e58661f4b83bd4714e9fc804d2be22", MERGED = "f77819a6d16e42caa54cc51c9d060d6807a3fd15";
const TREE = "7ab6bf62af49982e" + "0".repeat(24), SESSION = "2026-12-24", TARGET_FRIDAY = "2026-12-25";
const BRANCH = "codex/market-" + SESSION + "-" + TREE.slice(0, 16);
const PR = "https://github.com/Vekbat/deepvalue/pull/49", RUN = 50634182417;
const SNAPSHOT = "1".repeat(64), PRIOR = "2".repeat(64), KEY = "terminal-key-2026-12-18";

// The fake gh: answers each REST path the merge reads or writes, keeps its state in ./state and logs every call.
const GH = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const e = process.env, args = process.argv.slice(2);
const path = args[1].replace("repos/Vekbat/deepvalue/", ""), at = args.indexOf("--method"), method = at < 0 ? "GET" : args[at + 1];
const body = args.includes("--input") ? JSON.parse(fs.readFileSync(0, "utf8")) : undefined;
fs.appendFileSync("state/calls.log", method + " " + path + "\n");
const has = (f) => fs.existsSync("state/" + f), out = (v) => console.log(JSON.stringify(v));
const repo = { full_name: "Vekbat/deepvalue" }, bot = { login: "github-actions[bot]" };
const approved = has("approved"), passed = approved || e.SCENARIO === "clean";
const prRun = { id: ${RUN}, event: "pull_request", path: ".github/workflows/ci.yml", head_sha: e.HEAD_SHA, head_branch: "${BRANCH}",
  pull_requests: [{ number: 49, base: { ref: "main", sha: e.GITHUB_SHA }, head: { ref: "${BRANCH}", sha: e.HEAD_SHA } }],
  triggering_actor: bot, repository: repo, head_repository: repo, actor: bot, html_url: "https://github.com/Vekbat/deepvalue/actions/runs/${RUN}",
  ...(approved ? { run_attempt: 2, status: "completed", conclusion: "success" } : { run_attempt: 1, status: "completed", conclusion: "action_required" }) };
const forkRun = { ...prRun, id: ${RUN} + 1, head_repository: { full_name: "someone/deepvalue" }, actor: { login: "someone" },
  run_attempt: 1, status: "completed", conclusion: "action_required" };
const check = (id, sha) => ({ id, name: "check", app: { id: 15368 }, head_sha: sha, status: "completed", conclusion: "success" });
const pr = { number: 49, html_url: "${PR}", state: "open", draft: false, user: bot,
  head: { sha: e.HEAD_SHA, ref: "${BRANCH}", repo }, base: { sha: e.GITHUB_SHA, ref: "main" } };
if (path === "actions/workflows/refresh.yml") out({ state: "active" });
else if (path === "actions/variables/DEEPVALUE_PUBLISH") out({ name: "DEEPVALUE_PUBLISH", value: "true" });
else if (path === "actions/variables/DEEPVALUE_STOP") out({ name: "DEEPVALUE_STOP", value: "false" });
else if (path === "commits/main") out({ sha: has("merged") ? "${MERGED}" : e.GITHUB_SHA });
else if (path === "rules/branches/main") out([{ type: "required_status_checks", parameters: { strict_required_status_checks_policy: true,
  required_status_checks: [{ context: "check", integration_id: 15368 }, { context: "Vercel", integration_id: 8329 }] } }]);
else if (path === "git/commits/" + e.HEAD_SHA) out({ sha: e.HEAD_SHA, tree: { sha: e.TREE }, parents: [{ sha: e.GITHUB_SHA }] });
else if (path === "git/commits/${MERGED}") out({ sha: "${MERGED}", tree: { sha: e.TREE }, parents: [{ sha: e.GITHUB_SHA }, { sha: e.HEAD_SHA }] });
else if (path === "git/matching-refs/heads/${BRANCH}") out([{ ref: "refs/heads/${BRANCH}", object: { sha: e.HEAD_SHA } }]);
else if (path === "pulls?state=all&base=main&head=Vekbat:${BRANCH}") out(has("pr.json") ? [pr] : []);
else if (path === "pulls" && method === "POST") { fs.writeFileSync("state/pr.json", JSON.stringify(body)); out(pr); }
else if (path === "pulls/49") out({ ...pr, mergeable: true, mergeable_state: passed ? "clean" : "blocked" });
else if (path === "commits/" + e.HEAD_SHA + "/check-runs?check_name=check&filter=all&per_page=100") {
  // The dispatched run's check, and the pull request run's once it ran: GitHub counts only the latter for the PR.
  const runs = [check(156233926318, e.HEAD_SHA), ...(passed ? [check(156243757277, e.HEAD_SHA)] : [])];
  out({ total_count: runs.length, check_runs: runs });
} else if (path === "commits/${MERGED}/check-runs?check_name=check&filter=all&per_page=100") out({ total_count: 1, check_runs: [check(156250000000, "${MERGED}")] });
else if (/^commits\/[a-f0-9]{40}\/statuses$/.test(path)) out([{ context: "Vercel", state: "success", creator: { login: "vercel[bot]" } }]);
else if (path === "actions/workflows/ci.yml/runs?event=pull_request&head_sha=" + e.HEAD_SHA + "&actor=github-actions%5Bbot%5D&branch=" + encodeURIComponent("${BRANCH}") + "&per_page=100&page=1") out({ workflow_runs: [forkRun, prRun] });
else if (path === "actions/runs/${RUN}") out(prRun);
else if (path === "actions/runs/${RUN}/approve" && method === "POST") {
  if (e.SCENARIO === "refuse") { console.error("gh: Resource not accessible by integration (HTTP 403)"); process.exit(1); }
  fs.writeFileSync("state/approved", "");
} else if (path === "pulls/49/merge" && method === "PUT" && passed) {
  fs.writeFileSync("state/merged", JSON.stringify(body));
  out({ merged: true, sha: "${MERGED}" });
} else if (path === "actions/workflows/ci.yml/runs?event=workflow_dispatch&head_sha=${MERGED}&per_page=20" || path === "actions/runs/50637576825") {
  const main = { id: 50637576825, head_sha: "${MERGED}", head_branch: "main", actor: bot, status: "completed", conclusion: "success",
    html_url: "https://github.com/Vekbat/deepvalue/actions/runs/50637576825" };
  out(path.startsWith("actions/runs/") ? main : { workflow_runs: [main] });
} else { console.error("unexpected " + method + " " + path); process.exit(2); }
`;

// Production: the prior release until the merge, then the merged revision with this snapshot.
const FETCH = `import { existsSync } from "node:fs";
const e = process.env;
globalThis.fetch = async (url) => {
  if (url !== "https://deepvalue-app.vercel.app/api/market-status") throw Error("unexpected fetch " + url);
  const live = existsSync("state/merged") ? { id: e.SNAPSHOT, revision: "${MERGED}", date: e.SESSION, key: e.KEY, status: "current" }
    : { id: e.PRIOR, revision: e.GITHUB_SHA, date: "2026-12-11", key: "old", status: "current" };
  return { ok: true, json: async () => live };
};
`;

function merge(scenario: "clean" | "held" | "refuse") {
  const root = mkdtempSync(join(tmpdir(), "dv-publish-merge-"));
  roots.push(root);
  const put = (path: string, text: string, mode = 0o600) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text, { mode });
  };
  const git = (...args: string[]) => execGit(root, args);
  git("init", "-q");
  git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "--allow-empty", "-m", "main");
  const base = git("rev-parse", "HEAD");
  mkdirSync(join(root, "state"));
  put("bin/gh", GH, 0o700);
  put("fetch.mjs", FETCH);
  const evidence = JSON.stringify({ register: JSON.parse(readFileSync("tests/fixtures/registers/eleven.json", "utf8")) });
  put("temp/proposal/evidence.json", evidence);
  put("temp/ready.json", JSON.stringify({ decision: { decision: "ready", reasons: [] }, base, head: HEAD, tree: TREE,
    snapshot: SNAPSHOT, evidence: sha256(evidence), ci: 50632384690 }));
  put("temp/summary.md", "");
  put("temp/output", "");
  const result = spawnSync(process.execPath, ["--import", join(root, "fetch.mjs"), join(process.cwd(), "scripts/refresh/publish.mjs"), "merge"], {
    cwd: root, encoding: "utf8", timeout: 60_000, env: {
      NODE_ENV: "test", PATH: join(root, "bin") + ":" + dirname(process.execPath) + ":" + process.env.PATH, HOME: root, TMPDIR: root,
      GIT_CONFIG_NOSYSTEM: "1", SCENARIO: scenario, GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "Vekbat/deepvalue",
      GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: "schedule", GITHUB_SHA: base, GITHUB_RUN_ID: "50630870640",
      RUNNER_TEMP: join(root, "temp"), GITHUB_STEP_SUMMARY: join(root, "temp/summary.md"), GITHUB_OUTPUT: join(root, "temp/output"),
      SNAPSHOT, PRIOR, SESSION, TARGET_FRIDAY, KEY, TREE, HEAD_SHA: HEAD, PATCH: "3".repeat(64), EVIDENCE: sha256(evidence), ALLOW: "true", STOP: "false",
    } });
  const read = (path: string) => existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "";
  return { result, base, calls: read("state/calls.log").trim().split("\n"), summary: read("temp/summary.md"),
    output: read("temp/output"), merged: read("state/merged"), pr: read("state/pr.json") };
}
function execGit(cwd: string, args: string[]) {
  const out = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", HOME: cwd } });
  if (out.status !== 0) throw Error(out.stderr);
  return out.stdout.trim();
}

describe("publish.mjs merge, end to end against a scripted GitHub", () => {
  it("still merges a proposal that is already clean, without listing or approving any run", () => {
    const { result, calls, merged, output, pr } = merge("clean");
    expect(result.status, result.stderr + result.stdout).toBe(0);
    expect(calls.filter(c => /actions\/workflows\/ci\.yml\/runs\?event=pull_request|\/approve$/.test(c))).toEqual([]);
    expect(JSON.parse(pr)).toMatchObject({ head: BRANCH, base: "main", title: "Refresh DeepValue for " + SESSION });
    // Pinned to the tested head, as a merge commit whose parents and tree the script then checks.
    expect(JSON.parse(merged)).toEqual({ sha: HEAD, merge_method: "merge" });
    expect(calls).toContain("GET git/commits/" + MERGED);
    expect(output).toBe("merged=" + MERGED + "\n");
  }, 30_000);

  it("approves the bot's held pull_request run, not the fork's, waits for its check, then merges pinned", () => {
    const { result, calls, merged, output, summary } = merge("held");
    expect(result.status, result.stderr + result.stdout).toBe(0);
    expect(calls.filter(c => c.endsWith("/approve"))).toEqual(["POST actions/runs/" + RUN + "/approve"]);
    // The run is read by id, and the operator controls checked, right before the approval.
    const at = calls.indexOf("POST actions/runs/" + RUN + "/approve");
    expect(calls.slice(at - 5, at)).toEqual(["GET actions/runs/" + RUN, "GET actions/workflows/refresh.yml",
      "GET actions/variables/DEEPVALUE_PUBLISH", "GET actions/variables/DEEPVALUE_STOP", "GET pulls/49"]);
    // No merge before the pull request's own check passed and GitHub called it clean.
    expect(calls.indexOf("PUT pulls/49/merge")).toBeGreaterThan(at);
    expect(summary).toContain("Approved CI run https://github.com/Vekbat/deepvalue/actions/runs/" + RUN + " for " + HEAD + " in " + PR + ".");
    expect(JSON.parse(merged)).toEqual({ sha: HEAD, merge_method: "merge" });
    expect(output).toBe("merged=" + MERGED + "\n");
  }, 30_000);

  it("stops at once when GitHub refuses the approval, telling the operator what to approve and how to finish", () => {
    const { result, calls, merged, output, summary, base } = merge("refuse");
    expect(result.status).not.toBe(0);
    expect(calls.filter(c => c.endsWith("/approve"))).toHaveLength(1);
    expect(calls.slice(-2)).toEqual(["POST actions/runs/" + RUN + "/approve", "GET actions/runs/" + RUN]);
    expect(merged).toBe("");
    expect(output).toBe("");
    expect(summary).toContain("Merge stopped. GitHub refused to approve CI run https://github.com/Vekbat/deepvalue/actions/runs/" + RUN +
      " (gh: Resource not accessible by integration (HTTP 403)). Approve it in " + PR + " (Approve workflows to run).");
    expect(summary).toContain("Verify the intended open bot PR " + PR + " still targets main at " + base + " from " + BRANCH + " at " + HEAD);
    expect(summary).toContain("required pull_request check and Vercel both pass");
    expect(summary).toContain("gh api -X PUT repos/Vekbat/deepvalue/pulls/49/merge -f sha=" + HEAD + " -f merge_method=merge");
    expect(summary).toContain("DEEPVALUE_PUBLISH=true and DEEPVALUE_STOP=false");
    expect(summary).toContain("friday=2026-12-25, session 2026-12-24");
  }, 30_000);
});
