// =============================================================================
// MEMO LANE: THE REVIEW BATCH
// Every run's reviews go to OpenAI as one batch, at half price. This file sends it, waits for it, reads it, and says what
// each review cost, whether the run that sent it reads it or a later one does (`collectReviewBatch`). The requests come
// from paid.ts, the lane's own and a probe's alike. Pure: run.ts gives it the client, and tests a fake one.
// =============================================================================

import { charged, NO_USAGE, type TokenUsage } from "./budget";
import { collectionPrice, type Effort, type LaneConfig } from "./config";
import { monthOf } from "./ledger";
import { BATCH_ENDED, BATCH_ID, FILE_ID, batchCreateFailure, batchLine, batchMismatch, readBatchRows, type OpenAIBatch, type ReviewBatchClient, type SentBatch } from "./providers/openai";
import type { Billing, FailureKind, Job, Outcome, Usage } from "./providers/types";
import { readSlotVerdict, type SlotVerdict } from "./slotPrompt";

// --- What requests cost -------------------------------------------------------------------------------------------

/**
 * `spent` is what the requests cost: their reported usage, and for each request whose billing is unknown its
 * ceiling (`unknown` counts those). It is what the ledger records, so an unknown request is never released.
 */
export interface Spend { spent: number; usage: TokenUsage; unknown: { requests: number; dollars: number } }

export const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens,
  cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens, cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  ...(a.reasoningTokens !== undefined || b.reasoningTokens !== undefined ? { reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0) } : {}),
});

/** Adds one request to the spend: its reported cost, or its ceiling when what it was billed is unknown. Returns the amount. */
export function charge(spend: Spend, price: { input: number; output: number }, usage: Usage, ceiling: number, discount = 1): number {
  const cost = charged(price, usage, ceiling, discount);
  if (usage) spend.usage = addUsage(spend.usage, usage);
  else spend.unknown = { requests: spend.unknown.requests + 1, dollars: spend.unknown.dollars + cost };
  spend.spent += cost;
  return cost;
}

export const NO_SPEND = (): Spend => ({ spent: 0, usage: NO_USAGE, unknown: { requests: 0, dollars: 0 } });

// --- Reviews ------------------------------------------------------------------------------------------------------

/** What became of one request: `ok`, what stopped it, or `cap` when it was not sent. */
export interface ReviewAttempt { kind: "ok" | "cap" | FailureKind; detail: string[] }
/** One review: its outcome, its verdict, the effort it was asked for, and what it used and cost. */
export interface ReviewRecord {
  id: string; ticker: string;
  /** A test fault's review, not a memo's. */
  planted: boolean;
  status: "reviewed" | "failed";
  slot?: SlotVerdict; attempts: ReviewAttempt[];
  effort?: Effort; reasoningTokens?: number;
  /** The digest of the exact request the verdict answers (`slotReview`): a memo is settled only on a match. */
  digest?: string;
  usage?: Usage; cost?: number;
}
export interface ReviewState extends Spend {
  schema: 1; records: ReviewRecord[]; note?: string;
  /** Who made the reviews: the model and effort, and the batch's id. */
  model?: string; effort?: Effort; batch?: string | null;
  /** A probe's reviews: nothing they approve can publish (lane.ts, `assemble`). */
  probe?: true;
}

/** A batch request's custom_id: unique to the run and attempt that sent it, and carrying its request's digest. */
export const batchCustomId = (run: string, attempt: string, id: string, digest: string) => `r${run}-a${attempt}-${id}-${digest.slice(0, 32)}`;

/**
 * One review in a batch: its review record's id, the most it can cost (reserved before sending), the digest of the
 * exact request (`slotReview`) and the custom_id it was sent under (`batchCustomId`).
 */
export interface BatchRequest { id: string; ticker: string; planted: boolean; ceiling: number; digest: string; customId: string }

