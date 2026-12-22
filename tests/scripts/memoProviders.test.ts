// The memo lane's two provider adapters against mock clients: the Anthropic Message Batches client and a mock fetch
// for the OpenAI Responses API. No key and no network.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MemoSchema } from "../../src/ai/memo";
import { batchClient, batchDrafter, batchFailure, readResult, type BatchClient } from "../../scripts/memos/providers/anthropic";
import { batchCreateFailure, batchLine, batchMismatch, fetchBatches, OpenAIError, readBatchRows, readResponse, responsesReviewer, usageOf } from "../../scripts/memos/providers/openai";
import { actualCost, NO_USAGE } from "../../scripts/memos/budget";
import { VERDICT_JSON_SCHEMA, VerdictSchema } from "../../scripts/memos/review";
import type { Effort } from "../../scripts/memos/config";
import { config, REVIEW_SNAPSHOT, savedMemo } from "../helpers/memoLane";

type Row = Anthropic.Messages.MessageBatchIndividualResponse;
const cfg = config();
const jobs = ["m001-a1", "m002-a1", "m003-a1", "m004-a1", "m005-a1", "m006-a1", "m007-a1", "m008-a1"].map((id) => ({ id, system: "S", user: "U " + id }));

const message = (text: string, stop: Anthropic.Messages.StopReason = "end_turn") => ({
  id: "msg", type: "message", role: "assistant", model: "claude-sonnet-5-6", stop_reason: stop, stop_sequence: null,
  content: [{ type: "text", text, citations: null }],
  usage: { input_tokens: 5000, output_tokens: 3000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
}) as unknown as Anthropic.Messages.Message;
const succeeded = (id: string, text: string, stop?: Anthropic.Messages.StopReason): Row => ({ custom_id: id, result: { type: "succeeded", message: message(text, stop) } });

function mockBatches(rows: Row[], options: { pollsToEnd?: number; endsAfterCancel?: boolean; failRetrieves?: number; failCancel?: boolean; failResultsAfter?: number; batchId?: (reads: number) => string } = {}) {
  const calls = { create: [] as Anthropic.Messages.BatchCreateParams[], retrieve: 0, cancel: 0, results: 0 };
  let polls = 0;
  let cancelled = false;
  const batch = (ended: boolean) => ({ id: options.batchId?.(calls.retrieve) ?? "msgbatch_1", processing_status: ended ? "ended" : "in_progress" }) as Anthropic.Messages.MessageBatch;
  const client: BatchClient = {
    async create(body) { calls.create.push(body); return batch(false); },
    async retrieve() {
      calls.retrieve++;
      if (calls.retrieve <= (options.failRetrieves ?? 0)) throw new Anthropic.APIConnectionError({ message: "reset" });
      polls++;
      return batch(cancelled ? options.endsAfterCancel !== false : polls >= (options.pollsToEnd ?? 2));
    },
    async cancel() { calls.cancel++; if (options.failCancel) throw new Anthropic.InternalServerError(500, undefined, "down", new Headers()); cancelled = true; return batch(false); },
    async results() {
      calls.results++;
      // Results arrive in any order.
      const after = options.failResultsAfter;
      return (async function* () {
        let n = 0;
        for (const row of [...rows].reverse()) {
          if (after !== undefined && n++ >= after) throw new Anthropic.APIConnectionError({ message: "reset mid-stream" });
          yield row;
        }
      })();
    },
  };
  return { client, calls };
}

const noWait = { pollMs: 1, sleep: async () => undefined };

describe("memo lane: Anthropic batch drafter", () => {
  it("sends one batch request per memo with the in-app model settings and no refusal fallback", async () => {
    const { client, calls } = mockBatches([]);
    await batchDrafter(client, cfg.drafter, noWait).draft(jobs.slice(0, 2), new Date(Date.now() + 60_000));
    const request = calls.create[0]!.requests[0]!;
    expect(request.custom_id).toBe("m001-a1");
    expect(request.params).toMatchObject({ model: "claude-sonnet-5-6", max_tokens: 16000, system: "S",
      output_config: { effort: "medium", format: { type: "json_schema" } }, messages: [{ role: "user", content: "U m001-a1" }] });
    expect(request.params).not.toHaveProperty("fallbacks");
    expect(request.params).not.toHaveProperty("stream");
    expect(JSON.stringify(calls.create)).not.toMatch(/api[_-]?key/i);
  });

  it("reads every kind of result by custom_id, keeping the usage of billed failures", async () => {
    const memo = JSON.stringify(savedMemo("AAPL"));
    const rows: Row[] = [
      succeeded("m001-a1", memo),
      succeeded("m002-a1", memo, "refusal"),
      succeeded("m003-a1", memo.slice(0, 200), "max_tokens"),
      succeeded("m004-a1", "not json"),
      { custom_id: "m005-a1", result: { type: "errored", error: { type: "error", error: { type: "overloaded_error", message: "x" } } } } as unknown as Row,
      { custom_id: "m006-a1", result: { type: "errored", error: { type: "error", error: { type: "invalid_request_error", message: "x" } } } } as unknown as Row,
      { custom_id: "m007-a1", result: { type: "expired" } },
      // m008 has no result line.
    ];
    const { client, calls } = mockBatches(rows);
    const out = await batchDrafter(client, cfg.drafter, noWait).draft(jobs, new Date(Date.now() + 60_000));
    expect(calls.cancel).toBe(0);
    expect(out.map((o) => o.id)).toEqual(jobs.map((j) => j.id));
    const by = Object.fromEntries(out.map((o) => [o.id, o]));
    expect(by["m001-a1"]).toMatchObject({ ok: true });
    expect(MemoSchema.safeParse((by["m001-a1"] as { value: unknown }).value).success).toBe(true);
    expect(by["m002-a1"]).toMatchObject({ ok: false, kind: "refused", usage: { inputTokens: 5000, outputTokens: 3000 } });
    expect(by["m003-a1"]).toMatchObject({ ok: false, kind: "truncated", usage: { outputTokens: 3000 } });
    expect(by["m004-a1"]).toMatchObject({ ok: false, kind: "invalid", usage: { outputTokens: 3000 } });
    expect(by["m005-a1"]).toMatchObject({ ok: false, kind: "errored", usage: { outputTokens: 0 } });
    expect(by["m006-a1"]).toMatchObject({ ok: false, kind: "invalid-request" });
    expect(by["m007-a1"]).toMatchObject({ ok: false, kind: "expired" });
    expect(by["m008-a1"]).toMatchObject({ ok: false, kind: "timeout" });
  });

  it("never uses a draft that stopped because it did not match the schema, even one that parses, and counts its cost", async () => {
    const stop = "schema_enforcement_failed" as Anthropic.Messages.StopReason;
    const { client } = mockBatches([succeeded("m001-a1", JSON.stringify(savedMemo("AAPL")), stop)]);
    const [out] = await batchDrafter(client, cfg.drafter, noWait).draft(jobs.slice(0, 1), new Date(Date.now() + 60_000));
    expect(out).toMatchObject({ ok: false, kind: "invalid", usage: { inputTokens: 5000, outputTokens: 3000 } });
  });

  it("uses only an answer the model asked for finished, and counts the cost of every other", async () => {
    const memo = JSON.stringify(savedMemo("AAPL"));
    const read = (change: object) => readResult({ custom_id: "m001-a1", result: { type: "succeeded", message: { ...message(memo), ...change } } } as unknown as Row, false, cfg.drafter.model);
    // Each of these parses as a memo.
    const used = { usage: { inputTokens: 5000, outputTokens: 3000 } };
    for (const [stop, kind] of [["max_tokens", "truncated"], ["model_context_window_exceeded", "truncated"], ["refusal", "refused"], ["pause_turn", "invalid"],
      ["tool_use", "invalid"], ["stop_sequence", "invalid"], ["a_new_reason", "invalid"], [null, "invalid"], [undefined, "invalid"]] as const) {
      expect(read({ stop_reason: stop }), String(stop)).toMatchObject({ ok: false, kind, ...used });
    }
    expect(read({})).toMatchObject({ ok: true, ...used });
    expect(read({ model: "claude-sonnet-5-6-20261201" })).toMatchObject({ ok: true, ...used });
    // Another model's prices are not this one's, so its answer counts at the request's ceiling (no usage).
    for (const model of ["claude-haiku-5-5", "claude-sonnet-5-6-mini", "claude-sonnet-5-60", "", undefined, null]) {
      expect(read({ model }), String(model)).toEqual({ id: "m001-a1", ok: false, kind: "mismatch", message: "The answer did not come from claude-sonnet-5-6", usage: null });
    }
  });

  it("trusts no result of a batch that is not its own, and neither of two results for one request", async () => {
    const memo = JSON.stringify(savedMemo("AAPL"));
    const both = jobs.slice(0, 2), run = (rows: Row[], options = {}) => batchDrafter(mockBatches(rows, options).client, cfg.drafter, noWait).draft(both, new Date(Date.now() + 60_000));
    const rows = [succeeded("m001-a1", memo), succeeded("m002-a1", memo)];
    const none = (message: string) => both.map((j) => ({ id: j.id, ok: false, kind: "mismatch", message, usage: null }));
    expect(await run([...rows, succeeded("m009-a1", memo)])).toEqual(none("A result names a request this batch did not send"));
    expect(await run(rows, { batchId: () => "batch_1" })).toEqual(none("The API's answer to the batch is not a Message Batches id"));
    expect(await run(rows, { batchId: (reads: number) => (reads ? "msgbatch_2" : "msgbatch_1") })).toEqual(none("Polling the batch returned another batch"));
    const twice = await run([...rows, succeeded("m001-a1", memo)]);
    expect(twice[0]).toEqual({ id: "m001-a1", ok: false, kind: "mismatch", message: "Two results for this request", usage: null });
    expect(twice[1]).toMatchObject({ ok: true });
  });

  it("cancels a batch at the deadline and reports what it had not finished as timeouts", async () => {
    let now = Date.now();
    const deadline = new Date(now + 1000);
    const rows: Row[] = [succeeded("m001-a1", JSON.stringify(savedMemo("AAPL"))), { custom_id: "m002-a1", result: { type: "canceled" } }];
    const { client, calls } = mockBatches(rows, { pollsToEnd: 1_000 });
    const out = await batchDrafter(client, cfg.drafter, { pollMs: 400, sleep: async (ms) => { now += ms; }, now: () => new Date(now) }).draft(jobs.slice(0, 3), deadline);
    expect(calls.cancel).toBe(1);
    expect(out.map((o) => (o.ok ? "ok" : o.kind))).toEqual(["ok", "timeout", "timeout"]);
  });

  it("gives up on a cancelled batch that never ends, and counts its requests as billing unknown", async () => {
    let now = Date.now();
    const { client, calls } = mockBatches([succeeded("m001-a1", "{}")], { pollsToEnd: 1_000, endsAfterCancel: false });
    const out = await batchDrafter(client, cfg.drafter, { pollMs: 60_000, cancelGraceMs: 120_000, sleep: async (ms) => { now += ms; }, now: () => new Date(now + 1) })
      .draft(jobs.slice(0, 2), new Date(now + 1000));
    expect(calls.cancel).toBe(1);
    expect(calls.results).toBe(0);
    // The batch may still run and bill: neither request is reported as free.
    expect(out).toEqual(jobs.slice(0, 2).map((j) => ({ id: j.id, ok: false, kind: "timeout", message: "The batch had not ended when the lane stopped waiting", usage: null })));
  });

  it("sends nothing once the deadline has passed", async () => {
    const { client, calls } = mockBatches([]);
    const out = await batchDrafter(client, cfg.drafter, noWait).draft(jobs.slice(0, 2), new Date(Date.now() - 1));
    expect(calls.create).toEqual([]);
    expect(out).toEqual(jobs.slice(0, 2).map((j) => ({ id: j.id, ok: false, kind: "timeout", message: "Not sent: the drafting deadline had passed", usage: NO_USAGE })));
  });

  it("keeps polling through failed reads, and a cancel that fails, without losing the batch", async () => {
    const memo = JSON.stringify(savedMemo("AAPL"));
    const { client, calls } = mockBatches([succeeded("m001-a1", memo)], { failRetrieves: 3 });
    const out = await batchDrafter(client, cfg.drafter, noWait).draft(jobs.slice(0, 1), new Date(Date.now() + 60_000));
    expect(calls.create).toHaveLength(1);
    expect(calls.retrieve).toBe(5);
    expect(out[0]).toMatchObject({ ok: true, usage: { inputTokens: 5000, outputTokens: 3000 } });

    let now = Date.now();
    const stuck = mockBatches([], { pollsToEnd: 1_000, failCancel: true });
    const lost = await batchDrafter(stuck.client, cfg.drafter, { pollMs: 60_000, cancelGraceMs: 120_000, sleep: async (ms) => { now += ms; }, now: () => new Date(now) })
      .draft(jobs.slice(0, 1), new Date(now + 1));
    expect(stuck.calls.create).toHaveLength(1);
    expect(lost).toMatchObject([{ ok: false, kind: "timeout", usage: null }]);
  });

  it("counts the rows it could not read as billing unknown", async () => {
    const memo = JSON.stringify(savedMemo("AAPL"));
    // Rows are yielded in reverse: m002 is read, then the stream fails before m001.
    const { client } = mockBatches([succeeded("m001-a1", memo), succeeded("m002-a1", memo)], { failResultsAfter: 1 });
    const out = await batchDrafter(client, cfg.drafter, noWait).draft(jobs.slice(0, 2), new Date(Date.now() + 60_000));
    expect(out[1]).toMatchObject({ ok: true, usage: { outputTokens: 3000 } });
    expect(out[0]).toEqual({ id: "m001-a1", ok: false, kind: "timeout", message: "No result was read for this request", usage: null });
  });

  it("refuses usage that is missing or malformed, and bills nothing for an errored, canceled or expired request", () => {
    const memo = JSON.stringify(savedMemo("AAPL"));
    const withUsage = (usage: unknown): Row => ({ custom_id: "m001-a1", result: { type: "succeeded", message: { ...message(memo), usage } as unknown as Anthropic.Messages.Message } });
    expect(readResult(withUsage(undefined), false, cfg.drafter.model)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000 }), false, cfg.drafter.model)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: -1, output_tokens: 3 }), false, cfg.drafter.model)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: "5000", output_tokens: 3 }), false, cfg.drafter.model)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000, output_tokens: 3.5 }), false, cfg.drafter.model)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000, output_tokens: 3, cache_read_input_tokens: -2 }), false, cfg.drafter.model)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000, output_tokens: 3, cache_read_input_tokens: null }), false, cfg.drafter.model))
      .toMatchObject({ ok: true, usage: { inputTokens: 5000, outputTokens: 3, cachedInputTokens: 0, cacheWriteTokens: 0 } });
    for (const result of [{ type: "errored", error: { type: "error", error: { type: "api_error", message: "x" } } }, { type: "canceled" }, { type: "expired" }]) {
      expect(readResult({ custom_id: "m001-a1", result } as unknown as Row, false, cfg.drafter.model)).toMatchObject({ ok: false, usage: NO_USAGE });
    }
    // A kind of result the lane does not know may have been billed.
    expect(readResult({ custom_id: "m001-a1", result: { type: "paused" } } as unknown as Row, false, cfg.drafter.model)).toMatchObject({ ok: false, usage: null });
  });

  it("drafts with the SDK's automatic retries off", () => {
    expect(batchClient({ apiKey: "test" }).maxRetries).toBe(0);
    expect(batchClient().maxRetries).toBe(0);
  });

  it("classifies a batch that cannot be sent, and whether it may exist anyway, without exposing the request", () => {
    const headers = new Headers({ "x-api-key": "sk-ant-should-not-appear" });
    const auth = batchFailure(new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "bad" } }, "bad", headers));
    expect(auth).toEqual({ kind: "auth", message: "The API rejected the credentials", billing: "none" });
    expect(batchFailure(new Anthropic.BadRequestError(400, undefined, "bad", headers))).toMatchObject({ kind: "invalid-request", billing: "none" });
    expect(batchFailure(new Anthropic.RateLimitError(429, undefined, "slow", headers))).toMatchObject({ kind: "errored", billing: "none" });
    // A timeout, a lost connection or a server error may have created the batch.
    expect(batchFailure(new Anthropic.APIConnectionError({ message: "down" }))).toMatchObject({ kind: "errored", billing: "unknown" });
    expect(batchFailure(new Anthropic.APIConnectionTimeoutError())).toMatchObject({ kind: "errored", billing: "unknown" });
    expect(batchFailure(new Anthropic.InternalServerError(500, undefined, "down", headers))).toMatchObject({ kind: "errored", billing: "unknown" });
    expect(batchFailure(new Error("sk-ant-secret in message"))).toEqual({ kind: "errored", message: "The batch could not be sent", billing: "unknown" });
  });
});

