// The proposal step (scripts/memos/propose.mjs) as its job runs it, on a scratch repository whose origin is a bare one
// beside it, with a fake `gh`: nothing leaves the machine. What it sent GitHub is left in the repository's folder:
// pull.json, dispatch.json, approved.json and settle/settle.json.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const GH = `#!/usr/bin/env node
const fs = require("node:fs");
const path = process.argv[3].replace("repos/Vekbat/deepvalue/", "");
if (path === "commits/main") console.log(JSON.stringify({ sha: process.env.BASE }));
else if (path.startsWith("pulls?") && path.endsWith("&page=1")) console.log(JSON.stringify(Array(100).fill({ head: { ref: "other" } })));
else if (path.startsWith("pulls?") && path.endsWith("&page=2")) console.log(JSON.stringify(process.env.OPEN ? [{ head: { ref: "memos/open" }, user: { login: "github-actions[bot]" } }] : []));
else if (path.startsWith("git/ref/heads/")) process.exit(1);
else if (path === "pulls" && !fs.existsSync("settle/settle.json")) {
  fs.writeFileSync("pull.json", fs.readFileSync(0));
  console.log(JSON.stringify({ number: 42, html_url: "https://example.invalid/pr" }));
} else if (path === "actions/workflows/ci.yml/dispatches" && (!process.env.SETTLE || fs.existsSync("settle/settle.json"))) {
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
`;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

export interface Proposal { base: string; tree: string; snapshot: string; patch: string; result: string; run?: string; event?: string; settle?: string }
/** Sets the job up in `repo` and returns it, to run as often as a test likes. `open`: an earlier proposal is still open. */
export function proposer(repo: string, { base, tree, snapshot, patch, result, run = "400", event = "workflow_dispatch", settle = "" }: Proposal) {
  const at = (path: string) => join(repo, path);
  mkdirSync(at("proposal"), { recursive: true });
  writeFileSync(at("proposal/result.json"), result);
  writeFileSync(at("proposal/memo.patch"), patch);
  writeFileSync(at("gh"), GH, { mode: 0o700 });
  return ({ open = "", scenario = "success" } = {}) => spawnSync(process.execPath, [join(process.cwd(), "scripts/memos/propose.mjs")], {
    cwd: repo, encoding: "utf8", env: { NODE_ENV: "test", PATH: repo + ":" + process.env.PATH, TMPDIR: repo, HOME: repo, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file", OPEN: open, SCENARIO: scenario,
      GITHUB_ACTIONS: "true", GITHUB_REPOSITORY: "Vekbat/deepvalue", GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: event, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: "1", GITHUB_SHA: base,
      DEEPVALUE_MEMO_AI: "true", DEEPVALUE_STOP: "false", GITHUB_STEP_SUMMARY: at("summary"), GITHUB_OUTPUT: at("out"), RUNNER_TEMP: repo,
      BASE: base, TREE: tree, SNAPSHOT: snapshot, PATCH: sha(patch), RESULT: sha(result), SETTLE: settle } });
}
