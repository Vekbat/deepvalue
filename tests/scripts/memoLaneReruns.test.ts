// What a paid review batch survives, one step a process through scripts/memos/run.ts with a fake GitHub and a fake OpenAI:
// a run started again, an upload or a download that failed, a history that cannot be verified. Each case is the one
// checkpoint C reproduced, or its neighbour: a re-run never pays again, and a batch is settled unread only once its
// reviews cannot be had any more.
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ledgerName, settleName } from "../../scripts/memos/ledger";
import { pendingArtifact, resultArtifact } from "../../scripts/memos/records";
import { planRoot, withSeal } from "../../scripts/memos/seal";
import { config, faultFile, KEYS, laneplan } from "../helpers/memoLane";
import { collect, fetchMock, leftFiles, ON, pendingCents, pendingRun } from "../helpers/memoPending";
import { CLOCK_NOW as NOW, fakeGitHub, MONTH, REPO, runStep } from "../helpers/memoRun";

const scratch = mkdtempSync(join(tmpdir(), "memo-reruns-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const HOUR = 3_600_000, DAY = 24 * HOUR, ago = (ms: number) => new Date(NOW - ms).toISOString();
const SETTLED = { run: 200, attempt: 1, batch: "batch_77" };

let left: Awaited<ReturnType<typeof pendingRun>>, counted: number;
const MARKER = () => ledgerName(MONTH, "200", "1", "pending", counted, "batch_77"), RESERVE = (cents = counted + 500) => ledgerName(MONTH, "200", "1", "reserve", cents);
beforeAll(async () => { left = await pendingRun("completed"); counted = pendingCents(left); });

interface World {
  /** Run 200's age and what GitHub lists under it. */
  age: number; artifacts: string[];
  /** Which of those can be downloaded. A copy is run 200's own records unless given. */
  files?: Record<string, Record<string, unknown>>;
  /** Run 399 ran a paid step and left no ledger record: the month's ledger cannot be verified. */
  unverifiable?: boolean;
  env?: Record<string, string>;
}
/** Run 400, or `env`'s, with run 200 before it. `both`: the collect step's two parts. */
function world({ age, artifacts, files = { [pendingArtifact(200, 1)]: leftFiles(left) }, unverifiable, env = {} }: World) {
  const root = mkdtempSync(join(scratch, "run-")), gh = fakeGitHub(root), at = (name: string) => join(root, name);
  gh.settled("a".repeat(40));
  gh.runs([{ id: 200, created: ago(age), artifacts }, ...(unverifiable ? [{ id: 399, created: ago(2 * HOUR), artifacts: [] }] : []), { id: 400, created: ago(60_000), attempts: Number(env.GITHUB_RUN_ATTEMPT ?? 1), artifacts: [] }]);
  if (unverifiable) gh.api(`repos/${REPO}/actions/runs/399/jobs?filter=all&per_page=100&page=1`, { total_count: 1, jobs: [{ id: 1, name: "lane", run_attempt: 1, status: "completed", conclusion: "failure", started_at: ago(2 * HOUR), completed_at: ago(HOUR),
    steps: [{ name: "Draft (Anthropic Batches)", status: "completed", conclusion: "success" }] }] });
  for (const [name, saved] of Object.entries(files)) gh.artifact(200, name, saved);
  writeFileSync(at("stale.json"), JSON.stringify(left.stale));
  writeFileSync(at("faults.json"), JSON.stringify(faultFile()));
  const own = { STALE_FILE: at("stale.json"), MEMO_FAULTS_FILE: at("faults.json"), OPENAI_API_KEY: "sk-test", FETCH_MOCK: fetchMock(root, left.status, left.rows), ...env };
  return { root, gh, saved: (name: string) => existsSync(join(root, "lane", name)), both: (red = false) => collect(root, gh.bin, own, red),
    step: (args: string[], more: Record<string, string> = {}) => { rmSync(at("output"), { force: true }); return runStep(root, gh.bin, args, { ...ON, STALE_FILE: own.STALE_FILE, MEMO_FAULTS_FILE: own.MEMO_FAULTS_FILE, GITHUB_SHA: "a".repeat(40), GITHUB_EVENT_NAME: "workflow_dispatch", HAS_ANTHROPIC_KEY: "true", HAS_OPENAI_KEY: "true", ...env, ...more }); } };
}

describe("a run started again", () => {
  const none = { age: 2 * HOUR, artifacts: [], files: {} };
  it("plans on its first attempt and pays nothing on any later one, saying what to do instead", () => {
    const first = world(none).step(["plan"]);
    expect(first.output, first.summary).toMatch(/^go=true\nreserve=memo-ledger-2026-12-r400-a1-reserve-\d+\n$/);
    for (const attempt of ["2", "3"]) {
      const run = world({ ...none, env: { GITHUB_RUN_ATTEMPT: attempt } }), plan = run.step(["plan"]);
      // Green: nothing is wrong with the lane.
      expect(plan.out.status, plan.out.stderr).toBe(0);
      expect(plan.output).toBe("go=false\n");
      expect(run.saved("reserve.json")).toBe(false);
      expect(plan.summary).toContain(`This is attempt ${attempt} of its workflow run, and only a run's first attempt may pay`);
      expect(plan.summary).toContain('start a new run (Actions, Memo lane, Run workflow, mode "rewrite")');
      expect(plan.lane("plan.json")).toMatchObject({ decision: "stop", jobs: [] });
    }
  }, 60_000);

  it("sends nothing even when it holds a plan that says go and a reserve of its own", () => {
    const run = world({ ...none, env: { GITHUB_RUN_ATTEMPT: "2" } }), cfg = config();
    run.step(["plan"]);
    const plan = withSeal({ ...laneplan(["AAPL"], { config: cfg }), config: cfg, keys: KEYS }, planRoot({ run: 400, attempt: 2 }));
    writeFileSync(join(run.root, "lane/plan.json"), JSON.stringify(plan));
    writeFileSync(join(run.root, "lane/reserve.json"), JSON.stringify({ name: ledgerName(MONTH, "400", "2", "reserve", Math.ceil(plan.allowance!.dollars * 100)), plan: plan.seal.digest }));
    for (const [step, key] of [["draft", "ANTHROPIC_API_KEY"], ["review", "OPENAI_API_KEY"]] as const) {
      const paid = run.step([step], { [key]: "sk-test" });
      expect(paid.out.status, step).toBe(1);
      expect(paid.out.stderr).toContain("Only a run's first attempt may pay");
      expect(run.saved(`${step}.started`)).toBe(false);
    }
  }, 60_000);

  it("still collects a batch an earlier run left, or its own first attempt", () => {
    const again = world({ age: 3 * HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)], env: { GITHUB_RUN_ATTEMPT: "2" } }).both();
    expect(again.read!.output).toMatch(/^settle=memo-ledger-2026-12-r400-a2-settle\S+\nmode=assemble\n$/);
    // Run 200 itself, started again.
    const run = world({ age: 3 * HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)], env: { GITHUB_RUN_ID: "200", GITHUB_RUN_ATTEMPT: "2" } });
    run.gh.runs([{ id: 200, created: ago(3 * HOUR), attempts: 2, artifacts: [MARKER(), pendingArtifact(200, 1)] }]);
    const own = run.both();
    expect(own.read!.lane("settle.json")).toMatchObject({ settled: SETTLED, note: "collected" });
    expect(own.read!.output).toMatch(/mode=assemble\n$/);
  }, 90_000);
});

