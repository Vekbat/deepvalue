import assert from "node:assert/strict";

// gh exits with code 1 for many API failures. Only an explicit access denial
// on a variables read permits fallback. Quota failures can also return 403.
function deniedVariableRead(error) {
  const detail = [error?.message, error?.stderr, error?.stdout].join(" ");
  if (/rate[ -]?limit|abuse detection|retry-after|quota/i.test(detail)) return false;
  return error?.status === 403 ||
    (error?.status === 1 && /\(HTTP 403\)/i.test(error.stderr) &&
      /resource not accessible|permission denied|insufficient permissions|forbidden|must have .* access/i.test(detail));
}

export function operatorGuard(env, api, notify = console.warn) {
  assert(env.ALLOW === "true" && env.STOP === "false", "Publishing disabled");
  assert.equal(api("actions/workflows/refresh.yml")?.state, "active", "Weekly workflow suspended");
  liveVariables("DEEPVALUE_PUBLISH", "weekly", api, notify);
}

export function memoGuard(env, api, notify = console.warn) {
  assert(env.DEEPVALUE_MEMO_AI === "true" && env.DEEPVALUE_STOP === "false", "Memo approval disabled");
  assert.equal(api("actions/workflows/memos.yml")?.state, "active", "Memo workflow suspended");
  liveVariables("DEEPVALUE_MEMO_AI", "memo", api, notify);
}

function liveVariables(enable, workflow, api, notify) {
  let denied = false;
  for (const [name, expected] of [[enable, "true"], ["DEEPVALUE_STOP", "false"]]) {
    let variable;
    try {
      variable = api("actions/variables/" + name);
    } catch (error) {
      if (!deniedVariableRead(error)) throw error;
      denied = true;
      continue; // The other control may still be readable.
    }
    assert(variable?.name === name && variable.value === expected, "Publishing blocked by " + name);
  }
  if (denied) {
    notify("Live repository variable polling requires Variables read permission. Using job-start values for denied reads. Disable the " + workflow + " workflow to stop this run.");
  }
}

export function latestCheck(runs, sha) {
  const matches = runs.filter(c => c.name === "check" && c.app?.id === 15368 && c.head_sha === sha);
  assert(matches.every(c => Number.isSafeInteger(c.id) && c.id > 0), "Invalid check run");
  return matches.sort((a,b) => b.id - a.id)[0];
}

// The required CI for one commit: a ci.yml run that github-actions[bot] dispatched on `ref` and that ran at `sha`.
// A passing or pending run is reused. With none, or only one an earlier attempt saw fail or time out, it dispatches
// one. If the run it waits on fails or times out, it notes that run and dispatches once more for the same commit, so a
// single flaky check costs one CI run rather than the next scheduled attempt. A cancelled run, whether this job or an
// earlier attempt saw it, and any other conclusion are final. Before every dispatch and poll it rereads the operator
// controls, a dispatch needs `ref` still at `sha`, and the run it returns ran at exactly `sha` on `ref`.
// Each run is watched for at most CI_RUN_MINUTES (ci.yml's check job stops at 40 minutes; the rest is queueing), so one
// call takes at most two dispatches and two watches: the publish job's timeout in refresh.yml is sized on that.
export const CI_RETRIES = 1, CI_RUN_MINUTES = 45;
const RETRYABLE = ["failure", "timed_out"];
export async function requiredCi({ ref, sha, inputs, api, controls, sleep, note, retries = CI_RETRIES, now = Date.now }) {
  assert.match(sha, /^[a-f0-9]{40}$/);
  const path = "actions/workflows/ci.yml";
  // Assume the relevant bot dispatch is among the 20 most recent dispatches for this exact commit.
  const runs = () => api(path + "/runs?event=workflow_dispatch&head_sha=" + sha + "&per_page=20").workflow_runs
    .filter(r => r.head_branch === ref && r.head_sha === sha && r.actor?.login === "github-actions[bot]");
  async function dispatch() {
    const known = new Set(runs().map(r => r.id));
    controls();
    assert.equal(api("git/ref/heads/" + ref)?.object?.sha, sha, ref + " no longer points at " + sha);
    api(path + "/dispatches", { ref, inputs });
    for (let n = 0; n < 20; n++) {
      await sleep(6000);
      controls();
      const run = runs().find(r => !known.has(r.id));
      if (run) return run;
    }
    assert.fail("Missing CI run");
  }
  const final = run => assert.fail("Required CI " + run.conclusion + " in " + run.html_url);
  let run = runs()[0];
  if (run?.status === "completed" && run.conclusion !== "success") {
    if (!RETRYABLE.includes(run.conclusion)) final(run);
    note("Required CI " + run.conclusion + " in " + run.html_url + " at an earlier attempt. Dispatching it for " + sha + ".");
    run = await dispatch();
  } else if (!run) run = await dispatch();
  for (let retried = 0; ; retried++) {
    note("Checking " + sha + " in " + run.html_url);
    const deadline = now() + CI_RUN_MINUTES * 60000;
    let result;
    for (;;) {
      controls();
      const current = api("actions/runs/" + run.id);
      assert(current.id === run.id && current.head_sha === sha && current.head_branch === ref);
      if (current.status === "completed") {
        result = current;
        break;
      }
      assert(now() < deadline, "CI deadline exceeded");
      await sleep(20000);
    }
    if (result.conclusion === "success") return result;
    if (retried >= retries || !RETRYABLE.includes(result.conclusion)) final(result);
    note("Required CI " + result.conclusion + " in " + result.html_url + ". Dispatching it once more for " + sha + ".");
    run = await dispatch();
  }
}

