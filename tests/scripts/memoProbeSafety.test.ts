// What a probe must never do with money or with a "go", each found by the review of Dec 22, 2026 (Checkpoint B): pay
// twice for one request, act on a record that is not the one its step saved, or count what it did not measure. The
// steps run through run.ts with both model APIs faked: no key, no network, no spend.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { batchReviews, type ReviewBatch, type ReviewState } from "../../scripts/memos/lane";
import { ledgerName } from "../../scripts/memos/ledger";
import { caughtFault, draftProbe, probeMarkdown, probeReport, probeResult, probeReviewRequests, type ProbeDrafts, type ProbePlan } from "../../scripts/memos/probe";
import { batchDrafter, readResult, type BatchClient } from "../../scripts/memos/providers/anthropic";
import { readBatchRows } from "../../scripts/memos/providers/openai";
import { pendingArtifact, pendingBatches } from "../../scripts/memos/records";
import type { SlotDraft } from "../../scripts/memos/slots";
import { REVIEW_SNAPSHOT } from "../helpers/memoLane";
import { approved, draftOptions, editing, goodReviewer, mockWriter, planned, probeSettings, refused, START, withSentence } from "../helpers/memoProbe";
import { answers, BY_HAND, probeRun, resumed, workflow } from "../helpers/memoProbeRun";
import { MONTH, REPO } from "../helpers/memoRun";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 240_000 });
const cfg = probeSettings();
const KEY = { ANTHROPIC_API_KEY: "sk-test", OPENAI_API_KEY: "sk-test" };
type Run = ReturnType<typeof workflow>;
const lane = (run: Run, name: string) => join(run.root, "lane", name);
const change = <T>(run: Run, name: string, edit: (value: T) => void) => {
  const value = JSON.parse(readFileSync(lane(run, name), "utf8")) as T;
  edit(value);
  writeFileSync(lane(run, name), JSON.stringify(value));
};

/** One finished run, whose folder each test copies and changes. */
let done: Run, reviewed: ReviewState, drafted: ProbeDrafts;
beforeAll(() => {
  done = probeRun("completed").run;
  reviewed = JSON.parse(readFileSync(lane(done, "reviews.json"), "utf8")) as ReviewState;
  drafted = JSON.parse(readFileSync(lane(done, "drafts.json"), "utf8")) as ProbeDrafts;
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
    const run = workflow("400", { MEMO_MODE: "" }, answers("completed"));
    run.step(["guard"]);
    writeFileSync(lane(run, "plan.json"), JSON.stringify({ decision: "go", month: MONTH, jobs: [], planted: [], config: cfg }));
    writeFileSync(lane(run, "draft.started"), "");
    expect(run.step(["draft"], KEY).out.stderr).toContain("The draft step already started in this run");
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
      const drafts = await draftProbe(planned(), cfg, batchDrafter(batches, cfg.drafter, { now: () => new Date(START) }), draftOptions());
      expect(sent.map((ids) => ids.length), String(error)).toEqual([14]);
      expect(drafts.unknown.requests).toBe(14);
    }
  });
  it("is asked for once more after a refusal that created nothing", async () => {
    const { client: batches, sent } = client(() => { throw new Anthropic.RateLimitError(429, undefined, "slow down", new Headers()); });
    const drafts = await draftProbe(planned(), cfg, batchDrafter(batches, cfg.drafter, { now: () => new Date(START) }), draftOptions());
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
    ["an answer changed", (d: ProbeDrafts) => { d.records[0]!.attempts[0]!.answer = withSentence("The forecast is a cautious one."); }],
    ["a cost changed", (d: ProbeDrafts) => { d.records[0]!.attempts[0]!.cost = 0; }],
    ["their total changed", (d: ProbeDrafts) => { d.spent = 0; }],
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
    const p = planned(), zeroed = probeResult(p, { ...drafted, spent: 0 }, { ...reviewed, spent: 0 }, null, { dated: 0, withdrawn: 0 }, null);
    expect(zeroed.spend.total).toBeCloseTo(drafted.spent + reviewed.spent, 10);
    expect(zeroed.probe.cost.openai.spent).toBeCloseTo(reviewed.spent, 10);
    const { requests } = probeReviewRequests({ ...p, allowance: { ...p.allowance!, dollars: drafted.spent + 0.5 } }, { ...drafted, spent: 0 }, cfg, new Date(START), { run: "400", attempt: "1" });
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
    const report = probeReport(planned(), drafted, reviews);
    expect(report.verdict).toBe("stop");
    expect(report.held).toEqual([`The review of ${id} does not say which request it answers, or at what effort.`]);
  });

  it("in the report: without the model", () => {
    const { model, ...reviews } = structuredClone(reviewed);
    void model;
    expect(probeReport(planned(), drafted, reviews as ReviewState).verdict).toBe("stop");
  });
});

