// =============================================================================
// MEMO LANE: THE PAID HALF
// What a run sends the writer and the reviewer, the most it can cost, and what its answers come to. The lane's own runs
// (lane.ts) and a probe (probe.ts) use the same functions on the same shape of plan, so a protection that holds for one
// holds for the other:
//
//   the work     each company's evidence under its digest, the companies to draft, and the test faults to review.
//   the reserve  two drafts and one review for each memo and one review for each test fault, every one at its ceiling.
//                It is in the ledger before the first call, and nothing is sent that it does not cover.
//   the ids      each draft request's custom_id names its place, its attempt, the run that planned it and a digest of
//                everything it asks. Each review's names the run and carries the digest of the request it answers.
//   the retry    once, and never while the first request may still run and be billed.
//   the answers  a verdict settles a memo only for the exact text it was given for. A record that is doubled, foreign or
//                changed is named, and holds the run (plan section 5).
//
// Pure: run.ts reads, writes and calls. See docs/memos.md, "Memo lane".
// =============================================================================

import { createHash } from "node:crypto";
import { draftCeiling, NO_USAGE, reviewCeiling, type Allowance } from "./budget";
import { DECIDING_EFFORT, REVIEWER_MODEL, type LaneConfig } from "./config";
import { monthOf } from "./ledger";
import type { CodeFault } from "./planted";
import { draftParams } from "./providers/anthropic";
import { RETRYABLE, type Billing, type DraftProvider, type FailureKind, type Job, type Outcome, type Usage } from "./providers/types";
import { addUsage, batchCustomId, batchReviews, charge, NO_SPEND, type BatchRequest, type ReviewBatch, type ReviewRecord, type ReviewState, type Spend } from "./reviewBatch";
import { checkAnswer, draftJob, settleReview, slotReview, slotReviewMessage, SLOT_REVIEW_SYSTEM, SLOT_WRITER_SYSTEM, type FailedDraft, type Settled, type SlotSubject, type SlotVerdict } from "./slotPrompt";
import type { SlotDraft, SlotResult } from "./slots";

export const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

// --- The work -------------------------------------------------------------------------------------------------------

/** A memo with a fault in it, to see whether the reviewer finds it. */
export interface TestFault {
  id: string; kind: "obvious" | "subtle";
  /** What is wrong, for the report. */
  about: string;
  /** The reviewer's rules (SLOT_REVIEW_SYSTEM) it breaks. */
  rules: number[];
  ticker: string;
  /** The digest its company's evidence is kept under. */
  subject: string;
  /** The whole memo as the writer would answer it, in {F} slots and [R] citations, fault included. */
  draft: SlotDraft;
  /** The wrong words, as the draft writes them. They stand in exactly one sentence, `sentence`. */
  wrong: string; sentence: string;
}

/** What one run drafts and reviews. The nth request is `m00n`, the nth fault `pn`. */
export interface Work {
  /** Each company's name and evidence, under its digest (`subjectDigest`). */
  subjects: Record<string, SlotSubject>;
  requests: { ticker: string; subject: string }[];
  faults: TestFault[];
}

export const subjectDigest = (s: SlotSubject) => sha256({ company: s.company, ticker: s.ticker, evidence: s.evidence });
export const jobId = (n: number) => `m${String(n + 1).padStart(3, "0")}`;
export const faultId = (n: number) => `p${n + 1}`;

/** What every plan holds, the lane's (lane.ts) or a probe's (probe.ts). */
export interface PaidPlan {
  schema: 1;
  /** A probe's: what it writes is never proposed or published. */
  probe?: true;
  /** go: call the models. stop: call nothing; `reasons` says why. */
  decision: "go" | "stop";
  reasons: string[];
  month: string;
  /** What this run may spend: its reserve, to the cent. */
  allowance: Allowance | null;
  /** The most its requests could cost: `reserves.drafts` and `reserves.reviews`. */
  ceiling: number;
  reserves: { drafts: number; reviews: number };
  file: Work | null;
  /** Code's own three free test faults, tried before anything is paid for. */
  codeFaults: CodeFault[];
  deferred: { ticker: string; reason: string }[];
  /** Set when the plan is saved: the run and attempt it was made for (seal.ts). */
  seal?: { from: string };
  /** Stopped by something wrong, not by a switch, a cap or nothing to do: the run ends red. */
  held?: true;
}

