// The Dec 20 weekly release (run 50630870640) stopped at "Required checks, preview or merge permissions unavailable":
// the ruleset counts no workflow_dispatch check for a pull request, and GitHub held the bot's pull_request CI run
// (50634182417) at action_required until the owner approved it. The publisher now approves exactly that run and waits
// for it. These run its loop against a scripted repository; the clock moves only when the publisher sleeps.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { awaitMergeable, botPullRequestRun, CI_RUN_MINUTES, pullRequestCi, RUN_APPEARS_MINUTES }
  from "../../scripts/refresh/publishControls.mjs";

const sha = "a".repeat(40);
const ref = "codex/market-2026-12-18-7ab6bf62af49982e";
const pull = "https://github.com/Vekbat/deepvalue/pull/49";
const recovery = "Once its check passes, merge it and dispatch weekly again.";
const url = (id: number) => "https://github.com/Vekbat/deepvalue/actions/runs/" + id;
type Run = { id: number; event: string; path: string; head_sha: string; head_branch: string; run_attempt: number;
  status: string; conclusion: string | null; repository: { full_name: string }; head_repository: { full_name: string };
  actor: { login: string }; html_url: string; final: string; polls: number };
// The run GitHub created for the bot's pull request on Dec 20, as the runs API lists it before approval.
const held = (over: Partial<Run> = {}): Run => ({ id: 50634182417, event: "pull_request", path: ".github/workflows/ci.yml",
  head_sha: sha, head_branch: ref, run_attempt: 1, status: "completed", conclusion: "action_required",
  repository: { full_name: "Vekbat/deepvalue" }, head_repository: { full_name: "Vekbat/deepvalue" },
  actor: { login: "github-actions[bot]" }, html_url: url(over.id ?? 50634182417), final: "success", polls: 0, ...over });
// Held runs that are not the bot's ci.yml pull_request run at this head on this branch: each must be left alone,
// even when it is newer.
const decoys = () => [
  held({ id: 60000000001, head_repository: { full_name: "someone/deepvalue" }, actor: { login: "someone" } }),
  held({ id: 60000000002, head_repository: { full_name: "someone/deepvalue" } }),
  held({ id: 60000000003, path: ".github/workflows/memos.yml" }),
  held({ id: 60000000004, head_sha: "b".repeat(40) }),
  held({ id: 60000000005, head_branch: "memos/2026-12-19-0123456789abcdef" }),
  held({ id: 60000000006, event: "workflow_dispatch" }),
  held({ id: 60000000007, actor: { login: "Vekbat" } }),
  held({ id: 60000000008, repository: { full_name: "someone/deepvalue" } }),
];

// A repository whose listed runs are `runs`. An approved attempt is queued, then runs, and completes with its `final`
// conclusion two polls later ("never" never completes). GitHub calls the pull request clean once the bot's run passed
// and `cleanAfter` more reads have happened. Every call is logged.
function repository(runs: Run[], options: { refuse?: Error; ignoreApproval?: boolean; cleanAfter?: number;
  clean?: boolean; changed?: Partial<Run> } = {}) {
  const log: string[] = [];
  const notes: string[] = [];
  const state = { stop: false, stopOnList: false, cleanReads: 0, passed: false };
  const clock = { ms: 0 };
  const api = (path: string, body?: unknown, method = "POST") => {
    if (path.startsWith("actions/workflows/ci.yml/runs?")) {
      expect(path).toBe("actions/workflows/ci.yml/runs?event=pull_request&head_sha=" + sha + "&per_page=20");
      log.push("list");
      if (state.stopOnList) state.stop = true;
      for (const run of runs) {
        if (run.status === "queued" || run.status === "in_progress") {
          if (++run.polls > 2 && run.final !== "never") Object.assign(run, { status: "completed", conclusion: run.final });
          else run.status = "in_progress";
        }
        if (run.conclusion === "success" && botPullRequestRun(run, sha, ref)) state.passed = true;
      }
      return { workflow_runs: runs.map(r => ({ ...r })) };
    }
    const approve = path.match(/^actions\/runs\/(\d+)\/approve$/);
    if (approve) {
      expect([body, method]).toEqual([{}, "POST"]);
      log.push("approve " + approve[1]);
      if (options.refuse) throw options.refuse;
      const run = runs.find(r => r.id === Number(approve[1]))!;
      if (!options.ignoreApproval) Object.assign(run, { run_attempt: run.run_attempt + 1, status: "queued", conclusion: null });
      return null;
    }
    const read = path.match(/^actions\/runs\/(\d+)$/);
    if (read) {
      log.push("read " + read[1]);
      return { ...runs.find(r => r.id === Number(read[1])), ...options.changed };
    }
    throw Error("unexpected path " + path);
  };
  const controls = () => {
    log.push("controls");
    if (state.stop) throw Error("Publishing blocked by DEEPVALUE_STOP");
  };
  const clean = () => {
    log.push("clean");
    if (options.clean) return true;
    return state.passed && ++state.cleanReads > (options.cleanAfter ?? 0);
  };
  const ci = { sha, ref, pull, recovery, api, controls, note: (s: string) => notes.push(s),
    sleep: async (ms: number) => { log.push("sleep"); clock.ms += ms; }, now: () => clock.ms };
  return { ci, clean, log, notes, state, clock, runs };
}
const approvals = (log: string[]) => log.filter(x => x.startsWith("approve"));