// The pull request's own CI. A workflow_dispatch run's checks never count toward a ruleset's required checks for a pull
// request; only a run of an eligible event such as pull_request does (GitHub, "Troubleshooting required status checks").
// Since June 2026 GitHub creates the pull_request runs of a pull request that github-actions[bot] opened or updated in an
// approval-required state, conclusion action_required with no jobs, until a user with write access, or a token with
// Actions write, approves them. So the bot's proposal stays blocked until its held ci.yml run is approved and passes.
// See docs/market-refresh.md, "Publication and recovery".
export const REPO = "Vekbat/deepvalue", BOT = "github-actions[bot]", CI_WORKFLOW = ".github/workflows/ci.yml";
export const RUN_APPEARS_MINUTES = 2;

// The only run either publisher approves or accepts: ci.yml in this repository, for a pull_request event, from this
// repository's branch `ref` at exactly `sha`, started by github-actions[bot]. A fork's run, another workflow's, another
// commit's or a person's is never one.
export function botPullRequestRun(run, sha, ref) {
  return Number.isSafeInteger(run?.id) && run.id > 0 && run.event === "pull_request" && run.path === CI_WORKFLOW &&
    run.head_sha === sha && run.head_branch === ref && run.repository?.full_name === REPO &&
    run.head_repository?.full_name === REPO && run.actor?.login === BOT;
}

const reason = error => String(error?.stderr || error?.message || error).trim().split("\n")[0].slice(0, 200);

// Match the association GitHub attaches to the run, then independently check the live PR before writing.
function matchesProposal(pr, number, base, sha, ref) {
  return pr?.number === number && pr.base?.ref === "main" && pr.base.sha === base &&
    pr.head?.ref === ref && pr.head.sha === sha;
}

const held = run => run.status === "completed" && run.conclusion === "action_required";

