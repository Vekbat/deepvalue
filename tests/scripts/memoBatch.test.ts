// The memo lane's reviews through OpenAI's Batch API: one batch per run, waited for until the review deadline,
// collected by a later run when it is still running, and counted in the ledger at every step. A fake Batch API on a
// fake clock: no key, no network, no spend.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MEMO_SYSTEM } from "../../src/ai/memo";
import { actualCost, affordable, draftCeiling, reviewCeiling, upCents } from "../../scripts/memos/budget";
import { DEFAULT_REVIEWER_PRICE, laneConfig, reviewEfforts } from "../../scripts/memos/config";
import {
  assemble, BATCH_WINDOW_MS, batchRecordProblem, batchRequestsProblem, batchReviews, collectReviewBatch, draft, draftRequest, pendingResult, plan, reviewBatchRequests, reviewReserve, submitReviewBatch,
  type DraftState, type Plan, type PlanJob, type ReviewBatch, type ReviewRecord, type ReviewState, type StaleList,
} from "../../scripts/memos/lane";
import { canaryWarning, MONTHLY_MEMOS, pilotMarkdown, pilotReport, requiredAgreement, requiredCompared, stats, type PilotPair } from "../../scripts/memos/pilot";
import { FAULTS, type Fault } from "../../scripts/memos/planted";
import { PendingBatchRecord } from "../../scripts/memos/records";
import { resultSummary } from "../../scripts/memos/status";
import { ledgerName, readLedger, settleName, type LedgerRun } from "../../scripts/memos/ledger";
import { batchFailure } from "../../scripts/memos/providers/anthropic";
import { OpenAIError, type OpenAIBatch, type ReviewBatchClient } from "../../scripts/memos/providers/openai";
import { REVIEW_SYSTEM, reviewUserMessage, type Verdict } from "../../scripts/memos/review";
import { approve, config, KEYS, mockDrafter, NAMES, reject, requestIdOf, REVIEW_SNAPSHOT, SAVED, savedMemo, staleList, usage } from "../helpers/memoLane";

const TICKERS = ["AAPL", "ABBV", "ABNB", "ABT", "ACGL", "ACN"];
const START = Date.parse("2026-12-18T15:00:00Z");
const MIN = 60_000, HOUR = 3_600_000;

function clock(start = START) {
  let t = start;
  return { now: () => new Date(t), sleep: async (ms: number) => { t += Math.max(ms, 1); }, advance: (ms: number) => { t += ms; }, at: () => t };
}

type Fate = "approve" | "reject" | "truncated" | "http400" | "http500" | "expired" | "cancelled" | "missing" | "output-object" | "output-null" | Verdict;
type Row = { custom_id: string; response: { status_code: number; body: Record<string, unknown> } | null; error: object | null };

/** A Batch API that ends the batch `endsAfter` ms after it is created, answering each request by its fate. */
function fakeOpenAI(c: ReturnType<typeof clock>, options: { endsAfter?: number; final?: "completed" | "expired" | "failed"; fate?: (id: string) => Fate;
  reasoning?: number; upload?: () => never; create?: () => never;
  /** Per review id (`m001`, `m001-low`): the usage its response reports, instead of 6,000 in and 3,000 out. */
  usage?: (id: string) => { input: number; output: number; reasoning: number };
  /** Rewrites the result lines before they are served, by review id: to swap two responses, say. */
  rows?: (rows: Map<string, Row>) => void } = {}) {
  const calls = { upload: [] as string[], create: [] as { file: string; metadata: Record<string, string> }[], retrieve: 0, cancel: 0, content: [] as string[] };
  let created: number | null = null;
  let cancelled = false;
  const sentLines = () => (calls.upload[0] ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { custom_id: string; body: { reasoning: { effort: string } } });
  const ids = () => sentLines().map((line) => line.custom_id);
  /** Each response reports the effort its request asked for, as the Responses API does. */
  const effortOf = (customId: string) => sentLines().find((line) => line.custom_id === customId)!.body.reasoning.effort;
  // Fates are by review id: the custom_id carries the run, attempt and digest around it.
  const fate = (customId: string): Fate => { const id = requestIdOf(customId); return options.fate?.(id) ?? (id.startsWith("p") ? "reject" : "approve"); };
  const status = () => cancelled ? "cancelled" : created !== null && c.at() - created >= (options.endsAfter ?? 10 * MIN) ? options.final ?? "completed" : "in_progress";
  /** The batch as OpenAI reports it: its id, the file it was made from, its endpoint and the metadata it was created with. */
  const view = (s = status()): OpenAIBatch => {
    const ended = ["completed", "expired", "cancelled", "failed"].includes(s);
    return { id: "batch_1", status: s, input_file_id: "file-in", endpoint: "/v1/responses", metadata: calls.create[0]?.metadata ?? null,
      output_file_id: ended && s !== "failed" ? "file-out" : null, error_file_id: ended ? "file-err" : null };
  };
  const used = (customId: string) => options.usage?.(requestIdOf(customId)) ?? { input: 6000, output: 3000, reasoning: options.reasoning ?? 2500 };
  const body = (customId: string, verdict: Verdict, extra: object = {}) => ({ model: REVIEW_SNAPSHOT, status: "completed", reasoning: { effort: effortOf(customId), summary: null },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(verdict) }] }],
    usage: { input_tokens: used(customId).input, output_tokens: used(customId).output, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: used(customId).reasoning } }, ...extra });
  const line = (id: string): { out?: object; err?: object } => {
    const f = fate(id);
    if (typeof f === "object") return { out: { custom_id: id, response: { status_code: 200, body: body(id, f) }, error: null } };
    switch (f) {
      case "approve": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approve()) }, error: null } };
      case "reject": return { out: { custom_id: id, response: { status_code: 200, body: body(id, reject()) }, error: null } };
      case "truncated": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approve(), { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }) }, error: null } };
      case "http400": return { out: { custom_id: id, response: { status_code: 400, body: { error: { message: "bad request" } } }, error: null } };
      case "http500": return { out: { custom_id: id, response: { status_code: 500, body: { error: { message: "server" } } }, error: null } };
      case "expired": return { err: { custom_id: id, response: null, error: { code: "batch_expired", message: "expired" } } };
      case "cancelled": return { err: { custom_id: id, response: null, error: { code: "batch_cancelled", message: "cancelled" } } };
      case "missing": return {};
      case "output-object": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approve(), { output: {} }) }, error: null } };
      case "output-null": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approve(), { output: [null] }) }, error: null } };
    }
  };
  const client: ReviewBatchClient = {
    async upload(jsonl) { if (options.upload) options.upload(); calls.upload.push(jsonl); return { id: "file-in" }; },
    async create(file, metadata) { if (options.create) options.create(); calls.create.push({ file, metadata }); created = c.at(); return view(); },
    async retrieve() { calls.retrieve++; return view(); },
    async cancel() { calls.cancel++; cancelled = true; return view(); },
    async content(file) {
      calls.content.push(file);
      let rows = ids().map(line);
      if (options.rows) {
        const byId = new Map<string, Row>();
        ids().forEach((id, n) => { const row = (rows[n]!.out ?? rows[n]!.err) as Row | undefined; if (row) byId.set(requestIdOf(id), row); });
        options.rows(byId);
        rows = ids().map((id): { out?: object; err?: object } => { const row = byId.get(requestIdOf(id)); return !row ? {} : row.response ? { out: row } : { err: row }; });
      }
      // Rows come back in any order.
      return (file === "file-out" ? rows.map((r) => r.out) : rows.map((r) => r.err)).filter(Boolean).reverse().map((r) => JSON.stringify(r)).join("\n") + "\n";
    },
  };
  return { client, calls, view, requests: () => calls.upload[0]!.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { custom_id: string; method: string; url: string; body: Record<string, unknown> }) };
}

/** Plans and drafts in batch mode; the default price unless `env` sets one. */
async function drafted(tickers: readonly string[], env: Record<string, string> = {}, stale: StaleList = staleList(tickers)) {
  const cfg = config(env);
  const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "batch-seed", month: "2026-12" });
  const drafts = await draft(p, stale.rewrite, cfg, mockDrafter().provider, { deadline: new Date(START + 3 * HOUR), classify: batchFailure, now: () => new Date(START) });
  return { cfg, p, drafts, stale };
}

const submit = (p: Plan, drafts: DraftState, stale: StaleList, cfg: ReturnType<typeof config>, client: ReviewBatchClient, c: ReturnType<typeof clock>, saved: ReviewBatch[] = []) =>
  submitReviewBatch(p, drafts, stale.rewrite, cfg, client, { deadline: new Date(c.at() + 120 * MIN), run: "101", attempt: "1", now: c.now, sleep: c.sleep,
    pollMs: MIN, save: (b) => saved.push(structuredClone(b)) });

