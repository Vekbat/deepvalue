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
  let denied = false;
  for (const [name, expected] of [["DEEPVALUE_PUBLISH", "true"], ["DEEPVALUE_STOP", "false"]]) {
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
    notify("Live repository variable polling requires Variables read permission. Using job-start values for denied reads. Disable the weekly workflow to stop this run.");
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
