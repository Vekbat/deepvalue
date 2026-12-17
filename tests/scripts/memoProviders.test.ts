// The memo lane's two provider adapters against mock clients: the Anthropic Message Batches client and a mock fetch
// for the OpenAI Responses API. No key and no network.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MemoSchema } from "../../src/ai/memo";
import { batchDrafter, batchFailure, type BatchClient } from "../../scripts/memos/providers/anthropic";
import { readResponse, responsesReviewer } from "../../scripts/memos/providers/openai";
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

function mockBatches(rows: Row[], options: { pollsToEnd?: number; endsAfterCancel?: boolean } = {}) {
  const calls = { create: [] as Anthropic.Messages.BatchCreateParams[], retrieve: 0, cancel: 0, results: 0 };
  let polls = 0;
  let cancelled = false;
  const batch = (ended: boolean) => ({ id: "batch_1", processing_status: ended ? "ended" : "in_progress" }) as Anthropic.Messages.MessageBatch;
  const client: BatchClient = {
    async create(body) { calls.create.push(body); return batch(false); },
    async retrieve() { calls.retrieve++; polls++; return batch(cancelled ? options.endsAfterCancel !== false : polls >= (options.pollsToEnd ?? 2)); },
    async cancel() { calls.cancel++; cancelled = true; return batch(false); },
    async results() {
      calls.results++;
      // Results arrive in any order; a row for a request not in the batch is ignored.
      return (async function* () { for (const row of [...rows].reverse()) yield row; yield succeeded("stranger", "{}"); })();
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

  it("gives up on a cancelled batch that never ends, with no results read", async () => {
    let now = Date.now();
    const { client, calls } = mockBatches([succeeded("m001-a1", "{}")], { pollsToEnd: 1_000, endsAfterCancel: false });
    const out = await batchDrafter(client, cfg.drafter, { pollMs: 60_000, cancelGraceMs: 120_000, sleep: async (ms) => { now += ms; }, now: () => new Date(now) })
      .draft(jobs.slice(0, 1), new Date(now));
    expect(calls.cancel).toBe(1);
    expect(calls.results).toBe(0);
    expect(out).toMatchObject([{ ok: false, kind: "timeout" }]);
  });

  it("classifies a batch that cannot be sent without exposing the request", () => {
    const headers = new Headers({ "x-api-key": "sk-ant-should-not-appear" });
    const auth = batchFailure(new Anthropic.AuthenticationError(401, { type: "error", error: { type: "authentication_error", message: "bad" } }, "bad", headers));
    expect(auth).toEqual({ kind: "auth", message: "The API rejected the credentials" });
    expect(batchFailure(new Anthropic.BadRequestError(400, undefined, "bad", headers)).kind).toBe("invalid-request");
    expect(batchFailure(new Anthropic.RateLimitError(429, undefined, "slow", headers)).kind).toBe("errored");
    expect(batchFailure(new Anthropic.APIConnectionError({ message: "down" })).kind).toBe("errored");
    expect(batchFailure(new Error("sk-ant-secret in message")).message).not.toMatch(/sk-ant/);
  });
});

const verdict = { verdict: "approve", reasons: ["Supported"], edits: [] };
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

  it.each([[401, "auth"], [403, "auth"], [400, "invalid-request"], [404, "invalid-request"], [422, "invalid-request"], [429, "errored"], [500, "errored"], [503, "errored"]] as const)(
    "maps HTTP %i to %s without keeping the body", async (status, kind) => {
      const waits: number[] = [];
      const reviewer = responsesReviewer(cfg.reviewer, "sk-test-key", async () => respond(status, { error: { message: "secret detail sk-test-key" } }),
        { sleep: async (ms) => { waits.push(ms); } });
      const out = await reviewer.review(job);
      expect(out).toEqual({ id: "m001", ok: false, kind, message: `The reviewer returned HTTP ${status}`, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 } });
      // Only a retryable error waits before the lane's retry.
      expect(waits).toEqual(kind === "errored" ? [10_000] : []);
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

  it("reports a timeout, an unreachable service and a body that is not JSON", async () => {
    const timeout = responsesReviewer(cfg.reviewer, "k", async () => { throw new DOMException("timed out", "TimeoutError"); });
    expect(await timeout.review(job)).toMatchObject({ ok: false, kind: "timeout" });
    const down = responsesReviewer(cfg.reviewer, "k", async () => { throw new TypeError("fetch failed"); });
    expect(await down.review(job)).toMatchObject({ ok: false, kind: "errored", message: "The reviewer could not be reached" });
    const garbled = responsesReviewer(cfg.reviewer, "k", async () => respond(200, "<html>"));
    expect(await garbled.review(job)).toMatchObject({ ok: false, kind: "invalid" });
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
