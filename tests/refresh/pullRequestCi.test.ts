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
const base = "b".repeat(40);
const pr = { number: 49, html_url: pull };
const association = { number: 49, base: { ref: "main", sha: base }, head: { ref, sha } };
const live = { ...association, state: "open", draft: false, user: { login: "github-actions[bot]" },
  head: { ...association.head, repo: { full_name: "Vekbat/deepvalue" } } };
const recovery = "Once its check passes, merge it and dispatch weekly again.";
const url = (id: number) => "https://github.com/Vekbat/deepvalue/actions/runs/" + id;
type Run = { id: number; event: string; path: string; head_sha: string; head_branch: string; run_attempt: number;
  status: string; conclusion: string | null; repository: { full_name: string }; head_repository: { full_name: string };
  triggering_actor: { login: string }; pull_requests: (typeof association)[]; actor: { login: string }; html_url: string; final: string; polls: number };
// The run GitHub created for the bot's pull request on Dec 20, as the runs API lists it before approval.
const held = (over: Partial<Run> = {}): Run => ({ id: 50634182417, event: "pull_request", path: ".github/workflows/ci.yml",
  head_sha: sha, head_branch: ref, run_attempt: 1, status: "completed", conclusion: "action_required",
  repository: { full_name: "Vekbat/deepvalue" }, head_repository: { full_name: "Vekbat/deepvalue" },
  triggering_actor: { login: "github-actions[bot]" }, pull_requests: [association],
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
  clean?: boolean; changed?: Partial<Run>; current?: Partial<typeof live>; concurrent?: Partial<Run> } = {}) {
  const log: string[] = [];
  const notes: string[] = [];
  const state = { stop: false, stopOnList: false, cleanReads: 0, passed: false };
  const clock = { ms: 0 };
  const api = (path: string, body?: unknown, method = "POST") => {
    if (path.startsWith("actions/workflows/ci.yml/runs?")) {
      const params = new URLSearchParams(path.split("?")[1]);
      const page = Number(params.get("page"));
      expect(Object.fromEntries(params)).toEqual({ event: "pull_request", head_sha: sha, actor: "github-actions[bot]",
        branch: ref, per_page: "100", page: String(page) });
      log.push("list");
      if (state.stopOnList) state.stop = true;
      return { total_count: runs.length, workflow_runs: runs.slice((page - 1) * 100, page * 100).map(r => ({ ...r })) };
    }
    if (path === "pulls/49") {
      log.push("pr");
      return { ...live, ...options.current };
    }
    const approve = path.match(/^actions\/runs\/(\d+)\/approve$/);
    if (approve) {
      expect([body, method]).toEqual([{}, "POST"]);
      log.push("approve " + approve[1]);
      const run = runs.find(r => r.id === Number(approve[1]))!;
      if (options.concurrent) Object.assign(run, options.concurrent);
      if (options.refuse) throw options.refuse;
      if (!options.ignoreApproval) Object.assign(run, { run_attempt: run.run_attempt + 1, status: "queued", conclusion: null });
      return null;
    }
    const read = path.match(/^actions\/runs\/(\d+)$/);
    if (read) {
      log.push("read " + read[1]);
      const run = runs.find(r => r.id === Number(read[1]));
      if (!run) throw Error("HTTP 404");
      if (run.status === "queued" || run.status === "in_progress") {
        if (++run.polls > 2 && run.final !== "never") Object.assign(run, { status: "completed", conclusion: run.final });
        else if (run.polls > 1) run.status = "in_progress";
      }
      if (run.conclusion === "success" && botPullRequestRun(run, sha, ref)) state.passed = true;
      return { ...run, ...options.changed };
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
  const ci = { sha, ref, base, pr, recovery, api, controls, note: (s: string) => notes.push(s),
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
    expect(repo.log.slice(at - 3, at)).toEqual(["read 50634182417", "controls", "pr"]);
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

  it("ignores a newer staging PR and paginates past a full page of forks at the same SHA", async () => {
    const forks = Array.from({ length: 100 }, (_, i) => held({ id: 60000000000 + i, head_repository: { full_name: "fork/repo" } }));
    const staging = { ...association, number: 50, base: { ref: "staging", sha: base } };
    const repo = repository([...forks, held({ id: 70000000000, pull_requests: [staging] }), held()]);
    await pullRequestCi(repo.ci);
    expect(repo.log.filter(x => x === "list")).toHaveLength(2);
    expect(approvals(repo.log)).toEqual(["approve 50634182417"]);
  });

  it("requires the exact PR, base and head on both the listing and the fresh run", async () => {
    for (const pull_requests of [[], [{ ...association, number: 50 }], [{ ...association, base: { ref: "staging", sha: base } }],
      [{ ...association, base: { ref: "main", sha } }], [{ ...association, head: { ref, sha: base } }]]) {
      for (const repo of [repository([held({ pull_requests })]), repository([held()], { changed: { pull_requests } })]) {
        const error = await pullRequestCi(repo.ci).catch(e => e);
        expect(error.message).toMatch(/association.*Inspect.*Once its check passes/);
        expect(repo.clock.ms).toBe(RUN_APPEARS_MINUTES * 60000);
        expect(approvals(repo.log)).toEqual([]);
      }
    }
  });

  it("rechecks the live proposal after controls and before approval", async () => {
    for (const current of [{ state: "closed" }, { draft: true }, { number: 50 }, { user: { login: "person" } },
      { base: { ref: "staging", sha: base } }, { base: { ref: "main", sha } }, { head: { ...live.head, sha: base } },
      { head: { ...live.head, repo: { full_name: "fork/repo" } } }]) {
      const repo = repository([held()], { current });
      await expect(pullRequestCi(repo.ci)).rejects.toThrow("Proposal changed or closed");
      expect(approvals(repo.log)).toEqual([]);
    }
  });

  it("rejects attempt changes and human-triggered holds, but watches human reruns", async () => {
    const triggering_actor = { login: "owner" };
    for (const repo of [repository([held()], { changed: { run_attempt: 2 } }), repository([held({ triggering_actor })]),
      repository([held()], { changed: { triggering_actor } })]) {
      await expect(pullRequestCi(repo.ci)).rejects.toThrow(/attempt/);
      expect(approvals(repo.log)).toEqual([]);
    }
    const repo = repository([held({ run_attempt: 2, triggering_actor, status: "queued", conclusion: null })]);
    expect((await pullRequestCi(repo.ci)).conclusion).toBe("success");
    expect(approvals(repo.log)).toEqual([]);
  });

  it("pins the wait and never approves a duplicate or a newer run", async () => {
    const first = held();
    const repo = repository([first, held()], { ignoreApproval: true });
    const sleep = repo.ci.sleep;
    repo.ci.sleep = async ms => {
      await sleep(ms);
      if (repo.clock.ms === 6000) repo.runs.unshift(held({ id: 70000000000 }));
      else Object.assign(first, { status: "queued", conclusion: null });
    };
    expect((await pullRequestCi(repo.ci)).id).toBe(first.id);
    expect(approvals(repo.log)).toEqual(["approve 50634182417"]);
    expect(repo.log.filter(x => x === "list")).toHaveLength(1);
  });

  it("continues after a concurrent approval only for the same run and attempt", async () => {
    const refuse = new Error("HTTP 409");
    for (const status of ["queued", "in_progress", "completed"]) {
      const repo = repository([held()], { refuse, concurrent: { status, conclusion: status === "completed" ? "success" : null } });
      expect((await pullRequestCi(repo.ci)).conclusion).toBe("success");
      expect(approvals(repo.log)).toHaveLength(1);
    }
    const repo = repository([held()], { refuse, concurrent: { run_attempt: 2, status: "queued", conclusion: null } });
    await expect(pullRequestCi(repo.ci)).rejects.toThrow("GitHub refused");
    expect(approvals(repo.log)).toHaveLength(1);
  });

  it("checks time after the final PR read and names a selected run that disappears", async () => {
    const repo = repository([held()]);
    const api = repo.ci.api;
    await expect(pullRequestCi({ ...repo.ci, api: (path: string, body?: unknown) => {
      if (path === "pulls/49") repo.clock.ms += CI_RUN_MINUTES * 60000;
      return api(path, body);
    } })).rejects.toThrow("CI deadline exceeded");
    expect(approvals(repo.log)).toEqual([]);
    const lost = repository([held({ status: "queued", conclusion: null, final: "never" })]);
    const sleep = lost.ci.sleep;
    lost.ci.sleep = async ms => {
      await sleep(ms);
      if (lost.clock.ms > RUN_APPEARS_MINUTES * 60000) lost.runs.length = 0;
    };
    await expect(pullRequestCi(lost.ci)).rejects.toThrow("Cannot read selected CI run " + url(50634182417));
  });

  it("fails fast with the operator's next step when GitHub refuses the approval", async () => {
    const refusal = Object.assign(new Error("Command failed: gh api"), { status: 1,
      stderr: "gh: Resource not accessible by integration (HTTP 403)\n{\"message\":\"Resource not accessible by integration\"}" });
    const repo = repository([held()], { refuse: refusal });
    const error = await awaitMergeable({ clean: repo.clean, ...repo.ci }).catch(e => e);
    expect(error.message).toBe("GitHub refused to approve CI run " + url(50634182417) + " (gh: Resource not accessible by " +
      "integration (HTTP 403)). Approve it in " + pull + " (Approve workflows to run). " + recovery);
    // One attempt and a read to rule out concurrent human approval.
    expect(approvals(repo.log)).toHaveLength(1);
    expect(repo.log.slice(-2)).toEqual(["approve 50634182417", "read 50634182417"]);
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
    // Not clean at the first look; three reads by id until the run passed; then three more reads of the pull request.
    expect(repo.log.filter(x => x === "list")).toHaveLength(1);
    expect(repo.log.filter(x => x === "read 50634182417")).toHaveLength(3);
    const passedAt = repo.log.lastIndexOf("read 50634182417");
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
  });

  it("returns right after the approval without waiting, for the memo lane", async () => {
    const repo = repository([held()]);
    const run = await pullRequestCi({ ...repo.ci, wait: false });
    expect(run.id).toBe(50634182417);
    expect(approvals(repo.log)).toEqual(["approve 50634182417"]);
    expect(repo.clock.ms).toBe(0);
  });
});
