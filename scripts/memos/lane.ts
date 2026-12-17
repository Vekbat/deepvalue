// =============================================================================
// MEMO LANE
// Rewrites the reviewed memos a rule has withdrawn (npm run memos:stale), and
// only those, in four phases, each a step of .github/workflows/memos.yml:
//   plan     no keys. Decides whether to call anything at all, which memos to
//            attempt within the spending caps, and plants three faults.
//   draft    the Anthropic key only. Claude Sonnet 5.5 drafts each memo through
//            Batches with the in-app prompt; code checks each draft; a draft
//            that fails is redrafted once, told what failed.
//   review   the OpenAI key only. The reviewer reads the planted memos first,
//            then each draft that passed, and returns approve, edits or reject.
//   assemble no keys. Applies edits, checks again, and publishes nothing if a
//            planted fault got through or more than 20% of the memos failed.
// Nothing here touches the network or the disk: run.ts does, and tests drive
// these functions with mock providers.
// =============================================================================

import { createHash } from "node:crypto";
import { MEMO_SYSTEM, MemoSchema, memoUserMessage, type Fact, type Memo } from "../../src/ai/memo";
import { memoText } from "../../src/ai/memoText";
import { digestOf, reviewKey, type SavedBrief } from "../../src/workspace/brief";
import type { MemoBasis } from "../../src/workspace/datedMemo";
import type { SavedRecord } from "../../src/workspace/memoSet";
import { affordable, allowance as allowanceOf, charged, draftCeiling, NO_USAGE, reviewCeiling, type Allowance, type TokenUsage } from "./budget";
import { monthOf } from "./ledger";
import { checkDraft, MAX_CHARS, problemLines, type Evidence, type Problem } from "./checks";
import type { LaneConfig } from "./config";
import { oneOfEach, plantFaults, REVIEW_RULE, type Candidate, type Fault } from "./planted";
import { applyEdits, readVerdict, REVIEW_SYSTEM, reviewUserMessage, type Verdict } from "./review";
import { RETRYABLE, type Billing, type DraftProvider, type FailureKind, type Job, type Outcome, type ReviewProvider, type Usage } from "./providers/types";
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

export interface PlanJob { id: string; ticker: string; since: string; reasons: string[] }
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

const draftRequest = (input: RewriteInput, feedback?: string[]) =>
  memoUserMessage({ company: input.company, ticker: input.ticker, asOf: input.asOf, facts: input.facts }) +
  (feedback?.length ? `\n\nAn earlier draft from these facts broke these rules. Write a new note that does not:\n${feedback.map((line) => "- " + line).join("\n")}` : "");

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
  const fixed = plantedJobs.reduce((sum, p) => sum + reviewCeiling(config.reviewer, REVIEW_SYSTEM, reviewUserMessage(p.evidence, p.memo)), 0);
  const costs = candidates.slice(0, config.maxMemos).map((c) => draftCeiling(config.drafter, MEMO_SYSTEM, draftRequest(c)) + reviewReserve(config, evidenceOf(c)));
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
    reasons: stale.stale[c.ticker]!.reasons.map((r) => r.code) }));
  return { ...base, decision: "go", reasons: [], allowance: budget, ceiling: fixed + costs.slice(0, n).reduce((a, b) => a + b, 0), jobs, deferred, planted: plantedJobs };
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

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

export interface Attempt { kind: "ok" | "checks" | FailureKind | "cap"; detail: string[] }
export interface DraftRecord { id: string; ticker: string; status: "drafted" | "failed"; memo?: Memo; attempts: Attempt[] }
/**
 * `spent` is what the requests cost: their reported usage, and for each request whose billing is unknown its
 * ceiling (`unknown` counts those). It is what the ledger records, so an unknown request is never released.
 */
export interface Spend { spent: number; usage: TokenUsage; unknown: { requests: number; dollars: number } }
export interface DraftState extends Spend { schema: 1; records: DraftRecord[]; note?: string }

