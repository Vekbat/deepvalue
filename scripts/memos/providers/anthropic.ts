// =============================================================================
// MEMO LANE: DRAFTS THROUGH THE MESSAGE BATCHES API
// One batch per attempt, at half the list price. Each request is the in-app
// memo request (src/ai/memo.ts) with the same structured output and effort as
// the in-app writer (src/ai/writeMemo.ts). The Batches API does not take the
// server-side refusal fallback the in-app client uses, so a refusal here is
// reported and that memo stays as it is. Results arrive in any order and are
// matched by custom_id, never by position. An answer from another model, or one
// the model did not finish, is never used.
// Billing: the API bills a succeeded request by the usage in its result, and
// not an errored, canceled or expired one. Anything else is unknown and the
// lane counts it at its ceiling: a succeeded result with missing or malformed
// usage, a request with no result line, and every request in a batch that
// never ended (results not read). The SDK's own retries are off, so a create
// that timed out is never sent again behind the lane's back.
// =============================================================================

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { MemoSchema } from "../../../src/ai/memo";
import type { Drafter } from "../config";
import { NO_USAGE } from "../budget";
import type { Billing, DraftProvider, FailureKind, Job, Outcome, Usage } from "./types";

/** The schema as plain JSON: a batch request carries no parser. */
const MEMO_FORMAT = { type: "json_schema" as const, schema: zodOutputFormat(MemoSchema).schema };

export interface BatchClient {
  create(body: Anthropic.Messages.BatchCreateParams): Promise<Anthropic.Messages.MessageBatch>;
  retrieve(id: string): Promise<Anthropic.Messages.MessageBatch>;
  cancel(id: string): Promise<Anthropic.Messages.MessageBatch>;
  results(id: string): Promise<AsyncIterable<Anthropic.Messages.MessageBatchIndividualResponse>>;
}

/**
 * The client the lane drafts with: ANTHROPIC_API_KEY from the environment of the one step that has it, and no
 * automatic retries (the SDK's default is two). A batch create the SDK retried after a timeout could leave two batches
 * running, one of them unbilled in the lane's accounts; the lane's polling retries its own reads instead.
 */
export const batchClient = (options: { apiKey?: string } = {}) => new Anthropic({ ...options, maxRetries: 0 });

/** The SDK's batch calls. */
export function sdkBatches(client: Anthropic = batchClient()): BatchClient {
  return {
    create: (body) => client.messages.batches.create(body),
    retrieve: (id) => client.messages.batches.retrieve(id),
    cancel: (id) => client.messages.batches.cancel(id),
    results: (id) => client.messages.batches.results(id),
  };
}

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const optional = (n: unknown) => n === null || n === undefined || count(n);

/**
 * A result's usage, or null when it is missing or malformed: then what the request was billed is unknown. An answer that
 * took no input, cached input included, or no output is malformed: the API counts some output even for an empty answer.
 */
export function usageOf(message: Anthropic.Messages.Message | undefined): Usage {
  const usage = message?.usage as Partial<Anthropic.Messages.Usage> | undefined;
  if (!usage || !count(usage.input_tokens) || !count(usage.output_tokens) ||
    !optional(usage.cache_read_input_tokens) || !optional(usage.cache_creation_input_tokens)) return null;
  const input = usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  if (Array.isArray(message?.content) && message.content.length && (!input || !usage.output_tokens)) return null;
  return { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens,
    cachedInputTokens: usage.cache_read_input_tokens ?? 0, cacheWriteTokens: usage.cache_creation_input_tokens ?? 0 };
}

/**
 * The words the API uses for an error or for why it stopped (the SDK's ErrorType and StopReason). Only these are ever
 * repeated: anything else it sends is text from outside, and is recorded as "other".
 */
const KNOWN = new Set(["invalid_request_error", "authentication_error", "billing_error", "permission_error", "not_found_error", "rate_limit_error", "timeout_error", "api_error", "overloaded_error",
  "end_turn", "max_tokens", "stop_sequence", "tool_use", "pause_turn", "refusal", "model_context_window_exceeded"]);
const known = (word: unknown) => (word === undefined || word === null ? "no reason given" : typeof word === "string" && KNOWN.has(word) ? word : "other");

/**
 * One batch result as an outcome. A succeeded result is billed, so its usage is kept even when the answer is unusable;
 * an errored, canceled or expired one is not billed (the Batches documentation says so for each), unless it carries a
 * usage record all the same: then it contradicts itself, and what it was billed is unknown. An answer is used
 * only if it came from the model asked for and the model finished it: any stop reason but "end_turn" is an answer
 * that was cut off, declined or never completed, whatever its text parses to.
 */