/**
 * A review batch as the run that sent it records it, before each call and after: enough for this run or a later one
 * to collect it, and to count what it may have cost. `created` is "yes" once `batch` names it, and "unknown" when
 * the create may have made a batch whose id the lane never learned (its requests then count at their ceilings).
 */
export interface ReviewBatch {
  schema: 1;
  /** Sent by a probe (probe.ts): its answers settle nothing but the probe's own report. */
  probe?: true;
  run: string; attempt: string; month: string;
  /** When the requests were sent (ISO). The Batch API finishes or expires a batch within 24 hours of it. */
  submitted: string;
  model: string; effort: Effort;
  created: "no" | "yes" | "unknown";
  inputFile: string | null;
  batch: string | null;
  /** The batch's status when last read. */
  status: string | null;
  requests: BatchRequest[];
  /** The reviews not sent: over the cap, past the deadline, or the billing month changed. */
  unsent: ReviewRecord[];
  failure?: { kind: FailureKind; message: string };
  /** Why what OpenAI returned is not this batch, when it is not: then every request counts at its ceiling, with no verdict. */
  mismatch?: string;
}

/** How long after it was sent a batch can still be running: the API's 24-hour window and an hour's margin. */
export const BATCH_WINDOW_MS = 25 * 3600_000;
/**
 * When a batch's results can no longer be read, from the start of the lane job that sent it. OpenAI deletes a batch's
 * output and error files 30 days after it writes them, and writes them within 31 hours of that start: the job sends
 * the batch within six, and the batch ends or is cancelled a day after. Until then a batch is never settled unread.
 */
export const RESULTS_KEPT_MS = 32 * 86_400_000;

/**
 * The reviews of a batch from its result lines: each request charged its reported usage, or its ceiling when it has
 * no line (`final`: the batch ended, or will never be read again). No retry: a review that failed leaves its memo
 * withdrawn for the next run.
 */
export function batchReviews(batch: ReviewBatch, outcomes: Map<string, Outcome>, config: LaneConfig, missing: string, kind: FailureKind = "timeout"): ReviewState {
  const state: ReviewState = { schema: 1, ...(batch.probe ? { probe: true as const } : {}), records: [...batch.unsent], ...NO_SPEND(), model: batch.model, effort: batch.effort, batch: batch.batch };
  const price = config.reviewer.price;
  if (!price) throw new Error("A review batch was sent with no price");
  for (const request of batch.requests) {
    // Matched by the custom_id the request was sent under: unique to this run and attempt, and naming its digest.
    const outcome = outcomes.get(request.customId) ?? { id: request.customId, ok: false as const, kind, message: missing, usage: null };
    const cost = charge(state, price, outcome.usage, request.ceiling);
    const record: ReviewRecord = { id: request.id, ticker: request.ticker, planted: request.planted, status: "failed", attempts: [], effort: batch.effort, digest: request.digest, usage: outcome.usage, cost };
    if (outcome.usage?.reasoningTokens !== undefined) record.reasoningTokens = outcome.usage.reasoningTokens;
    const unknown = outcome.usage === null ? ["billing unknown, counted at its ceiling"] : [];
    if (outcome.ok) {
      const read = readSlotVerdict(outcome.value);
      if (read.ok) {
        record.status = "reviewed";
        record.slot = read.verdict;
        record.attempts.push({ kind: "ok", detail: unknown });
      } else record.attempts.push({ kind: "invalid", detail: [read.reason, ...unknown] });
    } else record.attempts.push({ kind: outcome.kind, detail: [outcome.message, ...unknown] });
    state.records.push(record);
  }
  // The test faults first, then the memos in plan order (their ids sort so).
  state.records.sort((a, b) => Number(b.planted) - Number(a.planted) || a.id.localeCompare(b.id));
  return state;
}

export interface BatchTiming {
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  /** After a cancel, how long to wait for the batch to end before reading what it has. */
  graceMs?: number;
}

