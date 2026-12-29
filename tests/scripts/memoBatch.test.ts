// The memo lane's reviews through OpenAI's Batch API: one batch per run, waited for until the review deadline,
// collected by a later run when it is still running, and counted in the ledger at every step. A fake Batch API on a
// fake clock: no key, no network, no spend.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { actualCost, affordable, reviewCeiling, upCents } from "../../scripts/memos/budget";
import { DEFAULT_REVIEWER_PRICE, DRAFTER_MAX_OUTPUT, laneConfig, LARGEST_SEEN, REVIEWER_MAX_OUTPUT } from "../../scripts/memos/config";
import { assemble, type Plan } from "../../scripts/memos/lane";
import { ledgerName, readLedger, settleName, type LedgerRun } from "../../scripts/memos/ledger";
import { draftWork, faultReview, memoReserve, requestsProblem, reviewRequests, type DraftState } from "../../scripts/memos/paid";
import { OpenAIError, type OpenAIBatch, type ReviewBatchClient } from "../../scripts/memos/providers/openai";
import { PendingBatchRecord } from "../../scripts/memos/records";
import { BATCH_WINDOW_MS, batchRecordProblem, collectReviewBatch, sendReviewBatch, type ReviewBatch, type ReviewRecord, type ReviewState } from "../../scripts/memos/reviewBatch";
import { SLOT_REVIEW_SYSTEM, type SlotVerdict } from "../../scripts/memos/slotPrompt";
import { approved, config, draftOptions, goodReviewer, laneplan, mockWriter, refused, requestIdOf, REVIEW_SNAPSHOT, SAVED, staleList, START } from "../helpers/memoLane";

vi.setConfig({ testTimeout: 60_000 });
const TICKERS = ["AAPL", "ABBV", "ABNB", "ABT", "ACN", "ADBE"];
const MIN = 60_000, HOUR = 3_600_000;
const FAULTS = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"], id = (n: number) => "m" + String(n + 1).padStart(3, "0");

function clock(start = START) {
  let t = start;
  return { now: () => new Date(t), sleep: async (ms: number) => { t += Math.max(ms, 1); }, advance: (ms: number) => { t += ms; }, at: () => t };
}

type Fate = "approve" | "reject" | "truncated" | "http400" | "http500" | "expired" | "cancelled" | "missing" | "output-object" | "output-null" | SlotVerdict;
type Row = { custom_id: string; response: { status_code: number; body: Record<string, unknown> } | null; error: object | null };

/** A Batch API that ends the batch `endsAfter` ms after it is created, answering each request by its fate. */
function fakeOpenAI(c: ReturnType<typeof clock>, options: { plan?: Plan; endsAfter?: number; final?: "completed" | "expired" | "failed"; fate?: (id: string) => Fate;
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
  const body = (customId: string, verdict: SlotVerdict, extra: object = {}) => ({ model: REVIEW_SNAPSHOT, status: "completed", reasoning: { effort: effortOf(customId), summary: null },
    output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(verdict) }] }],
    usage: { input_tokens: used(customId).input, output_tokens: used(customId).output, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: used(customId).reasoning } }, ...extra });
  const line = (id: string): { out?: object; err?: object } => {
    const f = fate(id);
    if (typeof f === "object") return { out: { custom_id: id, response: { status_code: 200, body: body(id, f) }, error: null } };
    switch (f) {
      case "approve": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approved()) }, error: null } };
      // A test fault's rejection names its sentence.
      case "reject": return { out: { custom_id: id, response: { status_code: 200, body: body(id, requestIdOf(id).startsWith("p") && options.plan ? goodReviewer(options.plan.file!)(requestIdOf(id)) : refused("s1.p1.1: wrong")) }, error: null } };
      case "truncated": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approved(), { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }) }, error: null } };
      case "http400": return { out: { custom_id: id, response: { status_code: 400, body: { error: { message: "bad request" } } }, error: null } };
      case "http500": return { out: { custom_id: id, response: { status_code: 500, body: { error: { message: "server" } } }, error: null } };
      case "expired": return { err: { custom_id: id, response: null, error: { code: "batch_expired", message: "expired" } } };
      case "cancelled": return { err: { custom_id: id, response: null, error: { code: "batch_cancelled", message: "cancelled" } } };
      case "missing": return {};
      case "output-object": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approved(), { output: {} }) }, error: null } };
      case "output-null": return { out: { custom_id: id, response: { status_code: 200, body: body(id, approved(), { output: [null] }) }, error: null } };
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

