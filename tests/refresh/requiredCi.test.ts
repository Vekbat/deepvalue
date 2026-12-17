import { describe, expect, it } from "vitest";
import { CI_RUN_MINUTES, requiredCi } from "../../scripts/refresh/publishControls.mjs";

const sha = "a".repeat(40);
const ref = "codex/market-2026-12-18-0123456789abcdef";
const workflow = "actions/workflows/ci.yml";
type Run = { id: number; status: string; conclusion: string | null; head_sha: string; head_branch: string;
  actor: { login: string }; html_url: string; polls: number };

// A repository whose ci.yml runs finish with the scripted conclusions, one per dispatch. A dispatched run appears after
// one listing and completes after two polls ("never" stays in progress). Every call is logged so the tests can check what
// ran between dispatches, and the clock moves only when the publisher sleeps.
function repository(conclusions: string[], existing: Partial<Run>[] = []) {
  let next = 900;
  const log: string[] = [];
  const state = { tip: sha, stop: false, runs: [] as Run[], pending: [] as Run[], polled: (() => {}) as (run: Run) => void };
  const run = (r: Partial<Run>): Run => ({ id: ++next, status: "completed", conclusion: "failure", head_sha: sha,
    head_branch: ref, actor: { login: "github-actions[bot]" }, html_url: "", polls: 0, ...r });
  for (const r of existing) state.runs.unshift(run(r));
  state.runs.forEach(r => (r.html_url = "https://github.com/Vekbat/deepvalue/actions/runs/" + r.id));
  const api = (path: string, body?: { ref: string; inputs: unknown }) => {
    log.push(body ? "dispatch" : path.split("?")[0]);
    if (path === workflow + "/dispatches") {
      expect(body).toEqual({ ref, inputs: { snapshot: "s", tree: "t" } });
      const conclusion = conclusions.shift();
      if (!conclusion) throw Error("unexpected dispatch");
      const queued = run({ status: "queued", conclusion, head_sha: state.tip });
      queued.html_url = "https://github.com/Vekbat/deepvalue/actions/runs/" + queued.id;
      state.pending.push(queued);
      return null;
    }
    if (path.startsWith(workflow + "/runs?")) {
      const listed = { workflow_runs: [...state.runs] };
      state.runs.unshift(...state.pending.splice(0));
      return listed;
    }
    if (path === "git/ref/heads/" + ref) return { object: { sha: state.tip } };
    const id = Number(path.match(/^actions\/runs\/(\d+)$/)?.[1]);
    const found = state.runs.find(r => r.id === id);
    if (!found) throw Error("unknown path " + path);
    const final = found.conclusion;
    if (found.status !== "completed" && final !== "never" && ++found.polls > 2) found.status = "completed";
    const reply = { ...found, conclusion: found.status === "completed" ? final : null };
    state.polled(found);
    return reply;
  };
  const controls = () => {
    log.push("controls");
    if (state.stop) throw Error("Publishing blocked by DEEPVALUE_STOP");
  };
  const notes: string[] = [];
  const clock = { ms: 0 };
  const ci = (extra: object = {}) => requiredCi({ ref, sha, inputs: { snapshot: "s", tree: "t" }, api, controls,
    sleep: async (ms: number) => { clock.ms += ms; }, now: () => clock.ms, note: (s: string) => notes.push(s), ...extra });
  return { ci, log, notes, state, clock };
}
const dispatches = (log: string[]) => log.filter(x => x === "dispatch").length;

