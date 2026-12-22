// =============================================================================
// MEMO LANE
// Rewrites the reviewed memos a rule has withdrawn (npm run memos:stale), and
// only those, in four phases, each a step of .github/workflows/memos.yml:
//   plan     no keys. Decides whether to call anything at all, which memos to
//            attempt within the spending caps, and plants three faults.
//   draft    the Anthropic key only. Claude Sonnet 5.6 drafts each memo through
//            Batches with the in-app prompt, its facts numbered, and writes
//            each figure's fact id after it; code checks each draft and its
//            ids, and keeps it without them; a draft that fails is redrafted
//            once, told what failed.
//   review   the OpenAI key only. The reviewer reads the three planted memos
//            and each draft that passed, and returns approve, edits or reject:
//            by default in one OpenAI batch, at half price, which this run
//            waits for until its deadline and a later run collects otherwise;
//            or one synchronous request each, planted memos first.
//   assemble no keys. Applies edits, checks again, and publishes nothing if a
//            planted fault got through or more than 20% of the memos failed.
// Nothing here touches the network or the disk: run.ts does, and tests drive
// these functions with mock providers.
// =============================================================================

import { createHash } from "node:crypto";
import { MEMO_SYSTEM, MemoSchema, memoUserMessage, promptText, type Fact, type Memo } from "../../src/ai/memo";
import { memoText } from "../../src/ai/memoText";
import { digestOf, reviewKey, type SavedBrief } from "../../src/workspace/brief";
import type { MemoBasis } from "../../src/workspace/datedMemo";
import type { SavedRecord } from "../../src/workspace/memoSet";
import { affordable, allowance as allowanceOf, charged, draftCeiling, NO_USAGE, reviewCeiling, type Allowance, type TokenUsage } from "./budget";
import { monthOf } from "./ledger";
import { checkDraft, checkMarkedDraft, factId, hasFactMarker, MAX_CHARS, problemLines, publicDetail, SHAPE, type Evidence, type Problem } from "./checks";
import { collectionPrice, reviewEfforts, type Effort, type LaneConfig, type ReviewMode, type Reviewer } from "./config";
import { oneOfEach, plantFaults, REVIEW_RULE, type Candidate, type Fault } from "./planted";
import { pilotReport, type CanaryResult, type PilotPair, type PilotReport, type ReviewBilling } from "./pilot";
import { applyEdits, readVerdict, REVIEW_SYSTEM, reviewUserMessage, type Verdict } from "./review";
import { RETRYABLE, type Billing, type DraftProvider, type FailureKind, type Job, type Outcome, type ReviewProvider, type Usage } from "./providers/types";
import { BATCH_ENDED, BATCH_ID, batchCreateFailure, batchLine, batchMismatch, readBatchRows, type OpenAIBatch, type ReviewBatchClient, type SentBatch } from "./providers/openai";
import { storedEvidence } from "../../src/workspace/datedMemo";

// --- Inputs -------------------------------------------------------------------------------------------------------

/** What a new memo for one withdrawn issuer is written from and pinned on (scripts/briefs.ts --stale, `rewrite`). */
export interface RewriteInput {
  kind: string; company: string; ticker: string; asOf: string; facts: Fact[];
  /** The evidence key; its SHA-256 is `digest`. */
  evidence: string; digest: string; basis: MemoBasis;
}

/** The output of `npm run --silent memos:stale`. */
export interface StaleList {
  /** The historical memo set and the rewritten set served in its place (src/workspace/memoSet.ts). */
  memos: string;
  rewritten?: string;
  reviewedClose: string | null;
  dated: string[];
  stale: Record<string, { since: string; reasons: { code: string; detail: string }[] }>;
  unbound: string[];
  rewrite: Record<string, RewriteInput>;
}

export type { SavedRecord };

const evidenceOf = (input: RewriteInput): Evidence => ({ company: input.company, ticker: input.ticker, asOf: input.asOf, facts: input.facts });

// --- Plan ---------------------------------------------------------------------------------------------------------

/**
 * One memo to attempt, with the evidence digest and the basis it is drafted from: a later run that collects its review
 * publishes it only if the data still gives exactly that evidence and basis.
 */
/**
 * A memo the plan attempts: `digest` and `basis` pin the evidence it is drafted from, and `evidence` is that evidence,
 * kept so a later run can recompute the exact review requests a batch left running sent (`batchRequestsProblem`).
 */
export interface PlanJob { id: string; ticker: string; since: string; reasons: string[]; digest: string; basis: string; evidence: Evidence }
export interface PlantedJob { id: string; ticker: string; fault: Fault; planted: string; evidence: Evidence; memo: Memo }

export interface Plan {
  schema: 1;
  /** go: call the models. stop: call nothing; `reasons` says why. */
  decision: "go" | "stop";
  reasons: string[];
  month: string;
  allowance: Allowance | null;
  /** The most the planned first attempts could cost; retries are paid only from what is left of the allowance. */
  ceiling: number;
  jobs: PlanJob[];
  deferred: { ticker: string; reason: string }[];
  planted: PlantedJob[];
}

export interface PlanInput {
  config: LaneConfig;
  stale: StaleList;
  /**
   * The historical Dec 11 set (src/workspace/memoSet.ts), fixed by checksum: the planted memos come from it, whatever
   * has since been withdrawn or rewritten, so a run can always plant its three faults.
   */
  historical: Record<string, SavedRecord>;
  /** Each historical memo's issuer name at its close, from the Dec 11 basis file. */
  names: Record<string, string>;
  keys: { anthropic: boolean; openai: boolean };
  /** Month-to-date spend from the ledger; null when it could not be read, undefined when not read. */
  monthToDate?: number | null;
  /** An earlier memo proposal still open, if any. */
  openProposal?: string | null;
  /** Why the data this run would write from may change under it (main moved, a data refresh running), if it may. */
  unsettled?: string | null;
  seed: string;
  month: string;
}

/**
 * The rules code checks in every draft (checks.ts), stated after the facts so the drafter has them before its first
 * attempt and not only from a failed one. The Dec 18, 2026 pilot's drafts copied figures from the facts but lost what
 * the checks read: the sign of an accounting negative, or the measure and case of the figure. So each figure now
 * carries the id of the fact it is copied from, which code holds to the fact the reader links the figure to
 * (checkMarkedDraft), and the drafter is told to describe each figure in its fact's own words. The shape is the
 * checks' own (SHAPE).
 */
export const LANE_RULES = [
  "Code checks this note before anyone reviews it, and a note that breaks any of these rules is not published:",
  "- Each fact above begins with its id in square brackets: [F1] is the first fact. Every number you write in digits, except in a date or a year, is a figure copied from one fact: " +
    "write that fact's id right after the figure, after its scale word if it has one, as in \"$74,878 million [F2]\", \"(3.8%) [F28]\" or \"9.4x [F43]\" (these ids are only examples). " +
    "Give every figure its own id, each end of a range included: \"$149.59 [F41] to $393.21 [F41]\". Write a count that no fact gives in words (\"two methods\", \"five years\"); " +
    "the digits in a name such as 3M take no id. The ids are removed before anyone reads the note, so every sentence must read correctly without them.",
  "- Every figure is one of the facts, copied exactly as the fact writes it, with its sign, parentheses, currency, scale and unit: a fact of (3.8%) is written (3.8%), and $(723) million is written $(723) million. " +
    "Never round, rescale or compute a figure, and never state a difference, ratio or change between two figures: no gap, sum, average or ratio unless a fact states that figure.",
  "- Describe each figure as its fact's label does, in the same clause and before the figure: its measure, and its case, year or period when the label names one, " +
    "as in \"the final-year EBITDA margin of 17.1% [F23]\", \"the share price of $222.15 [F7]\" or \"a WACC of 7.97% [F12]\". " +
    "A clause runs to the next comma, semicolon, \"and\", \"while\", \"but\" or figure, and a figure's clause names no other measure, case or period, before the figure or after it: " +
    "write \"the LTM EBITDA margin of 17.6% [F4], which the base case takes to a final-year EBITDA margin of 17.1% [F23]\", not \"the LTM EBITDA margin of 17.6% [F4] falls to the base case's 17.1% [F23]\". " +
    "A figure taken from a note, caveat or other sentence among the facts keeps that sentence's meaning, and its clause names no measure such as revenue, EBITDA or a margin, as in \"the market pays 194.2x [F8]\".",
  "- Write a date only as the close or a fact gives it, as \"Dec 7, 2026\" or 2026-12-07, and name no other date, month or year. Dates and years take no id.",
  `- Exactly ${SHAPE.sections} sections of ${SHAPE.paragraphs} paragraphs each, at least ${SHAPE.minWords} words across the sections, 1 to ${SHAPE.maxCaveats} caveats, ` +
    `and at most ${SHAPE.maxWords} words and ${SHAPE.maxChars.toLocaleString("en-US")} characters in all. The ids do not count toward these limits. No Markdown.`,
].join("\n");