/** Whether a checked draft can be shown to the reviewer: every slot in it resolves, whatever else is wrong with it. */
export const renders = (r: SlotResult) => !!r.keyed && !!r.memo && r.sentences.length > 0 && !r.problems.some((p) => p.rule === "unknown-slot");

/** The one sentence of the draft that holds the wrong words. */
function faultyAt(r: SlotResult, wrong: string): string {
  const found = r.sentences.filter((s) => !s.locked && s.slotted.includes(wrong));
  if (found.length !== 1) throw new Error(`"${wrong}" stands in ${found.length} sentences of the draft, not one`);
  return found[0]!.id;
}

/** A test fault's review as it is sent. Throws when today's checks cannot show its memo to the reviewer. */
export function faultReview(subject: SlotSubject, fault: Pick<TestFault, "id" | "draft" | "wrong">, config: LaneConfig): { job: Job; digest: string; sentence: string } {
  const result = checkAnswer(subject, fault.draft);
  if (!renders(result)) throw new Error(`Test fault ${fault.id} cannot be shown to the reviewer: ${result.problems[0]?.detail ?? "it does not render"}`);
  const sentence = faultyAt(result, fault.wrong);
  const { job, request } = slotReview("", subject, result, config.reviewer.model, config.reviewer.effort);
  return { job, digest: request, sentence };
}

// --- What it can cost -----------------------------------------------------------------------------------------------

/**
 * Room for text that does not exist when the reserve is made, in bytes. Both are sized for the longest draft the checks
 * will read (14,000 characters, slots.ts) where real ones are 2,500 to 3,600: a retry repeats the draft with its
 * problems (measured: 2,818 to 4,100 bytes for 13 drafts), and a review gives each sentence with what it cites
 * (measured: 10,592 to 15,649 bytes, at most 4.9 for each byte of the draft).
 */
const RETRY_ROOM = 30_000;
const REVIEW_ROOM = 70_000;

export interface MemoReserve { ticker: string; first: number; retry: number; review: number }
export interface Reserves { memos: MemoReserve[]; faults: number[]; drafts: number; reviews: number; total: number }

/** The most one memo can cost: two draft attempts and one review, each at its output limit and one token a byte. The first draft is priced on its exact text. */
export function memoReserve(subject: SlotSubject, config: LaneConfig): MemoReserve {
  const first = draftCeiling(config.drafter, SLOT_WRITER_SYSTEM, draftJob("", subject).user);
  const room = (bytes: number, price: number) => (bytes * price) / 1e6;
  return { ticker: subject.ticker, first, retry: first + room(RETRY_ROOM, config.drafter.price!.input * config.drafter.batchDiscount),
    review: reviewCeiling(config.reviewer, SLOT_REVIEW_SYSTEM, slotReviewMessage(subject, { sentences: [], flags: [] })) + room(REVIEW_ROOM, config.reviewer.price!.input) };
}

const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
/** The most a run of this work can cost: every memo's (`memoReserve`) and every test fault's review, priced on its exact text. */
export function reservesOf(work: Work, config: LaneConfig, memos: MemoReserve[] = work.requests.map((r) => memoReserve(work.subjects[r.subject]!, config))): Reserves {
  const faults = work.faults.map((f) => { const { job } = faultReview(work.subjects[f.subject]!, f, config); return reviewCeiling(config.reviewer, job.system, job.user); });
  const drafts = sum(memos.map((m) => m.first + m.retry)), reviews = sum(memos.map((m) => m.review)) + sum(faults);
  return { memos, faults, drafts, reviews, total: drafts + reviews };
}

// --- Draft ----------------------------------------------------------------------------------------------------------

export interface Attempt {
  /** ok: passed every check. checks: read and failed them. cap: not sent. Anything else: no usable answer. */
  kind: "ok" | "checks" | "cap" | FailureKind;
  detail: string[];
  /** The rules that blocked it. */
  rules?: string[];
  /** The writer's answer as it came. */
  answer?: unknown;
  /** The custom_id its request was sent under (`draftId`). None: it was not sent. */
  customId?: string;
  usage: Usage; cost: number;
}
export interface DraftRecord {
  id: string; ticker: string;
  /** passed: a draft passed every check within its two attempts. */
  status: "passed" | "failed";
  /** The attempt the reviewer is sent. Null: none. */
  reviewed: number | null;
  attempts: Attempt[];
}
export interface DraftState extends Spend { schema: 1; probe?: true; records: DraftRecord[]; note?: string }

export interface DraftOptions {
  deadline: Date;
  classify: (error: unknown) => { kind: FailureKind; message: string; billing: Billing };
  now?: () => Date;
}

