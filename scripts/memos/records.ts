// =============================================================================
// MEMO LANE: WHICH RUN'S RECORDS TO READ
// The weekly status reads the latest lane run's record, a plan reads what that
// run left it (who waits, the reviewer's score), a run that leaves a memo out
// reads the run it replaces, and every lane run first looks for a review batch
// an earlier run left running. All read only artifacts of this repository's
// memo lane runs on main, each listed under the run its name gives, from
// GitHub's paginated run listing (run.ts), and check what they download before
// using it: a record another workflow, branch or person uploaded is never read.
// Pure: run.ts lists and downloads.
// =============================================================================

import { z } from "zod";
import { DECIDING_EFFORT } from "./config";
import { recordsOf, settlements, type LedgerRun } from "./ledger";
import { verdictOf } from "./probe";
import { RESULTS_KEPT_MS } from "./reviewBatch";

/** `memo-result-<run>-<attempt>`: a lane run's plan and result, for the status report. */
export const resultArtifact = (run: string | number, attempt: string | number) => `memo-result-${run}-${attempt}`;
/** `memo-pending-r<run>-a<attempt>`: what a later run needs to collect a review batch this one left running. */
export const pendingArtifact = (run: string | number, attempt: string | number) => `memo-pending-r${run}-a${attempt}`;

/** A run as run.ts lists it: `live` names the artifacts not yet expired (all of them when absent). */
export type ListedRun = LedgerRun & { live?: string[] };

/** Runs on main, newest first. */
const onMain = (runs: readonly ListedRun[]) => runs.filter((run) => run.main).sort((a, b) => b.created.localeCompare(a.created) || b.id - a.id);
const has = (run: ListedRun, name: string) => (run.live ?? run.artifacts).includes(name);

export interface ResultRef { run: number; attempt: number; artifact: string; created: string }
/** The runs on main with a record listed under them, newest first, and each run's latest attempt first. A run that made no calls leaves a record with a plan and no result. */
export function resultsOf(runs: readonly ListedRun[]): ResultRef[] {
  return onMain(runs).flatMap((run) => Array.from({ length: run.attempts }, (_, n) => run.attempts - n).flatMap((attempt): ResultRef[] => {
    const artifact = resultArtifact(run.id, attempt);
    return has(run, artifact) ? [{ run: run.id, attempt, artifact, created: run.created }] : [];
  }));
}

/** A batch left running. `artifacts`: where what it is collected with can be downloaded, its own record first, then the run's. Empty: nowhere. */
export interface PendingRef { run: number; attempt: number; artifacts: string[]; created: string }

/** The day a batch no run could read is settled unread, for a person to act before it. */
export const lapses = (created: string) => new Date(Date.parse(created) + RESULTS_KEPT_MS).toISOString().slice(0, 10);

/**
 * Every review batch a run on main left running and no run on main has settled, oldest first, by the record it left to
 * collect it with or by its ledger record. An attempt is settled
 * once any run on main (another attempt of its own included, never itself) wrote a settle naming it, whichever run is
 * older.
 */
export function pendingBatches(runs: readonly ListedRun[]): PendingRef[] {
  const settled = new Set(settlements(runs).map((s) => `${s.run}/${s.attempt}`));
  const out: PendingRef[] = [];
  for (const run of onMain(runs)) {
    for (let attempt = 1; attempt <= run.attempts; attempt++) {
      const artifact = pendingArtifact(run.id, attempt);
      // Listed, even if expired: a batch whose record expired is still unsettled. So is one the ledger alone names, and
      // one the ledger does not name yet: its run stopped between the two uploads, or a record was deleted.
      if ((run.artifacts.includes(artifact) || recordsOf(run, attempt).pending !== undefined) && !settled.has(`${run.id}/${attempt}`)) {
        const created = run.lane.find(j => j.attempt === attempt)?.started ?? run.created;
        out.push({ run: run.id, attempt, artifacts: [artifact, resultArtifact(run.id, attempt)].filter((name) => has(run, name)), created });
      }
    }
  }
  return out.sort((a, b) => a.created.localeCompare(b.created) || a.run - b.run || a.attempt - b.attempt);
}

// --- What a downloaded record must hold -------------------------------------------------------------------------

const money = z.number().finite().nonnegative();
const tokens = z.object({ inputTokens: z.number(), outputTokens: z.number(), cachedInputTokens: z.number(), cacheWriteTokens: z.number(), reasoningTokens: z.number().optional() });
const effort = z.enum(["low", "medium", "high"]);

// `reviewed` came after the first probe, whose faults were all reviewed.
const fault = z.object({ id: z.string(), kind: z.enum(["obvious", "subtle"]), ticker: z.string(), about: z.string(), caught: z.boolean().nullable(), how: z.string(), reviewed: z.boolean().default(true) });
const codeFault = z.object({ fault: z.enum(["figure", "comparison", "advice"]), ticker: z.string(), slotted: z.string(), caught: z.boolean() });