export function readResult(row: Anthropic.Messages.MessageBatchIndividualResponse, timedOut: boolean, model: string): Outcome {
  const id = row.custom_id;
  const fail = (kind: FailureKind, message: string, usage: Usage = NO_USAGE): Outcome => ({ id, ok: false, kind, message, usage });
  const result = row.result as Anthropic.Messages.MessageBatchResult | undefined;
  // Wherever it stands, and whether or not it can be read.
  if (result?.type !== "succeeded" && /"usage":(?!null)/.test(JSON.stringify(row))) return fail("errored", "A result that says the request did not run reports usage for it", null);
  switch (result?.type) {
    case "succeeded": {
      const message = result.message;
      const usage = usageOf(message);
      // Billed at another model's prices, or not at all: never used, and its cost counts at the ceiling.
      if (!fromModel(message?.model, model)) return fail("mismatch", `The answer did not come from ${model}`, null);
      if (message.stop_reason === "refusal") return fail("refused", "The model declined to write this memo", usage);
      if (message.stop_reason === "max_tokens") return fail("truncated", "The draft was cut off at the output limit", usage);
      if (message.stop_reason === "model_context_window_exceeded") return fail("truncated", "The draft was cut off at the model's context window", usage);
      // Sonnet 5.6 can stop because its answer never matched the schema (the SDK's types do not list this reason yet).
      if ((message.stop_reason as string) === "schema_enforcement_failed") return fail("invalid", "The draft did not match the form asked for", usage);
      if (message.stop_reason !== "end_turn") return fail("invalid", `The draft was not finished (${known(message.stop_reason)})`, usage);
      const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
      try {
        return { id, ok: true, value: JSON.parse(text), usage };
      } catch {
        return fail("invalid", "The draft was not JSON", usage);
      }
    }
    case "errored": {
      const type = result.error?.error?.type;
      return type === "invalid_request_error" ? fail("invalid-request", "The request was refused as invalid") : fail("errored", `The API returned an error (${known(type)})`);
    }
    case "canceled": return fail(timedOut ? "timeout" : "canceled", timedOut ? "Not finished by the deadline" : "Canceled");
    case "expired": return fail("expired", "The batch expired before this request ran");
    default: return fail("errored", "A result of a kind the lane does not know", null);
  }
}

export interface BatchOptions {
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** How long to wait for a cancelled batch to end before giving up on its results. */
  cancelGraceMs?: number;
}

/** A Message Batches id. */
export const MESSAGE_BATCH_ID = /^msgbatch_[A-Za-z0-9]{1,120}$/;
/** Whether an answer came from the model asked: the model itself or one of its dated snapshots, never a longer name. */
export const fromModel = (got: unknown, model: string) => typeof got === "string" && (got === model || (got.startsWith(model + "-") && /^\d{8}$/.test(got.slice(model.length + 1))));

/** The Messages request for one draft: what a batch entry carries. */
export const draftParams = (drafter: Pick<Drafter, "model" | "maxTokens" | "effort">, job: Job) => ({
  model: drafter.model,
  max_tokens: drafter.maxTokens,
  system: job.system,
  output_config: { effort: drafter.effort, format: job.form ? { type: "json_schema" as const, schema: job.form.schema as Record<string, unknown> } : MEMO_FORMAT },
  messages: [{ role: "user" as const, content: job.user }],
});

export function batchDrafter(batches: BatchClient, drafter: Drafter, options: BatchOptions = {}): DraftProvider {
  return {
    draft: (jobs: readonly Job[], deadline: Date) => runBatch(batches, jobs.map((job) => ({ custom_id: job.id, params: draftParams(drafter, job) })), drafter.model, deadline, options, "drafting"),
  };
}

/**
 * One batch of requests, polled until it ends or the deadline: then it is cancelled, and given `cancelGraceMs` to end.
 * Resolves with one outcome per request, matched by custom_id, in any order. Nothing is sent once the deadline has
 * passed. Throws only when the batch could not be created (batchFailure classifies that error). What comes back must be
 * this batch's, as the reviewer's batches are checked (openai.ts, readBatchRows): the batch keeps its id; a result for a
 * request it did not send means none of the results are its own; and a request with two results has neither. Each of
 * those leaves the requests it touches with no answer, at their ceilings.
 */