const verdict = { verdict: "approve", rules: [], reasons: ["Supported"], edits: [] };
const body = (overrides: object = {}) => ({
  status: "completed",
  reasoning: { effort: "low", summary: null },
  output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(verdict) }] }],
  usage: { input_tokens: 6000, output_tokens: 2000 },
  ...overrides,
});
/** Request ids as a batch sends them, each at the reviewer's low effort. */
const sentAt = (ids: string[], effort: Effort = "low") => new Map(ids.map((id) => [id, effort]));
const respond = (status: number, json: unknown) => new Response(typeof json === "string" ? json : JSON.stringify(json), { status, headers: { "content-type": "application/json" } });

describe("memo lane: OpenAI Responses reviewer", () => {
  const job = { id: "m001", system: "REVIEW", user: "MEMO" };

  it("rejects a missing or foreign synchronous model with unknown billing", async () => {
    for (const model of [undefined, "other-model"]) {
      const reviewer = responsesReviewer(cfg.reviewer, "mock", async () => respond(200, body({ model })));
      expect(await reviewer.review(job)).toMatchObject({ ok: false, kind: "mismatch", usage: null });
    }
  });

  it("rejects a synchronous answer at another effort than the one asked for, or none reported, with unknown billing", async () => {
    for (const reasoning of [{ effort: "medium" }, { effort: "high" }, { effort: null }, {}, null, "low", undefined]) {
      const reviewer = responsesReviewer(cfg.reviewer, "mock", async () => respond(200, { ...body({ model: REVIEW_SNAPSHOT }), reasoning }));
      expect(await reviewer.review(job)).toEqual({ id: "m001", ok: false, kind: "mismatch", message: "The review did not run at low effort", usage: null });
    }
  });

  it("reads an output that is not a list of items, or holds an item or part that is not one, as no verdict at its ceiling, never a throw", () => {
    const malformed = [{}, "text", 7, [null], [7], [{ type: "message", content: {} }], [{ type: "message", content: [null] }], [{ type: "message", content: ["x"] }]];
    for (const output of malformed) {
      expect(readResponse("m001", body({ output }) as never)).toEqual({ id: "m001", ok: false, kind: "invalid", message: "The review's output could not be read", usage: null });
    }
    // No output at all is an answer with no text, as before: not JSON, billed by its usage.
    expect(readResponse("m001", body({ output: undefined }) as never)).toMatchObject({ ok: false, kind: "invalid", message: "The review was not JSON", usage: { inputTokens: 6000 } });
    // Items that are not messages are skipped; a message with no content is no text.
    expect(readResponse("m001", body({ output: [{ type: "reasoning", content: {} }, { type: "message" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(verdict) }] }] }) as never))
      .toMatchObject({ ok: true, value: verdict });
  });

  it("sends the configured model and effort, strict structured output, nothing stored, and the key only as a header", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const reviewer = responsesReviewer(cfg.reviewer, "sk-test-key", async (url, init) => { seen.push({ url, init }); return respond(200, body({ model: REVIEW_SNAPSHOT })); });
    const out = await reviewer.review(job);
    expect(out).toEqual({ id: "m001", ok: true, value: verdict, usage: { inputTokens: 6000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteTokens: 0 } });
    expect(seen[0]!.url).toBe("https://api.openai.com/v1/responses");
    const sent = JSON.parse(String(seen[0]!.init.body));
    expect(sent).toEqual({
      model: "gpt-6.3-astra", instructions: "REVIEW", input: "MEMO", reasoning: { effort: "low" }, max_output_tokens: 25000, store: false,
      prompt_cache_options: { mode: "explicit" },
      text: { format: { type: "json_schema", name: "memo_review", strict: true, schema: VERDICT_JSON_SCHEMA } },
    });
    expect(String(seen[0]!.init.body)).not.toContain("sk-test-key");
    expect((seen[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test-key");
    expect(seen[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["a refusal part", body({ output: [{ type: "message", content: [{ type: "refusal", refusal: "No" }] }] }), "refused"],
    ["a content filter stop", body({ status: "incomplete", incomplete_details: { reason: "content_filter" } }), "refused"],
    ["the output limit", body({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }), "truncated"],
    ["a failed response", body({ status: "failed", error: { code: "server_error" } }), "errored"],
    ["text that is not JSON", body({ output: [{ type: "message", content: [{ type: "output_text", text: "Looks good" }] }] }), "invalid"],
  ])("reads %s as a failure, keeping its usage", (_, response, kind) => {
    expect(readResponse("m001", response)).toMatchObject({ ok: false, kind, usage: { inputTokens: 6000, outputTokens: 2000 } });
  });

  it.each([[401, "auth", NO_USAGE], [403, "auth", NO_USAGE], [400, "invalid-request", NO_USAGE], [404, "invalid-request", NO_USAGE], [422, "invalid-request", NO_USAGE],
    [429, "errored", NO_USAGE], [500, "errored", null], [503, "errored", null]] as const)(
    "maps HTTP %i to %s without keeping the body; a refusal was not billed, a server error may have been", async (status, kind, billed) => {
      const waits: number[] = [];
      const reviewer = responsesReviewer(cfg.reviewer, "sk-test-key", async () => respond(status, { error: { message: "secret detail sk-test-key" } }),
        { sleep: async (ms) => { waits.push(ms); } });
      const out = await reviewer.review(job);
      expect(out).toEqual({ id: "m001", ok: false, kind, message: `The reviewer returned HTTP ${status}`, usage: billed });
      // Only a retryable error waits before the lane's retry.
      expect(waits).toEqual(kind === "errored" ? [10_000] : []);
    });

  it("refuses usage that is missing or malformed: what the review was billed is then unknown", () => {
    expect(readResponse("m001", body({ usage: undefined }))).toMatchObject({ ok: true, value: verdict, usage: null });
    expect(readResponse("m001", body({ usage: null }))).toMatchObject({ ok: true, usage: null });
    expect(readResponse("m001", body({ usage: { input_tokens: 6000 } }))).toMatchObject({ ok: true, usage: null });
    expect(readResponse("m001", body({ usage: { input_tokens: 6000, output_tokens: -5 } }))).toMatchObject({ ok: true, usage: null });
    expect(readResponse("m001", body({ usage: { input_tokens: "6000", output_tokens: 2000 } }))).toMatchObject({ ok: true, usage: null });
    expect(readResponse("m001", body({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, usage: {} }))).toMatchObject({ ok: false, kind: "truncated", usage: null });
  });

  it("makes exactly one request per review, with no retry of its own", async () => {
    let calls = 0;
    const reviewer = responsesReviewer(cfg.reviewer, "k", async () => { calls++; throw new DOMException("timed out", "TimeoutError"); });
    await reviewer.review(job);
    expect(calls).toBe(1);
  });

  it("waits as a rate limit asks, at most a minute", async () => {
    for (const [header, wait] of [["7", 7_000], ["600", 60_000], ["soon", 10_000]] as const) {
      const waits: number[] = [];
      const reviewer = responsesReviewer(cfg.reviewer, "k", async () => new Response("{}", { status: 429, headers: { "retry-after": header } }),
        { sleep: async (ms) => { waits.push(ms); } });
      expect(await reviewer.review(job)).toMatchObject({ ok: false, kind: "errored" });
      expect(waits).toEqual([wait]);
    }
  });

  it("reports a timeout, an unreachable service and a body that is not JSON, each as billing unknown", async () => {
    const timeout = responsesReviewer(cfg.reviewer, "k", async () => { throw new DOMException("timed out", "TimeoutError"); });
    expect(await timeout.review(job)).toMatchObject({ ok: false, kind: "timeout", usage: null });
    const down = responsesReviewer(cfg.reviewer, "k", async () => { throw new TypeError("fetch failed"); });
    expect(await down.review(job)).toMatchObject({ ok: false, kind: "errored", message: "The reviewer could not be reached", usage: null });
    const garbled = responsesReviewer(cfg.reviewer, "k", async () => respond(200, "<html>"));
    expect(await garbled.review(job)).toMatchObject({ ok: false, kind: "invalid", usage: null });
    const empty = responsesReviewer(cfg.reviewer, "k", async () => respond(200, "null"));
    expect(await empty.review(job)).toMatchObject({ ok: false, kind: "invalid", usage: null });
  });

  it("asks for exactly the verdict schema the lane validates", () => {
    // Every field the zod schema requires is required in the JSON schema, and nothing else is allowed.
    expect(VERDICT_JSON_SCHEMA.required).toEqual(Object.keys(VerdictSchema.shape));
    expect(VERDICT_JSON_SCHEMA.additionalProperties).toBe(false);
    const edit = VERDICT_JSON_SCHEMA.properties.edits.items;
    expect(edit.required).toEqual(Object.keys(VerdictSchema.shape.edits.element.shape));
    expect(edit.additionalProperties).toBe(false);
  });
});

describe("memo lane: OpenAI usage, priced as OpenAI bills it", () => {
  it("prices cached input at the cached rate, any cache write on top, and keeps the reasoning tokens", () => {
    const usage = usageOf({ usage: { input_tokens: 10_000, output_tokens: 4_000, input_tokens_details: { cached_tokens: 3_000, cache_write_tokens: 500 },
      output_tokens_details: { reasoning_tokens: 3_200 } } });
    expect(usage).toEqual({ inputTokens: 7_000, outputTokens: 4_000, cachedInputTokens: 3_000, cacheWriteTokens: 500, reasoningTokens: 3_200 });
    // At 4/20: uncached input at $4, cached at 5% of it, the write at 125%, and every output token (reasoning included) at $20.
    expect(actualCost(cfg.reviewer.price!, usage!)).toBeCloseTo((7_000 * 4 + 3_000 * 4 * 0.05 + 500 * 4 * 1.25 + 4_000 * 20) / 1e6, 12);
    const plain = usageOf({ usage: { input_tokens: 6000, output_tokens: 2000 } });
    expect(plain).toEqual({ inputTokens: 6000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteTokens: 0 });
  });

  it.each([
    ["more cached tokens than input", { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 101 } }],
    ["more reasoning tokens than output", { input_tokens: 100, output_tokens: 10, output_tokens_details: { reasoning_tokens: 11 } }],
    ["a cached count that is not a count", { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: "5" } }],
    ["a negative cache write", { input_tokens: 100, output_tokens: 10, input_tokens_details: { cache_write_tokens: -1 } }],
  ])("refuses usage with %s: what the review was billed is then unknown", (_, usage) => {
    expect(usageOf({ usage })).toBeNull();
  });
});

