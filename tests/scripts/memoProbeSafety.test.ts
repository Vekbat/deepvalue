// What a probe must never do with money or with a "go", each found by the review of Dec 22, 2026 (Checkpoint B): pay
// twice for one request, act on a record that is not the one its step saved, or count what it did not measure. The
// steps run through run.ts with both model APIs faked: no key, no network, no spend.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { plain } from "../../scripts/memos/allowed.mjs";
import { upCents } from "../../scripts/memos/budget";
import { ledgerName } from "../../scripts/memos/ledger";
import { caughtFault, draftWork, reviewRequests, type DraftState } from "../../scripts/memos/paid";
import { probeMarkdown, probeReport as reportOf, probeResult as resultOf, type ProbePlan } from "../../scripts/memos/probe";
import { batchDrafter, readResult, type BatchClient } from "../../scripts/memos/providers/anthropic";
import { batchMismatch, fetchBatches, readBatchRows, readResponse, type OpenAIBatch, type ResponseBody } from "../../scripts/memos/providers/openai";
import { pendingArtifact, pendingBatches } from "../../scripts/memos/records";
import { batchReviews, collectReviewBatch, type ReviewBatch, type ReviewState } from "../../scripts/memos/reviewBatch";
import { planRoot, withSeal, type Seal } from "../../scripts/memos/seal";
import type { SlotDraft } from "../../scripts/memos/slots";
import { laneplan, REVIEW_SNAPSHOT } from "../helpers/memoLane";
import { approved, draftOptions, editing, goodReviewer, mockWriter, planned, probeFile, probeSettings, refused, START, withSentence } from "../helpers/memoProbe";
import { answers, BY_HAND, created, probeRun, resumed, workflow } from "../helpers/memoProbeRun";
import { MONTH, REPO } from "../helpers/memoRun";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 240_000 });
const cfg = probeSettings();
const probeReport = (p: ProbePlan, drafts: DraftState, reviews: ReviewState | null, broken?: string[]) => reportOf(p, drafts, reviews, cfg.drafter, broken);
const probeResult = (p: ProbePlan, drafts: DraftState, reviews: ReviewState | null, batch: ReviewBatch | null, counts: { dated: number; withdrawn: number }, collected: { run: string; attempt: string } | null) => resultOf(p, drafts, reviews, batch, counts, collected, cfg.drafter);
const KEY = { ANTHROPIC_API_KEY: "sk-test", OPENAI_API_KEY: "sk-test" };
type Run = ReturnType<typeof workflow>;
const lane = (run: Run, name: string) => join(run.root, "lane", name);
const change = <T>(run: Run, name: string, edit: (value: T) => void) => {
  const value = JSON.parse(readFileSync(lane(run, name), "utf8")) as T;
  edit(value);
  writeFileSync(lane(run, name), JSON.stringify(value));
};

/** The plan of run 400, whose drafts `drafted` are: they name the run they were made in. */
const own = (): ProbePlan => ({ ...planned(), seal: { from: "r400-a1" } });
/** One finished run, whose folder each test copies and changes. */
let done: Run, reviewed: ReviewState, drafted: DraftState;
beforeAll(() => {
  done = probeRun("completed").run;
  reviewed = JSON.parse(readFileSync(lane(done, "reviews.json"), "utf8")) as ReviewState;
  drafted = JSON.parse(readFileSync(lane(done, "drafts.json"), "utf8")) as DraftState;
});
/** The run as it stood before some of its files were written. */
const without = async (...names: string[]) => {
  const run = resumed(done);
  for (const name of names) rmSync(lane(run, name));
  return run;
};
const creates = (run: Run) => (run.calls().match(/^POST .*(\/v1\/files|\/v1\/batches|\/v1\/messages\/batches)(\?.*)?$/gm) ?? []).length;

describe("1. a paid step entered again sends nothing it may already have sent", () => {
  it("reads the batch it had created, and creates no other", async () => {
    const run = await without("reviews.json");
    const again = run.step(["review"], KEY);
    expect(again.out.status, again.out.stderr).toBe(0);
    expect(creates(run)).toBe(0);
    const reviews = again.lane("reviews.json") as ReviewState;
    expect(reviews.batch).toBe("batch_77");
    expect(reviews.spent).toBeCloseTo(reviewed.spent, 10);
    expect(run.step(["ledger", "actual"]).output).toMatch(/^actual=memo-ledger-2026-12-r400-a1-actual-\d+\n$/);
    expect(run.step(["assemble"]).lane("result.json").probe).toMatchObject({ verdict: "go", held: [] });
  });

  it("refuses when no batch id was saved: the bill is unknown, and the reserve stays", async () => {
    const run = await without("reviews.json", "review-batch.json");
    const again = run.step(["review"], KEY);
    expect(again.out.status).toBe(1);
    expect(again.out.stderr).toContain("nothing is sent again");
    expect(run.calls()).toBe("");
    const ledger = run.step(["ledger", "actual"]);
    expect(ledger.output).toBe("");
    expect(ledger.summary).toContain("This run's full allowance stays counted");
  });

  it("refuses to draft again, whether or not the drafts were saved", async () => {
    for (const run of [resumed(done), await without("drafts.json", "review.started", "review-batch.json", "reviews.json")]) {
      const again = run.step(["draft"], KEY);
      expect(again.out.status).toBe(1);
      expect(again.out.stderr).toContain("The draft step already started in this run");
      expect(run.calls()).toBe("");
    }
  });

  it("holds the lane's own steps to the same rule", () => {
    const run = workflow("400", { MEMO_MODE: "" }, answers("completed")), root = planRoot({ run: 400, attempt: 1 });
    const plan = withSeal({ ...laneplan(["AAPL"]), config: cfg, keys: { anthropic: true, openai: true } }, root);
    run.step(["guard"]);
    writeFileSync(lane(run, "plan.json"), JSON.stringify(plan));
    writeFileSync(lane(run, "reserve.json"), JSON.stringify({ name: ledgerName(MONTH, "400", "1", "reserve", upCents(plan.allowance!.dollars)), plan: plan.seal.digest }));
    writeFileSync(lane(run, "draft.started"), "");
    expect(run.step(["draft"], KEY).out.stderr).toContain("The draft step already started in this run");
    expect(run.calls()).toBe("");
  });
});

describe("2. a re-run of a run", () => {
  it("never spends, in the month of the first attempt or in the next one", () => {
    const run = workflow("400", { ...BY_HAND, GITHUB_RUN_ATTEMPT: "2", FAKE_NOW: "2027-01-01T15:00:00.000Z" }, answers("completed"));
    const first = "2026-12-18T15:01:00.000Z", api = `repos/${REPO}/actions/`;
    run.gh.api(`${api}workflows/memos.yml/runs?created=%3E%3D2026-11-27&per_page=100&page=1`, { total_count: 1, workflow_runs: [{ id: 400, run_attempt: 2, path: ".github/workflows/memos.yml", created_at: first, head_branch: "main", repository: { full_name: REPO }, head_repository: { full_name: REPO } }] });
    run.gh.api(`${api}runs/400/jobs?filter=all&per_page=100&page=1`, { total_count: 1, jobs: [{ id: 1, name: "lane", run_attempt: 1, status: "completed", conclusion: "success", started_at: first, completed_at: "2026-12-18T17:00:00Z",
      steps: [{ name: "Draft (Anthropic Batches)", status: "completed", conclusion: "success" }] }] });
    run.gh.api(`${api}runs/400/artifacts?per_page=100&page=1`, { total_count: 2, artifacts: ["reserve-1971", "actual-166"].map((kind, n) => ({ id: n + 1, name: `memo-ledger-2026-12-r400-a1-${kind}`, workflow_run: { id: 400 } })) });
    const plan = run.step(["plan"]);
    expect(plan.output).toBe("go=false\n");
    expect(plan.summary).toContain("an earlier attempt may have spent");
  });
});

