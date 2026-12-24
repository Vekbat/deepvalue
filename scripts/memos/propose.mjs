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
import { againWords, BRIEFS, clearedBy, clearedIn, closeCall, HISTORICAL_MEMOS, REWRITTEN_MEMOS, checkBriefs, checkPaths, checkRewritten, plain } from "./allowed.mjs";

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
assert(!("probe" in result), "A probe's memos are never proposed");
// What holds a whole run (docs/memos.md, "What stops a run"), worked out here again from what the run saved. One company's
// problem is not among it: its memo is not in the patch.
assert(Array.isArray(result.held) && result.held.length === 0, "The run is held");
assert.deepEqual((result.codeFaults ?? []).map((f) => f.fault).sort(), ["advice", "comparison", "figure"], "The run did not try exactly code's own three test faults");
assert(result.codeFaults.every((f) => f.caught === true), "The code checks let through one of their own test faults");
const obvious = (result.faults ?? []).filter((f) => f.kind === "obvious"), missed = obvious.filter((f) => ![true, null].includes(f.caught) || f.reviewed !== true);
assert.equal(obvious.length, 3, "The run did not ask the reviewer about exactly three obvious test faults");
assert(missed.length < 2, "The reviewer missed, or did not review, two or more obvious test faults");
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
// A memo held for a person to read is never in the patch, and one a person has cleared is the very text they read:
// `checkRewritten` binds that text to the clearing in the record, and this binds the record to the clearing in the result.
const reading = result.reading ?? [], cleared = result.reproposed ? clearedIn(result.reproposed).filter(([t]) => rewritten.includes(t)) : [];
for (const { ticker } of reading) assert(!rewritten.includes(ticker), `${ticker} is held for a person to read, and is in the patch`);
for (const ticker of rewritten) assert.deepEqual(JSON.parse(rewrittenSet)[ticker].slots.cleared, Object.fromEntries(cleared)[ticker], `${ticker}'s record and the run's result do not agree on who cleared it`);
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

