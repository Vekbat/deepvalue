// =============================================================================
// VALUATION MEMO, SERVER-SIDE
// Sends the facts to Claude, checks every figure in the memo that comes back
// against those facts, and remembers the answer for the same facts.
// =============================================================================

import "server-only";
import { createHash } from "node:crypto";
import type { Allowance } from "./allowance";
import { askStructured, modelInUse, type AiResult } from "./client";
import { checkMemo, MEMO_SYSTEM, MemoSchema, memoUserMessage, type Memo, type MemoCheck, type MemoRequest } from "./memo";

export interface MemoAnswer {
  memo: Memo;
  check: MemoCheck;
  model: string;
  /** True when this memo was written earlier for the same facts and is being returned again. */
  fromCache: boolean;
}

const CACHE_LIMIT = 50;
const cache = new Map<string, Omit<MemoAnswer, "fromCache">>();
/** Memos being written now: an identical request while one is in flight waits for it, and is neither charged nor sent. */
const inFlight = new Map<string, Promise<AiResult<MemoAnswer>>>();

const NO_USAGE = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };

/**
 * @param beforeAsking Called once the memo is neither remembered nor being written, after the prompt is prepared and
 *                     just before the paid call: the allowance is charged there, so a remembered memo costs none of it.
 */
export async function writeMemo(request: MemoRequest, beforeAsking: () => Allowance = () => ({ ok: true })): Promise<AiResult<MemoAnswer>> {
  const key = createHash("sha256").update(`${modelInUse()}\n${JSON.stringify(request)}`).digest("hex");
  const remembered = cache.get(key);
  if (remembered) return { ok: true, value: { ...remembered, fromCache: true }, model: remembered.model, usage: NO_USAGE };
  const pending = inFlight.get(key);
  if (pending) {
    const shared = await pending;
    return shared.ok ? { ...shared, value: { ...shared.value, fromCache: true }, usage: NO_USAGE } : shared;
  }

  let user: string;
  try {
    user = memoUserMessage(request);
  } catch {
    return { ok: false, kind: "invalid", message: "The facts could not be put into a memo request." };
  }
  const allowed = beforeAsking();
  if (!allowed.ok) return { ok: false, kind: "rate-limited", message: allowed.message };

  const work = (async (): Promise<AiResult<MemoAnswer>> => {
    const answer = await askStructured({ system: MEMO_SYSTEM, user, schema: MemoSchema, effort: "medium" });
    if (!answer.ok) return answer;
    const value = { memo: answer.value, check: checkMemo(answer.value, request), model: answer.model };
    cache.set(key, value);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
    return { ...answer, value: { ...value, fromCache: false } };
  })();
  inFlight.set(key, work);
  try {
    return await work;
  } finally {
    inFlight.delete(key);
  }
}
