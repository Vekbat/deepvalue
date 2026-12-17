import "server-only";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MemoBasis } from "./datedMemo";

// What each reviewed memo of the Dec 11, 2026 set was written on beyond its stored evidence: the headline's method,
// the issuer's latest 10-Q or 10-K and the transaction note in force. Written once by `scripts/briefs.ts --basis`
// while every memo was pinned on exactly its evidence, and checked against the model on every run while a memo stays
// pinned. Once a refresh moves the evidence, nothing can recompute it, so the file is fixed by its checksum, as the
// Dec 8 research archive is (research.ts). A new memo set gets a new basis file.
export const MEMO_BASIS = "src/data/memo-basis-2026-12-11.json";
export const MEMO_BASIS_SHA256 = "783f1dc10cf86805afe555670701de6c7d1eb2a869944df23cf8f8090c813d3c";

export interface MemoBasisFile {
  schema: 1;
  /** The memo set this basis belongs to. */
  memos: string;
  /** The close the memos were reviewed on. */
  asOf: string;
  issuers: Record<string, MemoBasis>;
}

/** The checked basis file. Throws if it is not exactly the file recorded for the memo set. */
export function readMemoBasis(path = MEMO_BASIS, checksum = MEMO_BASIS_SHA256): MemoBasisFile {
  const text = readFileSync(join(process.cwd(), path), "utf8");
  if (createHash("sha256").update(text).digest("hex") !== checksum) throw new Error("Memo basis checksum mismatch");
  return JSON.parse(text) as MemoBasisFile;
}