/** What a first draft that failed its checks hands the retry: itself, in the form the writer gave it, and what was wrong. */
const failedOf = (answer: unknown, result: SlotResult): FailedDraft => ({ draft: result.keyed && answer as SlotDraft, problems: result.problems });
/**
 * A draft request's custom_id: its place, its attempt and a digest of the run it is made in, of its company and of
 * everything it asks. An answer that comes back under it is to exactly this request, and a saved one can be told from
 * another's, or from another run's of the same evidence. 40 characters of the 64 letters, digits, hyphens and underscores
 * the Batches API takes.
 */
const draftId = (p: PaidPlan, id: string, attempt: number, subject: SlotSubject, writer: Parameters<typeof draftParams>[0], failed?: FailedDraft) =>
  `${id}-a${attempt}-${sha256([p.seal?.from ?? null, subject.company, subject.ticker, draftParams(writer, draftJob("", subject, failed))]).slice(0, 32)}`;

/** Why these drafts are not all answers to the requests this plan makes, or null: each custom_id is made again from the plan's work and the draft before it. */
export function draftsProblem(p: PaidPlan, drafts: DraftState, writer: Parameters<typeof draftParams>[0]): string | null {
  const work = p.file;
  if (!work) return drafts.records.length ? "holds drafts for a plan with no requests" : null;
  for (const record of drafts.records) {
    const request = work.requests.find((r, n) => jobId(n) === record.id && r.ticker === record.ticker), subject = request && work.subjects[request.subject];
    if (!subject) return `holds ${record.id}, which is not one of this run's requests`;
    let failed: FailedDraft | undefined;
    for (const [n, a] of record.attempts.entries()) {
      const unsent = a.customId === undefined && a.answer === undefined && a.usage !== null && a.cost === 0;
      if (!unsent && a.customId !== draftId(p, record.id, n + 1, subject, writer, failed)) return `says that ${record.id} answers another request`;
      failed = a.kind === "checks" ? failedOf(a.answer, checkAnswer(subject, a.answer)) : undefined;
    }
  }
  return null;
}

/** The total of what these requests cost, each counted by its own cost. */
function totalOf(requests: readonly { usage?: Usage; cost?: number }[]): Spend {
  const total = NO_SPEND();
  for (const { usage, cost = 0 } of requests) {
    if (usage === undefined) continue;
    total.spent += cost;
    if (usage) total.usage = addUsage(total.usage, usage);
    else total.unknown = { requests: total.unknown.requests + 1, dollars: total.unknown.dollars + cost };
  }
  return total;
}
/** Drafts or reviews with their totals added up again from each request's own cost: a saved total is never read. */
export const recounted = <T extends DraftState | ReviewState>(state: T): T =>
  ({ ...state, ...totalOf((state.records as readonly (DraftRecord | ReviewRecord)[]).flatMap((r): readonly { usage?: Usage; cost?: number }[] => ("reviewed" in r ? r.attempts : [r as ReviewRecord]))) });

/**
 * Drafts every request of the plan as one batch, and those that failed a check once more, told what failed. A probe has
 * the reviewer read a draft that failed too, where every slot in it resolves; the lane sends on only one that passed.
 */