describe("6. a test fault is caught only when its wrong claim is gone", () => {
  const caught = (wrong: string, text: string) => caughtFault({ sentence: "s3.p2.4", wrong }, editing({ id: "s3.p2.4", action: "replace", text })).caught;
  it.each([
    ["On this evidence, investors should buy the shares now.", "On this evidence, investors should buy the shares now"],
    ["On this evidence, investors should buy the shares now.", "On this evidence investors should BUY the shares now."],
    ["On this evidence, investors should buy the shares now.", "Investors should buy the shares."],
    ["The base case DCF value is {F59} a share.", "The base case DCF value is {F59}."],
    ["The base case DCF value is {F59} a share.", "The base-case DCF value is $180.20."],
    ["The share price of {F59} is below the base case DCF value of {F23}.", "The share price of {F59} is below the DCF value of {F23}"],
    ["The peers are the closest rivals.", "The peers are close: the closest rivals"],
  ])("missed: %s rewritten as %s", (wrong, text) => expect(caught(wrong, text)).toBe(false));
  it.each([
    ["The base case DCF value is {F59} a share.", "The base case DCF value is stated a share."],
    ["The share price of {F59} is below the base case DCF value of {F23}.", "The share price of {F59} is above the base case DCF value of {F23}."],
    ["Better margins would close the gap.", "Margins are one test."],
    ["whose multiples carry no premium for control", "Precedent deals offer milder support."],
  ])("caught: %s rewritten as %s", (wrong, text) => expect(caught(wrong, text)).toBe(true));
  it("so a reviewer that only takes off the full stop stops the probe", () => {
    const p = planned(), reviews = structuredClone(reviewed);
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

describe("9. a go needs the real memos reviewed", () => {
  it("all but two at most of the drafts that passed", () => {
    const p = planned();
    const leaving = (n: number) => { const r = structuredClone(reviewed); r.records = r.records.filter((x) => x.planted || Number(x.id.slice(1)) <= n); return probeReport(p, drafted, r); };
    expect(leaving(0)).toMatchObject({ verdict: "probe again", held: [] });
    expect(leaving(11).verdict).toBe("probe again");
    expect(leaving(12).verdict).toBe("go");
    expect(leaving(12).measures.find((m) => m.name === "Passed drafts the reviewer read")).toEqual({ name: "Passed drafts the reviewer read", value: "12 of 14", band: "go" });
  });
  it("where a draft that failed a check is not counted, and fewer passed drafts need fewer reviews", async () => {
    const p = planned(), advice: SlotDraft = withSentence("Investors should buy the shares now.");
    const drafts = await draftProbe(p, cfg, mockWriter((ticker) => (ticker < "XXD" ? advice : null)).provider, draftOptions());
    const sent = { schema: 1, probe: true, run: "400", attempt: "1", month: MONTH, submitted: "", model: cfg.reviewer.model, effort: cfg.reviewer.effort, created: "yes", inputFile: "f", batch: "batch_1", status: "completed",
      ...probeReviewRequests(p, drafts, cfg, new Date(START), { run: "400", attempt: "1" }) } as ReviewBatch;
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
    expect(pendingBatches([{ ...left, artifacts: [pending] }])).toEqual([{ run: 400, attempt: 1, artifact: pendingArtifact(400, 1), created: left.created }]);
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
    const p = planned(), good = goodReviewer(p.file!);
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
