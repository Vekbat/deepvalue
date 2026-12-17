// =============================================================================
// MEMO LANE: WHICH RUN'S RECORDS TO READ
// Every lane run first looks for a review batch an earlier run left running.
// It reads only artifacts of this repository's memo lane runs on main, each
// listed under the run its name gives, from GitHub's paginated run listing
// (run.ts), and checks what it downloads before using it: a record another
// workflow, branch or person uploaded is never read. Pure: run.ts lists and
// downloads.
// =============================================================================

import { z } from "zod";
import { settlements, type LedgerRun } from "./ledger";

/** `memo-result-<run>-<attempt>`: a lane run's plan and result, for the status report. */
export const resultArtifact = (run: string | number, attempt: string | number) => `memo-result-${run}-${attempt}`;
/** `memo-pending-r<run>-a<attempt>`: what a later run needs to collect a review batch this one left running. */
export const pendingArtifact = (run: string | number, attempt: string | number) => `memo-pending-r${run}-a${attempt}`;

/** A run as run.ts lists it: `live` names the artifacts not yet expired (all of them when absent). */
export type ListedRun = LedgerRun & { live?: string[] };

/** Runs on main, newest first. */
const onMain = (runs: readonly ListedRun[]) => runs.filter((run) => run.main).sort((a, b) => b.created.localeCompare(a.created) || b.id - a.id);

export interface PendingRef { run: number; attempt: number; artifact: string; created: string }

/** Every review batch a run on main left running and no run on main has settled, oldest first. */
export function pendingBatches(runs: readonly ListedRun[]): PendingRef[] {
  const settled = settlements(runs);
  const out: PendingRef[] = [];
  for (const run of onMain(runs)) {
    for (let attempt = 1; attempt <= run.attempts; attempt++) {
      const artifact = pendingArtifact(run.id, attempt);
      // Listed, even if expired: a batch whose record expired is still unsettled, and the collect step settles it.
      if (run.artifacts.includes(artifact) && !settled.has(`${run.id}/${attempt}`)) out.push({ run: run.id, attempt, artifact, created: run.created });
    }
  }
  return out.sort((a, b) => a.created.localeCompare(b.created) || a.run - b.run || a.attempt - b.attempt);
}

// --- What a downloaded record must hold -------------------------------------------------------------------------

const money = z.number().finite().nonnegative();
const effort = z.enum(["low", "medium", "high"]);

/** The review batch a run left running, as it saved it (scripts/memos/lane.ts, ReviewBatch). */
export const PendingBatchRecord = z.object({
  schema: z.literal(1), run: z.string(), attempt: z.string(), month: z.string().regex(/^\d{4}-\d{2}$/), submitted: z.iso.datetime(),
  model: z.string(), effort, created: z.literal("yes"), inputFile: z.string().nullable(), batch: z.string().min(1), status: z.string().nullable(),
  requests: z.array(z.object({ id: z.string(), ticker: z.string(), planted: z.boolean(), ceiling: money })).min(1),
  unsent: z.array(z.object({ id: z.string(), ticker: z.string(), planted: z.boolean(), status: z.literal("failed"),
    attempts: z.array(z.object({ kind: z.string(), detail: z.array(z.string()) })), effort: effort.optional() })),
  failure: z.object({ kind: z.string(), message: z.string() }).optional(),
});
