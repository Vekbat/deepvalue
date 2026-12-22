// =============================================================================
// MEMO LANE: SETTINGS
// Which models draft and review a stale memo, how hard they think, what they
// cost and how much one run and one month may spend. Code holds the models and
// the defaults; the owner sets the switch, the caps, the pilot, the reviewer's
// effort, review mode and price as repository variables (docs/memos.md, "Memo
// lane"). Pure: no network here.
// =============================================================================

import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { MemoSchema } from "../../src/ai/memo";
import { listPrice } from "../../src/ai/spend";
import { paidAI } from "../refresh/policy";
import { VERDICT_JSON_SCHEMA } from "./review";

/**
 * Per million tokens, in dollars. Null when not known: the lane then refuses to call the model. `cache` prices cached
 * input and cache writes as multiples of the input price; without it they are priced as Anthropic lists them for
 * Claude Sonnet 5.6 (5% and 1.25 times, scripts/memos/budget.ts).
 */
export interface Price { input: number; output: number; cache?: { read: number; write: number } }

export type Effort = "low" | "medium" | "high";
export const EFFORTS: readonly Effort[] = ["low", "medium", "high"];
/** batch: OpenAI's Batch API at half price, collected by this run or a later one. sync: one Responses request each. */
export type ReviewMode = "batch" | "sync";

export interface Drafter {
  /** The API model id. */
  model: string;
  /** How the memo records the writer (the page shows only "AI"). */
  label: string;
  effort: Effort;
  maxTokens: number;
  /** List price per million tokens; the Batches API bills half of it. */
  price: Price | null;
  batchDiscount: number;
  /** Input tokens a request carries beyond its prompt: the structured-output schema and the request's framing. */
  overheadTokens: number;
}

export interface Reviewer {
  provider: "openai";
  model: string;
  label: string;
  /** Recorded with every review, in the ledger and in the status. */
  effort: Effort;
  mode: ReviewMode;
  /** Reasoning counts towards it. The reservation for each review uses it in full. */
  maxOutputTokens: number;
  /** What the configured mode bills per million tokens. */
  price: Price | null;
  /** Input tokens a request carries beyond its prompt: the structured-output schema and the request's framing. */
  overheadTokens: number;
  /** Synchronous mode: requests at once, and how long one may take before it counts as a timeout. */
  concurrency: number;
  timeoutMs: number;
}

export interface LaneConfig {
  enabled: boolean;
  reason: string;
  /** Each price below its verified rate that DEEPVALUE_MEMO_PRICE_OVERRIDE let through, said in the plan's summary. */
  overrides: string[];
  /** A small first run that measures the reviewer: the run cap at most PILOT_RUN_CAP and at most PILOT_MEMOS memos. */
  pilot: boolean;
  /**
   * A comparison pilot: each memo is also reviewed at this effort, in the same batch, recorded and never acted on. Null
   * outside one. Only a batch pilot takes it, and never at the reviewer's own effort.
   */
  compare: Effort | null;
  drafter: Drafter;
  reviewer: Reviewer;
  /** Dollars. A run stops before any call that could take it past either cap. */
  runCap: number;
  monthCap: number;
  /** More than this share of the attempted memos failing publishes none of them. */
  maxFailureShare: number;
  /** A batch that has not ended by then is cancelled and what it had not finished counts as a timeout. */
  batchDeadlineMinutes: number;
  /** No batch is sent with less time than this before the deadline: a redraft that could not finish is not paid for. */
  minimumBatchMinutes: number;
  /**
   * Synchronous mode: no review starts after this, so the step always records what it spent before its own time
   * limit. Batch mode: how long the step waits for the review batch; one still running is left for a later run.
   */
  reviewDeadlineMinutes: number;
  /** The most memos one run attempts, after the cap. */
  maxMemos: number;
}

/**
 * Owner decisions of Dec 2026: Claude Sonnet 5.6 drafts at medium effort through Batches; Astra 6.3 reviews at medium
 * effort (configurable, for a later medium-against-high pilot) through OpenAI's Batch API at half price.
 */
export const DRAFTER_MODEL = "claude-sonnet-5-6";
export const REVIEWER_MODEL = "gpt-6.3-astra";
export const DEFAULT_REVIEWER_EFFORT: Effort = "medium";
export const DEFAULT_REVIEW_MODE: ReviewMode = "batch";
/** OpenAI's Batch price for gpt-6.3-astra, per million tokens: half of the standard 8/40. */
export const DEFAULT_REVIEWER_PRICE = `${REVIEWER_MODEL}:4/20`;
/** A synchronous request bills twice the Batch price (Batch is half of the standard price). */
export const SYNC_PRICE_MULTIPLE = 2;
/** OpenAI lists cached input at 5% of the input price and 30-minute cache writes at 125%. */
export const OPENAI_CACHE = { read: 0.05, write: 1.25 } as const;
/**
 * The rates the lane was checked against (Dec 17, 2026; Sonnet 5.6, at the same rate, Dec 22), per million tokens: OpenAI's Batch rate for gpt-6.3-astra and
 * Anthropic's list rate for Claude Sonnet 5.6 (its Batches bill half). A lower price would let a run admit memos it
 * cannot pay for, so it is refused unless DEEPVALUE_MEMO_PRICE_OVERRIDE is true, and then said in every plan. The AI
 * filing reader (scripts/refresh/filingReader.ts) prices its first reads at no less than the drafter's rate, and its
 * second reads at no less than Anthropic's list rate for Claude Opus 5.5 (`secondReaderList`).
 */
