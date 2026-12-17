import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SavedBrief } from "./brief";
import type { MemoBasis } from "./datedMemo";

// The reviewed memos the site serves come from two files.
//
// The Dec 11, 2026 set is historical. Every memo in it was reviewed on that close, the basis file records what each
// was written on (memoBasis.ts), and neither file ever changes: both are fixed by checksum, as the Dec 8 research
// archive is. Tests and the memo lane's planted faults read it as a fixed fixture.
//
// The rewritten set is the memo lane's (scripts/memos). It holds one record for each issuer whose withdrawn memo the
// lane rewrote, in place of that issuer's historical record, and each carries its own basis. A later rewrite replaces
// the record again. The file is absent until the first rewrite is merged. A memo proposal changes only it and the
// publication index (scripts/memos/allowed.mjs, which names the same paths).
export const HISTORICAL_MEMOS = "src/ai/saved/memos-2026-12-11.json";
export const HISTORICAL_MEMOS_SHA256 = "f194c432dd29ffbd3772dad0255194f82ad0717bad76106483e9ec0d3ca178ef";
export const REWRITTEN_MEMOS = "src/ai/saved/memos-rewritten.json";

export type SavedRecord = SavedBrief & { evidence: string; basis?: MemoBasis };

export interface MemoSet {
  /** The Dec 11 set, exactly as recorded. */
  historical: Record<string, SavedRecord>;
  /** The lane's rewritten records ({} until the first rewrite). */
  rewritten: Record<string, SavedRecord>;
  /** What is served: each issuer's rewritten record if it has one, else its historical record, in the historical order. */
  memos: Record<string, SavedRecord>;
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/** Each rewritten record in place of its issuer's historical one. Throws on a rewritten record the set cannot hold. */
export function servedMemos(historical: Record<string, SavedRecord>, rewritten: Record<string, SavedRecord>): Record<string, SavedRecord> {
  for (const [ticker, record] of Object.entries(rewritten)) {
    if (!Object.hasOwn(historical, ticker)) throw new Error(`Rewritten memo for ${ticker}, which has no historical memo`);
    if (!record || typeof record !== "object" || !record.basis) throw new Error(`Rewritten memo for ${ticker} carries no basis`);
  }
  const memos: Record<string, SavedRecord> = {};
  for (const [ticker, record] of Object.entries(historical)) memos[ticker] = Object.hasOwn(rewritten, ticker) ? rewritten[ticker]! : record;
  return memos;
}

/**
 * Both files, read from `root`, and the set they serve. Throws if the historical set is not exactly its recorded file,
 * or the rewritten set is not an object of records for historical issuers, each with its own basis.
 */
export function readMemoSet(root = process.cwd(), checksum = HISTORICAL_MEMOS_SHA256): MemoSet {
  const text = readFileSync(join(root, HISTORICAL_MEMOS), "utf8");
  if (sha(text) !== checksum) throw new Error("Historical memo set checksum mismatch");
  const historical = JSON.parse(text) as Record<string, SavedRecord>;
  const path = join(root, REWRITTEN_MEMOS);
  const rewritten = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, SavedRecord>) : {};
  if (!rewritten || typeof rewritten !== "object" || Array.isArray(rewritten)) throw new Error("The rewritten memo set is not an object");
  return { historical, rewritten, memos: servedMemos(historical, rewritten) };
}
