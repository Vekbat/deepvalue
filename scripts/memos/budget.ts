// =============================================================================
// MEMO LANE: THE SPENDING GUARD
// Before any set of calls, the lane prices the most those calls could cost and
// refuses them if that could take the run past its cap or the month past its
// cap. The most a call can cost is bounded: one token per byte of what is sent
// (no tokenizer does worse on this text), the structured-output schema and the
// request's framing, and the call's own output limit, at the model's price. Afterwards the lane records what the calls actually cost, from
// the usage the APIs report. A model with no known price is never called.
// The month's spend is kept as GitHub artifacts whose names carry the amounts:
// a run's allowance is reserved before its first call and replaced by the actual
// spend when the run records it. Pure: no network here.
// =============================================================================

import type { Drafter, Price, Reviewer } from "./config";

export interface TokenUsage { inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteTokens: number }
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

/**
 * What a call cost, from the usage the API reported. Cache reads and writes are priced as Anthropic lists them
 * (a tenth and 1.25 times the input price) when the provider reports them, else as plain input.
 */
export function actualCost(price: Price, usage: TokenUsage, discount = 1): number {
  const input = usage.inputTokens * price.input + usage.cachedInputTokens * price.input * 0.1 + usage.cacheWriteTokens * price.input * 1.25;
  return (input + usage.outputTokens * price.output) / 1e6 * discount;
}

/** Rounded up to the cent, so a ledger never records less than was spent. */
export const upCents = (dollars: number) => Math.ceil(Math.round(dollars * 1e6) / 1e4);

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

// --- The month's ledger ------------------------------------------------------------------------------------------

/** `memo-ledger-2026-12-r123456789-a1-reserve-6000`: the month, the run and attempt, the kind and the amount in cents. */
const LEDGER = /^memo-ledger-(\d{4}-\d{2})-r(\d+)-a(\d+)-(reserve|actual)-(\d+)$/;

export const ledgerName = (month: string, runId: string, attempt: string, kind: "reserve" | "actual", cents: number) =>
  `memo-ledger-${month}-r${runId}-a${attempt}-${kind}-${cents}`;

export interface ArtifactEntry { name: string; expired?: boolean }

/**
 * The month's spend from the ledger artifacts: each run attempt's actual spend, or its reserve when it never
 * recorded one (it may have stopped after spending). Expired artifacts are read by name as well: the name, not the
 * file, carries the amount.
 */
export function monthToDate(artifacts: readonly ArtifactEntry[], month: string): { dollars: number; runs: number } {
  const runs = new Map<string, { reserve?: number; actual?: number }>();
  for (const { name } of artifacts) {
    const match = LEDGER.exec(name);
    if (!match || match[1] !== month) continue;
    const key = match[2] + "/" + match[3];
    const entry = runs.get(key) ?? {};
    const cents = Number(match[5]);
    // Two records of one kind for one attempt keep the larger.
    if (match[4] === "actual") entry.actual = Math.max(entry.actual ?? 0, cents);
    else entry.reserve = Math.max(entry.reserve ?? 0, cents);
    runs.set(key, entry);
  }
  let cents = 0;
  for (const entry of runs.values()) cents += entry.actual ?? entry.reserve ?? 0;
  return { dollars: cents / 100, runs: runs.size };
}

/** The calendar month, UTC, as the ledger names it. */
export const monthOf = (date: Date) => date.toISOString().slice(0, 7);
