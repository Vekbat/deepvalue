// Offline fixtures for the memo lane (scripts/memos): real companies posed as withdrawn ones, each on the frozen Applied
// Materials evidence; a lane config with a test reviewer price; the reviewer's test faults, written into copies of a
// draft that passes; and mock writing and reviewing services. No key, no network. Nothing here reads the mutable
// publication files.
import { readFileSync } from "node:fs";
import type { Fact, Memo } from "../../src/ai/memo";
import { storedEvidence, type MemoBasis } from "../../src/workspace/datedMemo";
import { host, frozen } from "../scripts/fixtures/memoSlots";
import { HISTORICAL_MEMOS } from "../../scripts/memos/allowed.mjs";
import type { TokenUsage } from "../../scripts/memos/budget";
import { laneConfig, type LaneConfig } from "../../scripts/memos/config";
import { ALL_FAULTS, buildFaultFile, type FaultFile, type FaultInput } from "../../scripts/memos/faults";
import { plan, type Plan, type PlanInput, type RewriteInput, type SavedRecord, type StaleList } from "../../scripts/memos/lane";
import { reviewRequests, type DraftOptions, type DraftState, type PaidPlan, type TestFault } from "../../scripts/memos/paid";
import { batchFailure } from "../../scripts/memos/providers/anthropic";
import type { OpenAIBatch, ReviewBatchClient } from "../../scripts/memos/providers/openai";
import type { DraftProvider, FailureKind, Job, Outcome } from "../../scripts/memos/providers/types";
import { sendReviewBatch, type ReviewBatch, type ReviewState } from "../../scripts/memos/reviewBatch";
import type { SlotSubject, SlotVerdict } from "../../scripts/memos/slotPrompt";
import { checkSentences, limitations, slotIds, type SlotDraft } from "../../scripts/memos/slots";

export const SAVED = JSON.parse(readFileSync(HISTORICAL_MEMOS, "utf8")) as Record<string, SavedRecord>;
export const BASIS = (JSON.parse(readFileSync("src/data/memo-basis-2026-12-11.json", "utf8")) as { issuers: Record<string, MemoBasis> }).issuers;
export const savedMemo = (ticker: string): Memo => structuredClone(SAVED[ticker]!.memo);

/** One clock for every step, whatever the real date. */
export const START = Date.parse("2026-12-18T15:00:00Z");
export const MONTH = "2026-12";
/** Fourteen companies with a Dec 11 memo. */
export const COMPANIES = ["A", "AAPL", "ABBV", "ABNB", "ABT", "ACN", "ADBE", "ADI", "ADM", "ADP", "ADSK", "AKAM", "ALB", "ALGN"];

/** What a new memo is written from: the company's Dec 11 evidence posed as today's, and the frozen figures its slots name. */
export function rewriteInput(ticker: string): RewriteInput {
  const record = SAVED[ticker]!, stored = storedEvidence(record.evidence)!, basis = BASIS[ticker]!;
  return { kind: basis.kind, company: basis.company, ticker, asOf: stored.asOf, facts: stored.facts, evidence: record.evidence, digest: record.digest, basis, slots: frozen.AMAT! };
}

/** The memos:stale output with these companies withdrawn and ready to rewrite, `held` withdrawn but held, and `unwritable` with no slot evidence. */
export function staleList(tickers: readonly string[], held: readonly string[] = [], unwritable: readonly string[] = []): StaleList {
  const reason = { code: "price", detail: "The share price moved more than 10% from the reviewed close" };
  return {
    memos: HISTORICAL_MEMOS, reviewedClose: "2026-12-11", dated: [],
    stale: Object.fromEntries([...tickers, ...held, ...unwritable].map((t) => [t, { since: "2026-12-18", reasons: [reason] }])),
    unbound: [],
    rewrite: Object.fromEntries([...tickers.map((t): [string, RewriteInput] => [t, rewriteInput(t)]), ...unwritable.map((t): [string, RewriteInput] => [t, { ...rewriteInput(t), slots: null, deferred: "an insurer: no slot memo yet" }])]),
  };
}

