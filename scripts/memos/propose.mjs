// =============================================================================
// MEMO LANE: THE PROPOSAL (the only step with write access)
// Runs from the trusted default branch in .github/workflows/memos.yml, job
// `propose`, with contents, pull-requests and actions write and no API key. It
// never checks out the proposal, installs packages or runs application code:
// plain Node, importing only ./allowed.mjs and ../refresh/publishControls.mjs
// (Node built-ins only). It re-checks the lane's patch from scratch, commits
// the exact checked tree on the base as the bot, pushes a memos/ branch, opens a
// pull request, dispatches CI against the bound snapshot and tree, and approves
// the pull request's own CI run, which GitHub holds for approval and which alone
// counts toward main's required check. It never merges: the owner reviews and
// merges.
// When the lane collected a review batch an earlier run left running (after a
// release, by dispatch, or on the daily schedule, which only collects), the
// settle record that replaces that run's count is written here, once the pull
// request with its memos exists: never before the memos are safely proposed.
// =============================================================================

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { memoGuard, pullRequestCi } from "../refresh/publishControls.mjs";
import { BRIEFS, HISTORICAL_MEMOS, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten } from "./allowed.mjs";

const env = process.env;
const repo = "Vekbat/deepvalue";
const BOT = "github-actions[bot]";

assert(env.GITHUB_ACTIONS === "true" && env.GITHUB_REPOSITORY === repo && env.GITHUB_REF === "refs/heads/main", "Runs only on the default branch of " + repo);
assert(["workflow_run", "workflow_dispatch", "schedule"].includes(env.GITHUB_EVENT_NAME), "Runs only after a data release, by dispatch or on the daily collection");
assert(env.DEEPVALUE_STOP !== "true", "Stopped by DEEPVALUE_STOP");
assert(env.DEEPVALUE_MEMO_AI === "true", "DEEPVALUE_MEMO_AI is not set to true");
const { BASE: base, TREE: tree, SNAPSHOT: snapshot, PATCH: patchSha, RESULT: resultSha, GITHUB_SHA: sha } = env;
for (const value of [base, tree]) assert.match(value ?? "", /^[a-f0-9]{40}$/);
for (const value of [snapshot, patchSha, resultSha]) assert.match(value ?? "", /^[a-f0-9]{64}$/);
assert.equal(base, sha, "The lane ran on another base than this job's checkout");

const home = join(env.RUNNER_TEMP ?? tmpdir(), "proposal");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const git = (...args) => execFileSync("git", args, { encoding: "utf8", timeout: 120_000, maxBuffer: 64e6 }).trim();
const api = (path, body, method = "POST") => {
  const args = ["api", "repos/" + repo + "/" + path];
  if (body) args.push("--method", method, "--input", "-");
  const out = execFileSync("gh", args, { encoding: "utf8", stdio: "pipe", input: body ? JSON.stringify(body) : undefined, maxBuffer: 12e6, timeout: 45_000 });
  return out.trim() ? JSON.parse(out) : null;
};
const note = (text) => { console.log(text); if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n\n"); };
const output = (key, value) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, key + "=" + value + "\n"); };
const money = (dollars) => "$" + Number(dollars).toFixed(2);

// 1. The artifacts are the ones the lane checked and bound by hash.
const patchFile = join(home, "memo.patch"), resultFile = join(home, "result.json");
assert.equal(hash(readFileSync(patchFile)), patchSha, "The patch is not the one the lane checked");
assert.equal(hash(readFileSync(resultFile)), resultSha, "The result is not the one the lane wrote");
const result = JSON.parse(readFileSync(resultFile, "utf8"));
assert.equal(result.decision, "publish", "The lane did not decide to publish");
const faults = result.planted.map((p) => p.fault).sort();
assert.deepEqual(faults, ["advice", "comparison", "figure"], "The run did not plant exactly one fault of each type");
assert(result.planted.every((p) => p.code === "caught" && p.reviewer === "reject" && p.reviewerCaught === true),
  "A planted fault was not caught by the code checks and rejected outright by the reviewer");
