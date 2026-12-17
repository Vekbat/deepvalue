// The memo lane's two provider adapters against mock clients: the Anthropic Message Batches client and a mock fetch
// for the OpenAI Responses API. No key and no network.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MemoSchema } from "../../src/ai/memo";
import { batchClient, batchDrafter, batchFailure, readResult, type BatchClient } from "../../scripts/memos/providers/anthropic";
import { readResponse, responsesReviewer } from "../../scripts/memos/providers/openai";
import { NO_USAGE } from "../../scripts/memos/budget";
import { VERDICT_JSON_SCHEMA, VerdictSchema } from "../../scripts/memos/review";
import { config, savedMemo } from "../helpers/memoLane";

type Row = Anthropic.Messages.MessageBatchIndividualResponse;
const cfg = config();
const jobs = ["m001-a1", "m002-a1", "m003-a1", "m004-a1", "m005-a1", "m006-a1", "m007-a1", "m008-a1"].map((id) => ({ id, system: "S", user: "U " + id }));

const message = (text: string, stop: Anthropic.Messages.StopReason = "end_turn") => ({
  id: "msg", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: stop, stop_sequence: null,
  content: [{ type: "text", text, citations: null }],
  usage: { input_tokens: 5000, output_tokens: 3000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
}) as unknown as Anthropic.Messages.Message;
const succeeded = (id: string, text: string, stop?: Anthropic.Messages.StopReason): Row => ({ custom_id: id, result: { type: "succeeded", message: message(text, stop) } });

function mockBatches(rows: Row[], options: { pollsToEnd?: number; endsAfterCancel?: boolean; failRetrieves?: number; failCancel?: boolean; failResultsAfter?: number } = {}) {
  const calls = { create: [] as Anthropic.Messages.BatchCreateParams[], retrieve: 0, cancel: 0, results: 0 };
  let polls = 0;
  let cancelled = false;
  const batch = (ended: boolean) => ({ id: "batch_1", processing_status: ended ? "ended" : "in_progress" }) as Anthropic.Messages.MessageBatch;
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
      // Results arrive in any order; a row for a request not in the batch is ignored.
      const after = options.failResultsAfter;
      return (async function* () {
        let n = 0;
        for (const row of [...rows].reverse()) {
          if (after !== undefined && n++ >= after) throw new Anthropic.APIConnectionError({ message: "reset mid-stream" });
          yield row;
        }
        yield succeeded("stranger", "{}");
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
    expect(request.params).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 16000, system: "S",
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
    expect(readResult(withUsage(undefined), false)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000 }), false)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: -1, output_tokens: 3 }), false)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: "5000", output_tokens: 3 }), false)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000, output_tokens: 3.5 }), false)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000, output_tokens: 3, cache_read_input_tokens: -2 }), false)).toMatchObject({ ok: true, usage: null });
    expect(readResult(withUsage({ input_tokens: 5000, output_tokens: 3, cache_read_input_tokens: null }), false))
      .toMatchObject({ ok: true, usage: { inputTokens: 5000, outputTokens: 3, cachedInputTokens: 0, cacheWriteTokens: 0 } });
    for (const result of [{ type: "errored", error: { type: "error", error: { type: "api_error", message: "x" } } }, { type: "canceled" }, { type: "expired" }]) {
      expect(readResult({ custom_id: "m001-a1", result } as unknown as Row, false)).toMatchObject({ ok: false, usage: NO_USAGE });
    }
    // A kind of result the lane does not know may have been billed.
    expect(readResult({ custom_id: "m001-a1", result: { type: "paused" } } as unknown as Row, false)).toMatchObject({ ok: false, usage: null });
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
  output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(verdict) }] }],
  usage: { input_tokens: 6000, output_tokens: 2000 },
  ...overrides,
});
const respond = (status: number, json: unknown) => new Response(typeof json === "string" ? json : JSON.stringify(json), { status, headers: { "content-type": "application/json" } });

describe("memo lane: OpenAI Responses reviewer", () => {
  const job = { id: "m001", system: "REVIEW", user: "MEMO" };

  it("sends the configured model and effort, strict structured output, nothing stored, and the key only as a header", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const reviewer = responsesReviewer(cfg.reviewer, "sk-test-key", async (url, init) => { seen.push({ url, init }); return respond(200, body()); });
    const out = await reviewer.review(job);
    expect(out).toEqual({ id: "m001", ok: true, value: verdict, usage: { inputTokens: 6000, outputTokens: 2000, cachedInputTokens: 0, cacheWriteTokens: 0 } });
    expect(seen[0]!.url).toBe("https://api.openai.com/v1/responses");
    const sent = JSON.parse(String(seen[0]!.init.body));
    expect(sent).toEqual({
      model: "gpt-6.3-astra", instructions: "REVIEW", input: "MEMO", reasoning: { effort: "high" }, max_output_tokens: 12000, store: false,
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
