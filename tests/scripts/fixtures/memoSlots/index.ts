// The frozen evidence and drafts the slot tests run on. Nothing here reads this week's data.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { MemoEvidence } from "@/workspace/memoRelations";
import { checkSentences, slotView, type EditedResult, type SlotDraft, type SlotResult } from "../../../../scripts/memos/slots";

export const read = <T = unknown>(file: string): T => JSON.parse(readFileSync(join(__dirname, file), "utf8")) as T;

/** MemoEvidence for six companies as of the Dec 18, 2026 close. */
export const frozen = read<{ companies: Record<string, MemoEvidence> }>("evidence-dec18.json").companies;
export const view = (ticker: string) => slotView(frozen[ticker]!);
export const AMAT = view("AMAT");
export const BAX = view("BAX");
export const CAT = view("CAT");

export const draft = (file: string): SlotDraft => {
  const memo = read<SlotDraft & { note?: string }>(file);
  delete memo.note; // the fixture's provenance, not part of the draft
  return memo;
};

/** A memo that passes: the AMAT sample with a few more words of its own in the body, since neither its caveats nor its summary count towards the 300 words a published body needs. */
export const host = draft("winning-AMAT-fixed.json");
host.sections[3]!.paragraphs[0] += " The forecast describes one scenario for the business, and the next filing is the first chance to test it. Each section takes one of the questions that scenario raises, starting with the gap to the price and ending with what the filing should show.";

/** The host with one paragraph replaced: section 3, paragraph 2 unless told otherwise. */
export function withParagraph(text: string, section = 2, paragraph = 1, base: SlotDraft = host): SlotDraft {
  const copy = structuredClone(base);
  copy.sections[section]!.paragraphs[paragraph] = text;
  return copy;
}

/** What the sentence checks say: "block reversed", "flag driver", in that order; empty when nothing is said. */
export function says(text: string, e: MemoEvidence = AMAT, issuer?: { ticker: string; company: string }): string[] {
  const { problems, flags } = checkSentences(text, e, { issuer });
  return [...new Set([...problems.map((p) => `block ${p.rule}`), ...flags.flatMap((f) => f.reasons.map((r) => `flag ${r.rule}`))])];
}

/**
 * What became of an edit that says something wrong: "refused", the memo fails; "deleted", code took the sentence out
 * instead and recorded it, or wrote a section's topic in place of its heading, and every other sentence left is one the
 * reviewed draft had; "kept", the edit stands.
 */
export function wrongEdit(reviewed: Pick<SlotResult, "sentences">, after: Pick<EditedResult, "ok" | "sentences" | "automatic">): "refused" | "deleted" | "kept" {
  if (!after.ok) return "refused";
  const had = new Set([...reviewed.sentences.map((s) => s.rendered), ...after.automatic.flatMap((x) => (x.now ? [x.now] : []))]);
  return after.automatic.length > 0 && after.sentences.every((s) => had.has(s.rendered)) ? "deleted" : "kept";
}
