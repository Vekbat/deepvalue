// =============================================================================
// MEMO LANE: THE REVIEWER, THROUGH OPENAI (BATCH API OR RESPONSES)
// One review is one Responses request: the model and its reasoning effort from
// the lane's settings, the verdict schema in strict structured-output mode,
// nothing stored on the provider's side, and prompt caching in explicit mode
// with no breakpoints, so no request pays for a cache write (each prompt is
// unique to its memo). The same body goes either in a batch (the default, half
// price) or as one synchronous request (the fallback).
// The key is read once, from the environment of the step that has it, and is
// never logged or put in an error message. No SDK and no automatic retry: the
// lane decides about a second attempt and pays for it from the allowance.
// Billing, synchronous: the usage in a readable response; a refusal with an
// HTTP 4xx status was not billed; anything else (a timeout, a dropped
// connection, a server error, a body that cannot be read, usage missing or
// malformed) is unknown, and the lane counts it at its ceiling.
// Billing, batch: a request that completed is billed by the usage in its
// result line; an expired or cancelled request, and one the API refused with
// an HTTP 4xx status, is not billed; any other error, a line with no response
// or error, a second line for one request, and a request with no result line
// once the batch has ended are unknown.
// A batch or a line that is not the lane's (another batch id, input file,
// endpoint, run, attempt or month; a request id this run did not send; a
// response from another model, or run at another reasoning effort than its
// request asked for) is a mismatch: every request it touches counts at its
// ceiling and has no verdict. A response whose output cannot be read (not a
// list of items, or an item or part that is not an object) has no verdict
// either, and counts at its ceiling.
// =============================================================================

import type { Effort, Reviewer } from "../config";
import { NO_USAGE } from "../budget";
import { VERDICT_JSON_SCHEMA } from "../review";
import type { Billing, FailureKind, Job, Outcome, ReviewProvider, Usage } from "./types";

const API = "https://api.openai.com/v1";
const ENDPOINT = `${API}/responses`;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface ResponseUsage {
  input_tokens?: unknown; output_tokens?: unknown; total_tokens?: unknown;
  input_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null;
  output_tokens_details?: { reasoning_tokens?: unknown } | null;
}

