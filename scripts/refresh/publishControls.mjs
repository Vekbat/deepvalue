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
