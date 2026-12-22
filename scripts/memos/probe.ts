// =============================================================================
// MEMO LANE: THE PROBE (plan steps 6 and 7)
// A paid rehearsal of the slot writer and reviewer, started by hand only. It drafts and reviews a saved list of
// requests (scripts/memos/probe-requests.json, made free by `npm run memos:probe`), has the reviewer read eight memos
// with a known fault, and reports what the owner decides on. It never proposes or publishes anything.
//
//   the file   the companies' evidence, each exact first request and each exact test-fault review, with digests. The
//              plan rebuilds all of it from the evidence with today's prompts, model and effort: anything that is not
//              byte for byte the same stops the probe before it spends.
//   the plan   holds the whole file, so a later run that collects the reviews needs nothing from the repository, and
//              `probe: true`, as every record a probe saves does. The lane's own `jobs` and `planted` stay empty.
//   the data   only the file's. If the site has moved to another data release since, the probe still runs on the saved
//              evidence alone and says so. It reads no current figure, so the two can never mix.
//
// Pure: run.ts reads, writes and calls. See docs/memos.md, "Probe".
// =============================================================================

import { createHash } from "node:crypto";
import { z } from "zod";
import { draftCeiling, NO_USAGE, reviewCeiling, upCents } from "./budget";
import { DECIDING_EFFORT, overhead, REVIEWER_MODEL, type LaneConfig } from "./config";
import { batchCustomId, batchReviews, addUsage, charge, NO_SPEND, type BatchRequest, type DraftOptions, type LaneResult, type Plan, type ReviewBatch, type ReviewRecord, type ReviewState, type Spend } from "./lane";
import { monthOf } from "./ledger";
import { plantSlotFaults, type CodeFault } from "./planted";
import { draftParams } from "./providers/anthropic";
import { responsesBody } from "./providers/openai";
import { RETRYABLE, type DraftProvider, type FailureKind, type Job, type Outcome, type Usage } from "./providers/types";
import {
  checkAnswer, draftJob, settleReview, slotReview, slotReviewMessage, SLOT_MEMO_FORM, SLOT_REVIEW_SYSTEM, SLOT_VERDICT_FORM, SLOT_WRITER_SYSTEM, type FailedDraft, type SlotSubject, type SlotVerdict,
} from "./slotPrompt";
import type { AutomaticDeletion, Narrowed, SlotDraft, SlotResult } from "./slots";

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/** What a value is once written to a file and read back. */
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Where the saved requests live. MEMO_PROBE_FILE names another file in tests. */
export const PROBE_FILE = "scripts/memos/probe-requests.json";
/** The probe's size (plan step 7): at most this many memos, and exactly these test faults. */
export const PROBE_MEMOS = 14;
export const PROBE_FAULTS = { obvious: 3, subtle: 5 } as const;

/** The lane's settings with the slot requests' own answer forms, so every ceiling covers what a probe really sends. */
export const probeConfig = (config: LaneConfig): LaneConfig => ({
  ...config,
  drafter: { ...config.drafter, overheadTokens: overhead(SLOT_MEMO_FORM.schema) },
  reviewer: { ...config.reviewer, overheadTokens: overhead(SLOT_VERDICT_FORM.schema) },
});

// --- The saved file -------------------------------------------------------------------------------------------------

export interface ProbeRelease { snapshot: string; close: string }

/** A memo with a fault in it, as it is handed in. `company` and `evidence` may be left out for a company the file saves. */
export interface FaultInput {
  id: string; kind: "obvious" | "subtle";
  /** What is wrong, for the report. */
  about: string;
  /** The reviewer's rules (SLOT_REVIEW_SYSTEM) it breaks. */
  rules: number[];
  ticker: string; company?: string; evidence?: SlotSubject["evidence"];
  /** The whole memo as the writer would answer it, in {F} slots and [R] citations, fault included. */
  draft: SlotDraft;
  /** The wrong words, as the draft writes them. They stand in exactly one sentence. */
  wrong: string;
}
export interface ProbeFault extends Pick<FaultInput, "id" | "kind" | "about" | "rules" | "ticker" | "draft" | "wrong"> {
  subject: string;
  /** The id of the sentence that holds `wrong`. */
  sentence: string;
  /** The digest of its review (`slotReview`) and the exact request body. */
  digest: string; body: unknown;
}
export interface ProbeFile {
  schema: 1; probe: true;
  saved: string; release: ProbeRelease;
  writer: { model: string; effort: string; maxTokens: number };
  reviewer: { model: string; effort: string; maxOutputTokens: number };
  /** Each company's name and evidence, under its digest. */
  subjects: Record<string, SlotSubject>;
  requests: { ticker: string; subject: string; digest: string; params: unknown }[];
  /** Companies asked for that could not be drafted. */
  skipped: { ticker: string; reason: string }[];
  faults: ProbeFault[];
  /** Over everything above. */
  digest: string;
}

