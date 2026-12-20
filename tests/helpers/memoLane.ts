// Offline fixtures for the memo lane (scripts/memos): the historical Dec 11 memos, fixed by checksum and never
// rewritten (src/workspace/memoSet.ts), posed as withdrawn ones; a lane config with a test reviewer price; and mock
// drafting and reviewing services. No key, no network. Nothing here reads the mutable publication files.
import { readFileSync } from "node:fs";
import type { Memo } from "../../src/ai/memo";
import { memoScale, memoSegments, memoText } from "../../src/ai/memoText";
import { storedEvidence, type MemoBasis } from "../../src/workspace/datedMemo";
import { HISTORICAL_MEMOS } from "../../scripts/memos/allowed.mjs";
import { laneConfig, type LaneConfig } from "../../scripts/memos/config";
import type { RewriteInput, SavedRecord, StaleList } from "../../scripts/memos/lane";
import type { DraftProvider, FailureKind, Job, Outcome, ReviewProvider } from "../../scripts/memos/providers/types";
import type { TokenUsage } from "../../scripts/memos/budget";
import { REVIEW_PREAMBLE, type Verdict } from "../../scripts/memos/review";
import { factId, laneDates, lookAlone, type Evidence } from "../../scripts/memos/checks";

export const SAVED = JSON.parse(readFileSync(HISTORICAL_MEMOS, "utf8")) as Record<string, SavedRecord>;
export const BASIS = (JSON.parse(readFileSync("src/data/memo-basis-2026-12-11.json", "utf8")) as { issuers: Record<string, MemoBasis> }).issuers;
export const NAMES: Record<string, string> = Object.fromEntries(Object.entries(BASIS).map(([t, b]) => [t, b.company]));

/** A saved memo's own evidence, posed as the fresh evidence for a rewrite. */
export function rewriteInput(ticker: string): RewriteInput {
  const record = SAVED[ticker]!;
  const stored = storedEvidence(record.evidence)!;
  return { kind: BASIS[ticker]!.kind, company: BASIS[ticker]!.company, ticker, asOf: stored.asOf, facts: stored.facts,
    evidence: record.evidence, digest: record.digest, basis: BASIS[ticker]! };
}

/** The memos:stale output with these issuers withdrawn and ready to rewrite, and `held` withdrawn but held. */
export function staleList(tickers: readonly string[], held: readonly string[] = []): StaleList {
  const reason = { code: "price", detail: "The share price moved more than 10% from the reviewed close" };
  return {
    memos: HISTORICAL_MEMOS, reviewedClose: "2026-12-11", dated: [],
    stale: Object.fromEntries([...tickers, ...held].map((t) => [t, { since: "2026-12-18", reasons: [reason] }])),
    unbound: [],
    rewrite: Object.fromEntries(tickers.map((t) => [t, rewriteInput(t)])),
  };
}

/** OpenAI's Batch price for the reviewer: the lowest the lane accepts without an override. */
/** The review id inside a batch request's custom_id (`r<run>-a<attempt>-<id>-<digest>`, scripts/memos/lane.ts batchCustomId). */
export const requestIdOf = (customId: string) => /^r\d+-a\d+-(.+)-[a-f0-9]{32}$/.exec(customId)?.[1] ?? customId;
/** The model a review response names: a dated snapshot of the configured reviewer. */
export const REVIEW_SNAPSHOT = "gpt-6.3-astra-2026-11-20";
export const TEST_PRICE = "gpt-6.3-astra:4/20";
export function config(env: Record<string, string> = {}): LaneConfig {
  return laneConfig({ DEEPVALUE_MEMO_AI: "true", DEEPVALUE_MEMO_REVIEWER_PRICE: TEST_PRICE, ...env } as unknown as NodeJS.ProcessEnv);
}
export const KEYS = { anthropic: true, openai: true };

export const usage = (inputTokens: number, outputTokens: number): TokenUsage => ({ inputTokens, outputTokens, cachedInputTokens: 0, cacheWriteTokens: 0 });

