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
// `actual`, naming the batch: its drafts' spend and every review sent at its
// ceiling. A run whose spend includes requests of unknown billing (a batch
// create that timed out, say) records `unknown` instead of `actual`. Every
// attempt without a clean `actual` (pending, unknown, or only its reserve after
// a paid step started) counts in every month it could still be billed in: the
// months of its lane job and the 25 hours after the job ended. The later run
// that collects a pending batch records `settle` for that batch: that run's
// actual spend, drafts and reviews. A settle lowers another run's count, so it
// is read only from a run of this repository's workflow on main, and only
// against the pending record that names the same batch, whichever of the two
// runs is older (a re-run of an old run can collect a newer run's batch).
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

export type RecordKind = "reserve" | "actual" | "unknown" | "pending";

/** An OpenAI batch id, as a pending record and a settle name it. */
export const BATCH_NAME = /^batch_[A-Za-z0-9]+$/;
/** The steps of the lane job that call a paid API (.github/workflows/memos.yml). */
export const PAID_STEPS = ["Draft (Anthropic Batches)", "Review (OpenAI)"] as const;
export const LANE_JOB = "lane";

/**
 * One ledger: the prefix of its records' names, and the job and paid steps of its workflow whose runs it reads. The memo
 * lane's is the default everywhere below; the filing reader (scripts/refresh/filingReaderRun.ts) keeps its own, read
 * from .github/workflows/refresh.yml, with the same rules.
 */
export interface LedgerSpec { prefix: string; job: string; paidSteps: readonly string[] }
export const MEMO_LEDGER: LedgerSpec = { prefix: "memo-ledger", job: LANE_JOB, paidSteps: PAID_STEPS };

/**
 * `memo-ledger-2026-12-r123456789-a1-reserve-6000`: the month, the run and attempt, the kind and the amount in cents.
 * A pending record names its batch: `memo-ledger-2026-12-r123-a1-pending-batch_abc-4200`.
 */
const ledgerPattern = (spec: LedgerSpec) => new RegExp(`^${prefixOf(spec)}-(\\d{4}-\\d{2})-r(\\d+)-a(\\d+)-(reserve|actual|unknown|pending)-(?:(batch_[A-Za-z0-9]+)-)?(\\d+)$`);
/**
 * `memo-ledger-2026-12-r200-a1-settle-r100-a1-batch_abc-1234`: run 200 attempt 1 settles batch_abc, left by run 100
 * attempt 1, at $12.34. `none` in place of the batch: the settled attempt recorded no pending batch.
 */
const settlePattern = (spec: LedgerSpec) => new RegExp(`^${prefixOf(spec)}-(\\d{4}-\\d{2})-r(\\d+)-a(\\d+)-settle-r(\\d+)-a(\\d+)-(batch_[A-Za-z0-9]+|none)-(\\d+)$`);
function prefixOf(spec: LedgerSpec): string {
  if (!/^[a-z]+(?:-[a-z]+)*$/.test(spec.prefix)) throw new LedgerError("A ledger prefix is lower-case words joined by hyphens");
  return spec.prefix;
}

export function ledgerName(month: string, runId: string, attempt: string, kind: RecordKind, cents: number, batch?: string | null, spec: LedgerSpec = MEMO_LEDGER): string {
  if ((kind === "pending") !== Boolean(batch) || (batch && !BATCH_NAME.test(batch))) throw new LedgerError("A pending record, and only a pending record, names its batch");
  return `${prefixOf(spec)}-${month}-r${runId}-a${attempt}-${kind}-${batch ? batch + "-" : ""}${cents}`;
}
export function settleName(month: string, runId: string, attempt: string, settled: { run: string | number; attempt: string | number; batch: string | null }, cents: number): string {
  if (settled.batch !== null && !BATCH_NAME.test(settled.batch)) throw new LedgerError("A settle names a batch id in OpenAI's form, or none");
  return `memo-ledger-${month}-r${runId}-a${attempt}-settle-r${settled.run}-a${settled.attempt}-${settled.batch ?? "none"}-${cents}`;
}

/** How long after a run's lane job ended a review batch it left running can still be billed: 24 hours and a margin. */
const BATCH_TAIL_MS = 25 * 3600_000;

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

