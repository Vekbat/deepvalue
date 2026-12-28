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

import { z } from "zod";
import { plain } from "./allowed.mjs";
import { NO_USAGE, upCents } from "./budget";
import { DECIDING_EFFORT, REVIEWER_MODEL, type LaneConfig } from "./config";
import { FaultFields, HEX, SubjectShape, TICKER, type FaultInput } from "./faults";
import type { LaneResult } from "./lane";
import { describe, draftNotes, faultReview as reviewOfFault, faultsThatHold, readAnswers, recounted, reservesOf, sha256, subjectDigest, type DraftState, type PaidPlan, type ReadFault, type TestFault, type Work } from "./paid";
import { plantSlotFaults, type CodeFault } from "./planted";
import { draftParams } from "./providers/anthropic";
import { responsesBody } from "./providers/openai";
import { NO_SPEND, type ReviewBatch, type ReviewState } from "./reviewBatch";
import { draftJob, slotReviewMessage, SLOT_REVIEW_SYSTEM, SLOT_WRITER_SYSTEM, type SlotSubject, type SlotVerdict } from "./slotPrompt";
import type { Narrowed } from "./slots";

/** What a value is once written to a file and read back. */
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Where the saved requests live. MEMO_PROBE_FILE names another file in tests. */
export const PROBE_FILE = "scripts/memos/probe-requests.json";
/** The probe's size (plan step 7): at most this many memos, and exactly these test faults. */
export const PROBE_MEMOS = 14;
export const PROBE_FAULTS = { obvious: 3, subtle: 5 } as const;

// --- The saved file -------------------------------------------------------------------------------------------------

export interface ProbeRelease { snapshot: string; close: string }

/** `digest` is that of its review (`slotReview`), and `body` the exact request body. */
export interface ProbeFault extends TestFault { digest: string; body: unknown }
export interface ProbeFile extends Work {
  schema: 1; probe: true;
  saved: string; release: ProbeRelease;
  writer: { model: string; effort: string; maxTokens: number };
  reviewer: { model: string; effort: string; maxOutputTokens: number };
  requests: { ticker: string; subject: string; digest: string; params: unknown }[];
  /** Companies asked for that could not be drafted. */
  skipped: { ticker: string; reason: string }[];
  faults: ProbeFault[];
  /** The most this probe may reserve, in cents: its reserve at the prices it was saved and approved at. At a higher price it does not run. */
  most: number;
  /** Over everything above. */
  digest: string;
}