export const VERIFIED_PRICES = { reviewerBatch: { input: 4, output: 20 }, drafterList: { input: 2, output: 10 },
  secondReaderList: { input: 4, output: 20 } } as const;
const below = (price: { input: number; output: number }, floor: { input: number; output: number }) => price.input < floor.input || price.output < floor.output;

/**
 * The price a later run collects a review batch at: each part the higher of what the sending run recorded and the
 * verified Batch rate (with OpenAI's cache multiples), so a record whose price was lowered after the run, or never
 * set, can never count the batch below what it costs.
 */
export function collectionPrice(recorded: Price | null | undefined): Price {
  const floor = VERIFIED_PRICES.reviewerBatch;
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  const at = (n: unknown, least: number) => (valid(n) ? Math.max(n, least) : least);
  return { input: at(recorded?.input, floor.input), output: at(recorded?.output, floor.output),
    cache: { read: at(recorded?.cache?.read, OPENAI_CACHE.read), write: at(recorded?.cache?.write, OPENAI_CACHE.write) } };
}
/** OpenAI's advice for reasoning models: leave at least 25,000 output tokens. */
export const REVIEWER_MAX_OUTPUT = 25_000;

/** One token per byte of the schema, and a thousand for the request's framing (roles, tool and format wrappers). */
const overhead = (schema: unknown) => Buffer.byteLength(JSON.stringify(schema), "utf8") + 1000;

export const DEFAULT_RUN_CAP = 100;
export const DEFAULT_MONTH_CAP = 120;
export const PILOT_RUN_CAP = 25;
export const PILOT_MEMOS = 25;
export const MAX_MEMOS = 300;

/** A dollar amount from a repository variable: a plain non-negative decimal, else the default. A malformed cap is never read as no cap. */
export function dollars(text: string | undefined, fallback: number, name = "A spending cap"): number {
  const value = text?.trim();
  if (!value) return fallback;
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) throw new Error(`${name} must be a plain dollar amount such as 60 or 60.00`);
  return Number(value);
}

/**
 * A reviewer price written as `<model>:<input>/<output>` dollars per million tokens. Bound to the model id, so a
 * price set for one model is never used for another. Anything else is no price, and the lane refuses to call the
 * reviewer.
 */
export function reviewerPrice(text: string | undefined, model: string): Price | null {
  const match = /^([A-Za-z0-9._-]+):(\d{1,4}(?:\.\d{1,4})?)\/(\d{1,4}(?:\.\d{1,4})?)$/.exec(text?.trim() ?? "");
  if (!match || match[1] !== model) return null;
  const input = Number(match[2]), output = Number(match[3]);
  return input > 0 && output > 0 ? { input, output, cache: { ...OPENAI_CACHE } } : null;
}

/** One of a fixed set of words from a repository variable, else the default when unset. A malformed one throws. */
function choice<T extends string>(text: string | undefined, allowed: readonly T[], fallback: T, name: string): T {
  const value = text?.trim();
  if (!value) return fallback;
  if (!(allowed as readonly string[]).includes(value)) throw new Error(`${name} must be one of ${allowed.join(", ")}`);
  return value as T;
}

/** The one comparison the pilot runs: medium effort decides publication, and low is reviewed alongside, for comparison only. */
export const PILOT_COMPARISON = { decides: "medium", compared: "low" } as const;

/**
 * DEEPVALUE_MEMO_PILOT_COMPARE: the second effort a comparison pilot reviews each memo at, or null when unset. Parsed as
 * strictly as the pilot switch, and refused outside a batch pilot and for any pair but low compared against a medium
 * reviewer: a comparison never runs, runs the other way round, or silently stops running, by accident.
 */
function comparison(env: NodeJS.ProcessEnv, pilot: boolean, mode: ReviewMode, effort: Effort): Effort | null {
  const value = env.DEEPVALUE_MEMO_PILOT_COMPARE?.trim();
  if (!value) return null;
  const compare = choice(value, EFFORTS, effort, "DEEPVALUE_MEMO_PILOT_COMPARE");
  if (!pilot) throw new Error("DEEPVALUE_MEMO_PILOT_COMPARE is only valid in a pilot: set DEEPVALUE_MEMO_PILOT to true, or clear it");
  if (mode !== "batch") throw new Error("DEEPVALUE_MEMO_PILOT_COMPARE needs batch reviews: both efforts go in the same batch");
  if (compare !== PILOT_COMPARISON.compared || effort !== PILOT_COMPARISON.decides) {
    throw new Error(`DEEPVALUE_MEMO_PILOT_COMPARE compares ${PILOT_COMPARISON.compared} effort against a ${PILOT_COMPARISON.decides}-effort reviewer only: set it to ${PILOT_COMPARISON.compared}, with DEEPVALUE_MEMO_REVIEWER_EFFORT ${PILOT_COMPARISON.decides} or unset (it is ${effort})`);
  }
  return compare;
}