export interface ResponseBody {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  error?: { code?: string } | null;
  /** A list of items, each a message with a list of parts; read as untrusted (`messageParts`). */
  output?: unknown;
  /** The reasoning settings the response ran with, as the API reports them. */
  reasoning?: { effort?: unknown } | null;
  usage?: ResponseUsage | null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The parts of a response's messages, or null when its output cannot be read: not a list of items, or an item, a
 * message's content or a part that is not what the API returns. No output at all is no parts.
 */
function messageParts(output: unknown): { type?: unknown; text?: unknown }[] | null {
  if (output === undefined || output === null) return [];
  if (!Array.isArray(output)) return null;
  const parts: { type?: unknown; text?: unknown }[] = [];
  for (const item of output) {
    if (!isObject(item)) return null;
    if (item.type !== "message" || item.content === undefined || item.content === null) continue;
    if (!Array.isArray(item.content)) return null;
    for (const part of item.content) {
      if (!isObject(part)) return null;
      parts.push(part);
    }
  }
  return parts;
}

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const optional = (n: unknown) => n === null || n === undefined || count(n);

/**
 * The response's usage, or null when it is missing or malformed. OpenAI counts cached input inside `input_tokens`:
 * it is priced at the cached rate and the rest at the input rate. Cache writes, if any are reported, are priced at
 * the write rate on top of their input price (an overcount, never an undercount). Reasoning is inside `output_tokens`.
 * A total that is not input plus output, or an answer that took no input or no output, is malformed too.
 */
export function usageOf(body: ResponseBody): Usage {
  const usage = body.usage;
  if (!usage || !count(usage.input_tokens) || !count(usage.output_tokens)) return null;
  const cached = usage.input_tokens_details?.cached_tokens, writes = usage.input_tokens_details?.cache_write_tokens;
  const reasoning = usage.output_tokens_details?.reasoning_tokens;
  if (!optional(cached) || !optional(writes) || !optional(reasoning)) return null;
  const total = usage.total_tokens;
  if (total !== undefined && total !== null && total !== usage.input_tokens + usage.output_tokens) return null;
  if (Array.isArray(body.output) && body.output.length && (!usage.input_tokens || !usage.output_tokens)) return null;
  const read = (cached as number | null | undefined) ?? 0;
  if (read > usage.input_tokens || ((reasoning as number | null | undefined) ?? 0) > usage.output_tokens) return null;
  return { inputTokens: usage.input_tokens - read, outputTokens: usage.output_tokens, cachedInputTokens: read,
    cacheWriteTokens: (writes as number | null | undefined) ?? 0, ...(count(reasoning) ? { reasoningTokens: reasoning } : {}) };
}

/** A response body as an outcome. */
export function readResponse(id: string, body: ResponseBody): Outcome {
  const usage = usageOf(body);
  const fail = (kind: FailureKind, message: string): Outcome => ({ id, ok: false, kind, message, usage });
  if (body.status === "incomplete") {
    const reason = body.incomplete_details?.reason;
    return reason === "content_filter" ? fail("refused", "The reviewer declined") : fail("truncated", `The review was incomplete (${known(reason, "no reason given")})`);
  }
  if (body.status !== "completed") return fail("errored", `The review ended with status ${known(body.status, "none")}`);
  // A finished answer gives no reason for being incomplete (null). One that does was cut off, whatever its status says.
  if (body.incomplete_details !== undefined && body.incomplete_details !== null) return fail("truncated", `The review was incomplete (${known(body.incomplete_details.reason, "no reason given")})`);
  // Each message says how it ended too: one that was not completed is a cut-off answer, whatever its text parses to.
  if (Array.isArray(body.output) && body.output.some((item) => isObject(item) && item.type === "message" && typeof item.status === "string" && item.status !== "completed")) {
    return fail("truncated", "The review was incomplete (a message was not finished)");
  }
  const content = messageParts(body.output);
  // Malformed output is not a response the lane can read, so its usage is not trusted either: counted at the ceiling.
  if (!content) return { id, ok: false, kind: "invalid", message: "The review's output could not be read", usage: null };
  if (content.some((part) => part.type === "refusal")) return fail("refused", "The reviewer declined");
  const text = content.filter((part) => part.type === "output_text").map((part) => typeof part.text === "string" ? part.text : "").join("");
  try {
    return { id, ok: true, value: JSON.parse(text), usage };
  } catch {
    return fail("invalid", "The review was not JSON");
  }
}

/** The Responses request for one review: the same in a batch line and in a synchronous call. */
export function responsesBody(reviewer: Reviewer, job: Job) {
  return {
    model: reviewer.model,
    instructions: job.system,
    input: job.user,
    reasoning: { effort: reviewer.effort },
    max_output_tokens: reviewer.maxOutputTokens,
    store: false,
    // Explicit mode with no breakpoints: no prompt caching and no cache writes (each prompt is unique to its memo).
    prompt_cache_options: { mode: "explicit" },
    text: { format: { type: "json_schema", name: job.form?.name ?? "memo_review", strict: true, schema: job.form?.schema ?? VERDICT_JSON_SCHEMA } },
  };
}

/**
 * The words the API uses for an error, a status or an unfinished answer (its reference, ResponseErrorCode, Response and
 * Batch, and the Batch guide's two codes). Only these are ever repeated: anything else it sends is text from outside,
 * and is recorded as "other".
 */
const KNOWN = new Set(["server_error", "rate_limit_exceeded", "invalid_prompt", "data_residency_mismatch", "bio_policy", "misalignment_policy_violation", "vector_store_timeout", "invalid_image",
  "invalid_image_format", "invalid_base64_image", "invalid_image_url", "image_too_large", "image_too_small", "image_parse_error", "image_content_policy_violation", "invalid_image_mode",
  "image_file_too_large", "unsupported_image_media_type", "empty_image_file", "failed_to_download_image", "image_file_not_found", "batch_expired", "batch_cancelled",
  "completed", "failed", "in_progress", "cancelled", "queued", "incomplete", "validating", "finalizing", "expired", "cancelling",
  "max_output_tokens", "max_messages", "content_filter", "steered"]);
const known = (word: unknown, none: string) => (word === undefined || word === null || word === "" ? none : typeof word === "string" && KNOWN.has(word) ? word : "other");

const statusKind = (status: number): FailureKind => status === 401 || status === 403 ? "auth"
  : status === 400 || status === 404 || status === 422 ? "invalid-request" : "errored";

// --- Synchronous: one Responses request per review ----------------------------------------------------------------

export interface ReviewerOptions {
  /** How the adapter waits before handing back a rate limit or server error, so the lane's one retry can succeed. */
  sleep?: (ms: number) => Promise<void>;
}

export function responsesReviewer(reviewer: Reviewer, apiKey: string, fetchImpl: Fetch = fetch, options: ReviewerOptions = {}): ReviewProvider {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  return {
    async review(job: Job): Promise<Outcome> {
      let response: Response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify(responsesBody(reviewer, job)),
          signal: AbortSignal.timeout(reviewer.timeoutMs),
        });
      } catch (error) {
        // The request may have reached the service and run: what it was billed is unknown.
        const timeout = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
        return { id: job.id, ok: false, kind: timeout ? "timeout" : "errored", message: timeout ? "The review timed out" : "The reviewer could not be reached", usage: null };
      }
      if (!response.ok) {
        // Nothing from a failed request's body is kept. A 4xx refusal was not billed; a server error may have run.
        await response.body?.cancel().catch(() => undefined);
        const refused = response.status >= 400 && response.status < 500;
        const kind = statusKind(response.status);
        if (kind === "errored") {
          // Rate limited or a server error: wait as asked, at most a minute, before the lane retries.
          const after = Number(response.headers.get("retry-after"));
          await sleep(Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 10_000, 60_000));
        }
        return { id: job.id, ok: false, kind, message: `The reviewer returned HTTP ${response.status}`, usage: refused ? NO_USAGE : null };
      }
      let body: ResponseBody;
      try {
        body = (await response.json()) as ResponseBody;
        if (!body || typeof body !== "object") throw new Error("not an object");
      } catch {
        return { id: job.id, ok: false, kind: "invalid", message: "The reviewer's response was not JSON", usage: null };
      }
      if (!fromModel(body, reviewer.model)) return unknown(job.id, "mismatch", `The review did not come from ${reviewer.model}`);
      if (!atEffort(body, reviewer.effort)) return unknown(job.id, "mismatch", `The review did not run at ${reviewer.effort} effort`);
      return readResponse(job.id, body);
    },
  };
}

