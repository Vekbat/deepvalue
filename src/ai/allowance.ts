// =============================================================================
// HOW MUCH CLAUDE A PUBLIC COPY WILL SPEND
// A hosted copy with a key would let anyone spend on it. Each visitor gets a
// few calls a day, and the copy as a whole a set number, counted per UTC day.
//
// The counts live in the server's memory, so they reset when the server
// restarts and each server instance keeps its own. That makes them a brake,
// not a wall: the hard ceiling is the spend limit set on the key itself in the
// Anthropic Console.
//
// Limits apply on a deployment (Vercel sets VERCEL) unless switched off with
// AI_LIMITS=off; a copy run locally is unlimited unless AI_LIMITS=on.
// =============================================================================

import "server-only";

type Environment = Record<string, string | undefined>;

/** Reading a report costs the most; a memo or a deal read much less. */
export type AiUse = "report" | "other";

const DEFAULTS: Record<AiUse, { perVisitor: number; perDay: number; perVisitorEnv: string; perDayEnv: string }> = {
  report: { perVisitor: 3, perDay: 30, perVisitorEnv: "AI_REPORTS_PER_VISITOR", perDayEnv: "AI_REPORTS_PER_DAY" },
  other: { perVisitor: 20, perDay: 200, perVisitorEnv: "AI_CALLS_PER_VISITOR", perDayEnv: "AI_CALLS_PER_DAY" },
};

const WHAT: Record<AiUse, string> = { report: "reports read", other: "memos and deal readings" };

export interface Limits {
  perVisitor: number;
  perDay: number;
}

const whole = (raw: string | undefined, fallback: number): number => {
  const value = Number(raw);
  return raw?.trim() && Number.isInteger(value) && value >= 0 ? value : fallback;
};

/** The limits for a use, or null when this copy is not limited. */
export function limitsFor(use: AiUse, env: Environment = process.env): Limits | null {
  const setting = env.AI_LIMITS?.trim().toLowerCase();
  // On wherever the app is served for real: on Vercel, and in any production build elsewhere, unless turned off.
  const on = setting === "on" || (setting !== "off" && (Boolean(env.VERCEL) || env.NODE_ENV === "production"));
  if (!on) return null;
  const defaults = DEFAULTS[use];
  return { perVisitor: whole(env[defaults.perVisitorEnv], defaults.perVisitor), perDay: whole(env[defaults.perDayEnv], defaults.perDay) };
}

/** Who is asking, as near as the request says: the address the host saw. Kept in memory only, never logged. */
export function visitorOf(request: Request): string {
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

interface Day {
  date: string;
  total: Record<AiUse, number>;
  visitors: Map<string, Record<AiUse, number>>;
}

let day: Day | null = null;
const MAX_VISITORS = 10_000;

const today = (now: Date): Day => {
  const date = now.toISOString().slice(0, 10);
  if (day?.date !== date) day = { date, total: { report: 0, other: 0 }, visitors: new Map() };
  return day;
};

export type Allowance = { ok: true } | { ok: false; message: string };

/**
 * Counts one call against the visitor's and the copy's allowance for today,
 * or says why it cannot be made. Counted before the call, so a failed call
 * still counts: it may have been paid for.
 */
export function takeAllowance(use: AiUse, visitor: string, env: Environment = process.env, now: Date = new Date()): Allowance {
  const limits = limitsFor(use, env);
  if (!limits) return { ok: true };
  const current = today(now);
  // Past this many visitors in a day, new ones share one allowance: the map cannot grow without bound.
  const key = current.visitors.has(visitor) || current.visitors.size < MAX_VISITORS ? visitor : "overflow";
  const mine = current.visitors.get(key) ?? { report: 0, other: 0 };
  if (current.total[use] >= limits.perDay) {
    return { ok: false, message: `This copy of the app has used today's allowance of ${limits.perDay} ${WHAT[use]}. It resets at midnight UTC.` };
  }
  if (mine[use] >= limits.perVisitor) {
    return { ok: false, message: `Each visitor can have ${limits.perVisitor} ${WHAT[use]} a day on this copy of the app, and you have used them. The allowance resets at midnight UTC.` };
  }
  mine[use] += 1;
  current.total[use] += 1;
  current.visitors.set(key, mine);
  return { ok: true };
}

/** Forgets today's counts. For tests. */
export function resetAllowances(): void {
  day = null;
}
