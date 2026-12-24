// =============================================================================
// MEMO LANE: THE MEMOS A PERSON READS
// No edited memo is ever accepted by code. In a pilot, one that passes every
// check is held for a person. This writes what they need to judge it, in one
// place: each sentence before and after, what the reviewer asked for and why,
// what code did itself, before the review or after it, what to look at, and
// the whole memo as it would be published. A held memo is published only when a
// person names it (run.ts `clear`), and only as the very text written out here
// (`memoDigest`).
// Pure. See docs/memos.md, "Reading a held memo".
// =============================================================================

import { memoDigest, plain } from "./allowed.mjs";
import type { LaneResult } from "./lane";
import { names } from "./paid";
import type { Settled, SlotSubject } from "./slotPrompt";
import type { Narrowed } from "./slots";

/** One held memo: the digest of its finished text, and what a person reads to judge it. */
export interface Reading { ticker: string; memo: string; report: string }

/**
 * Someone's words as GitHub shows them, character for character: no mark in them starts a tag, an entity ("&lt;"), a list,
 * a rule or emphasis. Each line of a report is one `plain` leaves as it is, so the proposal can clean it again.
 */
export const text = (words: string) => plain(words.replace(/[\\*_~|#$&+=]/g, "\\$&").replace(/</g, "&lt;").replace(/>/g, "&gt;")).replace(/^(\d+)(?=[.)])/, "$1\\").replace(/^-/, "\\-");
/** GitHub sets "$5 (in $)" as a formula, and no escape stops it. It never closes one at a "$" with a digit after it, so any other "$" is refused. */
const FORMULA = /\$(?!\d)/;
const sentence = (words: string) => text(words).replace(/([^.!?])$/, "$1.");

/** The report on one held memo. `narrowed`: what code took out of the draft before the reviewer read it. Throws where the memo's own words cannot be shown exactly as they would be published. */
export function readingOf(subject: Pick<SlotSubject, "company" | "ticker">, { verdict, changes, result }: Pick<Extract<Settled, { outcome: "held" }>, "verdict" | "changes" | "result">, narrowed: readonly Narrowed[] = []): Reading {
  const memo = result.memo!, about = (id: string) => verdict.reasons.filter((r) => names(r, id)), other = verdict.reasons.filter((r) => !changes.some((c) => names(r, c.id)));
  const words = [memo.headline, memo.summary, ...memo.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...memo.caveats];
  if ([...words, ...changes.map((c) => c.before)].some((w) => FORMULA.test(w) || plain(w) !== w.replace(/\s+/g, " ").trim())) throw new Error("it holds a character that a person reading it would not be shown as it is");
  const edits = changes.map((c, n) => {
    const said = about(c.id).map(sentence).join(" ") || "It gave no reason that names this sentence.";
    const did = c.after === c.before ? "its words are unchanged" : !c.code ? (c.after === null ? "deleted by Astra" : "shortened by Astra") : c.after === null ? "DELETED BY CODE, NOT BY ASTRA" : "HEADING WRITTEN BY CODE, NOT BY ASTRA";
    return [
      `**Edit ${n + 1} of ${changes.length}, ${text(c.where)} (${c.id}): ${did}**`,
      "",
      `- Before: ${text(c.before)}`,
      `- After: ${c.after === null ? "nothing, the sentence is gone." : text(c.after)}`,
      `- Astra asked ${c.asked === null ? "to delete it" : `for "${text(c.asked)}"`}: ${said}`,
      ...(c.code ? [`- Code did not do that: ${sentence(c.code)} So it ${c.after === null ? "took the whole sentence out" : "wrote the section's topic there"} instead.`] : []),
      `- Why code cannot prove it safe: ${sentence(c.look)}`,
      "",
    ].join("\n");
  });
  const report = [
    `### ${subject.ticker}: ${text(subject.company)}`, "",
    ...(narrowed.length ? ["**TAKEN OUT BY CODE BEFORE ASTRA READ IT**, as stronger than the figures bear out:", "", ...narrowed.map((x) => `- ${text(x.where)}: "${text(x.words)}" out of "${text(x.sentence)}"`), ""] : []),
    ...(other.length ? ["Astra also said:", "", ...other.map((r) => `- ${text(r)}`), ""] : []),
    ...edits,
    `**${subject.ticker}'s memo as it would be published**`, "",
    `**${text(memo.headline)}**`, "", text(memo.summary), "",
    ...memo.sections.flatMap((s) => [`**${text(s.heading)}**`, "", ...s.paragraphs.flatMap((p) => [text(p), ""])]),
    ...memo.caveats.map((c) => `- ${text(c)}`),
  ].join("\n");
  return { ticker: subject.ticker, memo: memoDigest(memo, result.keyed), report };
}

/** How the run's memos came out, held ones among them. */
export const countsLine = ({ counts: c }: Pick<LaneResult, "counts">) => `Accepted ${c.rewritten}, held for reading ${c.held ?? 0}, failed ${c.failed}, rejected ${c.rejected}, of ${c.attempted} attempted`;

/** Every held memo of a run, as `held-memos.md` in its record and on its page. */
export function readingText(result: LaneResult, run: string): string {
  const held = result.reading ?? [];
  return [
    `## ${held.length} memo(s) held for reading, run ${run}`,
    `**${countsLine(result)}.**`,
    "Each memo here was changed after it was written, and passed every check code can make of it. Those checks cannot tell whether a change turned a claim round or took away its limit. The notes on what to look at are aids, not findings. None is published until a person names it.",
    "**For each one:** read the edits, then the whole memo. Do not clear it if anything still there now claims more, says the opposite, points at something that is gone, or has lost the reply it had, or if you are not sure.",
    `**To publish those you accept:** merge or close this run's pull request, if it opened one. Then open Actions, Memo lane, Run workflow, choose mode "clear", and give run ${run} and the tickers. It calls no model and costs nothing. The others stay as they are on the site and come first in the next run.`,
    `Held: ${held.map((r) => r.ticker).join(", ")}.`,
    ...held.map((r) => r.report),
  ].join("\n\n") + "\n";
}
