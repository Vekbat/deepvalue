// =============================================================================
// DEAL EXTRACTION, SERVER-SIDE
// Sends a deal announcement to Claude, checks every figure that comes back
// against the text, and remembers the answer so the same text is not paid for
// twice.
// =============================================================================

import "server-only";
import type { Allowance } from "./allowance";
import { createHash } from "node:crypto";
import { askStructured, modelInUse, type AiResult } from "./client";
import {
  checkExtraction,
  DealExtractionSchema,
  EXTRACTION_SYSTEM,
  extractionUserMessage,
  MAX_SOURCE_CHARACTERS,
  type CheckedExtraction,
} from "./dealExtraction";

export interface ExtractionAnswer {
  checked: CheckedExtraction;
  model: string;
  /** True when this answer was produced earlier for the same text and is being returned again. */
  fromCache: boolean;
}

const MINIMUM_CHARACTERS = 200;
const CACHE_LIMIT = 50;
const cache = new Map<string, { checked: CheckedExtraction; model: string }>();

/**
 * @param beforeAsking Called once the text has passed its checks and is not already answered, just before the paid
 *                     call: the allowance is charged there, so a refused or remembered text costs none of it.
 */
export async function extractDeal(rawText: string, beforeAsking: () => Allowance = () => ({ ok: true })): Promise<AiResult<ExtractionAnswer>> {
  const text = rawText.trim();
  if (text.length < MINIMUM_CHARACTERS) {
    return { ok: false, kind: "invalid", message: `Paste the announcement itself: at least ${MINIMUM_CHARACTERS} characters of it.` };
  }
  // A text too long is refused, not cut: a figure in the part cut away would silently go missing.
  if (text.length > MAX_SOURCE_CHARACTERS) {
    return {
      ok: false,
      kind: "invalid",
      message: `That text is ${text.length.toLocaleString("en-US")} characters; the limit is ${MAX_SOURCE_CHARACTERS.toLocaleString("en-US")}. Paste the announcement or the summary of terms, not the whole filing.`,
    };
  }

  const key = createHash("sha256").update(`${modelInUse()}\n${text}`).digest("hex");
  const remembered = cache.get(key);
  if (remembered) {
    return { ok: true, value: { ...remembered, fromCache: true }, model: remembered.model, usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 } };
  }
  const allowed = beforeAsking();
  if (!allowed.ok) return { ok: false, kind: "rate-limited", message: allowed.message };

  const answer = await askStructured({
    system: EXTRACTION_SYSTEM,
    user: extractionUserMessage(text),
    schema: DealExtractionSchema,
    effort: "medium",
  });
  if (!answer.ok) return answer;

  const checked = checkExtraction(answer.value, text);
  cache.set(key, { checked, model: answer.model });
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return { ...answer, value: { checked, model: answer.model, fromCache: false } };
}