describe("a review batch whose upload or download failed", () => {
  it("is collected without its ledger marker, however late, while its record is whole and fits the run's reserve", () => {
    for (const age of [HOUR, 26 * HOUR, 20 * DAY]) {
      const { find, read } = world({ age, artifacts: [RESERVE(), pendingArtifact(200, 1)] }).both();
      expect(find.output, find.summary).toBe("mode=read\n");
      expect(read!.lane("settle.json")).toMatchObject({ settled: SETTLED, note: "collected" });
      expect(read!.output).toMatch(/mode=assemble\n$/);
    }
  }, 120_000);

  it("is collected from the run's own record when its bundle is gone, expired or cannot be downloaded", () => {
    const record = resultArtifact(200, 1), files = { [record]: leftFiles(left) };
    for (const artifacts of [[MARKER(), pendingArtifact(200, 1), record], [MARKER(), record]]) {
      expect(world({ age: 26 * HOUR, artifacts, files }).both().read!.output).toMatch(/mode=assemble\n$/);
    }
  }, 90_000);

  it("is tried again, in red from the second day, while its record cannot be downloaded or the runs cannot be listed", () => {
    for (const [age, red] of [[26 * HOUR, true], [31 * DAY, true], [HOUR, false]] as const) {
      const run = world({ age, artifacts: [MARKER(), pendingArtifact(200, 1)], files: {} }), { find } = run.both(red);
      expect(find.output).toBe("mode=wait\n");
      expect(run.saved("settle.json")).toBe(false);
      expect(find.summary).toContain("its record could not be downloaded");
      if (red) expect(find.summary).toMatch(/This needs a person: OpenAI keeps the reviews only so long, and on 202\d-\d\d-\d\d the batch is settled unread/);
    }
    const unlisted = world({ age: 26 * HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)] });
    rmSync(join(unlisted.root, "gh/api"), { recursive: true });
    expect(unlisted.both(true).find.output).toBe("mode=wait\n");
    expect(unlisted.saved("settle.json")).toBe(false);
  }, 90_000);

  it("is settled unread, at what its run counted or else its reserve, only once OpenAI has deleted its results or its record is not what the run saved", () => {
    const edited = structuredClone(left);
    edited.drafts.records[0]!.ticker = "MSFT";
    const cases: [string, World, number][] = [
      ["results deleted", { age: 32 * DAY, artifacts: [MARKER(), pendingArtifact(200, 1)] }, counted],
      ["results deleted, and never counted", { age: 32 * DAY, artifacts: [RESERVE(), pendingArtifact(200, 1)] }, counted + 500],
      ["changed after it was saved", { age: 26 * HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)], files: { [pendingArtifact(200, 1)]: leftFiles(edited) } }, counted],
      ["more than its run reserved", { age: 26 * HOUR, artifacts: [RESERVE(counted - 1), pendingArtifact(200, 1)] }, counted - 1],
    ];
    for (const [name, own, cents] of cases) {
      const { find } = world(own).both();
      expect(find.lane("settle.json"), name).toMatchObject({ cents, unread: true, settled: { run: 200, attempt: 1 } });
      expect(find.output, name).toMatch(/^settle=memo-ledger-2026-12-r400-a1-settle\S+\nmode=plan\n$/);
      expect(find.summary, name).toContain("a paid review batch is settled unread");
      // Not before a day has gone by, whatever is wrong with it.
      if (own.age < 2 * DAY) expect(world({ ...own, age: HOUR }).both().find.output, name).toBe("mode=wait\n");
    }
  }, 180_000);

  it("starts nothing new once one is settled unread while another still waits to be collected", () => {
    // Run 199's record is not whole after a day; run 200's is, and its reviews are still to be read.
    const run = world({ age: 3 * HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)] }), other = ledgerName(MONTH, "199", "1", "pending", 500, "batch_19");
    run.gh.runs([{ id: 199, created: ago(26 * HOUR), artifacts: [other, pendingArtifact(199, 1)] }, { id: 200, created: ago(3 * HOUR), artifacts: [MARKER(), pendingArtifact(200, 1)] }, { id: 400, created: ago(60_000), artifacts: [] }]);
    run.gh.artifact(199, pendingArtifact(199, 1), { "review-batch.json": { broken: true } });
    const { find } = run.both();
    expect(find.lane("settle.json")).toMatchObject({ cents: 500, unread: true, settled: { run: 199, attempt: 1 } });
    expect(find.output).toMatch(/^settle=memo-ledger-2026-12-r400-a1-settle\S+\nmode=wait\n$/);
    expect(find.summary).toContain("Nothing new starts here: run 200's review batch still has to be collected.");
  }, 60_000);

  it("is named in the weekly status while it waits, and after it was settled unread", () => {
    const waits = world({ age: 26 * HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)], files: {} }).step(["status"]).summary;
    expect(waits).toContain("**A paid review batch is waiting and needs a person.**");
    expect(waits).toMatch(/run 200 \(since 2026-12-17T13:00:00\.000Z, longer than a batch takes; settled unread on 2027-01-18 if no run can read it before\)/);
    expect(world({ age: HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)] }).step(["status"], { DEEPVALUE_MEMO_AI: "false" }).summary).toContain("Paid AI is off, so no run collects them.");
    const settle = settleName(MONTH, "300", "1", SETTLED, counted), run = world({ age: 5 * DAY, artifacts: [MARKER(), pendingArtifact(200, 1)] });
    run.gh.runs([{ id: 200, created: ago(5 * DAY), artifacts: [MARKER(), pendingArtifact(200, 1)] }, { id: 300, created: ago(DAY), artifacts: [settle] }]);
    run.gh.artifact(300, settle, { "settle.json": { name: settle, settled: SETTLED, cents: counted, note: "settled unread at what the run counted: its record is not whole", unread: true } });
    const after = run.step(["status"]).summary;
    expect(after).toContain(`**Paid reviews never read:** run 200's, settled by run 300 at $${(counted / 100).toFixed(2)} (settled unread at what the run counted: its record is not whole).`);
    expect(after).not.toContain("not yet collected");
  }, 90_000);
});

describe("a month whose ledger cannot be verified", () => {
  it("has nothing read, proposed or settled, and its batch is collected once it can be", () => {
    for (const age of [2 * HOUR, 26 * HOUR, 32 * DAY]) {
      const artifacts = [MARKER(), pendingArtifact(200, 1)], run = world({ age, artifacts, unverifiable: true }), { find, read } = run.both(true);
      expect(read).toBeNull();
      expect(find.output).toBe("mode=wait\n");
      expect(find.summary).toContain("the month's ledger cannot be verified (Run 399 attempt 1 ran a paid step and has no ledger record)");
      expect(readdirSync(join(run.root, "lane")).filter((name) => /settle|collect|again/.test(name))).toEqual([]);
    }
    // The missing record is put right: the same batch is read.
    expect(world({ age: 26 * HOUR, artifacts: [MARKER(), pendingArtifact(200, 1)] }).both().read!.output).toMatch(/mode=assemble\n$/);
  }, 90_000);
});
