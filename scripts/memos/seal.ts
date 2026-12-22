// =============================================================================
// MEMO LANE: THE SEAL ON A SAVED RECORD
// A run's steps hand each other files: the plan, the drafts, the review batch,
// the reviews and the result. Each is saved with a seal, a digest over all it
// holds and over the seal of the record it was made from; the plan's and the
// result's are made from their run and attempt. Whatever reads a record checks
// its seal first. A record that was changed, or that belongs to other drafts,
// another plan or another run, then stops the step before anything is sent, and
// is never published. This finds damage and mix-ups. It is not a signature:
// whoever can write the files can seal them.
// =============================================================================

import { createHash } from "node:crypto";

export interface Seal { from: string; digest: string }

const digestOf = (record: object, from: string) => {
  const { seal, ...rest } = record as { seal?: unknown };
  void seal;
  return createHash("sha256").update(JSON.stringify(["memo-seal/1", from, rest])).digest("hex");
};

/** What a plan is sealed from: the run and attempt it was made for. */
export const planRoot = (ref: { run: string | number; attempt: string | number }) => `r${ref.run}-a${ref.attempt}`;

/** The record with its seal, replacing any it had. `from`: the seal of the record it was made from, or `planRoot`. */
export const withSeal = <T extends object>(record: T, from: string): T & { seal: Seal } => ({ ...record, seal: { from, digest: digestOf(record, from) } });

/** Why a saved record is not the one that was sealed, made from `from`, or null. */
export function sealProblem(record: object, from: string | undefined): string | null {
  const seal = (record as { seal?: Partial<Seal> }).seal;
  if (!seal || typeof seal.digest !== "string" || typeof seal.from !== "string") return "has no seal";
  if (digestOf(record, seal.from) !== seal.digest) return "was changed after it was saved";
  return seal.from === from ? null : "was made from another record, or by another run";
}