// Discover once. Poll by ID thereafter, so stale listings, pagination changes or a second run cannot redirect
// the approval or the wait. Approval can start a later attempt, which we can watch but never approve again.
export async function pullRequestCi({ sha, ref, base, pr, recovery, api, controls, sleep, note, wait = true, now = Date.now }) {
  for (const hash of [sha, base]) assert.match(hash, /^[a-f0-9]{40}$/);
  const { number, html_url: pull } = pr;
  assert(Number.isSafeInteger(number) && number > 0);
  const stop = message => assert.fail(message + " " + recovery);
  const matches = candidate => matchesProposal(candidate, number, base, sha, ref);
  const associated = run => Array.isArray(run.pull_requests) && run.pull_requests.some(matches);
  const query = new URLSearchParams({ event: "pull_request", head_sha: sha, actor: BOT, branch: ref, per_page: "100" });
  const window = RUN_APPEARS_MINUTES * 60000, findBy = now() + window;
  let unlinked;
  function discover() {
    const candidates = [];
    for (let page = 1; ; page++) {
      const result = api("actions/workflows/ci.yml/runs?" + query + "&page=" + page);
      for (const run of result.workflow_runs) {
        if (!botPullRequestRun(run, sha, ref)) continue;
        if (associated(run)) candidates.push(run);
        else unlinked = run;
      }
      if (result.workflow_runs.length < 100 || page * 100 === result.total_count) break;
      if (page === 10 || now() >= findBy) stop("Incomplete CI run history for " + pull + ". Inspect its checks.");
    }
    return candidates.sort((a, b) => b.id - a.id)[0];
  }
  let selected;
  while (!selected) {
    controls();
    selected = discover();
    if (selected) break;
    if (now() >= findBy) {
      if (unlinked) stop("Cannot confirm the CI run association with " + pull + " at " + sha +
        ". Inspect the PR and its checks before approving anything.");
      stop("GitHub started no pull_request CI run of ci.yml for " + sha + " in " + pull +
        " within " + RUN_APPEARS_MINUTES + " minutes. Close and reopen the pull request to start one.");
    }
    await sleep(6000);
  }
  const deadline = now() + CI_RUN_MINUTES * 60000;
  const checkTime = () => {
    if (now() >= deadline) stop("CI deadline exceeded in " + selected.html_url + ".");
  };
  const path = "actions/runs/" + selected.id;
  function read() {
    let run;
    try {
      run = api(path);
    } catch (error) {
      stop("Cannot read selected CI run " + selected.html_url + " for " + pull + " (" + reason(error) + ").");
    }
    if (!botPullRequestRun(run, sha, ref) || run.id !== selected.id)
      stop("Refusing to approve run " + selected.id + ": it is not the bot's ci.yml pull_request run at " + sha + " on " + ref);
    if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1)
      stop("Invalid CI attempt for " + selected.html_url + ".");
    return run;
  }
  let approvedAt, missingSince;
  let run = read();
  if (run.run_attempt !== selected.run_attempt) stop("CI attempt changed before verification in " + selected.html_url + ".");
  for (;;) {
    checkTime();
    if (!associated(run)) {
      missingSince ??= now();
      if (now() - missingSince >= window) stop("Cannot confirm the association of " + selected.html_url + " with " + pull +
        ". Inspect the PR and its checks before approving anything.");
    } else if (held(run)) {
      if (run.run_attempt !== selected.run_attempt || run.triggering_actor?.login !== BOT ||
          (held(selected) && selected.triggering_actor?.login !== BOT))
        stop("Refusing an unexpected held attempt or triggering actor in " + run.html_url + ".");
      if (approvedAt === undefined) {
        controls();
        const current = api("pulls/" + number);
        if (!matches(current) || current.state !== "open" || current.draft !== false ||
            current.head.repo?.full_name !== REPO || current.user?.login !== BOT)
          stop("Proposal changed or closed. Refusing to approve CI for " + pull + ".");
        checkTime();
        try {
          api(path + "/approve", {});
        } catch (error) {
          // A human may have approved while the controls and proposal were being checked.
          run = read();
          if (!associated(run) || run.run_attempt !== selected.run_attempt || held(run) ||
              !["queued", "in_progress", "completed"].includes(run.status))
            stop("GitHub refused to approve CI run " + selected.html_url + " (" + reason(error) + "). Approve it in " + pull +
              " (Approve workflows to run).");
          approvedAt = now();
          continue;
        }
        approvedAt = now();
        note("Approved CI run " + run.html_url + " for " + sha + " in " + pull + ".");
        if (!wait) return run;
      } else if (now() - approvedAt >= window) {
        stop("GitHub accepted the approval of " + run.html_url + " but has not started it. Approve it in " + pull +
          " (Approve workflows to run).");
      }
    } else if (run.status === "completed") {
      if (run.conclusion === "success") return run;
      stop("Required CI " + run.conclusion + " in " + run.html_url + ". Re-run it from " + pull +
        ", approving it there if GitHub holds it again.");
    } else if (!wait) return run;
    await sleep(held(run) || !associated(run) ? 6000 : 20000);
    checkTime();
    controls();
    run = read();
  }
}

// Waits until GitHub calls the bot's proposal mergeable. `clean` rereads the pull request, asserts it is still the
// proposal and reports mergeable_state "clean" with the required checks passed at its head. A pull request already clean
// goes ahead at once; otherwise its own CI (pullRequestCi) must pass first, and GitHub then has ten minutes to agree.
export async function awaitMergeable({ clean, ...ci }) {
  ci.controls();
  if (clean()) return;
  await pullRequestCi(ci);
  for (let n = 0; n < 40; n++) {
    ci.controls();
    if (clean()) return;
    await ci.sleep(15000);
  }
  assert.fail("Required checks, preview or merge permissions unavailable. " + ci.recovery);
}