/**
 * The in-app request (src/ai/memo.ts, unchanged) with each fact's id before it: "- [F7] Share price, Dec 18, 2026:
 * $222.15". Every fact is one line of the facts block, whatever it says (`promptText`), so its id is its line number.
 */
export function requestWithIds(input: Pick<RewriteInput, "company" | "ticker" | "asOf" | "facts">): string {
  const request = memoUserMessage({ company: input.company, ticker: input.ticker, asOf: input.asOf, facts: input.facts });
  const open = "\n\n<<<FACTS\n", close = "\nFACTS>>>";
  const start = request.indexOf(open) + open.length, end = request.lastIndexOf(close);
  const lines = request.slice(start, end).split("\n");
  if (start < open.length || end < start || lines.length !== input.facts.length || lines.some((line) => !line.startsWith("- "))) {
    throw new Error(`The facts for ${input.ticker} are not one line each`);
  }
  return request.slice(0, start) + lines.map((line, i) => `- ${factId(i)} ${line.slice(2)}`).join("\n") + request.slice(end);
}

/** What the drafter is sent for one memo: the in-app request with fact ids, the lane's rules and, for a redraft, what failed. */
export const draftRequest = (input: Pick<RewriteInput, "company" | "ticker" | "asOf" | "facts">, feedback?: string[]) =>
  requestWithIds(input) + "\n\n" + LANE_RULES +
  // A problem quotes the earlier draft, so it is kept to one line the same way a fact is.
  (feedback?.length ? `\n\nAn earlier draft from these facts broke these rules. Write a new note that does not:\n${feedback.map((line) => "- " + promptText(line)).join("\n")}` : "");

/** The decision whether to call anything, and which memos to attempt. Calls nothing. */
export function plan(input: PlanInput): Plan {
  const { config, stale } = input;
  const base = { schema: 1 as const, month: input.month, allowance: null, ceiling: 0, jobs: [], planted: [] };
  const held = Object.keys(stale.stale).filter((ticker) => !stale.rewrite[ticker]).sort()
    .map((ticker) => ({ ticker, reason: "withheld pending SEC review: no memo until the hold clears" }));
  const stop = (...reasons: string[]): Plan => ({ ...base, decision: "stop", reasons, deferred: held });

  if (!config.enabled) return stop(`Paid AI is off (${config.reason}). No calls were made.`);
  const missing = [!input.keys.anthropic && "ANTHROPIC_API_KEY", !input.keys.openai && "OPENAI_API_KEY"].filter(Boolean);
  if (missing.length) return stop(`No ${missing.join(" or ")} in the memo-ai environment. No calls were made.`);
  const candidates = Object.values(stale.rewrite)
    .sort((a, b) => stale.stale[a.ticker]!.since.localeCompare(stale.stale[b.ticker]!.since) || a.ticker.localeCompare(b.ticker));
  if (!candidates.length) return stop("No withdrawn memo to rewrite.");
  if (!config.drafter.price) return stop(`No price is known for ${config.drafter.model}. No calls were made.`);
  if (!config.reviewer.price) {
    return stop(`No price is configured for the reviewer ${config.reviewer.model}. Set DEEPVALUE_MEMO_REVIEWER_PRICE to ${config.reviewer.model}:<input>/<output> dollars per million tokens. No calls were made.`);
  }
  if (input.openProposal) return stop(`An earlier memo proposal is still open (${input.openProposal}). Merge or close it first. No calls were made.`);
  if (input.unsettled) return stop(`${input.unsettled}. No calls were made.`);
  if (input.monthToDate === null || input.monthToDate === undefined) return stop("This month's spend could not be read from the ledger. No calls were made.");

  // Three planted faults, from the historical set: independent of what is withdrawn now (all 500 may be).
  const planted = plantFaults(historicalPool(input.historical, input.names), input.seed);
  if (!planted) return stop("Three faults could not be planted. No calls were made.");
  const plantedJobs: PlantedJob[] = planted.map((p, n) => ({ id: `p${n + 1}`, ticker: p.ticker, fault: p.fault, planted: p.planted, evidence: p.evidence, memo: p.memo }));

  const budget = allowanceOf(config.runCap, config.monthCap, input.monthToDate);
  // A comparison pilot reviews every memo, planted ones included, once at each effort: each review is reserved in full.
  const efforts = reviewEfforts(config).length;
  const fixed = efforts * plantedJobs.reduce((sum, p) => sum + reviewCeiling(config.reviewer, REVIEW_SYSTEM, reviewUserMessage(p.evidence, p.memo)), 0);
  const costs = candidates.slice(0, config.maxMemos).map((c) => draftCeiling(config.drafter, MEMO_SYSTEM, draftRequest(c)) + efforts * reviewReserve(config, evidenceOf(c)));
  const n = affordable(costs, fixed, budget.dollars);
  const deferred = [
    ...candidates.slice(n).map((c, k) => ({ ticker: c.ticker, reason: n + k >= config.maxMemos ? `over the run's limit of ${config.maxMemos} memos` : "spending cap: left dated or withdrawn for a later run" })),
    ...held,
  ];
  if (n === 0) {
    return { ...base, decision: "stop", allowance: budget, deferred, reasons: [
      `Spending cap reached: the first memo and the planted checks could cost up to $${(fixed + (costs[0] ?? 0)).toFixed(2)}, and this run may spend $${budget.dollars.toFixed(2)} (run cap $${config.runCap}, month cap $${config.monthCap}, spent this month $${budget.monthToDate.toFixed(2)}). No calls were made.`] };
  }
  const jobs = candidates.slice(0, n).map((c, k) => ({ id: `m${String(k + 1).padStart(3, "0")}`, ticker: c.ticker, since: stale.stale[c.ticker]!.since,
    reasons: stale.stale[c.ticker]!.reasons.map((r) => r.code), digest: c.digest, basis: basisKey(c), evidence: evidenceOf(c) }));
  return { ...base, decision: "go", reasons: [], allowance: budget, ceiling: fixed + costs.slice(0, n).reduce((a, b) => a + b, 0), jobs, deferred, planted: plantedJobs };
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
/** What a rewrite is pinned on besides its evidence: its basis, as a hash. */
export const basisKey = (input: RewriteInput) => sha256(JSON.stringify(input.basis));

/**
 * The historical memos a fault can be planted in: each one verified as it was reviewed (its evidence hashes to its
 * digest, its review digest verifies over the issuer, evidence digest, date, attribution and text, and its evidence
 * reads back), with its issuer's name at that close. plantFaults then uses only those that pass every check as they are.
 */
export function historicalPool(historical: Record<string, SavedRecord>, names: Record<string, string>): Candidate[] {
  const pool: Candidate[] = [];
  for (const [ticker, record] of Object.entries(historical)) {
    if (!record.model || !record.reviewedBy || !names[ticker] || record.basis !== undefined) continue;
    if (typeof record.evidence !== "string" || sha256(record.evidence) !== record.digest || record.reviewDigest !== sha256(reviewKey(ticker, record))) continue;
    const stored = storedEvidence(record.evidence);
    if (stored?.ticker === ticker) pool.push({ ticker, memo: record.memo, evidence: { company: names[ticker]!, ticker, asOf: stored.asOf, facts: stored.facts } });
  }
  return pool;
}

/** A placeholder for pricing a review before the draft exists. */
const EMPTY_MEMO: Memo = { headline: "", summary: "", sections: [], caveats: [] };

/**
 * The most a memo's review can cost before the memo exists: its evidence, and the longest memo the checks pass, at six
 * bytes a character (the most JSON escaping takes, \u0000) and 2,000 bytes for the numbered parts the checks allow. The
 * review itself is priced again on its exact text before it is sent.
 */
export function reviewReserve(config: LaneConfig, evidence: Evidence): number {
  if (!config.reviewer.price) return Infinity;
  return reviewCeiling(config.reviewer, REVIEW_SYSTEM, reviewUserMessage(evidence, EMPTY_MEMO)) + (MAX_CHARS * 6 + 2000) * config.reviewer.price.input / 1e6;
}

// --- Draft --------------------------------------------------------------------------------------------------------

/**
 * One attempt at a memo. Every draft keeps its text as the drafter wrote it, fact ids included (`memo`), never sent on
 * or published, so a run's drafts can be checked again offline (`run.ts replay`): the Dec 18, 2026 pilot kept only the
 * failures. A record's own `memo` is the draft that passed, without its ids: what is reviewed and published.
 */
export interface Attempt { kind: "ok" | "checks" | FailureKind | "cap"; detail: string[]; memo?: Memo }
export interface DraftRecord { id: string; ticker: string; status: "drafted" | "failed"; memo?: Memo; attempts: Attempt[] }
/**
 * `spent` is what the requests cost: their reported usage, and for each request whose billing is unknown its
 * ceiling (`unknown` counts those). It is what the ledger records, so an unknown request is never released.
 */
export interface Spend { spent: number; usage: TokenUsage; unknown: { requests: number; dollars: number } }
/** `factIds`: the drafts were asked for with fact ids and checked with them (checkMarkedDraft); absent before that. */
export interface DraftState extends Spend { schema: 1; factIds?: true; records: DraftRecord[]; note?: string }

const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens,
  cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens, cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  ...(a.reasoningTokens !== undefined || b.reasoningTokens !== undefined ? { reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0) } : {}),
});

