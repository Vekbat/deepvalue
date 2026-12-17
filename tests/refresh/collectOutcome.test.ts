// The weekly collect job's outcome step (.github/workflows/refresh.yml), run as the runner runs it: bash with the
// step's environment. A dry run (DEEPVALUE_PUBLISH not true, DEEPVALUE_STOP not true) whose candidate was staged and
// uploaded ends green with "Dry run complete" and never sets release, the publish job's only route. DEEPVALUE_STOP=true
// is a full stop: red with "Stopped by DEEPVALUE_STOP" whatever the status, no candidate uploaded and no public receipt.
// Every other outcome behaves as before dry runs existed.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const workflow = readFileSync(".github/workflows/refresh.yml", "utf8");
const collect = workflow.split("\n  collect:")[1].split("\n  publish:")[0];
const publish = workflow.split("\n  publish:")[1].split("\n  receipt:")[0];
const receipt = workflow.split("\n  receipt:")[1];
const upload = collect.split("      - name: Upload normalized candidate and evidence\n")[1].split("\n      - ")[0];
const step = collect.split("      - name: Check collection outcome\n")[1];
const script = step.split("        run: |\n")[1].split("\n").map(line => line.slice(10)).join("\n");

/** The step's env expressions, evaluated as GitHub does: string comparison ignores case. */
const controls = (published: string, stop: string) => {
  const is = (value: string) => value.toLowerCase() === "true";
  return { STOPPED: String(is(stop)), ENABLED: String(is(published) && !is(stop)), DRY_RUN: String(!is(published) && !is(stop)) };
};
type Run = { publish?: string; stop?: string; reason?: string; state?: string; tree?: string; staged?: string; uploaded?: string };
function outcome({ publish = "false", stop = "false", reason = "due", state = "collected", tree = "a".repeat(40),
  staged = "success", uploaded }: Run, overrides: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "collect-outcome-"));
  try {
    const summary = join(dir, "summary"), output = join(dir, "output");
    writeFileSync(summary, "");
    writeFileSync(output, "");
    // The upload step runs only with a staged tree and no stop (its `if`); a skipped step's outcome is "skipped".
    uploaded ??= tree && staged === "success" && stop.toLowerCase() !== "true" ? "success" : "skipped";
    const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary, GITHUB_OUTPUT: output, REASON: reason, STATE: state,
      TREE: tree, STAGED: staged, UPLOADED: uploaded, ATTEMPT: "1", ...controls(publish, stop), ...overrides };
    let status = 0;
    try {
      execFileSync("bash", ["-e", "-c", script], { env, stdio: "pipe" });
    } catch (error) {
      status = (error as { status: number }).status;
    }
    return { status, summary: readFileSync(summary, "utf8"), output: readFileSync(output, "utf8") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("binds the simulation to the workflow's own controls and gates", () => {
  expect(step).toContain("ENABLED: ${{ vars.DEEPVALUE_PUBLISH == 'true' && vars.DEEPVALUE_STOP != 'true' }}");
  expect(step).toContain("DRY_RUN: ${{ vars.DEEPVALUE_PUBLISH != 'true' && vars.DEEPVALUE_STOP != 'true' }}");
  expect(step).toContain("STOPPED: ${{ vars.DEEPVALUE_STOP == 'true' }}");
  expect(step).toContain("STAGED: ${{ steps.stage.outcome }}");
  expect(step).toContain("UPLOADED: ${{ steps.upload.outcome }}");
  expect(step).toMatch(/^ {8}id: outcome\n {8}if: always\(\)\n/);
  // The candidate is uploaded for a release and a dry run, never under a stop, with both files or not at all.
  expect(upload).toContain("id: upload\n        if: steps.stage.outputs.tree != '' && vars.DEEPVALUE_STOP != 'true'\n");
  expect(upload).toContain("name: proposal-${{ github.run_attempt }}");
  expect(upload).toContain("${{ runner.temp }}/data.patch\n            ${{ runner.temp }}/evidence.json");
  expect(upload).toContain("if-no-files-found: error");
  // The publish job runs only on the outcome's release flag, on top of every condition it had before.
  expect(collect).toContain("      release: ${{ steps.outcome.outputs.release }}\n");
  expect(publish).toContain("    if: needs.collect.result == 'success' && needs.collect.outputs.release == 'true' && " +
    "(needs.collect.outputs.state == 'collected' || needs.collect.outputs.state == 'resume') && " +
    "needs.collect.outputs.tree != '' && github.ref == 'refs/heads/main'\n");
  expect(publish).toContain("ALLOW: ${{ vars.DEEPVALUE_PUBLISH || 'false' }}\n      STOP: ${{ vars.DEEPVALUE_STOP }}");
  // The public receipt needs a green collect job, which a stop never leaves, and checks the stop itself as well.
  expect(receipt).toMatch(/^\n {4}needs: \[collect, publish\]\n {4}if: always\(\) && vars\.DEEPVALUE_STOP != 'true' && needs\.collect\.result == 'success' && /);
});

it("ends a dry run green with its candidate and no release", () => {
  for (const publish of ["false", "", "False", "no"]) {
    const run = outcome({ publish });
    expect([run.status, run.output], publish).toEqual([0, ""]);
    expect(run.summary, publish).toBe("Dry run complete. Publishing is off (DEEPVALUE_PUBLISH), so nothing was proposed or merged. " +
      "The candidate tree " + "a".repeat(40) + " is in artifact proposal-1 (data.patch, evidence.json, filing-reads.json, filing-documents.json).\n");
  }
});

it("keeps every other outcome as before", () => {
  const failed = { status: 1, summary: "No release. Check collection, reconciliation and publication controls.\n", output: "" };
  // Publishing on: release, and only then.
  expect(outcome({ publish: "true" })).toEqual({ status: 0, summary: "", output: "release=true\n" });
  expect(outcome({ publish: "TRUE" }).output).toBe("release=true\n");
  // A dry run that did not stage a candidate (an SEC or valuation hold, an error) or did not upload it stays red.
  expect(outcome({ tree: "", staged: "skipped" })).toEqual(failed);
  expect(outcome({ staged: "failure" })).toEqual(failed);
  expect(outcome({ uploaded: "failure" })).toEqual(failed);
  expect(outcome({ tree: "", staged: "failure", publish: "true" })).toEqual(failed);
  // Nothing new to publish, either way.
  for (const publish of ["true", "false"]) {
    expect(outcome({ publish, reason: "duplicate", state: "", tree: "", staged: "skipped" }))
      .toEqual({ status: 0, summary: "No new session to publish (duplicate ).\n", output: "" });
    expect(outcome({ publish, state: "current", tree: "", staged: "skipped" }))
      .toEqual({ status: 0, summary: "No new session to publish (due current).\n", output: "" });
  }
  // An interrupted bot merge resumes only with publishing on.
  expect(outcome({ publish: "true", state: "resume", tree: "", staged: "skipped" }).output).toBe("release=true\n");
  expect(outcome({ state: "resume", tree: "", staged: "skipped" })).toEqual(failed);
});

it("stops every status under DEEPVALUE_STOP, red, with no upload, release or receipt", () => {
  // Every reason the plan gives and every state collection leaves, with publishing on or off: a stop wins over all of them,
  // including the green outcomes (nothing new, a current session, a dry run) and an interrupted merge's resume.
  const reasons = ["due", "manual", "duplicate", "active", "held"];
  const states: Run[] = [{ state: "collected" }, { state: "collected", tree: "", staged: "failure" }, { state: "current", tree: "", staged: "skipped" },
    { state: "resume", tree: "", staged: "skipped" }, { state: "", tree: "", staged: "skipped" }];
  for (const publish of ["true", "false", ""]) for (const stop of ["true", "True", "TRUE"]) for (const reason of reasons) for (const run of states) {
    const result = outcome({ publish, stop, reason, ...run });
    expect(result, [publish, stop, reason, run.state].join(" ")).toEqual({ status: 1, output: "",
      summary: "Stopped by DEEPVALUE_STOP (" + reason + " " + run.state + "). Nothing was uploaded, proposed, merged or checked publicly.\n" });
  }
  // The step reads anything but "false" as a stop, so a missing value stops a release too.
  for (const STOPPED of ["", "null"]) expect(outcome({ publish: "true" }, { STOPPED }).status, STOPPED).toBe(1);
});