/**
 * An ended batch's result lines by custom_id, or null when a file could not be read (a later read may succeed). Lines
 * that are not this batch's (`mismatch`) are not read at all.
 */
async function readEnded(client: ReviewBatchClient, ended: OpenAIBatch, ids: ReadonlyMap<string, Effort>, model: string): Promise<{ outcomes: Map<string, Outcome>; mismatch: string | null } | null> {
  const files: string[] = [];
  const named = [ended.output_file_id, ended.error_file_id].filter((file) => file !== null && file !== undefined && file !== "");
  // Never asked for: an id that is not one names no file of this batch, today or later.
  if (named.some((file) => typeof file !== "string" || !FILE_ID.test(file))) return { outcomes: new Map(), mismatch: "it names a result file that is not one of OpenAI's" };
  for (const file of named as string[]) {
    try { files.push(await client.content(file)); } catch { return null; }
  }
  const { outcomes, mismatch } = readBatchRows(files, ids, model);
  if (mismatch) return { outcomes: new Map(), mismatch };
  if (ended.status === "failed") {
    // A batch that failed validation ran nothing. Where anything says that some of it ran, only a request's own bill is known: the rest are unknown, its expired ones and those with no line included.
    const free = (u: Usage) => u !== null && !(u.inputTokens || u.outputTokens || u.cachedInputTokens || u.cacheWriteTokens), used = ended.usage;
    const ran = ended.request_counts?.completed || ended.output_file_id || (used && (used.input_tokens !== 0 || used.output_tokens !== 0 || (used.total_tokens ?? 0) !== 0)) || [...outcomes.values()].some((o) => !free(o.usage));
    if (!ran) for (const id of ids.keys()) { if (!outcomes.has(id)) outcomes.set(id, { id, ok: false, kind: "invalid-request", message: "The batch failed validation; nothing in it ran", usage: NO_USAGE }); }
    else for (const [id, o] of outcomes) if (free(o.usage)) outcomes.set(id, { ...o, usage: null });
  }
  return { outcomes, mismatch: null };
}

const sentOf = (batch: ReviewBatch): SentBatch => ({ batch: batch.batch, inputFile: batch.inputFile, run: batch.run, attempt: batch.attempt, month: batch.month });
/** Each request's custom_id, with the effort the batch was sent at: a result line must answer at that effort. */
const effortsOf = (batch: ReviewBatch) => new Map(batch.requests.map((r) => [r.customId, batch.effort]));

/**
 * Why a review batch record cannot be trusted to match what was sent, or null: a batch id not in OpenAI's form, a
 * request listed twice, or a custom_id that is not its request's (`batchCustomId` of the run, attempt, id and digest).
 */
export function batchRecordProblem(batch: ReviewBatch): string | null {
  if (batch.created === "yes" && (!batch.batch || !BATCH_ID.test(batch.batch) || !batch.inputFile)) return "its batch id or input file is missing or malformed";
  const ids = new Set(batch.requests.map((r) => r.id)), custom = new Set(batch.requests.map((r) => r.customId));
  if (ids.size !== batch.requests.length || custom.size !== batch.requests.length) return "it lists a request twice";
  for (const r of batch.requests) {
    if (!/^[a-f0-9]{64}$/.test(r.digest ?? "") || r.customId !== batchCustomId(batch.run, batch.attempt, r.id, r.digest)) return `request ${r.id}'s custom_id is not its own`;
  }
  return null;
}

export type SendOptions = BatchTiming & { deadline: Date; run: string; attempt: string; save: (batch: ReviewBatch) => void };

/**
 * Sends the reviews as one batch and waits for it until the deadline. `save` is called with the batch's record
 * before every call and after it, so a step that is stopped mid-way leaves what it knew. Returns the reviews once the
 * batch has ended and its results are read, or null with the batch still running: a later run collects it (never
 * cancelled here, so finished work is not thrown away).
 */
