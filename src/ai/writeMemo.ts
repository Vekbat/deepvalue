// =============================================================================
// VALUATION MEMO, SERVER-SIDE
// Sends the facts to Claude, checks every figure in the memo that comes back
// against those facts, and remembers the answer for the same facts.
// =============================================================================

import "server-only";
import { createHash } from "node:crypto";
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

export async function writeMemo(request: MemoRequest): Promise<AiResult<MemoAnswer>> {
  const key = createHash("sha256").update(`${modelInUse()}\n${JSON.stringify(request)}`).digest("hex");
  const remembered = cache.get(key);
  if (remembered) {
    return { ok: true, value: { ...remembered, fromCache: true }, model: remembered.model, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 } };
  }

  const answer = await askStructured({
    system: MEMO_SYSTEM,
    user: memoUserMessage(request),
    schema: MemoSchema,
    effort: "medium",
  });
  if (!answer.ok) return answer;

  const value = { memo: answer.value, check: checkMemo(answer.value, request), model: answer.model };
  cache.set(key, value);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return { ...answer, value: { ...value, fromCache: false } };
}