export async function runBatch(batches: BatchClient, requests: readonly Anthropic.Messages.BatchCreateParams.Request[], model: string, deadline: Date,
  options: BatchOptions = {}, purpose = "batch"): Promise<Outcome[]> {
  const pollMs = options.pollMs ?? 60_000;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const now = options.now ?? (() => new Date());
  const grace = options.cancelGraceMs ?? 10 * 60_000;
  const jobs = requests.map((request) => ({ id: request.custom_id }));
  if (!jobs.length) return [];
  // Nothing is sent once the deadline has passed: it would be cancelled at once and could still be billed.
  if (now() >= deadline) return jobs.map((job) => ({ id: job.id, ok: false, kind: "timeout", message: `Not sent: the ${purpose} deadline had passed`, usage: NO_USAGE }));
  const mismatch = (message: string): Outcome[] => jobs.map((job) => ({ id: job.id, ok: false, kind: "mismatch", message, usage: null }));
  const batch = await batches.create({ requests: [...requests] });
  // A batch whose id is not one may still have been created and run: every request's billing is unknown.
  if (typeof batch?.id !== "string" || !MESSAGE_BATCH_ID.test(batch.id)) return mismatch("The API's answer to the batch is not a Message Batches id");
  // From here the batch exists: a failed read is retried at the next poll, never treated as nothing sent.
  let ended = batch.processing_status === "ended";
  let timedOut = false;
  let giveUpAt = Infinity;
  let foreign: string | null = null;
  while (!ended) {
    if (!timedOut && now() >= deadline) {
      timedOut = true;
      giveUpAt = now().getTime() + grace;
      try {
        ended = (await batches.cancel(batch.id)).processing_status === "ended";
      } catch {
        // Cancelling is asked again only by the batch's own end or expiry; its requests stay unknown until read.
      }
      if (ended) break;
    }
    if (timedOut && now().getTime() >= giveUpAt) break;
    await sleep(timedOut ? Math.min(pollMs, 15_000) : pollMs);
    try {
      const seen = await batches.retrieve(batch.id);
      if (seen?.id !== batch.id) { foreign = "Polling the batch returned another batch"; break; }
      ended = seen.processing_status === "ended";
    } catch {
      // A poll that failed is tried again at the next interval.
    }
  }
  if (foreign) return mismatch(foreign);
  const ids = new Set(jobs.map((job) => job.id));
  const outcomes = new Map<string, Outcome>();
  const twice = new Set<string>();
  if (ended) {
    try {
      for await (const row of await batches.results(batch.id)) {
        if (!ids.has(row.custom_id)) { foreign ??= "A result names a request this batch did not send"; continue; }
        if (outcomes.has(row.custom_id)) { twice.add(row.custom_id); continue; }
        outcomes.set(row.custom_id, readResult(row, timedOut, model));
      }
    } catch {
      // The rows not read stay unknown.
    }
  }
  if (foreign) return mismatch(foreign);
  for (const id of twice) outcomes.set(id, { id, ok: false, kind: "mismatch", message: "Two results for this request", usage: null });
  // No result line, or a batch that never ended: the request may have run, so its billing is unknown.
  return jobs.map((job) => outcomes.get(job.id) ?? { id: job.id, ok: false, kind: "timeout",
    message: ended ? "No result was read for this request" : "The batch had not ended when the lane stopped waiting", usage: null });
}

/**
 * A batch that could not be created, as one kind for every job in it, and whether it may exist anyway. An HTTP 4xx
 * answer means the API refused it; a timeout, a dropped connection or a server error may have left a batch running,
 * so its requests are counted at their ceilings. Never includes the key or headers.
 */
export function batchFailure(error: unknown): { kind: FailureKind; message: string; billing: Billing } {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return { kind: "auth", message: "The API rejected the credentials", billing: "none" };
  if (error instanceof Anthropic.BadRequestError || error instanceof Anthropic.UnprocessableEntityError || error instanceof Anthropic.NotFoundError) {
    return { kind: "invalid-request", message: "The API refused the batch as invalid", billing: "none" };
  }
  if (error instanceof Anthropic.RateLimitError) return { kind: "errored", message: "The API is rate limiting this key", billing: "none" };
  if (error instanceof Anthropic.APIConnectionError) return { kind: "errored", message: "The API could not be reached, or did not answer in time", billing: "unknown" };
  if (error instanceof Anthropic.APIError && typeof error.status === "number" && error.status >= 400 && error.status < 500) {
    return { kind: "errored", message: `The API refused the batch (${error.status})`, billing: "none" };
  }
  if (error instanceof Anthropic.APIError) return { kind: "errored", message: `The API returned an error (${error.status ?? "no status"})`, billing: "unknown" };
  return { kind: "errored", message: "The batch could not be sent", billing: "unknown" };
}