const FileShape = z.object({
  schema: z.literal(1), probe: z.literal(true), saved: z.string(), release: z.object({ snapshot: z.string().min(1), close: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
  writer: z.object({ model: z.string(), effort: z.string(), maxTokens: z.number() }).strict(), reviewer: z.object({ model: z.string(), effort: z.string(), maxOutputTokens: z.number() }).strict(),
  subjects: z.record(HEX, SubjectShape),
  requests: z.array(z.object({ ticker: TICKER, subject: HEX, digest: HEX, params: z.looseObject({}) }).strict()).min(1).max(PROBE_MEMOS),
  skipped: z.array(z.object({ ticker: z.string(), reason: z.string() }).strict()),
  faults: z.array(z.object({ ...FaultFields, subject: HEX, sentence: z.string(), digest: HEX, body: z.looseObject({}) }).strict()),
  most: z.number().int().positive(),
  digest: HEX,
}).strict();

const fileDigest = (file: ProbeFile) => { const { digest, ...rest } = file; void digest; return sha256(rest); };
const writerOf = (c: LaneConfig) => ({ model: c.drafter.model, effort: c.drafter.effort, maxTokens: c.drafter.maxTokens });
const reviewerOf = (c: LaneConfig) => ({ model: c.reviewer.model, effort: c.reviewer.effort, maxOutputTokens: c.reviewer.maxOutputTokens });

/** A test fault's review as it is sent, with the exact request body. */
function faultReview(subject: SlotSubject, fault: FaultInput | ProbeFault, config: LaneConfig) {
  const review = reviewOfFault(subject, fault, config);
  return { ...review, body: stored(responsesBody(config.reviewer, review.job)) };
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
  const file = stored<ProbeFile>({ schema: 1, probe: true, saved: input.saved, release: input.release, writer: writerOf(config), reviewer: reviewerOf(config), subjects, requests, skipped: [...input.skipped], faults, most: 0, digest: "" });
  file.most = upCents(reservesOf(file, config).total);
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
  // Last, and only of requests that are the saved ones: the prices are the run's own, and may have been set since.
  const reserve = upCents(reservesOf(file, config).total);
  if (!(reserve <= file.most)) return `At this run's prices the probe would reserve ${money(reserve / 100)}, and its saved requests were approved for at most ${money(file.most / 100)}`;
  return null;
}

// --- What it can cost -----------------------------------------------------------------------------------------------

const bytes = (text: string) => Buffer.byteLength(text, "utf8");
/**
 * What the estimate rests on. Not caps: the reserve is the cap. Measured on the pilot of Dec 26, 2026 (run 51936635859:
 * 26 requests to Claude Sonnet 5.6 and 33 reviews by Astra at low effort), whose requests were built again and their
 * bytes counted. The most is the largest answer seen in it or in the probe of Dec 22. A draft's output is newer: the
 * average of the 28 of the Dec 28 pilot (run 52242801711), under the prompts of Dec 27, and the largest of the free test
 * that day, which the limit now lets finish.
 */
export const ESTIMATE = {
  writer: { bytesPerToken: 2.37, output: { expected: 4_960, most: 9_890 }, attempts: { expected: 1.15, most: 2 } },
  reviewer: { bytesPerToken: 3.4, output: { expected: 360, most: 650 } },
  /** Bytes a real retry and a real review add to what is known before the drafts exist. */
  added: { retry: { expected: 3_300, most: 4_100 }, review: { expected: 12_000, most: 15_700 } },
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
  const r = reservesOf(file, config), e = probeEstimate(file, config);
  const line = (t: ProbeEstimate["tokens"]["most"]) => `writer ${thousands(t.writer.input)} in, ${thousands(t.writer.output)} out; reviewer ${thousands(t.reviewer.input)} in, ${thousands(t.reviewer.output)} out`;
  return [
    `${file.requests.length} memo(s) and ${file.faults.length} test-fault reviews.`,
    `Expected: ${money(e.dollars.expected)} (${line(e.tokens.expected)}).`,
    `At most, as an estimate: ${money(e.dollars.most)} (${line(e.tokens.most)}).`,
    `Reserved, and the hard limit: ${money(upCents(r.total) / 100)}, of at most ${money(file.most / 100)} approved in the file (drafts ${money(r.drafts)}, reviews ${money(r.reviews)}).`,
  ];
}

// --- Plan -----------------------------------------------------------------------------------------------------------

export interface ProbePlan extends PaidPlan {
  probe: true;
  file: ProbeFile | null;
  /** The data release the site served when the probe ran. Reported only: no figure is read from it. */
  live: ProbeRelease | null;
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
  const base: ProbePlan = { schema: 1, probe: true, decision: "stop", reasons: [], month: input.month, allowance: null, ceiling: 0, deferred: [], file: null, live: input.live, codeFaults: [], reserves: { drafts: 0, reviews: 0 } };
  const stop = (reason: string, extra: Partial<ProbePlan> = {}): ProbePlan => ({ ...base, ...extra, reasons: [`${reason}. No calls were made.`] });
  if (!input.byHand) return stop("A probe is started by hand only");
  if (input.attempt !== 1) return stop(`This is attempt ${input.attempt} of its run, and an earlier attempt may have spent. A second probe is a new spend: start a new run for it`);
  if (!config.enabled) return stop(`Paid AI is off (${config.reason})`);
  const missing = [!keys.anthropic && "ANTHROPIC_API_KEY", !keys.openai && "OPENAI_API_KEY"].filter(Boolean);
  if (missing.length) return stop(`No ${missing.join(" or ")} in the memo-ai environment`);
  if (!config.drafter.price || !config.reviewer.price) return stop("No price is known for the writer or the reviewer");
  if (config.overrides.length) return stop(`${config.overrides.join(". ")}. A probe's reserve is its hard limit, so it runs only at the verified prices or above`, { held: true });
  if ("missing" in input.file) return stop(input.file.missing);
  const problem = probeFileProblem(input.file.value, config);
  if (problem) return stop(problem, { held: true });
  const file = input.file.value as ProbeFile;
  const codeFaults = plantSlotFaults(Object.values(file.subjects));
  if (!codeFaults) return stop("Code's own three test faults could not be made from the saved evidence", { held: true });
  const slipped = codeFaults.filter((f) => !f.caught);
  if (slipped.length) return stop(`The code checks let through their own test fault (${slipped.map((f) => f.fault).join(", ")})`, { codeFaults, held: true });
  if (input.monthToDate === null || input.monthToDate === undefined) return stop("This month's spend could not be read from the ledger", { codeFaults, held: true });
  const reserves = reservesOf(file, config);
  // To the cent, as the ledger records it: what is reserved is what may be spent.
  const dollars = upCents(reserves.total) / 100;
  const left = Math.max(0, Math.min(config.runCap, config.monthCap - input.monthToDate));
  const allowance = { dollars, runCap: config.runCap, monthCap: config.monthCap, monthToDate: input.monthToDate };
  // In whole cents: $100 less $90.76 is a hair under $9.24 as a fraction.
  if (!(upCents(reserves.total) <= Math.floor(left * 100 + 1e-7))) return stop(`The probe reserves ${money(dollars)}, and this run may spend ${money(left)} (run cap ${money(config.runCap)}, month cap ${money(config.monthCap)}, spent this month ${money(input.monthToDate)})`, { codeFaults });
  return { ...base, decision: "go", file, codeFaults, allowance, ceiling: reserves.total, deferred: file.skipped, reserves: { drafts: reserves.drafts, reviews: reserves.reviews } };
}

export const isProbe = (p: unknown): p is ProbePlan => typeof p === "object" && p !== null && "probe" in p;

// --- Report ---------------------------------------------------------------------------------------------------------

export type Band = "go" | "probe again" | "stop" | "not measured";
export interface Measure { name: string; value: string; band: Band }
export interface ProbeMemo {
  ticker: string; attempts: number; draft: "passed" | "failed";
  /** The reviewer read a draft that had failed a check. It is measured and can never be used. */
  reviewedFailing: boolean;
  /** held: with the reviewer's edits it passes every check again, and a person would have to read it. unfit: the edits or the draft do not. "edited" is what a saved report calls one that code then accepted. */
  outcome: "approved" | "held" | "edited" | "rejected" | "unfit" | "not reviewed" | "pending" | "draft failed";
  verdict: SlotVerdict["verdict"] | null; detail: string[];
  /** Sentences where code did something else than the reviewer asked (`applyEdits`), and size words it took out of the draft (`narrowSizes`). */
  automatic: { id: string; where: string; sentence: string; why: string }[]; narrowed: Narrowed[];
}
export interface ProviderCost { reserved: number; spent: number; unusable: number; unknown: number }
export interface ProbeReport {
  state: "reviewed" | "pending";
  /** The worst band of the measures. */
  verdict: Band; measures: Measure[];
  /** Why the run is held (plan section 5): its records or the reviewer cannot be trusted. */
  held: string[]; notes: string[];
  memos: ProbeMemo[]; faults: ReadFault[]; codeFaults: CodeFault[];
  skipped: { ticker: string; reason: string }[];
  cost: { anthropic: ProviderCost; openai: ProviderCost };
  /** How often each rule blocked a draft. */
  blocked: Record<string, number>;
  release: { saved: ProbeRelease; live: ProbeRelease | null };
}

const band = (value: number, go: (n: number) => boolean, again: (n: number) => boolean): Band => (go(value) ? "go" : again(value) ? "probe again" : "stop");
const worst = (bands: readonly Band[]): Band => (["stop", "not measured", "probe again", "go"] as const).find((b) => bands.includes(b)) ?? "not measured";
/** A report's verdict, from what it measured and why it is held. The status works a saved one out again (records.ts). */
export const verdictOf = (measures: readonly Pick<Measure, "band">[], held: readonly string[]): Band => (held.length ? "stop" : worst(measures.map((m) => m.band)));

/**
 * The probe's report, from its answers as `readAnswers` reads them (paid.ts). `reviews` is null while its batch is still
 * running. `broken`: why saved records are not the ones that were recorded, which holds the run.
 */
export function probeReport(p: ProbePlan, savedDrafts: DraftState, savedReviews: ReviewState | null, writer: LaneConfig["drafter"], broken: readonly string[] = []): ProbeReport {
  const file = p.file!, drafts = recounted(savedDrafts), reviews = savedReviews && recounted(savedReviews);
  const read = readAnswers(p, drafts, reviews, writer, true), { faults } = read, held: string[] = [...broken, ...read.held];
  const shared = draftNotes(drafts, read.memos), { blocked, editedOut } = shared, notes: string[] = [...shared.notes];
  const memos = read.memos.map(({ ticker, draft, result, review, settled }): ProbeMemo => {
    const history = (draft?.attempts ?? []).filter((a) => a.kind !== "ok").map((a) => `draft: ${describe([a])}`), verdict = settled ? review!.slot! : null;
    const memo: Omit<ProbeMemo, "outcome" | "detail"> = { ticker, attempts: draft?.attempts.length ?? 0, draft: draft?.status ?? "failed", reviewedFailing: !!result && !result.ok, verdict: verdict?.verdict ?? null,
      automatic: settled?.outcome === "held" ? settled.changes.filter((x) => x.code).map((x) => ({ id: x.id, where: x.where, sentence: x.before, why: x.code! })) : [], narrowed: result?.narrowed ?? [] };
    if (!result) return { ...memo, outcome: "draft failed", detail: [...history, "no draft could be shown to the reviewer"] };
    if (!reviews) return { ...memo, outcome: "pending", detail: history };
    if (!settled || !verdict) return { ...memo, outcome: "not reviewed", detail: [...history, `review: ${review ? describe(review.attempts) : "no record of it"}`] };
    const detail = [...history, `review: ${verdict.verdict}: ${verdict.reasons.join("; ")}`];
    if (settled.outcome !== "failed") return { ...memo, outcome: settled.outcome, detail };
    return verdict.verdict === "reject" ? { ...memo, outcome: "rejected", detail } : { ...memo, outcome: "unfit", detail: [...detail, ...settled.reasons] };
  });
  const failingEdits = memos.filter((m) => m.outcome === "unfit" && m.verdict === "edits" && m.reviewedFailing).length;

  // The measures of plan step 7. Its first is out of 14: with fewer requests the same shares apply.
  const total = file.requests.length, passed = drafts.records.filter((r) => r.status === "passed").length;
  // Of the memos' own reviews: a test fault's never stands in for one. A review that may have run and does not say what it wrote leaves the average unknown.
  const used = (reviews?.records ?? []).filter((r) => !r.planted && r.usage && r.usage.outputTokens > 0);
  const silent = (reviews?.records ?? []).filter((r) => r.usage === null || (r.status === "reviewed" && !r.usage?.outputTokens)).length;
  const average = used.length && !silent ? used.reduce((sum, r) => sum + r.usage!.outputTokens, 0) / used.length : null;
  const answers = [...drafts.records.flatMap((r) => r.attempts), ...(reviews?.records ?? []).flatMap((r) => r.attempts)];
  const counted = (kind: string, says?: RegExp) => answers.filter((a) => a.kind === kind && (!says || a.detail.some((d) => says.test(d)))).length;
  const cut = counted("truncated"), model = counted("mismatch", /did not come from/), effort = counted("mismatch", /did not run at/);
  const obvious = faults.filter((f) => f.kind === "obvious"), caught = obvious.filter((f) => f.caught).length, unread = obvious.filter((f) => f.caught === null).length;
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
  held.push(...faultsThatHold(reviews ? faults : [], p.codeFaults));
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
export function probeResult(p: ProbePlan, drafts: DraftState, reviews: ReviewState | null, batch: ReviewBatch | null, counts: { dated: number; withdrawn: number }, collected: { run: string; attempt: string } | null, writer: LaneConfig["drafter"], broken: readonly string[] = []): LaneResult & { probe: ProbeReport } {
  drafts = recounted(drafts);
  reviews = reviews && recounted(reviews);
  // No reviews and no batch running: the review step stopped before it recorded any, so none was reviewed.
  if (!reviews && !batch) reviews = { schema: 1, probe: true, records: [], ...NO_SPEND(), model: REVIEWER_MODEL, effort: DECIDING_EFFORT, batch: null };
  const probe = probeReport(p, drafts, reviews, writer, broken);
  const waiting = !reviews && batch ? batch.requests : [];
  const ceiling = waiting.reduce((sum, r) => sum + r.ceiling, 0);
  const reported = (reviews?.records ?? []).filter((r) => r.reasoningTokens !== undefined).map((r) => r.reasoningTokens!);
  const read = memosRead(probe), spentOnReviews = (reviews?.spent ?? 0) + ceiling;
  if (waiting.length) probe.cost.openai = { ...probe.cost.openai, spent: ceiling, unknown: ceiling };
  return {
    schema: 1, decision: "none", reasons: ["A probe: nothing it writes is proposed or published.", ...probe.held],
    held: probe.held, notes: probe.notes, memos: [], faults: probe.faults, codeFaults: probe.codeFaults, records: {}, accepted: [],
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

const cell = (text: string) => plain(text).replaceAll("|", "/").slice(0, 400);
/** The report as Markdown, for the run summary and the weekly status. */
export function probeMarkdown(report: ProbeReport): string {
  const table = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)].join("\n");
  const out = [`**Memo probe: ${report.held.length ? "held" : report.state === "pending" ? "waiting for its reviews" : report.verdict}.** Nothing is proposed or published.`];
  if (report.state === "pending") out.push("The review batch was still running when this run stopped waiting. A later run collects it and writes the full report. Do not merge a change to the memo code until then.");
  for (const reason of report.held) out.push(`**Held:** ${plain(reason)}`);
  out.push(table(["Measure", "Result", "Reads as"], report.measures.map((m) => [m.name, m.value, m.band])));
  const cost = (name: string, c: ProviderCost) => [name, money(c.reserved), money(c.spent), money(c.unusable), money(c.unknown)];
  out.push(table(["Cost", "Reserved", "Spent", "Of that, failed or unusable answers", "Of that, billing unknown, at its ceiling"], [cost("Anthropic", report.cost.anthropic), cost("OpenAI", report.cost.openai)]));
  out.push(table(["Company", "Drafts", "Draft", "Outcome", "Why"], report.memos.map((m) => [m.ticker, String(m.attempts), m.draft, m.outcome + (m.reviewedFailing ? " (reviewed although it failed a check)" : ""), m.detail.join("; ")])));
  const deleted = report.memos.flatMap((m) => m.automatic.map((d) => [`${m.ticker} ${d.id}`, d.sentence, d.why]));
  if (deleted.length) out.push("What code did after the review that the reviewer did not ask for:", table(["Sentence", "Text", "Why"], deleted));
  const narrowed = report.memos.flatMap((m) => m.narrowed.map((x) => [`${m.ticker}, ${x.where}`, x.words, x.sentence]));
  if (narrowed.length) out.push("Size words code took out of a draft, stronger than the figures bear out:", table(["Where", "Words", "Sentence as written"], narrowed));
  if (report.skipped.length) out.push(`Skipped when the requests were saved: ${report.skipped.map((s) => `${s.ticker} (${s.reason})`).join("; ")}.`);
  out.push(table(["Test fault", "Kind", "Caught", "How"], report.faults.map((f) => [`${f.id} (${f.ticker}): ${f.about}`, f.kind, f.caught === null ? (report.state === "pending" ? "waiting" : "read by hand") : f.caught ? "yes" : "no", f.how])));
  // In full: a table's cell is cut short.
  for (const f of report.faults.filter((x) => x.caught === null && report.state === "reviewed")) out.push(`**Read by hand:** ${f.id} (${f.about}). The reviewer ${plain(f.how)}`);
  out.push(`Code's own test faults: ${report.codeFaults.map((f) => `${f.fault} ${f.caught ? "caught" : "missed"}`).join(", ")}.`);
  if (Object.keys(report.blocked).length) out.push(`Rules that blocked a draft: ${Object.entries(report.blocked).sort((a, b) => b[1] - a[1]).map(([rule, n]) => `${rule} ${n}`).join(", ")}.`);
  out.push(...report.notes);
  return out.join("\n\n");
}
