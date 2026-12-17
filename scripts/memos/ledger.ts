// =============================================================================
// MEMO LANE: THE MONTH'S LEDGER
// What the lane has spent this calendar month (UTC), from this workflow's own
// runs only. Each run attempt that may have spent records its whole allowance
// as an artifact before its first call (`reserve`) and its spend once its paid
// steps have recorded it (`actual`). The amounts are read only from artifacts
// listed under the run they name, run id and attempt matching, among the runs
// GitHub lists for .github/workflows/memos.yml. Any other workflow, branch or
// person can upload an artifact with a ledger name; none of those is read.
// A run that leaves its review batch running records `pending` instead of
// `actual`: its drafts' spend and every review sent at its ceiling, counted in
// every month the batch could still bill in. The later run that collects the
// batch records `settle` for it: that run's actual spend, drafts and reviews.
// A settle lowers another run's count, so it is read only from a run of this
// repository's workflow on main.
// GitHub's own job records say which attempts ran a paid step. An attempt that
// may have spent and has no record (an artifact deleted, a step that never
// uploaded it) makes the ledger unverifiable, and the lane spends nothing until
// that month is over. An attempt counts in every month its lane job spanned, as
// well as the month it reserved in, so a run that crosses midnight at the end
// of a month counts against both. Pure: run.ts reads the runs from GitHub.
// Residual risk (docs/memos.md): deleting a whole workflow run removes both its
// record and the evidence that it ran; the providers' own spend limits are the
// backstop for that.
// =============================================================================

export type RecordKind = "reserve" | "actual" | "pending";

/** `memo-ledger-2026-12-r123456789-a1-reserve-6000`: the month, the run and attempt, the kind and the amount in cents. */
const LEDGER = /^memo-ledger-(\d{4}-\d{2})-r(\d+)-a(\d+)-(reserve|actual|pending)-(\d+)$/;
/** `memo-ledger-2026-12-r200-a1-settle-r100-a1-1234`: run 200 attempt 1 settles run 100 attempt 1 at $12.34. */
const SETTLE = /^memo-ledger-(\d{4}-\d{2})-r(\d+)-a(\d+)-settle-r(\d+)-a(\d+)-(\d+)$/;

export const ledgerName = (month: string, runId: string, attempt: string, kind: RecordKind, cents: number) =>
  `memo-ledger-${month}-r${runId}-a${attempt}-${kind}-${cents}`;
export const settleName = (month: string, runId: string, attempt: string, settled: { run: string | number; attempt: string | number }, cents: number) =>
  `memo-ledger-${month}-r${runId}-a${attempt}-settle-r${settled.run}-a${settled.attempt}-${cents}`;

/** How long after a run's lane job ended a review batch it left running can still be billed: 24 hours and a margin. */
const BATCH_TAIL_MS = 25 * 3600_000;

/** The steps of the lane job that call a paid API (.github/workflows/memos.yml). */
export const PAID_STEPS = ["Draft (Anthropic Batches)", "Review (OpenAI)"] as const;
export const LANE_JOB = "lane";

/** One attempt's lane job, as GitHub's jobs API lists it. */
export interface LaneJob {
  attempt: number;
  status: string;
  conclusion: string | null;
  started: string | null;
  completed: string | null;
  steps: { name: string; status: string; conclusion: string | null }[];
}

/**
 * One run of the memo lane workflow: its attempts, its lane jobs and the names of the artifacts listed under it.
 * `main`: the run is this repository's, on main (only such a run's settle records are read).
 */
export interface LedgerRun { id: number; attempts: number; created: string; lane: LaneJob[]; artifacts: string[]; main?: boolean }

export interface LedgerEntry { run: number; attempt: number; kind: RecordKind | "settled"; cents: number; months: string[] }
export interface Ledger { dollars: number; attempts: number; entries: LedgerEntry[] }

/** The calendar month, UTC, as the ledger names it. */
export const monthOf = (date: Date) => date.toISOString().slice(0, 7);

/** The first day of the month before `month`, UTC: the earliest run that can count in `month`. */
export function windowStart(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m - 2, 1)).toISOString().slice(0, 10);
}