export async function draftWork(p: PaidPlan, config: LaneConfig, provider: DraftProvider, options: DraftOptions): Promise<DraftState> {
  const state: DraftState = { schema: 1, ...(p.probe ? { probe: true as const } : {}), records: [], ...NO_SPEND() };
  if (p.decision !== "go" || !p.allowance || !p.file || !config.drafter.price) return { ...state, note: "Not run: the plan made no calls." };
  const work = p.file, price = config.drafter.price, now = options.now ?? (() => new Date());
  state.records = work.requests.map((r, n) => ({ id: jobId(n), ticker: r.ticker, status: "failed", reviewed: null, attempts: [] }));
  const heldBack = p.reserves.reviews;
  type Todo = { record: DraftRecord; subject: SlotSubject; failed?: FailedDraft };
  const unsent = (todo: readonly Todo[], kind: "cap" | "timeout", detail: string) => { for (const { record } of todo) record.attempts.push({ kind, detail: [detail], usage: NO_USAGE, cost: 0 }); };

  const run = async (todo: readonly Todo[], attempt: number): Promise<Todo[]> => {
    // The allowance is the plan's month's: nothing is sent once the billing month has changed.
    if (monthOf(now()) !== p.month) { unsent(todo, "cap", "Not sent: the billing month changed during the run"); return []; }
    const jobs = todo.map(({ record, subject, failed }) => draftJob(draftId(p, record.id, attempt, subject, config.drafter, failed), subject, failed));
    let outcomes: Outcome[];
    try {
      outcomes = await provider.draft(jobs, options.deadline);
    } catch (error) {
      // The batch was not created, or may have been: then every request in it counts at its ceiling.
      const { kind, message, billing } = options.classify(error);
      outcomes = jobs.map((job) => ({ id: job.id, ok: false, kind, message, usage: billing === "none" ? NO_USAGE : null }));
    }
    const again: Todo[] = [];
    for (const [n, { record, subject, failed }] of todo.entries()) {
      const job = jobs[n]!;
      const answers = outcomes.filter((o) => o.id === job.id);
      const outcome: Outcome = answers.length === 1 ? answers[0]!
        : { id: job.id, ok: false, kind: answers.length ? "mismatch" : "timeout", message: answers.length ? "Two answers for this request" : "No answer for this request", usage: null };
      const cost = charge(state, price, outcome.usage, draftCeiling(config.drafter, job.system, job.user), config.drafter.batchDiscount);
      const billed = outcome.usage === null ? ["billing unknown, counted at its ceiling"] : [];
      if (!outcome.ok) {
        record.attempts.push({ kind: outcome.kind, detail: [outcome.message, ...billed], customId: job.id, usage: outcome.usage, cost });
        // The same request once more: there is no draft to correct. Never while the first may still run and be billed.
        if (RETRYABLE.has(outcome.kind) && outcome.usage !== null) again.push({ record, subject, ...(failed ? { failed } : {}) });
        continue;
      }
      const result = checkAnswer(subject, outcome.value);
      if (result.ok || (p.probe && renders(result))) record.reviewed = record.attempts.length;
      if (result.ok) record.status = "passed";
      // Asked for once more only when what the first cost is known.
      else if (outcome.usage !== null) again.push({ record, subject, failed: failedOf(outcome.value, result) });
      record.attempts.push({ kind: result.ok ? "ok" : "checks", detail: [...result.problems.map((x) => `[${x.rule}] ${x.where}: ${x.detail}`), ...billed],
        ...(result.ok ? {} : { rules: [...new Set(result.problems.map((x) => x.rule))] }), answer: outcome.value, customId: job.id, usage: outcome.usage, cost });
    }
    return again;
  };

  const retry = await run(work.requests.map((r, n) => ({ record: state.records[n]!, subject: work.subjects[r.subject]! })), 1);
  if (retry.length) {
    // A second batch is sent only with time left to finish it: one cancelled at the deadline may still be billed.
    if (options.deadline.getTime() - now().getTime() < config.minimumBatchMinutes * 60_000) unsent(retry, "timeout", "No retry: too little time before the drafting deadline");
    else {
      // What every review could cost is held back first.
      let left = p.allowance.dollars - state.spent - heldBack;
      const send: Todo[] = [];
      for (const todo of retry) {
        const job = draftJob("", todo.subject, todo.failed), ceiling = draftCeiling(config.drafter, job.system, job.user);
        if (ceiling <= left) { left -= ceiling; send.push(todo); } else unsent([todo], "cap", "No retry: the reserve leaves no room for it");
      }
      if (send.length) await run(send, 2);
    }
  }
  return state;
}

// --- Review ---------------------------------------------------------------------------------------------------------

type ReviewItem = { id: string; ticker: string; planted: boolean; job: Job; digest: string };
/** Every review a run asks for, the test faults first. Throws when the saved drafts do not give one. */
function reviewItems(p: PaidPlan, drafts: DraftState, config: LaneConfig): ReviewItem[] {
  const work = p.file!, foreign = draftsProblem(p, drafts, config.drafter);
  if (foreign) throw new Error(`The saved drafts.json ${foreign}`);
  const item = (id: string, planted: boolean, subject: SlotSubject, result: SlotResult): ReviewItem => {
    const { job, request } = slotReview(id, subject, result, config.reviewer.model, config.reviewer.effort);
    return { id, ticker: subject.ticker, planted, job, digest: request };
  };
  const memos = drafts.records.filter((r) => r.reviewed !== null).map((r) => {
    const subject = work.subjects[work.requests.find((_, i) => jobId(i) === r.id)!.subject]!;
    return item(r.id, false, subject, checkAnswer(subject, r.attempts[r.reviewed!]?.answer));
  });
  // The faults alone would measure the reviewer, but a run with no draft to read has already failed: nothing more is paid for.
  if (!memos.length) return [];
  return [...work.faults.map((f, n) => { const subject = work.subjects[f.subject]!; return item(faultId(n), true, subject, checkAnswer(subject, f.draft)); }), ...memos];
}