// --- Batch: one file of requests, one batch, results read once it has ended ----------------------------------------

/** A batch as the Batch API reports it: only what the lane reads. */
export interface OpenAIBatch {
  id: string;
  status: string;
  input_file_id?: string | null;
  endpoint?: string | null;
  metadata?: Record<string, string> | null;
  output_file_id?: string | null;
  error_file_id?: string | null;
  request_counts?: { total?: number; completed?: number; failed?: number } | null;
  /** What the whole batch used. OpenAI fills it in for batches created after Sept 7, 2025, with zeros where nothing ran. */
  usage?: Record<string, unknown> | null;
}

/** Statuses after which a batch runs nothing more and its files are final. */
export const BATCH_ENDED: ReadonlySet<string> = new Set(["completed", "expired", "cancelled", "failed"]);

/** A batch id as OpenAI writes it. */
export const BATCH_ID = /^batch_[A-Za-z0-9]{1,120}$/;
/** A file id as OpenAI writes it. */
const FILE_ID = /^file-[A-Za-z0-9_-]{1,120}$/;
/** The endpoint every review request in a batch goes to. */
export const BATCH_ENDPOINT = "/v1/responses";

/** What identifies the batch a run sent: its id once known, the file it uploaded, and the run, attempt and month it is for. */
export interface SentBatch { batch: string | null; inputFile: string | null; run: string; attempt: string; month: string }

/**
 * Why a batch OpenAI returned is not the one the run sent, or null: its id (when the run knows it), input file,
 * endpoint and the run, attempt and month the run put in its metadata must all match.
 */
export function batchMismatch(found: OpenAIBatch, sent: SentBatch): string | null {
  if (!BATCH_ID.test(found.id)) return "its id is not a batch id";
  if (sent.batch !== null && found.id !== sent.batch) return "its id is another batch's";
  if (!sent.inputFile || found.input_file_id !== sent.inputFile) return "its input file is not the one this run uploaded";
  if (found.endpoint !== BATCH_ENDPOINT) return `its endpoint is not ${BATCH_ENDPOINT}`;
  const meta = found.metadata ?? {};
  if (meta.run !== sent.run || meta.attempt !== sent.attempt || meta.month !== sent.month) return "its run, attempt or month is not this run's";
  return null;
}

