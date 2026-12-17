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
// result line; an expired, cancelled or errored request is not billed; a
// request with no result line once the batch has ended is unknown.
// =============================================================================

import type { Reviewer } from "../config";
import { NO_USAGE } from "../budget";
import { VERDICT_JSON_SCHEMA } from "../review";
import type { Billing, FailureKind, Job, Outcome, ReviewProvider, Usage } from "./types";

const API = "https://api.openai.com/v1";
const ENDPOINT = `${API}/responses`;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface ResponseUsage {
  input_tokens?: unknown; output_tokens?: unknown;
  input_tokens_details?: { cached_tokens?: unknown; cache_write_tokens?: unknown } | null;
  output_tokens_details?: { reasoning_tokens?: unknown } | null;
}

export interface ResponseBody {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  error?: { code?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
  usage?: ResponseUsage | null;
}

const count = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const optional = (n: unknown) => n === null || n === undefined || count(n);

/**
 * The response's usage, or null when it is missing or malformed. OpenAI counts cached input inside `input_tokens`:
 * it is priced at the cached rate and the rest at the input rate. Cache writes, if any are reported, are priced at
 * the write rate on top of their input price (an overcount, never an undercount). Reasoning is inside `output_tokens`.
 */
export function usageOf(body: ResponseBody): Usage {
  const usage = body.usage;
  if (!usage || !count(usage.input_tokens) || !count(usage.output_tokens)) return null;
  const cached = usage.input_tokens_details?.cached_tokens, writes = usage.input_tokens_details?.cache_write_tokens;
  const reasoning = usage.output_tokens_details?.reasoning_tokens;
  if (!optional(cached) || !optional(writes) || !optional(reasoning)) return null;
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
    return reason === "content_filter" ? fail("refused", "The reviewer declined") : fail("truncated", `The review was incomplete (${reason ?? "no reason given"})`);
  }
  if (body.status !== "completed") return fail("errored", `The review ended with status ${body.status ?? "none"}`);
  const content = (body.output ?? []).filter((item) => item.type === "message").flatMap((item) => item.content ?? []);
  if (content.some((part) => part.type === "refusal")) return fail("refused", "The reviewer declined");
  const text = content.filter((part) => part.type === "output_text").map((part) => part.text ?? "").join("");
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
    text: { format: { type: "json_schema", name: "memo_review", strict: true, schema: VERDICT_JSON_SCHEMA } },
  };
}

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
      return readResponse(job.id, body);
    },
  };
}

// --- Batch: one file of requests, one batch, results read once it has ended ----------------------------------------

/** A batch as the Batch API reports it: only what the lane reads. */
export interface OpenAIBatch {
  id: string;
  status: string;
  output_file_id?: string | null;
  error_file_id?: string | null;
  request_counts?: { total?: number; completed?: number; failed?: number } | null;
}

/** Statuses after which a batch runs nothing more and its files are final. */
export const BATCH_ENDED: ReadonlySet<string> = new Set(["completed", "expired", "cancelled", "failed"]);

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

/** One request line of a review batch. */
export const batchLine = (reviewer: Reviewer, job: Job) => JSON.stringify({ custom_id: job.id, method: "POST", url: "/v1/responses", body: responsesBody(reviewer, job) });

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
    return body;
  };
  return {
    async upload(jsonl) {
      const form = new FormData();
      form.append("purpose", "batch");
      form.append("file", new Blob([jsonl], { type: "application/jsonl" }), "memo-reviews.jsonl");
      const body = (await (await call("/files", { method: "POST", body: form })).json().catch(() => null)) as { id?: unknown } | null;
      if (typeof body?.id !== "string") throw new OpenAIError(0);
      return { id: body.id };
    },
    create: (inputFile, metadata) => json("/batches", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input_file_id: inputFile, endpoint: "/v1/responses", completion_window: "24h", metadata }) }),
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

/**
 * The result lines of an ended batch (its output and error files) as outcomes, by request id. Lines arrive in any
 * order and are matched by custom_id; a line for a request not sent, a second line for one, and a line that cannot
 * be read are ignored. A request with no line here is not in the map: the caller counts it as unknown.
 */
export function readBatchRows(files: readonly string[], ids: ReadonlySet<string>): Map<string, Outcome> {
  const outcomes = new Map<string, Outcome>();
  for (const text of files) {
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let row: BatchRow;
      try { row = JSON.parse(line) as BatchRow; } catch { continue; }
      const id = typeof row?.custom_id === "string" ? row.custom_id : null;
      if (!id || !ids.has(id) || outcomes.has(id)) continue;
      const response = row.response;
      if (response && typeof response === "object" && typeof response.status_code === "number") {
        const body = (response.body && typeof response.body === "object" ? response.body : {}) as ResponseBody;
        if (response.status_code === 200) { outcomes.set(id, readResponse(id, body)); continue; }
        // A request the API answered with an error: billed only by any usage it reports.
        outcomes.set(id, { id, ok: false, kind: statusKind(response.status_code), message: `The reviewer returned HTTP ${response.status_code}`, usage: usageOf(body) ?? NO_USAGE });
        continue;
      }
      const code = typeof row.error?.code === "string" ? row.error.code : "";
      // Expired, cancelled and errored requests are not billed.
      outcomes.set(id, code === "batch_expired" ? { id, ok: false, kind: "expired", message: "The batch expired before this review ran", usage: NO_USAGE }
        : code === "batch_cancelled" ? { id, ok: false, kind: "canceled", message: "The batch was cancelled before this review ran", usage: NO_USAGE }
        : { id, ok: false, kind: "errored", message: `The review was not run (${code || "no code given"})`, usage: NO_USAGE });
    }
  }
  return outcomes;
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