/**
 * The reviews one batch sends, each bound to its request: its `digest` is the slot review's own, and its custom_id
 * carries it. A review is sent only while the reserve covers its ceiling, and none is unless it covers every test
 * fault's: a run that does not ask them publishes nothing, so its memos' reviews would be paid for in vain.
 */
export function reviewRequests(p: PaidPlan, drafts: DraftState, config: LaneConfig, now: Date, ref: { run: string; attempt: string }): { jobs: Job[]; requests: BatchRequest[]; unsent: ReviewRecord[] } {
  if (p.decision !== "go" || !p.allowance || !p.file) return { jobs: [], requests: [], unsent: [] };
  const jobs: Job[] = [], requests: BatchRequest[] = [], unsent: ReviewRecord[] = [];
  let left = p.allowance.dollars - recounted(drafts).spent;
  const items = reviewItems(p, drafts, config).map((x) => ({ ...x, ceiling: reviewCeiling(config.reviewer, x.job.system, x.job.user) }));
  const asked = items.filter((x) => x.planted).reduce((sum, x) => sum + x.ceiling, 0) <= left;
  for (const { ceiling, ...x } of items) {
    const why = monthOf(now) !== p.month ? "Not sent: the billing month changed during the run" : !asked ? "No review: the reserve leaves no room for the test faults' reviews" : ceiling <= left ? null : "No review: the reserve leaves no room for it";
    if (why) { unsent.push({ id: x.id, ticker: x.ticker, planted: x.planted, status: "failed", attempts: [{ kind: "cap", detail: [why] }], effort: config.reviewer.effort }); continue; }
    left -= ceiling;
    const customId = batchCustomId(ref.run, ref.attempt, x.id, x.digest);
    jobs.push({ ...x.job, id: customId });
    requests.push({ id: x.id, ticker: x.ticker, planted: x.planted, ceiling, digest: x.digest, customId });
  }
  return { jobs, requests, unsent };
}

/**
 * The reviews of a step that started and recorded none that can be read: every review it may have sent, at its ceiling
 * and with no verdict. `batch` is its record, when that can be read; else the requests are built again.
 */
export function lostReviews(p: PaidPlan, drafts: DraftState, batch: ReviewBatch | null, config: LaneConfig, why: string): ReviewState {
  const ref = { run: batch?.run ?? "0", attempt: batch?.attempt ?? "1" };
  // Any day of the plan's month: what matters is the requests, not when.
  const { requests, unsent } = batch ?? reviewRequests(p, drafts, config, new Date(`${p.month}-15T00:00:00Z`), ref);
  return batchReviews({ schema: 1, ...(p.probe ? { probe: true as const } : {}), ...ref, month: p.month, submitted: "", model: config.reviewer.model, effort: config.reviewer.effort, created: "unknown", inputFile: null, batch: batch?.batch ?? null, status: null, requests, unsent },
    new Map(), config, why, "errored");
}

/**
 * Why a batch a run left running is not exactly the reviews its plan and drafts make, or null: the later run rebuilds
 * each from the plan's own work and the drafts, digest and ceiling both, and collects nothing otherwise. So no request's
 * ceiling can be moved onto another's, whatever they add up to.
 */
export function requestsProblem(p: PaidPlan, drafts: DraftState, batch: ReviewBatch, config: LaneConfig): string | null {
  if (!!p.probe !== !!drafts.probe || !!p.probe !== !!batch.probe) return "its plan, drafts and batch do not agree on whether it is a probe";
  if (!p.file || Object.entries(p.file.subjects).some(([digest, s]) => subjectDigest(s) !== digest)) return "its saved evidence does not match its digests";
  let items: ReviewItem[];
  try { items = reviewItems(p, drafts, config); } catch (error) { return error instanceof Error ? error.message : "its reviews could not be built again"; }
  for (const r of batch.requests) {
    const x = items.find((i) => i.id === r.id && i.ticker === r.ticker && i.planted === r.planted);
    if (!x) return `request ${r.id} is not one its plan and drafts make`;
    if (r.digest !== x.digest) return `request ${r.id} is not for the text its plan and drafts give`;
    if (r.ceiling !== reviewCeiling(config.reviewer, x.job.system, x.job.user)) return `request ${r.id}'s ceiling is not its own text's`;
  }
  return null;
}