const rewritten = result.memos.filter((m) => m.outcome === "rewritten").map((m) => m.ticker);
assert(rewritten.length > 0 && rewritten.every((t) => /^[A-Z][A-Z0-9.-]{0,9}$/.test(t)), "No rewritten memo");

// The review batch this run collected, if it did: the settle record must name this run and attempt, and the earlier
// run, attempt and batch the result says it collected. The daily schedule only collects, so it proposes nothing else.
const collected = result.review?.collected ?? null;
const SETTLE = /^memo-ledger-(\d{4}-\d{2})-r(\d+)-a(\d+)-settle-r(\d+)-a(\d+)-(batch_[A-Za-z0-9]+)-(\d+)$/;
const settle = SETTLE.exec(env.SETTLE ?? "");
if (env.GITHUB_EVENT_NAME === "schedule") assert(collected, "The daily run proposes only the memos of a review batch it collected");
if (collected) {
  assert(settle && settle[2] === env.GITHUB_RUN_ID && settle[3] === env.GITHUB_RUN_ATTEMPT && settle[4] === collected.run && settle[5] === collected.attempt &&
    settle[6] === result.review.batch, "The settle record does not name this run and the review batch it collected");
} else {
  assert.equal(env.SETTLE ?? "", "", "A settle record for a run that collected no review batch");
}
// A comparison pilot's review spend by effort, from the bound result: carried into the settle record, as the lane's
// own settle carries it when the memos publish nothing. Medium (which decides) and low (compared) once each, and
// together exactly the reviews' spend.
const byEffort = result.spend?.byEffort;
if (byEffort !== undefined) {
  assert(Array.isArray(byEffort) && byEffort.length === 2 && byEffort.map((e) => e?.effort).sort().join() === "low,medium" &&
    byEffort.every((e) => Number.isSafeInteger(e.requests) && e.requests >= 0 && Number.isFinite(e.spent) && e.spent >= 0),
    "The result's spend by effort is malformed");
  assert(Math.abs(byEffort.reduce((sum, e) => sum + e.spent, 0) - Number(result.spend.reviews)) < 1e-6, "The result's spend by effort does not add up to its review spend");
}

// 2. The patch on the base gives exactly the bound tree, in a throwaway index.
const index = join(mkdtempSync(join(tmpdir(), "memo-propose-")), "index");
const indexed = (...args) => execFileSync("git", args, { encoding: "utf8", env: { ...env, GIT_INDEX_FILE: index } }).trim();
indexed("read-tree", base);
indexed("apply", "--cached", "--whitespace=nowarn", patchFile);
assert.equal(indexed("write-tree"), tree, "The patch does not give the bound tree");

// 3. The tree changes only the rewritten memo set and the index, and in them only the rewritten records. The
// historical set is the base's, unchanged.
checkPaths(git("diff", "--name-status", base, tree), git("diff", "--summary", base, tree));
const at = (rev, path) => execFileSync("git", ["cat-file", "blob", rev + ":" + path], { encoding: "utf8", maxBuffer: 64e6 });
const has = (rev, path) => { try { execFileSync("git", ["cat-file", "-e", rev + ":" + path], { stdio: "ignore" }); return true; } catch { return false; } };
const rewrittenSet = at(tree, REWRITTEN_MEMOS);
checkRewritten(at(base, HISTORICAL_MEMOS), has(base, REWRITTEN_MEMOS) ? at(base, REWRITTEN_MEMOS) : null, rewrittenSet, rewritten);
checkBriefs(at(base, BRIEFS), at(tree, BRIEFS), rewrittenSet, rewritten);
const savedOn = [...new Set(rewritten.map((t) => JSON.parse(rewrittenSet)[t].savedOn))];
assert.equal(savedOn.length, 1, "The rewritten memos carry more than one date");

// 4. Nothing has moved, and no earlier proposal is open.
const guard = () => {
  assert.equal(api("commits/main").sha, base, "Main has changed since the lane ran; the next release reruns it");
  for (let page = 1; ; page++) {
    const pulls = api("pulls?state=open&base=main&per_page=100&page=" + page);
    const open = pulls.filter((p) => p.head.ref.startsWith("memos/") && p.user.login === BOT);
    assert.equal(open.length, 0, "A memo proposal is already open: " + open.map((p) => p.html_url).join(", "));
    if (pulls.length < 100) break;
  }
};
guard();