const RUN = { run: "101", attempt: "1" };
/** Plans and drafts; the default price unless `env` sets one. */
async function drafted(tickers: readonly string[], env: Record<string, string> = {}) {
  const cfg = config(env), stale = staleList(tickers), p: Plan = { ...laneplan(tickers, { config: cfg, stale }), seal: { from: "r101-a1" } };
  expect(p.decision, p.reasons.join()).toBe("go");
  return { cfg, p, drafts: await draftWork(p, cfg, mockWriter().provider, draftOptions()), stale };
}
type Lane = Awaited<ReturnType<typeof drafted>>;
const requestsOf = ({ cfg, p, drafts }: Lane, now = new Date(START)) => reviewRequests(p, drafts, cfg, now, RUN);
const submit = (l: Lane, client: ReviewBatchClient, c: ReturnType<typeof clock>, saved: ReviewBatch[] = [], deadline = new Date(c.at() + 120 * MIN)) =>
  sendReviewBatch(requestsOf(l, c.now()), l.p.month, l.cfg, client, { ...RUN, deadline, now: c.now, sleep: c.sleep, pollMs: MIN, save: (b) => saved.push(structuredClone(b)) });
const settled = ({ cfg, p, drafts, stale }: Pick<Lane, "cfg" | "p" | "drafts" | "stale">, reviews: ReviewState | null, over: Partial<Parameters<typeof assemble>[0]> = {}) =>
  assemble({ plan: p, drafts, reviews, stale, saved: SAVED, config: cfg, savedOn: "2026-12-18", ...over });
const BILLED = { inputTokens: 6000, outputTokens: 3000, cachedInputTokens: 0, cacheWriteTokens: 0 };