/** Adds one request to the spend: its reported cost, or its ceiling when what it was billed is unknown. Returns the amount. */
function charge(spend: Spend, price: { input: number; output: number }, usage: Usage, ceiling: number, discount = 1): number {
  const cost = charged(price, usage, ceiling, discount);
  if (usage) spend.usage = addUsage(spend.usage, usage);
  else spend.unknown = { requests: spend.unknown.requests + 1, dollars: spend.unknown.dollars + cost };
  spend.spent += cost;
  return cost;
}

const NO_SPEND = (): Spend => ({ spent: 0, usage: NO_USAGE, unknown: { requests: 0, dollars: 0 } });

export interface DraftOptions {
  deadline: Date;
  classify: (error: unknown) => { kind: FailureKind; message: string; billing: Billing };
  now?: () => Date;
}

export async function draft(p: Plan, inputs: Record<string, RewriteInput>, config: LaneConfig, provider: DraftProvider, options: DraftOptions): Promise<DraftState> {
  const state: DraftState = { schema: 1, factIds: true, records: [], ...NO_SPEND() };
  if (p.decision !== "go" || !p.allowance || !config.drafter.price) return { ...state, note: "Not run: the plan made no calls." };
  const price = config.drafter.price;
  const now = options.now ?? (() => new Date());
  const records = new Map(p.jobs.map((job) => [job.id, { id: job.id, ticker: job.ticker, status: "failed", attempts: [] } as DraftRecord]));
  // Every review this run could still make, at each effort a comparison pilot asks for, is held back from the
  // allowance before a redraft is paid for.
  const reviews = reviewEfforts(config).length * [...p.jobs.map((job) => reviewReserve(config, evidenceOf(inputs[job.ticker]!))),
    ...p.planted.map((x) => reviewCeiling(config.reviewer, REVIEW_SYSTEM, reviewUserMessage(x.evidence, x.memo)))].reduce((a, b) => a + b, 0);

  const run = async (jobs: { job: PlanJob; feedback?: string[] }[], attempt: number) => {
    const batch: Job[] = jobs.map(({ job, feedback }) => ({ id: `${job.id}-a${attempt}`, system: MEMO_SYSTEM, user: draftRequest(inputs[job.ticker]!, feedback) }));
    // The allowance is the plan's month's: nothing is sent once the billing month has changed.
    if (monthOf(now()) !== p.month) {
      for (const { job } of jobs) records.get(job.id)!.attempts.push({ kind: "cap", detail: ["Not sent: the billing month changed during the run"] });
      return [];
    }
    let outcomes: Outcome[];
    try {
      outcomes = await provider.draft(batch, options.deadline);
    } catch (error) {
      // The batch was not created, or may have been: then every request in it counts at its ceiling.
      const { kind, message, billing } = options.classify(error);
      outcomes = batch.map((b) => ({ id: b.id, ok: false, kind, message, usage: billing === "none" ? NO_USAGE : null }));
    }
    const retry: { job: PlanJob; feedback?: string[] }[] = [];
    for (const [n, { job }] of jobs.entries()) {
      const sent = batch[n]!;
      const outcome = outcomes.find((o) => o.id === sent.id) ??
        { id: sent.id, ok: false as const, kind: "timeout" as const, message: "No outcome for this request", usage: null };
      charge(state, price, outcome.usage, draftCeiling(config.drafter, sent.system, sent.user), config.drafter.batchDiscount);
      const record = records.get(job.id)!;
      const unknown = outcome.usage === null ? ["billing unknown, counted at its ceiling"] : [];
      if (!outcome.ok) {
        record.attempts.push({ kind: outcome.kind, detail: [outcome.message, ...unknown] });
        if (RETRYABLE.has(outcome.kind)) retry.push({ job });
        continue;
      }
      // The draft with its fact ids; every check but the ids' own reads it without them.
      const check = checkMarkedDraft(outcome.value, evidenceOf(inputs[job.ticker]!));
      if (check.ok) {
        record.status = "drafted";
        // The parsed memo without its ids, which is what is reviewed and published: anything the model added beyond
        // the schema is dropped, never stored. The attempt keeps the draft as written, ids and all.
        record.memo = check.memo!;
        record.attempts.push({ kind: "ok", detail: unknown, memo: MemoSchema.parse(outcome.value) });
      } else {
        const failed = MemoSchema.safeParse(outcome.value);
        record.attempts.push({ kind: "checks", detail: [...problemLines(check.problems), ...unknown], ...(failed.success ? { memo: failed.data } : {}) });
        retry.push({ job, feedback: problemLines(check.problems) });
      }
    }
    return retry;
  };

  const retry = await run(p.jobs.map((job) => ({ job })), 1);
  if (retry.length) {
    // A redraft batch is sent only with time left to finish it: one cancelled at the deadline may still be billed.
    const time = options.deadline.getTime() - now().getTime();
    if (time < config.minimumBatchMinutes * 60_000) {
      for (const { job } of retry) records.get(job.id)!.attempts.push({ kind: "timeout", detail: ["No redraft: too little time before the drafting deadline"] });
    } else {
      // One redraft each, as many as fit in what is left once every review is held back.
      const left = p.allowance.dollars - state.spent - reviews;
      const costs = retry.map(({ job, feedback }) => draftCeiling(config.drafter, MEMO_SYSTEM, draftRequest(inputs[job.ticker]!, feedback)));
      const n = affordable(costs, 0, left);
      for (const { job } of retry.slice(n)) records.get(job.id)!.attempts.push({ kind: "cap", detail: ["No redraft: the spending cap leaves no room for it"] });
      if (n) await run(retry.slice(0, n), 2);
    }
  }
  state.records = [...records.values()];
  return state;
}

// --- Review -------------------------------------------------------------------------------------------------------

/**
 * One review: its outcome, the reasoning effort it was asked for and the reasoning tokens it used, when the API
 * reported them (all attempts together).
 */
export interface ReviewRecord { id: string; ticker: string; planted: boolean; status: "reviewed" | "failed" | "skipped"; verdict?: Verdict; attempts: Attempt[];
  effort?: Effort; reasoningTokens?: number;
  /** The digest of the exact request the verdict answers (`reviewDigest`): assemble publishes only on a match. */
  digest?: string;
  /**
   * In a comparison pilot's batch only: what the request was charged (its reported cost, or its ceiling when its
   * billing is unknown), the usage it reported (null when unknown), and what is known of its billing. The pilot
   * report measures each effort from these. Without a comparison, a record is exactly as it was before the pilot.
   */
  cost?: number; usage?: TokenUsage | null; billing?: ReviewBilling }

/**
 * The digest of one review request: the reviewer's instructions and the text it reviews (the evidence and the memo),
 * the model and effort asked for, and the basis the memo is pinned on ("planted" for a planted memo). A verdict counts
 * only for the request it was given for: assemble recomputes this from the draft, the evidence and the basis it
 * publishes, and refuses any review whose digest differs.
 */
export const reviewDigest = (x: { id: string; ticker: string; model: string; effort: Effort; user: string; basis: string }) =>
  sha256(JSON.stringify(["memo-review/1", x.id, x.ticker, x.model, x.effort, REVIEW_SYSTEM, x.user, x.basis]));