describe("the bot's pull request CI in the publish job", () => {
  it("approves only the bot's held ci.yml pull_request run at this head, then waits for its check", async () => {
    const right = held();
    const repo = repository([...decoys(), right]);
    await awaitMergeable({ clean: repo.clean, ...repo.ci });
    expect(approvals(repo.log)).toEqual(["approve 50634182417"]);
    // The run is read by id right before its approval, and the operator controls after that read.
    const at = repo.log.indexOf("approve 50634182417");
    expect(repo.log.slice(at - 2, at)).toEqual(["read 50634182417", "controls"]);
    expect(repo.notes).toEqual(["Approved CI run " + url(50634182417) + " for " + sha + " in " + pull + "."]);
    expect(right).toMatchObject({ run_attempt: 2, status: "completed", conclusion: "success" });
    for (const decoy of repo.runs.filter(r => r !== right)) expect(decoy).toMatchObject({ run_attempt: 1, conclusion: "action_required" });
  });

  it("never approves a run that is not the bot's, and stops when the bot's run does not appear", async () => {
    const repo = repository(decoys());
    const error = await awaitMergeable({ clean: repo.clean, ...repo.ci }).catch(e => e);
    expect(error.message).toBe("GitHub started no pull_request CI run of ci.yml for " + sha + " in " + pull + " within 2 minutes. " +
      "Close and reopen the pull request to start one. " + recovery);
    expect(approvals(repo.log)).toEqual([]);
    expect(repo.log).not.toContain("read 60000000001");
    expect(repo.clock.ms).toBe(RUN_APPEARS_MINUTES * 60000);
    for (const decoy of decoys()) expect(botPullRequestRun(decoy, sha, ref)).toBe(false);
    expect(botPullRequestRun(held(), sha, ref)).toBe(true);
  });

  it("refuses to approve a listed run that is no longer the bot's when read by id", async () => {
    for (const changed of [{ head_sha: "c".repeat(40) }, { head_branch: "main" }, { actor: { login: "someone" } },
      { head_repository: { full_name: "someone/deepvalue" } }, { path: ".github/workflows/refresh.yml" }]) {
      const repo = repository([held()], { changed });
      await expect(pullRequestCi(repo.ci)).rejects.toThrow("Refusing to approve run 50634182417: it is not the bot's ci.yml " +
        "pull_request run at " + sha + " on " + ref);
      expect(approvals(repo.log)).toEqual([]);
    }
  });

  it("fails fast with the operator's next step when GitHub refuses the approval", async () => {
    const refusal = Object.assign(new Error("Command failed: gh api"), { status: 1,
      stderr: "gh: Resource not accessible by integration (HTTP 403)\n{\"message\":\"Resource not accessible by integration\"}" });
    const repo = repository([held()], { refuse: refusal });
    const error = await awaitMergeable({ clean: repo.clean, ...repo.ci }).catch(e => e);
    expect(error.message).toBe("GitHub refused to approve CI run " + url(50634182417) + " (gh: Resource not accessible by " +
      "integration (HTTP 403)). Approve it in " + pull + " (Approve workflows to run). " + recovery);
    // One attempt, then nothing more: no retry, no wait, no further read.
    expect(approvals(repo.log)).toHaveLength(1);
    expect(repo.log.at(-1)).toBe("approve 50634182417");
    expect(repo.clock.ms).toBe(0);
  });

  it("stops when GitHub accepts the approval but never starts the run", async () => {
    const repo = repository([held()], { ignoreApproval: true });
    await expect(pullRequestCi(repo.ci)).rejects.toThrow("GitHub accepted the approval of " + url(50634182417) +
      " but has not started it. Approve it in " + pull + " (Approve workflows to run). " + recovery);
    expect(approvals(repo.log)).toHaveLength(1);
    expect(repo.clock.ms).toBe(RUN_APPEARS_MINUTES * 60000);
  });

  it("waits until the pull request's own check passes before GitHub can call it clean", async () => {
    // Already approved (by an earlier attempt or the owner) and running: no approval, only the wait.
    const running = held({ status: "queued", conclusion: null, run_attempt: 2 });
    const repo = repository([running], { cleanAfter: 3 });
    await awaitMergeable({ clean: repo.clean, ...repo.ci });
    expect(approvals(repo.log)).toEqual([]);
    expect(running.conclusion).toBe("success");
    // Not clean at the first look; three listings until the run passed; then three more reads of the pull request.
    expect(repo.log.filter(x => x === "list")).toHaveLength(3);
    const passedAt = repo.log.lastIndexOf("list");
    expect(repo.log.slice(0, passedAt).filter(x => x === "clean")).toHaveLength(1);
    expect(repo.log.slice(passedAt).filter(x => x === "clean")).toHaveLength(4);
    expect(repo.clock.ms).toBe(2 * 20000 + 3 * 15000);
  });

  it("goes ahead at once on an already clean proposal, listing and approving nothing", async () => {
    const repo = repository([held()], { clean: true });
    await awaitMergeable({ clean: repo.clean, ...repo.ci });
    expect(repo.log).toEqual(["controls", "clean"]);
  });

  it("stops on a failed, timed-out or cancelled pull request run without re-running it", async () => {
    for (const final of ["failure", "timed_out", "cancelled"]) {
      const repo = repository([held({ final })]);
      await expect(pullRequestCi(repo.ci)).rejects.toThrow("Required CI " + final + " in " + url(50634182417) + ". Re-run it from " +
        pull + ", approving it there if GitHub holds it again. " + recovery);
      expect(approvals(repo.log)).toHaveLength(1);
    }
  });

  it("watches the run for at most CI_RUN_MINUTES, within the publish job's budget", async () => {
    expect(CI_RUN_MINUTES).toBe(45);
    const repo = repository([held({ final: "never" })]);
    await expect(pullRequestCi(repo.ci)).rejects.toThrow("CI deadline exceeded in " + url(50634182417) + ". " + recovery);
    expect(repo.clock.ms).toBeGreaterThanOrEqual(CI_RUN_MINUTES * 60000);
    expect(repo.clock.ms).toBeLessThanOrEqual((CI_RUN_MINUTES + 1) * 60000);
    const workflow = readFileSync(".github/workflows/refresh.yml", "utf8").split("\n  publish:")[1].split("\n  receipt:")[0];
    const budget = 5 + 2 * (2 + CI_RUN_MINUTES) + 10 + (RUN_APPEARS_MINUTES + CI_RUN_MINUTES + 10) + 2 * (2 + CI_RUN_MINUTES) + 10;
    expect(budget).toBe(270);
    expect(Number(workflow.match(/timeout-minutes: (\d+)/)![1])).toBeGreaterThan(budget);
  });

  it("approves nothing once an operator control is set", async () => {
    const repo = repository([held()]);
    repo.state.stopOnList = true;
    await expect(pullRequestCi(repo.ci)).rejects.toThrow("DEEPVALUE_STOP");
    expect(approvals(repo.log)).toEqual([]);
  });

  it("names the merge and the resume path when GitHub never calls the pull request clean", async () => {
    const repo = repository([held()], { cleanAfter: 1000 });
    await expect(awaitMergeable({ clean: repo.clean, ...repo.ci })).rejects
      .toThrow("Required checks, preview or merge permissions unavailable. " + recovery);
    const publish = readFileSync("scripts/refresh/publish.mjs", "utf8");
    expect(publish).toContain("await awaitMergeable({clean,sha:head,ref:branch,pull:pr.html_url,recovery,api,controls,sleep,note});");
    expect(publish).toMatch(/const recovery="Once its check passes, merge "\+pr\.html_url\+" at "\+head\+" with a merge commit, then dispatch the weekly "\+\n\s+"mode again for the same Friday \(session "\+session\+"\): the resume path completes the release/);
    // The step summary carries the operator's message, not only the log.
    expect(publish).toContain('note("Merge stopped. "+error.message);');
  });

  it("returns right after the approval without waiting, for the memo lane", async () => {
    const repo = repository([held()]);
    const run = await pullRequestCi({ ...repo.ci, wait: false });
    expect(run.id).toBe(50634182417);
    expect(approvals(repo.log)).toEqual(["approve 50634182417"]);
    expect(repo.clock.ms).toBe(0);
  });
});