describe("memo lane: reviews through one OpenAI batch", () => {
  it("sends the test faults and new memos as one batch of Responses requests at the configured effort, and reads it within the run", async () => {
    const l = await drafted(TICKERS);
    const { cfg, p } = l;
    expect(cfg.reviewer).toMatchObject({ effort: "low", maxOutputTokens: 4_000 });
    const c = clock(), api = fakeOpenAI(c, { plan: p, endsAfter: 40 * MIN }), saved: ReviewBatch[] = [];
    const { batch, reviews } = await submit(l, api.client, c, saved);
    const requests = api.requests();
    expect(requests.map((r) => requestIdOf(r.custom_id))).toEqual([...FAULTS, ...TICKERS.map((_, n) => id(n))]);
    // Each custom_id is unique to this run and attempt, and carries the digest of its exact request.
    expect(requests.map((r) => r.custom_id)).toEqual(batch.requests.map((r) => `r101-a1-${r.id}-${r.digest.slice(0, 32)}`));
    for (const r of requests) {
      expect(r).toMatchObject({ method: "POST", url: "/v1/responses" });
      expect(r.body).toMatchObject({ model: "gpt-6.3-astra", reasoning: { effort: "low" }, max_output_tokens: 4_000, store: false, prompt_cache_options: { mode: "explicit" } });
    }
    expect(api.calls.create).toEqual([{ file: "file-in", metadata: { run: "101", attempt: "1", month: "2026-12" } }]);
    // The record was saved before the first call, and with the batch's id once it existed.
    expect(saved[0]).toMatchObject({ created: "no", inputFile: null, batch: null });
    expect(saved.find((b) => b.batch === "batch_1")).toMatchObject({ created: "yes", inputFile: "file-in" });
    expect(batch).toMatchObject({ created: "yes", batch: "batch_1", status: "completed", effort: "low" });
    expect(api.calls.cancel).toBe(0);
    // Every review records the effort it was asked for and the reasoning tokens it used.
    expect(reviews!.records.every((r) => r.status === "reviewed" && r.effort === "low" && r.reasoningTokens === 2500)).toBe(true);
    expect(reviews).toMatchObject({ effort: "low", batch: "batch_1", unknown: { requests: 0, dollars: 0 } });
    // Billed at the batch price, by the reported usage.
    expect(reviews!.spent).toBeCloseTo(requests.length * actualCost(cfg.reviewer.price!, BILLED), 9);
    const result = await settled(l, reviews);
    expect(result.decision).toBe("publish");
    expect(result.review).toEqual({ mode: "batch", model: "gpt-6.3-astra", effort: "low", batch: "batch_1", collected: null });
    expect(result.reasoning).toEqual({ reviews: requests.length, total: 2500 * requests.length, max: 2500 });
    expect(result.rates).toEqual({ reviewed: p.jobs.length, reject: 0, redraft: 0 });
    expect(result.reserved).toBe(p.ceiling);
    expect(result.spend.total).toBeLessThan(result.reserved);
  });

  it("bills completed reviews by usage, leaves expired and cancelled ones unbilled and their memos withdrawn, and counts a missing line or a server error at its ceiling", async () => {
    const l = await drafted(TICKERS);
    const { cfg, p } = l, [m1, m2, m3, m4, m5] = TICKERS.map((_, n) => id(n));
    const fates: Record<string, Fate> = { [m2!]: "expired", [m3!]: "missing", [m4!]: "http500", [m5!]: "cancelled" };
    const c = clock(), api = fakeOpenAI(c, { plan: p, endsAfter: 30 * MIN, final: "expired", fate: (id) => fates[id] ?? (id.startsWith("p") ? "reject" : "approve") });
    const { reviews } = await submit(l, api.client, c);
    const record = (id: string) => reviews!.records.find((r) => r.id === id)!;
    expect(record(m1!).status).toBe("reviewed");
    expect(record(m2!)).toMatchObject({ status: "failed", attempts: [{ kind: "expired" }] });
    expect(record(m4!)).toMatchObject({ status: "failed", attempts: [{ kind: "errored", detail: ["The reviewer returned HTTP 500", "billing unknown, counted at its ceiling"] }] });
    expect(record(m5!)).toMatchObject({ status: "failed", attempts: [{ kind: "canceled" }] });
    expect(record(m3!)).toMatchObject({ status: "failed", attempts: [{ kind: "timeout", detail: ["No result line was read for this review", "billing unknown, counted at its ceiling"] }] });
    // The missing line and the server error are unknown, at their ceilings; the expired and cancelled ones cost nothing.
    const ceilingOf = (id: string) => reviewCeiling(cfg.reviewer, SLOT_REVIEW_SYSTEM, api.requests().find((r) => requestIdOf(r.custom_id) === id)!.body.input as string);
    expect(reviews!.unknown.requests).toBe(2);
    expect(reviews!.unknown.dollars).toBeCloseTo(ceilingOf(m3!) + ceilingOf(m4!), 9);
    const billed = actualCost(cfg.reviewer.price!, BILLED);
    const answered = reviews!.records.filter((r) => r.status === "reviewed").length;
    expect(answered).toBe(FAULTS.length + p.jobs.length - 4);
    expect(reviews!.spent).toBeCloseTo(answered * billed + ceilingOf(m3!) + ceilingOf(m4!), 9);
    // No review is asked for twice: those memos stay withdrawn for the next run, and the ones that were read publish.
    const result = await settled(l, reviews);
    expect(result).toMatchObject({ decision: "publish", held: [], counts: { attempted: 6, rewritten: 2, failed: 4 } });
    expect(Object.keys(result.records)).toEqual([TICKERS[0], TICKERS[5]]);
    for (const n of [1, 2, 3, 4]) expect(result.history!.waiting[TICKERS[n]!]).toMatchObject({ runs: 1, outcome: "failed", reasons: [expect.stringMatching(/^review: /)] });
  });

  it.each([[["p2"], "publish"], [["p2", "p3"], "none"]] as const)("with the reviews of the obvious test faults %j lost, decides to %s", async (lost, decision) => {
    const l = await drafted(TICKERS.slice(0, 3));
    const c = clock(), api = fakeOpenAI(c, { plan: l.p, fate: (id) => (lost as readonly string[]).includes(id) ? "expired" : id.startsWith("p") ? "reject" : "approve" });
    const { reviews } = await submit(l, api.client, c), result = await settled(l, reviews);
    expect(result.decision).toBe(decision);
    expect(result.held).toEqual(decision === "none" ? ["The reviewer missed, or did not review, 2 of 3 obvious test faults."] : []);
    expect(result.notes.join()).toContain(decision === "none" ? "" : "The reviewer missed, or did not review, one obvious test fault");
  });

  it("reads a batch that failed validation as nothing run, and a file it cannot read as still to collect", async () => {
    const l = await drafted(TICKERS.slice(0, 2));
    const c = clock(), api = fakeOpenAI(c, { final: "failed", fate: () => "missing" });
    const { reviews } = await submit(l, api.client, c);
    expect(reviews!.records.every((r) => r.attempts[0]!.kind === "invalid-request")).toBe(true);
    expect(reviews!.spent).toBe(0);
    const c2 = clock(), unreadable = fakeOpenAI(c2);
    unreadable.client.content = async () => { throw new OpenAIError(503); };
    const left = await submit(l, unreadable.client, c2);
    expect(left.reviews).toBeNull();
    expect(left.batch).toMatchObject({ created: "yes", status: "completed" });
  });

  it.each([
    ["the file upload fails", { upload: () => { throw new OpenAIError(500); } }, "no", 0],
    ["the create is refused", { create: () => { throw new OpenAIError(400); } }, "no", 0],
    ["the create times out", { create: () => { throw new OpenAIError(0); } }, "unknown", 1],
    ["the create meets a server error", { create: () => { throw new OpenAIError(502); } }, "unknown", 1],
  ] as const)("when %s, counts each review as unbilled or at its ceiling, and leaves nothing to collect", async (_, failure, created, unknownShare) => {
    const l = await drafted(TICKERS.slice(0, 2));
    const c = clock(), api = fakeOpenAI(c, failure);
    const { batch, reviews } = await submit(l, api.client, c);
    expect(batch.created).toBe(created);
    expect(batch.batch).toBeNull();
    expect(reviews!.records.every((r) => r.status === "failed")).toBe(true);
    expect(reviews!.unknown.requests).toBe(unknownShare * batch.requests.length);
    expect(reviews!.spent).toBeCloseTo(unknownShare * batch.requests.reduce((sum, r) => sum + r.ceiling, 0), 9);
    expect(api.calls.retrieve).toBe(0);
  });

  it("sends nothing once the deadline or the billing month has passed", async () => {
    const l = await drafted(TICKERS.slice(0, 2));
    const c = clock(), api = fakeOpenAI(c);
    const late = await submit(l, api.client, c, [], new Date(START - 1));
    expect(late.reviews!.records.every((r) => r.attempts[0]!.detail[0] === "Not sent: the review deadline had passed")).toBe(true);
    const january = requestsOf(l, new Date("2027-01-01T00:00:01Z"));
    expect(january.requests).toEqual([]);
    expect(january.unsent.every((r) => r.attempts[0]!.detail[0] === "Not sent: the billing month changed during the run")).toBe(true);
    expect(api.calls.upload).toEqual([]);
  });

  it("sends no batch unless the test faults' reviews fit in what the drafts left of the allowance, and then the memos in order", async () => {
    const l = await drafted(TICKERS.slice(0, 2)), all = requestsOf(l).requests;
    const faults = all.filter((r) => r.planted).reduce((sum, r) => sum + r.ceiling, 0), room = (dollars: number) => requestsOf({ ...l, p: { ...l.p, allowance: { ...l.p.allowance!, dollars: l.drafts.spent + dollars } } });
    const tight = room(faults - 0.001);
    expect(tight.requests).toEqual([]);
    expect(tight.unsent.every((r) => r.attempts[0]!.kind === "cap")).toBe(true);
    const some = room(faults + 0.001);
    expect(some.requests.map((r) => r.id)).toEqual(FAULTS);
    expect(some.unsent.map((r) => r.id)).toEqual(["m001", "m002"]);
    expect(room(faults + all.at(-1)!.ceiling + 0.02).requests.map((r) => r.id)).toEqual([...FAULTS, "m001"]);
  });
});

