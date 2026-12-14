import "server-only";
import issuers from "@/ai/saved/research-issuers.json";

// This index belongs to the frozen research, never to the rolling universe.
// A reused ticker must not link a different company to the old issuer's note.
export const RESEARCH_AS_OF = "2026-12-08";
export function reviewedAsOf(ticker: string, cik: string) {
  return Object.hasOwn(issuers, ticker) && (issuers as Record<string, string>)[ticker] === cik ? RESEARCH_AS_OF : undefined;
}