export async function sendReviewBatch({ jobs, requests, unsent }: { jobs: Job[]; requests: BatchRequest[]; unsent: ReviewRecord[] }, month: string, config: LaneConfig, client: ReviewBatchClient,
  options: SendOptions, probe = false): Promise<{ batch: ReviewBatch; reviews: ReviewState | null }> {
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const batch: ReviewBatch = { schema: 1, ...(probe ? { probe: true as const } : {}), run: options.run, attempt: options.attempt, month, submitted: now().toISOString(),
    model: config.reviewer.model, effort: config.reviewer.effort,
    created: "no", inputFile: null, batch: null, status: null, requests, unsent };
  const done = (outcomes: Map<string, Outcome>, missing: string, kind?: FailureKind) => ({ batch, reviews: batchReviews(batch, outcomes, config, missing, kind) });
  if (!requests.length) return done(new Map(), "Not sent");
  /** Why nothing may be created now, if it may not: the deadline has passed, or the billing month is no longer the plan's. */
  const late = (): { kind: ReviewAttempt["kind"]; detail: string } | null => now() >= options.deadline ? { kind: "timeout", detail: "Not sent: the review deadline had passed" }
    : monthOf(now()) !== month ? { kind: "cap", detail: "Not sent: the billing month changed during the run" } : null;
  const withdraw = (why: { kind: ReviewAttempt["kind"]; detail: string }) => {
    batch.unsent = [...batch.unsent, ...requests.map((r) => ({ id: r.id, ticker: r.ticker, planted: r.planted, status: "failed" as const,
      attempts: [{ kind: why.kind, detail: [why.detail] }], effort: batch.effort }))];
    batch.requests = [];
    options.save(batch);
    return done(new Map(), "Not sent");
  };
  const before = late();
  if (before) return withdraw(before);
  const failed = (failure: { kind: FailureKind; message: string; billing: Billing }) => {
    batch.failure = { kind: failure.kind, message: failure.message };
    return new Map(requests.map((r) => [r.customId, { id: r.customId, ok: false as const, kind: failure.kind, message: failure.message, usage: failure.billing === "none" ? NO_USAGE : null }]));
  };
  options.save(batch);
  try {
    batch.inputFile = (await client.upload(jobs.map((job) => batchLine(config.reviewer, job)).join("\n") + "\n")).id;
  } catch (error) {
    return done(failed(batchCreateFailure(error, "upload")), "Not sent");
  }
  options.save(batch);
  // The upload may have taken long: the deadline and the billing month are checked again just before the batch is made.
  const after = late();
  if (after) return withdraw(after);
  let current: OpenAIBatch;
  try {
    current = await client.create(batch.inputFile, { run: options.run, attempt: options.attempt, month });
  } catch (error) {
    const failure = batchCreateFailure(error, "create");
    batch.created = failure.billing === "none" ? "no" : "unknown";
    options.save(batch);
    return done(failed(failure), failure.message);
  }
  // A created batch that is not the one asked for may still exist somewhere: its id is never trusted, and every request counts at its ceiling.
  const wrong = batchMismatch(current, sentOf(batch));
  if (wrong) {
    batch.created = "unknown";
    batch.mismatch = `OpenAI answered the create with a batch that is not this run's: ${wrong}`;
    options.save(batch);
    return done(new Map(), batch.mismatch, "mismatch");
  }
  batch.created = "yes";
  batch.batch = current.id;
  batch.status = current.status;
  options.save(batch);
  // From here the batch exists: a failed read is tried again at the next poll, never taken as nothing sent.
  while (!BATCH_ENDED.has(current.status) && now() < options.deadline) {
    await sleep(Math.max(0, Math.min(options.pollMs ?? 60_000, options.deadline.getTime() - now().getTime())));
    let read: OpenAIBatch;
    try { read = await client.retrieve(batch.batch); } catch { continue; }
    const other = batchMismatch(read, sentOf(batch));
    if (other) return mismatched(batch, config, `OpenAI returned a batch that is not this run's: ${other}`, options.save);
    current = read;
    batch.status = current.status;
  }
  options.save(batch);
  if (!BATCH_ENDED.has(current.status)) return { batch, reviews: null };
  const read = await readEnded(client, current, effortsOf(batch), batch.model);
  if (!read) return { batch, reviews: null };
  if (read.mismatch) return mismatched(batch, config, `The batch's results are not this run's: ${read.mismatch}`, options.save);
  return done(read.outcomes, "No result line was read for this review");
}