describe("memo lane: a review batch collected by a later run", () => {
  /** Run 101 drafts and sends the batch; it is still running when the run stops waiting. */
  async function runA(endsAfter: number, fate?: (id: string) => Fate) {
    const lane = await drafted(TICKERS);
    const c = clock(), api = fakeOpenAI(c, { plan: lane.p, endsAfter, fate });
    const sent = await submit(lane, api.client, c);
    // What the artifact carries to the next run: JSON, read back.
    const carried = JSON.parse(JSON.stringify({ plan: { ...lane.p, config: lane.cfg }, drafts: lane.drafts, batch: sent.batch })) as
      { plan: Plan & { config: typeof lane.cfg }; drafts: DraftState; batch: ReviewBatch };
    return { ...lane, c, api, sent, carried };
  }

  it("leaves a batch still running at the deadline uncancelled, counts it at its ceiling, and publishes nothing yet", async () => {
    const a = await runA(5 * HOUR);
    expect(a.sent.reviews).toBeNull();
    expect(a.sent.batch).toMatchObject({ created: "yes", batch: "batch_1", status: "in_progress" });
    expect(a.api.calls.cancel).toBe(0);
    const result = await settled(a, null, { running: a.sent.batch });
    expect(result).toMatchObject({ decision: "none", held: [], records: {} });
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
    const result = await settled({ ...a.carried, p: a.carried.plan, cfg: a.cfg, stale: a.stale }, late.reviews, { collected: RUN });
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
    const result = await settled({ ...a.carried, p: a.carried.plan, cfg: a.cfg, stale: now }, reviews, { collected: RUN });
    expect(result.decision).toBe("publish");
    expect(result.records[changed]).toBeUndefined();
    expect(result.memos.find((m) => m.ticker === changed)).toMatchObject({ outcome: "deferred", detail: ["the data changed after it was drafted"] });
    expect(result.counts.attempted).toBe(a.p.jobs.length - 1);
  });

  it("cancels a batch still running a day after it was sent, and never takes what it cannot read now as lost", async () => {
    const a = await runA(48 * HOUR);
    a.c.advance(BATCH_WINDOW_MS);
    // The cancel leaves it cancelling past the grace period: what it finished can still be read once it has ended.
    a.api.client.cancel = async () => { a.api.calls.cancel++; return a.api.view("cancelling"); };
    const stuck = await collectReviewBatch(a.carried.batch, a.carried.plan.config, a.api.client, { now: a.c.now, sleep: a.c.sleep, graceMs: 10 * MIN });
    expect(a.api.calls.cancel).toBe(1);
    expect(stuck.reviews).toBeNull();
    // Nor is one that has ended and whose results file, or whose own status, cannot be read just now.
    const b = await runA(6 * HOUR), read = () => collectReviewBatch(b.carried.batch, b.carried.plan.config, b.api.client, { now: b.c.now, sleep: b.c.sleep, graceMs: MIN });
    b.c.advance(3 * BATCH_WINDOW_MS);
    const { content, retrieve, cancel } = b.api.client;
    b.api.client.content = async () => { throw new Error("503"); };
    expect((await read()).reviews).toBeNull();
    b.api.client.content = content;
    b.api.client.retrieve = b.api.client.cancel = async () => { throw new Error("503"); };
    expect((await read()).reviews).toBeNull();
    Object.assign(b.api.client, { retrieve, cancel });
    expect((await read()).reviews!.records.every((r) => r.status === "reviewed")).toBe(true);
  });

  it("reads what a batch cancelled after its window had finished: those are billed, the rest are not", async () => {
    const a = await runA(48 * HOUR, (id) => id.startsWith("p") ? "reject" : id === "m001" ? "approve" : "cancelled");
    a.c.advance(BATCH_WINDOW_MS + HOUR);
    const { reviews } = await collectReviewBatch(a.carried.batch, a.carried.plan.config, a.api.client, { now: a.c.now, sleep: a.c.sleep });
    expect(a.api.calls.cancel).toBe(1);
    expect(reviews!.records.filter((r) => r.status === "reviewed").map((r) => r.id)).toEqual([...FAULTS, "m001"]);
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
    const c = clock(), api = fakeOpenAI(c, { plan: lane.p, endsAfter: 5 * HOUR, ...options });
    const sent = await submit(lane, api.client, c);
    const carried = JSON.parse(JSON.stringify({ plan: { ...lane.p, config: lane.cfg }, drafts: lane.drafts, batch: sent.batch })) as
      { plan: Plan & { config: typeof lane.cfg }; drafts: DraftState; batch: ReviewBatch };
    c.advance(6 * HOUR);
    const collect = (client: ReviewBatchClient = api.client, carry = carried) => collectReviewBatch(carry.batch, carry.plan.config, client, { now: c.now, sleep: c.sleep });
    const assembled = (reviews: Awaited<ReturnType<typeof collect>>["reviews"], carry = carried) => settled({ p: carry.plan, drafts: carry.drafts, stale: lane.stale, cfg: carry.plan.config }, reviews, { collected: RUN });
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
    const made = await submit(lane, wrong, c);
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
      // A second, conflicting line for the review of test fault p1: an approval.
      const p1 = text.split("\n").find((line) => line.includes('-p1-'));
      return p1 ? text + p1.replace(/\\"verdict\\":\\"reject\\"/, '\\"verdict\\":\\"approve\\"') + "\n" : text;
    } };
    const { reviews } = await a.collect(twice);
    expect(reviews!.records.find((r) => r.id === "p1")).toMatchObject({ status: "failed", attempts: [{ kind: "mismatch", detail: ["Two result lines for this review", "billing unknown, counted at its ceiling"] }] });
    expect((await a.assembled(reviews)).faults[0]).toMatchObject({ caught: false, reviewed: false });
  });

  it("refuses a verdict for a draft edited after its review was sent, and two records for one request", async () => {
    const a = await leftRunning();
    const { reviews } = await a.collect();
    const edited = structuredClone(a.carried), first = edited.drafts.records[0]!;
    (first.attempts[0]!.answer as { summary: string }).summary += " It asks a second question too.";
    const result = await a.assembled(reviews, edited);
    expect(result).toMatchObject({ decision: "none", records: {} });
    expect(result.held.join(" ")).toMatch(/The (saved state|review) of m001/);
    // A review that ran at another effort decides nothing.
    const deeper = structuredClone(reviews!);
    for (const r of deeper.records) Object.assign(r, { effort: "high" });
    expect((await a.assembled(deeper)).decision).toBe("none");
    // A second review record for one request: neither verdict is trusted.
    const twice = await a.assembled({ ...reviews!, records: [...reviews!.records, structuredClone(reviews!.records.at(-1)!)] as ReviewRecord[] });
    expect(twice.decision).toBe("none");
    expect(twice.held).toEqual(["Two review records for one request (m006)."]);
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
    const { batch, reviews } = await submit(lane, slow, c, [], new Date(c.at() + wait));
    expect(api.calls.upload).toHaveLength(1);
    expect(api.calls.create).toEqual([]);
    expect(batch).toMatchObject({ created: "no", batch: null, requests: [] });
    expect(reviews!.records.every((r) => r.attempts[0]!.kind === kind && r.attempts[0]!.detail[0] === detail)).toBe(true);
    expect(reviews!.spent).toBe(0);
  });
});

