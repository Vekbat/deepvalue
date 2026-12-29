// =============================================================================
// MEMO LANE: SETTINGS
// Which models draft and review a stale memo, how hard they think, what they
// cost and how much one run and one month may spend. Code holds the models and
// the defaults; the owner sets the switch, the caps, the pilot and the
// reviewer's price as repository variables (docs/memos.md, "Memo lane"). Pure:
// no network here.
// =============================================================================

import { listPrice } from "../../src/ai/spend";
import { paidAI } from "../refresh/policy";
import { DECIDING_EFFORT, DRAFTER_MODEL, REVIEWER_MODEL, type Effort } from "./models";
import { SLOT_MEMO_FORM, SLOT_VERDICT_FORM } from "./slotPrompt";

export { DECIDING_EFFORT, DRAFTER_MODEL, REVIEWER_MODEL, type Effort };

/**
 * Per million tokens, in dollars. Null when not known: the lane then refuses to call the model. `cache` prices cached
 * input and cache writes as multiples of the input price; without it they are priced as Anthropic lists them for
 * Claude Sonnet 5.6 (5% and 1.25 times, scripts/memos/budget.ts).
 */
export interface Price { input: number; output: number; cache?: { read: number; write: number } }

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
  effort: typeof DECIDING_EFFORT;
  /** Reasoning counts towards it. The reservation for each review uses it in full. */
  maxOutputTokens: number;
  /** What the Batch API bills per million tokens. */
  price: Price | null;
  /** Input tokens a request carries beyond its prompt: the structured-output schema and the request's framing. */
  overheadTokens: number;
}

export interface LaneConfig {
  enabled: boolean;
  reason: string;
  /** Each price below its verified rate that DEEPVALUE_MEMO_PRICE_OVERRIDE let through, said in the plan's summary. */
  overrides: string[];
  /** A run whose edited memos are held for a person to read: the run cap at most PILOT_RUN_CAP and at most PILOT_MEMOS memos. */
  pilot: boolean;
  drafter: Drafter;
  reviewer: Reviewer;
  /** Dollars. A run stops before any call that could take it past either cap. */
  runCap: number;
  monthCap: number;
  /** A batch that has not ended by then is cancelled and what it had not finished counts as a timeout. */
  batchDeadlineMinutes: number;
  /** No batch is sent with less time than this before the deadline: a redraft that could not finish is not paid for. */
  minimumBatchMinutes: number;
  /** How long the step waits for the review batch; one still running is left for a later run. */
  reviewDeadlineMinutes: number;
  /** The most memos one run attempts, after the cap. */
  maxMemos: number;
}

/** OpenAI's Batch price for gpt-6.3-astra, per million tokens: half of the standard 8/40. */
export const DEFAULT_REVIEWER_PRICE = `${REVIEWER_MODEL}:4/20`;
/** OpenAI lists cached input at 5% of the input price and 30-minute cache writes at 125%. */
export const OPENAI_CACHE = { read: 0.05, write: 1.25 } as const;
/**
 * The rates the lane was checked against (Dec 17, 2026; Sonnet 5.6, at the same rate, Dec 22), per million tokens: OpenAI's Batch rate for gpt-6.3-astra and
 * Anthropic's list rate for Claude Sonnet 5.6 (its Batches bill half). A lower price would let a run admit memos it
 * cannot pay for, so it is refused unless DEEPVALUE_MEMO_PRICE_OVERRIDE is true, and then said in every plan.
 */
export const VERIFIED_PRICES = { reviewerBatch: { input: 4, output: 20 }, drafterList: { input: 2, output: 10 } } as const;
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

/**
 * The largest finished answers of the paid runs, in output tokens with any thinking: a draft of the Dec 28, 2026 pilot
 * (run 52242801711) and a review of the Dec 22 probe. The limits are the plan's: 6,000 for a draft and 4,000 for a review,
 * or twice the largest seen where that is more. Drafts think longer under the prompts of Dec 27, about 5,000 tokens on
 * average against 2,900 before, for the same length of memo: at the old limit of 6,980 three of the pilot's 28 were cut
 * off, two of them one company's only tries. An answer cut off at its limit fails its own memo only.
 */
