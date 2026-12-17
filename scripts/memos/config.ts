// =============================================================================
// MEMO LANE: SETTINGS
// Which models draft and review a stale memo, how hard they think, what they
// cost and how much one run and one month may spend. Code holds the models and
// their efforts; the owner sets the switch, the caps and the reviewer's price as
// repository variables (docs/memos.md, "Memo lane"). Pure: no network here.
// =============================================================================

import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { MemoSchema } from "../../src/ai/memo";
import { listPrice } from "../../src/ai/spend";
import { paidAI } from "../refresh/policy";
import { VERDICT_JSON_SCHEMA } from "./review";

/** Per million tokens, in dollars. Null when not known: the lane then refuses to call the model. */
export interface Price { input: number; output: number }

export interface Drafter {
  /** The API model id. */
  model: string;
  /** How the memo records the writer (the page shows only "AI"). */
  label: string;
  effort: "low" | "medium" | "high";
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
  effort: "low" | "medium" | "high";
  maxOutputTokens: number;
  price: Price | null;
  /** Input tokens a request carries beyond its prompt: the structured-output schema and the request's framing. */
  overheadTokens: number;
  /** Requests at once, and how long one may take before it counts as a timeout. */
  concurrency: number;
  timeoutMs: number;
}

export interface LaneConfig {
  enabled: boolean;
  reason: string;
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
  /** No review starts after this, so the step always records what it spent before its own time limit. */
  reviewDeadlineMinutes: number;
  /** The most memos one run attempts, after the cap. */
  maxMemos: number;
}

/** Owner decisions of Dec 2026: Claude Sonnet 5.5 drafts at medium effort through Batches; Astra 6.3 reviews at high. */
export const DRAFTER_MODEL = "claude-sonnet-5-5";
export const REVIEWER_MODEL = "gpt-6.3-astra";

/** One token per byte of the schema, and a thousand for the request's framing (roles, tool and format wrappers). */
const overhead = (schema: unknown) => Buffer.byteLength(JSON.stringify(schema), "utf8") + 1000;

export const DEFAULT_RUN_CAP = 60;
export const DEFAULT_MONTH_CAP = 200;

/** A dollar amount from a repository variable: a plain non-negative decimal, else the default. A malformed cap is never read as no cap. */
export function dollars(text: string | undefined, fallback: number, name = "A spending cap"): number {
  const value = text?.trim();
  if (!value) return fallback;
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) throw new Error(`${name} must be a plain dollar amount such as 60 or 60.00`);
  return Number(value);
}

/**
 * The reviewer's price, from DEEPVALUE_MEMO_REVIEWER_PRICE written as `<model>:<input>/<output>` dollars per million
 * tokens, for example `gpt-6.3-astra:5/40`. Bound to the model id, so a price set for one model is never used for
 * another. Anything else is no price, and the lane refuses to call the reviewer.
 */
export function reviewerPrice(text: string | undefined, model: string): Price | null {
  const match = /^([A-Za-z0-9._-]+):(\d{1,4}(?:\.\d{1,4})?)\/(\d{1,4}(?:\.\d{1,4})?)$/.exec(text?.trim() ?? "");
  if (!match || match[1] !== model) return null;
  const input = Number(match[2]), output = Number(match[3]);
  return input > 0 && output > 0 ? { input, output } : null;
}

export function laneConfig(env: NodeJS.ProcessEnv): LaneConfig {
  const policy = paidAI(env);
  const drafterPrice = listPrice(DRAFTER_MODEL);
  return {
    enabled: policy.memos,
    reason: policy.reason,
    drafter: {
      model: DRAFTER_MODEL, label: "Claude Sonnet 5.5", effort: "medium", maxTokens: 16_000,
      price: drafterPrice ? { input: drafterPrice.input, output: drafterPrice.output } : null, batchDiscount: 0.5,
      overheadTokens: overhead(zodOutputFormat(MemoSchema).schema),
    },
    reviewer: {
      provider: "openai", model: REVIEWER_MODEL, label: "Astra 6.3", effort: "high", maxOutputTokens: 12_000,
      price: reviewerPrice(env.DEEPVALUE_MEMO_REVIEWER_PRICE, REVIEWER_MODEL), overheadTokens: overhead(VERDICT_JSON_SCHEMA),
      concurrency: 6, timeoutMs: 10 * 60_000,
    },
    runCap: dollars(env.DEEPVALUE_MEMO_RUN_CAP_USD, DEFAULT_RUN_CAP, "DEEPVALUE_MEMO_RUN_CAP_USD"),
    monthCap: dollars(env.DEEPVALUE_MEMO_MONTH_CAP_USD, DEFAULT_MONTH_CAP, "DEEPVALUE_MEMO_MONTH_CAP_USD"),
    maxFailureShare: 0.2,
    batchDeadlineMinutes: 150,
    minimumBatchMinutes: 20,
    reviewDeadlineMinutes: 120,
    maxMemos: 300,
  };
}