/** A batch request's custom_id: unique to the run and attempt that sent it, and carrying its request's digest. */
export const batchCustomId = (run: string, attempt: string, id: string, digest: string) => `r${run}-a${attempt}-${id}-${digest.slice(0, 32)}`;
const PLANTED_BASIS = "planted";
export interface ReviewState extends Spend {
  schema: 1; records: ReviewRecord[]; note?: string;
  /** How the reviews were made: the mode, model and effort, and the batch's id in batch mode. */
  mode?: ReviewMode; model?: string; effort?: Effort; batch?: string | null;
  /**
   * A comparison pilot's second reviews, at `effort`: recorded and measured, never read for publication. The spend
   * above includes them; `byEffort` splits it.
   */
  comparison?: { effort: Effort; records: ReviewRecord[] };
  /** In a batch: what each effort's reviews cost, the reviewer's own effort first. */
  byEffort?: EffortSpend[];
}
/** One effort's share of a batch's spend: its requests, their cost and reported usage, and those of unknown billing. */
export interface EffortSpend extends Spend { effort: Effort; requests: number }

/** Runs the tasks with at most `limit` at once, in order of starting. */
async function pool<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]!();
    }
  }));
  return results;
}

export interface ReviewOptions { deadline?: Date; now?: () => Date }

export async function review(p: Plan, drafts: DraftState, inputs: Record<string, RewriteInput>, config: LaneConfig, provider: ReviewProvider,
  options: ReviewOptions = {}): Promise<ReviewState> {
  const now = options.now ?? (() => new Date());
  const effort = config.reviewer.effort;
  const state: ReviewState = { schema: 1, records: [], ...NO_SPEND(), mode: "sync", model: config.reviewer.model, effort, batch: null };
  const price = config.reviewer.price;
  if (p.decision !== "go" || !p.allowance || !price) return { ...state, note: "Not run: the plan made no calls." };
  let spent = drafts.spent;

  const reviewOne = async (id: string, ticker: string, planted: boolean, evidence: Evidence, memo: Memo, basis: string): Promise<ReviewRecord> => {
    const job: Job = { id, system: REVIEW_SYSTEM, user: reviewUserMessage(evidence, memo) };
    const record: ReviewRecord = { id, ticker, planted, status: "failed", attempts: [], effort,
      digest: reviewDigest({ id, ticker, model: config.reviewer.model, effort, user: job.user, basis }) };
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (options.deadline && now() >= options.deadline) {
        record.attempts.push({ kind: "timeout", detail: ["Not started before the review deadline"] });
        return record;
      }
      if (monthOf(now()) !== p.month) {
        record.attempts.push({ kind: "cap", detail: ["Not sent: the billing month changed during the run"] });
        return record;
      }
      // Reserved before the call, so concurrent reviews can never together pass the allowance.
      const ceiling = reviewCeiling(config.reviewer, job.system, job.user);
      if (!(spent + ceiling <= p.allowance!.dollars)) {
        record.attempts.push({ kind: "cap", detail: ["No review: the spending cap leaves no room for it"] });
        return record;
      }
      spent += ceiling;
      const outcome = await provider.review(job);
      // A request whose billing is unknown keeps its whole reservation: it is never released for another review.
      spent += charge(state, price, outcome.usage, ceiling) - ceiling;
      if (outcome.usage?.reasoningTokens !== undefined) record.reasoningTokens = (record.reasoningTokens ?? 0) + outcome.usage.reasoningTokens;
      const unknown = outcome.usage === null ? ["billing unknown, counted at its ceiling"] : [];
      if (outcome.ok) {
        const read = readVerdict(outcome.value);
        if (read.ok) {
          record.status = "reviewed";
          record.verdict = read.verdict;
          record.attempts.push({ kind: "ok", detail: unknown });
          return record;
        }
        record.attempts.push({ kind: "invalid", detail: [read.reason, ...unknown] });
        continue;
      }
      record.attempts.push({ kind: outcome.kind, detail: [outcome.message, ...unknown] });
      if (!RETRYABLE.has(outcome.kind)) return record;
    }
    return record;
  };

  const drafted = drafts.records.filter((r) => r.status === "drafted" && r.memo && p.jobs.some(job => job.id === r.id));
  if (!drafted.length) return { ...state, note: "No drafts passed the checks." };
  // The planted memos first: unless the reviewer rejects each one for its fault, nothing can publish, so no new memo
  // is reviewed.
  const planted = await pool(p.planted.map((x) => () => reviewOne(x.id, x.ticker, true, x.evidence, x.memo, PLANTED_BASIS)), config.reviewer.concurrency);
  state.records.push(...planted);
  const missed = p.planted.filter((x, n) => !rejectedFor(planted[n]!, x.fault));
  if (missed.length || !oneOfEach(p.planted.map((x) => x.fault))) {
    state.note = "A planted fault was not rejected for its fault, so no new memo was reviewed.";
    state.records.push(...drafted.map((r) => ({ id: r.id, ticker: r.ticker, planted: false, status: "skipped" as const, attempts: [] })));
    return state;
  }
  const basisOf = (id: string) => p.jobs.find((job) => job.id === id)!.basis;
  state.records.push(...await pool(drafted.map((r) => () => reviewOne(r.id, r.ticker, false, evidenceOf(inputs[r.ticker]!), r.memo!, basisOf(r.id))), config.reviewer.concurrency));
  return state;
}

/** The reviewer caught a planted fault: an outright rejection that names the rule the fault breaks. */
const rejectedFor = (record: ReviewRecord | undefined, fault: Fault) =>
  record?.status === "reviewed" && record.verdict?.verdict === "reject" && record.verdict.rules.includes(REVIEW_RULE[fault]);

// --- Review through a batch ---------------------------------------------------------------------------------------

/**
 * One review in a batch: its review record's id, the most it can cost (reserved before sending), the digest of the
 * exact request (`reviewDigest`) and the custom_id it was sent under (`batchCustomId`). `effort` marks a comparison
 * pilot's second review of the same memo, at the batch's `compare` effort; the reviewer's own reviews have none.
 */
export interface BatchRequest { id: string; ticker: string; planted: boolean; ceiling: number; digest: string; customId: string; effort?: Effort }
/** What a request is known by within its batch: its id, and for a comparison review the effort too (`m001-low`). */
export const requestKey = (r: { id: string; effort?: Effort }) => (r.effort ? `${r.id}-${r.effort}` : r.id);

/**
 * A review batch as the run that sent it records it, before each call and after: enough for this run or a later one
 * to collect it, and to count what it may have cost. `created` is "yes" once `batch` names it, and "unknown" when
 * the create may have made a batch whose id the lane never learned (its requests then count at their ceilings).
 */