/** Whether a response came from the configured model: the model itself or one of its dated snapshots, never a longer name ("...-mini"). */
export const fromModel = (body: ResponseBody, model: string) => typeof body.model === "string" &&
  (body.model === model || (body.model.startsWith(model + "-") && /^\d{4}-\d{2}-\d{2}$/.test(body.model.slice(model.length + 1))));
/**
 * Whether a response says it ran at the reasoning effort its request asked for. The effort is part of each request's
 * digest, so a verdict from another effort, or from one the response does not say, is never used.
 */
export const atEffort = (body: ResponseBody, effort: Effort) => isObject(body.reasoning) && body.reasoning.effort === effort;

export interface ReviewBatchClient {
  /** Uploads the requests, one JSON object per line, as a file for a batch. */
  upload(jsonl: string): Promise<{ id: string }>;
  /** Creates a batch of Responses requests from an uploaded file, to finish within 24 hours. */
  create(inputFile: string, metadata: Record<string, string>): Promise<OpenAIBatch>;
  retrieve(id: string): Promise<OpenAIBatch>;
  cancel(id: string): Promise<OpenAIBatch>;
  /** A file's text: the output or error file of an ended batch. */
  content(fileId: string): Promise<string>;
}

/** An OpenAI API call that failed, by HTTP status (0: no answer, or none in time). Never the body, key or headers. */
export class OpenAIError extends Error {
  constructor(readonly status: number) { super(status ? `OpenAI returned HTTP ${status}` : "OpenAI could not be reached, or did not answer in time"); }
}

/** One request line of a review batch: `job.id` is the request's custom_id. */
export const batchLine = (reviewer: Reviewer, job: Job) => JSON.stringify({ custom_id: job.id, method: "POST", url: BATCH_ENDPOINT, body: responsesBody(reviewer, job) });