// 5. The bot's commit of the exact tree on the base, pushed to a fresh branch. No credentials persist.
const branch = "memos/" + savedOn[0] + "-" + tree.slice(0, 16);
const exists = (() => { try { api("git/ref/heads/" + branch); return true; } catch { return false; } })();
assert(!exists, "Branch " + branch + " already exists");
const title = `Rewrite ${rewritten.length} withdrawn memo${rewritten.length === 1 ? "" : "s"} (${savedOn[0]})`;
const head = git("-c", "user.name=" + BOT, "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
  "commit-tree", tree, "-p", base, "-m", title + "\n\nMemo lane run " + (env.GITHUB_RUN_ID ?? "") + ". Snapshot " + snapshot + ".");
guard();
git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", "push", "origin", head + ":refs/heads/" + branch);

// 6. The pull request, for the owner to review and merge, and the required CI on the bound tree.
const run = `https://github.com/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
const planted = result.planted.map((p) => `${p.fault}: code ${p.code}, reviewer ${p.reviewer}`).join("; ");
const body = [
  `Memo lane run ${run}. Memos only: ${REWRITTEN_MEMOS} and ${BRIEFS}; ${HISTORICAL_MEMOS} is unchanged.`,
  `Rewritten from the current evidence, drafted by ${result.records[rewritten[0]].model} and reviewed by ${result.records[rewritten[0]].reviewedBy}: ${rewritten.join(", ")}.`,
  `Planted faults, all rejected: ${planted}.`,
  `Not rewritten: ${result.memos.filter((m) => m.outcome !== "rewritten").map((m) => `${m.ticker} (${m.outcome})`).join(", ") || "none"}.`,
  `Spend from the APIs' usage: ${money(result.spend.total)} (drafts ${money(result.spend.drafts)}, reviews ${money(result.spend.reviews)}).`,
  `Snapshot ${snapshot}. Tree ${tree}. Patch SHA-256 ${patchSha}.`,
  "Nothing merges automatically. Review the memos and merge once CI passes.",
].join("\n\n");
const pr = api("pulls", { head: branch, base: "main", title, body });
output("pr", pr.html_url);
output("head", head);
// The collected batch's memos are now safely proposed: its settle record, for the next step to upload, even if the
// CI dispatch below fails.
if (collected) {
  const folder = join(env.RUNNER_TEMP ?? tmpdir(), "settle");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "settle.json"), JSON.stringify({ name: settle[0], settled: { run: Number(collected.run), attempt: Number(collected.attempt), batch: settle[6] },
    cents: Number(settle[7]), note: `collected and proposed in ${pr.html_url}`, ...(byEffort ? { byEffort } : {}) }, null, 2) + "\n");
  output("settle", settle[0]);
}
// Dispatch first so the bound-tree check is requested before the eligible PR check starts. A dispatch
// failure still fails the job, but cannot strand the PR run or prevent settlement of the collected batch.
let reportedFallback = false;
const controls = () => memoGuard(env, api, message => {
  if (!reportedFallback) note(message);
  reportedFallback = true;
});
controls();
let dispatchError;
try {
  api("actions/workflows/ci.yml/dispatches", { ref: branch, inputs: { snapshot, tree } });
  note(`Memo proposal ${pr.html_url} (${rewritten.length} memo(s)). CI dispatched on ${branch} for tree ${tree}.`);
} catch (error) {
  dispatchError = error;
  note(`Memo proposal ${pr.html_url} CI dispatch failed. Verify CI for snapshot ${snapshot} and tree ${tree} before merging.`);
}

// 7. The dispatched check never counts toward main's required check for a pull request.
try {
  await pullRequestCi({ sha: head, ref: branch, base, pr, wait: false, api, controls, sleep, note,
    recovery: "The proposal stays open. Verify its base, head and checks before merging." });
} catch (error) {
  note("Memo proposal CI not started. " + error.message);
  throw error;
}
if (dispatchError) throw dispatchError;