export interface ReviewBatch {
  schema: 1;
  run: string; attempt: string; month: string;
  /** When the requests were sent (ISO). The Batch API finishes or expires a batch within 24 hours of it. */
  submitted: string;
  model: string; effort: Effort;
  /** A comparison pilot's second effort: every memo in the batch is also reviewed at it. */
  compare?: Effort;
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
 * The reviews one batch sends: the three planted memos, then each draft that passed, each priced at its ceiling on
 * its exact text and sent only while what is left of the allowance after the drafts covers it. Unless all three
 * planted reviews fit, nothing is sent: a run that cannot test the reviewer publishes nothing. In a comparison pilot
 * each memo is reviewed at both efforts, with a digest and custom_id of its own for each: both reviews fit or neither
 * is sent.
 */
export function reviewBatchRequests(p: Plan, drafts: DraftState, inputs: Record<string, RewriteInput>, config: LaneConfig, now: Date,
  ref: { run: string; attempt: string } = { run: "0", attempt: "1" }): { jobs: Job[]; requests: BatchRequest[]; unsent: ReviewRecord[] } {
  const efforts = reviewEfforts(config);
  const items = [
    ...p.planted.map((x) => ({ id: x.id, ticker: x.ticker, planted: true, evidence: x.evidence, memo: x.memo, basis: PLANTED_BASIS })),
    ...drafts.records.filter((r) => r.status === "drafted" && r.memo && p.jobs.some((job) => job.id === r.id)).map((r) => ({ id: r.id, ticker: r.ticker, planted: false,
      evidence: evidenceOf(inputs[r.ticker]!), memo: r.memo!, basis: p.jobs.find((job) => job.id === r.id)!.basis })),
  ];
  if (!items.some(item => !item.planted)) return { jobs: [], requests: [], unsent: [] };
  const unsentOf = (x: { id: string; ticker: string; planted: boolean }, detail: string, kind: Attempt["kind"] = "cap") =>
    efforts.map((effort): ReviewRecord => ({ id: x.id, ticker: x.ticker, planted: x.planted, status: "failed", attempts: [{ kind, detail: [detail] }], effort }));
  const unsentAll = (detail: string, kind: Attempt["kind"] = "cap") => ({ jobs: [], requests: [], unsent: items.flatMap((x) => unsentOf(x, detail, kind)) });
  if (p.decision !== "go" || !p.allowance || !config.reviewer.price) return { jobs: [], requests: [], unsent: [] };
  if (monthOf(now) !== p.month) return unsentAll("Not sent: the billing month changed during the run");
  const left = p.allowance.dollars - drafts.spent;
  let spent = 0;
  const jobs: Job[] = [], requests: BatchRequest[] = [], unsent: ReviewRecord[] = [];
  for (const x of items) {
    const user = reviewUserMessage(x.evidence, x.memo);
    const each = efforts.map((effort, n) => {
      const digest = reviewDigest({ id: x.id, ticker: x.ticker, model: config.reviewer.model, effort, user, basis: x.basis });
      const comparison = n > 0 ? { effort } : {};
      const customId = batchCustomId(ref.run, ref.attempt, requestKey({ id: x.id, ...comparison }), digest);
      const job: Job = { id: customId, system: REVIEW_SYSTEM, user };
      return { job, request: { id: x.id, ticker: x.ticker, planted: x.planted, ceiling: reviewCeiling(config.reviewer, job.system, job.user), digest, customId, ...comparison } };
    });
    const ceiling = each.reduce((sum, e) => sum + e.request.ceiling, 0);
    if (spent + ceiling <= left) {
      spent += ceiling;
      for (const e of each) { jobs.push(e.job); requests.push(e.request); }
    } else unsent.push(...unsentOf(x, "No review: the spending cap leaves no room for it"));
  }
  if (requests.filter((r) => r.planted).length !== p.planted.length * efforts.length) return unsentAll("No review: the spending cap leaves no room for the planted reviews");
  return { jobs, requests, unsent };
}

/**
 * The reviews of a batch from its result lines: each request charged its reported usage, or its ceiling when it has
 * no line (`final`: the batch ended, or will never be read again). No retry: a review that failed leaves its memo
 * withdrawn for the next run. A comparison pilot's second reviews go to `comparison`, never to `records`: only the
 * reviewer's own verdicts can publish, edit or block a memo.
 */
export function batchReviews(batch: ReviewBatch, outcomes: Map<string, Outcome>, config: LaneConfig, missing: string, kind: FailureKind = "timeout"): ReviewState {
  const compare = batch.compare;
  // A batch never created (its file not uploaded, or the create refused) reached OpenAI with none of its requests.
  const reached = batch.created !== "no";
  const isComparison = (r: { effort?: Effort }) => compare !== undefined && r.effort === compare;
  const state: ReviewState = { schema: 1, records: batch.unsent.filter((r) => !isComparison(r)), ...NO_SPEND(), mode: "batch", model: batch.model, effort: batch.effort, batch: batch.batch };
  const comparison: ReviewRecord[] = batch.unsent.filter(isComparison);
  const byEffort = new Map<Effort, EffortSpend>([batch.effort, ...(compare ? [compare] : [])].map((effort) => [effort, { effort, requests: 0, ...NO_SPEND() }]));
  const price = config.reviewer.price;
  if (!price) throw new Error("A review batch was sent with no price");
  for (const request of batch.requests) {
    const effort = request.effort ?? batch.effort;
    // Matched by the custom_id the request was sent under: unique to this run and attempt, and naming its digest.
    const outcome = outcomes.get(request.customId) ?? { id: request.customId, ok: false as const, kind, message: missing, usage: null };
    const cost = charge(state, price, outcome.usage, request.ceiling);
    const share = byEffort.get(effort)!;
    charge(share, price, outcome.usage, request.ceiling);
    share.requests++;
    const record: ReviewRecord = { id: request.id, ticker: request.ticker, planted: request.planted, status: "failed", attempts: [], effort, digest: request.digest };
    if (compare) Object.assign(record, { cost, usage: outcome.usage, billing: billingOf(outcome, reached) });
    if (outcome.usage?.reasoningTokens !== undefined) record.reasoningTokens = outcome.usage.reasoningTokens;
    const unknown = outcome.usage === null ? ["billing unknown, counted at its ceiling"] : [];
    if (outcome.ok) {
      const read = readVerdict(outcome.value);
      if (read.ok) {
        record.status = "reviewed";
        record.verdict = read.verdict;
        record.attempts.push({ kind: "ok", detail: unknown });
      } else record.attempts.push({ kind: "invalid", detail: [read.reason, ...unknown] });
    } else record.attempts.push({ kind: outcome.kind, detail: [outcome.message, ...unknown] });
    (isComparison(request) ? comparison : state.records).push(record);
  }
  // Planted first, then the memos in plan order (their ids sort so).
  const order = (a: ReviewRecord, b: ReviewRecord) => Number(b.planted) - Number(a.planted) || a.id.localeCompare(b.id);
  state.records.sort(order);
  if (compare) {
    state.byEffort = [...byEffort.values()];
    state.comparison = { effort: compare, records: comparison.sort(order) };
  }
  return state;
}

const hasTokens = (usage: TokenUsage) => usage.inputTokens + usage.outputTokens + usage.cachedInputTokens + usage.cacheWriteTokens > 0;

/** What is known of a batch request's billing, from its outcome (see ReviewBilling in scripts/memos/pilot.ts). */
function billingOf(outcome: Outcome, reached: boolean): ReviewBilling {
  if (outcome.usage === null) return "unknown";
  if (!reached) return "unsent";
  if (outcome.ok || hasTokens(outcome.usage)) return "reported";
  return outcome.kind === "expired" || outcome.kind === "canceled" ? "expired" : "failed";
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
  for (const file of [ended.output_file_id, ended.error_file_id]) {
    if (!file) continue;
    try { files.push(await client.content(file)); } catch { return null; }
  }
  const { outcomes, mismatch } = readBatchRows(files, ids, model);
  if (mismatch) return { outcomes: new Map(), mismatch };
  // A batch that failed validation ran nothing.
  if (ended.status === "failed") for (const id of ids.keys()) if (!outcomes.has(id)) outcomes.set(id, { id, ok: false, kind: "invalid-request", message: "The batch failed validation; nothing in it ran", usage: NO_USAGE });
  return { outcomes, mismatch: null };
}

const sentOf = (batch: ReviewBatch): SentBatch => ({ batch: batch.batch, inputFile: batch.inputFile, run: batch.run, attempt: batch.attempt, month: batch.month });
/** Each request's custom_id, with the effort it was sent at: a result line must answer at that effort. */
const effortsOf = (batch: ReviewBatch) => new Map(batch.requests.map((r) => [r.customId, r.effort ?? batch.effort]));

/**
 * Why a review batch record cannot be trusted to match what was sent, or null: a batch id not in OpenAI's form, a
 * request listed twice, or a custom_id that is not its request's (`batchCustomId` of the run, attempt, id and digest).
 * A comparison pilot's batch compares low against medium only, and holds one low review for each medium one, of the
 * same memo and so at the same ceiling.
 */
export function batchRecordProblem(batch: ReviewBatch): string | null {
  if (batch.created === "yes" && (!batch.batch || !BATCH_ID.test(batch.batch) || !batch.inputFile)) return "its batch id or input file is missing or malformed";
  if (batch.compare !== undefined && (batch.effort !== "medium" || batch.compare !== "low")) return "its comparison is not low effort against medium";
  const ids = new Set(batch.requests.map(requestKey)), custom = new Set(batch.requests.map((r) => r.customId));
  if (ids.size !== batch.requests.length || custom.size !== batch.requests.length) return "it lists a request twice";
  for (const r of batch.requests) {
    // Only a comparison pilot's batch has a second effort, and only that one.
    if (r.effort !== undefined && r.effort !== batch.compare) return `request ${requestKey(r)} is at an effort the batch was not sent at`;
    if (!/^[a-f0-9]{64}$/.test(r.digest ?? "") || r.customId !== batchCustomId(batch.run, batch.attempt, requestKey(r), r.digest)) return `request ${requestKey(r)}'s custom_id is not its own`;
  }
  if (batch.compare !== undefined) {
    const own = new Map(batch.requests.filter((r) => r.effort === undefined).map((r) => [r.id, r]));
    const second = batch.requests.filter((r) => r.effort !== undefined);
    const unpaired = second.find((r) => { const o = own.get(r.id); return !o || o.ticker !== r.ticker || o.planted !== r.planted || o.ceiling !== r.ceiling; });
    if (unpaired || second.length !== own.size) return `its ${batch.compare}-effort reviews are not one for each ${batch.effort}-effort review, on the same memo at the same ceiling`;
  }
  return null;
}

/**
 * Why a batch's requests are not exactly the ones its run's plan and drafts make, or null. Each request is recomputed
 * from the text it reviewed: a planted memo and its evidence from the plan, a draft from the drafts on the evidence
 * the plan kept for its job. Its digest must be that text's at the batch's model and the request's own effort, and
 * its ceiling that text's at the plan's reviewer. So no request's ceiling can be moved onto another's, whatever they
 * add up to, and the custom_id OpenAI answers under names exactly that text.
 */
export function batchRequestsProblem(p: Plan, drafts: DraftState, batch: ReviewBatch, reviewer: Reviewer): string | null {
  const textOf = (r: BatchRequest): { user: string; basis: string } | null => {
    if (r.planted) {
      const x = p.planted.find((x) => x.id === r.id && x.ticker === r.ticker);
      return x ? { user: reviewUserMessage(x.evidence, x.memo), basis: PLANTED_BASIS } : null;
    }
    const job = p.jobs.find((j) => j.id === r.id && j.ticker === r.ticker);
    const drafted = drafts.records.filter((d) => d.id === r.id && d.status === "drafted" && d.memo);
    return job?.evidence && drafted.length === 1 ? { user: reviewUserMessage(job.evidence, drafted[0]!.memo!), basis: job.basis } : null;
  };
  for (const r of batch.requests) {
    const text = textOf(r);
    if (!text) return `request ${requestKey(r)} is not one its run's plan and drafts make`;
    if (r.digest !== reviewDigest({ id: r.id, ticker: r.ticker, model: batch.model, effort: r.effort ?? batch.effort, ...text })) return `request ${requestKey(r)} is not for the text its run's plan and drafts give`;
    if (r.ceiling !== reviewCeiling(reviewer, REVIEW_SYSTEM, text.user)) return `request ${requestKey(r)}'s ceiling is not its own text's`;
  }
  return null;
}

/**
 * Sends the reviews as one batch and waits for it until the deadline. `save` is called with the batch's record
 * before every call and after it, so a step that is stopped mid-way leaves what it knew. Returns the reviews once the
 * batch has ended and its results are read, or null with the batch still running: a later run collects it (never
 * cancelled here, so finished work is not thrown away).
 */
export async function submitReviewBatch(p: Plan, drafts: DraftState, inputs: Record<string, RewriteInput>, config: LaneConfig, client: ReviewBatchClient,
  options: BatchTiming & { deadline: Date; run: string; attempt: string; save: (batch: ReviewBatch) => void }): Promise<{ batch: ReviewBatch; reviews: ReviewState | null }> {
  const now = options.now ?? (() => new Date());
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const { jobs, requests, unsent } = reviewBatchRequests(p, drafts, inputs, config, now(), { run: options.run, attempt: options.attempt });
  const batch: ReviewBatch = { schema: 1, run: options.run, attempt: options.attempt, month: p.month, submitted: now().toISOString(),
    model: config.reviewer.model, effort: config.reviewer.effort, ...(config.compare ? { compare: config.compare } : {}),
    created: "no", inputFile: null, batch: null, status: null, requests, unsent };
  const done = (outcomes: Map<string, Outcome>, missing: string, kind?: FailureKind) => ({ batch, reviews: batchReviews(batch, outcomes, config, missing, kind) });
  if (!requests.length) return done(new Map(), "Not sent");
  /** Why nothing may be created now, if it may not: the deadline has passed, or the billing month is no longer the plan's. */
  const late = (): { kind: Attempt["kind"]; detail: string } | null => now() >= options.deadline ? { kind: "timeout", detail: "Not sent: the review deadline had passed" }
    : monthOf(now()) !== p.month ? { kind: "cap", detail: "Not sent: the billing month changed during the run" } : null;
  const withdraw = (why: { kind: Attempt["kind"]; detail: string }) => {
    batch.unsent = [...batch.unsent, ...requests.map((r) => ({ id: r.id, ticker: r.ticker, planted: r.planted, status: "failed" as const,
      attempts: [{ kind: why.kind, detail: [why.detail] }], effort: r.effort ?? batch.effort }))];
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
    // Each line at its own request's effort: the reviewer's, or a comparison pilot's second one.
    batch.inputFile = (await client.upload(jobs.map((job, n) => batchLine({ ...config.reviewer, effort: requests[n]!.effort ?? config.reviewer.effort }, job)).join("\n") + "\n")).id;
  } catch (error) {
    return done(failed(batchCreateFailure(error, "upload")), "Not sent");
  }
  options.save(batch);
  // The upload may have taken long: the deadline and the billing month are checked again just before the batch is made.
  const after = late();
  if (after) return withdraw(after);
  let current: OpenAIBatch;
  try {
    current = await client.create(batch.inputFile, { run: options.run, attempt: options.attempt, month: p.month });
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
 * later. A batch still running past its window (`BATCH_WINDOW_MS`) is cancelled, and whatever has no result line by
 * the end of the grace period counts at its ceiling: the reviews are then final either way.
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
      if (!current || !BATCH_ENDED.has(current.status)) return final(new Map(), "The batch had not ended a day after it was sent");
    }
  } catch (error) {
    if (error instanceof Mismatch) return mismatched(batch, config, error.message);
    throw error;
  }
  const read = await readEnded(client, current, effortsOf(batch), batch.model);
  if (read?.mismatch) return mismatched(batch, config, `The batch's results are not this run's: ${read.mismatch}`);
  if (read) return final(read.outcomes, "No result line was read for this review");
  return overdue ? final(new Map(), "The batch's results could not be read a day after it was sent") : { batch, reviews: null };
}

