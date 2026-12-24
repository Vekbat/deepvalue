// =============================================================================
// A MEMO WRITTEN IN SLOTS, AS IT IS SAVED AND READ
// The writer of a slot memo never types a figure: it names one, and code writes the figure in (scripts/memos/slots.ts).
// Such a memo is saved with that connection kept: its text as a template, with a mark such as {dcf.value.base} at each
// figure, and beside it what each mark stands for: the figure as printed, its label, its period and its source. The
// page takes a figure's source from there. Nothing reads the prose to guess which fact a number came from, so a figure
// that is no memo fact of its own (a margin the price implies, a quartile) has its source too.
//
// A memo from before (the Dec 11 set, and custom memos written in the app) has no template: its figures are found in
// its text (src/ai/memoText.ts), as they always were. Pure.
// =============================================================================

import type { Memo } from "@/ai/memo";
import type { MemoSegment } from "@/ai/memoText";
import type { MemoEvidence } from "./memoRelations";
import type { FigureSource } from "./store";

/** A figure's mark in a memo's text and in the evidence's own sentences: the key of its atom (memoAtoms.ts). */
export const SLOT = /\{([a-z][A-Za-z0-9.-]*)\}/g;

/** What one mark stands for. */
export interface SlotFigure {
  label: string;
  /** As printed: "$134.67", "(5.9%)", "Dec 18, 2026". */
  text: string;
  /** The period or date it covers: "LTM Sep 2026", "forecast year 1". */
  period: string;
  source: FigureSource;
}

/** What the page needs of a slot memo beside its plain text. */
export interface SlotText {
  /** The memo with a mark at each figure. */
  text: Memo;
  /** Every mark in it, by key, in the order they are first used, and no other. */
  figures: Record<string, SlotFigure>;
}

/** Who read a memo that is not as its writer wrote it and named it for publication, when, in which run, and the digest of the text they read. */
export interface Cleared { by: string; at: string; run: string; memo: string }

/**
 * A slot memo as saved: also the memo in marks and citations, and the digest of the evidence it was resolved against.
 * `written` is the digest of the draft its writer wrote and the reviewer read (scripts/memos/allowed.mjs `memoDigest`).
 * Where this memo is another text, `cleared` says who read it: without that it is refused (`unread`).
 */
export interface SlotRecord extends SlotText {
  keyed: Memo & { evidence: string };
  written: string;
  cleared?: Cleared;
}

const mapMemo = (memo: Memo, each: (text: string) => string): Memo => ({
  headline: each(memo.headline), summary: each(memo.summary),
  sections: memo.sections.map((s) => ({ heading: each(s.heading), paragraphs: s.paragraphs.map(each) })),
  caveats: memo.caveats.map(each),
});
const texts = (memo: Memo): string[] => [memo.headline, memo.summary, ...memo.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...memo.caveats];
const own = (figures: Record<string, SlotFigure>, key: string): SlotFigure | undefined => (Object.hasOwn(figures, key) ? figures[key] : undefined);

/** The marks in a memo's template, in reading order, each once. */
export const marksIn = (text: Memo): string[] => [...new Set(texts(text).flatMap((t) => [...t.matchAll(SLOT)].map((m) => m[1]!)))];

/** The memo in plain words: every mark written out. */
export const fillMemo = ({ text, figures }: SlotText): Memo => mapMemo(text, (t) => t.replace(SLOT, (mark, key: string) => own(figures, key)?.text ?? mark));

/** The figures a template uses, with their sources, from the evidence they were resolved against. */
export function slotFigures(text: Memo, evidence: Pick<MemoEvidence, "atoms">): Record<string, SlotFigure> {
  const atoms = new Map(evidence.atoms.map((a) => [a.key, a]));
  return Object.fromEntries(marksIn(text).map((key): [string, SlotFigure] => {
    const atom = atoms.get(key);
    if (!atom) throw new Error(`The memo names ${key}, which its evidence does not hold`);
    return [key, { label: atom.label, text: atom.text, period: atom.period, source: atom.source }];
  }));
}

/** Why a template is not the memo it is saved with, or null: the two say the same words, and every figure in it has a source. */
export function slotMemoProblem(memo: Memo, slots: SlotText): string | null {
  try {
    const used = marksIn(slots.text);
    if (JSON.stringify(used) !== JSON.stringify(Object.keys(slots.figures))) return "its figures are not the ones its text marks";
    for (const key of used) {
      const figure = own(slots.figures, key);
      if (!figure?.text?.trim() || !figure.label?.trim() || !figure.source?.kind) return `${key} has no text, label or source`;
    }
    const filled = fillMemo(slots);
    if (texts(filled).some((t) => /[{}[\]]/.test(t))) return "a mark in it stands for nothing";
    return JSON.stringify(filled) === JSON.stringify(mapMemo(memo, (t) => t)) ? null : "its text is not the memo's";
  } catch {
    return "it cannot be read";
  }
}

/** One text of a template in words and figures, as memoSegments gives them for plain prose: `fact` counts in `slotFacts`. */
export function slotSegments(text: string, slots: SlotText): MemoSegment[] {
  const keys = Object.keys(slots.figures);
  const segments: MemoSegment[] = [];
  let at = 0;
  for (const mark of text.matchAll(SLOT)) {
    if (mark.index > at) segments.push({ kind: "text", text: text.slice(at, mark.index) });
    const fact = keys.indexOf(mark[1]!);
    segments.push({ kind: "figure", text: fact < 0 ? mark[0] : slots.figures[mark[1]!]!.text, fact: fact < 0 ? null : fact });
    at = mark.index + mark[0].length;
  }
  if (at < text.length) segments.push({ kind: "text", text: text.slice(at) });
  return segments;
}

/** The memo's figures as a list of facts with their sources, in the order slotSegments counts them. */
export const slotFacts = (slots: SlotText) => Object.values(slots.figures).map(({ label, text, period, source }) => ({ group: period, label: label.charAt(0).toUpperCase() + label.slice(1), value: text, period, source }));

/** The memo's figures that the model's facts do not list, such as a quartile: the evidence shown beside a memo holds every figure in it. */
export const slotExtras = (slots: SlotText, facts: readonly { label: string }[]) => { const listed = new Set(facts.map((f) => f.label)); return slotFacts(slots).filter((f) => !listed.has(f.label)); };
