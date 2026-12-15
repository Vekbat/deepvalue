import "server-only";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import published from "@/data/briefs.json";
import { publicBrief, resolveBrief, type PublishedBrief, type SavedBrief, type SavedMemo } from "./brief";

// Reviewed memos for the current snapshot. Read from disk at request time, as
// the company snapshots are, so the company route does not compile them in.
// The publication index (briefs.json) pins each one by evidence and review
// digest. A memo whose evidence, text or attribution changed is never served.
export const SAVED_MEMOS = "src/ai/saved/memos-2026-12-11.json";

type Draft = SavedBrief & { evidence: string };
let cached: Record<string, Draft> | undefined;
const drafts = () => (cached ??= JSON.parse(readFileSync(join(process.cwd(), SAVED_MEMOS), "utf8")) as Record<string, Draft>);
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** The published, reviewed memo for an issuer, with the evidence it was written from, or nothing. */
export async function savedMemoFor(ticker: string, index: Record<string, PublishedBrief> = published as Record<string, PublishedBrief>,
  memos: Record<string, Draft> = drafts()): Promise<SavedMemo | undefined> {
  if (!Object.hasOwn(index, ticker) || !Object.hasOwn(memos, ticker)) return undefined;
  const draft = memos[ticker]!;
  if (typeof draft.evidence !== "string" || sha(draft.evidence) !== draft.digest) return undefined;
  const brief = publicBrief(await resolveBrief(ticker, index[ticker], draft));
  return brief?.model ? { ...brief, evidence: draft.evidence } : undefined;
}