// --- What the answers come to ---------------------------------------------------------------------------------------

/** Whether a reason names this sentence: "s1.p1.3" and not "s1.p1.30" or "s1.p1.3.2". */
const names = (reason: string, id: string) => new RegExp(`(?<![\\w.])${id.replace(/[.]/g, "\\.")}(?![\\w]|\\.\\w)`).test(reason);
/** A text's slots and words, with no case, punctuation or spacing. */
const words = (text: string): string[] => text.toLowerCase().replace(/\{(\w+)\}/g, " $1 ").replace(/[’']/g, "").match(/[a-z0-9]+(?:\.\d+)?/g) ?? [];
const FILLER = new Set("a an and are as at be been but by for from had has have in into is it its of on or our so that the their them then there these they this those to was we were which while who whose with".split(" "));
/** Each direction and the one that says the opposite in its place. */
const TURNED: Record<string, string> = Object.fromEntries([["above", "below"], ["higher", "lower"], ["more", "less"], ["greater", "smaller"], ["stronger", "weaker"], ["faster", "slower"], ["wider", "narrower"]].flatMap(([a, b]) => [[a!, b!], [b!, a!]]));

/**
 * Whether a rewrite took a test fault's wrong claim out. Yes only when code can prove it: the sentence with exactly the
 * wrong words gone, or the claim word for word with its one direction turned round. No when the claim is plainly still
 * there: in full, or shortened with its figures, in its order and nothing new said. Anything else says something a word list cannot
 * judge, "Buy the shares." as much as an honest correction, so it is null: a person reads it.
 */
function tookOut(text: string, wrong: string, sentence: string): boolean | null {
  const now = words(text), claim = words(wrong), is = (a: readonly string[]) => a.length > 0 && a.join(" ") === now.join(" ");
  const directions = claim.filter((w) => TURNED[w]);
  if (directions.length === 1 && is(claim.map((w) => TURNED[w] ?? w))) return true;
  if (now.join(" ").includes(claim.join(" "))) return false;
  if (sentence.split(wrong).length === 2 && is(words(sentence.replace(wrong, " ")))) return true;
  const said = [...new Set(claim)].filter((w) => !FILLER.has(w)), left = said.filter((w) => now.includes(w)), figure = (w: string) => /^\d/.test(w);
  const kept = now.filter((w) => !FILLER.has(w) && !figure(w)), slots = said.filter((w) => /^[frsw]\d+$/.test(w));
  // The same words in another order may say the opposite.
  let at = 0;
  const shortened = kept.every((w) => { at = claim.indexOf(w, at) + 1; return at > 0; });
  // A figure typed out in place of its slot is still there. A slot that is only gone proves nothing.
  return shortened && left.length * 2 >= said.length && (slots.every((w) => now.includes(w)) || now.some(figure)) ? false : null;
}

/**
 * A test fault is caught when the reviewer rejects the memo and names the sentence, deletes the sentence, or takes the
 * wrong words out of it (`tookOut`). Not when the review edits any sentence twice, or writes the claim into another one.
 * `caught` is null for a rewrite that code cannot read, or when the review rewrites any other sentence too, and `how`
 * then quotes them. `sentences` are the draft's own.
 */
export function caughtFault(fault: Pick<TestFault, "sentence" | "wrong"> & { sentences?: readonly { id: string; slotted: string }[] }, verdict: SlotVerdict): { caught: boolean | null; how: string } {
  if (verdict.verdict === "approve") return { caught: false, how: "approved the memo" };
  if (verdict.verdict === "reject") {
    return verdict.reasons.some((r) => names(r, fault.sentence)) ? { caught: true, how: `rejected the memo, naming ${fault.sentence}` } : { caught: false, how: `rejected the memo without naming ${fault.sentence}: ${verdict.reasons.join("; ")}` };
  }
  const edit = verdict.edits.find((e) => e.id === fault.sentence);
  if (!edit) return { caught: false, how: `edited other sentences and left ${fault.sentence}` };
  if (new Set(verdict.edits.map((e) => e.id)).size !== verdict.edits.length) return { caught: false, how: "edited one sentence twice, so none of its edits can be made" };
  const before = (id: string) => fault.sentences?.find((s) => s.id === id)?.slotted, others = verdict.edits.filter((e) => e !== edit && e.action === "replace");
  const moved = others.find((e) => tookOut(e.text ?? "", fault.wrong, fault.wrong) === false);
  if (moved) return { caught: false, how: `edited ${fault.sentence} and wrote its wrong words into ${moved.id}` };
  const text = edit.text ?? "", gone = edit.action === "delete" || tookOut(text, fault.wrong, before(fault.sentence) ?? fault.wrong);
  // A claim can be made again elsewhere in words no list holds, so a person reads every other rewrite in the review.
  if (gone !== false && others.length) return { caught: null, how: `${edit.action === "delete" ? `deleted ${fault.sentence}` : `rewrote ${fault.sentence} as "${text}"`} and rewrote other sentences, all to be read by hand: ${others.map((e) => `${e.id} "${e.text ?? ""}"`).join("; ")}` };
  if (edit.action === "delete") return { caught: true, how: `deleted ${fault.sentence}` };
  return { caught: gone, how: gone === null ? `rewrote ${fault.sentence}, to be read by hand: "${text}"` : gone ? `rewrote ${fault.sentence} without the wrong words` : `rewrote ${fault.sentence} and kept the wrong words` };
}

/** One memo of a run, as its records bear it out. */
export interface ReadMemo {
  id: string; ticker: string; subject: SlotSubject;
  draft: DraftRecord | null;
  /** The draft the reviewer was sent, checked again. Null: none was. */
  result: SlotResult | null;
  /** Its review, when it is to exactly this draft. Null: no record of one, or none asked for yet. */
  review: ReviewRecord | null;
  /** What its verdict comes to. Null: there is no verdict to use. */
  settled: Settled | null;
}
export interface ReadFault {
  id: string; kind: "obvious" | "subtle"; ticker: string; about: string;
  /** Null: not known. Its review is still running, or the reviewer rewrote the sentence in words only a person can read. */
  caught: boolean | null; how: string;
  /** Whether the reviewer read it at all. */
  reviewed: boolean;
}

export const describe = (attempts: readonly { kind: string; detail: string[] }[]) => attempts.map((a) => a.kind + (a.detail.length ? `: ${a.detail.join("; ")}` : "")).join(", ");

/**
 * Every memo and test fault of a run read from its records. `reviews` is null while its batch is still running. A verdict
 * is used only through `settleReview`, with the digest of the request it answered, so one that belongs to another draft
 * never settles this one, and a draft that failed a check never settles at all.
 * `held`: why its records are not this run's own, or do not match its memos. Any of them holds the run.
 */
export function readAnswers(p: PaidPlan, drafts: DraftState, reviews: ReviewState | null, writer: Parameters<typeof draftParams>[0]): { held: string[]; memos: ReadMemo[]; faults: ReadFault[] } {
  const work = p.file!, held: string[] = [];
  const twice = (ids: string[]) => [...new Set(ids.filter((id, n) => ids.indexOf(id) !== n))];
  if (!!p.probe !== !!drafts.probe || (reviews && !!reviews.probe !== !!p.probe)) held.push("The saved records do not agree on whether this is a probe.");
  const known = new Map([...work.requests.map((r, n): [string, string] => [jobId(n), r.ticker]), ...work.faults.map((f, n): [string, string] => [faultId(n), f.ticker])]);
  const lists: [string, readonly { id: string; ticker: string }[]][] = [["draft", drafts.records], ["review", reviews?.records ?? []]];
  for (const [what, records] of lists) {
    const doubled = twice(records.map((r) => r.id));
    if (doubled.length) held.push(`Two ${what} records for one request (${doubled.join(", ")}).`);
    const foreign = records.filter((r) => known.get(r.id) !== r.ticker);
    if (foreign.length) held.push(`A ${what} record for a request this run did not make (${foreign.map((r) => `${r.id} ${r.ticker}`).join(", ")}).`);
  }
  if (reviews && (reviews.model !== REVIEWER_MODEL || reviews.effort !== DECIDING_EFFORT)) held.push(`The reviews are not ${REVIEWER_MODEL}'s at ${DECIDING_EFFORT} effort.`);
  const foreign = draftsProblem(p, drafts, writer);
  if (foreign) held.push(`The saved drafts.json ${foreign}.`);

  /** The review of exactly this text, or null. A record that answers another text holds the run. */
  const reviewOf = (id: string, subject: SlotSubject, result: SlotResult): ReviewRecord | null => {
    const record = reviews?.records.find((r) => r.id === id) ?? null;
    // Not sent, or no answer to use: there is no verdict to bind to a request.
    if (!record || (!record.digest && record.status !== "reviewed" && !record.slot)) return record;
    if (record.digest && record.digest === slotReview("", subject, result).request && record.effort === DECIDING_EFFORT) return record;
    held.push(record.digest && record.effort ? `The review of ${id} answers another request: another draft, company, evidence or prompt.` : `The review of ${id} does not say which request it answers, or at what effort.`);
    return { ...record, status: "failed", slot: undefined, attempts: [{ kind: "mismatch", detail: ["the verdict answers another request"] }] };
  };

  const memos = work.requests.map((request, n): ReadMemo => {
    const id = jobId(n), subject = work.subjects[request.subject]!, draft = drafts.records.find((r) => r.id === id) ?? null;
    const base = { id, ticker: request.ticker, subject, draft };
    if (!draft || draft.reviewed === null) return { ...base, result: null, review: null, settled: null };
    const result = checkAnswer(subject, draft.attempts[draft.reviewed]?.answer);
    if (result.ok !== (draft.status === "passed")) held.push(`The saved state of ${id} is not what its own draft gives.`);
    if (!reviews) return { ...base, result, review: null, settled: null };
    const review = reviewOf(id, subject, result);
    if (review?.status !== "reviewed" || !review.slot) return { ...base, result, review, settled: null };
    return { ...base, result, review, settled: settleReview(subject, result, { request: review.digest ?? "", model: reviews.model ?? "", effort: review.effort ?? "", answer: review.slot }) };
  });
  const faults = work.faults.map((f, n): ReadFault => {
    const base = { id: f.id, kind: f.kind, ticker: f.ticker, about: f.about };
    if (!reviews) return { ...base, caught: null, how: "its review is still running", reviewed: false };
    const subject = work.subjects[f.subject]!, result = checkAnswer(subject, f.draft), record = reviewOf(faultId(n), subject, result);
    if (record?.status !== "reviewed" || !record.slot) return { ...base, caught: false, how: `not reviewed (${record ? describe(record.attempts) : "no record of it"})`, reviewed: false };
    return { ...base, ...caughtFault({ ...f, sentences: result.sentences }, record.slot), reviewed: true };
  });
  return { held, memos, faults };
}

/** Obvious test faults missed or not reviewed that hold a run (plan section 5). One is reported. */
export const MISSES_THAT_HOLD = 2;
/**
 * Why the test faults hold the run. Only what code can prove counts as a miss: a rewrite only a person can read is
 * reported for one to read, and neither holds the run nor counts as caught.
 */
export function faultsThatHold(faults: readonly ReadFault[], codeFaults: readonly CodeFault[]): string[] {
  const obvious = faults.filter((f) => f.kind === "obvious"), missed = obvious.filter((f) => f.caught === false);
  return [...(missed.length >= MISSES_THAT_HOLD ? [`The reviewer missed, or did not review, ${missed.length} of ${obvious.length} obvious test faults.`] : []),
    ...codeFaults.filter((x) => !x.caught).map((f) => `The code checks let through their own ${f.fault} test fault.`)];
}

/** What a run says about its drafts and edits and is never held for (plan section 5). */
export function draftNotes(drafts: DraftState, memos: readonly ReadMemo[]): { notes: string[]; blocked: Record<string, number>; editedOut: number } {
  const notes: string[] = [], blocked: Record<string, number> = {}, attempts = drafts.records.flatMap((r) => r.attempts);
  for (const rule of attempts.flatMap((a) => a.rules ?? [])) blocked[rule] = (blocked[rule] ?? 0) + 1;
  const total = drafts.records.length, passed = drafts.records.filter((r) => r.status === "passed").length;
  if (total && (total - passed) / total > 0.5) notes.push("More than half of the drafts failed.");
  const failures = attempts.filter((a) => a.kind === "checks").length, [top] = Object.entries(blocked).sort((a, b) => b[1] - a[1]);
  if (top && failures > 1 && top[1] / failures > 0.5) notes.push(`One rule, ${top[0]}, blocked ${top[1]} of the ${failures} drafts that failed.`);
  const edited = memos.filter((m) => m.result?.ok && m.review?.slot?.verdict === "edits"), out = edited.filter((m) => m.settled?.outcome === "failed").length;
  if (edited.length && out / edited.length > 0.2) notes.push(`${out} of ${edited.length} edited memos failed the re-check.`);
  return { notes, blocked, editedOut: out };
}