describe("memo lane: reviews through one OpenAI batch", () => {
  it("sends the planted and new memos as one batch of Responses requests at the configured effort, and reads it within the run", async () => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS);
    expect(cfg.reviewer).toMatchObject({ mode: "batch", effort: "medium", maxOutputTokens: 25_000 });
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 40 * MIN }), saved: ReviewBatch[] = [];
    const { batch, reviews } = await submit(p, drafts, stale, cfg, api.client, c, saved);
    const requests = api.requests();
    expect(requests.map((r) => requestIdOf(r.custom_id))).toEqual(["p1", "p2", "p3", ...p.jobs.map((j) => j.id)]);
    // Each custom_id is unique to this run and attempt, and carries the digest of its exact request.
    expect(requests.map((r) => r.custom_id)).toEqual(batch.requests.map((r) => `r101-a1-${r.id}-${r.digest.slice(0, 32)}`));
    for (const r of requests) {
      expect(r).toMatchObject({ method: "POST", url: "/v1/responses" });
      expect(r.body).toMatchObject({ model: "gpt-6.3-astra", reasoning: { effort: "medium" }, max_output_tokens: 25_000, store: false, prompt_cache_options: { mode: "explicit" } });
    }
    expect(api.calls.create).toEqual([{ file: "file-in", metadata: { run: "101", attempt: "1", month: "2026-12" } }]);
    // The record was saved before the first call, and with the batch's id once it existed.
    expect(saved[0]).toMatchObject({ created: "no", inputFile: null, batch: null });
    expect(saved.find((b) => b.batch === "batch_1")).toMatchObject({ created: "yes", inputFile: "file-in" });
    expect(batch).toMatchObject({ created: "yes", batch: "batch_1", status: "completed", effort: "medium" });
    expect(api.calls.cancel).toBe(0);
    // Every review records the effort it was asked for and the reasoning tokens it used.
    expect(reviews!.records.every((r) => r.status === "reviewed" && r.effort === "medium" && r.reasoningTokens === 2500)).toBe(true);
    expect(reviews).toMatchObject({ mode: "batch", effort: "medium", batch: "batch_1", unknown: { requests: 0, dollars: 0 } });
    // Billed at the batch price, by the reported usage.
    expect(reviews!.spent).toBeCloseTo(requests.length * actualCost(cfg.reviewer.price!, { inputTokens: 6000, outputTokens: 3000, cachedInputTokens: 0, cacheWriteTokens: 0 }), 9);
    const result = await assemble({ plan: p, drafts, reviews: reviews!, stale, saved: SAVED, config: cfg, savedOn: "2026-12-18" });
    expect(result.decision).toBe("publish");
    expect(result.review).toEqual({ mode: "batch", model: "gpt-6.3-astra", effort: "medium", batch: "batch_1", collected: null });
    expect(result.reasoning).toEqual({ reviews: requests.length, total: 2500 * requests.length, max: 2500 });
    expect(result.rates).toEqual({ reviewed: p.jobs.length, reject: 0, redraft: 0 });
    expect(result.reserved).toBe(p.ceiling);
    expect(result.spend.total).toBeLessThan(result.reserved);
  });

  it("bills completed reviews by usage, leaves expired and cancelled ones unbilled and their memos withdrawn, and counts a missing line or a server error at its ceiling", async () => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS);
    const [m1, m2, m3, m4, m5] = p.jobs.map((j) => j.id);
    const fates: Record<string, Fate> = { [m2!]: "expired", [m3!]: "missing", [m4!]: "http500", [m5!]: "cancelled" };
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 30 * MIN, final: "expired", fate: (id) => fates[id] ?? (id.startsWith("p") ? "reject" : "approve") });
    const { reviews } = await submit(p, drafts, stale, cfg, api.client, c);
    const record = (id: string) => reviews!.records.find((r) => r.id === id)!;
    expect(record(m1!).status).toBe("reviewed");
    expect(record(m2!)).toMatchObject({ status: "failed", attempts: [{ kind: "expired" }] });
    expect(record(m4!)).toMatchObject({ status: "failed", attempts: [{ kind: "errored", detail: ["The reviewer returned HTTP 500", "billing unknown, counted at its ceiling"] }] });
    expect(record(m5!)).toMatchObject({ status: "failed", attempts: [{ kind: "canceled" }] });
    expect(record(m3!)).toMatchObject({ status: "failed", attempts: [{ kind: "timeout", detail: ["No result line was read for this review", "billing unknown, counted at its ceiling"] }] });
    // The missing line and the server error are unknown, at their ceilings; the expired and cancelled ones cost nothing.
    const ceilingOf = (id: string) => reviewCeiling(cfg.reviewer, REVIEW_SYSTEM, api.requests().find((r) => requestIdOf(r.custom_id) === id)!.body.input as string);
    expect(reviews!.unknown.requests).toBe(2);
    expect(reviews!.unknown.dollars).toBeCloseTo(ceilingOf(m3!) + ceilingOf(m4!), 9);
    const billed = actualCost(cfg.reviewer.price!, { inputTokens: 6000, outputTokens: 3000, cachedInputTokens: 0, cacheWriteTokens: 0 });
    const answered = reviews!.records.filter((r) => r.status === "reviewed").length;
    expect(answered).toBe(3 + p.jobs.length - 4);
    expect(reviews!.spent).toBeCloseTo(answered * billed + ceilingOf(m3!) + ceilingOf(m4!), 9);
    // No retry in batch mode: the failed memos stay withdrawn for the next run, and with more than 20% failed none publishes.
    const result = await assemble({ plan: p, drafts, reviews: reviews!, stale, saved: SAVED, config: cfg, savedOn: "2026-12-18" });
    expect(result.decision).toBe("none");
    expect(result.records).toEqual({});
    expect(result.memos.filter((m) => [m2, m3, m4, m5].includes(p.jobs.find((j) => j.ticker === m.ticker)?.id ?? "")).every((m) => m.outcome === "failed")).toBe(true);
  });

  it("publishes nothing unless every planted fault comes back rejected for its rule", async () => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS);
    const c = clock(), api = fakeOpenAI(c, { fate: (id) => id === "p2" ? "expired" : id.startsWith("p") ? "reject" : "approve" });
    const { reviews } = await submit(p, drafts, stale, cfg, api.client, c);
    const result = await assemble({ plan: p, drafts, reviews: reviews!, stale, saved: SAVED, config: cfg, savedOn: "2026-12-18" });
    expect(result.decision).toBe("none");
    expect(result.reasons.join(" ")).toMatch(/was not reviewed, so the reviewer is untested this run/);
  });

  it("reads a batch that failed validation as nothing run, and a file it cannot read as still to collect", async () => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS.slice(0, 2));
    const c = clock(), api = fakeOpenAI(c, { final: "failed", fate: () => "missing" });
    const { reviews } = await submit(p, drafts, stale, cfg, api.client, c);
    expect(reviews!.records.every((r) => r.attempts[0]!.kind === "invalid-request")).toBe(true);
    expect(reviews!.spent).toBe(0);
    const c2 = clock(), unreadable = fakeOpenAI(c2);
    unreadable.client.content = async () => { throw new OpenAIError(503); };
    const left = await submit(p, drafts, stale, cfg, unreadable.client, c2);
    expect(left.reviews).toBeNull();
    expect(left.batch).toMatchObject({ created: "yes", status: "completed" });
  });

  it.each([
    ["the file upload fails", { upload: () => { throw new OpenAIError(500); } }, "no", 0],
    ["the create is refused", { create: () => { throw new OpenAIError(400); } }, "no", 0],
    ["the create times out", { create: () => { throw new OpenAIError(0); } }, "unknown", 1],
    ["the create meets a server error", { create: () => { throw new OpenAIError(502); } }, "unknown", 1],
  ] as const)("when %s, counts each review as unbilled or at its ceiling, and leaves nothing to collect", async (_, failure, created, unknownShare) => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS.slice(0, 2));
    const c = clock(), api = fakeOpenAI(c, failure);
    const { batch, reviews } = await submit(p, drafts, stale, cfg, api.client, c);
    expect(batch.created).toBe(created);
    expect(batch.batch).toBeNull();
    expect(reviews!.records.every((r) => r.status === "failed")).toBe(true);
    expect(reviews!.unknown.requests).toBe(unknownShare * batch.requests.length);
    expect(reviews!.spent).toBeCloseTo(unknownShare * batch.requests.reduce((sum, r) => sum + r.ceiling, 0), 9);
    expect(api.calls.retrieve).toBe(0);
  });

  it("sends nothing once the deadline or the billing month has passed", async () => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS.slice(0, 2));
    const c = clock(), api = fakeOpenAI(c);
    const late = await submitReviewBatch(p, drafts, stale.rewrite, cfg, api.client, { deadline: new Date(START - 1), run: "1", attempt: "1", now: c.now, sleep: c.sleep, save: () => {} });
    expect(late.reviews!.records.every((r) => r.attempts[0]!.detail[0] === "Not sent: the review deadline had passed")).toBe(true);
    const january = reviewBatchRequests(p, drafts, stale.rewrite, cfg, new Date("2027-01-01T00:00:01Z"));
    expect(january.requests).toEqual([]);
    expect(january.unsent.every((r) => r.attempts[0]!.detail[0] === "Not sent: the billing month changed during the run")).toBe(true);
    expect(api.calls.upload).toEqual([]);
  });

  it("sends no batch unless the three planted reviews fit in what the drafts left of the allowance", async () => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS.slice(0, 2));
    const planted = reviewBatchRequests(p, drafts, stale.rewrite, cfg, new Date(START)).requests.filter((r) => r.planted).reduce((sum, r) => sum + r.ceiling, 0);
    const tight = { ...p, allowance: { ...p.allowance!, dollars: drafts.spent + planted - 0.001 } };
    const out = reviewBatchRequests(tight, drafts, stale.rewrite, cfg, new Date(START));
    expect(out.requests).toEqual([]);
    expect(out.unsent.every((r) => r.attempts[0]!.detail[0] === "No review: the spending cap leaves no room for the planted reviews")).toBe(true);
    const some = reviewBatchRequests({ ...p, allowance: { ...p.allowance!, dollars: drafts.spent + planted + 0.001 } }, drafts, stale.rewrite, cfg, new Date(START));
    expect(some.requests.map((r) => r.id)).toEqual(["p1", "p2", "p3"]);
    expect(some.unsent.map((r) => r.id)).toEqual(p.jobs.map((j) => j.id));
  });
});

describe("memo lane: a review batch collected by a later run", () => {
  /** Run 101 drafts and sends the batch; it is still running when the run stops waiting. */
  async function runA(endsAfter: number, fate?: (id: string) => Fate) {
    const lane = await drafted(TICKERS);
    const c = clock(), api = fakeOpenAI(c, { endsAfter, fate });
    const sent = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
    // What the artifact carries to the next run: JSON, read back.
    const carried = JSON.parse(JSON.stringify({ plan: { ...lane.p, config: lane.cfg }, drafts: lane.drafts, batch: sent.batch })) as
      { plan: Plan & { config: typeof lane.cfg }; drafts: DraftState; batch: ReviewBatch };
    return { ...lane, c, api, sent, carried };
  }

  it("redacts fact ids in pending histories and summaries of earlier results", async () => {
    const a = await runA(5 * HOUR);
    const detail = 'figure: "The price [F999]" should use [F7]';
    a.drafts.records[0]!.attempts.unshift({ kind: "checks", detail: [detail] });
    const pending = pendingResult(a.p, a.drafts, a.sent.batch, a.stale);
    expect(pending.memos[0]!.detail.join(" ")).not.toMatch(/F999|F7/);
    pending.memos[0]!.detail = [detail];
    expect(resultSummary(pending)).not.toMatch(/F999|F7/);
  });

  it("leaves a batch still running at the deadline uncancelled, counts it at its ceiling, and publishes nothing yet", async () => {
    const a = await runA(5 * HOUR);
    expect(a.sent.reviews).toBeNull();
    expect(a.sent.batch).toMatchObject({ created: "yes", batch: "batch_1", status: "in_progress" });
    expect(a.api.calls.cancel).toBe(0);
    const result = pendingResult(a.p, a.drafts, a.sent.batch, a.stale);
    expect(result.decision).toBe("none");
    expect(result.counts).toMatchObject({ attempted: a.p.jobs.length, pending: a.p.jobs.length, rewritten: 0 });
    expect(result.memos.filter((m) => m.outcome === "pending")).toHaveLength(a.p.jobs.length);
    const held = a.sent.batch.requests.reduce((sum, r) => sum + r.ceiling, 0);
    expect(result.spend.reviews).toBeCloseTo(held, 9);
    expect(result.spend.unknown.requests).toBe(a.sent.batch.requests.length);
    expect(result.reasons[0]).toMatch(/^The reviews are in OpenAI batch batch_1, sent 2026-12-18T15:00:00\.000Z/);
  });

  it("waits while the batch runs, then reads it, publishes the memos and settles the earlier run's count", async () => {
    const a = await runA(5 * HOUR);
    const pendingCents = upCents(a.drafts.spent + a.sent.batch.requests.reduce((sum, r) => sum + r.ceiling, 0));
    // Run 102, three hours in: still running. Nothing is cancelled and nothing is final.
    a.c.advance(HOUR);
    const early = await collectReviewBatch(a.carried.batch, a.carried.plan.config, a.api.client, { now: a.c.now, sleep: a.c.sleep });
    expect(early.reviews).toBeNull();
    expect(a.api.calls.cancel).toBe(0);
    // Run 103, six hours in: ended. Its reviews are read and its memos assembled against the data now.
    a.c.advance(3 * HOUR);
    const late = await collectReviewBatch(a.carried.batch, a.carried.plan.config, a.api.client, { now: a.c.now, sleep: a.c.sleep });
    expect(late.reviews!.records.filter((r) => r.status === "reviewed")).toHaveLength(a.sent.batch.requests.length);
    const result = await assemble({ plan: a.carried.plan, drafts: a.carried.drafts, reviews: late.reviews!, stale: a.stale, saved: SAVED, config: a.carried.plan.config,
      savedOn: "2026-12-18", collected: { run: "101", attempt: "1" } });
    expect(result.decision).toBe("publish");
    expect(Object.keys(result.records).sort()).toEqual(a.p.jobs.map((j) => j.ticker).sort());
    expect(result.review.collected).toEqual({ run: "101", attempt: "1" });
    // The ledger: run 101 counted at what it left running, until run 103's settle replaces it with what it cost.
    const settledCents = upCents(a.carried.drafts.spent + late.reviews!.spent);
    expect(settledCents).toBeLessThan(pendingCents);
    const run = (id: number, artifacts: string[], main = true): LedgerRun => ({ id, attempts: 1, created: new Date(START).toISOString(), main, artifacts,
      lane: [{ attempt: 1, status: "completed", conclusion: "success", started: new Date(START).toISOString(), completed: new Date(START + 2 * HOUR).toISOString(),
        steps: [{ name: "Review (OpenAI)", status: "completed", conclusion: "success" }] }] });
    const a101 = run(101, [ledgerName("2026-12", "101", "1", "reserve", 10000), ledgerName("2026-12", "101", "1", "pending", pendingCents, "batch_1")]);
    const before = readLedger([a101], "2026-12", new Date(START + 3 * HOUR));
    expect(before.entries).toEqual([expect.objectContaining({ run: 101, kind: "pending", cents: pendingCents })]);
    const settle = settleName("2026-12", "103", "1", { run: 101, attempt: 1, batch: "batch_1" }, settledCents);
    const c103 = { ...run(103, [settle]), lane: [] };
    const after = readLedger([a101, c103], "2026-12", new Date(START + 6 * HOUR));
    expect(after.entries).toEqual([expect.objectContaining({ run: 101, kind: "settled", cents: settledCents })]);
    expect(after.dollars).toBeCloseTo(settledCents / 100, 9);
    // A settle from a run that is not on main is never read: the count stays at what run 101 left running.
    expect(readLedger([a101, { ...c103, main: false }], "2026-12", new Date(START + 6 * HOUR)).entries[0]).toMatchObject({ kind: "pending", cents: pendingCents });
  });

  it("publishes only the memos whose data has not changed since they were drafted", async () => {
    const a = await runA(5 * HOUR);
    a.c.advance(6 * HOUR);
    const { reviews } = await collectReviewBatch(a.carried.batch, a.carried.plan.config, a.api.client, { now: a.c.now, sleep: a.c.sleep });
    // A new data release changed one issuer's evidence before the batch was collected.
    const changed = a.p.jobs[0]!.ticker;
    const now = staleList(TICKERS);
    now.rewrite[changed] = { ...now.rewrite[changed]!, digest: "0".repeat(64) };
    const result = await assemble({ plan: a.carried.plan, drafts: a.carried.drafts, reviews: reviews!, stale: now, saved: SAVED, config: a.carried.plan.config,
      savedOn: "2026-12-18", collected: { run: "101", attempt: "1" } });
    expect(result.decision).toBe("publish");
    expect(result.records[changed]).toBeUndefined();
    expect(result.memos.find((m) => m.ticker === changed)).toMatchObject({ outcome: "deferred", detail: expect.arrayContaining(["the data changed after it was drafted: it stays withdrawn for the next run"]) });
    expect(result.counts.attempted).toBe(a.p.jobs.length - 1);
  });

  it("cancels a batch still running a day after it was sent and counts what it never answered at its ceiling", async () => {
    const a = await runA(48 * HOUR);
    a.c.advance(BATCH_WINDOW_MS);
    // The cancel leaves it cancelling past the grace period: nothing more can be read, so every review is final, at its ceiling.
    a.api.client.cancel = async () => { a.api.calls.cancel++; return a.api.view("cancelling"); };
    const stuck = await collectReviewBatch(a.carried.batch, a.carried.plan.config, a.api.client, { now: a.c.now, sleep: a.c.sleep, graceMs: 10 * MIN });
    expect(a.api.calls.cancel).toBe(1);
    expect(stuck.reviews!.unknown.requests).toBe(a.sent.batch.requests.length);
    expect(stuck.reviews!.spent).toBeCloseTo(a.sent.batch.requests.reduce((sum, r) => sum + r.ceiling, 0), 9);
  });

  it("reads what a batch cancelled after its window had finished: those are billed, the rest are not", async () => {
    const a = await runA(48 * HOUR, (id) => id.startsWith("p") ? "reject" : id === "m001" ? "approve" : "cancelled");
    a.c.advance(BATCH_WINDOW_MS + HOUR);
    const { reviews } = await collectReviewBatch(a.carried.batch, a.carried.plan.config, a.api.client, { now: a.c.now, sleep: a.c.sleep });
    expect(a.api.calls.cancel).toBe(1);
    expect(reviews!.records.filter((r) => r.status === "reviewed").map((r) => r.id)).toEqual(["p1", "p2", "p3", "m001"]);
    expect(reviews!.records.filter((r) => r.attempts[0]?.kind === "canceled")).toHaveLength(a.p.jobs.length - 1);
    expect(reviews!.unknown.requests).toBe(0);
  });

  it("counts a run's pending batch in every month it could still bill in", () => {
    // A run that ended at 23:00 on Dec 31 with its batch running may be billed in January.
    const run: LedgerRun = { id: 7, attempts: 1, created: "2026-12-31T20:00:00Z", main: true, artifacts: [ledgerName("2026-12", "7", "1", "pending", 4200, "batch_7")],
      lane: [{ attempt: 1, status: "completed", conclusion: "success", started: "2026-12-31T20:00:00Z", completed: "2026-12-31T23:00:00Z",
        steps: [{ name: "Review (OpenAI)", status: "completed", conclusion: "success" }] }] };
    expect(readLedger([run], "2027-01", new Date("2027-01-01T12:00:00Z")).entries).toEqual([expect.objectContaining({ kind: "pending", cents: 4200, months: ["2026-12", "2027-01"] })]);
    // An actual record ends with the job.
    const done = { ...run, artifacts: [ledgerName("2026-12", "7", "1", "actual", 4200)] };
    expect(readLedger([done], "2027-01", new Date("2027-01-01T12:00:00Z")).entries).toEqual([]);
  });
});