describe("memo lane: what the caps admit at the default prices", () => {
  it("limits a draft and a review to the plan's sizes, or twice the largest paid answer where that is more", () => {
    expect(LARGEST_SEEN).toEqual({ draft: 6_728, review: 649 });
    expect([DRAFTER_MAX_OUTPUT, REVIEWER_MAX_OUTPUT]).toEqual([13_456, 4_000]);
  });

  it("prices a review at 4/20 through Batch and reserves its whole 4,000 output tokens", () => {
    const at = (env: Record<string, string> = {}) => laneConfig({ DEEPVALUE_MEMO_AI: "true", ...env } as unknown as NodeJS.ProcessEnv);
    const batch = at();
    expect(DEFAULT_REVIEWER_PRICE).toBe("gpt-6.3-astra:4/20");
    expect(batch.reviewer).toMatchObject({ effort: "low", maxOutputTokens: 4_000, price: { input: 4, output: 20 } });
    expect(batch).toMatchObject({ runCap: 100, monthCap: 100, pilot: false, maxMemos: 300 });
    expect(reviewCeiling(batch.reviewer, "s".repeat(1000), "u".repeat(9000))).toBeCloseTo(((10_000 + batch.reviewer.overheadTokens) * 4 + 4_000 * 20) / 1e6, 12);
    // A price the owner sets is the Batch price, for exactly this model.
    expect(at({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.3-astra:5/25" }).reviewer.price).toMatchObject({ input: 5, output: 25 });
    expect(at({ DEEPVALUE_MEMO_REVIEWER_PRICE: "gpt-6.2-astra:4/20" }).reviewer.price).toBeNull();
    // The deciding review runs at low, in a batch, and no setting changes either: any other value stops the lane.
    for (const value of ["", " ", "low"]) expect(at({ DEEPVALUE_MEMO_REVIEWER_EFFORT: value }).reviewer.effort).toBe("low");
    for (const value of ["medium", "high", "max", "LOW", "minimal"]) expect(() => at({ DEEPVALUE_MEMO_REVIEWER_EFFORT: value }), value).toThrow(/^DEEPVALUE_MEMO_REVIEWER_EFFORT must be one of low/);
    for (const value of ["", "batch"]) expect(() => at({ DEEPVALUE_MEMO_REVIEW_MODE: value })).not.toThrow();
    for (const value of ["sync", "stream"]) expect(() => at({ DEEPVALUE_MEMO_REVIEW_MODE: value })).toThrow(/^DEEPVALUE_MEMO_REVIEW_MODE must be one of batch$/);
  });

  it("admits as many memos as the run cap covers at those ceilings, each reserved whole, and the pilot at most 50 within $40", () => {
    const all = Object.keys(SAVED).slice(0, 60);
    const admit = (env: Record<string, string>) => {
      const cfg = laneConfig({ DEEPVALUE_MEMO_AI: "true", ...env } as unknown as NodeJS.ProcessEnv), p = laneplan(all, { config: cfg });
      const whole = (ticker: string) => { const c = memoReserve({ company: staleList([ticker]).rewrite[ticker]!.company, ticker, evidence: staleList([ticker]).rewrite[ticker]!.slots! }, cfg); return c.first + c.retry + c.review; };
      return { cfg, p, costs: all.slice(0, cfg.maxMemos).map(whole), fixed: p.file!.faults.reduce((sum, f) => { const { job } = faultReview(p.file!.subjects[f.subject]!, f, cfg); return sum + reviewCeiling(cfg.reviewer, job.system, job.user); }, 0) };
    };
    const capped = admit({ DEEPVALUE_MEMO_RUN_CAP_USD: "15" });
    expect(capped.p.decision).toBe("go");
    expect(capped.p.jobs.length).toBe(affordable(capped.costs, capped.fixed, 15));
    expect(capped.p.ceiling).toBeCloseTo(capped.fixed + capped.costs.slice(0, capped.p.jobs.length).reduce((a, b) => a + b, 0), 9);
    // The next memo would not fit.
    expect(capped.p.ceiling + capped.costs[capped.p.jobs.length]!).toBeGreaterThan(15);
    // A malformed switch fails like a malformed cap, never read as off.
    expect(() => laneConfig({ DEEPVALUE_MEMO_PILOT: "yes" } as unknown as NodeJS.ProcessEnv)).toThrow(/^DEEPVALUE_MEMO_PILOT must be one of true, false/);
    expect(laneConfig({ DEEPVALUE_MEMO_PILOT: "false" } as unknown as NodeJS.ProcessEnv).pilot).toBe(false);
    const pilot = admit({ DEEPVALUE_MEMO_PILOT: "true" });
    expect(pilot.cfg).toMatchObject({ pilot: true, runCap: 40, maxMemos: 50 });
    // The cap covers the whole fifty, so it is the count that stops them, and the rest wait for the next run.
    expect(pilot.p.jobs).toHaveLength(50);
    expect(pilot.p.ceiling).toBeLessThanOrEqual(40);
    expect(pilot.p.deferred.filter((d) => d.reason === "over the run's limit of 50 memos").map((d) => d.ticker)).toHaveLength(10);
    // With less than that left of the month, a pilot takes only what fits.
    const late = laneplan(all, { config: pilot.cfg, monthToDate: 80 });
    expect(late.jobs.length).toBe(affordable(pilot.costs, pilot.fixed, 20));
    expect(late.jobs.length).toBeLessThan(50);
    expect(late.ceiling).toBeLessThanOrEqual(20);
    // A run cap above $40 still gives the pilot $40; a lower one stands.
    expect(admit({ DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_RUN_CAP_USD: "100" }).cfg.runCap).toBe(40);
    expect(admit({ DEEPVALUE_MEMO_PILOT: "true", DEEPVALUE_MEMO_RUN_CAP_USD: "10" }).cfg.runCap).toBe(10);
  });
});

describe("memo lane: only answers at the reviewer's effort count", () => {
  it("sends every review at low by default, and refuses an answer that ran at another effort or names none, at once and on collection", async () => {
    const lane = await drafted(TICKERS);
    expect(lane.cfg.reviewer.effort).toBe("low");
    const ran = (id: string, reasoning: unknown) => (rows: Map<string, Row>) => { rows.get(id)!.response!.body.reasoning = reasoning; };
    for (const reasoning of [{ effort: "medium", summary: null }, { effort: "high" }, {}, null]) {
      const api = (endsAfter: number) => { const c = clock(); return { c, api: fakeOpenAI(c, { plan: lane.p, endsAfter, rows: ran("m001", reasoning) }) }; };
      const now = api(20 * MIN);
      const read = (await submit(lane, now.api.client, now.c)).reviews!;
      const later = api(3 * HOUR);
      const left = await submit(lane, later.api.client, later.c);
      expect(left.reviews).toBeNull();
      later.c.advance(4 * HOUR);
      const carried = PendingBatchRecord.parse(JSON.parse(JSON.stringify(left.batch))) as ReviewBatch;
      const collected = (await collectReviewBatch(carried, lane.cfg, later.api.client, { now: later.c.now, sleep: later.c.sleep })).reviews!;
      for (const reviews of [read, collected]) {
        const refused = reviews.records.find((r) => r.id === "m001")!;
        expect(refused).not.toHaveProperty("slot");
        expect(refused).toMatchObject({ status: "failed", attempts: [{ kind: "mismatch", detail: ["The review did not run at low effort", "billing unknown, counted at its ceiling"] }] });
        const result = await settled(lane, reviews, { collected: RUN });
        expect(Object.keys(result.records)).toEqual(TICKERS.slice(1));
      }
    }
  });

  it("does not read a saved batch that says it ran at another effort or as a comparison, anywhere in it", async () => {
    const lane = await drafted(TICKERS);
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 3 * HOUR });
    const { batch } = await submit(lane, api.client, c);
    const saved = JSON.parse(JSON.stringify(batch)) as { requests: Record<string, unknown>[] } & Record<string, unknown>;
    expect(PendingBatchRecord.safeParse(saved).success).toBe(true);
    const first = (extra: object) => ({ ...saved, requests: saved.requests.map((r, i) => (i ? r : { ...r, ...extra })) });
    expect(PendingBatchRecord.safeParse(first({ effort: "low" })).success).toBe(true);
    for (const wrong of [
      { ...saved, effort: "medium" }, { ...saved, effort: "high" }, { ...saved, compare: true }, { ...saved, compare: "medium" }, first({ effort: "medium" }), first({ compare: true }),
      { ...saved, unsent: [{ id: "m001", ticker: "AAPL", planted: false, status: "failed", attempts: [], effort: "high" }] },
    ]) expect(PendingBatchRecord.safeParse(wrong).success, JSON.stringify(wrong).slice(-200)).toBe(false);
  });

  it("recomputes each request of a pending batch from its plan and drafts, so no ceiling can move to another", async () => {
    const lane = await drafted(TICKERS);
    const c = clock(), api = fakeOpenAI(c, { endsAfter: 3 * HOUR });
    const { batch } = await submit(lane, api.client, c);
    // As a later run reads them: from JSON.
    const plan = JSON.parse(JSON.stringify(lane.p)) as Plan, drafts = JSON.parse(JSON.stringify(lane.drafts)) as DraftState;
    expect(requestsProblem(plan, drafts, batch, lane.cfg)).toBeNull();
    // A cent moved from m001's review to m002's, the total unchanged.
    const moved = structuredClone(batch);
    for (const r of moved.requests) r.ceiling += r.id === "m001" ? -0.01 : r.id === "m002" ? 0.01 : 0;
    expect(batchRecordProblem(moved)).toBeNull();
    expect(moved.requests.reduce((sum, r) => sum + r.ceiling, 0)).toBeCloseTo(batch.requests.reduce((sum, r) => sum + r.ceiling, 0), 9);
    expect(requestsProblem(plan, drafts, moved, lane.cfg)).toBe("request m001's ceiling is not its own text's");
    // A plan whose evidence is not the one its companies were drafted from cannot be checked, so is not trusted.
    const foreign = structuredClone(plan);
    Object.values(foreign.file!.subjects)[0]!.company = "Other";
    expect(requestsProblem(foreign, drafts, batch, lane.cfg)).toBe("its saved evidence does not match its digests");
    // Nor is a request whose digest and custom_id were rewritten together for another text.
    const other = structuredClone(batch);
    other.requests.find((r) => r.id === "m002")!.digest = "a".repeat(64);
    expect(requestsProblem(plan, drafts, other, lane.cfg)).toBe("request m002 is not for the text its plan and drafts give");
  });
});