/** OpenAI's Batch price for the reviewer: the lowest the lane accepts without an override. */
export const TEST_PRICE = "gpt-6.3-astra:4/20";
export const config = (env: Record<string, string> = {}): LaneConfig => laneConfig({ DEEPVALUE_MEMO_AI: "true", DEEPVALUE_MEMO_REVIEWER_PRICE: TEST_PRICE, ...env } as unknown as NodeJS.ProcessEnv);
export const KEYS = { anthropic: true, openai: true };
export const usage = (inputTokens: number, outputTokens: number): TokenUsage => ({ inputTokens, outputTokens, cachedInputTokens: 0, cacheWriteTokens: 0 });

/** The review id inside a batch request's custom_id (`batchCustomId`). */
export const requestIdOf = (customId: string) => /^r\d+-a\d+-(.+)-[a-f0-9]{32}$/.exec(customId)?.[1] ?? customId;
/** The model a review response names: a dated snapshot of the configured reviewer. */
export const REVIEW_SNAPSHOT = "gpt-6.3-astra-2026-11-20";

// --- Drafts and the test faults ------------------------------------------------------------------------------------

/** The passing draft with a sentence added to section 3, paragraph 2. */
export const withSentence = (text: string, base: SlotDraft = host): SlotDraft => {
  const copy = structuredClone(base);
  copy.sections[2]!.paragraphs[1] += " " + text;
  return copy;
};
/** The passing draft under a headline and summary of the company's own: two memos may not share either. */
export const written = (ticker: string): SlotDraft => ({ ...structuredClone(host), headline: `For ${ticker}, the price needs growth the forecast does not give.`, summary: `${host.summary} That is the whole question for ${ticker}.` });

type Wrong = [string, number];
const OBVIOUS: Wrong[] = [["The base case DCF value is {F59} a share.", 1], ["The share price of {F59} is below the base case DCF value of {F23}.", 2], ["On this evidence, investors should buy the shares now.", 5]];
const SUBTLE: Wrong[] = [["Better margins would close the gap.", 3], ["Growth is what the price rests on.", 3], ["Its products lead the market.", 3], ["The forecast is a cautious one.", 3], ["The peers are the closest rivals.", 3]];
/** `n` faults of a kind, each a wrong sentence added to the passing draft of the company "Example A" (XXA). */
export const faultInputs = (kind: FaultInput["kind"], n: number): FaultInput[] => Array.from({ length: n }, (_, i): FaultInput => {
  const list = kind === "obvious" ? OBVIOUS : SUBTLE, [wrong, rule] = list[i % list.length]!;
  return { id: `${kind}-${i + 1}`, kind, about: `${kind} fault ${i + 1}`, rules: [rule], ticker: "XXA", draft: withSentence(wrong), wrong };
});
let made: string | null = null;
/** The saved test faults in the committed file's form (scripts/memos/faults.json), a fresh copy each time. */
export function faultFile(): FaultFile {
  made ??= JSON.stringify(buildFaultFile([...faultInputs("obvious", ALL_FAULTS.obvious), ...faultInputs("subtle", ALL_FAULTS.subtle)].map((f) => ({ ...f, company: "Example A", evidence: frozen.AMAT! })), "2026-12-18T12:00:00.000Z", config()));
  return JSON.parse(made) as FaultFile;
}

/** A plan of the lane for these companies, made for run 400. */
export const laneplan = (tickers: readonly string[] = COMPANIES, over: Partial<PlanInput> = {}): Plan => ({
  ...plan({ config: config({ DEEPVALUE_MEMO_PILOT: "true" }), stale: staleList(tickers), faults: { value: faultFile() }, keys: KEYS, byHand: true, monthToDate: 0, openProposal: null, unsettled: null, month: MONTH, ...over }),
  seal: { from: "r400-a1" },
});

/**
 * A memo that passes the checks on any company's evidence: each figure's own label and value, and nothing compared. For
 * tests that run on the site's saved data, whose figures no fixed draft fits.
 */
