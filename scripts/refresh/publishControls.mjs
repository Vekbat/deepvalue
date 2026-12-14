import assert from "node:assert/strict";

// The vars context was resolved before the job started. Never use it as a
// fallback for a denied, missing or malformed live read.
export function operatorGuard(env, api) {
  assert(env.ALLOW === "true" && env.STOP === "false", "Publishing disabled");
  for (const [name, expected] of [["DEEPVALUE_PUBLISH", "true"], ["DEEPVALUE_STOP", "false"]]) {
    const variable = api("actions/variables/" + name);
    assert(variable?.name === name && variable.value === expected, "Publishing blocked by " + name);
  }
}

export function latestCheck(runs, sha) {
  const matches = runs.filter(c => c.name === "check" && c.app?.id === 15368 && c.head_sha === sha);
  assert(matches.every(c => Number.isSafeInteger(c.id) && c.id > 0), "Invalid check run");
  return matches.sort((a,b) => b.id - a.id)[0];
}
