// What the lane needs from a drafting service and a reviewing service. The lane
// (scripts/memos/lane.ts) is written against these, so tests drive it with mocks
// and no key, and a provider can change without touching the checks.

import type { TokenUsage } from "../budget";

export type FailureKind =
  | "refused" | "truncated" | "invalid" | "errored" | "invalid-request" | "auth"
  | "expired" | "canceled" | "timeout";

/** Worth one more attempt: the request itself was not at fault and the answer was not a refusal. */
export const RETRYABLE: ReadonlySet<FailureKind> = new Set(["truncated", "invalid", "errored", "expired", "canceled", "timeout"]);

export interface Job { id: string; system: string; user: string }

export type Outcome =
  | { id: string; ok: true; value: unknown; usage: TokenUsage }
  | { id: string; ok: false; kind: FailureKind; message: string; usage: TokenUsage };

export interface DraftProvider {
  /** Drafts every job, as one batch. Resolves with one outcome per job, in any order, by the deadline. */
  draft(jobs: readonly Job[], deadline: Date): Promise<Outcome[]>;
}

export interface ReviewProvider {
  /** Reviews one memo. Never throws: a failure is an outcome. */
  review(job: Job): Promise<Outcome>;
}