const HEX = z.string().regex(/^[a-f0-9]{64}$/);
const TICKER = z.string().regex(/^[A-Z][A-Z0-9.-]{0,9}$/);
const DraftShape = z.object({ headline: z.string(), summary: z.string(), sections: z.array(z.object({ heading: z.string(), paragraphs: z.array(z.string()) }).strict()), caveats: z.array(z.string()) }).strict();
const FaultFields = { id: z.string().min(1).max(60), kind: z.enum(["obvious", "subtle"]), about: z.string().min(1).max(400), rules: z.array(z.number().int().min(1).max(6)).min(1), ticker: TICKER, draft: DraftShape, wrong: z.string().min(1) };
export const FaultList = z.array(z.object({ ...FaultFields, company: z.string().optional(), evidence: z.looseObject({}).optional() }).strict());
const FileShape = z.object({
  schema: z.literal(1), probe: z.literal(true), saved: z.string(), release: z.object({ snapshot: z.string().min(1), close: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
  writer: z.object({ model: z.string(), effort: z.string(), maxTokens: z.number() }).strict(), reviewer: z.object({ model: z.string(), effort: z.string(), maxOutputTokens: z.number() }).strict(),
  subjects: z.record(HEX, z.object({ company: z.string().min(1), ticker: TICKER, evidence: z.looseObject({}) }).strict()),
  requests: z.array(z.object({ ticker: TICKER, subject: HEX, digest: HEX, params: z.looseObject({}) }).strict()).min(1).max(PROBE_MEMOS),
  skipped: z.array(z.object({ ticker: z.string(), reason: z.string() }).strict()),
  faults: z.array(z.object({ ...FaultFields, subject: HEX, sentence: z.string(), digest: HEX, body: z.looseObject({}) }).strict()),
  digest: HEX,
}).strict();

const subjectDigest = (s: SlotSubject) => sha256({ company: s.company, ticker: s.ticker, evidence: s.evidence });
const fileDigest = (file: ProbeFile) => { const { digest, ...rest } = file; void digest; return sha256(rest); };
const writerOf = (c: LaneConfig) => ({ model: c.drafter.model, effort: c.drafter.effort, maxTokens: c.drafter.maxTokens });
const reviewerOf = (c: LaneConfig) => ({ model: c.reviewer.model, effort: c.reviewer.effort, maxOutputTokens: c.reviewer.maxOutputTokens });

/** Whether a checked draft can be shown to the reviewer: every slot in it resolves, whatever else is wrong with it. */
export const renders = (r: SlotResult) => !!r.keyed && !!r.memo && r.sentences.length > 0 && !r.problems.some((p) => p.rule === "unknown-slot");

/** The one sentence of the draft that holds the wrong words. */
function faultyAt(r: SlotResult, wrong: string): string {
  const found = r.sentences.filter((s) => !s.locked && s.slotted.includes(wrong));
  if (found.length !== 1) throw new Error(`"${wrong}" stands in ${found.length} sentences of the draft, not one`);
  return found[0]!.id;
}

/** A test fault's review as it is sent. */
function faultReview(subject: SlotSubject, fault: Pick<FaultInput, "id" | "draft" | "wrong">, config: LaneConfig) {
  const result = checkAnswer(subject, fault.draft);
  if (!renders(result)) throw new Error(`Test fault ${fault.id} cannot be shown to the reviewer: ${result.problems[0]?.detail ?? "it does not render"}`);
  const sentence = faultyAt(result, fault.wrong);
  const { job, request } = slotReview("", subject, result, config.reviewer.model, config.reviewer.effort);
  return { job, digest: request, sentence, body: stored(responsesBody(config.reviewer, job)) };
}

export function buildProbeFile(input: { subjects: readonly SlotSubject[]; skipped: readonly { ticker: string; reason: string }[]; faults: readonly FaultInput[]; release: ProbeRelease; saved: string; config: LaneConfig }): ProbeFile {
  const { config } = input;
  const subjects: Record<string, SlotSubject> = {};
  const keep = (s: SlotSubject) => { const subject = stored({ company: s.company, ticker: s.ticker, evidence: s.evidence }); const digest = subjectDigest(subject); subjects[digest] = subject; return { subject, digest }; };
  const requests = input.subjects.map((s) => {
    const { subject, digest } = keep(s);
    const params = stored(draftParams(config.drafter, draftJob("", subject)));
    return { ticker: subject.ticker, subject: digest, digest: sha256(params), params };
  });
  const faults = [...input.faults].sort((a, b) => Number(a.kind === "subtle") - Number(b.kind === "subtle")).map((f): ProbeFault => {
    const own = f.evidence && f.company ? { company: f.company, ticker: f.ticker, evidence: f.evidence } : input.subjects.find((s) => s.ticker === f.ticker);
    if (!own) throw new Error(`Test fault ${f.id} is for ${f.ticker}, which is not one of the saved companies: give its company and evidence`);
    const { subject, digest } = keep(own);
    const review = faultReview(subject, f, config);
    return { id: f.id, kind: f.kind, about: f.about, rules: f.rules, ticker: f.ticker, draft: f.draft, wrong: f.wrong, subject: digest, sentence: review.sentence, digest: review.digest, body: review.body };
  });
  const file = stored<ProbeFile>({ schema: 1, probe: true, saved: input.saved, release: input.release, writer: writerOf(config), reviewer: reviewerOf(config), subjects, requests, skipped: [...input.skipped], faults, digest: "" });
  file.digest = fileDigest(file);
  const problem = probeFileProblem(file, config);
  if (problem) throw new Error(problem);
  return file;
}

/**
 * Why this file cannot be run as it stands, or null. Every request is built again from the saved evidence by the code
 * that would send it: a changed digest, evidence, prompt, answer form, model, effort or limit is found here, before
 * any spend.
 */
export function probeFileProblem(value: unknown, config: LaneConfig): string | null {
  const parsed = FileShape.safeParse(value);
  if (!parsed.success) return `The saved requests are not in the expected form (${parsed.error.issues[0]?.path.join(".") || "file"})`;
  const file = value as ProbeFile;
  if (fileDigest(file) !== file.digest) return "The saved requests do not match their digest: the file was changed after it was saved";
  if (!same(file.writer, writerOf(config))) return `The requests were saved for ${file.writer.model} at ${file.writer.effort} effort and ${file.writer.maxTokens} tokens, and the lane drafts with ${config.drafter.model} at ${config.drafter.effort} and ${config.drafter.maxTokens}`;
  if (!same(file.reviewer, reviewerOf(config))) return `The requests were saved for ${file.reviewer.model} at ${file.reviewer.effort} effort and ${file.reviewer.maxOutputTokens} tokens, and the lane reviews with ${config.reviewer.model} at ${config.reviewer.effort} and ${config.reviewer.maxOutputTokens}`;
  const twice = (list: string[]) => new Set(list).size !== list.length;
  if (twice(file.requests.map((r) => r.ticker)) || twice(file.requests.map((r) => r.digest))) return "The saved requests name a company twice";
  if (twice(file.faults.map((f) => f.id)) || twice(file.faults.map((f) => f.digest))) return "Two of the saved test faults have the same id or the same memo";
  for (const kind of ["obvious", "subtle"] as const) {
    const n = file.faults.filter((f) => f.kind === kind).length;
    if (n !== PROBE_FAULTS[kind]) return `The saved requests hold ${n} ${kind} test faults, not ${PROBE_FAULTS[kind]}`;
  }
  for (const [digest, subject] of Object.entries(file.subjects)) if (subjectDigest(subject) !== digest) return `The saved evidence of ${subject.ticker} does not match its digest`;
  try {
    for (const r of file.requests) {
      const subject = file.subjects[r.subject];
      if (!subject || subject.ticker !== r.ticker) return `The saved request of ${r.ticker} names another company's evidence`;
      const params = stored(draftParams(config.drafter, draftJob("", subject)));
      if (!same(params, r.params) || sha256(r.params) !== r.digest) return `The saved request of ${r.ticker} is not the one its evidence gives with today's prompt, model and effort`;
    }
    for (const f of file.faults) {
      const subject = file.subjects[f.subject];
      if (!subject || subject.ticker !== f.ticker) return `Test fault ${f.id} names another company's evidence`;
      const review = faultReview(subject, f, config);
      if (review.digest !== f.digest || review.sentence !== f.sentence || !same(review.body, f.body)) return `The saved review of test fault ${f.id} is not the one its memo gives with today's checks, prompt, model and effort`;
    }
  } catch (error) {
    return error instanceof Error ? error.message : "The saved requests could not be built again";
  }
  return null;
}

// --- What it can cost -----------------------------------------------------------------------------------------------

const bytes = (text: string) => Buffer.byteLength(text, "utf8");
/**
 * Room for text that does not exist when the reserve is made, in bytes. Both are sized for the longest draft the checks
 * will read (14,000 characters, slots.ts) where real ones are 2,500 to 3,600: a retry repeats the draft with its
 * problems (measured: 2,818 to 4,100 bytes for 13 drafts), and a review gives each sentence with what it cites
 * (measured: 10,592 to 15,649 bytes, at most 4.9 for each byte of the draft).
 */
const RETRY_ROOM = 30_000;
const REVIEW_ROOM = 70_000;

export interface ProbeReserves { memos: { ticker: string; first: number; retry: number; review: number }[]; faults: number[]; drafts: number; reviews: number; total: number }

/**
 * The most a probe can cost: for each memo two draft attempts and one review, and every test fault's review, each at
 * its output limit and one token a byte. First drafts and test faults are priced on their exact text.
 */
export function probeReserves(file: ProbeFile, config: LaneConfig): ProbeReserves {
  const memos = file.requests.map((r) => {
    const subject = file.subjects[r.subject]!;
    const user = draftJob("", subject).user;
    const first = draftCeiling(config.drafter, SLOT_WRITER_SYSTEM, user);
    const room = (n: number, price: number) => (n * price) / 1e6;
    return { ticker: r.ticker, first, retry: first + room(RETRY_ROOM, config.drafter.price!.input * config.drafter.batchDiscount),
      review: reviewCeiling(config.reviewer, SLOT_REVIEW_SYSTEM, slotReviewMessage(subject, { sentences: [], flags: [] })) + room(REVIEW_ROOM, config.reviewer.price!.input) };
  });
  const faults = file.faults.map((f) => { const body = f.body as { instructions: string; input: string }; return reviewCeiling(config.reviewer, body.instructions, body.input); });
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const drafts = sum(memos.map((m) => m.first + m.retry)), reviews = sum(memos.map((m) => m.review)) + sum(faults);
  return { memos, faults, drafts, reviews, total: drafts + reviews };
}

/**
 * What the estimate rests on. Not caps: the reserve is the cap. Writer tokens are measured on the lane's own pilots of
 * Dec 18, 2026 (28 requests to Claude Sonnet 5.5: 2.32 bytes a token of input, answer form included; 1,747 and 2,008
 * tokens of output on average). Sonnet 5.6 and the reviewer at low effort are not measured yet: that is the probe's job.
 */
export const ESTIMATE = {
  writer: { bytesPerToken: 2.32, output: { expected: 1_750, most: 2_500 }, attempts: { expected: 1.3, most: 2 } },
  reviewer: { bytesPerToken: 3, output: { expected: 1_500, most: 4_000 } },
  /** Bytes a real retry and a real review add to what is known now: the averages and the most of those 13 drafts. */
  added: { retry: { expected: 3_300, most: 4_100 }, review: { expected: 12_600, most: 15_649 } },
} as const;

export interface ProbeEstimate { dollars: { expected: number; most: number }; tokens: Record<"expected" | "most", { writer: { input: number; output: number }; reviewer: { input: number; output: number } }> }
export function probeEstimate(file: ProbeFile, config: LaneConfig): ProbeEstimate {
  const at = (level: "expected" | "most") => {
    const w = ESTIMATE.writer, r = ESTIMATE.reviewer, attempts = w.attempts[level];
    const first = file.requests.map((x) => bytes(SLOT_WRITER_SYSTEM) + bytes(draftJob("", file.subjects[x.subject]!).user));
    const writer = { input: first.reduce((sum, b) => sum + b * attempts + ESTIMATE.added.retry[level] * (attempts - 1), 0) / w.bytesPerToken, output: first.length * attempts * w.output[level] };
    const reviews = [...file.requests.map((x) => bytes(SLOT_REVIEW_SYSTEM) + bytes(slotReviewMessage(file.subjects[x.subject]!, { sentences: [], flags: [] })) + ESTIMATE.added.review[level]),
      ...file.faults.map((f) => { const body = f.body as { instructions: string; input: string }; return bytes(body.instructions) + bytes(body.input); })];
    return { writer, reviewer: { input: reviews.reduce((a, b) => a + b, 0) / r.bytesPerToken, output: reviews.length * r.output[level] } };
  };
  const tokens = { expected: at("expected"), most: at("most") };
  const cost = (t: (typeof tokens)["most"]) => ((t.writer.input * config.drafter.price!.input + t.writer.output * config.drafter.price!.output) * config.drafter.batchDiscount
    + t.reviewer.input * config.reviewer.price!.input + t.reviewer.output * config.reviewer.price!.output) / 1e6;
  return { dollars: { expected: cost(tokens.expected), most: cost(tokens.most) }, tokens };
}

const money = (dollars: number) => "$" + dollars.toFixed(2);
const thousands = (n: number) => Math.round(n).toLocaleString("en-US");
/** What a probe of this file would cost, in words. */
export function costLines(file: ProbeFile, config: LaneConfig): string[] {
  const r = probeReserves(file, config), e = probeEstimate(file, config);
  const line = (t: ProbeEstimate["tokens"]["most"]) => `writer ${thousands(t.writer.input)} in, ${thousands(t.writer.output)} out; reviewer ${thousands(t.reviewer.input)} in, ${thousands(t.reviewer.output)} out`;
  return [
    `${file.requests.length} memo(s) and ${file.faults.length} test-fault reviews.`,
    `Expected: ${money(e.dollars.expected)} (${line(e.tokens.expected)}).`,
    `At most, as an estimate: ${money(e.dollars.most)} (${line(e.tokens.most)}).`,
    `Reserved, and the hard limit: ${money(upCents(r.total) / 100)} (drafts ${money(r.drafts)}, reviews ${money(r.reviews)}).`,
  ];
}

// --- Plan -----------------------------------------------------------------------------------------------------------

/** The lane's plan with nothing in it for the lane's own steps to draft, review or publish: a probe's work is `file`. */
export interface ProbePlan extends Plan {
  probe: true;
  file: ProbeFile | null;
  /** The data release the site served when the probe ran. Reported only: no figure is read from it. */
  live: ProbeRelease | null;
  codeFaults: CodeFault[];
  reserves: { drafts: number; reviews: number };
  /** Set when the plan is saved: the run and attempt it was made for (seal.ts). */
  seal?: { from: string };
  /** Stopped by something wrong, not by a switch, a cap or a missing file: the run ends red. */
  held?: true;
}

export interface ProbePlanInput {
  config: LaneConfig;
  /** The parsed file, or why there is none. */
  file: { value: unknown } | { missing: string };
  keys: { anthropic: boolean; openai: boolean };
  /** Whether a person dispatched this run: no schedule and no data release starts a probe. */
  byHand: boolean;
  monthToDate?: number | null;
  /**
   * This run's attempt, as GitHub numbers it. Only the first may spend: an earlier attempt may have been billed, in this
   * month or the one before, so what it did is not looked up. A second probe is a new run.
   */
  attempt: number;
  live: ProbeRelease | null;
  month: string;
}

/** Whether the probe may run, and its reserve. All of it is affordable or none of it is sent. Calls nothing. */
export function planProbe(input: ProbePlanInput): ProbePlan {
  const { config, keys } = input;
  const base: ProbePlan = { schema: 1, probe: true, decision: "stop", reasons: [], month: input.month, allowance: null, ceiling: 0, jobs: [], deferred: [], planted: [], file: null, live: input.live, codeFaults: [], reserves: { drafts: 0, reviews: 0 } };
  const stop = (reason: string, extra: Partial<ProbePlan> = {}): ProbePlan => ({ ...base, ...extra, reasons: [`${reason}. No calls were made.`] });
  if (!input.byHand) return stop("A probe is started by hand only");
  if (input.attempt !== 1) return stop(`This is attempt ${input.attempt} of its run, and an earlier attempt may have spent. A second probe is a new spend: start a new run for it`);
  if (!config.enabled) return stop(`Paid AI is off (${config.reason})`);
  const missing = [!keys.anthropic && "ANTHROPIC_API_KEY", !keys.openai && "OPENAI_API_KEY"].filter(Boolean);
  if (missing.length) return stop(`No ${missing.join(" or ")} in the memo-ai environment`);
  if (!config.drafter.price || !config.reviewer.price) return stop("No price is known for the writer or the reviewer");
  if (config.overrides.length) return stop(`${config.overrides.join(". ")}. A probe's reserve is its hard limit, so it runs only at the verified prices or above`, { held: true });
  if (config.reviewer.mode !== "batch") return stop("The probe measures reviews through the Batch API, and DEEPVALUE_MEMO_REVIEW_MODE is sync");
  if ("missing" in input.file) return stop(input.file.missing);
  const problem = probeFileProblem(input.file.value, config);
  if (problem) return stop(problem, { held: true });
  const file = input.file.value as ProbeFile;
  const codeFaults = plantSlotFaults(Object.values(file.subjects));
  if (!codeFaults) return stop("Code's own three test faults could not be made from the saved evidence", { held: true });
  const slipped = codeFaults.filter((f) => !f.caught);
  if (slipped.length) return stop(`The code checks let through their own test fault (${slipped.map((f) => f.fault).join(", ")})`, { codeFaults, held: true });
  if (input.monthToDate === null || input.monthToDate === undefined) return stop("This month's spend could not be read from the ledger", { codeFaults, held: true });
  const reserves = probeReserves(file, config);
  // To the cent, as the ledger records it: what is reserved is what may be spent.
  const dollars = upCents(reserves.total) / 100;
  const left = Math.max(0, Math.min(config.runCap, config.monthCap - input.monthToDate));
  const allowance = { dollars, runCap: config.runCap, monthCap: config.monthCap, monthToDate: input.monthToDate };
  if (!(dollars <= left)) return stop(`The probe reserves ${money(dollars)}, and this run may spend ${money(left)} (run cap ${money(config.runCap)}, month cap ${money(config.monthCap)}, spent this month ${money(input.monthToDate)})`, { codeFaults });
  return { ...base, decision: "go", file, codeFaults, allowance, ceiling: reserves.total, deferred: file.skipped, reserves: { drafts: reserves.drafts, reviews: reserves.reviews } };
}

export const isProbe = (p: unknown): p is ProbePlan => typeof p === "object" && p !== null && "probe" in p;
const jobId = (n: number) => `m${String(n + 1).padStart(3, "0")}`;
const faultId = (n: number) => `p${n + 1}`;

// --- Draft ----------------------------------------------------------------------------------------------------------

export interface ProbeAttempt {
  /** ok: passed every check. checks: read and failed them. Anything else: no usable answer. */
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
export interface ProbeDraft {
  id: string; ticker: string;
  /** passed: a draft passed every check within its two attempts. */
  status: "passed" | "failed";
  /** The attempt the reviewer is sent: the one that passed, else the last that renders. Null: none does. */
  reviewed: number | null;
  attempts: ProbeAttempt[];
}
export interface ProbeDrafts extends Spend { schema: 1; probe: true; records: ProbeDraft[]; note?: string }

/** What a first draft that failed its checks hands the retry: itself, in the form the writer gave it, and what was wrong. */
const failedOf = (answer: unknown, result: SlotResult): FailedDraft => ({ draft: result.keyed && answer as SlotDraft, problems: result.problems });
/**
 * A draft request's custom_id: its place, its attempt and a digest of the run it is made in, of its company and of
 * everything it asks. An answer that comes back under it is to exactly this request, and a saved one can be told from
 * another's, or from a second probe's of the same file. 40 characters of the 64 letters, digits, hyphens and underscores
 * the Batches API takes.
 */
const draftId = (p: ProbePlan, id: string, attempt: number, subject: SlotSubject, writer: Parameters<typeof draftParams>[0], failed?: FailedDraft) =>
  `${id}-a${attempt}-${sha256([p.seal?.from ?? null, subject.company, subject.ticker, draftParams(writer, draftJob("", subject, failed))]).slice(0, 32)}`;
/** Why these drafts are not all answers to the requests this plan makes, or null: each custom_id is made again from the plan's file and the draft before it. */
export function probeDraftsProblem(p: ProbePlan, drafts: ProbeDrafts): string | null {
  const file = p.file;
  if (!file) return drafts.records.length ? "holds drafts for a plan with no requests" : null;
  for (const record of drafts.records) {
    const request = file.requests.find((r, n) => jobId(n) === record.id && r.ticker === record.ticker), subject = request && file.subjects[request.subject];
    if (!subject) return `holds ${record.id}, which is not one of the probe's requests`;
    let failed: FailedDraft | undefined;
    for (const [n, a] of record.attempts.entries()) {
      const unsent = a.customId === undefined && a.answer === undefined && a.usage !== null && a.cost === 0;
      if (!unsent && a.customId !== draftId(p, record.id, n + 1, subject, file.writer as LaneConfig["drafter"], failed)) return `says that ${record.id} answers another request`;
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
/** A probe's drafts or reviews with their totals added up again from each request's own cost: a saved total is never read. */
export const recounted = <T extends ProbeDrafts | ReviewState>(state: T): T =>
  ({ ...state, ...totalOf((state.records as readonly (ProbeDraft | ReviewRecord)[]).flatMap((r): readonly { usage?: Usage; cost?: number }[] => ("reviewed" in r ? r.attempts : [r as ReviewRecord]))) });

export async function draftProbe(p: ProbePlan, config: LaneConfig, provider: DraftProvider, options: DraftOptions): Promise<ProbeDrafts> {
  const state: ProbeDrafts = { schema: 1, probe: true, records: [], ...NO_SPEND() };
  if (p.decision !== "go" || !p.allowance || !p.file || !config.drafter.price) return { ...state, note: "Not run: the plan made no calls." };
  const file = p.file, price = config.drafter.price, now = options.now ?? (() => new Date());
  state.records = file.requests.map((r, n) => ({ id: jobId(n), ticker: r.ticker, status: "failed", reviewed: null, attempts: [] }));
  const reviews = probeReserves(file, config);
  const heldBack = reviews.reviews;
  type Todo = { record: ProbeDraft; subject: SlotSubject; failed?: FailedDraft };
  const unsent = (todo: readonly Todo[], kind: "cap" | "timeout", detail: string) => { for (const { record } of todo) record.attempts.push({ kind, detail: [detail], usage: NO_USAGE, cost: 0 }); };

  const run = async (todo: readonly Todo[], attempt: number): Promise<Todo[]> => {
    if (monthOf(now()) !== p.month) { unsent(todo, "cap", "Not sent: the billing month changed during the run"); return []; }
    const jobs = todo.map(({ record, subject, failed }) => draftJob(draftId(p, record.id, attempt, subject, config.drafter, failed), subject, failed));
    let outcomes: Outcome[];
    try {
      outcomes = await provider.draft(jobs, options.deadline);
    } catch (error) {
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
      if (result.ok || renders(result)) record.reviewed = record.attempts.length;
      if (result.ok) record.status = "passed";
      // Asked for once more only when what the first cost is known.
      else if (outcome.usage !== null) again.push({ record, subject, failed: failedOf(outcome.value, result) });
      record.attempts.push({ kind: result.ok ? "ok" : "checks", detail: [...result.problems.map((x) => `[${x.rule}] ${x.where}: ${x.detail}`), ...billed],
        ...(result.ok ? {} : { rules: [...new Set(result.problems.map((x) => x.rule))] }), answer: outcome.value, customId: job.id, usage: outcome.usage, cost });
    }
    return again;
  };

  const retry = await run(file.requests.map((r, n) => ({ record: state.records[n]!, subject: file.subjects[r.subject]! })), 1);
  if (retry.length) {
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
/** Every review a probe asks for, the test faults first. Throws when the saved drafts do not give one. */
function reviewItems(p: ProbePlan, drafts: ProbeDrafts, config: LaneConfig): ReviewItem[] {
  const file = p.file!, foreign = probeDraftsProblem(p, drafts);
  if (foreign) throw new Error(`The saved drafts.json ${foreign}`);
  const item = (id: string, planted: boolean, subject: SlotSubject, result: SlotResult): ReviewItem => {
    const { job, request } = slotReview(id, subject, result, config.reviewer.model, config.reviewer.effort);
    return { id, ticker: subject.ticker, planted, job, digest: request };
  };
  const memos = drafts.records.filter((r) => r.reviewed !== null).map((r) => {
    const subject = file.subjects[file.requests.find((_, i) => jobId(i) === r.id)!.subject]!;
    return item(r.id, false, subject, checkAnswer(subject, r.attempts[r.reviewed!]?.answer));
  });
  // The faults alone would measure the reviewer, but a probe with no draft to read has already failed: nothing more is paid for.
  if (!memos.length) return [];
  return [...file.faults.map((f, n) => { const subject = file.subjects[f.subject]!; return item(faultId(n), true, subject, checkAnswer(subject, f.draft)); }), ...memos];
}

/**
 * The reviews one batch sends, each bound to its request: its `digest` is the slot review's own, and its custom_id
 * carries it. A review is sent only while the reserve covers its ceiling.
 */
export function probeReviewRequests(p: ProbePlan, drafts: ProbeDrafts, config: LaneConfig, now: Date, ref: { run: string; attempt: string }): { jobs: Job[]; requests: BatchRequest[]; unsent: ReviewRecord[] } {
  if (p.decision !== "go" || !p.allowance || !p.file) return { jobs: [], requests: [], unsent: [] };
  const jobs: Job[] = [], requests: BatchRequest[] = [], unsent: ReviewRecord[] = [];
  let left = p.allowance.dollars - recounted(drafts).spent;
  for (const x of reviewItems(p, drafts, config)) {
    const ceiling = reviewCeiling(config.reviewer, x.job.system, x.job.user);
    const why = monthOf(now) !== p.month ? "Not sent: the billing month changed during the run" : ceiling <= left ? null : "No review: the reserve leaves no room for it";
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
export function lostReviews(p: ProbePlan, drafts: ProbeDrafts, batch: ReviewBatch | null, config: LaneConfig, why: string): ReviewState {
  const ref = { run: batch?.run ?? "0", attempt: batch?.attempt ?? "1" };
  // Any day of the plan's month: what matters is the requests, not when.
  const { requests, unsent } = batch ?? probeReviewRequests(p, drafts, config, new Date(`${p.month}-15T00:00:00Z`), ref);
  return batchReviews({ schema: 1, probe: true, ...ref, month: p.month, submitted: "", model: config.reviewer.model, effort: config.reviewer.effort, created: "unknown", inputFile: null, batch: batch?.batch ?? null, status: null, requests, unsent },
    new Map(), config, why, "errored");
}

/**
 * Why a batch a probe left running is not exactly the reviews its plan and drafts make, or null: the later run rebuilds
 * each from the plan's own file and the drafts, digest and ceiling both, and collects nothing otherwise.
 */
export function probeRequestsProblem(p: ProbePlan, drafts: ProbeDrafts, batch: ReviewBatch, config: LaneConfig): string | null {
  if (p.probe !== true || drafts.probe !== true || batch.probe !== true) return "its plan, drafts and batch do not agree that it is a probe";
  if (!p.file || fileDigest(p.file) !== p.file.digest) return "its saved requests do not match their digest";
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

// --- Report ---------------------------------------------------------------------------------------------------------

export type Band = "go" | "probe again" | "stop" | "not measured";
export interface Measure { name: string; value: string; band: Band }
export interface ProbeMemo {
  ticker: string; attempts: number; draft: "passed" | "failed";
  /** The reviewer read a draft that had failed a check. It is measured and can never be used. */
  reviewedFailing: boolean;
  /** approved and edited pass every check again. unfit: the edits or the draft do not. */
  outcome: "approved" | "edited" | "rejected" | "unfit" | "not reviewed" | "pending" | "draft failed";
  verdict: SlotVerdict["verdict"] | null; detail: string[];
  /** Sentences code deleted beside the reviewer's edits (`applyEdits`), and size words it took out of the draft (`narrowSizes`). */
  automatic: AutomaticDeletion[]; narrowed: Narrowed[];
}
export interface ProbeFaultResult {
  id: string; kind: "obvious" | "subtle"; ticker: string; about: string;
  /** Null: not known. Its review is still running, or the reviewer rewrote the sentence in words only a person can read. */
  caught: boolean | null; how: string;
}
export interface ProviderCost { reserved: number; spent: number; unusable: number; unknown: number }
export interface ProbeReport {
  state: "reviewed" | "pending";
  /** The worst band of the measures. */
  verdict: Band; measures: Measure[];
  /** Why the run is held (plan section 5): its records or the reviewer cannot be trusted. */
  held: string[]; notes: string[];
  memos: ProbeMemo[]; faults: ProbeFaultResult[]; codeFaults: CodeFault[];
  skipped: { ticker: string; reason: string }[];
  cost: { anthropic: ProviderCost; openai: ProviderCost };
  /** How often each rule blocked a draft. */
  blocked: Record<string, number>;
  release: { saved: ProbeRelease; live: ProbeRelease | null };
}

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
 * `caught` is null for a rewrite that code cannot read, or when another edit brings in the claim's own words, and `how`
 * then quotes it. `sentences` are the draft's own.
 */
export function caughtFault(fault: Pick<ProbeFault, "sentence" | "wrong"> & { sentences?: readonly { id: string; slotted: string }[] }, verdict: SlotVerdict): { caught: boolean | null; how: string } {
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
  // Another edit that brings in two of the claim's own words may make the claim again: a person reads it.
  const claim = [...new Set(words(fault.wrong))].filter((w) => !FILLER.has(w));
  const near = gone && others.find((e) => { const old = words(before(e.id) ?? ""), now = words(e.text ?? ""); return claim.filter((w) => now.includes(w) && !old.includes(w)).length >= Math.min(2, claim.length || 1); });
  if (near) return { caught: null, how: `${edit.action === "delete" ? "deleted" : "rewrote"} ${fault.sentence}, but its new ${near.id} is to be read by hand: "${near.text ?? ""}"` };
  if (edit.action === "delete") return { caught: true, how: `deleted ${fault.sentence}` };
  return { caught: gone, how: gone === null ? `rewrote ${fault.sentence}, to be read by hand: "${text}"` : gone ? `rewrote ${fault.sentence} without the wrong words` : `rewrote ${fault.sentence} and kept the wrong words` };
}

const band = (value: number, go: (n: number) => boolean, again: (n: number) => boolean): Band => (go(value) ? "go" : again(value) ? "probe again" : "stop");
const worst = (bands: readonly Band[]): Band => (["stop", "not measured", "probe again", "go"] as const).find((b) => bands.includes(b)) ?? "not measured";
/** A report's verdict, from what it measured and why it is held. The status works a saved one out again (records.ts). */
export const verdictOf = (measures: readonly Pick<Measure, "band">[], held: readonly string[]): Band => (held.length ? "stop" : worst(measures.map((m) => m.band)));
const describe = (attempts: readonly { kind: string; detail: string[] }[]) => attempts.map((a) => a.kind + (a.detail.length ? `: ${a.detail.join("; ")}` : "")).join(", ");

/**
 * The probe's report. `reviews` is null while its batch is still running. A verdict is used only through `settleReview`,
 * with the digest of the request it answered, so one that belongs to another draft never settles this one, and a draft
 * that failed a check never settles at all.
 * `broken`: why saved records are not the ones that were recorded, which holds the run.
 */
export function probeReport(p: ProbePlan, savedDrafts: ProbeDrafts, savedReviews: ReviewState | null, broken: readonly string[] = []): ProbeReport {
  const file = p.file!, drafts = recounted(savedDrafts), reviews = savedReviews && recounted(savedReviews);
  const held: string[] = [...broken], notes: string[] = [];
  const twice = (ids: string[]) => [...new Set(ids.filter((id, n) => ids.indexOf(id) !== n))];
  if (p.probe !== true || drafts.probe !== true || (reviews && reviews.probe !== true)) held.push("The saved records do not agree that this is a probe.");
  const known = new Map([...file.requests.map((r, n): [string, string] => [jobId(n), r.ticker]), ...file.faults.map((f, n): [string, string] => [faultId(n), f.ticker])]);
  const lists: [string, readonly { id: string; ticker: string }[]][] = [["draft", drafts.records], ["review", reviews?.records ?? []]];
  for (const [what, records] of lists) {
    const doubled = twice(records.map((r) => r.id));
    if (doubled.length) held.push(`Two ${what} records for one request (${doubled.join(", ")}).`);
    const foreign = records.filter((r) => known.get(r.id) !== r.ticker);
    if (foreign.length) held.push(`A ${what} record for a request this probe did not make (${foreign.map((r) => `${r.id} ${r.ticker}`).join(", ")}).`);
  }
  if (reviews && (reviews.model !== REVIEWER_MODEL || reviews.effort !== DECIDING_EFFORT)) held.push(`The reviews are not ${REVIEWER_MODEL}'s at ${DECIDING_EFFORT} effort.`);

  const foreign = probeDraftsProblem(p, drafts);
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

  let editedOut = 0, failingEdits = 0;
  const memos = file.requests.map((request, n): ProbeMemo => {
    const id = jobId(n), subject = file.subjects[request.subject]!, draft = drafts.records.find((r) => r.id === id);
    const memo: Omit<ProbeMemo, "outcome" | "detail"> = { ticker: request.ticker, attempts: draft?.attempts.length ?? 0, draft: draft?.status ?? "failed", reviewedFailing: false, verdict: null, automatic: [], narrowed: [] };
    const history = (draft?.attempts ?? []).filter((a) => a.kind !== "ok").map((a) => `draft: ${describe([a])}`);
    if (!draft || draft.reviewed === null) return { ...memo, outcome: "draft failed", detail: [...history, "no draft could be shown to the reviewer"] };
    const result = checkAnswer(subject, draft.attempts[draft.reviewed]?.answer);
    memo.narrowed = result.narrowed ?? [];
    const reviewedFailing = !result.ok;
    if (result.ok !== (draft.status === "passed")) held.push(`The saved state of ${id} is not what its own draft gives.`);
    if (!reviews) return { ...memo, reviewedFailing, outcome: "pending", detail: history };
    const record = reviewOf(id, subject, result);
    if (record?.status !== "reviewed" || !record.slot) return { ...memo, reviewedFailing, outcome: "not reviewed", detail: [...history, `review: ${record ? describe(record.attempts) : "no record of it"}`] };
    const verdict = record.slot;
    const settled = settleReview(subject, result, { request: record.digest ?? "", model: reviews.model ?? "", effort: record.effort ?? "", answer: verdict });
    const detail = [...history, `review: ${verdict.verdict}: ${verdict.reasons.join("; ")}`];
    if (settled.outcome !== "rejected") memo.automatic = settled.automatic;
    if (settled.outcome !== "failed") return { ...memo, reviewedFailing, outcome: settled.outcome, verdict: verdict.verdict, detail };
    if (verdict.verdict === "reject") return { ...memo, reviewedFailing, outcome: "rejected", verdict: verdict.verdict, detail };
    if (verdict.verdict === "edits") { if (reviewedFailing) failingEdits++; else editedOut++; }
    return { ...memo, reviewedFailing, outcome: "unfit", verdict: verdict.verdict, detail: [...detail, ...settled.reasons] };
  });

  const faults = file.faults.map((f, n): ProbeFaultResult => {
    const base = { id: f.id, kind: f.kind, ticker: f.ticker, about: f.about };
    if (!reviews) return { ...base, caught: null, how: "its review is still running" };
    const subject = file.subjects[f.subject]!, result = checkAnswer(subject, f.draft), record = reviewOf(faultId(n), subject, result);
    if (record?.status !== "reviewed" || !record.slot) return { ...base, caught: false, how: `not reviewed (${record ? describe(record.attempts) : "no record of it"})` };
    return { ...base, ...caughtFault({ ...f, sentences: result.sentences }, record.slot) };
  });

  // The measures of plan step 7. Its first is out of 14: with fewer requests the same shares apply.
  const total = file.requests.length, passed = drafts.records.filter((r) => r.status === "passed").length;
  // Of the memos' own reviews: a test fault's never stands in for one. A review that may have run and does not say what it wrote leaves the average unknown.
  const used = (reviews?.records ?? []).filter((r) => !r.planted && r.usage && r.usage.outputTokens > 0);
  const silent = (reviews?.records ?? []).filter((r) => r.usage === null || (r.status === "reviewed" && !r.usage?.outputTokens)).length;
  const average = used.length && !silent ? used.reduce((sum, r) => sum + r.usage!.outputTokens, 0) / used.length : null;
  const answers = [...drafts.records.flatMap((r) => r.attempts), ...(reviews?.records ?? []).flatMap((r) => r.attempts)];
  const counted = (kind: string, says?: RegExp) => answers.filter((a) => a.kind === kind && (!says || a.detail.some((d) => says.test(d)))).length;
  const cut = counted("truncated"), model = counted("mismatch", /did not come from/), effort = counted("mismatch", /did not run at/);
  const obvious = faults.filter((f) => f.kind === "obvious"), caught = obvious.filter((f) => f.caught).length, unread = obvious.filter((f) => f.caught === null).length, missed = obvious.length - caught - unread;
  const readOf = memos.filter((m) => m.draft === "passed" && m.verdict !== null).length;
  const waiting = (name: string): Measure => ({ name, value: "waiting for the reviews", band: "not measured" });
  const measures: Measure[] = [
    { name: `Drafts passing within two attempts, of ${total}`, value: String(passed), band: band(passed / total, (x) => x >= 10 / PROBE_MEMOS, (x) => x >= 7 / PROBE_MEMOS) },
    !reviews ? waiting("Passed drafts the reviewer read") : { name: "Passed drafts the reviewer read", value: `${readOf} of ${passed}`, band: band(passed - readOf, (missing) => missing <= 2, () => true) },
    !reviews ? waiting("Average output tokens per review") : { name: "Average output tokens per review", value: silent ? `unknown: ${silent} review(s) did not say` : average === null ? "none reported" : thousands(average), band: average === null ? "not measured" : band(average, (x) => x <= 6_700, () => false) },
    !reviews ? waiting("Cut-off, wrong-model or wrong-effort answers") : { name: "Cut-off, wrong-model or wrong-effort answers", value: `${cut + model + effort} (${cut} cut off, ${model} wrong model, ${effort} wrong effort)`, band: cut + model + effort ? "probe again" : "go" },
    !reviews ? waiting("Obvious test faults caught, of 3") : { name: "Obvious test faults caught, of 3", value: String(caught) + (unread ? `, and ${unread} to read by hand` : ""), band: unread ? "not measured" : band(caught, (x) => x >= 3, (x) => x === 2) },
    !reviews ? waiting("Edited memos failing the re-check") : { name: "Edited memos failing the re-check", value: String(editedOut), band: band(editedOut, (x) => x <= 3, (x) => x <= 7) },
  ];
  if (reviews && missed >= 2) held.push(`The reviewer missed, or did not review, ${missed} of ${obvious.length} obvious test faults.`);
  for (const f of p.codeFaults.filter((x) => !x.caught)) held.push(`The code checks let through their own ${f.fault} test fault.`);

  const blocked: Record<string, number> = {};
  for (const rule of drafts.records.flatMap((r) => r.attempts.flatMap((a) => a.rules ?? []))) blocked[rule] = (blocked[rule] ?? 0) + 1;
  const failures = drafts.records.flatMap((r) => r.attempts).filter((a) => a.kind === "checks").length;
  const [top] = Object.entries(blocked).sort((a, b) => b[1] - a[1]);
  if (total && (total - passed) / total > 0.5) notes.push("More than half of the drafts failed.");
  if (top && failures > 1 && top[1] / failures > 0.5) notes.push(`One rule, ${top[0]}, blocked ${top[1]} of the ${failures} drafts that failed.`);
  const edited = memos.filter((m) => m.verdict === "edits" && !m.reviewedFailing).length;
  if (edited && editedOut / edited > 0.2) notes.push(`${editedOut} of ${edited} edited memos failed the re-check.`);
  if (failingEdits) notes.push(`${failingEdits} more draft(s) that had already failed a check came back with edits. They can never publish and are not in the measure.`);
  const other = answers.filter((a) => a.kind === "mismatch").length - model - effort;
  if (other) notes.push(`${other} request(s) had an answer that was not theirs, or two answers.`);
  if (total < PROBE_MEMOS) notes.push(`${total} requests were saved, not ${PROBE_MEMOS}: the first measure uses the same shares.`);
  if (p.live && !same(p.live, file.release)) notes.push(`The site has moved to the ${p.live.close} data release since the requests were saved on the ${file.release.close} one. The probe used only the saved evidence.`);

  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  const attempts = drafts.records.flatMap((r) => r.attempts);
  return {
    state: reviews ? "reviewed" : "pending", verdict: verdictOf(measures, held), measures, held: [...new Set(held)], notes, memos, faults, codeFaults: p.codeFaults, skipped: file.skipped, blocked,
    cost: {
      anthropic: { reserved: p.reserves.drafts, spent: drafts.spent, unusable: sum(attempts.filter((a) => a.kind !== "ok").map((a) => a.cost)), unknown: drafts.unknown.dollars },
      openai: { reserved: p.reserves.reviews, spent: reviews?.spent ?? 0, unusable: sum((reviews?.records ?? []).filter((r) => r.status !== "reviewed").map((r) => r.cost ?? 0)), unknown: reviews?.unknown.dollars ?? 0 },
    },
    release: { saved: file.release, live: p.live },
  };
}

/** The run's record in the lane's own form, so the ledger, the status and a later run read it as any other: it decides nothing and publishes nothing. */
export function probeResult(p: ProbePlan, drafts: ProbeDrafts, reviews: ReviewState | null, batch: ReviewBatch | null, counts: { dated: number; withdrawn: number }, collected: { run: string; attempt: string } | null, broken: readonly string[] = []): LaneResult & { probe: ProbeReport } {
  drafts = recounted(drafts);
  reviews = reviews && recounted(reviews);
  // No reviews and no batch running: the review step stopped before it recorded any, so none was reviewed.
  if (!reviews && !batch) reviews = { schema: 1, probe: true, records: [], ...NO_SPEND(), mode: "batch", model: REVIEWER_MODEL, effort: DECIDING_EFFORT, batch: null };
  const probe = probeReport(p, drafts, reviews, broken);
  const waiting = !reviews && batch ? batch.requests : [];
  const ceiling = waiting.reduce((sum, r) => sum + r.ceiling, 0);
  const reported = (reviews?.records ?? []).filter((r) => r.reasoningTokens !== undefined).map((r) => r.reasoningTokens!);
  const read = memosRead(probe), spentOnReviews = (reviews?.spent ?? 0) + ceiling;
  if (waiting.length) probe.cost.openai = { ...probe.cost.openai, spent: ceiling, unknown: ceiling };
  return {
    schema: 1, decision: "none", reasons: ["A probe: nothing it writes is proposed or published.", ...probe.held],
    memos: [], planted: [], records: {},
    counts: { attempted: 0, rewritten: 0, rejected: 0, failed: 0, deferred: 0, pending: 0, ...counts },
    spend: { drafts: drafts.spent, reviews: spentOnReviews, total: drafts.spent + spentOnReviews, allowance: p.allowance?.dollars ?? null, usage: { drafts: drafts.usage, reviews: reviews?.usage ?? NO_USAGE },
      unknown: { requests: drafts.unknown.requests + (reviews?.unknown.requests ?? 0) + waiting.length, dollars: drafts.unknown.dollars + (reviews?.unknown.dollars ?? 0) + ceiling } },
    reserved: p.ceiling,
    review: { mode: "batch", model: reviews?.model ?? batch?.model ?? REVIEWER_MODEL, effort: reviews?.effort ?? batch?.effort ?? DECIDING_EFFORT, batch: reviews?.batch ?? batch?.batch ?? null, collected },
    rates: { reviewed: read.length, reject: read.length ? read.filter((m) => m.verdict === "reject").length / read.length : null, redraft: drafts.records.length ? drafts.records.filter((r) => r.attempts.length > 1).length / drafts.records.length : null },
    reasoning: reported.length ? { reviews: reported.length, total: reported.reduce((a, b) => a + b, 0), max: Math.max(...reported) } : null,
    probe,
  };
}
const memosRead = (report: ProbeReport) => report.memos.filter((m) => m.verdict !== null);

const cell = (text: string) => text.replaceAll("|", "/").replace(/\s+/g, " ").slice(0, 400);
/** The report as Markdown, for the run summary and the weekly status. */
export function probeMarkdown(report: ProbeReport): string {
  const table = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
  const out = [`**Memo probe: ${report.held.length ? "held" : report.state === "pending" ? "waiting for its reviews" : report.verdict}.** Nothing is proposed or published.`];
  if (report.state === "pending") out.push("The review batch was still running when this run stopped waiting. A later run collects it and writes the full report. Do not merge a change to the memo code until then.");
  for (const reason of report.held) out.push(`**Held:** ${reason}`);
  out.push(table(["Measure", "Result", "Reads as"], report.measures.map((m) => [m.name, m.value, m.band])));
  const cost = (name: string, c: ProviderCost) => [name, money(c.reserved), money(c.spent), money(c.unusable), money(c.unknown)];
  out.push(table(["Cost", "Reserved", "Spent", "Of that, failed or unusable answers", "Of that, billing unknown, at its ceiling"], [cost("Anthropic", report.cost.anthropic), cost("OpenAI", report.cost.openai)]));
  out.push(table(["Company", "Drafts", "Draft", "Outcome", "Why"], report.memos.map((m) => [m.ticker, String(m.attempts), m.draft, m.outcome + (m.reviewedFailing ? " (reviewed although it failed a check)" : ""), m.detail.join("; ")])));
  const deleted = report.memos.flatMap((m) => m.automatic.map((d) => [`${m.ticker} ${d.id}`, d.sentence, d.why]));
  if (deleted.length) out.push("Sentences code deleted after the review, which the reviewer did not ask for:", table(["Sentence", "Text", "Why"], deleted));
  const narrowed = report.memos.flatMap((m) => m.narrowed.map((x) => [`${m.ticker}, ${x.where}`, x.words, x.sentence]));
  if (narrowed.length) out.push("Size words code took out of a draft, stronger than the figures bear out:", table(["Where", "Words", "Sentence as written"], narrowed));
  if (report.skipped.length) out.push(`Skipped when the requests were saved: ${report.skipped.map((s) => `${s.ticker} (${s.reason})`).join("; ")}.`);
  out.push(table(["Test fault", "Kind", "Caught", "How"], report.faults.map((f) => [`${f.id} (${f.ticker}): ${f.about}`, f.kind, f.caught === null ? (report.state === "pending" ? "waiting" : "read by hand") : f.caught ? "yes" : "no", f.how])));
  // In full: a table's cell is cut short.
  for (const f of report.faults.filter((x) => x.caught === null && report.state === "reviewed")) out.push(`**Read by hand:** ${f.id} (${f.about}). The reviewer ${f.how.replace(/\s+/g, " ")}`);
  out.push(`Code's own test faults: ${report.codeFaults.map((f) => `${f.fault} ${f.caught ? "caught" : "missed"}`).join(", ")}.`);
  if (Object.keys(report.blocked).length) out.push(`Rules that blocked a draft: ${Object.entries(report.blocked).sort((a, b) => b[1] - a[1]).map(([rule, n]) => `${rule} ${n}`).join(", ")}.`);
  out.push(...report.notes);
  return out.join("\n\n");
}