export const LARGEST_SEEN = { draft: 6_728, review: 649 } as const;
export const DRAFTER_MAX_OUTPUT = Math.max(6_000, 2 * LARGEST_SEEN.draft);
export const REVIEWER_MAX_OUTPUT = Math.max(4_000, 2 * LARGEST_SEEN.review);

/** One token per byte of the schema, and a thousand for the request's framing (roles, tool and format wrappers). */
export const overhead = (schema: unknown) => Buffer.byteLength(JSON.stringify(schema), "utf8") + 1000;

export const DEFAULT_RUN_CAP = 100;
/** The plan's, and the owner's limit at each provider. */
export const DEFAULT_MONTH_CAP = 100;
/**
 * How much one run gives a person to read. 25 until Dec 29, 2026; 50 so that the weeks when most companies report fit in
 * a weekend. The cap is a reserve, not a bill: 50 memos and their eight test faults reserve about $34 and are expected to
 * cost about $4. A lower DEEPVALUE_MEMO_RUN_CAP_USD makes a run smaller.
 */
export const PILOT_RUN_CAP = 40;
export const PILOT_MEMOS = 50;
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

export function laneConfig(env: NodeJS.ProcessEnv): LaneConfig {
  const policy = paidAI(env);
  const drafterPrice = listPrice(DRAFTER_MODEL);
  // Both settings are read so that a value left in one stops the lane, and is never taken for a change of how memos are reviewed or who decides.
  choice(env.DEEPVALUE_MEMO_REVIEW_MODE, ["batch"], "batch", "DEEPVALUE_MEMO_REVIEW_MODE");
  const effort = choice(env.DEEPVALUE_MEMO_REVIEWER_EFFORT, [DECIDING_EFFORT], DECIDING_EFFORT, "DEEPVALUE_MEMO_REVIEWER_EFFORT");
  // Like a cap, a malformed pilot switch is never read as off.
  const pilot = choice(env.DEEPVALUE_MEMO_PILOT, ["true", "false"] as const, "false", "DEEPVALUE_MEMO_PILOT") === "true";
  const runCap = dollars(env.DEEPVALUE_MEMO_RUN_CAP_USD, DEFAULT_RUN_CAP, "DEEPVALUE_MEMO_RUN_CAP_USD");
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
  return {
    enabled: policy.memos,
    reason: policy.reason,
    overrides,
    pilot,
    drafter: {
      model: DRAFTER_MODEL, label: "Claude Sonnet 5.6", effort: "medium", maxTokens: DRAFTER_MAX_OUTPUT,
      // Cache reads and writes as the app's own list prices give them (src/ai/spend.ts): for Sonnet 5.6, 5% and 1.25 times.
      price: drafterPrice ? { input: drafterPrice.input, output: drafterPrice.output,
        cache: { read: drafterPrice.cachedInput / drafterPrice.input, write: drafterPrice.cacheWrite / drafterPrice.input } } : null,
      batchDiscount: 0.5,
      overheadTokens: overhead(SLOT_MEMO_FORM.schema),
    },
    reviewer: {
      provider: "openai", model: REVIEWER_MODEL, label: "Astra 6.3", effort, maxOutputTokens: REVIEWER_MAX_OUTPUT,
      price: batchPrice, overheadTokens: overhead(SLOT_VERDICT_FORM.schema),
    },
    runCap: pilot ? Math.min(runCap, PILOT_RUN_CAP) : runCap,
    monthCap: dollars(env.DEEPVALUE_MEMO_MONTH_CAP_USD, DEFAULT_MONTH_CAP, "DEEPVALUE_MEMO_MONTH_CAP_USD"),
    batchDeadlineMinutes: 150,
    minimumBatchMinutes: 20,
    reviewDeadlineMinutes: 120,
    maxMemos: pilot ? PILOT_MEMOS : MAX_MEMOS,
  };
}