const providerCost = z.object({ reserved: money, spent: money, unusable: money, unknown: money });
const release = z.object({ snapshot: z.string(), close: z.string() });
/** A probe's report (scripts/memos/probe.ts), as the status shows it. One whose verdict is not the one its own measures give is not read at all. */
const ProbeRecord = z.object({
  state: z.enum(["reviewed", "pending"]), verdict: z.enum(["go", "probe again", "stop", "not measured"]),
  measures: z.array(z.object({ name: z.string(), value: z.string(), band: z.enum(["go", "probe again", "stop", "not measured"]) })),
  held: z.array(z.string()), notes: z.array(z.string()),
  memos: z.array(z.object({ ticker: z.string(), attempts: z.number(), draft: z.enum(["passed", "failed"]), reviewedFailing: z.boolean(),
    outcome: z.enum(["approved", "held", "edited", "rejected", "unfit", "not reviewed", "pending", "draft failed"]), verdict: z.enum(["approve", "edits", "reject"]).nullable(), detail: z.array(z.string()),
    automatic: z.array(z.object({ id: z.string(), where: z.string(), sentence: z.string(), why: z.string() })), narrowed: z.array(z.object({ where: z.string(), words: z.string(), sentence: z.string() })) })),
  faults: z.array(fault), codeFaults: z.array(codeFault),
  skipped: z.array(z.object({ ticker: z.string(), reason: z.string() })),
  cost: z.object({ anthropic: providerCost, openai: providerCost }), blocked: z.record(z.string(), z.number()),
  release: z.object({ saved: release, live: release.nullable() }),
}).refine((report) => report.verdict === verdictOf(report.measures, report.held));

const count = z.number().int().nonnegative();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const ref = z.object({ run: z.string().regex(/^\d+$/), attempt: z.string().regex(/^\d+$/) });
/** What a run leaves the next (lane.ts, `History`). */
const HistoryRecord = z.object({
  waiting: z.record(z.string(), z.object({ runs: count.min(1), outcome: z.string(), reasons: z.array(z.string()) })),
  score: z.object({ answers: z.record(z.string(), z.boolean().nullable()), last: z.object({ caught: count, missed: count, unread: count, of: count, alarm: z.boolean() }).nullable(), alarms: count }),
});

/** The fields of a lane result the status and a later plan read. The first probe's has none of those with a default. */
export const ResultRecord = z.object({
  schema: z.literal(1),
  decision: z.enum(["publish", "none"]),
  reasons: z.array(z.string()),
  held: z.array(z.string()).default([]), notes: z.array(z.string()).default([]),
  memos: z.array(z.object({ ticker: z.string(), outcome: z.enum(["rewritten", "rejected", "failed", "deferred", "pending", "excluded", "held"]), detail: z.array(z.string()), changes: z.array(z.string()).optional() })),
  faults: z.array(fault).default([]), codeFaults: z.array(codeFault).default([]),
  counts: z.object({ attempted: z.number(), rewritten: z.number(), rejected: z.number(), failed: z.number(), deferred: z.number(), pending: z.number(), excluded: z.number().optional(), held: z.number().optional(), dated: z.number(), withdrawn: z.number() }),
  spend: z.object({ drafts: money, reviews: money, total: money, allowance: money.nullable(), usage: z.object({ drafts: tokens, reviews: tokens }),
    unknown: z.object({ requests: z.number(), dollars: money }) }),
  reserved: money,
  review: z.object({ mode: z.literal("batch"), model: z.string(), effort, batch: z.string().nullable(), collected: ref.nullable() }),
  rates: z.object({ reviewed: z.number(), reject: z.number().nullable(), redraft: z.number().nullable() }),
  reasoning: z.object({ reviews: z.number(), total: z.number(), max: z.number() }).nullable(),
  run: z.string().nullable(),
  history: HistoryRecord.optional(),
  // None is accepted by a record that does not say.
  accepted: z.array(z.string()).default([]),
  reading: z.array(z.object({ ticker: z.string(), memo: digest, report: z.string() })).default([]),
  reproposed: ref.extend({ planned: ref, excluded: z.record(z.string(), z.string()), cleared: z.record(z.string(), z.object({ by: z.string(), at: z.iso.datetime(), run: z.string(), memo: digest })).optional() }).optional(),
  probe: ProbeRecord.optional(),
});
export type ResultRecord = z.infer<typeof ResultRecord>;

/** The part of a settle record the status reads. `unread`: its reviews were lost, and it stands at the most it could have cost. */
export const SettleRecord = z.object({ note: z.string(), unread: z.boolean().default(false) });

/** The part of a lane run's plan the status reads: which keys it found. */
export const PlanKeys = z.object({ keys: z.object({ anthropic: z.boolean(), openai: z.boolean() }) });

/** A field no record of ours has. An unknown field is dropped on reading; one that says another review decides is refused. */
const foreign = z.never().optional();
const deciding = z.literal(DECIDING_EFFORT);

/**
 * The review batch a run left running, as it saved it (scripts/memos/lane.ts, ReviewBatch). Its reviews decide, so it
 * ran at the deciding effort, and nothing in it may say otherwise: a request at another effort, or a comparison run.
 */
export const PendingBatchRecord = z.object({
  schema: z.literal(1), probe: z.literal(true).optional(), run: z.string(), attempt: z.string(), month: z.string().regex(/^\d{4}-\d{2}$/), submitted: z.iso.datetime(),
  model: z.string(), effort: deciding, compare: foreign,
  created: z.literal("yes"), inputFile: z.string().min(1), batch: z.string().regex(/^batch_[A-Za-z0-9]+$/), status: z.string().nullable(),
  requests: z.array(z.object({ id: z.string(), ticker: z.string(), planted: z.boolean(), ceiling: money, digest: z.string().regex(/^[a-f0-9]{64}$/),
    customId: z.string().min(1), effort: deciding.optional(), compare: foreign })).min(1),
  unsent: z.array(z.object({ id: z.string(), ticker: z.string(), planted: z.boolean(), status: z.literal("failed"),
    attempts: z.array(z.object({ kind: z.string(), detail: z.array(z.string()) })), effort: deciding.optional() })),
  failure: z.object({ kind: z.string(), message: z.string() }).optional(),
});