/** The efforts each memo is reviewed at: the reviewer's own, which governs publication, then any comparison effort. */
export const reviewEfforts = (config: Pick<LaneConfig, "reviewer" | "compare">): Effort[] =>
  config.compare ? [config.reviewer.effort, config.compare] : [config.reviewer.effort];

export function laneConfig(env: NodeJS.ProcessEnv): LaneConfig {
  const policy = paidAI(env);
  const drafterPrice = listPrice(DRAFTER_MODEL);
  const mode = choice(env.DEEPVALUE_MEMO_REVIEW_MODE, ["batch", "sync"] as const, DEFAULT_REVIEW_MODE, "DEEPVALUE_MEMO_REVIEW_MODE");
  const effort = choice(env.DEEPVALUE_MEMO_REVIEWER_EFFORT, EFFORTS, DEFAULT_REVIEWER_EFFORT, "DEEPVALUE_MEMO_REVIEWER_EFFORT");
  // Like a cap, a malformed pilot switch is never read as off.
  const pilot = choice(env.DEEPVALUE_MEMO_PILOT, ["true", "false"] as const, "false", "DEEPVALUE_MEMO_PILOT") === "true";
  const compare = comparison(env, pilot, mode, effort);
  const runCap = dollars(env.DEEPVALUE_MEMO_RUN_CAP_USD, DEFAULT_RUN_CAP, "DEEPVALUE_MEMO_RUN_CAP_USD");
  // DEEPVALUE_MEMO_REVIEWER_PRICE is always the Batch price, whatever the mode, so switching to synchronous reviews
  // can never price them at the Batch discount: they reserve and count at twice it.
  const priceText = env.DEEPVALUE_MEMO_REVIEWER_PRICE?.trim() || DEFAULT_REVIEWER_PRICE;
  const batchPrice = reviewerPrice(priceText, REVIEWER_MODEL);
  const override = choice(env.DEEPVALUE_MEMO_PRICE_OVERRIDE, ["true", "false"] as const, "false", "DEEPVALUE_MEMO_PRICE_OVERRIDE") === "true";
  const overrides: string[] = [];
  const floor = (what: string, price: { input: number; output: number } | null, verified: { input: number; output: number }, fix: string) => {
    if (!price || !below(price, verified)) return;
    const note = `${what} ${price.input}/${price.output} is below its verified rate of ${verified.input}/${verified.output} dollars per million tokens`;
    if (!override) throw new Error(`${note}. ${fix}, or set DEEPVALUE_MEMO_PRICE_OVERRIDE to true to use it anyway`);
    overrides.push(`${note}; used because DEEPVALUE_MEMO_PRICE_OVERRIDE is true`);
  };
  floor(`The reviewer's Batch price ${priceText.split(":")[0]}`, batchPrice, VERIFIED_PRICES.reviewerBatch, "Set DEEPVALUE_MEMO_REVIEWER_PRICE to at least that");
  floor(`The drafter's list price for ${DRAFTER_MODEL}`, drafterPrice, VERIFIED_PRICES.drafterList, "Correct its price in src/ai/spend.ts");
  const price = batchPrice && mode === "sync"
    ? { ...batchPrice, input: batchPrice.input * SYNC_PRICE_MULTIPLE, output: batchPrice.output * SYNC_PRICE_MULTIPLE } : batchPrice;
  return {
    enabled: policy.memos,
    reason: policy.reason,
    overrides,
    pilot,
    compare,
    drafter: {
      model: DRAFTER_MODEL, label: "Claude Sonnet 5.6", effort: "medium", maxTokens: 16_000,
      // Cache reads and writes as the app's own list prices give them (src/ai/spend.ts): for Sonnet 5.6, 5% and 1.25 times.
      price: drafterPrice ? { input: drafterPrice.input, output: drafterPrice.output,
        cache: { read: drafterPrice.cachedInput / drafterPrice.input, write: drafterPrice.cacheWrite / drafterPrice.input } } : null,
      batchDiscount: 0.5,
      overheadTokens: overhead(zodOutputFormat(MemoSchema).schema),
    },
    reviewer: {
      provider: "openai", model: REVIEWER_MODEL, label: "Astra 6.3", effort, mode, maxOutputTokens: REVIEWER_MAX_OUTPUT,
      price, overheadTokens: overhead(VERDICT_JSON_SCHEMA),
      concurrency: 6, timeoutMs: 10 * 60_000,
    },
    runCap: pilot ? Math.min(runCap, PILOT_RUN_CAP) : runCap,
    monthCap: dollars(env.DEEPVALUE_MEMO_MONTH_CAP_USD, DEFAULT_MONTH_CAP, "DEEPVALUE_MEMO_MONTH_CAP_USD"),
    maxFailureShare: 0.2,
    batchDeadlineMinutes: 150,
    minimumBatchMinutes: 20,
    reviewDeadlineMinutes: 120,
    maxMemos: pilot ? PILOT_MEMOS : MAX_MEMOS,
  };
}