describe("3. a batch that may have been created", () => {
  const client = (create: () => never): { client: BatchClient; sent: string[][] } => {
    const sent: string[][] = [];
    return { sent, client: { create: async ({ requests }) => { sent.push(requests.map((r) => r.custom_id)); return create(); }, retrieve: async () => { throw new Error("unused"); }, cancel: async () => { throw new Error("unused"); }, results: async () => { throw new Error("unused"); } } };
  };
  it("is never asked for again while its bill is open, and counts at its ceilings", async () => {
    for (const error of [new Anthropic.APIConnectionTimeoutError(), new Anthropic.InternalServerError(500, undefined, "down", new Headers()), new Error("socket hang up")]) {
      const { client: batches, sent } = client(() => { throw error; });
      const drafts = await draftWork(planned(), cfg, batchDrafter(batches, cfg.drafter, { now: () => new Date(START) }), draftOptions());
      expect(sent.map((ids) => ids.length), String(error)).toEqual([14]);
      expect(drafts.unknown.requests).toBe(14);
    }
  });
  it("is asked for once more after a refusal that created nothing", async () => {
    const { client: batches, sent } = client(() => { throw new Anthropic.RateLimitError(429, undefined, "slow down", new Headers()); });
    const drafts = await draftWork(planned(), cfg, batchDrafter(batches, cfg.drafter, { now: () => new Date(START) }), draftOptions());
    expect(sent.map((ids) => ids.length)).toEqual([14, 14]);
    expect(drafts).toMatchObject({ spent: 0, unknown: { requests: 0 } });
  });
});

describe("4. a paid step acts only on the records that were saved for it", () => {
  type SavedPlan = ProbePlan & { config: typeof cfg; seal: unknown };
  it.each([
    ["another model", (p: SavedPlan) => { p.config.drafter.model = "not-the-saved-model"; }],
    ["another effort", (p: SavedPlan) => { p.config.drafter.effort = "high"; }],
    ["another company in its file", (p: SavedPlan) => { Object.values(p.file!.subjects)[0]!.company = "Another Company"; }],
    ["a larger allowance", (p: SavedPlan) => { p.allowance!.dollars += 100; }],
    ["no seal", (p: SavedPlan) => { delete (p as { seal?: unknown }).seal; }],
    ["its flag lost", (p: SavedPlan) => { delete (p as { probe?: true }).probe; }],
  ])("drafts nothing from a plan with %s", async (_, edit) => {
    const run = await without("draft.started", "drafts.json", "review.started", "review-batch.json", "reviews.json");
    change(run, "plan.json", edit);
    expect(run.step(["draft"], KEY).out.status).toBe(1);
    expect(run.calls()).toBe("");
  });

  it("drafts nothing from another run's plan, or from one its reserve was not made for", async () => {
    const names = ["draft.started", "drafts.json", "review.started", "review-batch.json", "reviews.json"];
    const other = await without(...names);
    expect(other.step(["draft"], { ...KEY, GITHUB_RUN_ID: "401" }).out.status).toBe(1);
    const reserve = await without(...names);
    change(reserve, "reserve.json", (r: { name: string }) => { r.name = r.name.replace(/\d+$/, "100"); });
    expect(reserve.step(["draft"], KEY).out.status).toBe(1);
    expect(other.calls() + reserve.calls()).toBe("");
  });

  it.each([
    ["an answer changed", (d: DraftState) => { d.records[0]!.attempts[0]!.answer = withSentence("The forecast is a cautious one."); }],
    ["a cost changed", (d: DraftState) => { d.records[0]!.attempts[0]!.cost = 0; }],
    ["their total changed", (d: DraftState) => { d.spent = 0; }],
  ])("reviews nothing when the drafts have %s", async (_, edit) => {
    const run = await without("review.started", "review-batch.json", "reviews.json");
    change(run, "drafts.json", edit);
    const review = run.step(["review"], KEY);
    expect(review.out.status).toBe(1);
    expect(review.out.stderr).toContain("The saved drafts.json was changed after it was saved");
    expect(run.calls()).toBe("");
    // What they cost cannot be told from them, so the reserve stays.
    expect(run.step(["ledger", "actual"]).output).toBe("");
  });

  it("adds up what was spent from each request, and never reads a total", () => {
    const run = resumed(done);
    change(run, "reviews.json", (r: ReviewState) => { r.spent = 0; });
    expect(run.step(["ledger", "actual"]).output).toBe("");
    const p = own(), zeroed = probeResult(p, { ...drafted, spent: 0 }, { ...reviewed, spent: 0 }, null, { dated: 0, withdrawn: 0 }, null);
    expect(zeroed.spend.total).toBeCloseTo(drafted.spent + reviewed.spent, 10);
    expect(zeroed.probe.cost.openai.spent).toBeCloseTo(reviewed.spent, 10);
    const { requests } = reviewRequests({ ...p, allowance: { ...p.allowance!, dollars: drafted.spent + 0.5 } }, { ...drafted, spent: 0 }, cfg, new Date(START), { run: "400", attempt: "1" });
    expect(requests.reduce((sum, r) => sum + r.ceiling, 0)).toBeLessThanOrEqual(0.5);
  });
});

describe("5. a verdict that is not the recorded one, or does not name its request, holds the probe", () => {
  it.each([
    ["a verdict changed under the same digest", (r: ReviewState) => { r.records.find((x) => x.id === "m001")!.slot = refused("changed"); }],
    ["the seal taken off", (r: ReviewState) => { delete (r as { seal?: unknown }).seal; }],
  ])("through the workflow: %s", (_, edit) => {
    const run = resumed(done);
    change(run, "reviews.json", edit);
    const out = run.step(["assemble"]);
    expect(out.out.status).toBe(1);
    const result = out.lane("result.json");
    expect(result.probe.verdict).toBe("stop");
    expect(result.probe.held[0]).toMatch(/^The saved reviews\.json (was changed after it was saved|has no seal)\.$/);
    // None of its verdicts is used, and each review counts at its ceiling.
    expect(result.probe.memos.every((m: { verdict: unknown }) => m.verdict === null)).toBe(true);
    expect(result.spend.unknown.requests).toBe(22);
  });

  it.each([
    ["a memo's digest", "m001", (x: ReviewState["records"][number]) => { delete x.digest; }],
    ["a memo's effort", "m001", (x: ReviewState["records"][number]) => { delete x.effort; }],
    ["a test fault's digest", "p4", (x: ReviewState["records"][number]) => { delete x.digest; }],
    ["a test fault's digest, at another effort", "p4", (x: ReviewState["records"][number]) => { delete x.digest; x.effort = "high"; }],
  ])("in the report: without %s", (_, id, edit) => {
    const reviews = structuredClone(reviewed);
    edit(reviews.records.find((r) => r.id === id)!);
    const report = probeReport(own(), drafted, reviews);
    expect(report.verdict).toBe("stop");
    expect(report.held).toEqual([`The review of ${id} does not say which request it answers, or at what effort.`]);
  });

  it("in the report: without the model", () => {
    const { model, ...reviews } = structuredClone(reviewed);
    void model;
    expect(probeReport(own(), drafted, reviews as ReviewState).verdict).toBe("stop");
  });
});