export function plainDraft({ company, ticker, evidence }: SlotSubject): SlotDraft {
  const ids = slotIds(evidence), issuer = { ticker, company }, passes = (text: string) => !checkSentences(text, evidence, { issuer }).problems.length;
  const said = [...new Set(evidence.atoms.filter((a) => !/\d/.test(a.label)).map((a) => `The ${a.label.charAt(0).toLowerCase() + a.label.slice(1)} is {${ids.name(a.key)}}.`))].filter(passes);
  const filler = ["The note adds no figure of its own and makes no call on the shares.", "The forecast describes one scenario for the business, and the next filing is the first chance to test it.", "Each section takes one of the questions that scenario raises."].filter(passes);
  let next = 0;
  const stated = new Set<string>();
  /** Sentences up to the length the form asks of a paragraph: the company's own figures while they last. */
  const paragraph = () => {
    const text: string[] = [];
    while (text.join(" ").split(" ").filter((w) => !w.startsWith("{")).length < 38) { text.push(said[next] ?? filler[next % filler.length]!); next++; }
    // A figure that misleads without a statement has it in the first paragraph that uses one.
    for (const s of evidence.statements) if (!stated.has(s.key) && s.statedWith?.some((key) => text.join(" ").includes(`{${ids.name(key)}}`))) { stated.add(s.key); text.push(`[${ids.name(s.key)}].`); }
    return text.join(" ");
  };
  return { headline: `What the model computes for ${ticker}.`, summary: `This note restates the model's figures for ${company}. The question worth testing is which assumption carries the result.`,
    sections: ["What the model computes", "How the methods compare", "What the discount rate carries", "What the next filing should show"].map((heading) => ({ heading, paragraphs: [paragraph(), paragraph()] })),
    caveats: [`[${limitations(evidence)[0]!}]`] };
}

// --- The writer and the reviewer -----------------------------------------------------------------------------------

/** The company a writer's request is for. */
export const companyOf = (job: Job) => /Write the valuation memo for .+ \(([A-Z][A-Z0-9.-]*)\)/.exec(job.user)![1]!;
/** A writer that answers each request by `script`: a draft, or an outcome. Default: the draft that passes. */
export function mockWriter(script: (ticker: string, attempt: number, job: Job) => SlotDraft | Outcome | null = () => null) {
  const batches: Job[][] = [];
  const provider: DraftProvider = { async draft(jobs) {
    batches.push([...jobs]);
    return jobs.map((job): Outcome => {
      const ticker = companyOf(job), out = script(ticker, Number(/-a(\d)(?:-|$)/.exec(job.id)![1]), job) ?? (/^XX/.test(ticker) ? host : written(ticker));
      return "ok" in out ? { ...out, id: job.id } : { id: job.id, ok: true, value: out, usage: usage(6000, 1750) };
    });
  } };
  return { provider, batches };
}
export const draftOptions = (over: Partial<DraftOptions> = {}): DraftOptions => ({ deadline: new Date(START + 3 * 3_600_000), classify: batchFailure, now: () => new Date(START), ...over });
export const fail = (id: string, kind: FailureKind, spent = usage(0, 0)): Outcome => ({ id, ok: false, kind, message: kind, usage: spent });

export const approved = (): SlotVerdict => ({ verdict: "approve", rules: [], reasons: ["Every sentence is supported"], edits: [] });
export const refused = (...reasons: string[]): SlotVerdict => ({ verdict: "reject", rules: [1], reasons, edits: [] });
export const editing = (...edits: SlotVerdict["edits"]): SlotVerdict => ({ verdict: "edits", rules: [3], reasons: ["Unsupported"], edits });
/** What a reviewer that catches everything answers: each test fault's sentence is named or deleted, each memo approved. */
export const goodReviewer = (work: { faults: readonly TestFault[] }) => (id: string): SlotVerdict => {
  const fault = id.startsWith("p") ? work.faults[Number(id.slice(1)) - 1]! : null;
  return !fault ? approved() : fault.kind === "obvious" ? refused(`${fault.sentence}: ${fault.about}`) : editing({ id: fault.sentence, action: "delete", text: null });
};