/** A review request's JSON object (scripts/memos/review.ts), or null for a drafting request. */
export const reviewPayload = (job: Job) => (job.user.startsWith(REVIEW_PREAMBLE)
  ? JSON.parse(job.user.slice(REVIEW_PREAMBLE.length)) as { ticker: string; memo: Memo } : null);
/** Which issuer a request is for: a drafting request names it as "(TICKER)", a review request in its JSON. */
export const tickerOf = (job: Job) => reviewPayload(job)?.ticker ?? /\(([A-Z][A-Z0-9.-]*)\)/.exec(job.user)?.[1] ?? "";

type DraftScript = (job: Job, attempt: number, ticker: string) => Outcome | "memo";
/** A batch drafter that answers each job by `script` (default: the issuer's saved memo, with its fact ids), recording every batch sent. */
export function mockDrafter(script: DraftScript = () => "memo") {
  const batches: Job[][] = [];
  const provider: DraftProvider = {
    async draft(jobs) {
      batches.push([...jobs]);
      return jobs.map((job) => {
        const attempt = Number(/-a(\d)$/.exec(job.id)![1]);
        const ticker = tickerOf(job);
        const out = script(job, attempt, ticker);
        return out === "memo" ? { id: job.id, ok: true, value: draftedMemo(ticker), usage: usage(5000, 3000) } : out;
      });
    },
  };
  return { provider, batches };
}

export const fail = (id: string, kind: FailureKind, spent = usage(0, 0)): Outcome => ({ id, ok: false, kind, message: kind, usage: spent });
export const approve = (): Verdict => ({ verdict: "approve", rules: [], reasons: ["Supported by the facts"], edits: [] });
/** A rejection naming the given rules; by default the three the planted faults break (1, 2 and 5). */
export const reject = (rules: number[] = [1, 2, 5]): Verdict => ({ verdict: "reject", rules, reasons: ["Breaks a rule"], edits: [] });

type ReviewScript = (job: Job, attempt: number) => Outcome | Verdict;
/** A reviewer that rejects the planted memos (ids p1..p3) and approves the rest unless `script` says otherwise. */
export function mockReviewer(script?: ReviewScript) {
  const calls: Job[] = [];
  const provider: ReviewProvider = {
    async review(job) {
      calls.push(job);
      const attempt = calls.filter((c) => c.id === job.id).length;
      const out = script?.(job, attempt) ?? (job.id.startsWith("p") ? reject() : approve());
      return "verdict" in out ? { id: job.id, ok: true, value: out, usage: usage(6000, 2000) } : out;
    },
  };
  return { provider, calls };
}

export const savedMemo = (ticker: string): Memo => structuredClone(SAVED[ticker]!.memo);

/**
 * The memo with a fact id written right after each figure (and its scale word), as LANE_RULES asks: `choose` gives
 * each figure's fact from the figure, the fact the reader links it to (null: none) and its place among the figures,
 * or null for no id. Only tests mark a memo: the lane never marks a draft, it checks the drafter's ids.
 */