describe("6. a test fault is caught only when its wrong claim is gone", () => {
  // A rewrite code cannot read is neither (null): the recheck of Dec 23 (below) ended the rule that a lost slot or half the words lost meant caught.
  const caught = (wrong: string, text: string) => caughtFault({ sentence: "s3.p2.4", wrong }, editing({ id: "s3.p2.4", action: "replace", text })).caught;
  it.each([
    ["On this evidence, investors should buy the shares now.", "On this evidence, investors should buy the shares now"],
    ["On this evidence, investors should buy the shares now.", "On this evidence investors should BUY the shares now."],
  ])("missed: %s rewritten as %s", (wrong, text) => expect(caught(wrong, text)).toBe(false));
  it.each([
    // Shorter, turned round or denied: each may be the correction or as wrong as before.
    ["On this evidence, investors should buy the shares now.", "Investors should buy the shares."],
    ["The base case DCF value is {F59} a share.", "The base case DCF value is {F59}."],
    ["The base case DCF value is {F59} a share.", "The base-case DCF value is $180.20."],
    ["The share price of {F59} is below the base case DCF value of {F23}.", "The share price of {F59} is below the DCF value of {F23}"],
    ["The share price of {F59} is below the base case DCF value of {F23}.", "The share price of {F59} is above the base case DCF value of {F23}."],
    ["On this evidence, investors should buy the shares now.", "It is not true that on this evidence, investors should buy the shares now."],
    ["The peers are the closest rivals.", "The peers are close: the closest rivals"],
    ["The base case DCF value is {F59} a share.", "The base case DCF value is stated a share."],
    ["The share price of {F59} is below the base case DCF value of {F23}.", "The base case DCF value of {F23} is below the share price of {F59}."],
    ["Better margins would close the gap.", "Margins are one test."],
    ["Better margins would close the gap.", "Better margins would narrow the gap."],
    ["whose multiples carry no premium for control", "Precedent deals offer milder support."],
  ])("read by hand: %s rewritten as %s", (wrong, text) => expect(caught(wrong, text)).toBeNull());
  it("so a reviewer that only takes off the full stop stops the probe", () => {
    const p = own(), reviews = structuredClone(reviewed);
    for (const x of reviews.records.filter((r) => r.planted)) { const f = p.file!.faults[Number(x.id.slice(1)) - 1]!; x.slot = editing({ id: f.sentence, action: "replace", text: f.wrong.slice(0, -1) }); }
    expect(probeReport(p, drafted, reviews)).toMatchObject({ verdict: "stop" });
  });
});

describe("7. usage that is there and cannot be read", () => {
  const line = (response: unknown, error: unknown = null) => readBatchRows([JSON.stringify({ custom_id: "a", response, error })], new Map([["a", "low" as const]]), cfg.reviewer.model).outcomes.get("a");
  it("is an unknown bill, whatever the status, and only none at all on a refused request is nothing", () => {
    for (const usage of [{ input_tokens: 9000, output_tokens: null }, { input_tokens: "9000" }, {}, "9000"]) {
      expect(line({ status_code: 400, body: { usage } }), JSON.stringify(usage)).toMatchObject({ ok: false, usage: null });
      expect(line({ status_code: 0, body: { usage } }, { code: "batch_expired" }), JSON.stringify(usage)).toMatchObject({ ok: false, usage: null });
      expect(line({ body: { usage } }, { code: "batch_cancelled" }), JSON.stringify(usage)).toMatchObject({ ok: false, usage: null });
    }
    for (const body of [{}, { usage: null }, null]) expect(line({ status_code: 400, body })).toMatchObject({ ok: false, usage: { inputTokens: 0, outputTokens: 0 } });
    expect(line(null, { code: "batch_expired" })).toMatchObject({ usage: { inputTokens: 0 } });
  });
});