class Mismatch extends Error {}

/** What OpenAI returned is not this batch: every request counts at its ceiling and has no verdict. The reviews are final. */
function mismatched(batch: ReviewBatch, config: LaneConfig, why: string, save?: (batch: ReviewBatch) => void): { batch: ReviewBatch; reviews: ReviewState } {
  batch.mismatch = why;
  save?.(batch);
  return { batch, reviews: batchReviews(batch, new Map(), config, why, "mismatch") };
}

/**
 * A later run's read of a batch an earlier run left running: the reviews once it has ended, else null to try again
 * later. A batch still running past its window (`BATCH_WINDOW_MS`) is cancelled, and once it has ended, whatever has no
 * result line counts at its ceiling. What cannot be read now is never taken as lost: a later run tries again, until its
 * results are gone (`RESULTS_KEPT_MS`).
 */
export async function collectReviewBatch(batch: ReviewBatch, recorded: LaneConfig, client: ReviewBatchClient, options: BatchTiming = {}):
  Promise<{ batch: ReviewBatch; reviews: ReviewState | null }> {
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  // Priced at no less than the verified Batch rate, whatever price the earlier run recorded.
  const config: LaneConfig = { ...recorded, reviewer: { ...recorded.reviewer, price: collectionPrice(recorded.reviewer.price) } };
  const overdue = now().getTime() - Date.parse(batch.submitted) >= BATCH_WINDOW_MS;
  const final = (outcomes: Map<string, Outcome>, missing: string) => ({ batch, reviews: batchReviews(batch, outcomes, config, missing) });
  const problem = batchRecordProblem(batch);
  if (problem) return mismatched(batch, config, `The batch's record cannot be trusted: ${problem}`);
  if (batch.created !== "yes" || !batch.batch) return final(new Map(), "The batch's id was never learned");
  const id = batch.batch;
  /** A batch OpenAI returned, checked to be this one; null when it could not be read (tried again later). */
  const verified = async (call: () => Promise<OpenAIBatch>): Promise<OpenAIBatch | null> => {
    let found: OpenAIBatch;
    try { found = await call(); } catch { return null; }
    const why = batchMismatch(found, sentOf(batch));
    if (why) throw new Mismatch(`OpenAI returned a batch that is not this run's: ${why}`);
    batch.status = found.status;
    return found;
  };
  let current: OpenAIBatch | null;
  try {
    current = await verified(() => client.retrieve(id));
    if (!current || !BATCH_ENDED.has(current.status)) {
      if (!overdue) return { batch, reviews: null };
      current = (await verified(() => client.cancel(id))) ?? current;
      const giveUp = now().getTime() + (options.graceMs ?? 10 * 60_000);
      while ((!current || !BATCH_ENDED.has(current.status)) && now().getTime() < giveUp) {
        await sleep(Math.min(options.pollMs ?? 15_000, Math.max(0, giveUp - now().getTime())));
        current = (await verified(() => client.retrieve(id))) ?? current;
      }
      if (!current || !BATCH_ENDED.has(current.status)) return { batch, reviews: null };
    }
  } catch (error) {
    if (error instanceof Mismatch) return mismatched(batch, config, error.message);
    throw error;
  }
  const read = await readEnded(client, current, effortsOf(batch), batch.model);
  if (read?.mismatch) return mismatched(batch, config, `The batch's results are not this run's: ${read.mismatch}`);
  return read ? final(read.outcomes, "No result line was read for this review") : { batch, reviews: null };
}