/**
 * How far before a month the runs that can count in it were created: GitHub re-runs a workflow run up to 30 days
 * after it was created, under its original creation date, and a re-run's lane job (at most 6 hours) and the 25 hours
 * after it can bill in the next month. 35 days covers all of it, and always reaches back past the previous month's
 * first day.
 */
export const WINDOW_DAYS = 35;

/** The earliest creation date, UTC, of a run that can count in `month`, re-runs included. */
export function windowStart(month: string): string {
  const [year, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, m - 1, 1) - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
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
export function mayHaveSpent(job: LaneJob | undefined, paidSteps: readonly string[] = PAID_STEPS): boolean {
  if (!job) return false;
  const ran = job.started !== null && job.conclusion !== "skipped" && job.status !== "queued" && job.status !== "waiting" && job.status !== "pending";
  if (!job.steps.length) return ran;
  return job.steps.some((step) => paidSteps.includes(step.name) &&
    step.conclusion !== "skipped" && !["queued", "pending", "waiting"].includes(step.status));
}

export class LedgerError extends Error {}

/** One settle record: its name, the run and attempt that wrote it, the run, attempt and batch it settles, and the amount in cents. */
export interface Settle { name: string; by: number; byAttempt: number; run: number; attempt: number; batch: string | null; cents: number }

/**
 * The settle records, read only from runs of this repository's workflow on main, each listed under the run that
 * wrote it. Keyed by the batch it settles, never by which run is older: a re-run of an old run may collect a newer
 * run's batch. A settle an attempt wrote for itself is not read.
 */
export function settlements(runs: readonly LedgerRun[], spec: LedgerSpec = MEMO_LEDGER): Settle[] {
  const settles: Settle[] = [];
  const SETTLE = settlePattern(spec);
  for (const run of runs) {
    for (const name of run.artifacts) {
      const match = SETTLE.exec(name);
      if (!match) continue;
      const [, , by, byAttempt, settled, settledAttempt, batch, amount] = match as unknown as string[];
      if (Number(by) !== run.id) throw new LedgerError(`Run ${run.id} lists a ledger record for run ${by}`);
      if (Number(byAttempt) < 1 || Number(byAttempt) > run.attempts) throw new LedgerError(`Run ${run.id} lists a ledger record for attempt ${byAttempt}, which it never had`);
      if (!run.main || (Number(settled) === run.id && Number(settledAttempt) === Number(byAttempt))) continue;
      settles.push({ name, by: run.id, byAttempt: Number(byAttempt), run: Number(settled), attempt: Number(settledAttempt), batch: batch === "none" ? null : batch!, cents: Number(amount) });
    }
  }
  return settles;
}

/** An attempt's own records in cents, by kind, as the ledger names list them, and the batch its pending record names. */
export function recordsOf(run: LedgerRun, attempt: number, spec: LedgerSpec = MEMO_LEDGER): Partial<Record<RecordKind, number>> & { batch?: string } {
  const out: Partial<Record<RecordKind, number>> & { batch?: string } = {};
  const LEDGER = ledgerPattern(spec);
  for (const name of run.artifacts) {
    const match = LEDGER.exec(name);
    if (!match || Number(match[2]) !== run.id || Number(match[3]) !== attempt) continue;
    const kind = match[4] as RecordKind;
    out[kind] = Math.max(out[kind] ?? 0, Number(match[6]));
    if (kind === "pending" && match[5]) out.batch = match[5];
  }
  return out;
}

/**
 * The month's spend: for each attempt that counts in `month`, its actual spend, or its whole reserve when it never
 * recorded one. `self` is the attempt reading the ledger, which has not spent yet. Throws LedgerError when the
 * history cannot be verified; the caller then spends nothing.
 */
export function readLedger(runs: readonly LedgerRun[], month: string, now: Date, self?: { run: number; attempt: number },
  spec: LedgerSpec = MEMO_LEDGER): Ledger {
  const entries: LedgerEntry[] = [];
  let cents = 0;
  const seen = new Set<number>();
  const settles = settlements(runs, spec);
  const LEDGER = ledgerPattern(spec);
  /** The settled amount for the batch an attempt left pending, the larger of two settles; undefined when none. */
  const settledFor = (run: number, attempt: number, batch: string | undefined) => {
    const amounts = settles.filter((s) => s.run === run && s.attempt === attempt && batch !== undefined && s.batch === batch).map((s) => s.cents);
    return amounts.length ? Math.max(...amounts) : undefined;
  };
  for (const run of runs) {
    if (!Number.isSafeInteger(run.id) || run.id <= 0 || seen.has(run.id)) throw new LedgerError(`The run list repeats or misreads run ${run.id}`);
    seen.add(run.id);
    if (!Number.isSafeInteger(run.attempts) || run.attempts < 1) throw new LedgerError(`Run ${run.id} has no attempt count`);
    const records = new Map<number, { month: string; batch?: string } & Partial<Record<RecordKind, number>>>();
    for (const name of run.artifacts) {
      const match = LEDGER.exec(name);
      if (!match) continue;
      const [, recordMonth, runId, attemptText, kind, batch, amount] = match as unknown as [string, string, string, string, RecordKind, string | undefined, string];
      const attempt = Number(attemptText);
      // A record listed under one run that names another is not one this workflow wrote for it.
      if (Number(runId) !== run.id) throw new LedgerError(`Run ${run.id} lists a ledger record for run ${runId}`);
      if (attempt < 1 || attempt > run.attempts) throw new LedgerError(`Run ${run.id} lists a ledger record for attempt ${attempt}, which it never had`);
      if ((kind === "pending") !== Boolean(batch)) throw new LedgerError(`Run ${run.id} attempt ${attempt} has a ledger record that names a batch only a pending record names`);
      const record = records.get(attempt) ?? { month: recordMonth };
      if (record.month !== recordMonth) throw new LedgerError(`Run ${run.id} attempt ${attempt} has ledger records for two months`);
      if (batch && record.batch && record.batch !== batch) throw new LedgerError(`Run ${run.id} attempt ${attempt} left two review batches pending`);
      // Two records of one kind for one attempt keep the larger.
      record[kind] = Math.max(record[kind] ?? 0, Number(amount));
      if (batch) record.batch = batch;
      records.set(attempt, record);
    }
    for (let attempt = 1; attempt <= run.attempts; attempt++) {
      if (self && run.id === self.run && attempt === self.attempt) continue;
      const record = records.get(attempt);
      const job = run.lane.find((j) => j.attempt === attempt);
      const spent = mayHaveSpent(job, spec.paidSteps);
      if (!record && !spent) continue;
      const started = new Date(job?.started ?? run.created);
      let ended = job?.completed ? new Date(job.completed) : now;
      // Whatever is not a clean actual may still bill for up to a day after the job ended: a review batch left running,
      // requests of unknown billing (a batch whose create timed out), or a paid step that never recorded its spend.
      const open = record?.actual === undefined && (spent || record?.pending !== undefined || record?.unknown !== undefined);
      if (open) ended = new Date(Math.min(now.getTime(), ended.getTime() + BATCH_TAIL_MS));
      const months = new Set(spent || record ? monthsBetween(started, ended < started ? started : ended) : []);
      if (record) months.add(record.month);
      if (!months.has(month)) continue;
      if (!record) throw new LedgerError(`Run ${run.id} attempt ${attempt} ran a paid step and has no ledger record`);
      // Its own record: what it spent, else what it spent with unknowns at their ceilings, else what it left running,
      // else its whole allowance. A settle replaces only a pending record, and only one that names the batch it settles.
      const own: [RecordKind, number] = record.actual !== undefined ? ["actual", record.actual] : record.unknown !== undefined ? ["unknown", record.unknown]
        : record.pending !== undefined ? ["pending", record.pending] : ["reserve", record.reserve!];
      const settled = own[0] === "pending" ? settledFor(run.id, attempt, record.batch) : undefined;
      const [kind, amount]: [LedgerEntry["kind"], number] = settled === undefined ? own : ["settled", settled];
      cents += amount;
      entries.push({ run: run.id, attempt, kind, cents: amount, months: [...months].sort() });
    }
  }
  return { dollars: cents / 100, attempts: entries.length, entries };
}
