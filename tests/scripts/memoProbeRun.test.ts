// The memo probe through run.ts, one step a process as the workflow runs it, with a fake GitHub and both model APIs
// faked (tests/helpers/fakeModels.mjs): no key, no network, no spend. What has to hold: a probe records what it
// reserved and spent and proposes nothing, even when a later daily job collects its reviews.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BRIEFS, REWRITTEN_MEMOS } from "../../scripts/memos/allowed.mjs";
import { ledgerName, readLedger, type LedgerRun } from "../../scripts/memos/ledger";
import type { ProbeFile } from "../../scripts/memos/probe";
import { pendingArtifact, ResultRecord } from "../../scripts/memos/records";
import { staleList } from "../helpers/memoLane";
import { approved, goodReviewer, probeFile, withSentence } from "../helpers/memoProbe";
import { CLOCK_NOW, fakeGitHub, MONTH, runStep } from "../helpers/memoRun";
import { host } from "./fixtures/memoSlots";

const HELPER = join(process.cwd(), "tests/helpers/fakeModels.mjs");
const scratch = mkdtempSync(join(tmpdir(), "memo-probe-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const sha = (path: string) => (existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : "absent");
const published = () => [REWRITTEN_MEMOS, BRIEFS].map(sha);

type Models = { drafts: Record<string, unknown>; verdicts: Record<string, unknown>; batch: "completed" | "in_progress" };
/** A run of the workflow: its folder, its fake GitHub and its steps, each with only the key the workflow gives it. */
function workflow(id: string, env: Record<string, string>, models: (file: ProbeFile) => Models, file: ProbeFile | string = probeFile(), log?: string) {
  const root = mkdtempSync(join(scratch, "run-"));
  const gh = fakeGitHub(root);
  const at = (name: string) => join(root, name);
  writeFileSync(at("requests.json"), typeof file === "string" ? file : JSON.stringify(file));
  writeFileSync(at("stale.json"), JSON.stringify(staleList(["AAPL"])));
  writeFileSync(at("models.json"), JSON.stringify({ ...models(typeof file === "string" ? probeFile() : file), log: log ?? at("calls") }));
  const step = (args: string[], own: Record<string, string> = {}) => {
    rmSync(at("output"), { force: true });
    rmSync(at("summary"), { force: true });
    return runStep(root, gh.bin, args, { STALE_FILE: at("stale.json"), MEMO_PROBE_FILE: at("requests.json"), FAKE_MODELS: at("models.json"), FETCH_MOCK: HELPER, DEEPVALUE_MEMO_AI: "true", DEEPVALUE_MEMO_PILOT: "true",
      DEEPVALUE_MEMO_MONTH_CAP_USD: "100", GITHUB_RUN_ID: id, GITHUB_SHA: "a".repeat(40), ...env, ...own });
  };
  return { root, gh, at, step, calls: () => (existsSync(log ?? at("calls")) ? readFileSync(log ?? at("calls"), "utf8") : "") };
}
const BY_HAND = { MEMO_MODE: "probe", GITHUB_EVENT_NAME: "workflow_dispatch", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true" };
const created = new Date(CLOCK_NOW - 60_000).toISOString();
const answers = (batch: Models["batch"]) => (file: ProbeFile): Models => {
  const review = goodReviewer(file);
  return { batch, drafts: { default: host, "m002-a1": withSentence("Investors should buy the shares now.") }, verdicts: { default: approved(), ...Object.fromEntries(file.faults.map((_, n) => [`p${n + 1}`, review(`p${n + 1}`)])) } };
};

/** Plan, reserve, draft and review, as run 400's workflow does. */
function probeRun(batch: Models["batch"]) {
  const run = workflow("400", BY_HAND, answers(batch));
  run.gh.runs([{ id: 400, created, artifacts: [] }]);
  const plan = run.step(["plan"]);
  expect(plan.out.status, plan.out.stderr).toBe(0);
  expect(plan.output).toMatch(/^go=true\nreserve=memo-ledger-2026-12-r400-a1-reserve-\d+\n$/);
  const reserve = plan.lane("reserve.json") as { name: string; probe: true };
  run.gh.runs([{ id: 400, created, artifacts: [reserve.name] }]);
  expect(run.step(["ledger", "confirm"]).output).toBe("confirmed=true\n");
  // Main has moved and nothing says otherwise: the probe reads only its own saved evidence.
  expect(run.step(["guard"]).output).toBe("ok=true\n");
  for (const [step, key] of [["draft", "ANTHROPIC_API_KEY"], ["review", "OPENAI_API_KEY"]] as const) {
    const out = run.step([step], { [key]: "sk-test" });
    expect(out.out.status, out.out.stderr).toBe(0);
  }
  return { run, plan, reserve };
}

describe("memo probe: a run of the workflow", () => {
  it("drafts, reviews, reports, records what it reserved and spent, and proposes nothing", () => {
    const before = published();
    const { run, plan, reserve } = probeRun("completed");
    expect(plan.summary).toContain("**Memo probe plan: calling the models.** Nothing it writes is proposed or published.");
    expect(plan.summary).toMatch(/Reserved, and the hard limit: \$\d+\.\d\d/);
    const done = run.step(["assemble"]);
    expect(done.out.status, done.out.stderr).toBe(0);
    expect(done.output).toBe("publish=false\n");
    const actual = run.step(["ledger", "actual"]);
    for (const name of ["plan.json", "drafts.json", "review-batch.json", "reviews.json", "reserve.json", "actual.json"]) expect(actual.lane(name).probe, name).toBe(true);
    const result = done.lane("result.json");
    expect(ResultRecord.safeParse(result).success, JSON.stringify(ResultRecord.safeParse(result).error?.issues)).toBe(true);
    expect(result).toMatchObject({ decision: "none", records: {}, memos: [], planted: [], probe: { state: "reviewed", verdict: "go", held: [] } });
    // One draft of fourteen needed its retry: 15 drafts and 22 reviews, at the usage the fake APIs report.
    expect(run.calls().match(/^drafts .*$/gm)!.map((l) => l.split(" ").length - 1)).toEqual([14, 1]);
    const drafts = 15 * (6000 * 1 + 1750 * 5) / 1e6, reviews = 22 * (9000 * 4 + 1500 * 20) / 1e6;
    expect(result.spend.drafts).toBeCloseTo(drafts, 10);
    expect(result.spend.reviews).toBeCloseTo(reviews, 10);
    const cents = Math.ceil((drafts + reviews) * 100 - 1e-7);
    expect(actual.output).toBe(`actual=${ledgerName(MONTH, "400", "1", "actual", cents)}\n`);
    expect(Number(/-(\d+)$/.exec(reserve.name)![1])).toBeGreaterThan(cents);
    expect(result.probe.cost.anthropic.reserved + result.probe.cost.openai.reserved).toBeCloseTo(result.reserved, 6);
    expect(done.summary).toContain("| Drafts passing within two attempts, of 14 | 14 | go |");
    expect(published()).toEqual(before);
    // The weekly status reads the same record.
    run.gh.runs([{ id: 400, created, artifacts: [reserve.name, ledgerName(MONTH, "400", "1", "actual", cents), "memo-result-400-1"] }]);
    run.gh.artifact(400, "memo-result-400-1", { "result.json": result, "plan.json": done.lane("plan.json") });
    const status = run.step(["status"], { MEMO_MODE: "" });
    expect(status.out.status, status.out.stderr).toBe(0);
    expect(status.summary).toContain("The last run was a probe, so it changed no memo.");
    expect(run.step(["replay", join(run.root, "lane")]).out.stderr).toContain("this run was a probe");
  }, 240_000);

  it("proposes nothing when a later daily job collects its reviews, and settles what it cost", () => {
    const before = published();
    const { run, reserve } = probeRun("in_progress");
    const waiting = run.step(["assemble"]);
    expect(waiting.out.status, waiting.out.stderr).toBe(0);
    expect(waiting.output).toBe("publish=false\n");
    expect(waiting.lane("result.json")).toMatchObject({ decision: "none", probe: { state: "pending" } });
    expect(ResultRecord.safeParse(waiting.lane("result.json")).success).toBe(true);
    const counted = run.step(["ledger", "actual"]);
    const pending = /^actual=(memo-ledger-2026-12-r400-a1-pending-batch_77-(\d+))\npending=true\n$/.exec(counted.output)!;
    expect(pending, counted.output).not.toBeNull();
    const saved = Object.fromEntries(["plan.json", "drafts.json", "review-batch.json"].map((name) => [name, counted.lane(name)]));
    const artifacts = [reserve.name, pending[1]!, pendingArtifact(400, 1)];

    /** The next day's scheduled job, finding what run 400 left: `records` as that run's artifact holds them. */
    const daily = (records: Record<string, unknown>) => {
      const next = workflow("500", { MEMO_MODE: "", GITHUB_EVENT_NAME: "schedule" }, answers("completed"), probeFile(), run.at("calls"));
      next.gh.runs([{ id: 400, created, artifacts }, { id: 500, created, artifacts: [] }]);
      next.gh.artifact(400, pendingArtifact(400, 1), records);
      const find = next.step(["collect", "find"]);
      expect(find.out.status, find.out.stderr).toBe(0);
      return { next, find };
    };
    const { next, find } = daily(saved);
    expect(find.output).toBe("mode=read\n");
    const read = next.step(["collect", "read"], { OPENAI_API_KEY: "sk-test" });
    expect(read.out.status, read.out.stderr).toBe(0);
    expect(read.output).toMatch(/mode=assemble\n$/);
    expect(read.summary).toContain("It was a probe: this run reports it, settles its cost and proposes nothing.");
    const settle = read.lane("settle.json") as { name: string; cents: number };
    const done = next.step(["assemble"]);
    expect(done.out.status, done.out.stderr).toBe(0);
    // Nothing to propose, and its settle is uploaded by the lane job itself.
    expect(done.output).toBe("publish=false\ndiscard=true\n");
    expect(done.lane("settle.json")).toMatchObject({ probe: true, name: settle.name, note: "collected; a probe: nothing is proposed" });
    expect(done.lane("collected.json").probe).toBe(true);
    const result = done.lane("result.json");
    expect(result).toMatchObject({ decision: "none", records: {}, review: { collected: { run: "400", attempt: "1" } }, probe: { state: "reviewed", verdict: "go", held: [] } });
    expect(ResultRecord.safeParse(result).success).toBe(true);
    expect(published()).toEqual(before);
    // The ledger then counts the probe at what it cost, not at its ceilings.
    const ledgerRun = (id: number, names: string[]): LedgerRun => ({ id, attempts: 1, created, lane: [], artifacts: names, main: true });
    const month = (names: string[]) => readLedger([ledgerRun(400, artifacts.slice(0, 2)), ledgerRun(500, names)], MONTH, new Date(CLOCK_NOW)).dollars;
    expect(month([])).toBe(Number(pending[2]) / 100);
    expect(month([settle.name])).toBe(settle.cents / 100);
    expect(settle.cents).toBe(Math.ceil((result.spend.drafts + result.spend.reviews) * 100 - 1e-7));

    // A record whose flag was lost, in one part or in all three, is never read as the lane's own: the job waits and proposes nothing.
    const without = (...names: string[]) => Object.fromEntries(Object.entries(saved).map(([name, value]) => {
      const { probe, ...rest } = value as { probe?: true };
      return [name, names.includes(name) ? rest : { probe, ...rest }];
    }));
    for (const names of [["plan.json"], ["review-batch.json"], Object.keys(saved)]) {
      const lost = daily(without(...names));
      expect(lost.find.output, names.join()).toBe("mode=wait\n");
      expect(lost.find.summary).toContain("could not be read or verified yet");
      expect(existsSync(join(lost.next.root, "lane", "collecting.json"))).toBe(false);
    }
  }, 300_000);
});

describe("memo probe: what stops it before any spend", () => {
  const changed = (edit: (file: ProbeFile) => void) => { const file = probeFile(); edit(file); return file; };
  it.each([
    ["a schedule", { GITHUB_EVENT_NAME: "schedule" }, probeFile, "A probe is started by hand only", 0],
    ["the switch off", { DEEPVALUE_MEMO_AI: "false" }, probeFile, "Paid AI is off", 0],
    ["the stop switch", { DEEPVALUE_STOP: "true" }, probeFile, "Paid AI is off", 0],
    ["a missing key", { HAS_OPENAI_KEY: "false" }, probeFile, "No OPENAI_API_KEY", 0],
    ["a run cap below its reserve", { DEEPVALUE_MEMO_RUN_CAP_USD: "10" }, probeFile, "this run may spend $10.00", 0],
    ["a month cap already used", { DEEPVALUE_MEMO_MONTH_CAP_USD: "5" }, probeFile, "this run may spend $5.00", 0],
    ["a file that is not JSON", {}, () => "{", "is not JSON", 0],
    ["a request changed after it was saved", {}, () => changed((f) => { f.requests[0]!.ticker = "XXQ"; }), "do not match their digest", 1],
    ["a ledger that cannot be read", { GITHUB_REPOSITORY: "Vekbat/other" }, probeFile, "could not be read from the ledger", 1],
  ] as [string, Record<string, string>, () => ProbeFile | string, string, number][])("stops on %s", (_, env, file, reason, status) => {
    const run = workflow("400", { ...BY_HAND, ...env }, answers("completed"), file());
    run.gh.runs([{ id: 400, created, artifacts: [] }]);
    const plan = run.step(["plan"]);
    expect(plan.out.status, plan.out.stderr).toBe(status);
    expect(plan.output).toBe("go=false\n");
    expect(plan.summary).toContain(reason);
    expect(plan.summary).toContain("No calls were made.");
    expect(existsSync(join(run.root, "lane", "reserve.json"))).toBe(false);
    // Even if a paid step ran, it refuses the plan.
    expect(run.step(["draft"], { ANTHROPIC_API_KEY: "sk-test" }).out.status).toBe(1);
    expect(run.calls()).toBe("");
  }, 60_000);

  it("refuses to run again on a re-run of the same run, which would spend twice", () => {
    const run = workflow("400", { ...BY_HAND, GITHUB_RUN_ATTEMPT: "2" }, answers("completed"));
    run.gh.runs([{ id: 400, created, attempts: 2, artifacts: [ledgerName(MONTH, "400", "1", "actual", 167)] }]);
    const plan = run.step(["plan"]);
    expect(plan.output).toBe("go=false\n");
    expect(plan.summary).toContain("Attempt 1 of this run already counts in the ledger");
  }, 60_000);

  it("says so when the site has moved to another data release, and runs on the saved evidence alone", () => {
    const run = workflow("400", BY_HAND, answers("completed"));
    run.gh.runs([{ id: 400, created, artifacts: [] }]);
    const plan = run.step(["plan"]);
    expect(plan.output).toMatch(/^go=true/);
    // The fixture names a release of its own, never this checkout's.
    expect(plan.summary).toContain("The probe uses only the saved evidence and reads no current figure.");
    expect(plan.lane("plan.json").file.subjects).toEqual(probeFile().subjects);
  }, 60_000);
});