// 5. What the pull request says. Made before anything is pushed, and a long list is cut short, so no run's memos are lost
// to what became of the others.
const run = `https://github.com/${repo}/actions/runs/${env.GITHUB_RUN_ID}`;
const list = (items) => {
  let size = 0;
  const shown = items.filter((x) => (size += x.length + 3) <= 9_000), left = items.length - shown.length;
  return [...shown.map((x) => "- " + x), ...(left ? [`- and ${left} more, in the run's summary`] : [])].join("\n");
};
const of = (outcome) => result.memos.filter((m) => m.outcome === outcome);
const cut = (text, most) => { const t = plain(text); return t.length > most ? t.slice(0, most) + " (cut short: the run's summary has it in full)" : t; };
const about = (heading, items) => (items.length ? [heading + "\n\n" + list(items)] : []);
// Every one of them, never cut short: nobody has judged these, so whoever merges has to.
const unread = result.faults.filter((f) => f.caught === null).sort((a, b) => Number(b.kind === "obvious") - Number(a.kind === "obvious")), score = result.history?.score?.last;
const again = result.reproposed;
/** A held memo's report, each line of it as harmless as the rest of this text. */
const reports = reading.map((r) => r.report.split("\n").map(plain).join("\n"));
/** With each held memo in full, or, where that is too long, with where to read them. */
const say = (whole) => [
  `**Accepted ${rewritten.length}, held for reading ${reading.length}, failed ${of("failed").length}, rejected ${of("rejected").length}.** Memo lane run ${run}. Memos only: ${REWRITTEN_MEMOS} and ${BRIEFS}; ${HISTORICAL_MEMOS} is unchanged.`,
  ...(unread.length ? [`**Before merging, read these ${unread.length} reviewer test fault(s) by hand.** Code cannot tell whether the reviewer caught them, so they count as neither. Where it did not, treat it as a miss: two missed obvious ones mean closing this.\n\n` +
    unread.map((f) => `- ${plain(f.id)} on ${plain(f.ticker)} (${f.kind}: ${cut(f.about, 200)}). The reviewer ${cut(f.how, 900)}`).join("\n")] : []),
  ...(again ? [`These are the memos of run ${Number(again.run)}, proposed again ${againWords(Object.keys(again.excluded).map(plain), cleared.map(([t]) => t))}. This run made no API call.`] : []),
  ...(reading.length ? [`**Held for a person to read, and not in this pull request: ${reading.map((r) => plain(r.ticker)).join(", ")}.** Each was changed after it was written. They passed every check, but no check can tell whether a change turned a claim round, so a person decides. ` +
    (whole ? "Each one's edits and whole text are at the end of this. " : `Each one's edits and whole text are too long for this page: read them at ${run}, or in held-memos.md in that run's artifact memo-result-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}. `) +
    `To publish those you accept, merge or close this, then run the memo lane with mode "clear", run ${env.GITHUB_RUN_ID} and their tickers: no API call. The others stay as they are and come first in the next run.`] : []),
  `Rewritten from the current evidence, drafted by ${result.records[rewritten[0]].model} and reviewed by ${result.records[rewritten[0]].reviewedBy}: ${rewritten.join(", ")}.`,
  `Reviewer test faults: ${result.faults.filter((f) => f.caught === true).length} of ${result.faults.length} caught, ${result.faults.filter((f) => f.caught === false).length} missed or not reviewed, ${unread.length} to be read by hand.${score ? ` Last full score: ${Number(score.caught)} of ${Number(score.of)} caught, ${Number(score.missed)} missed, ${Number(score.unread)} to be read by hand. ${closeCall(score)}`.trimEnd() : ""}`,
  ...(score?.alarm ? ["**Reviewer alarm: read every memo here by hand before merging.**"] : []),
  ...about("Missed or not reviewed:", result.faults.filter((f) => f.caught === false).map((f) => `${plain(f.id)} on ${plain(f.ticker)} (${f.kind}: ${cut(f.about, 200)}): ${cut(f.how, 400)}`)),
  ...about("What code itself changed in these memos, which no reviewer asked for:", of("rewritten").flatMap((m) => (m.changes ?? []).map((x) => `${m.ticker}: ${cut(x, 400)}`))),
  ...about("Not rewritten. Each comes first in the next run:", [...of("failed"), ...of("rejected")].map((m) => `${plain(m.ticker)} (${m.outcome}): ${cut(m.detail.join("; "), 400)}`)),
  ...about("Held before, and in this pull request because a person read them:", cleared.map(([t, c]) => `${t}: ${clearedBy(c)}`)),
  ...about("Left out by hand:", of("excluded").map((m) => `${plain(m.ticker)}: ${cut(m.detail.at(-1) ?? "", 300)}`)),
  ...about("Notes:", (result.notes ?? []).map((x) => cut(x, 400))),
  `Not attempted: ${of("deferred").length}. Spend from the APIs' usage${again ? `, all of it run ${Number(again.planned.run)}'s` : ""}: ${money(result.spend.total)} (drafts ${money(result.spend.drafts)}, reviews ${money(result.spend.reviews)}).`,
  `Snapshot ${snapshot}. Tree ${tree}. Patch SHA-256 ${patchSha}.`,
  `Nothing merges automatically. Review the memos and merge once CI passes. To leave one out, close this and run the memo lane with mode "exclude" and run ${env.GITHUB_RUN_ID}: the rest are proposed again with no API call.`,
  ...(whole ? reports : []),
].join("\n\n");
const body = say(say(true).length < 60_000);
assert(body.length < 65_000, "The pull request's text is too long");

// 6. The bot's commit of the exact tree on the base, pushed to a fresh branch. No credentials persist.
const branch = "memos/" + savedOn[0] + "-" + tree.slice(0, 16);
const exists = (() => { try { api("git/ref/heads/" + branch); return true; } catch { return false; } })();
assert(!exists, "Branch " + branch + " already exists");
const title = `Rewrite ${rewritten.length} withdrawn memo${rewritten.length === 1 ? "" : "s"} (${savedOn[0]})`;
const head = git("-c", "user.name=" + BOT, "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
  "commit-tree", tree, "-p", base, "-m", title + "\n\nMemo lane run " + (env.GITHUB_RUN_ID ?? "") + ". Snapshot " + snapshot + ".");
guard();
git("-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", "push", "origin", head + ":refs/heads/" + branch);

// 7. The pull request, for the owner to review and merge, and the required CI on the bound tree.
const pr = api("pulls", { head: branch, base: "main", title, body });
output("pr", pr.html_url);
output("head", head);
// The collected batch's memos are now safely proposed: its settle record, for the next step to upload, even if the
// CI dispatch below fails.
if (collected) {
  const folder = join(env.RUNNER_TEMP ?? tmpdir(), "settle");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "settle.json"), JSON.stringify({ name: settle[0], settled: { run: Number(collected.run), attempt: Number(collected.attempt), batch: settle[6] },
    cents: Number(settle[7]), note: `collected and proposed in ${pr.html_url}` }, null, 2) + "\n");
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

// 8. The dispatched check never counts toward main's required check for a pull request.
try {
  await pullRequestCi({ sha: head, ref: branch, base, pr, wait: false, api, controls, sleep, note,
    recovery: "The proposal stays open. Verify its base, head and checks before merging." });
} catch (error) {
  note("Memo proposal CI not started. " + error.message);
  throw error;
}
if (dispatchError) throw dispatchError;