describe("required CI in the publish job", () => {
  it("dispatches once and returns the passing run at the exact commit", async () => {
    const { ci, log, notes } = repository(["success"]);
    const result = await ci();
    expect(result).toMatchObject({ id: 901, head_sha: sha, head_branch: ref, conclusion: "success" });
    expect(dispatches(log)).toBe(1);
    expect(notes).toEqual(["Checking " + sha + " in https://github.com/Vekbat/deepvalue/actions/runs/901"]);
  });

  it("re-dispatches once after a failure, notes the failed run and returns the new passing run", async () => {
    const { ci, log, notes } = repository(["failure", "success"]);
    const result = await ci();
    expect(result).toMatchObject({ id: 902, head_sha: sha, conclusion: "success" });
    expect(dispatches(log)).toBe(2);
    expect(notes[1]).toBe("Required CI failure in https://github.com/Vekbat/deepvalue/actions/runs/901. " +
      "Dispatching it once more for " + sha + ".");
    // The operator controls and the branch tip are read again right before the second dispatch.
    const second = log.lastIndexOf("dispatch");
    expect(log.slice(second - 2, second)).toEqual(["controls", "git/ref/heads/" + ref]);
  });

  it("retries a timed-out run too, but fails after the second failure", async () => {
    expect((await repository(["timed_out", "success"]).ci()).id).toBe(902);
    const twice = repository(["failure", "failure"]);
    await expect(twice.ci()).rejects.toThrow("Required CI failure in https://github.com/Vekbat/deepvalue/actions/runs/902");
    expect(dispatches(twice.log)).toBe(2);
  });

  it("treats a cancellation or another conclusion as final", async () => {
    for (const conclusion of ["cancelled", "action_required", "neutral", "skipped", "stale"]) {
      const { ci, log } = repository([conclusion, "success"]);
      await expect(ci()).rejects.toThrow("Required CI " + conclusion + " in https://github.com/Vekbat/deepvalue/actions/runs/901");
      expect(dispatches(log)).toBe(1);
    }
  });

  it("dispatches after a run an earlier attempt saw fail or time out, never after one it saw cancelled", async () => {
    for (const conclusion of ["failure", "timed_out"]) {
      const { ci, log, notes } = repository(["success"], [{ conclusion }]);
      expect((await ci()).id).toBe(902);
      expect(dispatches(log)).toBe(1);
      expect(notes[0]).toBe("Required CI " + conclusion + " in https://github.com/Vekbat/deepvalue/actions/runs/901 at an earlier attempt. Dispatching it for " + sha + ".");
    }
    for (const conclusion of ["cancelled", "action_required", "stale"]) {
      const { ci, log } = repository(["success"], [{ conclusion }]);
      await expect(ci()).rejects.toThrow("Required CI " + conclusion + " in https://github.com/Vekbat/deepvalue/actions/runs/901");
      expect(dispatches(log)).toBe(0);
      expect(log).not.toContain("git/ref/heads/" + ref);
    }
  });

  it("watches each run for at most CI_RUN_MINUTES, and two runs within the publish job's budget", async () => {
    expect(CI_RUN_MINUTES).toBe(45);
    const stuck = repository(["never"]);
    await expect(stuck.ci()).rejects.toThrow("CI deadline exceeded");
    // One dispatch (up to 2 minutes for the run to appear: here two 6-second waits), then 45 minutes of 20-second polls.
    expect(stuck.clock.ms).toBe(2 * 6000 + 45 * 60000);
    expect(dispatches(stuck.log)).toBe(1);
    // A failure, then a run that never finishes: both watches together stay within 2 x (2 + 45) minutes.
    const both = repository(["failure", "never"]);
    await expect(both.ci()).rejects.toThrow("CI deadline exceeded");
    expect(dispatches(both.log)).toBe(2);
    expect(both.clock.ms).toBeLessThanOrEqual(2 * (2 + CI_RUN_MINUTES) * 60000);
  });

  it("stops without a second dispatch when an operator control is set after the failure", async () => {
    const { ci, log, state } = repository(["failure", "success"]);
    // Stop as soon as the failed run is read: the next controls check must refuse the re-dispatch.
    state.polled = r => { if (r.status === "completed") state.stop = true; };
    await expect(ci()).rejects.toThrow("DEEPVALUE_STOP");
    expect(dispatches(log)).toBe(1);
  });

  it("will not re-dispatch once the branch has moved", async () => {
    const { ci, log, state } = repository(["failure", "success"]);
    state.polled = () => { state.tip = "b".repeat(40); };
    await expect(ci()).rejects.toThrow("no longer points at " + sha);
    expect(dispatches(log)).toBe(1);
  });

  it("follows only the run it dispatched, never an older failed run of the same commit", async () => {
    const older = [{ conclusion: "failure" }, { conclusion: "failure" }];
    const { ci, log } = repository(["failure", "success"], older);
    const result = await ci();
    expect(result.id).toBe(904);
    expect(dispatches(log)).toBe(2);
    expect(log).not.toContain("actions/runs/901");
    expect(log).not.toContain("actions/runs/902");
  });

  it("reuses a passing or pending bot run and ignores runs at other commits, branches or actors", async () => {
    const others = [{ conclusion: "success", head_branch: "main" }, { conclusion: "success", actor: { login: "Vekbat" } }];
    const passed = repository([], [...others, { conclusion: "success" }]);
    expect((await passed.ci()).id).toBe(903);
    expect(dispatches(passed.log)).toBe(0);
    const pending = repository([], [{ status: "in_progress", conclusion: "success" }]);
    expect((await pending.ci()).id).toBe(901);
    const elsewhere = repository(["success"], others);
    expect((await elsewhere.ci()).id).toBe(903);
    expect(dispatches(elsewhere.log)).toBe(1);
  });

  it("rejects a run whose commit or branch changes while it is polled", async () => {
    for (const change of [{ head_sha: "c".repeat(40) }, { head_branch: "main" }]) {
      const { ci, state } = repository(["success"]);
      state.polled = r => Object.assign(r, change);
      await expect(ci()).rejects.toThrow(/head_(sha|branch)|run\.id/);
    }
  });
});