// --- Assemble -----------------------------------------------------------------------------------------------------

/** pending: drafted, with its review in a batch still running. deferred: not attempted, or its data changed since. */
export type MemoOutcome = "rewritten" | "rejected" | "failed" | "deferred" | "pending";
export interface LaneResult {
  schema: 1;
  /** publish: open a proposal with `records`. none: publish nothing; `reasons` says why. */
  decision: "publish" | "none";
  reasons: string[];
  memos: { ticker: string; outcome: MemoOutcome; detail: string[] }[];
  /**
   * Each planted fault: whether the code checks fail it under its own rule, the reviewer's verdict, and whether the
   * reviewer caught it: rejected it outright, naming the rule the fault breaks. Edits never catch a planted fault.
   */
  planted: { fault: Fault; ticker: string; code: "caught" | "missed"; reviewer: "reject" | "edits" | "approve" | "not reviewed"; reviewerCaught: boolean }[];
  counts: { attempted: number; rewritten: number; rejected: number; failed: number; deferred: number; pending: number; dated: number; withdrawn: number };
  /** Spend includes, at its ceiling, every request whose billing is unknown (`unknown`). `byEffort`: a comparison pilot's reviews, split. */
  spend: { drafts: number; reviews: number; total: number; allowance: number | null; usage: { drafts: TokenUsage; reviews: TokenUsage };
    unknown: { requests: number; dollars: number }; byEffort?: EffortSpend[] };
  /** The most the planned first attempts could cost, reserved before any call: compare with `spend.total`. */
  reserved: number;
  /** How the reviews were made, and the run that collected them when it was not the one that drafted them. */
  review: { mode: ReviewMode; model: string; effort: Effort; batch: string | null; collected: { run: string; attempt: string } | null };
  /** Measured for the pilot: drafts the reviewer rejected, of those it reviewed; memos redrafted, of those attempted. */
  rates: { reviewed: number; reject: number | null; redraft: number | null };
  /** Reasoning tokens the reviews used, as the API reported them (null: none reported). */
  reasoning: { reviews: number; total: number; max: number } | null;
  /** A comparison pilot's report (scripts/memos/pilot.ts): measured and recorded only, never part of the decision. */
  pilot?: PilotReport;
  records: Record<string, SavedRecord>;
}

export interface AssembleInput {
  plan: Plan; drafts: DraftState; reviews: ReviewState; stale: StaleList; saved: Record<string, SavedRecord>;
  config: LaneConfig; savedOn: string;
  /** The earlier run that drafted these memos and sent their review batch, when a later run collects it. */
  collected?: { run: string; attempt: string } | null;
}

/** What a run measured about its reviews and drafts, for the pilot and the status. */
function measures(p: Plan, drafts: DraftState, reviews: ReviewState, rejected: number) {
  const memoReviews = reviews.records.filter((r) => !r.planted && r.status === "reviewed");
  const reported = reviews.records.filter((r) => r.reasoningTokens !== undefined).map((r) => r.reasoningTokens!);
  const redrafted = drafts.records.filter((r) => r.attempts.length > 1).length;
  return {
    rates: { reviewed: memoReviews.length, reject: memoReviews.length ? rejected / memoReviews.length : null, redraft: p.jobs.length ? redrafted / p.jobs.length : null },
    reasoning: reported.length ? { reviews: reported.length, total: reported.reduce((a, b) => a + b, 0), max: Math.max(...reported) } : null,
  };
}