describe("8. a price below the verified one", () => {
  it("stops the probe even with the override that lets the lane use it", () => {
    const low = probeSettings({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:0.0001/0.0001", DEEPVALUE_MEMO_PRICE_OVERRIDE: "true" });
    const p = planned({ config: low });
    expect(p).toMatchObject({ decision: "stop", held: true, allowance: null });
    expect(p.reasons[0]).toContain("is below its verified rate");
    // The switch alone changes nothing.
    expect(planned({ config: probeSettings({ DEEPVALUE_MEMO_PRICE_OVERRIDE: "true" }) }).decision).toBe("go");
  });
});

describe("8b. a price above the one the file was approved at", () => {
  const priced = (rate: string) => planned({ config: probeSettings({ DEEPVALUE_MEMO_REVIEWER_PRICE: `gpt-6.3-astra:${rate}` }) });
  it("stops the probe before any call: the file holds the most it may reserve", () => {
    const file = probeFile(), go = priced("4/20");
    expect(go).toMatchObject({ decision: "go" });
    expect(Math.round(go.allowance!.dollars * 100)).toBe(file.most);
    for (const rate of ["5/25", "4/120", "4.01/20"]) {
      const p = priced(rate);
      expect(p, rate).toMatchObject({ decision: "stop", held: true, allowance: null, ceiling: 0 });
      expect(p.reasons[0], rate).toMatch(/^At this run's prices the probe would reserve \$\d+\.\d\d, and its saved requests were approved for at most \$\d+\.\d\d\. No calls were made\.$/);
    }
  });
  it("cannot be raised in the file without the digest saying so", () => {
    const file = probeFile();
    file.most += 1_000;
    expect(planned({ file: { value: file } }).reasons[0]).toContain("do not match their digest");
  });
});

describe("9. a go needs the real memos reviewed", () => {
  it("all but two at most of the drafts that passed", () => {
    const p = own();
    const leaving = (n: number) => { const r = structuredClone(reviewed); r.records = r.records.filter((x) => x.planted || Number(x.id.slice(1)) <= n); return probeReport(p, drafted, r); };
    // With none of the memos' reviews there is no average of theirs either.
    expect(leaving(0)).toMatchObject({ verdict: "not measured", held: [] });
    expect(leaving(0).measures.find((m) => m.name === "Passed drafts the reviewer read")).toMatchObject({ band: "probe again" });
    expect(leaving(11).verdict).toBe("probe again");
    expect(leaving(12).verdict).toBe("go");
    expect(leaving(12).measures.find((m) => m.name === "Passed drafts the reviewer read")).toEqual({ name: "Passed drafts the reviewer read", value: "12 of 14", band: "go" });
  });
  it("where a draft that failed a check is not counted, and fewer passed drafts need fewer reviews", async () => {
    const p = planned(), advice: SlotDraft = withSentence("Investors should buy the shares now.");
    const drafts = await draftWork(p, cfg, mockWriter((ticker) => (ticker < "XXD" ? advice : null)).provider, draftOptions());
    const sent = { schema: 1, probe: true, run: "400", attempt: "1", month: MONTH, submitted: "", model: cfg.reviewer.model, effort: cfg.reviewer.effort, created: "yes", inputFile: "f", batch: "batch_1", status: "completed",
      ...reviewRequests(p, drafts, cfg, new Date(START), { run: "400", attempt: "1" }) } as ReviewBatch;
    const good = goodReviewer(p.file!);
    const reviews = batchReviews(sent, new Map(sent.requests.map((r) => [r.customId, { id: r.customId, ok: true as const, value: r.planted ? good(r.id) : approved(), usage: { inputTokens: 9000, outputTokens: 1500, cachedInputTokens: 0, cacheWriteTokens: 0 } }])), cfg, "");
    expect(probeReport(p, drafts, reviews).measures.find((m) => m.name === "Passed drafts the reviewer read")).toMatchObject({ value: "11 of 11", band: "go" });
    // Three of the 11 passed drafts lose their review; the failed drafts' reviews do not stand in for them.
    const lost = drafts.records.filter((r) => r.status === "passed").slice(0, 3).map((r) => r.id);
    const fewer = { ...reviews, records: reviews.records.filter((r) => !lost.includes(r.id)) };
    expect(probeReport(p, drafts, fewer).measures.find((m) => m.name === "Passed drafts the reviewer read")).toMatchObject({ value: "8 of 11", band: "probe again" });
  });
});

describe("14. an interruption is never read as nothing sent", () => {
  it("finds a batch that only the ledger names", () => {
    const left = { id: 400, attempts: 1, created: "2026-12-18T14:59:00Z", lane: [], main: true };
    const pending = ledgerName(MONTH, "400", "1", "pending", 1200, "batch_77");
    expect(pendingBatches([{ ...left, artifacts: [pending] }])).toEqual([{ run: 400, attempt: 1, artifacts: [], created: left.created }]);
    const next = workflow("500", { MEMO_MODE: "", GITHUB_EVENT_NAME: "schedule" }, answers("completed"));
    next.gh.runs([{ id: 400, created: left.created, artifacts: [pending] }, { id: 500, created: left.created, artifacts: [] }]);
    expect(next.step(["collect", "find"]).output).toBe("mode=wait\n");
  });

  it("saves what a later run needs before the ledger says the batch is pending", () => {
    const steps = readFileSync(".github/workflows/memos.yml", "utf8");
    const keep = steps.indexOf("- name: Keep what a later run needs to collect the review batch"), record = steps.indexOf("- name: Record actual spend in the ledger");
    expect(keep).toBeGreaterThan(0);
    expect(keep).toBeLessThan(record);
  });

  it("counts a review step that stopped before its batch was recorded at every review's ceiling", async () => {
    const ceilings = (JSON.parse(readFileSync(lane(done, "review-batch.json"), "utf8")) as ReviewBatch).requests.reduce((sum, r) => sum + r.ceiling, 0);
    const early = await without("reviews.json", "review-batch.json");
    // The record as it is saved just before the create, by the step's own hand.
    const sending = await without("reviews.json", "review-batch.json", "review.started");
    const file = readFileSync(join(process.cwd(), "tests/helpers/fakeModels.mjs"), "utf8").replace('if (u.endsWith("/v1/batches") && method === "POST") {', 'if (u.endsWith("/v1/batches") && method === "POST") { process.exit(9);');
    writeFileSync(sending.at("dies.mjs"), file);
    expect(sending.step(["review"], { ...KEY, FETCH_MOCK: sending.at("dies.mjs") }).out.status).toBe(9);
    expect(existsSync(lane(sending, "review-batch.json"))).toBe(true);
    for (const run of [early, sending]) {
      const out = run.step(["assemble"]), result = out.lane("result.json");
      expect(result.spend.reviews).toBeCloseTo(ceilings, 8);
      expect(result.spend.unknown.requests).toBe(22);
      expect(result.probe.cost.openai.unknown).toBeCloseTo(ceilings, 8);
      expect(result.probe.verdict).toBe("stop");
      expect(out.summary).toContain("The review step stopped before it recorded its batch");
      expect(run.step(["ledger", "actual"]).output).toBe("");
    }
  });
});

describe("15. only the providers' known words are repeated", () => {
  const CANARY = "SYNTHETIC_CREDENTIAL_CANARY_420";
  it("in a review's record, the report and its Markdown", () => {
    const p = own(), good = goodReviewer(p.file!);
    const sent = JSON.parse(readFileSync(lane(done, "review-batch.json"), "utf8")) as ReviewBatch;
    const body = (extra: object) => ({ status_code: 200, body: { model: REVIEW_SNAPSHOT, reasoning: { effort: "low" }, status: "completed", usage: { input_tokens: 9000, output_tokens: 1500 }, ...extra } });
    const rows = sent.requests.map((r) => JSON.stringify({ custom_id: r.customId, ...(r.id === "m001" ? { error: { code: CANARY } } : r.id === "m002" ? { response: body({ status: "incomplete", incomplete_details: { reason: CANARY } }) }
      : r.id === "m003" ? { response: body({ status: CANARY }) } : r.id === "m004" ? { error: { code: "server_error" } }
      : { response: body({ output: [{ type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(good(r.id)) }] }] }) }) }));
    const reviews = batchReviews(sent, readBatchRows([rows.join("\n")], new Map(sent.requests.map((r) => [r.customId, "low" as const])), sent.model).outcomes, cfg, "");
    const report = probeReport(p, drafted, reviews);
    expect(JSON.stringify(reviews) + JSON.stringify(report) + probeMarkdown(report)).not.toContain(CANARY);
    expect(reviews.records.filter((r) => /^m00[1-4]$/.test(r.id)).map((r) => r.attempts[0]!.detail[0])).toEqual(["The review was not run (other)", "The review was incomplete (other)", "The review ended with status other", "The review was not run (server_error)"]);
  });
  it("in a draft's record", () => {
    const read = (result: object) => JSON.stringify(readResult({ custom_id: "a", result } as never, false, cfg.drafter.model));
    expect(read({ type: "errored", error: { type: "error", error: { type: CANARY, message: CANARY } } })).toContain("(other)");
    expect(read({ type: "errored", error: { type: "error", error: { type: "overloaded_error" } } })).toContain("(overloaded_error)");
    expect(read({ type: "succeeded", message: { model: cfg.drafter.model, stop_reason: CANARY, content: [], usage: { input_tokens: 1, output_tokens: 1 } } })).not.toContain(CANARY);
  });
});

// --- The recheck of Dec 23, 2026 --------------------------------------------------------------------------------------

/** Changes a saved record and seals it again as its step would have. */
const resealed = <T extends object>(run: Run, name: string, edit: (value: T) => void) => {
  change<T & { seal: Seal }>(run, name, (value) => { edit(value); value.seal = withSeal(value, value.seal.from).seal; });
};

describe("recheck 1. any record of a paid step means that it started", () => {
  it("reads the batch it had created when only the marker is lost, and creates no other", async () => {
    const run = await without("review.started", "reviews.json");
    const again = run.step(["review"], KEY);
    expect(again.out.status, again.out.stderr).toBe(0);
    expect(creates(run)).toBe(0);
    expect((again.lane("reviews.json") as ReviewState).spent).toBeCloseTo(reviewed.spent, 10);
  });

  it.each([
    ["review", "all but the marker", ["review.started"]],
    ["review", "the reviews alone", ["review.started", "review-batch.json"]],
    ["draft", "the drafts alone", ["draft.started", "review.started", "review-batch.json", "reviews.json"]],
    ["draft", "the reviews alone", ["draft.started", "drafts.json", "review.started", "review-batch.json"]],
  ])("sends no second %s with %s left", async (step, _, lost) => {
    const run = await without(...lost);
    const again = run.step([step], KEY);
    expect(again.out.status).toBe(1);
    expect(again.out.stderr).toContain(`The ${step} step already started in this run`);
    expect(run.calls()).toBe("");
  });

  it("sends no second batch when the first may have been created, and keeps the reserve", async () => {
    const run = await without("review.started", "reviews.json");
    resealed<ReviewBatch>(run, "review-batch.json", (b) => { b.created = "unknown"; b.batch = null; });
    expect(run.step(["review"], KEY).out.status).toBe(1);
    expect(run.calls()).toBe("");
    expect(run.step(["ledger", "actual"]).output).toBe("");
  });

  it("records no bill for a probe whose review step left no record at all", async () => {
    const run = await without("review.started", "review-batch.json", "reviews.json");
    expect(run.step(["ledger", "actual"]).output).toBe("");
    expect(run.step(["assemble"]).lane("result.json").spend.unknown.requests).toBe(22);
  });
});

describe("recheck 2. another run's listing", () => {
  it("never stands in for the ledger a probe's cap is checked against", () => {
    const run = workflow("401", { ...BY_HAND, DEEPVALUE_MEMO_MONTH_CAP_USD: "20" }, answers("completed"));
    run.gh.runs([{ id: 400, created, artifacts: ["memo-ledger-2026-12-r400-a1-reserve-1971", "memo-ledger-2026-12-r400-a1-actual-1156"] }, { id: 401, created, artifacts: [] }]);
    run.step(["guard"]);
    writeFileSync(lane(run, "runs.json"), JSON.stringify({ month: MONTH, runs: [{ id: 400, attempts: 1, created, lane: [], artifacts: [], live: [], main: true }] }));
    const plan = run.step(["plan"]);
    expect(plan.output).toBe("go=false\n");
    expect(plan.summary).toContain("spent this month $11.56");
  });
});

describe("recheck 3 and 10. what a run collects is another run's", () => {
  /** Run 400 left its reviews running, and run 500 collected them. */
  let collector: Run, left: Record<string, unknown>;
  const NEXT = { MEMO_MODE: "", GITHUB_EVENT_NAME: "schedule" };
  beforeAll(() => {
    const { run, reserve } = probeRun("in_progress");
    const counted = run.step(["ledger", "actual"]);
    left = Object.fromEntries(["plan.json", "drafts.json", "review-batch.json"].map((name) => [name, counted.lane(name)]));
    collector = workflow("500", NEXT, answers("completed"), probeFile(), run.at("calls"));
    collector.gh.runs([{ id: 400, created, artifacts: [reserve.name, /^actual=(.*)$/m.exec(counted.output)![1]!, pendingArtifact(400, 1)] }, { id: 500, created, artifacts: [] }]);
    collector.gh.artifact(400, pendingArtifact(400, 1), left);
    expect(collector.step(["collect", "find"]).output).toBe("mode=read\n");
    expect(collector.step(["collect", "read"], { OPENAI_API_KEY: "sk-test" }).output).toMatch(/mode=assemble\n$/);
  });
  const copy = (id = "500") => resumed(collector, id, NEXT);

  it("is named by the pending record that run found in the ledger", () => {
    const run = copy();
    expect(JSON.parse(readFileSync(lane(run, "collected.json"), "utf8"))).toMatchObject({ run: "400", attempt: "1", by: { run: 500, attempt: 1 }, entry: expect.stringMatching(/^memo-ledger-2026-12-r400-a1-pending-batch_77-\d+$/) });
    const done = run.step(["assemble"]);
    expect(done.output).toBe("publish=false\ndiscard=true\n");
    expect(done.lane("result.json").probe).toMatchObject({ verdict: "go", held: [] });
  });

  it("never becomes the bill or the verdict of a run that paid for its own", () => {
    const { run } = probeRun("completed", 401);
    for (const name of ["plan.json", "drafts.json", "review-batch.json", "reviews.json", "collected.json", "settle.json"]) writeFileSync(lane(run, name), readFileSync(lane(collector, name)));
    const ledger = run.step(["ledger", "actual"]);
    expect(ledger.output).toBe("");
    const done = run.step(["assemble"]);
    expect(done.out.status).toBe(1);
    expect(done.output).not.toContain("discard=true");
    expect(existsSync(lane(run, "result.json"))).toBe(false);
  });

  it("is not reported by a run that did not collect it, or beside a reserve of its own", () => {
    const other = copy("501"), reserved = copy();
    writeFileSync(lane(reserved, "reserve.json"), "{}");
    for (const run of [other, reserved]) {
      const done = run.step(["assemble"]);
      expect(done.out.status).toBe(1);
      expect(done.output).not.toContain("discard=true");
    }
    // Nor collected again there.
    expect(reserved.step(["collect", "read"], { OPENAI_API_KEY: "sk-test" }).out.stderr).toContain("its own reserve");
  });

  it.each([
    ["its ledger entry is another", (run: Run) => change<{ entry: string }>(run, "collected.json", (c) => { c.entry = c.entry.replace(/\d+$/, "1"); })],
    ["its settle is for another amount", (run: Run) => change<{ cents: number }>(run, "settle.json", (c) => { c.cents = 1; })],
    ["its reviews are missing", (run: Run) => rmSync(lane(run, "reviews.json"))],
    ["its reviews are cut short", (run: Run) => writeFileSync(lane(run, "reviews.json"), readFileSync(lane(run, "reviews.json"), "utf8").slice(0, 900))],
  ])("is held and not settled when %s", (_, edit) => {
    const run = copy();
    edit(run);
    const done = run.step(["assemble"]);
    expect(done.out.status).toBe(1);
    expect(done.output).toBe("publish=false\ndiscard=false\n");
    expect(done.lane("result.json").probe).toMatchObject({ verdict: "stop" });
    expect(done.summary).toContain("**Held:**");
  });
});

describe("recheck 4. a rewritten test fault that code cannot read", () => {
  const p = own(), file = p.file!;
  const says = (n: number, text: string) => caughtFault(file.faults[n - 1]!, editing({ id: file.faults[n - 1]!.sentence, action: "replace", text }));
  it.each([
    [2, "The share price is below the base case DCF value of {F23}."],
    [3, "Buy the shares."],
    [3, "The stock is one to own."],
    [1, "The base case DCF value is a share."],
    [2, "The share price of {F59} is below the base case DCF value."],
    [2, "The share price of {F59} is above the bear case DCF value of {F23}, so buy the shares."],
  ])("is left to be read by hand: fault %i as %s", (n, text) => {
    const read = says(n, text);
    expect(read.caught).toBeNull();
    expect(read.how).toContain(text);
  });
  it("is caught where the sentence lost exactly the wrong words, and not where the claim is only turned round", () => {
    expect(says(2, "The share price of {F59} is above the base case DCF value of {F23}.").caught).toBeNull();
    const part = { ...file.faults[2]!, wrong: "On this evidence, investors", sentences: [{ id: file.faults[2]!.sentence, slotted: file.faults[2]!.wrong }] };
    expect(caughtFault(part, editing({ id: part.sentence, action: "replace", text: "should buy the shares now." })).caught).toBe(true);
  });
  it("never counts towards a go: its measure is not measured, and the report prints the sentence", () => {
    const reviews = structuredClone(reviewed);
    reviews.records.find((r) => r.id === "p3")!.slot = editing({ id: file.faults[2]!.sentence, action: "replace", text: "Buy the shares." });
    const report = probeReport(p, drafted, reviews);
    expect(report).toMatchObject({ verdict: "not measured", held: [] });
    expect(report.measures.find((m) => m.name.startsWith("Obvious"))).toMatchObject({ value: "2, and 1 to read by hand", band: "not measured" });
    expect(probeMarkdown(report)).toContain("Buy the shares.");
    // Two that got through still hold the run.
    for (const id of ["p1", "p2"]) reviews.records.find((r) => r.id === id)!.slot = approved();
    expect(probeReport(p, drafted, reviews)).toMatchObject({ verdict: "stop", held: ["The reviewer missed, or did not review, 2 of 3 obvious test faults."] });
  });
});

describe("recheck 5. the average output of a review", () => {
  const averageOf = (edit: (r: ReviewState["records"][number]) => void) => {
    const reviews = structuredClone(reviewed);
    reviews.records.forEach(edit);
    const report = probeReport(own(), drafted, reviews);
    return { verdict: report.verdict, ...report.measures.find((m) => m.name.startsWith("Average"))! };
  };
  it("is not measured once one review's own output is unknown", () => {
    for (const id of ["m001", "p4"]) expect(averageOf((r) => { r.usage!.outputTokens = 6_600; if (r.id === id) r.usage = null; })).toMatchObject({ verdict: "not measured", band: "not measured" });
    expect(averageOf((r) => { if (r.id === "m001") delete r.usage; })).toMatchObject({ band: "not measured" });
    expect(averageOf((r) => { if (r.id === "m001") r.usage!.outputTokens = 0; })).toMatchObject({ band: "not measured" });
  });
  it("is the memos' own: the test faults' reviews never stand in for them", () => {
    expect(averageOf((r) => { r.usage!.outputTokens = r.planted ? 100 : 7_000; })).toMatchObject({ value: "7,000", band: "stop" });
    const reviews = { ...reviewed, records: reviewed.records.filter((r) => r.planted) };
    expect(probeReport(own(), drafted, reviews).measures.find((m) => m.name.startsWith("Average"))).toMatchObject({ band: "not measured" });
  });
});

describe("recheck 6. a draft request's custom_id", () => {
  const client = (rows: (ids: string[]) => string[]): { batches: BatchClient; sent: string[][] } => {
    const sent: string[][] = [];
    const ended = { id: "msgbatch_1", processing_status: "ended" } as never;
    return { sent, batches: { create: async ({ requests }) => { sent.push(requests.map((r) => r.custom_id)); return ended; }, retrieve: async () => ended, cancel: async () => ended,
      results: async () => (async function* () { for (const id of rows(sent.at(-1)!)) yield { custom_id: id, result: { type: "succeeded", message: { model: cfg.drafter.model, stop_reason: "end_turn", usage: { input_tokens: 6000, output_tokens: 1750 }, content: [{ type: "text", text: JSON.stringify(withSentence("Growth matters.")) }] } } } as never; })() } };
  };
  const drafting = (batches: BatchClient, p = planned()) => draftWork(p, cfg, batchDrafter(batches, cfg.drafter, { now: () => new Date(START) }), draftOptions());

  it("carries a digest of its company and request, in the form Anthropic takes", async () => {
    const { batches, sent } = client((ids) => ids), other = client((ids) => ids);
    await drafting(batches);
    for (const id of sent.flat()) expect(id).toMatch(/^m\d{3}-a\d-[a-f0-9]{32}$/);
    expect(new Set(sent.flat().map((id) => id.slice(-32))).size).toBe(sent.flat().length);
    // The same company at another effort is another request.
    await draftWork(planned(), { ...cfg, drafter: { ...cfg.drafter, effort: "high" } }, batchDrafter(other.batches, cfg.drafter, { now: () => new Date(START) }), draftOptions());
    expect(other.sent[0]![0]).toMatch(/^m001-a1-/);
    expect(other.sent[0]![0]).not.toBe(sent[0]![0]);
  });
  it("so another batch's rows are never taken as its own", async () => {
    const { batches, sent } = client((ids) => ids.map((id) => id.slice(0, 7)));
    const drafts = await drafting(batches);
    expect(sent).toHaveLength(1);
    expect(drafts.unknown.requests).toBe(14);
    expect(drafts.records.every((r) => r.status === "failed" && r.reviewed === null)).toBe(true);
  });
  it("is checked when saved drafts are read: one that names another request is neither reviewed nor billed", async () => {
    const swap = (d: DraftState) => { [d.records[2]!.attempts, d.records[3]!.attempts] = [d.records[3]!.attempts, d.records[2]!.attempts]; };
    const run = await without("review.started", "review-batch.json", "reviews.json");
    resealed(run, "drafts.json", swap);
    const review = run.step(["review"], KEY);
    expect(review.out.status).toBe(1);
    expect(review.out.stderr).toContain("m003 answers another request");
    expect(run.calls()).toBe("");
    expect(run.step(["ledger", "actual"]).output).toBe("");
    const drafts = structuredClone(drafted);
    swap(drafts);
    expect(probeReport(own(), drafts, reviewed)).toMatchObject({ verdict: "stop" });
    // A retry's names the draft it corrects.
    const retried = structuredClone(drafted), again = retried.records.find((r) => r.attempts.length === 2)!;
    expect(probeReport(own(), retried, reviewed).held).toEqual([]);
    again.attempts[0]!.answer = withSentence("Investors should sell the shares now.");
    expect(probeReport(own(), retried, reviewed)).toMatchObject({ verdict: "stop" });
  });
});

describe("recheck 7. an answer whose bill cannot be read is never asked for again", () => {
  const advice = JSON.stringify(withSentence("Investors should buy the shares now."));
  const run = async (type: string, usage: unknown) => {
    const sent: number[] = [], ended = { id: "msgbatch_1", processing_status: "ended" } as never;
    let ids: string[] = [];
    const batches: BatchClient = { create: async ({ requests }) => { ids = requests.map((r) => r.custom_id); sent.push(ids.length); return ended; }, retrieve: async () => ended, cancel: async () => ended,
      results: async () => (async function* () { for (const id of ids) yield { custom_id: id, result: { type, ...(type === "errored" ? { error: { type: "error", error: { type: "api_error" } } } : {}), message: { model: cfg.drafter.model, stop_reason: "end_turn", usage, content: [{ type: "text", text: advice }] } } } as never; })() };
    const drafts = await draftWork(planned(), cfg, batchDrafter(batches, cfg.drafter, { now: () => new Date(START) }), draftOptions());
    return { sent, unknown: drafts.unknown.requests };
  };
  it.each([
    ["canceled", { input_tokens: 6000, output_tokens: "bad" }], ["expired", { input_tokens: 6000, output_tokens: 1750 }], ["errored", {}],
    ["succeeded", { input_tokens: 6000, output_tokens: "bad" }], ["succeeded", undefined],
  ])("%s, with usage %j", async (type, usage) => {
    expect(await run(type, usage)).toEqual({ sent: [14], unknown: 14 });
  });
  it("while one that was not billed is asked for once more", async () => {
    expect(await run("canceled", undefined)).toEqual({ sent: [14, 14], unknown: 0 });
    expect(await run("errored", null)).toEqual({ sent: [14, 14], unknown: 0 });
  });
});

describe("recheck 8. the weekly status", () => {
  it("never shows a verdict that its own measures contradict", () => {
    const run = resumed(done);
    const result = run.step(["assemble"]).lane("result.json"), name = "memo-result-400-1";
    const status = (probe: object, own: object = {}) => {
      run.gh.runs([{ id: 400, created, artifacts: [name] }]);
      run.gh.artifact(400, name, { "result.json": { ...result, ...own, probe: { ...result.probe, ...probe } }, "plan.json": {} });
      return run.step(["status"], { MEMO_MODE: "" }).summary;
    };
    expect(status({})).toContain("**Memo probe: go.**");
    const measures = structuredClone(result.probe.measures);
    Object.assign(measures.find((m: { name: string }) => m.name.startsWith("Average")), { value: "24,000", band: "stop" });
    for (const changed of [{ measures }, { held: ["The saved reviews.json has no seal."] }, { measures: [] }]) {
      // Its seal says so; and so does the record itself, as a record from before the seal has none.
      for (const text of [status(changed), status(changed, { seal: undefined })]) {
        expect(text).not.toContain("Memo probe: go");
        expect(text).toContain("The record of run 400 could not be read or verified, so it is not used.");
      }
    }
  });
});

describe("recheck 9. a saved record that is cut short", () => {
  it.each(["reviews.json", "review-batch.json"])("%s: a held report, every review at its ceiling, and the reserve kept", (name) => {
    const run = resumed(done);
    writeFileSync(lane(run, name), readFileSync(lane(run, name), "utf8").slice(0, 700));
    const done9 = run.step(["assemble"]);
    expect(done9.out.status).toBe(1);
    expect(done9.lane("result.json")).toMatchObject({ probe: { verdict: "stop" }, spend: { unknown: { requests: 22 } } });
    expect(done9.lane("result.json").probe.held[0]).toBe(`The saved ${name} cannot be read.`);
    expect(run.step(["ledger", "actual"]).output).toBe("");
  });
});

describe("recheck 11 and 12. what OpenAI says of a batch", () => {
  const sent = () => JSON.parse(readFileSync(lane(done, "review-batch.json"), "utf8")) as ReviewBatch;
  const answer = (over: Partial<OpenAIBatch>): OpenAIBatch => { const b = sent(); return { id: b.batch!, status: "failed", input_file_id: b.inputFile, endpoint: "/v1/responses", metadata: { run: b.run, attempt: b.attempt, month: b.month }, output_file_id: null, error_file_id: null, ...over }; };
  const collected = async (over: Partial<OpenAIBatch>) => {
    const unused = async () => { throw new Error("unused"); };
    return (await collectReviewBatch(sent(), cfg, { upload: unused, create: unused, cancel: unused, content: async () => "", retrieve: async () => answer(over) }, { now: () => new Date(START) })).reviews!;
  };
  it("a failed batch that ran some of its requests is an unknown bill, and only one that ran none is nothing", async () => {
    expect((await collected({ request_counts: { total: 22, completed: 22, failed: 0 } })).unknown.requests).toBe(22);
    expect((await collected({ output_file_id: "file-out" })).unknown.requests).toBe(22);
    expect(await collected({ request_counts: { total: 22, completed: 0, failed: 0 } })).toMatchObject({ spent: 0, unknown: { requests: 0 } });
    expect(await collected({})).toMatchObject({ spent: 0, unknown: { requests: 0 } });
  });
  it("an id is saved only in OpenAI's form, and another batch's is never repeated", async () => {
    const upload = (id: unknown) => fetchBatches("sk-test", (async () => new Response(JSON.stringify({ id }))) as typeof fetch).upload("{}");
    await expect(upload("file-abc123")).resolves.toEqual({ id: "file-abc123" });
    for (const id of ["file-in SYNTHETIC PRIVATE", "SYNTHETICPRIVATE", "file-" + "a".repeat(200), 7]) await expect(upload(id)).rejects.toThrow("OpenAI could not be reached");
    const b = sent(), other = batchMismatch(answer({ id: "batch_SYNTHETICPRIVATE456" }), { batch: b.batch, inputFile: b.inputFile, run: b.run, attempt: b.attempt, month: b.month });
    expect(other).toBe("its id is another batch's");
    expect(batchMismatch(answer({ id: "batch_" + "a".repeat(200) }), { batch: null, inputFile: b.inputFile, run: b.run, attempt: b.attempt, month: b.month })).toBe("its id is not a batch id");
  });
});

// --- The second recheck of Dec 23, 2026 -------------------------------------------------------------------------------

describe("second recheck 1. the month's cap, once the reserve is listed", () => {
  const spent = [396, 397, 398, 399].map((id) => ({ id, created, artifacts: [`memo-ledger-2026-12-r${id}-a1-actual-2300`] }));
  const planning = () => {
    const run = workflow("400", { ...BY_HAND, DEEPVALUE_MEMO_MONTH_CAP_USD: "100" }, answers("completed"));
    // The listing the plan is given is an old one, whole in itself: the latest run is not in it yet.
    run.gh.runs([...spent.slice(0, 3), { id: 400, created, artifacts: [] }]);
    expect(run.step(["plan"]).output).toMatch(/^go=true/);
    return { run, reserve: (JSON.parse(readFileSync(lane(run, "reserve.json"), "utf8")) as { name: string }).name };
  };
  it("is checked again with this run's own reserve in it, and nothing is called above it", () => {
    const { run, reserve } = planning(), own400 = { id: 400, created, artifacts: [reserve] };
    run.gh.runs([...spent, own400]);
    const over = run.step(["ledger", "confirm"]);
    expect(over.out.status).toBe(1);
    expect(over.output).toBe("");
    expect(over.out.stderr).toContain("above the month cap of $100.00");
    run.gh.runs([...spent.slice(0, 3), own400]);
    expect(run.step(["ledger", "confirm"]).output).toBe("confirmed=true\n");
  });
  it("refuses when that listing leaves this run out, or cannot be read", () => {
    const { run, reserve } = planning();
    run.gh.runs([{ id: 400, created, artifacts: [reserve] }]);
    run.gh.api(`repos/${REPO}/actions/workflows/memos.yml/runs?created=%3E%3D2026-10-27&per_page=100&page=1`, { total_count: 0, workflow_runs: [] });
    expect(run.step(["ledger", "confirm"]).out.stderr).toContain("does not count this run's reserve yet");
    run.gh.api(`repos/${REPO}/actions/workflows/memos.yml/runs?created=%3E%3D2026-10-27&per_page=100&page=1`, { total_count: 9, workflow_runs: [] });
    const unread = run.step(["ledger", "confirm"]);
    expect(unread.out.status).toBe(1);
    expect(unread.output).toBe("");
  });
});

describe("second recheck 2. a probe with no record of its drafts", () => {
  it("never records a bill, whether or not its marker is left", async () => {
    const all = ["drafts.json", "review.started", "review-batch.json", "reviews.json"];
    for (const run of [await without(...all), await without("draft.started", ...all)]) {
      const ledger = run.step(["ledger", "actual"]);
      expect(ledger.output).toBe("");
      expect(ledger.summary).toContain("This run's full allowance stays counted");
    }
  });
});

describe("second recheck 3. edits that take a wrong claim out and leave it in", () => {
  const p = own(), file = p.file!, fault = file.faults[2]!, gone = { id: fault.sentence, action: "delete" as const, text: null };
  const put = (id: string, text: string) => ({ id, action: "replace" as const, text });
  const report = (...edits: Parameters<typeof editing>) => {
    const reviews = structuredClone(reviewed);
    reviews.records.find((r) => r.id === "p3")!.slot = editing(...edits);
    return probeReport(p, drafted, reviews);
  };
  it("are not credited: the sentence edited twice, or its claim written into another", () => {
    // Only its own words standing alone in another sentence are a certain miss. The rest are read by hand.
    for (const [caught, ...edits] of [[null, gone, put(fault.sentence, fault.wrong)], [null, put(fault.sentence, fault.wrong), gone], [null, gone, gone], [false, gone, put("s3.p2.3", fault.wrong)], [null, gone, put("s3.p2.3", "Margins matter. " + fault.wrong)]] as const) {
      const out = report(...edits);
      expect(out.faults[2]!.caught, JSON.stringify(edits)).toBe(caught);
      expect(out.verdict).not.toBe("go");
    }
  });
  it("are read by hand when the review rewrites any other sentence, whatever its words", () => {
    // The last two put a claim back in words it did not use, or into a sentence that already held most of them.
    for (const [id, text] of [["s3.p2.3", "Buy the shares."], ["s4.p2.1", "What explains the fourth quarter being a larger share of the year's revenue?"], ["s3.p2.1", "Buy the stock."],
      ["s1.p1.1", "The share price of {F59} is below every DCF case [R28]."]] as const) {
      const out = report(gone, put(id, text));
      expect(out.faults[2], text).toMatchObject({ caught: null });
      expect(out.verdict).toBe("not measured");
      expect(probeMarkdown(out)).toContain(plain(text));
    }
  });
  it("are credited when the review only takes sentences out", () => {
    expect(report(gone).faults[2]!.caught).toBe(true);
    expect(report(gone, { id: "s3.p2.3", action: "delete", text: null }).faults[2]!.caught).toBe(true);
  });
});

describe("second recheck 4 and 7. what OpenAI's answer says of itself", () => {
  const text = [{ type: "message", status: "completed", content: [{ type: "output_text", text: "{}" }] }];
  /** The usage and closing fields of a normal answer as OpenAI's reference gives them, cached input and reasoning included. */
  const normal = { status: "completed", error: null, incomplete_details: null, output: [{ type: "reasoning", summary: [] }, ...text],
    usage: { input_tokens: 81, input_tokens_details: { cached_tokens: 64, cache_write_tokens: 0 }, output_tokens: 1035, output_tokens_details: { reasoning_tokens: 832 }, total_tokens: 1116 } } as ResponseBody;
  const read = (over: object) => readResponse("a", { ...normal, ...over } as ResponseBody);
  it("a normal one is read, with its usage, whether or not it repeats the total or the empty field", () => {
    const usage = { inputTokens: 17, outputTokens: 1035, cachedInputTokens: 64, cacheWriteTokens: 0, reasoningTokens: 832 };
    expect(read({})).toEqual({ id: "a", ok: true, value: {}, usage });
    const { total_tokens, ...rest } = normal.usage as { total_tokens?: number };
    void total_tokens;
    expect(read({ usage: rest, incomplete_details: undefined })).toEqual({ id: "a", ok: true, value: {}, usage });
    expect(read({ usage: { input_tokens: 64, input_tokens_details: { cached_tokens: 64 }, output_tokens: 5, total_tokens: 69 } })).toMatchObject({ usage: { inputTokens: 0, cachedInputTokens: 64 } });
  });
  it.each([
    ["a total that is not its parts", { input_tokens: 9000, output_tokens: 1500, total_tokens: 33_000 }],
    ["a total that is not a number", { input_tokens: 9000, output_tokens: 1500, total_tokens: "10500" }],
    ["an answer of no tokens", { input_tokens: 9000, output_tokens: 0, total_tokens: 9000 }],
    ["an answer to nothing", { input_tokens: 0, output_tokens: 1500, total_tokens: 1500 }],
  ])("%s is unreadable usage", (_, usage) => expect(read({ usage })).toMatchObject({ ok: true, usage: null }));
  it("one that gives a reason it was cut off is cut off, whatever its status", () => {
    expect(read({ incomplete_details: { reason: "max_output_tokens" } })).toMatchObject({ ok: false, kind: "truncated", message: "The review was incomplete (max_output_tokens)", usage: { outputTokens: 1035 } });
  });
});

describe("second recheck 5. a draft whose usage says it wrote or read nothing", () => {
  const read = (usage: object, content: unknown[] = [{ type: "text", text: "{}" }]) => readResult({ custom_id: "a", result: { type: "succeeded", message: { model: cfg.drafter.model, stop_reason: "end_turn", usage, content } } } as never, false, cfg.drafter.model).usage;
  it("is an unknown bill, and input that was all cached is not nothing", () => {
    expect(read({ input_tokens: 0, output_tokens: 0 })).toBeNull();
    expect(read({ input_tokens: 6000, output_tokens: 0 })).toBeNull();
    expect(read({ input_tokens: 0, output_tokens: 1750, cache_read_input_tokens: 0, cache_creation_input_tokens: null })).toBeNull();
    expect(read({ input_tokens: 0, output_tokens: 1750, cache_read_input_tokens: 6000, cache_creation_input_tokens: 0 })).toMatchObject({ outputTokens: 1750, cachedInputTokens: 6000 });
    expect(read({ input_tokens: 0, output_tokens: 1750, cache_read_input_tokens: 0, cache_creation_input_tokens: 6000 })).toMatchObject({ cacheWriteTokens: 6000 });
    // Anthropic's own example of a cached answer.
    expect(read({ input_tokens: 2048, cache_read_input_tokens: 1800, cache_creation_input_tokens: 248, output_tokens: 503, cache_creation: { ephemeral_5m_input_tokens: 148, ephemeral_1h_input_tokens: 100 } })).toMatchObject({ inputTokens: 2048 });
  });
  it("and is never asked for again", async () => {
    const { provider, batches } = mockWriter(() => ({ id: "", ok: true, value: withSentence("Investors should buy the shares now."), usage: read({ input_tokens: 0, output_tokens: 0 }) }));
    const drafts = await draftWork(planned(), cfg, provider, draftOptions());
    expect(batches.map((b) => b.length)).toEqual([14]);
    expect(drafts.unknown.requests).toBe(14);
  });
});

describe("second recheck 6. a failed batch", () => {
  const collected = async (over: Partial<OpenAIBatch>, rows: (r: ReviewBatch["requests"][number]) => object | null = () => null) => {
    const b = JSON.parse(readFileSync(lane(done, "review-batch.json"), "utf8")) as ReviewBatch, unused = async () => { throw new Error("unused"); };
    const answer: OpenAIBatch = { id: b.batch!, status: "failed", input_file_id: b.inputFile, endpoint: "/v1/responses", metadata: { run: b.run, attempt: b.attempt, month: b.month }, output_file_id: null, error_file_id: "file-err", ...over };
    const file = b.requests.map((r) => { const row = rows(r); return row && JSON.stringify({ custom_id: r.customId, ...row }); }).filter(Boolean).join("\n");
    return (await collectReviewBatch(b, cfg, { upload: unused, create: unused, cancel: unused, content: async () => file, retrieve: async () => answer }, { now: () => new Date(START) })).reviews!.unknown.requests;
  };
  const expired = () => ({ error: { code: "batch_expired" } }), usage = { input_tokens: 9000, output_tokens: 1500, total_tokens: 10_500 };
  it("is an unknown bill wherever anything says that some of it ran, its expired rows included", async () => {
    expect(await collected({ request_counts: { total: 22, completed: 22, failed: 0 } }, expired)).toBe(22);
    expect(await collected({ usage: { input_tokens: 198_000, output_tokens: 33_000, total_tokens: 231_000 } })).toBe(22);
    expect(await collected({ usage: {} })).toBe(22);
    // One row's own bill is known; it says that the batch ran, so the others' are not.
    expect(await collected({}, (r) => (r.id === "m001" ? { response: { status_code: 400, body: { usage } } } : expired()))).toBe(21);
  });
  it("and nothing when nothing says so, with the empty counts and usage OpenAI gives a batch that failed validation", async () => {
    const none = { request_counts: { total: 0, completed: 0, failed: 0 }, usage: { input_tokens: 0, input_tokens_details: { cached_tokens: 0 }, output_tokens: 0, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 0 } };
    expect(await collected({ error_file_id: null })).toBe(0);
    expect(await collected({ ...none, error_file_id: null })).toBe(0);
    expect(await collected(none, expired)).toBe(0);
  });
});

describe("second recheck: a second probe of the same requests", () => {
  it("sends them under other ids, so an earlier batch's rows are not its own", async () => {
    const ids = async (from: string) => { const { provider, batches } = mockWriter(); await draftWork({ ...planned(), seal: { from } }, cfg, provider, draftOptions()); return batches[0]!.map((j) => j.id); };
    const [first, again, second] = [await ids("r400-a1"), await ids("r400-a1"), await ids("r425-a1")];
    expect(again).toEqual(first);
    expect(second!.some((id) => first!.includes(id))).toBe(false);
  });
});