describe("memo lane: a review counts only for the request it answers", () => {
  /** Run 101 sends the batch and stops waiting; what it leaves is carried as JSON to the run that collects it. */
  async function leftRunning(options: Parameters<typeof fakeOpenAI>[1] = {}) {
    const lane = await drafted(TICKERS);
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 5 * HOUR, ...options });
    const sent = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
    const carried = JSON.parse(JSON.stringify({ plan: { ...lane.p, config: lane.cfg }, drafts: lane.drafts, batch: sent.batch })) as
      { plan: Plan & { config: typeof lane.cfg }; drafts: DraftState; batch: ReviewBatch };
    c.advance(6 * HOUR);
    const collect = (client: ReviewBatchClient = api.client, carry = carried) => collectReviewBatch(carry.batch, carry.plan.config, client, { now: c.now, sleep: c.sleep });
    const assembled = (reviews: Awaited<ReturnType<typeof collect>>["reviews"], carry = carried) => assemble({ plan: carry.plan, drafts: carry.drafts, reviews: reviews!,
      stale: lane.stale, saved: SAVED, config: carry.plan.config, savedOn: "2026-12-18", collected: { run: "101", attempt: "1" } });
    return { ...lane, c, api, sent, carried, collect, assembled };
  }
  const held = (batch: ReviewBatch) => batch.requests.reduce((sum, r) => sum + r.ceiling, 0);

  it("publishes a collected batch that is exactly the one sent (the baseline for the cases below)", async () => {
    const a = await leftRunning();
    const { reviews } = await a.collect();
    expect((await a.assembled(reviews)).decision).toBe("publish");
  });

  it.each([
    ["another batch id", { id: "batch_B" }],
    ["another input file", { input_file_id: "file-B" }],
    ["another run's metadata", { metadata: { run: "99", attempt: "1", month: "2026-12" } }],
    ["another endpoint", { endpoint: "/v1/chat/completions" }],
  ])("refuses a completed batch with %s: every review at its ceiling, no verdict, nothing published", async (_, other) => {
    const a = await leftRunning();
    const replay: ReviewBatchClient = { ...a.api.client, retrieve: async () => ({ ...a.api.view("completed"), ...other }) };
    const { batch, reviews } = await a.collect(replay);
    expect(batch.mismatch).toMatch(/^OpenAI returned a batch that is not this run's: /);
    expect(reviews!.records.filter((r) => r.status === "reviewed")).toEqual([]);
    expect(reviews!.records.filter((r) => batch.requests.some((q) => q.id === r.id)).every((r) => r.attempts[0]!.kind === "mismatch")).toBe(true);
    expect(reviews!.unknown.requests).toBe(batch.requests.length);
    expect(reviews!.spent).toBeCloseTo(held(batch), 9);
    expect(a.api.calls.content).toEqual([]);
    const result = await a.assembled(reviews);
    expect(result.decision).toBe("none");
    expect(result.records).toEqual({});
  });

  it("refuses results from another model, and a batch whose create answer is not this run's", async () => {
    const a = await leftRunning();
    const other: ReviewBatchClient = { ...a.api.client, content: async (file) => (await a.api.client.content(file)).replaceAll(REVIEW_SNAPSHOT, "gpt-5.9-mini") };
    const { reviews } = await a.collect(other);
    expect(reviews!.records.filter((r) => r.status === "reviewed")).toEqual([]);
    expect((await a.assembled(reviews)).decision).toBe("none");
    // At creation: an answer for another run's batch leaves its id untrusted, and every review at its ceiling.
    const lane = await drafted(TICKERS.slice(0, 2));
    const c = clock(), api = fakeOpenAI(c);
    const wrong: ReviewBatchClient = { ...api.client, create: async (file, metadata) => ({ ...(await api.client.create(file, metadata)), metadata: { run: "7", attempt: "1", month: "2026-12" } }) };
    const made = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, wrong, c);
    expect(made.batch).toMatchObject({ created: "unknown", batch: null });
    expect(made.batch.mismatch).toMatch(/^OpenAI answered the create with a batch that is not this run's/);
    expect(made.reviews!.unknown.requests).toBe(made.batch.requests.length);
    expect(api.calls.retrieve).toBe(0);
  });

  it("replays of another run's results are not read: the request ids are unique to each run", async () => {
    const a = await leftRunning();
    // The same reviews, under the custom_ids another run (99) would have used.
    const replay: ReviewBatchClient = { ...a.api.client, content: async (file) => (await a.api.client.content(file)).replaceAll('"r101-a1-', '"r99-a1-') };
    const { batch, reviews } = await a.collect(replay);
    expect(batch.mismatch).toBe("The batch's results are not this run's: a result line names a request this run did not send");
    expect(reviews!.records.filter((r) => r.status === "reviewed")).toEqual([]);
    expect(reviews!.spent).toBeCloseTo(held(batch), 9);
  });

  it("gives no verdict to a review answered twice, even when both lines agree", async () => {
    const a = await leftRunning();
    const twice: ReviewBatchClient = { ...a.api.client, content: async (file) => {
      const text = await a.api.client.content(file);
      // A second, conflicting line for planted review p1: an approval.
      const p1 = text.split("\n").find((line) => line.includes('-p1-'));
      return p1 ? text + p1.replace(/\\"verdict\\":\\"reject\\"/, '\\"verdict\\":\\"approve\\"') + "\n" : text;
    } };
    const { reviews } = await a.collect(twice);
    expect(reviews!.records.find((r) => r.id === "p1")).toMatchObject({ status: "failed", attempts: [{ kind: "mismatch", detail: ["Two result lines for this review", "billing unknown, counted at its ceiling"] }] });
    const result = await a.assembled(reviews);
    expect(result.decision).toBe("none");
    expect(result.reasons.join(" ")).toMatch(/planted \w+ fault was not reviewed/);
  });

  it("refuses a verdict for a draft edited after its review was sent, and two records for one request", async () => {
    const a = await leftRunning();
    const { reviews } = await a.collect();
    const edited = structuredClone(a.carried);
    const record = edited.drafts.records.find((r) => r.status === "drafted")!;
    record.memo!.summary = record.memo!.summary.replace(/\.$/, ", and more.");
    const result = await a.assembled(reviews, edited);
    expect(result.decision).toBe("none");
    expect(result.records).toEqual({});
    expect(result.reasons.join(" ")).toContain(`The review of ${record.id} is not of the request it answers (its digest differs), so nothing is published.`);
    expect(result.memos.find((m) => m.ticker === record.ticker)!.detail.join(" ")).toContain("mismatch: the verdict is not for this draft, evidence, basis, model and effort");
    // The same verdict, also refused after a change of model or effort in the recorded plan.
    const effort = structuredClone(a.carried);
    effort.plan.config = { ...effort.plan.config, reviewer: { ...effort.plan.config.reviewer, effort: "high" } };
    expect((await a.assembled(reviews, effort)).decision).toBe("none");
    // A second review record for one request: neither verdict is trusted.
    const doubled = { ...reviews!, records: [...reviews!.records, { ...reviews!.records.at(-1)!, verdict: approve() }] };
    const twice = await a.assembled(doubled);
    expect(twice.decision).toBe("none");
    expect(twice.reasons.join(" ")).toMatch(/^Two records for one request \(m\d{3}\)/);
  });

  it("collects at no less than the verified Batch rate, whatever price the earlier run's record says", async () => {
    const a = await leftRunning();
    const honest = await a.collect();
    const cheap = structuredClone(a.carried);
    cheap.plan.config.reviewer.price = { input: 0, output: 0, cache: { read: 0, write: 0 } };
    const lowered = await a.collect(a.api.client, cheap);
    expect(lowered.reviews!.spent).toBeGreaterThan(0);
    expect(lowered.reviews!.spent).toBeCloseTo(honest.reviews!.spent, 9);
  });

  it.each([
    ["the review deadline passes", 2 * HOUR, 3 * HOUR, "timeout", "Not sent: the review deadline had passed"],
    ["the billing month changes", 12 * HOUR, 9 * HOUR + 1, "cap", "Not sent: the billing month changed during the run"],
  ] as const)("creates no batch when %s during the upload", async (_, wait, takes, kind, detail) => {
    const lane = await drafted(TICKERS.slice(0, 2));
    // 15:00 on Dec 31: an upload that takes long enough crosses the deadline, or midnight into January.
    const c = clock(Date.parse("2026-12-31T15:00:00Z")), api = fakeOpenAI(c);
    const slow: ReviewBatchClient = { ...api.client, upload: async (jsonl) => { c.advance(takes); return api.client.upload(jsonl); } };
    const { batch, reviews } = await submitReviewBatch(lane.p, lane.drafts, lane.stale.rewrite, lane.cfg, slow,
      { deadline: new Date(c.at() + wait), run: "101", attempt: "1", now: c.now, sleep: c.sleep, save: () => {} });
    expect(api.calls.upload).toHaveLength(1);
    expect(api.calls.create).toEqual([]);
    expect(batch).toMatchObject({ created: "no", batch: null, requests: [] });
    expect(reviews!.records.every((r) => r.attempts[0]!.kind === kind && r.attempts[0]!.detail[0] === detail)).toBe(true);
    expect(reviews!.spent).toBe(0);
  });
});

