// =============================================================================
// MEMO LANE: SAVED REVIEWS THROUGH TODAY'S SETTLE STEP
// A saved verdict answers the request it was given for, and `settleReview` refuses it for any other. When the prompts or
// the edit rules change, this asks what the same verdicts would come to now, and costs nothing: it runs no model.
//
// The binding is made here, in the open, and nowhere else. The text of the old request is read back, and the sentences in
// it (ids, words, slots) must be exactly the ones today's code reads in the same draft, so an edit still names the
// sentence the reviewer meant. Only then is the answer given today's digest. What today's prompts or evidence would have
// made the reviewer say is not known, and this does not pretend to know it.
//
//   node --conditions=react-server --import tsx scripts/memos/slotReplay.ts <cases.json> [--pilot]
//
// `cases.json`: [{ "id", "subject", "draft", "request", "verdict" }], each a path. Prints one JSON line for each.
// `--pilot`: an edited memo that passes every check is held for a person to read, not failed.
// =============================================================================

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkAnswer, settleReview, slotReview, SLOT_REVIEW_PREAMBLE, type Settled, type SlotSubject } from "./slotPrompt";
import { checkSlotDraft } from "./slots";
import { REVIEWER_MODEL, DECIDING_EFFORT } from "./config";
import type { SlotResult } from "./slots";

export interface ReplayCase { id: string; subject: string; draft: string; request: string; verdict: string }

/** The sentences a saved request showed its reviewer: id, words, and slots where it gave them. */
export function askedAbout(request: string): { id: string; text: string; slotted?: string }[] {
  const at = request.indexOf(SLOT_REVIEW_PREAMBLE);
  if (at < 0) throw new Error("This is not a slot memo's review request");
  const body = request.slice(at + SLOT_REVIEW_PREAMBLE.length);
  // The object is printed with an indent of one, so its last line is the first "}" alone on a line.
  return JSON.parse(body.slice(0, body.indexOf("\n}") + 2)).sentences;
}

/**
 * The verdict through today's settle step, once the old request is shown to be about the same sentences. The draft is
 * read as `checkAnswer` reads a writer's answer, size words taken out where the lane would take them out. A review from
 * before the lane did that was shown the draft as it was written, and is read that way. `hold`: as a pilot settles it.
 */
export function replayReview(subject: SlotSubject, draft: unknown, request: string, verdict: unknown, hold = false): { settled: Settled; draft: SlotResult } {
  const then = JSON.stringify(askedAbout(request).map((s) => [s.id, s.text, s.slotted]));
  const asked = (x: SlotResult) => JSON.stringify(x.sentences.map((s) => [s.id, s.rendered, s.locked ? undefined : s.slotted])) === then;
  const narrowed = checkAnswer(subject, draft);
  const result = asked(narrowed) ? narrowed : checkSlotDraft(draft, subject.evidence, { issuer: { ticker: subject.ticker, company: subject.company } });
  if (!asked(result)) throw new Error("The saved request was about other sentences than today's code reads in this draft");
  return { settled: settleReview(subject, result, { request: slotReview("", subject, result).request, model: REVIEWER_MODEL, effort: DECIDING_EFFORT, answer: verdict }, hold), draft: result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = resolve(process.argv[2] ?? "");
  const read = (path: string) => readFileSync(resolve(dirname(file), path), "utf8");
  for (const x of JSON.parse(readFileSync(file, "utf8")) as ReplayCase[]) {
    const { settled, draft } = replayReview(JSON.parse(read(x.subject)), JSON.parse(read(x.draft)), read(x.request), JSON.parse(read(x.verdict)), process.argv[3] === "--pilot");
    // A draft today's checks block goes back to its writer, so no reviewer would see it: its old verdict settles nothing.
    console.log(JSON.stringify({ id: x.id, ...(draft.ok ? settled : { outcome: "blocked", reasons: draft.problems.map((p) => `[${p.rule}] ${p.where}: ${p.detail}`) }) }));
  }
}