const reviewOf = (reviews: ReviewState, config: LaneConfig, collected: AssembleInput["collected"]): LaneResult["review"] => ({
  mode: reviews.mode ?? config.reviewer.mode, model: reviews.model ?? config.reviewer.model, effort: reviews.effort ?? config.reviewer.effort,
  batch: reviews.batch ?? null, collected: collected ?? null,
});

export async function assemble(input: AssembleInput): Promise<LaneResult> {
  const { plan: p, drafts, reviews, stale, saved, config, savedOn } = input;
  const memos: LaneResult["memos"] = [];
  const records: Record<string, SavedRecord> = {};
  const reasons: string[] = [...p.reasons];
  // Headlines and summaries already in the set, other than the memos being replaced (memos:check refuses duplicates).
  const replaced = new Set(p.jobs.map((j) => j.ticker));
  const headlines = new Set(Object.entries(saved).filter(([t, r]) => !replaced.has(t) && r.model).map(([, r]) => r.memo.headline));
  const summaries = new Set(Object.entries(saved).filter(([t, r]) => !replaced.has(t) && r.model).map(([, r]) => r.memo.summary));

  // One draft and one review per request: a second record for one (two verdicts, say) is a conflict, and nothing publishes.
  const twice = (ids: string[]) => ids.filter((id, n) => ids.indexOf(id) !== n);
  const conflicts = [...new Set([...twice(drafts.records.map((r) => r.id)), ...twice(reviews.records.map((r) => r.id))])];
  if (conflicts.length) reasons.push(`Two records for one request (${conflicts.sort().join(", ")}), so none of their verdicts is trusted.`);
  /** The review of exactly this request, or undefined: its digest must be the one recomputed from what is published. */
  const mismatched: string[] = [];
  const reviewFor = (id: string, ticker: string, user: string, basis: string): ReviewRecord | undefined => {
    const record = reviews.records.find((r) => r.id === id);
    if (!record || record.status !== "reviewed") return record;
    if (record.digest !== reviewDigest({ id, ticker, model: config.reviewer.model, effort: config.reviewer.effort, user, basis })) {
      mismatched.push(id);
      return { ...record, status: "failed", verdict: undefined, attempts: [...record.attempts, { kind: "mismatch", detail: ["the verdict is not for this draft, evidence, basis, model and effort"] }] };
    }
    return record;
  };
  // A comparison pilot's reviews, checked the same way but only ever measured: a missing or mismatched one is left out
  // of the comparison, and never touches what is published.
  const compare = reviews.comparison && config.compare === reviews.comparison.effort ? reviews.comparison : null;
  /** The only review of a request, checked to answer exactly it; else a failed copy (or undefined with none). Pure. */
  const answering = (found: readonly ReviewRecord[], effort: Effort, id: string, ticker: string, user: string, basis: string): ReviewRecord | undefined => {
    const record = found[0];
    if (!record || record.status !== "reviewed") return record;
    const why = found.length > 1 ? "two reviews for one request"
      : record.digest !== reviewDigest({ id, ticker, model: config.reviewer.model, effort, user, basis }) ? "the verdict is not for this draft, evidence, basis, model and effort" : null;
    return why ? { ...record, status: "failed", verdict: undefined, attempts: [...record.attempts, { kind: "mismatch", detail: [why] }] } : record;
  };
  const comparedFor = (id: string, ticker: string, user: string, basis: string) => answering(compare?.records.filter((r) => r.id === id) ?? [], compare!.effort, id, ticker, user, basis);

  let changed = 0;
  for (const job of p.jobs) {
    const drafted = drafts.records.find((r) => r.id === job.id);
    const history = (drafted?.attempts ?? []).map((a) => `draft: ${a.kind}${a.detail.length ? " (" + a.detail.join("; ") + ")" : ""}`);
    const done = (outcome: MemoOutcome, ...detail: string[]) => memos.push({ ticker: job.ticker, outcome, detail: [...history, ...detail] });
    // Published only on exactly the evidence and basis it was drafted from (a later run may collect its review).
    const source = stale.rewrite[job.ticker];
    if (!source || source.digest !== job.digest || basisKey(source) !== job.basis) {
      changed++;
      done("deferred", "the data changed after it was drafted: it stays withdrawn for the next run");
      continue;
    }
    if (!drafted || drafted.status !== "drafted" || !drafted.memo) { done("failed", "no draft passed the code checks"); continue; }
    const reviewed = reviewFor(job.id, job.ticker, reviewUserMessage(evidenceOf(source), drafted.memo), job.basis);
    if (!reviewed || reviewed.status !== "reviewed" || !reviewed.verdict) {
      done("failed", `review: ${reviewed?.status ?? "not run"}${reviewed?.attempts.length ? " (" + reviewed.attempts.map((a) => a.kind + (a.detail.length ? ": " + a.detail.join("; ") : "")).join(", ") + ")" : ""}`);
      continue;
    }
    const verdict = reviewed.verdict;
    if (verdict.verdict === "reject") { done("rejected", `reviewer rejected: ${verdict.reasons.join("; ")}`); continue; }
    let memo = drafted.memo;
    if (verdict.verdict === "edits") {
      const edited = applyEdits(memo, verdict.edits);
      if (!edited.ok) { done("rejected", `reviewer's edits did not apply: ${edited.reason}`); continue; }
      memo = edited.memo;
    }
    if (hasFactMarker(memo, evidenceOf(source))) { done("rejected", "a fact id or square bracket remains after review"); continue; }
    const check = checkDraft(memo, evidenceOf(source));
    if (!check.ok) { done("rejected", `failed the code checks after review: ${problemLines(check.problems).join("; ")}`); continue; }
    if (headlines.has(memo.headline) || summaries.has(memo.summary)) { done("rejected", "repeats another memo's headline or summary"); continue; }
    headlines.add(memo.headline);
    summaries.add(memo.summary);
    records[job.ticker] = await sealed(job.ticker, source, memo, config, savedOn);
    done("rewritten", verdict.verdict === "edits" ? `reviewer edits applied (${verdict.edits.length})` : "reviewer approved");
  }

  // The planted faults: code must fail each under its own rule, and the reviewer must reject each, naming that rule.
  const planted: LaneResult["planted"] = p.planted.map((x) => {
    const reviewed = reviewFor(x.id, x.ticker, reviewUserMessage(x.evidence, x.memo), PLANTED_BASIS);
    const code = checkDraft(x.memo, x.evidence).problems.some((problem) => problem.rule === x.fault) ? "caught" as const : "missed" as const;
    const verdict = reviewed?.status === "reviewed" ? reviewed.verdict! : null;
    return { fault: x.fault, ticker: x.ticker, code, reviewer: verdict?.verdict ?? "not reviewed", reviewerCaught: rejectedFor(reviewed, x.fault) };
  });

  const attempted = p.jobs.length - changed;
  const rewritten = memos.filter((m) => m.outcome === "rewritten").length;
  const failures = attempted - rewritten;
  if (p.decision === "go") {
    if (!oneOfEach(planted.map((x) => x.fault))) reasons.push("The run did not plant exactly one figure, one comparison and one advice fault.");
    for (const x of planted) {
      if (x.code === "missed") reasons.push(`The planted ${x.fault} fault passed the code checks.`);
      if (x.reviewer === "approve") reasons.push(`The reviewer approved the planted ${x.fault} fault.`);
      if (x.reviewer === "not reviewed") reasons.push(`The planted ${x.fault} fault was not reviewed, so the reviewer is untested this run.`);
      if (x.reviewer === "edits") reasons.push(`The reviewer returned edits for the planted ${x.fault} fault instead of rejecting it.`);
      if (x.reviewer === "reject" && !x.reviewerCaught) reasons.push(`The reviewer rejected the planted ${x.fault} fault without naming rule ${REVIEW_RULE[x.fault]}, the rule it breaks.`);
    }
    if (mismatched.length) reasons.push(`The review of ${mismatched.join(", ")} is not of the request it answers (its digest differs), so nothing is published.`);
    if (attempted && failures / attempted > config.maxFailureShare) {
      reasons.push(`${failures} of ${attempted} memos failed, more than ${Math.round(config.maxFailureShare * 100)}%, so none is published.`);
    }
    if (!rewritten && !reasons.length) reasons.push(attempted ? "No memo passed review and the checks." : "The data changed for every memo after it was drafted.");
  }
  const publish = p.decision === "go" && rewritten > 0 && reasons.length === 0;
  // A memo that passed when the run as a whole published nothing is not rewritten: it stays withdrawn.
  if (!publish) for (const m of memos) if (m.outcome === "rewritten") { m.outcome = "failed"; m.detail.push("passed, but this run published nothing"); }
  for (const deferred of p.deferred) memos.push({ ticker: deferred.ticker, outcome: "deferred", detail: [deferred.reason] });
  const count = (o: MemoOutcome) => memos.filter((m) => m.outcome === o).length;
  const rejectedByReviewer = reviews.records.filter((r) => !r.planted && r.status === "reviewed" && r.verdict?.verdict === "reject").length;
  // Measured after the decision above, from records it never read. The population is every drafted memo whose reviews
  // were sent, whatever happened to it for publication since: one deferred because its data changed is still
  // compared, on the request it was sent as (the draft on the evidence the plan kept for it), not on today's data.
  const sent = (records: readonly ReviewRecord[]) => records.some((r) => r.billing !== undefined && r.billing !== "unsent");
  const pairs: PilotPair[] = !compare ? [] : p.jobs.flatMap((job) => {
    const own = reviews.records.filter((r) => r.id === job.id), other = compare.records.filter((r) => r.id === job.id);
    if (!sent(own) && !sent(other)) return [];
    const drafted = drafts.records.filter((r) => r.id === job.id && r.status === "drafted" && r.memo);
    const user = job.evidence && drafted.length === 1 ? reviewUserMessage(job.evidence, drafted[0]!.memo!) : null;
    const check = (found: ReviewRecord[], effort: Effort) => (user === null ? undefined : answering(found, effort, job.id, job.ticker, user, job.basis));
    return [{ ticker: job.ticker, primary: check(own, config.reviewer.effort), comparison: check(other, compare.effort) }];
  });
  const seen = (record: ReviewRecord | undefined, fault: Fault): CanaryResult =>
    record?.status === "reviewed" && record.verdict ? (rejectedFor(record, fault) ? "caught" : "missed") : "not reviewed";
  const pilot = compare && p.decision === "go" ? pilotReport({
    efforts: { primary: config.reviewer.effort, comparison: compare.effort },
    records: { primary: reviews.records, comparison: compare.records },
    memos: pairs,
    canaries: p.planted.map((x, n) => ({ fault: x.fault,
      primary: planted[n]!.reviewer === "not reviewed" ? "not reviewed" as const : planted[n]!.reviewerCaught ? "caught" as const : "missed" as const,
      comparison: seen(comparedFor(x.id, x.ticker, reviewUserMessage(x.evidence, x.memo), PLANTED_BASIS), x.fault) })),
  }) : null;
  return {
    schema: 1,
    decision: publish ? "publish" : "none",
    reasons,
    memos: memos.map((m) => ({ ...m, detail: m.detail.map(publicDetail) })),
    planted,
    counts: { attempted, rewritten: count("rewritten"), rejected: count("rejected"), failed: count("failed"), deferred: count("deferred"), pending: 0,
      dated: stale.dated.length, withdrawn: Object.keys(stale.stale).length },
    spend: { drafts: drafts.spent, reviews: reviews.spent, total: drafts.spent + reviews.spent, allowance: p.allowance?.dollars ?? null,
      usage: { drafts: drafts.usage, reviews: reviews.usage },
      unknown: { requests: (drafts.unknown?.requests ?? 0) + (reviews.unknown?.requests ?? 0), dollars: (drafts.unknown?.dollars ?? 0) + (reviews.unknown?.dollars ?? 0) },
      // A comparison pilot's review spend by effort: the propose job carries it into the settle record of a collected batch.
      ...(config.compare && reviews.byEffort ? { byEffort: reviews.byEffort } : {}) },
    reserved: p.ceiling,
    review: reviewOf(reviews, config, input.collected),
    ...measures(p, drafts, reviews, rejectedByReviewer),
    ...(pilot ? { pilot } : {}),
    records: publish ? records : {},
  };
}