describe("memo lane: what the caps admit at the default prices", () => {
  it("prices a review at 4/20 through Batch (8/40 synchronously) and reserves its whole 25,000 output tokens", () => {
    const batch = laneConfig({ DEEPVALUE_MEMO_AI: "true" } as unknown as NodeJS.ProcessEnv);
    expect(DEFAULT_REVIEWER_PRICE).toBe("gpt-6.3-astra:4/20");
    expect(batch.reviewer).toMatchObject({ mode: "batch", effort: "medium", maxOutputTokens: 25_000, price: { input: 4, output: 20 } });
    expect(batch).toMatchObject({ runCap: 100, monthCap: 120, pilot: false, maxMemos: 300 });
    expect(reviewCeiling(batch.reviewer, "s".repeat(1000), "u".repeat(9000))).toBeCloseTo(((10_000 + batch.reviewer.overheadTokens) * 4 + 25_000 * 20) / 1e6, 12);
    const sync = laneConfig({ DEEPVALUE_MEMO_AI: "true", DEEPVALUE_MEMO_REVIEW_MODE: "sync" } as unknown as NodeJS.ProcessEnv);
    expect(sync.reviewer).toMatchObject({ mode: "sync", price: { input: 8, output: 40 } });
    // A price the owner sets is the Batch price, for exactly this model. Synchronous reviews always count at twice it,
    // so a Batch price left in place when the mode changes can never underprice them.
    expect(laneConfig({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:5/25" } as unknown as NodeJS.ProcessEnv).reviewer.price).toMatchObject({ input: 5, output: 25 });
    expect(laneConfig({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:5/25", DEEPVALUE_MEMO_REVIEW_MODE: "sync" } as unknown as NodeJS.ProcessEnv).reviewer.price)
      .toEqual({ input: 10, output: 50, cache: { read: 0.05, write: 1.25 } });
    expect(laneConfig({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.2-astra:4/20", DEEPVALUE_MEMO_REVIEW_MODE: "sync" } as unknown as NodeJS.ProcessEnv).reviewer.price).toBeNull();
    expect(laneConfig({ DEEPVALUE_MEMO_REVIEWER_EFFORT: "high" } as unknown as NodeJS.ProcessEnv).reviewer.effort).toBe("high");
    expect(() => laneConfig({ DEEPVALUE_MEMO_REVIEWER_EFFORT: "max" } as unknown as NodeJS.ProcessEnv)).toThrow(/^DEEPVALUE_MEMO_REVIEWER_EFFORT must be one of low, medium, high/);
    expect(() => laneConfig({ DEEPVALUE_MEMO_REVIEW_MODE: "stream" } as unknown as NodeJS.ProcessEnv)).toThrow(/^DEEPVALUE_MEMO_REVIEW_MODE must be one of batch, sync/);
  });

  it("admits as many memos as the run cap covers at those ceilings, and the pilot at most 25 within $25", () => {
    const all = Object.keys(SAVED);
    const stale = staleList(all);
    const admit = (env: Record<string, string>) => {
      const cfg = laneConfig({ DEEPVALUE_MEMO_AI: "true", ...env } as unknown as NodeJS.ProcessEnv);
      const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "caps", month: "2026-12" });
      const costs = Object.values(stale.rewrite).sort((a, b) => a.ticker.localeCompare(b.ticker)).slice(0, cfg.maxMemos)
        .map((c) => draftCeiling(cfg.drafter, MEMO_SYSTEM, draftRequest(c)) + reviewReserve(cfg, { company: c.company, ticker: c.ticker, asOf: c.asOf, facts: c.facts }));
      const fixed = p.ceiling - costs.slice(0, p.jobs.length).reduce((a, b) => a + b, 0);
      return { cfg, p, costs, fixed };
    };
    const full = admit({});
    expect(full.p.decision).toBe("go");
    expect(full.p.ceiling).toBeLessThanOrEqual(100);
    expect(full.p.jobs.length).toBe(affordable(full.costs, full.fixed, 100));
    // The next memo would not fit.
    expect(full.p.ceiling + full.costs[full.p.jobs.length]!).toBeGreaterThan(100);
    // A malformed switch fails like a malformed cap, never read as off.
    expect(() => laneConfig({ DEEPVALUE_MEMO_PILOT: "yes" } as unknown as NodeJS.ProcessEnv)).toThrow(/^DEEPVALUE_MEMO_PILOT must be one of true, false/);
    expect(laneConfig({ DEEPVALUE_MEMO_PILOT: "false" } as unknown as NodeJS.ProcessEnv).pilot).toBe(false);
    const pilot = admit({ DEEPVALUE_MEMO_PILOT: "true" });
    expect(pilot.cfg).toMatchObject({ pilot: true, runCap: 25, maxMemos: 25 });
    expect(pilot.p.jobs.length).toBeLessThanOrEqual(25);
    expect(pilot.p.ceiling).toBeLessThanOrEqual(25);
    // A run cap above $25 still gives the pilot $25; a lower one stands.
    expect(admit({ DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_RUN_CAP_USD: "10" }).cfg.runCap).toBe(10);
  });
});

describe("memo lane: a comparison pilot reviews each memo at two efforts", () => {
  /** The owner's comparison pilot: medium (the default) decides, low is compared. */
  const COMPARE = { DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_PILOT_COMPARE: "low" };
  const env = (vars: Record<string, string>) => vars as unknown as NodeJS.ProcessEnv;
  const isLow = (id: string) => id.endsWith("-low");
  const price = { input: 4, output: 20, cache: { read: 0.05, write: 1.25 } };
  const cost = (input: number, output: number) => actualCost(price, { inputTokens: input, outputTokens: output, cachedInputTokens: 0, cacheWriteTokens: 0 });

  it("is valid only in a batch pilot, only as low compared against a medium reviewer, and is parsed as strictly as the pilot switch", () => {
    expect(laneConfig(env({})).compare).toBeNull();
    expect(laneConfig(env({ DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_PILOT_COMPARE: " " })).compare).toBeNull();
    const cfg = laneConfig(env(COMPARE));
    expect(cfg).toMatchObject({ pilot: true, compare: "low", runCap: 25, maxMemos: 25, reviewer: { effort: "medium", mode: "batch" } });
    expect(reviewEfforts(cfg)).toEqual(["medium", "low"]);
    expect(reviewEfforts(laneConfig(env({ DEEPVALUE_MEMO_PILOT: "true" })))).toEqual(["medium"]);
    // Outside a pilot it is refused, never ignored.
    expect(() => laneConfig(env({ DEEPVALUE_MEMO_PILOT_COMPARE: "low" }))).toThrow(/^DEEPVALUE_MEMO_PILOT_COMPARE is only valid in a pilot/);
    expect(() => laneConfig(env({ DEEPVALUE_MEMO_PILOT: "false", DEEPVALUE_MEMO_PILOT_COMPARE: "low" }))).toThrow(/^DEEPVALUE_MEMO_PILOT_COMPARE is only valid in a pilot/);
    // A malformed value throws, like a malformed pilot switch.
    for (const value of ["LOW", "minimal", "true", "low,high"]) {
      expect(() => laneConfig(env({ ...COMPARE, DEEPVALUE_MEMO_PILOT_COMPARE: value }))).toThrow(/^DEEPVALUE_MEMO_PILOT_COMPARE must be one of low, medium, high/);
    }
    expect(() => laneConfig(env({ ...COMPARE, DEEPVALUE_MEMO_REVIEW_MODE: "sync" }))).toThrow(/^DEEPVALUE_MEMO_PILOT_COMPARE needs batch reviews/);
    // The owner's design and nothing else: medium publishes, low is compared. Any other pair is refused.
    expect(laneConfig(env({ ...COMPARE, DEEPVALUE_MEMO_REVIEWER_EFFORT: "medium" })).compare).toBe("low");
    for (const [reviewer, compare] of [["medium", "medium"], ["medium", "high"], ["high", "medium"], ["high", "low"], ["low", "medium"], ["low", "high"]]) {
      expect(() => laneConfig(env({ ...COMPARE, DEEPVALUE_MEMO_REVIEWER_EFFORT: reviewer!, DEEPVALUE_MEMO_PILOT_COMPARE: compare! })))
        .toThrow(new RegExp(`^DEEPVALUE_MEMO_PILOT_COMPARE compares low effort against a medium-effort reviewer only: .*\\(it is ${reviewer}\\)$`));
    }
  });

  it("documents the caps seed comparison against 7b7a222b", () => {
    const stale = staleList(Object.keys(SAVED));
    const reserve = (vars: Record<string, string>) => plan({
      config: laneConfig(env({ DEEPVALUE_MEMO_AI: "true", ...vars })), stale, historical: SAVED, names: NAMES, keys: KEYS,
      monthToDate: 0, openProposal: null, seed: "caps", month: "2026-12",
    });
    const batch = reserve({ DEEPVALUE_MEMO_RUN_CAP_USD: "150", DEEPVALUE_MEMO_MONTH_CAP_USD: "150" });
    const pilot = reserve(COMPARE);
    const docs = readFileSync("docs/memos.md", "utf8");
    expect(batch.jobs).toHaveLength(188);
    expect(pilot.jobs).toHaveLength(14);
    expect(docs).toContain(`$24.0808 at \`7b7a222b\` to $${pilot.ceiling.toFixed(4)}`);
    expect(docs).toContain(`$150 allowance, Batch admits ${batch.jobs.length} on both revisions`);
  });

  it("reserves both reviews of every memo and planted fault in full, so the $25 pilot admits fewer memos (the count the plan says)", () => {
    const stale = staleList(Object.keys(SAVED));
    const admit = (vars: Record<string, string>) => {
      const cfg = laneConfig(env({ DEEPVALUE_MEMO_AI: "true", ...vars }));
      return { cfg, p: plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "caps", month: "2026-12" }) };
    };
    const single = admit({ DEEPVALUE_MEMO_PILOT: "true" }), double = admit(COMPARE);
    const { cfg, p } = double;
    // Computed here from the ceilings, independently of the plan: each memo's draft and two full reviews, and six planted reviews.
    const candidates = Object.values(stale.rewrite).sort((a, b) => a.ticker.localeCompare(b.ticker)).slice(0, cfg.maxMemos);
    const costs = candidates.map((c) => draftCeiling(cfg.drafter, MEMO_SYSTEM, draftRequest(c)) + 2 * reviewReserve(cfg, { company: c.company, ticker: c.ticker, asOf: c.asOf, facts: c.facts }));
    const planted = 2 * p.planted.reduce((sum, x) => sum + reviewCeiling(cfg.reviewer, REVIEW_SYSTEM, reviewUserMessage(x.evidence, x.memo)), 0);
    const n = affordable(costs, planted, 25);
    expect(p.decision).toBe("go");
    expect(p.jobs.length).toBe(n);
    expect(p.ceiling).toBeCloseTo(planted + costs.slice(0, n).reduce((a, b) => a + b, 0), 9);
    expect(p.ceiling).toBeLessThanOrEqual(25);
    expect(p.ceiling + costs[n]!).toBeGreaterThan(25);
    // The same planted faults as the single-effort pilot, at twice the reservation, and fewer memos.
    expect(p.planted).toEqual(single.p.planted);
    expect(single.p.jobs.length).toBeGreaterThan(n);
    expect(n).toBe(14);
    expect(p.deferred.filter((d) => d.reason.startsWith("spending cap"))).toHaveLength(cfg.maxMemos - n);
  });

  it("holds both reviews back from the allowance before paying for a redraft", async () => {
    const run = async (vars: Record<string, string>) => {
      const cfg = config(vars), stale = staleList(TICKERS);
      const p = plan({ config: cfg, stale, historical: SAVED, names: NAMES, keys: KEYS, monthToDate: 0, openProposal: null, seed: "batch-seed", month: "2026-12" });
      const single = [...p.jobs.map((j) => reviewReserve(cfg, stale.rewrite[j.ticker]!)), ...p.planted.map((x) => reviewCeiling(cfg.reviewer, REVIEW_SYSTEM, reviewUserMessage(x.evidence, x.memo)))]
        .reduce((a, b) => a + b, 0);
      // Room for the first drafts, one and a half times the single-effort reviews, and a dollar: a redraft fits beside one review each, not two.
      const firstDrafts = p.jobs.length * actualCost(cfg.drafter.price!, usage(5000, 3000), 0.5);
      p.allowance = { ...p.allowance!, dollars: firstDrafts + 1.5 * single + 1 };
      const advice = mockDrafter((job, attempt, ticker) => {
        if (attempt > 1 || ticker !== "AAPL") return "memo";
        const memo = savedMemo(ticker);
        memo.summary += " Investors should buy the shares.";
        return { id: job.id, ok: true, value: memo, usage: usage(5000, 3000) };
      });
      return draft(p, stale.rewrite, cfg, advice.provider, { deadline: new Date(START + 3 * HOUR), classify: batchFailure, now: () => new Date(START) });
    };
    const aapl = (d: DraftState) => d.records.find((r) => r.ticker === "AAPL")!;
    expect(aapl(await run({ DEEPVALUE_MEMO_PILOT: "true" })).status).toBe("drafted");
    const compared = aapl(await run(COMPARE));
    expect(compared.status).toBe("failed");
    expect(compared.attempts.at(-1)).toEqual({ kind: "cap", detail: ["No redraft: the spending cap leaves no room for it"] });
  });

  it("sends every review twice in one batch, at each effort, each with its own digest and custom_id, reserving both", async () => {
    const { cfg, p, drafts, stale } = await drafted(TICKERS, COMPARE);
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 40 * MIN });
    const { batch, reviews } = await submit(p, drafts, stale, cfg, api.client, c);
    const sent = api.requests();
    const ids = ["p1", "p2", "p3", ...p.jobs.map((j) => j.id)];
    expect(sent.map((r) => requestIdOf(r.custom_id))).toEqual(ids.flatMap((id) => [id, `${id}-low`]));
    expect(new Set(sent.map((r) => r.custom_id)).size).toBe(2 * ids.length);
    for (const r of sent) expect(r.body).toMatchObject({ model: "gpt-6.3-astra", reasoning: { effort: isLow(requestIdOf(r.custom_id)) ? "low" : "medium" }, max_output_tokens: 25_000 });
    expect(batch).toMatchObject({ effort: "medium", compare: "low" });
    for (const id of ids) {
      const [medium, low] = [batch.requests.find((r) => r.id === id && !r.effort)!, batch.requests.find((r) => r.id === id && r.effort === "low")!];
      // The same text, priced the same, under its own digest: a verdict at one effort never stands for the other.
      expect(low.digest).not.toBe(medium.digest);
      expect(low.ceiling).toBe(medium.ceiling);
      expect(low.customId).toBe(`r101-a1-${id}-low-${low.digest.slice(0, 32)}`);
    }
    // The record survives the pending artifact's schema with both efforts, and checks as its own.
    const carried = PendingBatchRecord.parse(JSON.parse(JSON.stringify(batch))) as ReviewBatch;
    expect(carried.compare).toBe("low");
    expect(carried.requests.filter((r) => r.effort === "low")).toHaveLength(ids.length);
    expect(batchRecordProblem(carried)).toBeNull();
    const tampered = (change: (b: ReviewBatch) => void) => { const b = structuredClone(carried); change(b); return batchRecordProblem(b); };
    expect(tampered((b) => { b.requests[1]!.effort = "high"; })).toMatch(/at an effort the batch was not sent at/);
    expect(tampered((b) => { delete b.requests[1]!.effort; })).toMatch(/lists a request twice|custom_id is not its own/);
    expect(tampered((b) => { b.compare = "medium"; })).toBe("its comparison is not low effort against medium");
    expect(tampered((b) => { b.effort = "high"; })).toBe("its comparison is not low effort against medium");
    expect(tampered((b) => { delete b.compare; })).toMatch(/at an effort the batch was not sent at/);
    // A low review's ceiling moved onto its medium one, the total unchanged: the pair no longer reviews the same text.
    const pair = (b: ReviewBatch) => [b.requests.find((r) => r.id === "m001" && !r.effort)!, b.requests.find((r) => r.id === "m001" && r.effort === "low")!] as const;
    expect(tampered((b) => { const [medium, low] = pair(b); medium.ceiling += low.ceiling; low.ceiling = 0; }))
      .toBe("its low-effort reviews are not one for each medium-effort review, on the same memo at the same ceiling");
    expect(tampered((b) => { b.requests = b.requests.filter((r) => !(r.id === "m001" && r.effort === "low")); }))
      .toBe("its low-effort reviews are not one for each medium-effort review, on the same memo at the same ceiling");
    // And recomputed from the plan and drafts as a later run reads them, every request is exactly its own.
    const carriedPlan = JSON.parse(JSON.stringify(p)) as Plan, carriedDrafts = JSON.parse(JSON.stringify(drafts)) as DraftState;
    expect(batchRequestsProblem(carriedPlan, carriedDrafts, carried, cfg.reviewer)).toBeNull();
    const onto = structuredClone(carried);
    const [medium, low] = pair(onto);
    medium.ceiling += low.ceiling;
    low.ceiling = 0;
    expect(batchRequestsProblem(carriedPlan, carriedDrafts, onto, cfg.reviewer)).toBe("request m001's ceiling is not its own text's");
    // Each effort's reviews are kept apart, and what each cost adds up to the batch.
    expect(reviews!.records.map((r) => r.id)).toEqual(ids);
    expect(reviews!.records.every((r) => r.effort === "medium")).toBe(true);
    expect(reviews!.comparison!.effort).toBe("low");
    expect(reviews!.comparison!.records.map((r) => r.id)).toEqual(ids);
    expect(reviews!.comparison!.records.every((r) => r.effort === "low" && r.status === "reviewed")).toBe(true);
    expect(reviews!.byEffort!.map((e) => [e.effort, e.requests])).toEqual([["medium", ids.length], ["low", ids.length]]);
    expect(reviews!.byEffort!.reduce((sum, e) => sum + e.spent, 0)).toBeCloseTo(reviews!.spent, 12);
    expect(reviews!.spent).toBeCloseTo(2 * ids.length * cost(6000, 3000), 12);
    // Both reviews of every planted and drafted memo were reserved in the plan: the batch holds no more than that.
    expect(batch.requests.reduce((sum, r) => sum + r.ceiling, 0)).toBeLessThanOrEqual(p.ceiling - drafts.spent);
  });

  it("never lets a comparison verdict publish, edit or block a memo", async () => {
    const baseline = await drafted(TICKERS, { DEEPVALUE_MEMO_PILOT: "true" });
    const c0 = clock(), plain = fakeOpenAI(c0, { endsAfter: 20 * MIN, fate: (id) => (id.startsWith("p") ? "reject" : id === "m003" ? reject([4]) : "approve") });
    const before = await submit(baseline.p, baseline.drafts, baseline.stale, baseline.cfg, plain.client, c0);
    const expected = await assemble({ plan: baseline.p, drafts: baseline.drafts, reviews: before.reviews!, stale: baseline.stale, saved: SAVED, config: baseline.cfg, savedOn: "2026-12-18" });
    expect(expected.decision).toBe("publish");
    expect(expected.pilot).toBeUndefined();
    // The same memos and medium verdicts, while low rejects what medium approved, approves what it rejected, edits
    // with text that does not apply, answers twice and misses every planted fault.
    const lane = await drafted(TICKERS, COMPARE);
    const edits: Verdict = { verdict: "edits", rules: [1], reasons: ["x"], edits: [{ part: "summary", section: null, paragraph: null, find: "not in the memo", replace: "y" }] };
    const lowFate = (id: string): Fate => id.startsWith("p") ? "approve" : id === "m003-low" ? "approve" : id === "m001-low" ? reject([1, 2]) : id === "m002-low" ? edits : "truncated";
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 20 * MIN, fate: (id) => (isLow(id) ? lowFate(id) : id.startsWith("p") ? "reject" : id === "m003" ? reject([4]) : "approve") });
    const { reviews } = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
    const result = await assemble({ plan: lane.p, drafts: lane.drafts, reviews: reviews!, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2026-12-18" });
    expect(lane.p.jobs).toEqual(baseline.p.jobs);
    expect(result.decision).toBe(expected.decision);
    expect(result.reasons).toEqual(expected.reasons);
    expect(result.memos).toEqual(expected.memos);
    expect(result.records).toEqual(expected.records);
    expect(result.planted).toEqual(expected.planted);
    expect(result.memos.find((m) => m.ticker === lane.p.jobs[2]!.ticker)!.outcome).toBe("rejected");
    expect(reviews!.comparison!.records.find((r) => r.id === "m002")).toMatchObject({ status: "reviewed", verdict: { verdict: "edits" } });
    // A second comparison answer for one memo is never read as a medium verdict, and no conflict is raised.
    const twice = structuredClone(reviews!);
    twice.comparison!.records.push({ ...twice.comparison!.records.at(-1)!, verdict: reject([5]) });
    const again = await assemble({ plan: lane.p, drafts: lane.drafts, reviews: twice, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2026-12-18" });
    expect(again.decision).toBe("publish");
    expect(again.records).toEqual(expected.records);
    // What the comparison said is only reported.
    expect(result.pilot!.comparison).toMatchObject({ effort: "low", canaries: { caught: 0, of: 3 } });
    expect(result.pilot!.rule.eligible).toBe(false);
  });

  it("does not block on a comparison canary miss, says it first, and still blocks on a reviewer's own miss", async () => {
    const lane = await drafted(TICKERS, COMPARE);
    const fault = lane.p.planted[1]!.fault;
    const run = async (fate: (id: string) => Fate) => {
      const c = clock(), api = fakeOpenAI(c, { endsAfter: 20 * MIN, fate });
      const { reviews } = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
      return assemble({ plan: lane.p, drafts: lane.drafts, reviews: reviews!, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2026-12-18" });
    };
    // Low approves the second planted fault: medium caught all three, so the run publishes.
    const lowMiss = await run((id) => (id === "p2-low" ? "approve" : id.startsWith("p") ? "reject" : "approve"));
    expect(lowMiss.decision).toBe("publish");
    expect(lowMiss.reasons).toEqual([]);
    expect(lowMiss.planted.every((x) => x.reviewerCaught)).toBe(true);
    expect(lowMiss.pilot!.primary.canaries).toEqual({ caught: 3, of: 3, missed: [], notReviewed: [] });
    expect(lowMiss.pilot!.comparison.canaries).toEqual({ caught: 2, of: 3, missed: [fault], notReviewed: [] });
    const warning = canaryWarning(lowMiss.pilot!)!;
    expect(warning).toBe(`**Comparison pilot: the low-effort reviewer missed 1 of 3 planted faults (${fault}).** This does not block the run: only the medium-effort verdicts publish, edit or block a memo. It does fail the decision rule for making low the default.`);
    const text = resultSummary(lowMiss);
    expect(text.split("\n\n")[1]).toBe(warning);
    expect(text).toContain("### Comparison pilot: medium against low effort");
    // Medium approves it and low rejects it: the reviewer's own miss blocks the run as before.
    const mediumMiss = await run((id) => (id === "p2" ? "approve" : id.startsWith("p") ? "reject" : "approve"));
    expect(mediumMiss.decision).toBe("none");
    expect(mediumMiss.reasons).toContain(`The reviewer approved the planted ${fault} fault.`);
    expect(mediumMiss.records).toEqual({});
    expect(mediumMiss.pilot!.primary.canaries).toEqual({ caught: 2, of: 3, missed: [fault], notReviewed: [] });
    expect(mediumMiss.pilot!.comparison.canaries.caught).toBe(3);
    expect(canaryWarning(mediumMiss.pilot!)).toBeNull();
  });

  it("measures each effort and compares their verdicts, naming memos by ticker and rules by number only", async () => {
    // Medium thinks more than low; each memo's usage grows with its number (m001..m006); planted memos are longer.
    const k = (id: string) => Number(/^m0*(\d+)/.exec(id)?.[1] ?? 0);
    const used = (id: string) => id.startsWith("p") ? { input: 7000, reasoning: isLow(id) ? 300 : 4000, output: isLow(id) ? 700 : 4500 }
      : isLow(id) ? { input: 6000, reasoning: 100 * k(id), output: 100 * k(id) + 400 } : { input: 6000, reasoning: 1000 * k(id), output: 1000 * k(id) + 500 };
    const fates: Record<string, Fate> = { m002: reject([3]), "m002-low": "approve", "m004-low": reject([6]), "m006-low": "truncated", "p2-low": "approve" };
    const lane = await drafted(TICKERS, COMPARE);
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 20 * MIN, usage: used, fate: (id) => fates[id] ?? (id.startsWith("p") ? "reject" : "approve") });
    const { reviews } = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
    const result = await assemble({ plan: lane.p, drafts: lane.drafts, reviews: reviews!, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2026-12-18" });
    // Medium rejected one memo of six: within the 20% the lane allows, so the other five publish.
    expect(result.decision).toBe("publish");
    expect(result.counts).toMatchObject({ attempted: 6, rewritten: 5, rejected: 1 });
    const report = result.pilot!;
    const ticker = (n: number) => lane.p.jobs[n - 1]!.ticker;
    // Worked by hand: medium's reasoning is 1,000..6,000 on the memos and 4,000 on each planted one; low's 100..600 and 300.
    const all = { total: 9, reported: 9, expired: 0, failed: 0, unknown: 0, unsent: 0 };
    expect(report.primary).toEqual({
      effort: "medium", role: "primary", requests: all,
      tokens: { input: { n: 9, mean: 57000 / 9, p90: 7000, max: 7000 }, output: { n: 9, mean: (24000 + 13500) / 9, p90: 6500, max: 6500 },
        reasoning: { n: 9, mean: 33000 / 9, p90: 6000, max: 6000 } },
      cost: { total: expect.any(Number), perReview: expect.any(Number), perMemoReview: expect.any(Number) },
      verdicts: { approve: 5, edits: 0, reject: 1 }, noVerdict: 0, truncated: 0, canaries: { caught: 3, of: 3, missed: [], notReviewed: [] },
    });
    // A truncated review reported its usage: it is measured, and returned no verdict.
    expect(report.comparison).toMatchObject({
      effort: "low", role: "comparison", requests: all,
      tokens: { reasoning: { n: 9, mean: 3000 / 9, p90: 600, max: 600 }, input: { n: 9, mean: 57000 / 9, p90: 7000, max: 7000 } },
      verdicts: { approve: 4, edits: 0, reject: 1 }, noVerdict: 1, truncated: 1, canaries: { caught: 2, of: 3, missed: [lane.p.planted[1]!.fault], notReviewed: [] },
    });
    // Mean cost per memo review at 4/20: medium (6,000 in, 4,000 out on average) $0.104; low (6,000 in, 750 out) $0.039.
    expect(report.primary.cost.perMemoReview).toBeCloseTo(0.104, 12);
    expect(report.comparison.cost.perMemoReview).toBeCloseTo(0.039, 12);
    expect(report.primary.cost.total).toBeCloseTo(0.104 * 6 + 3 * cost(7000, 4500), 12);
    expect(report.primary.cost.perReview).toBeCloseTo((0.104 * 6 + 3 * 0.118) / 9, 12);
    expect(report.projection).toEqual({ memos: MONTHLY_MEMOS, sufficient: true, byEffort: [
      { effort: "medium", perMemo: expect.closeTo(0.104, 12), average: expect.closeTo(39.104, 9), peak: expect.closeTo(65, 9), canariesPerRun: expect.closeTo(0.354, 12) },
      { effort: "low", perMemo: expect.closeTo(0.039, 12), average: expect.closeTo(14.664, 9), peak: expect.closeTo(24.375, 9), canariesPerRun: expect.closeTo(0.126, 12) },
    ] });
    // m006 has no low verdict (truncated), so five of the six memos sent are compared: m002 and m004 differ. Five is
    // under the six (90% of six) the rule needs, so agreement is reported but not judged.
    expect(report.agreement).toEqual({ sent: 6, compared: 5, agreed: 3, rate: 0.6, minCompared: 6, required: 5, notCompared: 1 });
    expect(report.disagreements).toEqual([
      { ticker: ticker(2), primary: { verdict: "reject", rules: [3] }, comparison: { verdict: "approve", rules: [] } },
      { ticker: ticker(4), primary: { verdict: "approve", rules: [] }, comparison: { verdict: "reject", rules: [6] } },
    ]);
    expect(report.lenientOverRejected).toBe(1);
    expect(report.rule).toEqual({ canaries: false, agreement: false, neverLenientOverRejected: false, sample: { compared: false, canaries: true, usage: true },
      verdict: "no", eligible: false, reasons: [
        `low missed 1 of 3 planted faults (${lane.p.planted[1]!.fault})`,
        `low approved or edited 1 memo(s) medium rejected (${ticker(2)})`,
        "only 5 of the 6 memos sent had a verdict from both efforts, under the 6 (90%) the rule needs",
      ] });
    // The Markdown: every measure, every disagreement, the projection and the rule.
    const md = pilotMarkdown(report);
    expect(md).toContain("| Reasoning tokens, mean / p90 / max | 3,667 / 6,000 / 6,000 | 333 / 600 / 600 |");
    expect(md).toContain("| Approve / edits / reject | 5 / 0 / 1 | 4 / 0 / 1 |");
    expect(md).toContain("| Truncated or incomplete | 0 | 1 |");
    expect(md).toContain("| Review requests (planted included) | 9 | 9 |");
    expect(md).toContain("| Expired or cancelled, not billed | 0 | 0 |");
    expect(md).toContain("Of the 6 memos whose reviews were sent, 5 had a verdict from both efforts; they agreed on 3 (60.0%).");
    expect(md).toContain(`| ${ticker(2)} | reject (rules 3 (invented events)) | approve (no rule cited) |`);
    expect(md).toContain("| medium | $0.1040 | $39.10 | $65.00 | $0.35 |");
    expect(md).toContain("| low | $0.0390 | $14.66 | $24.38 | $0.13 |");
    expect(md).toContain("- Agrees with medium on at least 95% of verdicts: not measured (3 of 5, 60.0%). With 5 memos, 95% means 5 of 5 must agree.");
    expect(md).toContain("- Never approves or edits a memo medium rejects: **no** (1).");
    expect(md).toContain("- Sample: 5 of 6 memos sent compared, of the 6 (90%) needed; usage reported at both efforts: yes.");
    expect(md).toContain(`**low eligible: no.** Low missed 1 of 3 planted faults (${lane.p.planted[1]!.fault}); low approved or edited 1 memo(s) medium rejected (${ticker(2)}); ` +
      "only 5 of the 6 memos sent had a verdict from both efforts, under the 6 (90%) the rule needs.");
    // Nothing of a memo's text: no headline, summary, reason or edit, and no figure beyond the measures.
    const written = JSON.stringify(report) + md;
    for (const job of lane.p.jobs) {
      const memo = lane.drafts.records.find((r) => r.id === job.id)!.memo!;
      expect(written).not.toContain(memo.headline);
      expect(written).not.toContain(memo.summary.slice(0, 40));
    }
    for (const reason of ["Breaks a rule", "Supported by the facts"]) expect(written).not.toContain(reason);
  });

  it("fails the rule when low returns edits for a memo medium rejects, as when it approves one, even with 95% agreement", async () => {
    // In the lane: low's edits on a memo medium rejects are never applied, and count against low.
    const lane = await drafted(TICKERS, COMPARE);
    const edits: Verdict = { verdict: "edits", rules: [3], reasons: ["x"], edits: [{ part: "summary", section: null, paragraph: null, find: "the", replace: "a" }] };
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 20 * MIN, fate: (id) => (id === "m003" ? reject([3]) : id === "m003-low" ? edits : id.startsWith("p") ? "reject" : "approve") });
    const { reviews } = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
    const result = await assemble({ plan: lane.p, drafts: lane.drafts, reviews: reviews!, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2026-12-18" });
    const rejected = lane.p.jobs[2]!.ticker;
    expect(result.decision).toBe("publish");
    expect(result.memos.find((m) => m.ticker === rejected)!.outcome).toBe("rejected");
    expect(result.records[rejected]).toBeUndefined();
    expect(result.pilot!.disagreements).toEqual([{ ticker: rejected, primary: { verdict: "reject", rules: [3] }, comparison: { verdict: "edits", rules: [3] } }]);
    expect(result.pilot!.lenientOverRejected).toBe(1);
    expect(result.pilot!.rule).toMatchObject({ canaries: true, neverLenientOverRejected: false, verdict: "no", eligible: false });
    expect(result.pilot!.rule.reasons).toContain(`low approved or edited 1 memo(s) medium rejected (${rejected})`);

    // On its own: twenty memos, nineteen agreeing (95%, the most one disagreement allows), and every planted fault caught.
    // The one disagreement decides: low edits or approves what medium rejects fails the rule; low rejecting what
    // medium passed does not.
    const record = (id: number, effort: "medium" | "low", verdict: Verdict): ReviewRecord => ({ id: `m${String(id).padStart(3, "0")}`, ticker: `T${id}`, planted: false,
      status: "reviewed", verdict, attempts: [{ kind: "ok", detail: [] }], effort, cost: 0.1, usage: { inputTokens: 6000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteTokens: 0, reasoningTokens: 1500 },
      billing: "reported" });
    const report = (medium: Verdict, low: Verdict) => {
      const memos = Array.from({ length: 20 }, (_, n) => n === 0
        ? { ticker: "T1", primary: record(1, "medium", medium), comparison: record(1, "low", low) }
        : { ticker: `T${n + 1}`, primary: record(n + 1, "medium", approve()), comparison: record(n + 1, "low", approve()) });
      return pilotReport({ efforts: { primary: "medium", comparison: "low" }, records: { primary: memos.map((m) => m.primary), comparison: memos.map((m) => m.comparison) }, memos,
        canaries: (["figure", "comparison", "advice"] as const).map((fault) => ({ fault, primary: "caught" as const, comparison: "caught" as const })) });
    };
    expect(requiredAgreement(20)).toBe(19);
    expect(requiredAgreement(14)).toBe(14);
    for (const low of [edits, approve()]) {
      const r = report(reject([3]), low);
      expect(r.agreement).toEqual({ sent: 20, compared: 20, agreed: 19, rate: 0.95, minCompared: 18, required: 19, notCompared: 0 });
      expect(r.lenientOverRejected).toBe(1);
      expect(r.rule).toEqual({ canaries: true, agreement: true, neverLenientOverRejected: false, sample: { compared: true, canaries: true, usage: true },
        verdict: "no", eligible: false, reasons: ["low approved or edited 1 memo(s) medium rejected (T1)"] });
      expect(pilotMarkdown(r)).toContain("**low eligible: no.** Low approved or edited 1 memo(s) medium rejected (T1).");
    }
    // Stricter than medium, on one memo of twenty: still eligible.
    const stricter = report(approve(), reject([3]));
    expect(stricter.lenientOverRejected).toBe(0);
    expect(stricter.rule).toMatchObject({ agreement: true, neverLenientOverRejected: true, verdict: "yes", eligible: true });
  });

  it("takes the 90th percentile by nearest rank", () => {
    expect(stats([])).toBeNull();
    expect(stats([5])).toEqual({ n: 1, mean: 5, p90: 5, max: 5 });
    expect(stats([10, 9, 8, 7, 6, 5, 4, 3, 2, 1])).toEqual({ n: 10, mean: 5.5, p90: 9, max: 10 });
    expect(stats(Array.from({ length: 20 }, (_, i) => i + 1))).toEqual({ n: 20, mean: 10.5, p90: 18, max: 20 });
  });

  it("across a month boundary: sends nothing at either effort once the month has changed, and reports a batch collected in the next month", async () => {
    const lane = await drafted(TICKERS, COMPARE);
    // The billing month changed before the batch was made: every review at both efforts is unsent, none counted twice.
    const late = reviewBatchRequests(lane.p, lane.drafts, lane.stale.rewrite, lane.cfg, new Date("2027-01-01T00:00:01Z"));
    expect(late.jobs).toEqual([]);
    expect(late.unsent.map((r) => `${r.id}/${r.effort}`)).toEqual(["p1", "p2", "p3", ...lane.p.jobs.map((j) => j.id)].flatMap((id) => [`${id}/medium`, `${id}/low`]));
    const unsentBatch: ReviewBatch = { schema: 1, run: "101", attempt: "1", month: "2026-12", submitted: "2027-01-01T00:00:01.000Z", model: lane.cfg.reviewer.model,
      effort: "medium", compare: "low", created: "no", inputFile: null, batch: null, status: null, requests: [], unsent: late.unsent };
    const none = batchReviews(unsentBatch, new Map(), lane.cfg, "Not sent");
    expect(none.records.map((r) => r.effort)).toEqual(Array(9).fill("medium"));
    expect(none.comparison!.records.map((r) => r.effort)).toEqual(Array(9).fill("low"));
    const nothing = await assemble({ plan: lane.p, drafts: lane.drafts, reviews: none, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2027-01-01" });
    expect(nothing.decision).toBe("none");
    expect(nothing.reasons.join(" ")).not.toMatch(/Two records for one request/);
    expect(nothing.pilot).toMatchObject({ primary: { requests: { total: 9, unsent: 9, reported: 0 } }, comparison: { requests: { total: 9, unsent: 9, reported: 0 } },
      agreement: { sent: 0, compared: 0, rate: null }, projection: { sufficient: false }, rule: { verdict: "insufficient data", eligible: false } });
    // Sent at 23:30 on Dec 31 and still running at midnight; collected on Jan 1 with both efforts' results.
    const c = clock(Date.parse("2026-12-31T23:30:00Z")), api = fakeOpenAI(c, { endsAfter: 2 * HOUR });
    const sent = await submitReviewBatch(lane.p, lane.drafts, lane.stale.rewrite, lane.cfg, api.client, { deadline: new Date(c.at() + 20 * MIN), run: "101", attempt: "1",
      now: c.now, sleep: c.sleep, pollMs: MIN, save: () => {} });
    expect(sent.reviews).toBeNull();
    expect(sent.batch).toMatchObject({ month: "2026-12", compare: "low", created: "yes" });
    const pending = pendingResult(lane.p, lane.drafts, sent.batch, lane.stale);
    expect(pending.spend.reviews).toBeCloseTo(sent.batch.requests.reduce((sum, r) => sum + r.ceiling, 0), 9);
    expect(pending.counts.pending).toBe(lane.p.jobs.length);
    c.advance(8 * HOUR);
    const carried = PendingBatchRecord.parse(JSON.parse(JSON.stringify(sent.batch))) as ReviewBatch;
    const { reviews } = await collectReviewBatch(carried, lane.cfg, api.client, { now: c.now, sleep: c.sleep });
    expect(reviews!.comparison!.records).toHaveLength(9);
    const result = await assemble({ plan: lane.p, drafts: lane.drafts, reviews: reviews!, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2027-01-01",
      collected: { run: "101", attempt: "1" } });
    expect(result.decision).toBe("publish");
    expect(result.pilot!.agreement).toEqual({ sent: 6, compared: 6, agreed: 6, rate: 1, minCompared: 6, required: 6, notCompared: 0 });
    expect(result.pilot!.rule).toEqual({ canaries: true, agreement: true, neverLenientOverRejected: true, sample: { compared: true, canaries: true, usage: true },
      verdict: "yes", eligible: true,
      reasons: ["low caught 3 of 3 planted faults", "low agreed with medium on 6 of 6 memos compared (100.0%)", "low approved or edited no memo medium rejected"] });
    const md = pilotMarkdown(result.pilot!);
    expect(md).toContain("(6 of 6, 100.0%). With 6 memos, 95% means 6 of 6 must agree.");
    expect(md).toContain("**low eligible: yes.** Low caught 3 of 3 planted faults; low agreed with medium on 6 of 6 memos compared (100.0%); low approved or edited no memo medium rejected.");
  });

  /** The comparison pilot's lane on TICKERS, with each review's fate; `endsAfter` past the two-hour deadline leaves it for collection. */
  async function comparedLane(fate: (id: string) => Fate, extra: Parameters<typeof fakeOpenAI>[1] = {}) {
    const lane = await drafted(TICKERS, COMPARE);
    const at = (endsAfter: number) => { const c = clock(); return { c, api: fakeOpenAI(c, { ...extra, endsAfter, fate }) }; };
    /** The reviews read within the run. */
    const now = async () => { const { c, api } = at(20 * MIN); return (await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c)).reviews!; };
    /** The reviews a later run collects, from the batch record as the pending artifact carries it. */
    const later = async () => {
      const { c, api } = at(3 * HOUR);
      const left = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
      expect(left.reviews).toBeNull();
      c.advance(4 * HOUR);
      const carried = PendingBatchRecord.parse(JSON.parse(JSON.stringify(left.batch))) as ReviewBatch;
      return (await collectReviewBatch(carried, lane.cfg, api.client, { now: c.now, sleep: c.sleep })).reviews!;
    };
    const assembled = (reviews: ReviewState, stale = lane.stale) =>
      assemble({ plan: lane.p, drafts: lane.drafts, reviews, stale, saved: SAVED, config: lane.cfg, savedOn: "2026-12-19", collected: { run: "101", attempt: "1" } });
    return { lane, now, later, assembled, idOf: (ticker: string) => lane.p.jobs.find((j) => j.ticker === ticker)!.id };
  }

  it("never takes an answer at the other effort for a request: AAPL's medium and low answers swapped block AAPL, at once and on collection", async () => {
    const base = await drafted(TICKERS, COMPARE);
    const aapl = base.p.jobs.find((j) => j.ticker === "AAPL")!.id;
    const fate = (id: string): Fate => (id === aapl ? reject([3]) : id === `${aapl}-low` ? "approve" : id.startsWith("p") ? "reject" : "approve");
    // Unswapped, medium rejects AAPL and low's approval is only reported.
    const plain = await comparedLane(fate);
    expect((await plain.assembled(await plain.now())).memos.find((m) => m.ticker === "AAPL")!.outcome).toBe("rejected");
    // Each answer under the other's custom_id: medium's slot holds low's approval, low's holds medium's rejection.
    const swapped = await comparedLane(fate, { rows: (rows) => {
      const medium = rows.get(aapl)!, low = rows.get(`${aapl}-low`)!;
      [medium.response, low.response] = [low.response, medium.response];
    } });
    for (const reviews of [await swapped.now(), await swapped.later()]) {
      expect(reviews.records.find((r) => r.id === aapl)).not.toHaveProperty("verdict");
      expect(reviews.records.find((r) => r.id === aapl)).toMatchObject({ status: "failed",
        attempts: [{ kind: "mismatch", detail: ["The review did not run at medium effort", "billing unknown, counted at its ceiling"] }] });
      expect(reviews.comparison!.records.find((r) => r.id === aapl)).toMatchObject({ status: "failed", usage: null, billing: "unknown",
        attempts: [{ kind: "mismatch", detail: ["The review did not run at low effort", "billing unknown, counted at its ceiling"] }] });
      // Both at their full reservation.
      expect(reviews.byEffort!.map((e) => [e.effort, e.unknown.requests])).toEqual([["medium", 1], ["low", 1]]);
      const result = await swapped.assembled(reviews);
      expect(result.memos.find((m) => m.ticker === "AAPL")!.outcome).toBe("failed");
      expect(result.records.AAPL).toBeUndefined();
      // The other memos publish as before.
      expect(result.decision).toBe("publish");
      expect(Object.keys(result.records).sort()).toEqual(TICKERS.filter((t) => t !== "AAPL"));
    }
  });

  it("fails a malformed low answer alone, at its ceiling, at once and on collection, and still refuses a batch with a foreign line", async () => {
    const fate = (id: string): Fate => (id === "m001-low" ? "output-object" : id === "m002-low" ? "output-null" : id.startsWith("p") ? "reject" : "approve");
    const run = await comparedLane(fate);
    const ceilingOf = (id: string) => reviewCeiling(run.lane.cfg.reviewer, REVIEW_SYSTEM, reviewUserMessage(run.lane.p.jobs.find((j) => j.id === id)!.evidence,
      run.lane.drafts.records.find((r) => r.id === id)!.memo!));
    for (const reviews of [await run.now(), await run.later()]) {
      for (const id of ["m001", "m002"]) {
        expect(reviews.comparison!.records.find((r) => r.id === id)).toMatchObject({ status: "failed", usage: null, billing: "unknown", cost: ceilingOf(id),
          attempts: [{ kind: "invalid", detail: ["The review's output could not be read", "billing unknown, counted at its ceiling"] }] });
      }
      // Medium is untouched: every one of its reviews is read, and every memo publishes.
      expect(reviews.records.every((r) => r.status === "reviewed" && r.billing === "reported")).toBe(true);
      expect(reviews.byEffort!.map((e) => [e.effort, e.unknown.requests])).toEqual([["medium", 0], ["low", 2]]);
      const result = await run.assembled(reviews);
      expect(result.decision).toBe("publish");
      expect(result.counts.rewritten).toBe(TICKERS.length);
      expect(result.pilot!.agreement).toMatchObject({ sent: 6, compared: 4, notCompared: 2 });
    }
    // Identity stays strict: a line under a corrupted custom_id beside them still means the files are not this batch's.
    const foreign = await comparedLane(fate, { rows: (rows) => { rows.get("m003")!.custom_id = rows.get("m003")!.custom_id.replace(/[a-f0-9]{32}$/, "0".repeat(32)); } });
    for (const reviews of [await foreign.now(), await foreign.later()]) {
      expect([...reviews.records, ...reviews.comparison!.records].every((r) => r.status === "failed" && r.attempts[0]!.kind === "mismatch" && r.usage === null)).toBe(true);
      expect((await foreign.assembled(reviews)).decision).toBe("none");
    }
  });

  it("compares a memo whose data changed before collection on the request it was sent as: a deferral never hides a disagreement", async () => {
    const base = await drafted(TICKERS, COMPARE);
    const aapl = base.p.jobs.find((j) => j.ticker === "AAPL")!.id;
    const run = await comparedLane((id) => (id === aapl ? reject([3]) : id === `${aapl}-low` ? "approve" : id.startsWith("p") ? "reject" : "approve"));
    const reviews = await run.later();
    // AAPL left the rewrite inputs before collection, or its evidence changed: deferred for publication either way.
    const gone = structuredClone(run.lane.stale);
    delete gone.rewrite.AAPL;
    const moved = structuredClone(run.lane.stale);
    moved.rewrite.AAPL = { ...moved.rewrite.AAPL!, digest: "f".repeat(64) };
    for (const stale of [gone, moved]) {
      const result = await run.assembled(reviews, stale);
      expect(result.memos.find((m) => m.ticker === "AAPL")!.outcome).toBe("deferred");
      expect(result.decision).toBe("publish");
      const report = result.pilot!;
      expect(report.agreement).toEqual({ sent: 6, compared: 6, agreed: 5, rate: 5 / 6, minCompared: 6, required: 6, notCompared: 0 });
      expect(report.disagreements).toEqual([{ ticker: "AAPL", primary: { verdict: "reject", rules: [3] }, comparison: { verdict: "approve", rules: [] } }]);
      expect(report.lenientOverRejected).toBe(1);
      expect(report.rule).toMatchObject({ agreement: false, neverLenientOverRejected: false, verdict: "no", eligible: false });
      expect(pilotMarkdown(report)).toContain("**low eligible: no.**");
    }
    // Still checked against the request it was sent as: a low verdict that is not for that request is left out.
    const forged = structuredClone(reviews);
    forged.comparison!.records.find((r) => r.id === aapl)!.digest = "0".repeat(64);
    const report = (await run.assembled(forged, gone)).pilot!;
    expect(report.agreement).toMatchObject({ sent: 6, compared: 5, notCompared: 1 });
    expect(report.rule).toMatchObject({ verdict: "insufficient data", eligible: false });
  });

  it("requires one result per canonical fault, regardless of canary order", async () => {
    const run = await comparedLane((id) => id.startsWith("p") ? "reject" : "approve");
    const reviews = await run.now();
    const primary = reviews.records.find((r) => !r.planted)!;
    const comparison = reviews.comparison!.records.find((r) => r.id === primary.id)!;
    const report = (faults: Fault[]) => pilotReport({
      efforts: { primary: "medium", comparison: "low" }, records: { primary: [primary], comparison: [comparison] },
      memos: [{ ticker: primary.ticker, primary, comparison }],
      canaries: faults.map((fault) => ({ fault, primary: "caught", comparison: "caught" })),
    });
    expect(report([...FAULTS].reverse()).rule.verdict).toBe("yes");
    const missing = report(["comparison", "figure"]);
    for (const side of [missing.primary, missing.comparison]) {
      expect(side.canaries).toEqual({ caught: 2, of: 3, missed: [], notReviewed: ["advice"] });
    }
    expect(missing.rule).toMatchObject({ verdict: "insufficient data", sample: { canaries: false },
      reasons: ["low returned no verdict on 1 of 3 planted faults (advice)"] });
    const repeated = report(["figure", "figure", "figure"]);
    expect(repeated.rule).toMatchObject({ verdict: "insufficient data", eligible: false, sample: { canaries: false } });
    expect(repeated.rule.reasons.join(" ")).toMatch(/duplicate.*figure/i);
    expect(repeated.comparison.canaries.notReviewed).toEqual(expect.arrayContaining(["comparison", "advice"]));
    for (const [extra, reason] of [["figure", /duplicate.*figure/i], ["other", /unknown/i]] as const) {
      const invalid = report([...FAULTS, extra as Fault]);
      expect(invalid.rule).toMatchObject({ verdict: "insufficient data", eligible: false, sample: { canaries: false } });
      expect(invalid.rule.reasons.join(" ")).toMatch(reason);
    }
  });

  it("charges nothing and measures no verdicts when the entire comparison batch expires", async () => {
    const run = await comparedLane(() => "expired", { final: "expired" });
    const reviews = await run.now();
    for (const records of [reviews.records, reviews.comparison!.records]) {
      expect(records).toHaveLength(9);
      for (const record of records) expect(record).toMatchObject({ billing: "expired", cost: 0 });
    }
    const result = await run.assembled(reviews);
    expect(result.spend.reviews).toBe(0);
    const report = result.pilot!;
    for (const side of [report.primary, report.comparison]) {
      expect(side.requests).toMatchObject({ total: 9, expired: 9, reported: 0 });
      expect(side.cost).toEqual({ total: 0, perReview: null, perMemoReview: null });
    }
    expect(report.agreement).toMatchObject({ sent: 6, compared: 0, rate: null });
    expect(report.rule.verdict).toBe("insufficient data");
    const md = pilotMarkdown(report);
    expect(md).toContain("- Never approves or edits a memo medium rejects: not measured.");
    expect(md).toContain("- Sample: none of the 6 memos sent could be compared");
  });

  it("measures cost only from reported usage: expired, refused, unknown and unsent reviews are counted apart, never as $0 reviews", async () => {
    // One low memo review expired: the mean low memo review is $0.084 (6,000 in and 3,000 out at 4/20), not $0.070.
    const expired = await comparedLane((id) => (id === "m001-low" ? "expired" : id.startsWith("p") ? "reject" : "approve"));
    let report = (await expired.assembled(await expired.now())).pilot!;
    expect(report.comparison.requests).toEqual({ total: 9, reported: 8, expired: 1, failed: 0, unknown: 0, unsent: 0 });
    expect(report.comparison.cost.perMemoReview).toBeCloseTo(cost(6000, 3000), 12);
    expect(cost(6000, 3000)).toBeCloseTo(0.084, 12);
    expect(report.comparison.tokens.output).toMatchObject({ n: 8, mean: 3000 });
    expect(report.projection.byEffort[1]).toMatchObject({ effort: "low", perMemo: expect.closeTo(0.084, 12) });
    // Five of six memos compared, under the six (90%) the rule needs: insufficient data, not yes.
    expect(report.rule).toMatchObject({ verdict: "insufficient data", eligible: false, sample: { compared: false, canaries: true, usage: true } });
    expect(pilotMarkdown(report)).toContain("| Expired or cancelled, not billed | 0 | 1 |");

    // A refused request (HTTP 400) is not billed; a server error may have been: each counted in its own row.
    const mixed = await comparedLane((id) => (id === "m002-low" ? "http400" : id === "m003-low" ? "http500" : id.startsWith("p") ? "reject" : "approve"));
    report = (await mixed.assembled(await mixed.now())).pilot!;
    expect(report.comparison.requests).toEqual({ total: 9, reported: 7, expired: 0, failed: 1, unknown: 1, unsent: 0 });
    expect(report.comparison.cost.perMemoReview).toBeCloseTo(0.084, 12);
    const md = pilotMarkdown(report);
    expect(md).toContain("| Refused or failed, not billed | 0 | 1 |");
    expect(md).toContain("| Billing unknown, counted at ceiling | 0 | 1 |");

    // The upload failed: nothing reached OpenAI, so nothing was sent, nothing is measured and nothing is projected.
    const failed = await comparedLane(() => "approve", { upload: () => { throw new OpenAIError(500); } });
    const result = await failed.assembled(await failed.now());
    expect(result.decision).toBe("none");
    report = result.pilot!;
    for (const side of [report.primary, report.comparison]) {
      expect(side.requests).toEqual({ total: 9, reported: 0, expired: 0, failed: 0, unknown: 0, unsent: 9 });
      expect(side.cost).toEqual({ total: 0, perReview: null, perMemoReview: null });
    }
    expect(report.agreement).toMatchObject({ sent: 0, compared: 0, rate: null });
    expect(report.projection.sufficient).toBe(false);
    expect(report.projection.byEffort.every((e) => e.perMemo === null && e.average === null && e.peak === null && e.canariesPerRun === null)).toBe(true);
    expect(report.rule).toMatchObject({ verdict: "insufficient data", eligible: false, sample: { compared: false, canaries: false, usage: false } });
    expect(report.rule.reasons).toEqual([`low returned no verdict on 3 of 3 planted faults (${failed.lane.p.planted.map((x) => x.fault).join(", ")})`,
      "no memo's reviews were sent, so agreement cannot be measured",
      "medium and low had no memo review with reported usage, so neither cost nor a projection can be measured"]);
    const text = pilotMarkdown(report);
    expect(text).toContain("| Not sent (cap, deadline, month, or upload failed) | 9 | 9 |");
    expect(text).toContain("- Never approves or edits a memo medium rejects: not measured.");
    expect(text).toContain("- Sample: no memo reviews were sent");
    expect(text).not.toContain("of the 0 (90%) needed");
    expect(text).toContain("Projected monthly OpenAI cost of memo reviews: **insufficient data**. Medium and low had no memo review with reported usage.");
    expect(text).toContain("**low eligible: insufficient data.**");
    expect(text).not.toMatch(/\| (medium|low) \| \$/);
  });

  it("recomputes each request of a pending batch from its plan and drafts, so no ceiling can move to another, at one effort or two", async () => {
    for (const vars of [COMPARE, { DEEPVALUE_MEMO_PILOT: "true" }]) {
      const lane = await drafted(TICKERS, vars);
      const c = clock(), api = fakeOpenAI(c, { endsAfter: 3 * HOUR });
      const { batch } = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
      // As a later run reads them: from JSON.
      const plan = JSON.parse(JSON.stringify(lane.p)) as Plan, drafts = JSON.parse(JSON.stringify(lane.drafts)) as DraftState;
      expect(batchRequestsProblem(plan, drafts, batch, lane.cfg.reviewer)).toBeNull();
      // A cent moved from m001's reviews to m002's, at every effort: each pair still equal, the total unchanged.
      const moved = structuredClone(batch);
      for (const r of moved.requests) r.ceiling += r.id === "m001" ? -0.01 : r.id === "m002" ? 0.01 : 0;
      expect(batchRecordProblem(moved)).toBeNull();
      expect(moved.requests.reduce((sum, r) => sum + r.ceiling, 0)).toBeCloseTo(batch.requests.reduce((sum, r) => sum + r.ceiling, 0), 9);
      expect(batchRequestsProblem(plan, drafts, moved, lane.cfg.reviewer)).toBe("request m001's ceiling is not its own text's");
      // A plan without the evidence a job was drafted from (an earlier version's) cannot be checked, so is not trusted.
      const bare = structuredClone(plan);
      delete (bare.jobs[0] as Partial<PlanJob>).evidence;
      expect(batchRequestsProblem(bare, drafts, batch, lane.cfg.reviewer)).toBe("request m001 is not one its run's plan and drafts make");
      // Nor is a request whose digest and custom_id were rewritten together for another text.
      const other = structuredClone(batch);
      other.requests.find((r) => r.id === "m002" && !r.effort)!.digest = "a".repeat(64);
      expect(batchRequestsProblem(plan, drafts, other, lane.cfg.reviewer)).toBe("request m002 is not for the text its run's plan and drafts give");
    }
  });

  it("leaves every review record, and the reviews' state, exactly as before when no comparison runs", async () => {
    const lane = await drafted(TICKERS, { DEEPVALUE_MEMO_PILOT: "true" });
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 20 * MIN, fate: (id) => (id === "m002" ? "expired" : id === "m003" ? "http500" : id.startsWith("p") ? "reject" : "approve") });
    const { reviews } = await submit(lane.p, lane.drafts, lane.stale, lane.cfg, api.client, c);
    expect(Object.keys(reviews!).sort()).toEqual(["batch", "effort", "mode", "model", "records", "schema", "spent", "unknown", "usage"]);
    const before = new Set(["id", "ticker", "planted", "status", "verdict", "attempts", "effort", "digest", "reasoningTokens"]);
    for (const r of reviews!.records) expect(Object.keys(r).filter((k) => !before.has(k))).toEqual([]);
    const result = await assemble({ plan: lane.p, drafts: lane.drafts, reviews: reviews!, stale: lane.stale, saved: SAVED, config: lane.cfg, savedOn: "2026-12-18" });
    expect(result).not.toHaveProperty("pilot");
    expect(result.spend).not.toHaveProperty("byEffort");
  });

  it("judges low only on a sample that measures it: 90% of the memos sent compared, a verdict on each planted fault, usage at both efforts", () => {
    expect([10, 14, 20, 1].map(requiredCompared)).toEqual([9, 13, 18, 1]);
    const usage = { inputTokens: 6000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteTokens: 0 };
    const record = (n: number, effort: "medium" | "low", verdict: Verdict | null, billing: ReviewRecord["billing"] = verdict ? "reported" : "expired"): ReviewRecord =>
      ({ id: `m${String(n).padStart(3, "0")}`, ticker: `T${n}`, planted: false, status: verdict ? "reviewed" : "failed", ...(verdict ? { verdict } : {}),
        attempts: [{ kind: verdict ? "ok" : "expired", detail: [] }], effort, cost: billing === "reported" ? 0.1 : 0, usage: billing === "unknown" ? null : billing === "reported" ? usage : { ...usage, inputTokens: 0, outputTokens: 0 }, billing });
    /** `sent` memos, medium approving each; low answers the first `compared` (approving, unless `lowVerdict` says otherwise) and expires on the rest. */
    const report = (sent: number, compared: number, o: { lowVerdict?: (n: number) => Verdict; canary?: "caught" | "not reviewed"; lowBilling?: ReviewRecord["billing"] } = {}) => {
      const memos: PilotPair[] = Array.from({ length: sent }, (_, k) => ({ ticker: `T${k + 1}`, primary: record(k + 1, "medium", approve()),
        comparison: k < compared ? record(k + 1, "low", o.lowVerdict?.(k + 1) ?? approve(), o.lowBilling) : record(k + 1, "low", null) }));
      return pilotReport({ efforts: { primary: "medium", comparison: "low" }, records: { primary: memos.map((m) => m.primary!), comparison: memos.map((m) => m.comparison!) }, memos,
        canaries: (["figure", "comparison", "advice"] as const).map((fault, k) => ({ fault, primary: "caught" as const, comparison: k === 0 ? o.canary ?? "caught" : "caught" as const })) });
    };
    // Ten sent, eight compared and all agreeing: under the nine the rule needs, so insufficient data, never yes.
    const short = report(10, 8);
    expect(short.agreement).toMatchObject({ sent: 10, compared: 8, agreed: 8, minCompared: 9, notCompared: 2 });
    expect(short.rule).toMatchObject({ agreement: false, sample: { compared: false, canaries: true, usage: true }, verdict: "insufficient data", eligible: false,
      reasons: ["only 8 of the 10 memos sent had a verdict from both efforts, under the 9 (90%) the rule needs"] });
    expect(pilotMarkdown(short)).toContain("**low eligible: insufficient data.** Only 8 of the 10 memos sent had a verdict from both efforts, under the 9 (90%) the rule needs.");
    // Nine of ten, all agreeing: yes. Fourteen sent and thirteen compared: 95% of thirteen is all thirteen.
    expect(report(10, 9).rule).toMatchObject({ verdict: "yes", eligible: true });
    expect(report(14, 13).rule).toMatchObject({ verdict: "yes", eligible: true });
    expect(report(14, 13).agreement).toMatchObject({ minCompared: 13, required: 13 });
    // On a full sample, agreement short of 95% is a no; on a short one, it is not judged, but a lenient verdict always is.
    const rejectThird = (n: number) => (n === 3 ? reject([2]) : approve());
    expect(report(14, 13, { lowVerdict: rejectThird }).rule).toMatchObject({ agreement: false, verdict: "no",
      reasons: ["low agreed with medium on 12 of 13 memos compared (92.3%), below the 13 of 13 that 95% requires"] });
    expect(report(10, 8, { lowVerdict: rejectThird }).rule).toMatchObject({ verdict: "insufficient data" });
    const lenient = pilotReport({ efforts: { primary: "medium", comparison: "low" },
      records: { primary: [record(1, "medium", reject([2]))], comparison: [record(1, "low", approve())] },
      memos: [{ ticker: "T1", primary: record(1, "medium", reject([2])), comparison: record(1, "low", approve()) }, { ticker: "T2", primary: record(2, "medium", approve()), comparison: record(2, "low", null) },
        { ticker: "T3", primary: record(3, "medium", approve()), comparison: record(3, "low", null) }],
      canaries: (["figure", "comparison", "advice"] as const).map((fault) => ({ fault, primary: "caught" as const, comparison: "caught" as const })) });
    expect(lenient.rule).toMatchObject({ verdict: "no", reasons: ["low approved or edited 1 memo(s) medium rejected (T1)",
      "only 1 of the 3 memos sent had a verdict from both efforts, under the 3 (90%) the rule needs"] });
    // A planted fault low returned no verdict on: insufficient data, not a miss.
    expect(report(10, 10, { canary: "not reviewed" }).rule).toMatchObject({ canaries: false, sample: { canaries: false }, verdict: "insufficient data",
      reasons: ["low returned no verdict on 1 of 3 planted faults (figure)"] });
    // Low reported no usage on any memo review (every one of unknown billing): no cost measured, so insufficient data.
    const unknown = report(10, 10, { lowBilling: "unknown" });
    expect(unknown.comparison.cost.perMemoReview).toBeNull();
    expect(unknown.projection.sufficient).toBe(false);
    expect(unknown.rule).toMatchObject({ verdict: "insufficient data", reasons: ["low had no memo review with reported usage, so neither cost nor a projection can be measured"] });
  });

});
