// =============================================================================
// MEMO LANE: THE SPENDING GUARD
// Before any set of calls, the lane prices the most those calls could cost and
// refuses them if that could take the run past its cap or the month past its
// cap. The most a call can cost is bounded: one token per byte of what is sent
// (no tokenizer does worse on this text), the structured-output schema and the
// request's framing, and the call's own output limit, at the model's price. Afterwards the lane records what the calls actually cost, from
// the usage the APIs report. A model with no known price is never called.
// The month's spend comes from the ledger (scripts/memos/ledger.ts). Pure: no
// network here.
// =============================================================================

import type { Drafter, Price, Reviewer } from "./config";

/**
 * What a request used. `inputTokens` is input not read from a cache; `cachedInputTokens` was read from one and
 * `cacheWriteTokens` written to one. `reasoningTokens`, when the provider reports them, are part of `outputTokens`.
 */
export interface TokenUsage { inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteTokens: number; reasoningTokens?: number }
export const NO_USAGE: TokenUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };

const bytes = (text: string) => Buffer.byteLength(text, "utf8");

/** The most one draft request can cost through Batches, in dollars. */
export function draftCeiling(drafter: Drafter, system: string, user: string): number {
  if (!drafter.price) return Infinity;
  return ((bytes(system) + bytes(user) + drafter.overheadTokens) * drafter.price.input + drafter.maxTokens * drafter.price.output) / 1e6 * drafter.batchDiscount;
}

/** The most one review request can cost, in dollars. Infinity while the reviewer's price is unknown. */
export function reviewCeiling(reviewer: Reviewer, system: string, user: string): number {
  if (!reviewer.price) return Infinity;
  return ((bytes(system) + bytes(user) + reviewer.overheadTokens) * reviewer.price.input + reviewer.maxOutputTokens * reviewer.price.output) / 1e6;
}

/** What a request is counted at: its reported cost, or its ceiling when the provider cannot say what it was billed. */
export function charged(price: Price, usage: TokenUsage | null, ceiling: number, discount = 1): number {
  return usage ? actualCost(price, usage, discount) : ceiling;
}

/** Anthropic lists cache reads for Claude Sonnet 5.6 at 5% of the input price ($0.10 of $2) and 5-minute cache writes at 1.25 times. */
export const ANTHROPIC_CACHE = { read: 0.05, write: 1.25 } as const;

/**
 * What a call cost, from the usage the API reported. Cache reads and writes are priced at the price's own multiples
 * of the input price (OpenAI's and the drafter's: 5% and 125%), else as Anthropic lists them for Claude Sonnet 5.6.
 * Reasoning is already in the output tokens.
 */
export function actualCost(price: Price, usage: TokenUsage, discount = 1): number {
  const cache = price.cache ?? ANTHROPIC_CACHE;
  const input = usage.inputTokens * price.input + usage.cachedInputTokens * price.input * cache.read + usage.cacheWriteTokens * price.input * cache.write;
  return (input + usage.outputTokens * price.output) / 1e6 * discount;
}

/**
 * Rounded up to the cent, so a ledger never records less than was spent. The billionth of a dollar allowed is binary
 * rounding (0.1 + 0.2): the least one token can add is 50 times that.
 */
export const upCents = (dollars: number) => Math.max(0, Math.ceil(dollars * 100 - 1e-7));

export interface Allowance {
  /** What this run may spend at most: the smaller of its cap and what is left of the month's. */
  dollars: number;
  runCap: number;
  monthCap: number;
  monthToDate: number;
}

export function allowance(runCap: number, monthCap: number, monthToDate: number): Allowance {
  return { dollars: Math.max(0, Math.min(runCap, monthCap - monthToDate)), runCap, monthCap, monthToDate };
}

/**
 * How many of the items, in order, can be afforded together with a fixed cost, within what is left. Items are taken
 * from the front: the lane orders them oldest withdrawal first.
 */
export function affordable(costs: readonly number[], fixed: number, left: number): number {
  let total = fixed;
  let n = 0;
  for (const cost of costs) {
    if (!(total + cost <= left)) break;
    total += cost;
    n++;
  }
  return total <= left ? n : 0;
}