describe("memo lane: OpenAI Batch API", () => {
  it("writes each review as a Responses request line, matched back by its id", () => {
    const line = JSON.parse(batchLine(cfg.reviewer, { id: "m007", system: "REVIEW", user: "MEMO" }));
    expect(line).toEqual({ custom_id: "m007", method: "POST", url: "/v1/responses", body: {
      model: "gpt-6.3-astra", instructions: "REVIEW", input: "MEMO", reasoning: { effort: "low" }, max_output_tokens: 25000, store: false,
      prompt_cache_options: { mode: "explicit" }, text: { format: { type: "json_schema", name: "memo_review", strict: true, schema: VERDICT_JSON_SCHEMA } } } });
  });

  it("uploads the file for a batch, creates a 24-hour batch of Responses requests, and sends the key only as a header", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const api = fetchBatches("sk-test-key", async (url, init) => {
      seen.push({ url, init });
      if (url.endsWith("/files")) return respond(200, { id: "file-in", purpose: "batch" });
      if (url.endsWith("/content")) return new Response("line\n", { status: 200 });
      return respond(200, { id: "batch_1", status: "validating" });
    });
    expect(await api.upload("{}\n")).toEqual({ id: "file-in" });
    expect(await api.create("file-in", { run: "9", attempt: "1", month: "2026-12" })).toMatchObject({ id: "batch_1", status: "validating" });
    await api.retrieve("batch_1");
    await api.cancel("batch_1");
    expect(await api.content("file-out")).toBe("line\n");
    expect(seen.map((c) => `${c.init.method ?? "GET"} ${c.url}`)).toEqual([
      "POST https://api.openai.com/v1/files", "POST https://api.openai.com/v1/batches", "GET https://api.openai.com/v1/batches/batch_1",
      "POST https://api.openai.com/v1/batches/batch_1/cancel", "GET https://api.openai.com/v1/files/file-out/content"]);
    const form = seen[0]!.init.body as FormData;
    expect(form.get("purpose")).toBe("batch");
    expect(await (form.get("file") as Blob).text()).toBe("{}\n");
    expect(JSON.parse(String(seen[1]!.init.body))).toEqual({ input_file_id: "file-in", endpoint: "/v1/responses", completion_window: "24h",
      metadata: { run: "9", attempt: "1", month: "2026-12" } });
    for (const call of seen) {
      expect((call.init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test-key");
      expect(String(call.init.body ?? "")).not.toContain("sk-test-key");
      expect(call.init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it("throws only the HTTP status, never the body, and classifies a failed create by whether a batch may exist", async () => {
    const api = fetchBatches("sk-test-key", async () => respond(500, { error: { message: "detail sk-test-key" } }));
    await expect(api.create("f", {})).rejects.toThrow(/^OpenAI returned HTTP 500$/);
    const down = fetchBatches("k", async () => { throw new TypeError("fetch failed"); });
    await expect(down.retrieve("b")).rejects.toMatchObject({ status: 0 });
    const garbled = fetchBatches("k", async () => respond(200, "<html>"));
    await expect(garbled.retrieve("b")).rejects.toBeInstanceOf(OpenAIError);
    expect(batchCreateFailure(new OpenAIError(500), "upload")).toMatchObject({ billing: "none" });
    expect(batchCreateFailure(new OpenAIError(400), "create")).toMatchObject({ kind: "invalid-request", billing: "none" });
    expect(batchCreateFailure(new OpenAIError(429), "create")).toMatchObject({ kind: "errored", billing: "none" });
    expect(batchCreateFailure(new OpenAIError(0), "create")).toMatchObject({ billing: "unknown" });
    expect(batchCreateFailure(new OpenAIError(503), "create")).toMatchObject({ billing: "unknown" });
    expect(batchCreateFailure(new Error("sk-secret"), "create").message).not.toContain("sk-secret");
  });

  it("reads result lines in any order by id: completed ones by their usage, only expired, cancelled and refused ones unbilled", () => {
    const model = "gpt-6.3-astra";
    const answered = (extra: object = {}) => ({ response: { status_code: 200, body: body({ model: REVIEW_SNAPSHOT, ...extra }) }, error: null });
    const lines = [
      JSON.stringify({ custom_id: "m003", response: null, error: { code: "batch_expired", message: "x" } }),
      "not json",
      JSON.stringify({ custom_id: "m001", ...answered() }),
      JSON.stringify({ custom_id: "m002", response: { status_code: 429, body: { error: {} } }, error: null }),
      JSON.stringify({ custom_id: "m004", response: null, error: { code: "batch_cancelled", message: "x" } }),
      JSON.stringify({ custom_id: "m005", response: null, error: { code: "server_error", message: "x" } }),
      JSON.stringify({ custom_id: "m007", response: { status_code: 500, body: { error: {} } }, error: null }),
    ];
    const ids = sentAt(["m001", "m002", "m003", "m004", "m005", "m006", "m007"]);
    const read = readBatchRows([lines.slice(0, 4).join("\n"), lines.slice(4).join("\n")], ids, model);
    expect(read.mismatch).toBeNull();
    const rows = read.outcomes;
    expect(rows.get("m001")).toMatchObject({ ok: true, value: verdict, usage: { inputTokens: 6000, outputTokens: 2000 } });
    expect(rows.get("m002")).toMatchObject({ ok: false, kind: "errored", usage: NO_USAGE });
    expect(rows.get("m003")).toMatchObject({ ok: false, kind: "expired", usage: NO_USAGE });
    expect(rows.get("m004")).toMatchObject({ ok: false, kind: "canceled", usage: NO_USAGE });
    // Any other error code, and a server error with no usage, may have run: unknown, counted at the ceiling.
    expect(rows.get("m005")).toMatchObject({ ok: false, kind: "errored", usage: null });
    expect(rows.get("m007")).toMatchObject({ ok: false, kind: "errored", usage: null });
    // No line: not in the map, so the lane counts it at its ceiling.
    expect(rows.has("m006")).toBe(false);
  });

  it("counts a malformed line, a second line and a response from another model as unknown with no verdict, and a foreign line as not this batch's", () => {
    const model = "gpt-6.3-astra";
    const line = (id: string, extra: object) => JSON.stringify({ custom_id: id, ...extra });
    const ok = (bodyModel: unknown, text: object = verdict) => ({ response: { status_code: 200, body: body({ model: bodyModel, output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(text) }] }] }) }, error: null });
    const ids = sentAt(["m001", "m002", "m003", "m004", "m005", "m006", "m007"]);
    const { outcomes: rows, mismatch } = readBatchRows([[
      // Only a custom_id; an error with no code; an error with an unknown code.
      line("m001", {}), line("m002", { response: null, error: {} }), line("m003", { response: null, error: { code: "weird_code" } }),
      // Two lines for one request, with conflicting verdicts.
      line("m004", ok(REVIEW_SNAPSHOT)), line("m004", ok(REVIEW_SNAPSHOT, { ...verdict, verdict: "reject", rules: [1] })),
      // Another model, no model, and the model itself.
      line("m005", ok("gpt-5.9-mini")), line("m006", ok(undefined)), line("m007", ok(model)),
    ].join("\n")], ids, model);
    expect(mismatch).toBeNull();
    for (const id of ["m001", "m002", "m003"]) expect(rows.get(id)).toMatchObject({ ok: false, kind: "errored", usage: null });
    expect(rows.get("m004")).toEqual({ id: "m004", ok: false, kind: "mismatch", message: "Two result lines for this review", usage: null });
    for (const id of ["m005", "m006"]) expect(rows.get(id)).toEqual({ id, ok: false, kind: "mismatch", message: "The review did not come from gpt-6.3-astra", usage: null });
    expect(rows.get("m007")).toMatchObject({ ok: true });
    // A line for a request this run never sent: the files are not this batch's.
    // (Its malformed neighbours below do not change that: identity is checked before a line is read.)
    const foreign = readBatchRows([line("m001", ok(REVIEW_SNAPSHOT)) + "\n" + line("r9-a1-m001-" + "0".repeat(32), ok(REVIEW_SNAPSHOT))], sentAt(["m001"]), model);
    expect(foreign.mismatch).toBe("a result line names a request this run did not send");
    const garbled = { response: { status_code: 200, body: body({ model: REVIEW_SNAPSHOT, output: [null] }) }, error: null };
    expect(readBatchRows([line("m001", garbled) + "\n" + line("r9-a1-m001-" + "0".repeat(32), garbled)], sentAt(["m001"]), model).mismatch)
      .toBe("a result line names a request this run did not send");
  });

  it("uses only a finished review from the model asked for, in a batch and synchronously alike", async () => {
    const said = (status?: string) => [{ type: "message", ...(status ? { status } : {}), content: [{ type: "output_text", text: JSON.stringify(verdict) }] }];
    // Every answer here parses as an approval.
    const cases: [object, string | true, boolean][] = [
      [{ output: said() }, true, true], [{ output: said("completed") }, true, true],
      [{ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }, "truncated", true],
      [{ status: "incomplete", incomplete_details: { reason: "model_context_window_exceeded" } }, "truncated", true],
      [{ output: said("incomplete") }, "truncated", true], [{ output: said("in_progress") }, "truncated", true],
      [{ status: "in_progress" }, "errored", true], [{ status: "cancelled" }, "errored", true], [{ status: undefined }, "errored", true],
      [{ model: "gpt-6.3-astra-mini" }, "mismatch", false], [{ model: "gpt-6.3-astra-2026-11-20-mini" }, "mismatch", false], [{ model: "gpt-6.3" }, "mismatch", false],
    ];
    for (const [change, want, billed] of cases) {
      const answer = body({ model: REVIEW_SNAPSHOT, ...change });
      const batch = readBatchRows([JSON.stringify({ custom_id: "m001", response: { status_code: 200, body: answer }, error: null })], sentAt(["m001"]), "gpt-6.3-astra").outcomes.get("m001");
      const single = await responsesReviewer(cfg.reviewer, "mock", async () => respond(200, answer)).review({ id: "m001", system: "S", user: "U" });
      for (const got of [batch, single]) {
        expect(got, JSON.stringify(change)).toMatchObject(want === true ? { ok: true } : { ok: false, kind: want });
        // Refused or not, what it used is kept; another model's prices are unknown, so it counts at its ceiling.
        expect(got!.usage, JSON.stringify(change)).toEqual(billed ? expect.objectContaining({ outputTokens: 2000 }) : null);
      }
    }
  });

  it("binds each line to the effort its request was sent at: an answer at the other effort, or none reported, is a mismatch at its ceiling", () => {
    const model = "gpt-6.3-astra";
    const line = (id: string, reasoning: unknown) => JSON.stringify({ custom_id: id, response: { status_code: 200, body: { ...body({ model: REVIEW_SNAPSHOT }), reasoning } }, error: null });
    const sent = new Map<string, Effort>([["m001", "medium"], ["m001-low", "low"], ["m002", "medium"], ["m003", "medium"], ["m004", "medium"]]);
    const { outcomes: rows, mismatch } = readBatchRows([[
      // Each answer under the other's custom_id: medium's slot holds low's answer, and low's holds medium's.
      line("m001", { effort: "low" }), line("m001-low", { effort: "medium" }),
      line("m002", null), line("m003", { effort: "medium" }), line("m004", "medium"),
    ].join("\n")], sent, model);
    expect(mismatch).toBeNull();
    expect(rows.get("m001")).toEqual({ id: "m001", ok: false, kind: "mismatch", message: "The review did not run at medium effort", usage: null });
    expect(rows.get("m001-low")).toEqual({ id: "m001-low", ok: false, kind: "mismatch", message: "The review did not run at low effort", usage: null });
    for (const id of ["m002", "m004"]) expect(rows.get(id)).toMatchObject({ ok: false, kind: "mismatch", usage: null });
    expect(rows.get("m003")).toMatchObject({ ok: true, value: verdict });
  });

  it("fails a malformed result line alone, at its ceiling, and reads every other line of the file", () => {
    const model = "gpt-6.3-astra";
    const line = (id: string, response: unknown, error: unknown = null) => JSON.stringify({ custom_id: id, response, error });
    const ok = (extra: object = {}) => ({ status_code: 200, body: body({ model: REVIEW_SNAPSHOT, ...extra }) });
    const sent = sentAt(["m001", "m002", "m003", "m004", "m005", "m006"]);
    const { outcomes: rows, mismatch } = readBatchRows([[
      line("m001", ok({ output: {} })), line("m002", ok({ output: [null] })), line("m003", ok()),
      // A response or error that is not an object, and a body that is not one: read as what they are, never a throw.
      line("m004", "garbage", 7), line("m005", { status_code: 200, body: [1, 2] }), line("m006", ok({ incomplete_details: "x", status: "incomplete" })),
    ].join("\n")], sent, model);
    expect(mismatch).toBeNull();
    for (const id of ["m001", "m002"]) expect(rows.get(id)).toEqual({ id, ok: false, kind: "invalid", message: "The review's output could not be read", usage: null });
    expect(rows.get("m003")).toMatchObject({ ok: true, value: verdict });
    expect(rows.get("m004")).toMatchObject({ ok: false, kind: "errored", usage: null });
    expect(rows.get("m005")).toMatchObject({ ok: false, kind: "mismatch", usage: null });
    expect(rows.get("m006")).toMatchObject({ ok: false, kind: "truncated" });
  });

  it("tells a batch that is not the one sent by its id, input file, endpoint, run, attempt or month", () => {
    const sent = { batch: "batch_abc123", inputFile: "file-in", run: "101", attempt: "1", month: "2026-12" };
    const found = { id: "batch_abc123", status: "completed", input_file_id: "file-in", endpoint: "/v1/responses", metadata: { run: "101", attempt: "1", month: "2026-12" } };
    expect(batchMismatch(found, sent)).toBeNull();
    expect(batchMismatch(found, { ...sent, batch: null })).toBeNull();
    expect(batchMismatch({ ...found, id: "batch_other" }, sent)).toBe("it is batch_other, not batch_abc123");
    expect(batchMismatch({ ...found, id: "../files" }, { ...sent, batch: null })).toBe("its id is not a batch id");
    expect(batchMismatch({ ...found, input_file_id: "file-b" }, sent)).toBe("its input file is not the one this run uploaded");
    expect(batchMismatch({ ...found, input_file_id: undefined }, sent)).toBe("its input file is not the one this run uploaded");
    expect(batchMismatch({ ...found, endpoint: "/v1/chat/completions" }, sent)).toBe("its endpoint is not /v1/responses");
    for (const metadata of [{ run: "102", attempt: "1", month: "2026-12" }, { run: "101", attempt: "2", month: "2026-12" }, { run: "101", attempt: "1", month: "2027-01" }, null]) {
      expect(batchMismatch({ ...found, metadata }, sent)).toBe("its run, attempt or month is not this run's");
    }
  });
});