/**
 * A run that left its review batch running: nothing publishes, the drafted memos wait for a later run to collect
 * their reviews, and every review sent counts at its ceiling until then.
 */
export function pendingResult(p: Plan, drafts: DraftState, batch: ReviewBatch, stale: StaleList): LaneResult {
  const sent = new Set(batch.requests.map((r) => r.id));
  const memos: LaneResult["memos"] = p.jobs.map((job) => {
    const drafted = drafts.records.find((r) => r.id === job.id);
    const history = (drafted?.attempts ?? []).map((a) => `draft: ${a.kind}${a.detail.length ? " (" + a.detail.join("; ") + ")" : ""}`);
    if (drafted?.status === "drafted" && sent.has(job.id)) return { ticker: job.ticker, outcome: "pending" as const, detail: [...history, `review: in batch ${batch.batch}`] };
    const unsent = batch.unsent.find((r) => r.id === job.id);
    return { ticker: job.ticker, outcome: "failed" as const, detail: [...history, drafted?.status === "drafted" ? `review: not sent (${unsent?.attempts.map((a) => a.detail.join("; ")).join(", ") ?? "no room"})` : "no draft passed the code checks"] };
  });
  for (const deferred of p.deferred) memos.push({ ticker: deferred.ticker, outcome: "deferred", detail: [deferred.reason] });
  const reserved = batch.requests.reduce((sum, r) => sum + r.ceiling, 0);
  const count = (o: MemoOutcome) => memos.filter((m) => m.outcome === o).length;
  return {
    schema: 1, decision: "none",
    reasons: [`The reviews are in OpenAI batch ${batch.batch}, sent ${batch.submitted}, which had not ended when this run stopped waiting. A later run collects them; nothing publishes until then, and each review counts at its ceiling until it is read.`],
    memos: memos.map((m) => ({ ...m, detail: m.detail.map(publicDetail) })),
    planted: p.planted.map((x) => ({ fault: x.fault, ticker: x.ticker, code: checkDraft(x.memo, x.evidence).problems.some((problem) => problem.rule === x.fault) ? "caught" as const : "missed" as const,
      reviewer: "not reviewed" as const, reviewerCaught: false })),
    counts: { attempted: p.jobs.length, rewritten: 0, rejected: 0, failed: count("failed"), deferred: count("deferred"), pending: count("pending"),
      dated: stale.dated.length, withdrawn: Object.keys(stale.stale).length },
    spend: { drafts: drafts.spent, reviews: reserved, total: drafts.spent + reserved, allowance: p.allowance?.dollars ?? null,
      usage: { drafts: drafts.usage, reviews: NO_USAGE },
      unknown: { requests: (drafts.unknown?.requests ?? 0) + batch.requests.length, dollars: (drafts.unknown?.dollars ?? 0) + reserved } },
    reserved: p.ceiling,
    review: { mode: "batch", model: batch.model, effort: batch.effort, batch: batch.batch, collected: null },
    rates: { reviewed: 0, reject: null, redraft: p.jobs.length ? drafts.records.filter((r) => r.attempts.length > 1).length / p.jobs.length : null },
    reasoning: null,
    records: {},
  };
}

/** A new reviewed memo as the memo set stores it: drafting and review attribution, its basis, and the review digest over all of them. */
async function sealed(ticker: string, input: RewriteInput, memo: Memo, config: LaneConfig, savedOn: string): Promise<SavedRecord> {
  const brief: SavedBrief & { basis: MemoBasis } = { digest: input.digest, savedOn, model: config.drafter.label, reviewedBy: config.reviewer.label, memo, basis: input.basis };
  return { digest: brief.digest, savedOn, model: brief.model, reviewedBy: brief.reviewedBy, reviewDigest: await digestOf(reviewKey(ticker, brief)),
    evidence: input.evidence, memo, basis: input.basis };
}

/**
 * The rewritten set (src/workspace/memoSet.ts) with the new records added or in place of earlier rewrites, in the
 * historical set's issuer order and the file's own format. The historical set itself is never written.
 */
export function writeRewritten(historical: Record<string, SavedRecord>, rewritten: Record<string, SavedRecord>, records: Record<string, SavedRecord>): string {
  const next: Record<string, SavedRecord> = {};
  for (const ticker of Object.keys(historical)) {
    const record = records[ticker] ?? rewritten[ticker];
    if (record) next[ticker] = record;
  }
  for (const ticker of [...Object.keys(rewritten), ...Object.keys(records)]) {
    if (!Object.hasOwn(historical, ticker)) throw new Error(`${ticker} has no historical memo to rewrite`);
  }
  return JSON.stringify(next, null, 1) + "\n";
}

/** Words in a memo, for the summary. */
export const wordsIn = (memo: Memo) => memoText(memo).trim().split(/\s+/).length;
export type { Problem };
