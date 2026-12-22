// What the lane needs from a drafting service and a reviewing service. The lane
// (scripts/memos/lane.ts) is written against these, so tests drive it with mocks
// and no key, and a provider can change without touching the checks.

import type { TokenUsage } from "../budget";

export type FailureKind =
  | "refused" | "truncated" | "invalid" | "errored" | "invalid-request" | "auth"
  | "expired" | "canceled" | "timeout"
  /** What came back is not an answer to what was sent: another batch, request, model or a second answer. Never retried. */
  | "mismatch";

/**
 * Worth one more attempt: the request itself was not at fault and the answer was not a refusal. A draft whose billing is
 * unknown is still never asked for again: the first request may be running.
 */
export const RETRYABLE: ReadonlySet<FailureKind> = new Set(["truncated", "invalid", "errored", "expired", "canceled", "timeout"]);

export interface Job {
  id: string; system: string; user: string;
  /** The structured output the answer must take, where it is not the lane's own memo (MemoSchema) or verdict (VERDICT_JSON_SCHEMA). */
  form?: { name: string; schema: object };
}

/**
 * What one request cost, as the provider reported it. `null` when the provider cannot say: the request may have run
 * and been billed (a timeout, a dropped connection, a server error, a batch that never ended, usage missing or
 * malformed). The lane then counts that request at its ceiling, the most it could have cost, and never releases it.
 * A request the provider certainly did not bill (refused before it ran, canceled or expired in a batch) reports no usage.
 */
export type Usage = TokenUsage | null;

export type Outcome =
  | { id: string; ok: true; value: unknown; usage: Usage }
  | { id: string; ok: false; kind: FailureKind; message: string; usage: Usage };

/** Whether a request that failed to send may still have been billed. */
export type Billing = "none" | "unknown";

export interface DraftProvider {
  /**
   * Drafts every job, as one batch, unless the deadline has passed: then nothing is sent. Resolves with one outcome
   * per job, in any order. Throws only when the batch could not be created; the lane classifies that error.
   */
  draft(jobs: readonly Job[], deadline: Date): Promise<Outcome[]>;
}

export interface ReviewProvider {
  /** Reviews one memo, in exactly one request. Never throws: a failure is an outcome. */
  review(job: Job): Promise<Outcome>;
}