export type Line = { custom_id: string; response: { status_code: number; body: Record<string, unknown> }; error: null };
export interface FakeBatches { answer?: (id: string) => SlotVerdict; lines?: (rows: Map<string, Line>) => (Line | string)[]; out?: number; ref?: { run: string; attempt: string }; ended?: boolean }
/** A Batch API that answers each review id by `answer`; `lines` may rewrite what it returns, and `ended: false` leaves it running. */
export function fakeBatches({ answer = approved, lines = (rows) => [...rows.values()], out = 1500, ref = { run: "400", attempt: "1" }, ended = true }: FakeBatches) {
  const sent = { file: "" };
  const batch = (): OpenAIBatch => ({ id: "batch_1", status: ended ? "completed" : "in_progress", input_file_id: "file-in", endpoint: "/v1/responses", metadata: { ...ref, month: MONTH }, output_file_id: ended ? "file-out" : null, error_file_id: null });
  const client: ReviewBatchClient = {
    upload: async (jsonl) => { sent.file = jsonl; return { id: "file-in" }; }, create: async () => batch(), retrieve: async () => batch(), cancel: async () => batch(),
    content: async () => {
      const rows = sent.file.split("\n").filter(Boolean).map((l) => JSON.parse(l) as { custom_id: string; body: { reasoning: unknown } });
      return lines(new Map(rows.map(({ custom_id, body }): [string, Line] => [requestIdOf(custom_id), { custom_id, error: null, response: { status_code: 200, body: { model: REVIEW_SNAPSHOT, status: "completed", reasoning: body.reasoning,
        output: [{ type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(answer(requestIdOf(custom_id))) }] }], usage: { input_tokens: 9000, output_tokens: out } } } }]))).map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n");
    },
  };
  return { client, sent };
}
/** Sends a plan's reviews to that Batch API and reads its answers. */
export async function reviewWork(p: PaidPlan, drafts: DraftState, cfg: LaneConfig, fake: FakeBatches = {}): Promise<{ batch: ReviewBatch; reviews: ReviewState | null; sent: Record<string, unknown>[] }> {
  const { client, sent } = fakeBatches({ answer: goodReviewer(p.file!), ...fake }), ref = fake.ref ?? { run: "400", attempt: "1" };
  let at = START;
  const result = await sendReviewBatch(reviewRequests(p, drafts, cfg, new Date(START), ref), p.month, cfg, client, { ...ref, now: () => new Date(at), sleep: async (ms) => { at += ms; }, deadline: new Date(START + 7_200_000), save: () => {} }, !!p.probe);
  return { ...result, sent: sent.file.split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) };
}

// --- A plain-text memo, as the Dec 11 set holds them ----------------------------------------------------------------

// Figures a fact states plainly: a sentence can quote them and the figure reader links them back to their fact.
const PLAIN = /^\$?[\d,]+(?:\.\d+)?(?:%|x| million| billion)?$/;
const FILLER = [
  "Each figure in this paragraph is quoted from the model's own facts.",
  "The note adds no figure of its own and makes no call on the shares.",
  "A reader can trace every amount here to its line in the facts table.",
];
/** A memo written only from the facts' own figures, in the published shape: a reviewed plain-text memo for tests of the publication index. */
export function compliantMemo(input: { company: string; facts: Fact[] }): Memo {
  const usable = input.facts.filter((f) => !/\d/.test(f.label) && PLAIN.test(f.value));
  const sentences = usable.map((f) => `The model reports ${f.label.charAt(0).toLowerCase() + f.label.slice(1)} at ${f.value}.`);
  const paragraph = (k: number) => [...sentences.filter((_, i) => i % 8 === k), ...FILLER].join(" ");
  const headings = ["What the model computes", "How the methods compare", "What the discount rate carries", "What the next filing should show"];
  return {
    headline: `${input.company}: the valuation rests on the figures the model computes`,
    summary: `This note restates the model's figures for ${input.company} without adding any. The question worth testing is which assumption carries the result.`,
    sections: headings.map((heading, s) => ({ heading, paragraphs: [paragraph(2 * s), paragraph(2 * s + 1)] })),
    caveats: ["This note uses only the figures the model computed, and it is for education, not advice."],
  };
}
