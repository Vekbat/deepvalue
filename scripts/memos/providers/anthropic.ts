// =============================================================================
// MEMO LANE: DRAFTS THROUGH THE MESSAGE BATCHES API
// One batch per attempt, at half the list price. Each request is the in-app
// memo request (src/ai/memo.ts) with the same structured output and effort as
// the in-app writer (src/ai/writeMemo.ts). The Batches API does not take the
// server-side refusal fallback the in-app client uses, so a refusal here is
// reported and that memo stays as it is. Results arrive in any order and are
// matched by custom_id, never by position.
// =============================================================================

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { MemoSchema } from "../../../src/ai/memo";
import type { Drafter } from "../config";
import { NO_USAGE, type TokenUsage } from "../budget";
import type { DraftProvider, FailureKind, Job, Outcome } from "./types";

/** The schema as plain JSON: a batch request carries no parser. */
const MEMO_FORMAT = { type: "json_schema" as const, schema: zodOutputFormat(MemoSchema).schema };

export interface BatchClient {
  create(body: Anthropic.Messages.BatchCreateParams): Promise<Anthropic.Messages.MessageBatch>;
  retrieve(id: string): Promise<Anthropic.Messages.MessageBatch>;
  cancel(id: string): Promise<Anthropic.Messages.MessageBatch>;
  results(id: string): Promise<AsyncIterable<Anthropic.Messages.MessageBatchIndividualResponse>>;
}

/** The SDK's batch calls. The client reads ANTHROPIC_API_KEY from the environment of the one step that has it. */
export function sdkBatches(client: Anthropic = new Anthropic()): BatchClient {
  return {
    create: (body) => client.messages.batches.create(body),
    retrieve: (id) => client.messages.batches.retrieve(id),
    cancel: (id) => client.messages.batches.cancel(id),
    results: (id) => client.messages.batches.results(id),
  };
}

const usageOf = (message: Anthropic.Messages.Message): TokenUsage => ({
  inputTokens: message.usage.input_tokens,
  outputTokens: message.usage.output_tokens,
  cachedInputTokens: message.usage.cache_read_input_tokens ?? 0,
  cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
});

/** One batch result as an outcome. Every succeeded result is billed, so its usage is kept even when the answer is unusable. */
export function readResult(row: Anthropic.Messages.MessageBatchIndividualResponse, timedOut: boolean): Outcome {
  const id = row.custom_id;
  const fail = (kind: FailureKind, message: string, usage: TokenUsage = NO_USAGE): Outcome => ({ id, ok: false, kind, message, usage });
  const result = row.result;
  switch (result.type) {
    case "succeeded": {
      const message = result.message;
      const usage = usageOf(message);
      if (message.stop_reason === "refusal") return fail("refused", "The model declined to write this memo", usage);
      if (message.stop_reason === "max_tokens") return fail("truncated", "The draft was cut off at the output limit", usage);
      const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
      try {
        return { id, ok: true, value: JSON.parse(text), usage };
      } catch {
        return fail("invalid", "The draft was not JSON", usage);
      }
    }
    case "errored": {
      const type = result.error?.error?.type;
      return type === "invalid_request_error" ? fail("invalid-request", "The request was refused as invalid") : fail("errored", `The API returned an error (${type ?? "unknown"})`);
    }
    case "canceled": return fail(timedOut ? "timeout" : "canceled", timedOut ? "Not finished by the deadline" : "Canceled");
    case "expired": return fail("expired", "The batch expired before this request ran");
  }
}

export interface BatchOptions {
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** How long to wait for a cancelled batch to end before giving up on its results. */
  cancelGraceMs?: number;
}

export function batchDrafter(batches: BatchClient, drafter: Drafter, options: BatchOptions = {}): DraftProvider {
  const pollMs = options.pollMs ?? 60_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = options.now ?? (() => new Date());
  const grace = options.cancelGraceMs ?? 10 * 60_000;
  return {
    async draft(jobs: readonly Job[], deadline: Date): Promise<Outcome[]> {
      if (!jobs.length) return [];
      const batch = await batches.create({
        requests: jobs.map((job) => ({
          custom_id: job.id,
          params: {
            model: drafter.model,
            max_tokens: drafter.maxTokens,
            system: job.system,
            output_config: { effort: drafter.effort, format: MEMO_FORMAT },
            messages: [{ role: "user", content: job.user }],
          },
        })),
      });
      let status = batch;
      let timedOut = false;
      while (status.processing_status !== "ended") {
        if (now() >= deadline && !timedOut) {
          timedOut = true;
          status = await batches.cancel(batch.id);
          const stop = now().getTime() + grace;
          while (status.processing_status !== "ended" && now().getTime() < stop) {
            await sleep(Math.min(pollMs, 15_000));
            status = await batches.retrieve(batch.id);
          }
          break;
        }
        await sleep(pollMs);
        status = await batches.retrieve(batch.id);
      }
      const outcomes = new Map<string, Outcome>();
      if (status.processing_status === "ended") {
        for await (const row of await batches.results(batch.id)) {
          if (jobs.some((job) => job.id === row.custom_id)) outcomes.set(row.custom_id, readResult(row, timedOut));
        }
      }
      // A request with no result line, or a batch that never ended after cancelling, has no answer.
      return jobs.map((job) => outcomes.get(job.id) ?? { id: job.id, ok: false, kind: "timeout", message: "No result by the deadline", usage: NO_USAGE });
    },
  };
}

/** A failure to reach the API at all, as one kind for every job in the batch. Never includes the key or headers. */
export function batchFailure(error: unknown): { kind: FailureKind; message: string } {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return { kind: "auth", message: "The API rejected the credentials" };
  if (error instanceof Anthropic.BadRequestError) return { kind: "invalid-request", message: "The API refused the batch as invalid" };
  if (error instanceof Anthropic.RateLimitError) return { kind: "errored", message: "The API is rate limiting this key" };
  if (error instanceof Anthropic.APIConnectionError) return { kind: "errored", message: "The API could not be reached" };
  if (error instanceof Anthropic.APIError) return { kind: "errored", message: `The API returned an error (${error.status ?? "no status"})` };
  return { kind: "errored", message: "The batch could not be sent" };
}