/** The Batch API through `fetch`: one HTTP request per call, never retried here. */
export function fetchBatches(apiKey: string, fetchImpl: Fetch = fetch, timeoutMs = 120_000): ReviewBatchClient {
  const call = async (path: string, init: RequestInit = {}): Promise<Response> => {
    let response: Response;
    try {
      response = await fetchImpl(`${API}${path}`, { ...init, headers: { Authorization: `Bearer ${apiKey}`, ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new OpenAIError(0);
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new OpenAIError(response.status);
    }
    return response;
  };
  const json = async (path: string, init?: RequestInit): Promise<OpenAIBatch> => {
    const body = (await (await call(path, init)).json().catch(() => null)) as OpenAIBatch | null;
    if (!body || typeof body.id !== "string" || typeof body.status !== "string") throw new OpenAIError(0);
    return { ...body, status: known(body.status, "other") };
  };
  return {
    async upload(jsonl) {
      const form = new FormData();
      form.append("purpose", "batch");
      form.append("file", new Blob([jsonl], { type: "application/jsonl" }), "memo-reviews.jsonl");
      const body = (await (await call("/files", { method: "POST", body: form })).json().catch(() => null)) as { id?: unknown } | null;
      // Saved, and sent on in the next call: only an id in OpenAI's own form.
      if (typeof body?.id !== "string" || !FILE_ID.test(body.id)) throw new OpenAIError(0);
      return { id: body.id };
    },
    create: (inputFile, metadata) => json("/batches", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input_file_id: inputFile, endpoint: BATCH_ENDPOINT, completion_window: "24h", metadata }) }),
    retrieve: (id) => json(`/batches/${encodeURIComponent(id)}`),
    cancel: (id) => json(`/batches/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
    content: async (fileId) => (await call(`/files/${encodeURIComponent(fileId)}/content`)).text(),
  };
}

interface BatchRow {
  custom_id?: unknown;
  response?: { status_code?: unknown; body?: unknown } | null;
  error?: { code?: unknown; message?: unknown } | null;
}

/** An ended batch's result lines read: an outcome per request id, and why the lines are not this batch's, if they are not. */
export interface BatchRows { outcomes: Map<string, Outcome>; mismatch: string | null }

const unknown = (id: string, kind: FailureKind, message: string): Outcome => ({ id, ok: false, kind, message, usage: null });

/**
 * The result lines of an ended batch (its output and error files) as outcomes, by request id (the custom_id), each
 * request sent at the effort `sent` gives for it. Lines arrive in any order and are matched by custom_id. A line that
 * cannot be read as JSON is skipped: its request then has no line. A request with no line is not in the map, and the
 * caller counts it as unknown. A second line for a request makes it unknown, with no verdict, whatever either says.
 * A line for a request this run did not send means the files are not this batch's (`mismatch`): the caller then
 * trusts none of them. A line for one of this run's requests that is malformed in any other way fails that request
 * alone, at its ceiling: it never stops the rest from being read.
 */
export function readBatchRows(files: readonly string[], sent: ReadonlyMap<string, Effort>, model: string): BatchRows {
  const outcomes = new Map<string, Outcome>();
  const twice = new Set<string>();
  let mismatch: string | null = null;
  for (const text of files) {
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let row: BatchRow;
      try { row = JSON.parse(line) as BatchRow; } catch { continue; }
      if (!row || typeof row !== "object") continue;
      const id = typeof row.custom_id === "string" ? row.custom_id : null;
      if (!id) continue;
      const effort = sent.get(id);
      if (!effort) { mismatch ??= "a result line names a request this run did not send"; continue; }
      if (outcomes.has(id)) { twice.add(id); continue; }
      let outcome: Outcome;
      try { outcome = readRow(id, row, model, effort); } catch { outcome = unknown(id, "invalid", "The review's result line could not be read"); }
      outcomes.set(id, outcome);
    }
  }
  for (const id of twice) outcomes.set(id, unknown(id, "mismatch", "Two result lines for this review"));
  return { outcomes, mismatch };
}

/** One result line as an outcome: a response must come from the model, at the effort its request was sent at. */
function readRow(id: string, row: BatchRow, model: string, effort: Effort): Outcome {
  const response = row.response;
  // Nothing, for a request known not to have run. A usage record that is there and cannot be read says that it did.
  const unbilled = isObject(response) && isObject(response.body) && response.body.usage !== undefined && response.body.usage !== null ? null : NO_USAGE;
  if (isObject(response) && typeof response.status_code === "number") {
    const body = (isObject(response.body) ? response.body : {}) as ResponseBody;
    if (response.status_code === 200) {
      if (!fromModel(body, model)) return unknown(id, "mismatch", `The review did not come from ${model}`);
      if (!atEffort(body, effort)) return unknown(id, "mismatch", `The review did not run at ${effort} effort`);
      return readResponse(id, body);
    }
    // A request the API refused (HTTP 4xx) was not billed unless it reports usage, readable or not; any other answer may have run.
    const refused = response.status_code >= 400 && response.status_code < 500;
    return { id, ok: false, kind: statusKind(response.status_code), message: `The reviewer returned HTTP ${response.status_code}`, usage: usageOf(body) ?? (refused ? unbilled : null) };
  }
  const code = isObject(row.error) && typeof row.error.code === "string" ? row.error.code : "";
  // Only an expired or cancelled request is known not to have run; any other error, or none given, is unknown.
  if (code === "batch_expired") return { id, ok: false, kind: "expired", message: "The batch expired before this review ran", usage: unbilled };
  if (code === "batch_cancelled") return { id, ok: false, kind: "canceled", message: "The batch was cancelled before this review ran", usage: unbilled };
  return unknown(id, "errored", `The review was not run (${known(code, "no response and no error code given")})`);
}

/**
 * A batch that could not be created, and whether it may exist anyway. A file that failed to upload leaves no batch;
 * an HTTP 4xx answer to the create means the API refused it; a timeout, a dropped connection or a server error may
 * have left a batch running whose id the lane never learned, so its requests are counted at their ceilings.
 */
export function batchCreateFailure(error: unknown, stage: "upload" | "create"): { kind: FailureKind; message: string; billing: Billing } {
  const status = error instanceof OpenAIError ? error.status : 0;
  if (stage === "upload") return { kind: status ? statusKind(status) : "errored", message: "The review batch's file could not be uploaded", billing: "none" };
  if (status >= 400 && status < 500) return { kind: statusKind(status), message: `OpenAI refused the review batch (HTTP ${status})`, billing: "none" };
  return { kind: "errored", message: status ? `OpenAI returned HTTP ${status} creating the review batch` : "The review batch could not be confirmed as created", billing: "unknown" };
}