const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({
  inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens,
  cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens, cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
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
  const state: DraftState = { schema: 1, records: [], ...NO_SPEND() };
  if (p.decision !== "go" || !p.allowance || !config.drafter.price) return { ...state, note: "Not run: the plan made no calls." };
  const price = config.drafter.price;
  const now = options.now ?? (() => new Date());
  const records = new Map(p.jobs.map((job) => [job.id, { id: job.id, ticker: job.ticker, status: "failed", attempts: [] } as DraftRecord]));
  // Every review this run could still make is held back from the allowance before a redraft is paid for.
  const reviews = [...p.jobs.map((job) => reviewReserve(config, evidenceOf(inputs[job.ticker]!))),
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
      const check = checkDraft(outcome.value, evidenceOf(inputs[job.ticker]!));
      if (check.ok) {
        record.status = "drafted";
        // The parsed memo: anything the model added beyond the schema is dropped, never stored.
        record.memo = MemoSchema.parse(outcome.value);
        record.attempts.push({ kind: "ok", detail: unknown });
      } else {
        record.attempts.push({ kind: "checks", detail: [...problemLines(check.problems), ...unknown] });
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

export interface ReviewRecord { id: string; ticker: string; planted: boolean; status: "reviewed" | "failed" | "skipped"; verdict?: Verdict; attempts: Attempt[] }
export interface ReviewState extends Spend { schema: 1; records: ReviewRecord[]; note?: string }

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
  const state: ReviewState = { schema: 1, records: [], ...NO_SPEND() };
  const price = config.reviewer.price;
  if (p.decision !== "go" || !p.allowance || !price) return { ...state, note: "Not run: the plan made no calls." };
  let spent = drafts.spent;

  const reviewOne = async (id: string, ticker: string, planted: boolean, evidence: Evidence, memo: Memo): Promise<ReviewRecord> => {
    const record: ReviewRecord = { id, ticker, planted, status: "failed", attempts: [] };
    const job: Job = { id, system: REVIEW_SYSTEM, user: reviewUserMessage(evidence, memo) };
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

  // The planted memos first: unless the reviewer rejects each one for its fault, nothing can publish, so no new memo
  // is reviewed.
  const planted = await pool(p.planted.map((x) => () => reviewOne(x.id, x.ticker, true, x.evidence, x.memo)), config.reviewer.concurrency);
  state.records.push(...planted);
  const missed = p.planted.filter((x, n) => !rejectedFor(planted[n]!, x.fault));
  const drafted = drafts.records.filter((r) => r.status === "drafted");
  if (missed.length || !oneOfEach(p.planted.map((x) => x.fault))) {
    state.note = "A planted fault was not rejected for its fault, so no new memo was reviewed.";
    state.records.push(...drafted.map((r) => ({ id: r.id, ticker: r.ticker, planted: false, status: "skipped" as const, attempts: [] })));
    return state;
  }
  state.records.push(...await pool(drafted.map((r) => () => reviewOne(r.id, r.ticker, false, evidenceOf(inputs[r.ticker]!), r.memo!)), config.reviewer.concurrency));
  return state;
}

/** The reviewer caught a planted fault: an outright rejection that names the rule the fault breaks. */
const rejectedFor = (record: ReviewRecord | undefined, fault: Fault) =>
  record?.status === "reviewed" && record.verdict?.verdict === "reject" && record.verdict.rules.includes(REVIEW_RULE[fault]);

// --- Assemble -----------------------------------------------------------------------------------------------------

export type MemoOutcome = "rewritten" | "rejected" | "failed" | "deferred";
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
  counts: { attempted: number; rewritten: number; rejected: number; failed: number; deferred: number; dated: number; withdrawn: number };
  /** Spend includes, at its ceiling, every request whose billing is unknown (`unknown`). */
  spend: { drafts: number; reviews: number; total: number; allowance: number | null; usage: { drafts: TokenUsage; reviews: TokenUsage };
    unknown: { requests: number; dollars: number } };
  records: Record<string, SavedRecord>;
}

export interface AssembleInput {
  plan: Plan; drafts: DraftState; reviews: ReviewState; stale: StaleList; saved: Record<string, SavedRecord>;
  config: LaneConfig; savedOn: string;
}

export async function assemble(input: AssembleInput): Promise<LaneResult> {
  const { plan: p, drafts, reviews, stale, saved, config, savedOn } = input;
  const memos: LaneResult["memos"] = [];
  const records: Record<string, SavedRecord> = {};
  const reasons: string[] = [...p.reasons];
  // Headlines and summaries already in the set, other than the memos being replaced (memos:check refuses duplicates).
  const replaced = new Set(p.jobs.map((j) => j.ticker));
  const headlines = new Set(Object.entries(saved).filter(([t, r]) => !replaced.has(t) && r.model).map(([, r]) => r.memo.headline));
  const summaries = new Set(Object.entries(saved).filter(([t, r]) => !replaced.has(t) && r.model).map(([, r]) => r.memo.summary));

  for (const job of p.jobs) {
    const drafted = drafts.records.find((r) => r.id === job.id);
    const reviewed = reviews.records.find((r) => r.id === job.id);
    const source = stale.rewrite[job.ticker]!;
    const history = (drafted?.attempts ?? []).map((a) => `draft: ${a.kind}${a.detail.length ? " (" + a.detail.join("; ") + ")" : ""}`);
    const done = (outcome: MemoOutcome, ...detail: string[]) => memos.push({ ticker: job.ticker, outcome, detail: [...history, ...detail] });
    if (!drafted || drafted.status !== "drafted" || !drafted.memo) { done("failed", "no draft passed the code checks"); continue; }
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
    const reviewed = reviews.records.find((r) => r.id === x.id);
    const code = checkDraft(x.memo, x.evidence).problems.some((problem) => problem.rule === x.fault) ? "caught" as const : "missed" as const;
    const verdict = reviewed?.status === "reviewed" ? reviewed.verdict! : null;
    return { fault: x.fault, ticker: x.ticker, code, reviewer: verdict?.verdict ?? "not reviewed", reviewerCaught: rejectedFor(reviewed, x.fault) };
  });

  const attempted = p.jobs.length;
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
    if (attempted && failures / attempted > config.maxFailureShare) {
      reasons.push(`${failures} of ${attempted} memos failed, more than ${Math.round(config.maxFailureShare * 100)}%, so none is published.`);
    }
    if (!rewritten && !reasons.length) reasons.push("No memo passed review and the checks.");
  }
  const publish = p.decision === "go" && rewritten > 0 && reasons.length === 0;
  // A memo that passed when the run as a whole published nothing is not rewritten: it stays withdrawn.
  if (!publish) for (const m of memos) if (m.outcome === "rewritten") { m.outcome = "failed"; m.detail.push("passed, but this run published nothing"); }
  for (const deferred of p.deferred) memos.push({ ticker: deferred.ticker, outcome: "deferred", detail: [deferred.reason] });
  const count = (o: MemoOutcome) => memos.filter((m) => m.outcome === o).length;
  return {
    schema: 1,
    decision: publish ? "publish" : "none",
    reasons,
    memos,
    planted,
    counts: { attempted, rewritten: count("rewritten"), rejected: count("rejected"), failed: count("failed"), deferred: count("deferred"),
      dated: stale.dated.length, withdrawn: Object.keys(stale.stale).length },
    spend: { drafts: drafts.spent, reviews: reviews.spent, total: drafts.spent + reviews.spent, allowance: p.allowance?.dollars ?? null,
      usage: { drafts: drafts.usage, reviews: reviews.usage },
      unknown: { requests: (drafts.unknown?.requests ?? 0) + (reviews.unknown?.requests ?? 0), dollars: (drafts.unknown?.dollars ?? 0) + (reviews.unknown?.dollars ?? 0) } },
    records: publish ? records : {},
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