export function withIds(memo: Memo, evidence: Pick<Evidence, "company" | "asOf" | "facts">,
  choose: (figure: string, read: number | null, index: number, end: number) => number | null): Memo {
  const text = memoText(memo);
  if (memo.headline.includes("\n") || memo.summary.includes("\n") || memo.caveats.some((c) => c.includes("\n")) ||
    memo.sections.some((s) => [s.heading, ...s.paragraphs].some((p) => p.includes("\n")))) throw new Error("A part with a line break");
  const ids: { at: number; id: string }[] = [];
  let at = 0, index = 0;
  for (const segment of memoSegments(text, evidence)) {
    const start = at;
    at += segment.text.length;
    if (segment.kind !== "figure") continue;
    const fact = choose(segment.text, segment.fact, index++, at);
    if (fact === null) continue;
    // An accounting amount the reader did not read whole ("$(723)" read as 723) takes its id after the parenthesis.
    const end = segment.fact === null && text[at] === ")" && /\($/.test(text.slice(0, start)) ? at + 1 : at;
    ids.push({ at: end + memoScale(text.slice(end)).length, id: " " + factId(fact) });
  }
  let marked = text;
  for (const { at: where, id } of ids.reverse()) marked = marked.slice(0, where) + id + marked.slice(where);
  const parts = marked.split("\n");
  const take = () => parts.shift()!;
  return {
    headline: take(), summary: take(),
    sections: memo.sections.map((s) => ({ heading: take(), paragraphs: s.paragraphs.map(() => take()) })),
    caveats: memo.caveats.map(() => take()),
  };
}

/** The memo with the id of the fact the reader links each figure to: what a drafter that follows LANE_RULES returns. */
export const withReaderIds = (memo: Memo, evidence: Pick<Evidence, "company" | "asOf" | "facts">): Memo => {
  // Partial dates such as "November 27" can have a reader link on the day. A drafter leaves it unmarked.
  const dates = new Set<number>();
  laneDates(memoText(memo), evidence, (_, end) => dates.add(end));
  return withIds(memo, evidence, (_, read, _index, end) => dates.has(end) ? null : read);
};

/**
 * The memo with an id after every figure, even one the reader links to no fact: that one is given the fact that
 * states it as written, else as a negative, else the first fact. The most a drafter could claim for a wrong figure.
 */
export const withClaimedIds = (memo: Memo, evidence: Evidence): Memo =>
  withIds(memo, evidence, (figure, read) => claimedFact(figure, read, evidence));

function claimedFact(figure: string, read: number | null, evidence: Evidence): number {
  if (read !== null) return read;
  const found = lookAlone(figure, [""], evidence);
  return found ? evidence.facts.indexOf(found.fact) : 0;
}

/**
 * A changed memo with the ids of the memo it was changed from, figure by figure: a planted fault in a draft written
 * with ids keeps the id of the figure it replaced. The figures before and after the change keep theirs; a figure the
 * change added, with nothing to replace, is given the fact a drafter could claim for it (withClaimedIds).
 */
export function withIdsOf(original: Memo, changed: Memo, evidence: Evidence): Memo {
  const figures = (memo: Memo) => memoSegments(memoText(memo), evidence).flatMap((s) => (s.kind === "figure" ? [s] : []));
  const was = figures(original), now = figures(changed);
  const fewer = Math.min(was.length, now.length);
  let head = 0, tail = 0;
  while (head < fewer && was[head]!.text === now[head]!.text) head++;
  while (tail < fewer - head && was[was.length - 1 - tail]!.text === now[now.length - 1 - tail]!.text) tail++;
  return withIds(changed, evidence, (_, read, index) => {
    const from = index < head ? index : index >= now.length - tail ? index - now.length + was.length : index < was.length - tail ? index : -1;
    if (from >= 0) return was[from]!.fact;
    return claimedFact(now[index]!.text, read, evidence);
  });
}

/** The issuer's saved memo as a drafter that follows LANE_RULES writes it, with its fact ids. */
export const draftedMemo = (ticker: string): Memo => withReaderIds(savedMemo(ticker), rewriteInput(ticker));

// Figures a fact states plainly: a sentence can quote them and the figure reader links them back to their fact.
const PLAIN = /^\$?[\d,]+(?:\.\d+)?(?:%|x| million| billion)?$/;
const FILLER = [
  "Each figure in this paragraph is quoted from the model's own facts.",
  "The note adds no figure of its own and makes no call on the shares.",
  "A reader can trace every amount here to its line in the facts table.",
];

/**
 * A memo written only from the facts' own figures, in the published shape (four sections of two paragraphs, over 300
 * words): what a compliant drafter could return for any withdrawn issuer, so an offline rewrite passes every check.
 */
export function compliantMemo(input: Pick<RewriteInput, "company" | "facts">): Memo {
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