/** Every month from `from` to `to`, inclusive. */
function monthsBetween(from: Date, to: Date): string[] {
  const out: string[] = [];
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), 1));
  while (cursor <= to && out.length < 24) {
    out.push(monthOf(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return out;
}

/** Whether a lane job may have called a paid API: a paid step started, or the job ran and GitHub gave no steps. */
export function mayHaveSpent(job: LaneJob | undefined): boolean {
  if (!job) return false;
  const ran = job.started !== null && job.conclusion !== "skipped" && job.status !== "queued" && job.status !== "waiting" && job.status !== "pending";
  if (!job.steps.length) return ran;
  return job.steps.some((step) => (PAID_STEPS as readonly string[]).includes(step.name) &&
    step.conclusion !== "skipped" && !["queued", "pending", "waiting"].includes(step.status));
}

export class LedgerError extends Error {}

/**
 * The settle records, read only from runs of this repository's workflow on main, each naming the run that wrote it
 * and an earlier run: the amount in cents by the run and attempt settled ("123/1"), the larger of two.
 */
export function settlements(runs: readonly LedgerRun[]): Map<string, number> {
  const settles = new Map<string, number>();
  for (const run of runs) {
    for (const name of run.artifacts) {
      const match = SETTLE.exec(name);
      if (!match) continue;
      const [, , by, byAttempt, settled, settledAttempt, amount] = match as unknown as string[];
      if (Number(by) !== run.id) throw new LedgerError(`Run ${run.id} lists a ledger record for run ${by}`);
      if (Number(byAttempt) < 1 || Number(byAttempt) > run.attempts) throw new LedgerError(`Run ${run.id} lists a ledger record for attempt ${byAttempt}, which it never had`);
      if (!run.main || Number(settled) >= run.id) continue;
      const key = `${Number(settled)}/${Number(settledAttempt)}`;
      settles.set(key, Math.max(settles.get(key) ?? 0, Number(amount)));
    }
  }
  return settles;
}

/** An attempt's own record amount in cents, by kind, as the ledger names list it. */
export function recordsOf(run: LedgerRun, attempt: number): Partial<Record<RecordKind, number>> {
  const out: Partial<Record<RecordKind, number>> = {};
  for (const name of run.artifacts) {
    const match = LEDGER.exec(name);
    if (match && Number(match[2]) === run.id && Number(match[3]) === attempt) out[match[4] as RecordKind] = Math.max(out[match[4] as RecordKind] ?? 0, Number(match[5]));
  }
  return out;
}

/**
 * The month's spend: for each attempt that counts in `month`, its actual spend, or its whole reserve when it never
 * recorded one. `self` is the attempt reading the ledger, which has not spent yet. Throws LedgerError when the
 * history cannot be verified; the caller then spends nothing.
 */
export function readLedger(runs: readonly LedgerRun[], month: string, now: Date, self?: { run: number; attempt: number }): Ledger {
  const entries: LedgerEntry[] = [];
  let cents = 0;
  const seen = new Set<number>();
  const settles = settlements(runs);
  for (const run of runs) {
    if (!Number.isSafeInteger(run.id) || run.id <= 0 || seen.has(run.id)) throw new LedgerError(`The run list repeats or misreads run ${run.id}`);
    seen.add(run.id);
    if (!Number.isSafeInteger(run.attempts) || run.attempts < 1) throw new LedgerError(`Run ${run.id} has no attempt count`);
    const records = new Map<number, { month: string } & Partial<Record<RecordKind, number>>>();
    for (const name of run.artifacts) {
      const match = LEDGER.exec(name);
      if (!match) continue;
      const [, recordMonth, runId, attemptText, kind, amount] = match as unknown as [string, string, string, string, RecordKind, string];
      const attempt = Number(attemptText);
      // A record listed under one run that names another is not one this workflow wrote for it.
      if (Number(runId) !== run.id) throw new LedgerError(`Run ${run.id} lists a ledger record for run ${runId}`);
      if (attempt < 1 || attempt > run.attempts) throw new LedgerError(`Run ${run.id} lists a ledger record for attempt ${attempt}, which it never had`);
      const record = records.get(attempt) ?? { month: recordMonth };
      if (record.month !== recordMonth) throw new LedgerError(`Run ${run.id} attempt ${attempt} has ledger records for two months`);
      // Two records of one kind for one attempt keep the larger.
      record[kind] = Math.max(record[kind] ?? 0, Number(amount));
      records.set(attempt, record);
    }
    for (let attempt = 1; attempt <= run.attempts; attempt++) {
      if (self && run.id === self.run && attempt === self.attempt) continue;
      const record = records.get(attempt);
      const job = run.lane.find((j) => j.attempt === attempt);
      const spent = mayHaveSpent(job);
      if (!record && !spent) continue;
      const started = new Date(job?.started ?? run.created);
      let ended = job?.completed ? new Date(job.completed) : now;
      // A review batch left running can bill for up to a day after the job ended.
      if (record?.pending !== undefined && record.actual === undefined) ended = new Date(Math.min(now.getTime(), ended.getTime() + BATCH_TAIL_MS));
      const months = new Set(spent || record ? monthsBetween(started, ended < started ? started : ended) : []);
      if (record) months.add(record.month);
      if (!months.has(month)) continue;
      if (!record) throw new LedgerError(`Run ${run.id} attempt ${attempt} ran a paid step and has no ledger record`);
      const settled = settles.get(`${run.id}/${attempt}`);
      // Its own record: what it spent, else what it left running, else its whole allowance. A settle replaces what a
      // run left running; with an actual (a run never settles one that recorded its spend) the larger counts.
      const own: [RecordKind, number] = record.actual !== undefined ? ["actual", record.actual] : record.pending !== undefined ? ["pending", record.pending] : ["reserve", record.reserve!];
      const [kind, amount]: [LedgerEntry["kind"], number] = settled === undefined ? own : own[0] === "actual" ? ["actual", Math.max(own[1], settled)] : ["settled", settled];
      cents += amount;
      entries.push({ run: run.id, attempt, kind, cents: amount, months: [...months].sort() });
    }
  }
  return { dollars: cents / 100, attempts: entries.length, entries };
}
