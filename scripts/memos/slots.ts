// =============================================================================
// MEMO LANE: SLOT DRAFTS, THEIR RENDERING AND THEIR CHECKS (plan step 3)
// The writer drafts a memo whose figures are slots, `{F7}`, numbered as memoPrompt numbers one company's evidence
// (src/workspace/memoRelations.ts). It cites what a sentence rests on in square brackets: `[R12]` a computed relation,
// `[S3]` a statement, `[W1]` a watch item. Code resolves every slot and citation against the same evidence object,
// saves the draft with stable keys (`{dcf.value.base}`, `[[compare:market.price:dcf.value.base]]`) and never with
// positions, and renders the memo: figures exactly as the atoms show them, citations removed, a caveat written as a
// statement alone (`[S7]`) replaced by the statement's own text.
//
// A draft is rejected, with reasons the writer can act on in its one retry, for:
// - shape: four sections of exactly two paragraphs, a one-sentence headline, short headings, plain prose;
// - length: 360 to 560 words in the rendered memo (the target is 380 to 480); caveats: one to four, each citing a
//   statement;
// - typed-figure: a digit outside a slot (a name with a digit in a statement, such as F5, is allowed);
// - number-word: a figure in words ("twenty percent", "nearly half", "twice", "five years", "three peers") unless the
//   word is in the wording of a figure, relation or statement the sentence slots or cites;
// - unknown-slot: a slot or citation that is not in the evidence, or a bracket or brace left over;
// - unit: a unit or sign written again beside a figure that carries it ("${F7}", "{F11} million", "{F29}%");
// - pasted-note: a statement or context note pasted whole inside a longer sentence of the body, or a context note
//   (a reviewer's note, never offered to the memo) anywhere in the body;
// - comparison words (above, below, inside, level with, close to, well, far, every, both, all but one...) that no
//   computed relation supports: unsupported-comparison, reversed (the relation points the other way),
//   across-bases (the two figures are on different bases) and nonpositive-value (a value per share at or below zero
//   is never compared, see slotView);
// - median-range: a median described as giving a range;
// - missing-caveat: a relation used without the statement it requires among the caveats;
// - driver: a sentence about what explains, drives or closes the gap to the price, unless it cites a relation with
//   explains=true and says only what that relation supports (today only the WACC test does);
// - lead: the DCF called the lead method when it is not, or without the model's reliability caveat when there is one;
// - banned (signposting and filler), disclaimer, unavailable ("data unavailable" sentences), advice.
//
// recheckEdited runs the same checks on a memo the reviewer edited, and adds: no question and no "unavailable"
// sentence the draft did not have, and every figure in an edited sentence matches exactly one fact (or the one figure
// with that text the sentence held before the edit); an ambiguous figure fails.
//
// Limits, stated so nobody leans on these checks for more than they do: they read words, not meaning. A comparison is
// checked when its two sides can be found (a slot, "the price", a pronoun or "that range" for figures just named, or a
// noun phrase that names one figure better than any other); a claim with neither side found must cite its relation, or
// a statement that says it in the same words about no other figure. A question, direct or after "whether", claims no
// comparison, and a driver question is not held to the relation's direction (it still cites the relation). A pronoun
// whose figure sits two sentences back, or a relative clause ("a DCF that values the shares well below it"), is not
// resolved: the writer is told to name the figure. Number words are judged by word, so "less than half" passes where
// the cited relation says "from half to three quarters". The driver check knows its verbs and objects; a driver claim
// in other words passes, and an ordinary sentence that uses them fails (the report measures how often on drafts the
// rules were not tuned on).
//
// Pure: no network, no AI, no files. One company's problem never throws: every entry point returns a typed result.
// Nothing on the site imports this file.
// =============================================================================

import { createHash } from "node:crypto";
import type { Memo } from "../../src/ai/memo";
import { SLOT, type Atom, type NumberAtom, type Statement } from "../../src/workspace/memoAtoms";
import type { MemoEvidence, Relation, WatchItem } from "../../src/workspace/memoRelations";
import { adviceIn } from "./checks";

// ── Shape ───────────────────────────────────────────────────────────────────

export const SLOT_SHAPE = {
  sections: 4, paragraphs: 2, minWords: 360, maxWords: 560, targetWords: [380, 480], minCaveats: 1, maxCaveats: 4,
  headlineWords: 20, headingWords: 8,
} as const;

// ── Results ─────────────────────────────────────────────────────────────────

export type SlotRule =
  | "invalid" | "evidence" | "shape" | "length" | "caveats" | "typed-figure" | "number-word" | "unknown-slot" | "unit"
  | "pasted-note" | "unsupported-comparison" | "reversed" | "across-bases" | "nonpositive-value" | "median-range"
  | "missing-caveat" | "driver" | "lead" | "banned" | "advice" | "disclaimer" | "unavailable" | "question" | "figure-match";

export interface SlotProblem {
  rule: SlotRule;
  /** "headline", "summary", "section 2 heading", "section 2 paragraph 1", "caveat 3", or "memo". */
  where: string;
  /** The sentence as it renders, when the problem is in one. */
  sentence?: string;
  /** What is wrong and what to do, naming facts and relations by the numbers the writer was given. */
  detail: string;
}

/** A memo in the drafting form: the in-app Memo's shape, with slots and citations in its text. */
export interface SlotDraft {
  headline: string;
  summary: string;
  sections: { heading: string; paragraphs: string[] }[];
  caveats: string[];
}

/** What is saved: the draft with stable keys only, and the digest of the evidence it was resolved against. */
export interface KeyedMemo extends SlotDraft {
  evidence: string;
}

/** Everything a memo cites or leans on, by stable key. */
export interface SlotCites {
  relations: string[];
  statements: string[];
  watch: string[];
}

export interface SlotResult {
  ok: boolean;
  problems: SlotProblem[];
  /** The draft with stable keys: what is saved. Null when the draft could not be read at all. */
  keyed: KeyedMemo | null;
  /** The memo as it would publish: figures filled, citations removed. Null when the draft could not be read. */
  memo: Memo | null;
  /** Words in the rendered memo (headline, summary, headings, paragraphs and caveats). */
  words: number | null;
  /** Relations the memo cites or that support a comparison in it; statements and watch items it cites. */
  cites: SlotCites;
  /** Digest of the evidence object the draft was resolved against. */
  evidence: string;
}

export interface SlotOptions {
  /** The issuer, for the advice check ("Hold AAPL") and so a digit in its name is not a typed figure. */
  issuer?: { ticker: string; company: string };
}

// ── The evidence a draft is written against ─────────────────────────────────

/**
 * The evidence as the memo may use it. A value per share at or below zero (Baxter's peer EV / EBIT median of ($0.75))
 * comes from a negative or tiny EBIT: no comparison with it means anything, so every relation that names one, group
 * claims that count one among their members included, moves to `unrelated` with the reason. The atoms stay as facts.
 * The lane builds memoPrompt from this view and checks the draft against the same object. Idempotent.
 */
export function slotView(e: MemoEvidence): MemoEvidence {
  const atoms = new Map(e.atoms.map((atom) => [atom.key, atom]));
  const bad = nonpositive(e.atoms);
  if (!bad.size) return e;
  const kept: Relation[] = [];
  const withheld = [...e.unrelated];
  for (const relation of e.relations) {
    const leans = relation.atoms.filter((key) => bad.has(key));
    if (!leans.length) kept.push(relation);
    else withheld.push({
      key: relation.key,
      reason: `Withheld from the memo: it compares against ${leans.map((key) => `${atoms.get(key)?.phrase ?? key} (${atoms.get(key)?.text ?? "?"})`).join(" and ")}, a value per share at or below zero.`,
    });
  }
  return kept.length === e.relations.length ? e : { ...e, relations: kept, unrelated: withheld };
}

function nonpositive(atoms: readonly Atom[]): Set<string> {
  return new Set(atoms.filter((atom): atom is NumberAtom => atom.unit === "per-share" && atom.shown <= 0).map((atom) => atom.key));
}

/** A short digest of the whole evidence object: a saved draft names the evidence it was resolved against. */
export function evidenceDigest(e: MemoEvidence): string {
  return createHash("sha256").update(JSON.stringify(e)).digest("hex").slice(0, 16);
}

/** The positional names memoPrompt gives this evidence (F, S, R, W from 1), both ways. */
export interface SlotIds {
  fact: (n: number) => string | undefined;
  statement: (n: number) => string | undefined;
  relation: (n: number) => string | undefined;
  watch: (n: number) => string | undefined;
  /** "F23", "S7", "R44", "W1" for a stable key. */
  name: (key: string) => string;
}

export function slotIds(e: MemoEvidence): SlotIds {
  const names = new Map<string, string>();
  e.atoms.forEach((a, i) => names.set(a.key, "F" + (i + 1)));
  e.statements.forEach((s, i) => names.set(s.key, "S" + (i + 1)));
  e.relations.forEach((r, i) => names.set(r.key, "R" + (i + 1)));
  e.watchItems.forEach((w, i) => names.set(w.key, "W" + (i + 1)));
  const at = <T extends { key: string }>(list: readonly T[]) => (n: number) => (n >= 1 && Number.isInteger(n) ? list[n - 1]?.key : undefined);
  return {
    fact: at(e.atoms), statement: at(e.statements), relation: at(e.relations), watch: at(e.watchItems),
    name: (key) => names.get(key) ?? key,
  };
}

// ── Context for one check ───────────────────────────────────────────────────

interface Context {
  e: MemoEvidence;
  ids: SlotIds;
  atoms: Map<string, Atom>;
  statements: Map<string, Statement>;
  relations: Map<string, Relation>;
  watch: Map<string, WatchItem>;
  bad: Set<string>;
  /** Words with a digit that the evidence itself uses as names ("F5"), and the issuer's. */
  names: Set<string>;
  issuer?: SlotOptions["issuer"];
  /** Number words the statements themselves use ("three-year average", "year one"): code wrote them. */
  numberPhrases: string[];
  /** Statement text as it renders, and context notes, for the pasted-note check. */
  notes: { key: string; text: string; context: boolean }[];
  digest: string;
}

function contextOf(e: MemoEvidence, options: SlotOptions = {}): Context {
  const atoms = new Map(e.atoms.map((a) => [a.key, a]));
  const names = new Set<string>();
  const nameWords = (text: string) => {
    for (const word of text.replace(SLOT_ALL, " ").split(/[\s,;:()]+/)) if (/\d/.test(word)) names.add(word.replace(/[.'’]+$/, ""));
  };
  for (const s of e.statements) nameWords(s.text);
  if (options.issuer) nameWords(`${options.issuer.company} ${options.issuer.ticker}`);
  const filled = (text: string) => text.replace(SLOT_ALL, (whole, key: string) => atoms.get(key)?.text ?? whole);
  return {
    e, ids: slotIds(e), atoms,
    statements: new Map(e.statements.map((s) => [s.key, s])),
    relations: new Map(e.relations.map((r) => [r.key, r])),
    watch: new Map(e.watchItems.map((w) => [w.key, w])),
    bad: nonpositive(e.atoms), names, issuer: options.issuer,
    numberPhrases: [...new Set(e.statements.flatMap((s) => [...s.text.matchAll(new RegExp(`\\b(?:${NUMBERS})[- ][a-z]+|\\byear (?:${NUMBERS})\\b`, "gi"))].map((m) => m[0].toLowerCase().replace(/[- ]/, "[- ]"))))],
    notes: [
      ...e.statements.map((s) => ({ key: s.key, text: filled(s.text), context: false })),
      ...e.context.map((c) => ({ key: c.key, text: c.text, context: true })),
    ],
    digest: evidenceDigest(e),
  };
}

const SLOT_ALL = new RegExp(SLOT.source, "g");
const CITE_ALL = /\[\[([^[\]]+)\]\]/g;

// ── Reading the draft into stable keys ──────────────────────────────────────

interface Part {
  where: string;
  kind: "headline" | "summary" | "heading" | "paragraph" | "caveat";
  keyed: string;
}

function partsOf(memo: SlotDraft): Part[] {
  return [
    { where: "headline", kind: "headline", keyed: memo.headline },
    { where: "summary", kind: "summary", keyed: memo.summary },
    ...memo.sections.flatMap((s, i) => [
      { where: `section ${i + 1} heading`, kind: "heading" as const, keyed: s.heading },
      ...s.paragraphs.map((p, j) => ({ where: `section ${i + 1} paragraph ${j + 1}`, kind: "paragraph" as const, keyed: p })),
    ]),
    ...memo.caveats.map((c, i) => ({ where: `caveat ${i + 1}`, kind: "caveat" as const, keyed: c })),
  ];
}

function rebuild(parts: Part[], shape: SlotDraft): SlotDraft {
  let n = 0;
  const next = () => parts[n++]!.keyed;
  return {
    headline: next(), summary: next(),
    sections: shape.sections.map((s) => ({ heading: next(), paragraphs: s.paragraphs.map(() => next()) })),
    caveats: shape.caveats.map(() => next()),
  };
}

/** Anything in braces or brackets: a figure slot, a keyed citation or a positional one. */
const TOKEN = /\{([^{}]*)\}|\[\[([^[\]]*)\]\]|\[([^[\]]*)\]/g;
const UNKNOWN = "⁇";

/** One part of a positional (or already keyed) draft, in stable keys. Unknown slots and citations become problems. */
function toKeyed(text: string, where: string, c: Context, problems: SlotProblem[]): string {
  const fail = (detail: string) => problems.push({ rule: "unknown-slot", where, detail });
  const keyed = text.replace(TOKEN, (whole, slot: string | undefined, keyedCite: string | undefined, cite: string | undefined) => {
    if (slot !== undefined) {
      const name = slot.trim();
      const fact = /^F(\d+)$/.exec(name);
      if (fact) {
        const key = c.ids.fact(Number(fact[1]));
        if (key) return `{${key}}`;
        fail(`${whole} is not in the facts: use only the F numbers listed.`);
        return UNKNOWN;
      }
      if (c.atoms.has(name)) return `{${name}}`;
      if (/^[RSW]\d+\*?$/.test(name)) fail(`${whole} is not a figure: cite it in square brackets, [${name.replace(/\*$/, "")}], and write figures as {F#}.`);
      else fail(`${whole} is not a slot: figures are written {F#} with a number from the facts.`);
      return UNKNOWN;
    }
    const keys: string[] = [];
    for (const item of (keyedCite ?? cite ?? "").split(/\s*[,;]\s*/)) {
      const id = item.trim().replace(/\*$/, "");
      const positional = /^([RSW])(\d+)$/.exec(id);
      const key = positional
        ? (positional[1] === "R" ? c.ids.relation : positional[1] === "S" ? c.ids.statement : c.ids.watch)(Number(positional[2]))
        : keyedCite !== undefined && (c.relations.has(id) || c.statements.has(id) || c.watch.has(id)) ? id : undefined;
      if (key) keys.push(key);
      else if (/^F\d+$/.test(id)) fail(`[${id}] is a figure: write it as {${id}}.`);
      else fail(`${whole} cites nothing in the evidence: cite only the R, S and W numbers listed.`);
    }
    return keys.length ? keys.map((key) => `[[${key}]]`).join("") : UNKNOWN;
  });
  const left = keyed.replace(SLOT_ALL, "").replace(CITE_ALL, "");
  if (/[{}[\]]/.test(left)) fail("A brace or bracket is left over: figures are {F#} and citations [R#], [S#] or [W#], nothing else.");
  return keyed;
}

// ── Sentences ───────────────────────────────────────────────────────────────

interface Sentence {
  where: string;
  kind: Part["kind"];
  keyed: string;
  /** Citations removed, slot i written ‹i›. */
  skeleton: string;
  slots: string[];
  cites: string[];
  rendered: string;
  /** For a caveat that is a statement alone: the statements it is. */
  statementsOnly: string[] | null;
}

const tidy = (text: string) => text.replace(/\s+([.,;:!?)])/g, "$1").replace(/\(\s+/g, "(").replace(/\s{2,}/g, " ").trim();

/** Splits a keyed part into sentences. A citation written just after a full stop belongs to the sentence before it. */
function sentencesOf(keyed: string): string[] {
  const moved = keyed.replace(/([.!?]["”’)]?)\s*((?:\[\[[^[\]]+\]\]\s*)+)/g, (_, stop: string, cites: string) => cites.replace(/\s+/g, "") + stop + " ");
  return moved.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z{[$‹⁇])/).map((s) => s.trim()).filter(Boolean);
}

function sentence(keyed: string, part: Part, c: Context): Sentence {
  const slots: string[] = [];
  const cites: string[] = [];
  const skeleton = tidy(keyed.replace(CITE_ALL, (_, key: string) => { cites.push(key); return ""; })
    .replace(SLOT_ALL, (_, key: string) => { slots.push(key); return `‹${slots.length - 1}›`; }));
  const rendered = skeleton.replace(/‹(\d+)›/g, (_, i: string) => c.atoms.get(slots[Number(i)]!)?.text ?? "?");
  const only = part.kind === "caveat" && !skeleton.replace(/[.\s]/g, "") && cites.length > 0 && cites.every((k) => c.statements.has(k));
  return { where: part.where, kind: part.kind, keyed, skeleton, slots, cites, rendered, statementsOnly: only ? cites : null };
}

/** A part as it renders: a statement-only caveat becomes the statements' text. */
function renderPart(part: Part, c: Context): string {
  return sentencesOf(part.keyed).map((text) => {
    const s = sentence(text, part, c);
    return s.statementsOnly ? s.statementsOnly.map((key) => c.notes.find((n) => n.key === key)!.text).join(" ") : s.rendered;
  }).join(" ");
}

const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;

// ── Entry points ────────────────────────────────────────────────────────────

const EMPTY_CITES: SlotCites = { relations: [], statements: [], watch: [] };

/**
 * Checks a writer's draft against the evidence it was written from (the same object memoPrompt numbered) and renders
 * it. Never throws: a draft that cannot be read, or a fault in the checks, comes back as a problem.
 */
export function checkSlotDraft(candidate: unknown, e: MemoEvidence, options: SlotOptions = {}): SlotResult {
  let digest = "";
  try {
    const c = contextOf(e, options);
    digest = c.digest;
    const shape = readShape(candidate);
    if ("problem" in shape) return failed(digest, [shape.problem]);
    const problems: SlotProblem[] = [];
    const parts = partsOf(shape.draft).map((part) => ({ ...part, keyed: toKeyed(part.keyed, part.where, c, problems) }));
    return checkParts(parts, shape.draft, c, problems, null);
  } catch (error) {
    return failed(digest, [{ rule: "invalid", where: "memo", detail: `The checks could not read this draft (${error instanceof Error ? error.message : String(error)}).` }]);
  }
}

/** Renders a saved keyed memo against the evidence it was resolved against. Null when the evidence is not that object. */
export function renderKeyed(keyed: KeyedMemo, e: MemoEvidence): Memo | null {
  try {
    const c = contextOf(e);
    if (keyed.evidence !== c.digest) return null;
    const parts = partsOf(keyed);
    const shape = readShape(keyed);
    if ("problem" in shape) return null;
    return toMemo(parts.map((part) => ({ ...part, keyed: renderPart(part, c) })), shape.draft);
  } catch {
    return null;
  }
}

function toMemo(parts: Part[], shape: SlotDraft): Memo {
  return rebuild(parts, shape);
}

function failed(evidence: string, problems: SlotProblem[]): SlotResult {
  return { ok: false, problems, keyed: null, memo: null, words: null, cites: EMPTY_CITES, evidence };
}

function readShape(candidate: unknown): { draft: SlotDraft } | { problem: SlotProblem } {
  const bad = (detail: string) => ({ problem: { rule: "shape" as const, where: "memo", detail } });
  if (!candidate || typeof candidate !== "object") return bad("Not a memo: return one object with headline, summary, sections and caveats.");
  const m = candidate as Record<string, unknown>;
  const text = (v: unknown) => typeof v === "string";
  if (!text(m.headline) || !text(m.summary)) return bad("The headline and summary must be strings.");
  if (!Array.isArray(m.sections) || !Array.isArray(m.caveats)) return bad("Sections and caveats must be lists.");
  const sections: SlotDraft["sections"] = [];
  for (const s of m.sections) {
    const section = s as Record<string, unknown> | null;
    if (!section || !text(section.heading) || !Array.isArray(section.paragraphs) || !section.paragraphs.every(text)) {
      return bad("Each section needs a heading and a list of paragraphs, all strings.");
    }
    sections.push({ heading: section.heading as string, paragraphs: [...(section.paragraphs as string[])] });
  }
  if (!m.caveats.every(text)) return bad("Each caveat must be a string.");
  return { draft: { headline: m.headline as string, summary: m.summary as string, sections, caveats: [...(m.caveats as string[])] } };
}

/**
 * The sentence checks alone, on one paragraph of a draft (positional or keyed), with no rule about the whole memo
 * (shape, length, caveats). For a reviewer's display or a single sentence's test. Never throws.
 */
export function checkSentences(text: string, e: MemoEvidence, options: SlotOptions & { where?: string; kind?: Part["kind"] } = {}): SlotProblem[] {
  const problems: SlotProblem[] = [];
  try {
    const c = contextOf(e, options);
    const part: Part = { where: options.where ?? "paragraph", kind: options.kind ?? "paragraph", keyed: "" };
    part.keyed = toKeyed(text, part.where, c, problems);
    const add: Add = (rule, where, detail, s) => problems.push({ rule, where, detail, ...(s ? { sentence: s.rendered.slice(0, 240) } : {}) });
    let previous: Sentence | null = null;
    for (const keyed of sentencesOf(part.keyed)) {
      const s = sentence(keyed, part, c);
      if (!s.statementsOnly) sentenceChecks(s, previous, part, c, add, new Set(), null);
      previous = s;
    }
  } catch (error) {
    problems.push({ rule: "invalid", where: options.where ?? "paragraph", detail: `The checks could not read this text (${error instanceof Error ? error.message : String(error)}).` });
  }
  return dedupe(problems);
}

/** Each sentence of a keyed memo that says what explains or closes the gap, with the explaining relations it cites, rendered. */
export function driverSentences(keyed: KeyedMemo, e: MemoEvidence): { where: string; sentence: string; cites: { key: string; text: string }[] }[] {
  try {
    const c = contextOf(e);
    return partsOf(keyed).flatMap((part) => sentencesOf(part.keyed).map((text) => sentence(text, part, c))
      .filter((s) => !s.statementsOnly && drives(s.skeleton))
      .map((s) => ({
        where: s.where, sentence: s.rendered,
        cites: [...s.cites, ...inferredRelations(s, c)].map((k) => c.relations.get(k)).filter((r): r is Relation => !!r && r.explains)
          .map((r) => ({ key: r.key, text: r.text.replace(SLOT_ALL, (_, key: string) => c.atoms.get(key)?.text ?? key) })),
      })));
  } catch {
    return [];
  }
}

// ── Every check, on a draft in stable keys ──────────────────────────────────

interface Recheck {
  /** Sentences of the draft before review, as they rendered: a question or "unavailable" sentence not among them was added. */
  before: Set<string>;
}

function checkParts(parts: Part[], shape: SlotDraft, c: Context, problems: SlotProblem[], recheck: Recheck | null): SlotResult {
  const add = (rule: SlotRule, where: string, detail: string, s?: Sentence) =>
    problems.push({ rule, where, detail, ...(s ? { sentence: s.rendered.slice(0, 240) } : {}) });

  // Shape and length.
  if (shape.sections.length !== SLOT_SHAPE.sections) add("shape", "memo", `${shape.sections.length} sections: write exactly ${SLOT_SHAPE.sections}.`);
  shape.sections.forEach((s, i) => {
    if (s.paragraphs.length !== SLOT_SHAPE.paragraphs) add("shape", `section ${i + 1}`, `${s.paragraphs.length} paragraphs: each section has exactly ${SLOT_SHAPE.paragraphs}.`);
  });
  for (const part of parts) {
    if (!part.keyed.trim()) add("shape", part.where, "Empty: every part needs text.");
    if (/\*\*|^#+\s|^\s*[-•]\s|\n/m.test(part.keyed)) add("shape", part.where, "Plain prose only: no markdown, bullets or line breaks.");
  }
  const headings = shape.sections.map((s) => s.heading.trim().toLowerCase());
  if (new Set(headings).size !== headings.length) add("shape", "memo", "Two sections share a heading: each asks a different question.");
  const caveatCount = shape.caveats.length;
  if (caveatCount < SLOT_SHAPE.minCaveats || caveatCount > SLOT_SHAPE.maxCaveats) {
    add("caveats", "memo", `${caveatCount} caveats: give ${SLOT_SHAPE.minCaveats} to ${SLOT_SHAPE.maxCaveats}, each a statement such as [S3].`);
  }

  const used = new Set<string>();
  const cited = { relations: new Set<string>(), statements: new Set<string>(), watch: new Set<string>() };
  const rendered: Part[] = [];
  const caveatStatements = new Set<string>();
  let dcfLead: Sentence | null = null;

  for (const part of parts) {
    const texts = sentencesOf(part.keyed);
    if (part.kind === "headline" && texts.length > 1) add("shape", part.where, "The headline is one sentence.");
    if (part.kind === "headline" && countWords(part.keyed.replace(CITE_ALL, "")) > SLOT_SHAPE.headlineWords) add("shape", part.where, `The headline runs over ${SLOT_SHAPE.headlineWords} words.`);
    if (part.kind === "heading" && countWords(part.keyed.replace(CITE_ALL, "")) > SLOT_SHAPE.headingWords) add("shape", part.where, `A heading is a few words, at most ${SLOT_SHAPE.headingWords}.`);
    let previous: Sentence | null = null;
    const out: string[] = [];
    const partStatements = new Set<string>();
    for (const text of texts) {
      const s = sentence(text, part, c);
      for (const key of s.cites) {
        if (c.relations.has(key)) cited.relations.add(key);
        else if (c.statements.has(key)) { cited.statements.add(key); partStatements.add(key); }
        else if (c.watch.has(key)) cited.watch.add(key);
      }
      if (s.statementsOnly) {
        out.push(s.statementsOnly.map((key) => c.notes.find((n) => n.key === key)!.text).join(" "));
        previous = s;
        continue;
      }
      out.push(s.rendered);
      sentenceChecks(s, previous, part, c, add, used, recheck);
      if (leadClaim(s, c) === "dcf") dcfLead = dcfLead ?? s;
      previous = s;
    }
    if (part.kind === "caveat") {
      // A caveat restates a statement: by citing it, or in its exact words.
      const plain = norm(out.join(" "));
      for (const note of c.notes) if (!note.context && plain.includes(norm(note.text))) partStatements.add(note.key);
      if (!partStatements.size) add("caveats", part.where, "A caveat must be one of the statements: write it as [S#] alone, or cite the statement it restates.");
      for (const key of partStatements) caveatStatements.add(key);
    }
    rendered.push({ ...part, keyed: out.join(" ") });
  }

  // Caveats every relation used requires, and the DCF's reliability when the memo makes the DCF the lead.
  const required = new Map<string, string[]>();
  for (const key of new Set([...used, ...cited.relations])) {
    for (const caveat of c.relations.get(key)?.requiredCaveats ?? []) required.set(caveat, [...(required.get(caveat) ?? []), key]);
  }
  for (const [caveat, by] of required) {
    if (!caveatStatements.has(caveat)) {
      add("missing-caveat", "caveats", `Add ${c.ids.name(caveat)} to the caveats: ${by.slice(0, 3).map(c.ids.name).join(", ")}${by.length > 3 ? " and others" : ""} require it.`);
    }
  }
  const reliability = c.e.statements.find((s) => s.kind === "reliability");
  if (reliability && !caveatStatements.has(reliability.key) && (dcfLead || [...cited.statements].some((k) => c.statements.get(k)?.kind === "lead") && c.e.lead === "dcf")) {
    add("lead", dcfLead ? (dcfLead as Sentence).where : "memo", `The memo treats the DCF as the lead method, and the model flags its reliability: add ${c.ids.name(reliability.key)} to the caveats.`);
  }

  const memo = toMemo(rendered, shape);
  const words = countWords(rendered.map((p) => p.keyed).join("\n"));
  if (words < SLOT_SHAPE.minWords || words > SLOT_SHAPE.maxWords) {
    add("length", "memo", `${words} words: write ${SLOT_SHAPE.targetWords[0]} to ${SLOT_SHAPE.targetWords[1]} (counting headline, summary, headings, paragraphs and caveats).`);
  }
  const keyed: KeyedMemo = { evidence: c.digest, ...rebuild(parts, shape) };
  const cites: SlotCites = {
    relations: [...new Set([...cited.relations, ...used])].sort(),
    statements: [...new Set([...cited.statements, ...caveatStatements])].sort(),
    watch: [...cited.watch].sort(),
  };
  return { ok: problems.length === 0, problems: dedupe(problems), keyed, memo, words, cites, evidence: c.digest };
}

function dedupe(problems: SlotProblem[]): SlotProblem[] {
  const seen = new Set<string>();
  return problems.filter((p) => {
    const id = `${p.rule}|${p.where}|${p.sentence ?? ""}|${p.detail}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

type Add = (rule: SlotRule, where: string, detail: string, s?: Sentence) => void;

function sentenceChecks(s: Sentence, previous: Sentence | null, part: Part, c: Context, add: Add, used: Set<string>, recheck: Recheck | null) {
  const at = s.where;
  const plain = s.skeleton.replace(/‹\d+›/g, " FIGURE ").replace(/\s+/g, " ");
  const text = s.rendered;

  if (s.skeleton.includes(UNKNOWN)) return; // already reported as unknown-slot; its text is not reliable

  // Typed figures: a digit outside a slot, unless it is in a name the evidence itself uses.
  for (const word of s.skeleton.replace(/‹\d+›/g, " ").split(/[\s,;:()"“”]+/)) {
    if (!/\d/.test(word)) continue;
    const bare = word.replace(/[.!?'’]+$/, "").replace(/['’]s$/, "");
    if (c.names.has(bare)) continue;
    add(recheck ? "figure-match" : "typed-figure", at, recheck
      ? `"${bare}" is not a fact: an edited figure must be one of the facts, exactly as shown.`
      : `"${bare}" is typed: write every figure as a slot such as {F7}; a figure that is not in the facts cannot be used.`, s);
  }

  numberWords(s, c, add);
  units(s, c, add);
  if (part.kind !== "caveat") pasted(s, c, add);
  comparisons(s, previous, c, add, used);
  medianRange(s, c, add);
  driver(s, c, add, used);
  lead(s, c, add);

  for (const [pattern, rule, why] of PHRASES) {
    const hit = pattern.exec(plain);
    if (hit && (rule !== "question" || recheck)) add(rule, at, `"${hit[0].trim()}": ${why}`, s);
  }
  for (const found of adviceIn(text, c.issuer)) add("advice", at, `${found.split(":")[0]}: describe what the figures show, never what to do with the shares.`, s);

  if (recheck && !recheck.before.has(norm(text))) {
    if (/\?/.test(text) || INDIRECT_QUESTION.test(text)) add("question", at, "The edit adds a question: delete or narrow an unsupported claim instead of asking about it.", s);
  }
}

// ── Banned phrases, disclaimers, "unavailable" sentences ────────────────────

const INDIRECT_QUESTION = /\b(?:it is|it's|it remains|remains|is)\s+(?:unclear|not clear|uncertain|an open question|open)\s+(?:whether|if|how|why)\b|\bthe (?:open |key |real )?question is (?:whether|how|if|why)\b/i;

const PHRASES: [RegExp, SlotRule, string][] = [
  // Signposting and filler.
  [/\bit is (?:worth|important) (?:noting|to note)\b|\bit should be noted\b|^\s*note that\b/i, "banned", "signposting: state the point itself."],
  [/\bin (?:summary|conclusion|short|sum)\b|\bto (?:summari[sz]e|conclude|sum up)\b/i, "banned", "signposting: state the point itself."],
  [/\bthis (?:memo|note|section|analysis|paragraph) (?:will|looks|considers|examines|argues|sets out|covers|turns|shows|explains|focuses)\b/i, "banned", "signposting: state the point itself."],
  [/\bas (?:noted|discussed|mentioned|shown|described|explained) (?:above|earlier|below|before)\b|\b(?:we|let us|let's) (?:now )?(?:turn|look|consider|examine)\b|\bturning (?:now )?to\b|\bthe rest of this (?:memo|note)\b/i, "banned", "signposting: state the point itself."],
  [/\b(?:one|a|the|another) (?:key |open |final |further |last )?question (?:remains|is left|stands)\b/i, "banned", "signposting: ask the question itself, or leave it out."],
  // Disclaimers.
  [/\bnot (?:investment|financial) advice\b|\bnot (?:a|an) (?:recommendation|forecast|prediction|offer|solicitation)\b|\b(?:for )?(?:informational|educational|illustrative) (?:purposes|only)\b|\bdoes not constitute\b|\bpast performance\b|\bdo your own research\b|\bconsult (?:a|an|your) (?:financial )?(?:adviser|advisor|professional)\b|\bconditional scenario\b|\bno (?:guarantee|assurance)\b|\bshould not be relied (?:on|upon)\b/i, "disclaimer", "disclaimers are added by code, never in the memo."],
  [/\bthis (?:memo|note|analysis) (?:is not|does not|cannot|should not)\b|\bI (?:will|would) not (?:invent|speculate|guess)\b|\bwithout (?:inventing|speculating)\b|\bas (?:instructed|required)\b|\bthe facts (?:given|provided|supplied)\b/i, "disclaimer", "say what the figures show, not how the memo was written."],
  // "Unavailable" sentences: what is missing is the caveats' and the site's business, never a sentence of the memo.
  [/\b(?:is|are|was|were|remains?|remain)\s+(?:not\s+)?(?:unavailable|not available|missing|absent|not (?:supplied|provided|given|disclosed|reported|computed|calculated))\b|\bunavailable\b/i, "unavailable", "leave out what the facts do not give; never write that a figure is unavailable."],
  [/\bno\s+(?:[\w/'’-]+\s+){0,4}?(?:is|are|was|were)\s+(?:supplied|provided|given|available|disclosed|reported|computed)\b|\bno\s+(?:[\w/'’-]+\s+){0,3}?(?:result|figure|value|data)\s+(?:exists|is available|is given|was given)\b/i, "unavailable", "leave out what the facts do not give; never write that a figure is missing."],
  [/\bthe (?:facts|data|model|evidence) (?:do|does) not (?:give|include|show|provide|contain|report|say|explain|tell|disclose)\b|\bnot (?:in|among) the facts\b|\bn\/a\b|\b(?:cannot|can't|could not) be (?:determined|assessed|computed|calculated|estimated|measured|tested)\b/i, "unavailable", "leave out what the facts do not give; never write that something cannot be known."],
];

// ── Number words ────────────────────────────────────────────────────────────

const NUMBER = "zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|dozen";
const NUMBERS = `(?:${NUMBER})(?:[- ](?:${NUMBER}))*`;
const NUMBER_PATTERNS: RegExp[] = [
  // A number in words with a unit: "twenty percent", "five years", "three times", "ten points".
  new RegExp(`\\b(${NUMBERS})[- ](?:percent|per cent|percentage points?|points?|basis points|bps|times|fold|x|years?|months?|days|dollars|cents|billion|million|trillion)\\b`, "gi"),
  // Fractions and multiples.
  /\b(half|halves|halved|halve|halving|twice|double[sd]?|doubling|triple[sd]?|tripling|treble[sd]?|quadruple[sd]?)\b/gi,
  /\b((?:a|one|two)[- ]thirds?|(?:a|one|three)[- ]quarters?|two[- ]fifths?|three[- ]fifths?|(?:a|one)[- ]fifth|(?:a|one)[- ]tenth|\w+-fold)\b/gi,
  // A count of things: "three peers", "two of the four deals".
  new RegExp(`\\b((?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|dozen|hundred)\\b(?:\\s+of\\s+(?:the|its|their)\\s+(?:${NUMBERS}\\s+)?)?)\\s+(?:[\\w'’-]+\\s+){0,2}?(?:peers?|deals?|methods?|cases?|companies|multiples?|values?|ranges?|years?|quarters?|observations|announcements|transactions|scenarios|estimates|rates|margins|figures)\\b`, "gi"),
];
const PERIODS = /\b(?:first|second|latter|back|front|earlier|later) half\b|\bhalf[- ]year\b|\btwelve[- ]months?\b|\bdouble[- ](?:count|counting|check|checked)\b|\bat one point\b|\bone point (?:on|in|along|of) (?:a|an|the)\b/gi;
const WORD_VALUES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** "five-year forecast" → the atoms worth five years ({dcf.horizon}); "eight deals" → the counts worth eight. */
function slotFor(words: string, c: Context): string {
  const parts = words.toLowerCase().split(/[^a-z]+/).filter((w) => w in WORD_VALUES);
  if (!parts.length) return "";
  const n = parts.reduce((sum, w) => sum + WORD_VALUES[w]!, 0);
  const unit = /\byears?\b|-year\b/i.test(words) ? "years" : "count";
  const found = c.e.atoms.filter((a): a is NumberAtom => a.unit === unit && "value" in a && a.value === n).slice(0, 3);
  return found.length ? ` ${found.map((a) => `{${c.ids.name(a.key)}} is ${a.phrase}`).join("; ")}.` : "";
}
/** The WACC test's fixed step, which the evidence itself names: "one percentage point", "one point", "a one-point move". */
const WACC_STEP = /\b(?:one|a)[- ](?:percentage[- ])?points?\b/gi;

function numberWords(s: Sentence, c: Context, add: Add) {
  let text = s.skeleton.replace(/‹\d+›/g, " FIGURE ").replace(PERIODS, " ");
  for (const phrase of c.numberPhrases) text = text.split(new RegExp(`\\b${phrase}\\b`, "i")).join(" ");
  if (WACC_WORDS.test(text) || s.slots.some((key) => /wacc/i.test(key))) text = text.replace(WACC_STEP, " ");
  // Words the sentence may use because the evidence it slots or cites uses them.
  const allowed = new Set<string>();
  const take = (t: string | undefined) => { for (const w of (t ?? "").toLowerCase().split(/[^a-z]+/)) if (w) allowed.add(w); };
  for (const key of s.slots) { const a = c.atoms.get(key); take(a?.phrase); take(a?.label); }
  for (const key of [...s.cites, ...inferredRelations(s, c)]) {
    take(c.relations.get(key)?.text);
    take(c.statements.get(key)?.text);
    take(c.watch.get(key)?.text);
  }
  for (const pattern of NUMBER_PATTERNS) {
    for (const hit of text.matchAll(pattern)) {
      const words = hit[0].toLowerCase().split(/[^a-z]+/).filter((w) => new RegExp(`^(?:${NUMBER}|half|halves|halved|halve|halving|twice|doubles?|doubled|doubling|triples?|tripled|tripling|trebles?|quadruples?|thirds?|quarters?|fifths?|tenth)$`).test(w) || /fold$/.test(w));
      if (!words.length || words.every((w) => allowed.has(w))) continue;
      add("number-word", s.where, `"${hit[0].trim()}" states a figure in words: use the fact's slot, cite the relation whose wording you use, or drop it.${slotFor(hit[0], c)}`, s);
    }
  }
}

/** Relations every atom of which the sentence slots: the comparisons it states figure for figure. */
function inferredRelations(s: Sentence, c: Context): string[] {
  const slotted = new Set(s.slots);
  return c.e.relations.filter((r) => r.atoms.length > 0 && r.atoms.every((key) => slotted.has(key))).map((r) => r.key);
}

// ── Units and signs beside a figure ─────────────────────────────────────────

function units(s: Sentence, c: Context, add: Add) {
  const sk = s.skeleton;
  for (const hit of sk.matchAll(/‹(\d+)›/g)) {
    const atom = c.atoms.get(s.slots[Number(hit[1])]!);
    if (!atom) continue;
    const before = sk.slice(Math.max(0, hit.index! - 12), hit.index!);
    const after = sk.slice(hit.index! + hit[0].length, hit.index! + hit[0].length + 24);
    const name = c.ids.name(atom.key);
    const problem = (what: string) => add("unit", s.where, `{${name}} is "${atom.text}" and ${what}`, s);
    if (/[$€£]\s*$|\b(?:USD|US\$)\s*$/.test(before) && atom.text.includes("$")) problem("carries its own currency sign: write {" + name + "} alone.");
    else if (/(?:^|[\s(])[-−]$/.test(before) && atom.unit !== "date") problem("carries its own sign: write it without a minus.");
    if (/^[A-Za-z0-9%$]/.test(after)) problem("runs into the next word: put a space after it, and no unit.");
    else if (atom.text.endsWith("%") && /^\s*(?:%|percent\b|per cent\b|pct\b|percentage points?\b|pp\b|points?\b)/i.test(after)) problem("already says percent.");
    else if (/(?:million|billion)$/.test(atom.text) && /^\s*(?:million|billion|mn|bn)\b/i.test(after)) problem("already gives its unit.");
    else if (/x$/.test(atom.text) && /^\s*(?:x\b|times\b|×)/i.test(after)) problem("is already a multiple.");
    else if (atom.unit === "years" && /^\s*years?\b/i.test(after)) problem("already says years.");
    else if (atom.text.includes("$") && /^\s*(?:dollars|usd)\b/i.test(after)) problem("already says dollars.");
    else if (atom.unit === "count" && /^\s*%/.test(after)) problem("is a count, not a percentage.");
    if (/^\s*‹\d+›/.test(after)) problem("runs into the next figure: put words between them.");
  }
}

// ── Notes pasted into the body ──────────────────────────────────────────────

const norm = (text: string) => text.toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9$%.]+/g, " ").replace(/\s+/g, " ").trim();
const noteSentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z])/).map(norm).filter(Boolean);

function pasted(s: Sentence, c: Context, add: Add) {
  const body = norm(s.rendered);
  const bodyWords = countWords(body);
  for (const note of c.notes) {
    for (const piece of noteSentences(note.text)) {
      const at = body.indexOf(piece.replace(/\.$/, ""));
      if (countWords(piece) < 8 || at < 0) continue;
      // A sentence may open with a note's words and add to them; a note glued on after other words is pasted.
      if (note.context) add("pasted-note", s.where, "This repeats a context note, which is for the reviewer: say what matters in your own words, with slots.", s);
      else if (at > 0 && bodyWords > countWords(piece)) add("pasted-note", s.where, `A whole note (${c.ids.name(note.key)}) is pasted inside this sentence: give it its own sentence in your words, or put it among the caveats as [${c.ids.name(note.key)}].`, s);
      else continue;
      return;
    }
  }
}

// ── Comparisons ─────────────────────────────────────────────────────────────

type Dir = "above" | "below" | "inside" | "outside" | "level" | "near" | "far";
type Size = "close" | "wide" | null;

interface Phrase { dir: Dir; start: number; end: number; size: Size; negated: boolean; quant: "all" | "all-but-one" | null; text: string }

const DIRECTIONS: [RegExp, Dir][] = [
  // "close to" a figure; "does not come close to supplying" compares nothing.
  [/\bin line with\b|\bclose to\b(?!\s+\w+ing\b)|\bnear(?: to)?(?= ‹| the\b| its\b)/gi, "near"],
  [/\blevel with\b|\bon par with\b|\bthe same as\b|\bequal to\b|\bequals\b|\bequalled\b|\bmatch(?:es|ed|ing)?\b|\bunchanged from\b/gi, "level"],
  [/\bfar from\b|\ba long way from\b|\bwell away from\b/gi, "far"],
  [/\b(?:higher|greater|larger|bigger|faster|richer) than\b|\bmore than(?= ‹| the (?:share )?price\b| it\b| that\b)|\bexceed(?:s|ed|ing)?\b|\bahead of\b|\b(?:a )?premium to\b|\boutpac(?:e|es|ed|ing)\b|\boutstrip(?:s|ped|ping)?\b|\babove\b|\bover(?= ‹)/gi, "above"],
  [/\b(?:lower|smaller|slower|cheaper) than\b|\bless than(?= ‹| the (?:share )?price\b| it\b| that\b)|\bshort of\b|\b(?:a )?discount to\b|\bbeneath\b|\bbelow\b|\bunder(?= ‹| the (?:share )?price\b)|\b(?:trail|lag)(?:s|ed|ged|ing|ging)?(?= ‹| the\b)/gi, "below"],
  [/\binside\b|\bwithin\b|\bcontain(?:s|ed|ing)?\b|\b(?:is|are|sits?|lies|lie|falls?|trades?)(?: \w+)? between\b/gi, "inside"],
  [/\boutside\b/gi, "outside"],
  [/\bhigher(?=[.,;:]|$)/gi, "above"],
  [/\blower(?=[.,;:]|$)/gi, "below"],
];
const CLOSE_WORDS = /\b(?:just|slightly|marginally|fractionally|barely|narrowly|a little|a touch)\b/i;
const WIDE_WORDS = /\b(?:well|far|much|substantially|significantly|considerably|sharply|comfortably|way|vastly|greatly|materially|massively|dramatically)\b/i;
const MODIFIERS = /(?:\b(?:just|slightly|marginally|fractionally|barely|narrowly|a little|a touch|well|far|much|substantially|significantly|considerably|sharply|comfortably|way|vastly|greatly|materially|massively|dramatically|clearly|still|also|even|only|now|already|both|all|each|not|no longer|never)\s+){1,4}$/i;
const PRICE = /\b(?:the\s+)?(?:share\s+|stock\s+)?(?:price|quote)\b(?!\s*(?:per share|a sponsor|target)|-)/gi;
const BOUNDARY = /;|:|—|–(?! ?‹)|,\s+(?:while|but|whereas|and|so|which|though|although|yet)\b|\b(?:while|but|whereas)\b|,\s+(?=the\s|it\s)/gi;
/** Negation of a comparison outside its own modifiers: "no tested input gets near", "does not come near". */
const SUBJECT_NEGATION = /(?:^|[\s,])(?:no(?!\s+longer)|none|neither|nothing)\b/i;
const VERB_NEGATION = /\b(?:not|never|cannot)\b|n't\b/i;

function phrases(skeleton: string): Phrase[] {
  const found: Phrase[] = [];
  for (const [pattern, dir] of DIRECTIONS) {
    for (const hit of skeleton.matchAll(pattern)) {
      const start = hit.index!;
      const before = skeleton.slice(Math.max(0, start - 60), start);
      if ((dir === "above" || dir === "below") && /^(?:higher|lower)$/i.test(hit[0]) && /\bpoints?\s*$/i.test(before)) continue;
      // "The near match suggests": a noun, not a claim that two figures match.
      if (/^match$/i.test(hit[0]) && /\b(?:the|a|an|near|close|exact|this|that)\s+$/i.test(before)) continue;
      // "Trades at a premium to" compares; "applies a premium to the price" describes a method.
      if (/premium to|discount to/i.test(hit[0]) && !/\bat\s+(?:[\w‹›%-]+\s+){0,3}$/i.test(before + (/^a /i.test(hit[0]) ? "a " : ""))) continue;
      const mods = MODIFIERS.exec(before)?.[0] ?? "";
      const size: Size = CLOSE_WORDS.test(mods) ? "close" : WIDE_WORDS.test(mods) ? "wide" : null;
      const after = skeleton.slice(start + hit[0].length, start + hit[0].length + 40);
      const quant = /^\s*all but one\b/i.test(after) ? "all-but-one" : /^\s*(?:all|every|each|both|either)\b/i.test(after) ? "all" : null;
      found.push({ dir, start, end: start + hit[0].length, size, negated: /\b(?:not|no longer|never)\b/i.test(mods), quant, text: (mods + hit[0]).trim() });
    }
  }
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  return found.filter((p, i) => !found.slice(0, i).some((q) => p.start < q.end && q.start < p.end));
}

interface Anchor { key: string | null; slots: string[]; text: string; pronoun: boolean }

/** The clause around a phrase: from the last boundary before it to the first boundary (or next phrase) after it. */
function clause(skeleton: string, p: Phrase, next: Phrase | undefined, all: readonly Phrase[] = []): { left: string; right: string; leftStart: number } {
  let leftStart = 0;
  for (const hit of skeleton.slice(0, p.start).matchAll(BOUNDARY)) leftStart = hit.index! + hit[0].length;
  // "The price is inside ‹0› to ‹1› and below ‹2›": a second phrase shares the first one's subject.
  const shared = all.find((q) => q.start >= leftStart && q.start < p.start);
  const rest = skeleton.slice(p.end, next ? next.start : skeleton.length);
  const stop = rest.search(new RegExp(BOUNDARY.source, "i"));
  return { left: skeleton.slice(leftStart, shared ? shared.start : p.start), right: stop >= 0 ? rest.slice(0, stop) : rest, leftStart };
}

const slotIndices = (text: string) => [...text.matchAll(/‹(\d+)›/g)].map((m) => Number(m[1]));
/** A question, direct or after "whether", asserts no comparison. */
const asks = (s: Sentence) => /\?\s*$/.test(s.skeleton.trim());
/** "For the price to work, growth must run above the model's path": the price there is not a side of the comparison. */
const PURPOSE = /\bfor (?:the )?(?:share )?(?:price|quote) to \w+\b/gi;

function comparisons(s: Sentence, previous: Sentence | null, c: Context, add: Add, used: Set<string>) {
  if (asks(s)) return;
  const all = phrases(s.skeleton);
  const hypothetical = /\b(?:would|if|were|could|should)\b/i.test(s.skeleton);
  for (const [i, p] of all.entries()) {
    const { left: raw, right, leftStart } = clause(s.skeleton, p, all[i + 1], all);
    if (/\bwhether\b/i.test(raw)) continue; // "check whether growth exceeds ‹0›" asks; it does not claim
    const left = raw.replace(PURPOSE, (m) => " ".repeat(m.length));
    // "Methods support the price" is read below; here, direction words.
    let L = leftAnchor(left, s, previous, c, s.skeleton.slice(0, leftStart));
    let R = rightAnchors(right, s, previous, c, L, left);
    if (R.length === 1 && R[0]!.key === null && /^\s*(?:it|that|this|them)\b/i.test(right)) {
      // "Peers give ‹0› from a median of ‹1›, well above it": the figure on the left that has a relation with "it".
      for (const n of slotIndices(left).reverse()) {
        const key = s.slots[n]!;
        if (key === L.key) continue;
        const partner = pronounPartner(key, s, previous, c);
        if (partner) { L = { key, slots: [], text: left, pronoun: false }; R = [{ key: partner, slots: [], text: right, pronoun: true }]; break; }
      }
    }
    if (hypothetical && !L.key && !L.slots.length) continue; // a threshold for a figure not yet reported
    // Negation outside the phrase's own modifiers: a negative subject, or a negated verb just before the phrase.
    const afterAnchor = L.key && !L.pronoun ? left.slice(Math.max(left.lastIndexOf("›"), lastPriceEnd(left))) : left;
    const negated = p.negated || SUBJECT_NEGATION.test(afterAnchor) || VERB_NEGATION.test(left.split(/\s+/).slice(-5).join(" "));
    judge(s, { ...p, negated }, L, R, left, right, c, add, used);
  }
  methodSupport(s, c, add, used);
}

function lastPriceEnd(text: string): number {
  const hit = [...text.matchAll(PRICE)].pop();
  return hit ? hit.index! + hit[0].length : 0;
}

/** The figure a pronoun stands for: the one just named, in this sentence or the last, that has a relation with `key`. */
function pronounPartner(key: string, s: Sentence, previous: Sentence | null, c: Context): string | null {
  const named = [...s.slots].reverse().concat(previous ? [...previous.slots].reverse() : []);
  if (PRICE.test(s.skeleton) || (previous && PRICE.test(previous.skeleton))) named.push("market.price");
  PRICE.lastIndex = 0;
  return named.find((other) => other !== key && relationsBetween(key, other, c).length > 0) ?? null;
}

function leftAnchor(left: string, s: Sentence, previous: Sentence | null, c: Context, prefix = ""): Anchor {
  const slots = slotIndices(left);
  const price = [...left.matchAll(PRICE)].pop();
  const lastSlot = [...left.matchAll(/‹(\d+)›/g)].pop();
  // The anchor nearest the phrase wins: "the yearly revenue growth the share price implies, ‹0›, is above".
  if (lastSlot && (!price || lastSlot.index! > price.index!)) return { key: s.slots[Number(lastSlot[1])]!, slots: [], text: left, pronoun: false };
  if (price) return { key: "market.price", slots: [], text: left, pronoun: false };
  // "‹0›, which is still below the price": the clause began at "which", so look before it.
  if (/\bwhich\s*$/i.test(prefix) || /^\s*(?:,\s*)?which\b/i.test(left) || /,\s*which\s+(?:is|are|sits?|lies)\b/i.test(left)) {
    const before = /\bwhich\s*$/i.test(prefix) ? prefix : prefix + left.slice(0, Math.max(0, left.search(/\bwhich\b/i)));
    const near = [...before.matchAll(/‹(\d+)›/g)].pop();
    if (near) return { key: s.slots[Number(near[1])]!, slots: [], text: left, pronoun: true };
  }
  if (/^\s*(?:both|they|these|those)\b/i.test(left) && previous && previous.slots.length >= 2) {
    return { key: null, slots: previous.slots.slice(-2), text: left, pronoun: true };
  }
  if (/^\s*(?:it|this|that)\b/i.test(left) && previous) {
    // The previous sentence's subject, or the figure it ended on.
    const prior = phrases(previous.skeleton);
    const subject = prior[0] ? leftAnchor(clause(previous.skeleton, prior[0], prior[1], prior).left, previous, null, c) : null;
    if (subject?.key) return { ...subject, pronoun: true, text: left };
    const last = previous.slots[previous.slots.length - 1];
    if (last) return { key: last, slots: [], text: left, pronoun: true };
  }
  return { key: null, slots: slots.map((n) => s.slots[n]!), text: left, pronoun: false };
}

function rightAnchors(right: string, s: Sentence, previous: Sentence | null, c: Context, L: Anchor, left = ""): Anchor[] {
  const anchor = (key: string, pronoun = false): Anchor => ({ key, slots: [], text: right, pronoun });
  // The figure right after the phrase is its other side: "close to the share price, with a range of ‹1› to ‹2›" compares
  // with the price only. A list or range ("above ‹0› and ‹1›", "inside ‹0› to ‹1›") keeps every figure.
  if (/^\s*(?:the\s+)?(?:share\s+|stock\s+)?(?:price|quote)\b(?!\s*(?:per share|a sponsor|target)|-)/i.test(right)) return [anchor("market.price")];
  const first = /^\s*‹(\d+)›/.exec(right);
  if (first && !/^\s*‹\d+›\s*(?:,\s*)?(?:and|or|to|–|-)\s*‹/.test(right)) return [anchor(s.slots[Number(first[1])]!)];
  const out: Anchor[] = slotIndices(right).map((n) => anchor(s.slots[n]!));
  const price = PRICE.test(right);
  PRICE.lastIndex = 0;
  if (price && !out.some((a) => a.key === "market.price")) out.unshift(anchor("market.price"));
  if (out.length) return out;
  if (/^\s*(?:both|them|either|the two|these|those)\b/i.test(right) && previous && previous.slots.length >= 2) {
    return previous.slots.slice(-2).map((key) => anchor(key, true));
  }
  if (/^\s*(?:that|this|the|its)\s+range\b/i.test(right)) {
    // "inside that range": the last pair of figures named as a range, in this sentence or the last.
    const pair = [...left.matchAll(/‹(\d+)›\s*(?:to|and|–|-)\s*‹(\d+)›/g)].pop();
    if (pair) return [anchor(s.slots[Number(pair[1])]!, true), anchor(s.slots[Number(pair[2])]!, true)];
    const prior = previous ? [...previous.skeleton.matchAll(/‹(\d+)›\s*(?:to|and|–|-)\s*‹(\d+)›/g)].pop() : null;
    if (prior && previous) return [anchor(previous.slots[Number(prior[1])]!, true), anchor(previous.slots[Number(prior[2])]!, true)];
    // "The downside case is ‹0› and the upside case is ‹1›. The quote is inside the range."
    const two = previous?.slots.slice(-2) ?? [];
    if (two.length === 2 && c.atoms.get(two[0]!)?.unit === c.atoms.get(two[1]!)?.unit) return two.map((key) => anchor(key, true));
  }
  if (/^\s*(?:it|that|this|them)\b/i.test(right) && L.key) {
    // The figure just named that has a relation with the other side.
    const partner = pronounPartner(L.key, s, previous, c);
    if (partner) return [anchor(partner, true)];
  }
  return [{ key: null, slots: [], text: right, pronoun: false }];
}

function relationsBetween(a: string, b: string, c: Context): Relation[] {
  return c.e.relations.filter((r) => (r.kind === "compare" || r.kind === "range") &&
    ((r.subject === a && r.reference.includes(b)) || (r.subject === b && r.reference.includes(a))));
}

const invert = (dir: string) => (dir === "above" ? "below" : dir === "below" ? "above" : dir);

/** What the relation says of `x` against `y`, when it relates them. */
function oriented(r: Relation, x: string, y: string): string | null {
  if (r.subject === x && r.reference.includes(y)) return r.direction;
  if (r.subject === y && r.reference.includes(x)) return invert(r.direction);
  return null;
}

type Verdict = "ok" | "reversed" | "wrong" | "size";

function agrees(p: Phrase, dir: string, size: Relation["size"]): Verdict {
  const base: Verdict = (() => {
    switch (p.dir) {
      case "above": return dir === "above" ? "ok" : dir === "below" ? "reversed" : "wrong";
      case "below": return dir === "below" ? "ok" : dir === "above" ? "reversed" : "wrong";
      case "inside": return dir === "inside" ? "ok" : "wrong";
      case "outside": return dir === "above" || dir === "below" ? "ok" : "wrong";
      case "level": return dir === "level" ? "ok" : "wrong";
      case "near": return dir === "level" || size === "close" ? "ok" : "wrong";
      case "far": return size === "wide" ? "ok" : "wrong";
    }
  })();
  if (p.negated) {
    if (p.dir === "above" || p.dir === "below") return base === "ok" ? "reversed" : "ok";
    return base === "ok" ? "wrong" : "ok";
  }
  if (base !== "ok") return base;
  if (p.size === "close" && size !== "close" && dir !== "level") return "size";
  if (p.size === "wide" && size !== "wide") return "size";
  return "ok";
}

/** A group relation read as the phrase reads it: its side, and a size word only when every member counted has that size. */
function groupAgrees(g: Relation, p: Phrase, side: string, c: Context): boolean {
  if (agrees({ ...p, size: null }, side, null) !== "ok") return false;
  if (!p.size) return true;
  const members = g.group!.members.filter((k) => !g.group!.exceptions.includes(k)).map((k) => c.relations.get(k));
  return members.every((m) => m && (p.size === "wide" ? m.size === "wide" : m.size === "close"));
}

function describe(r: Relation, c: Context): string {
  const subject = c.atoms.get(r.subject);
  const refs = r.reference.map((k) => c.atoms.get(k)?.text ?? k);
  const size = r.size === "close" ? "just " : r.size === "wide" ? "well " : "";
  return `${c.ids.name(r.key)} says ${subject?.phrase ?? r.subject} (${subject?.text ?? "?"}) is ${size}${r.direction}${r.kind === "range" ? " the range" : ""} ${refs.join(" to ")}`;
}

function judge(s: Sentence, p: Phrase, L: Anchor, R: Anchor[], left: string, right: string, c: Context, add: Add, used: Set<string>) {
  const where = s.where;
  const cited = s.cites.map((k) => c.relations.get(k)).filter((r): r is Relation => !!r);
  const fail = (rule: SlotRule, detail: string) => add(rule, where, `"${p.text}": ${detail}`, s);
  // A cited statement that says it in these words, about no other figures: "far larger than any buyout done so far"
  // [S4], "above {F32}" [S2]. Code wrote the statement, so its comparison stands.
  const said = s.cites.map((k) => c.statements.get(k)).find((st) => st && !p.negated &&
    c.notes.find((n) => n.key === st.key)!.text.toLowerCase().includes(p.text.toLowerCase()) && s.slots.every((k) => st.atoms.includes(k)));
  if (said) return;

  // A group claim ("above every DCF case", "below all but one"): a cited or fully slotted group relation.
  const quantified = p.quant ?? (/^\s*(?:all but one of|all|every|each)\b/i.test(left) ? (/all but one/i.test(left) ? "all-but-one" : "all") : null);
  const groups = [...cited, ...inferredRelations(s, c).map((k) => c.relations.get(k)!)].filter((r) => r.kind === "group");
  if (quantified && !R.some((a) => a.key && a.key !== "market.price" && c.atoms.get(a.key)?.unit === c.atoms.get(L.key ?? "")?.unit)) {
    const subject = L.key ?? R.find((a) => a.key === "market.price")?.key ?? null;
    const fits = groups.filter((g) => !subject || g.subject === subject);
    if (!fits.length) return fail("unsupported-comparison", "a claim about every, all or both needs the group relation (R#) that counts them, or each figure by its slot.");
    for (const g of fits) {
      const side = subject && L.key === null && R.some((a) => a.key === g.subject) ? invert(g.group!.side) : g.group!.side;
      if (agrees({ ...p, size: null }, side, null) === "ok" && g.direction === quantified) {
        used.add(g.key);
        if (!groupAgrees(g, p, side, c)) {
          return fail("unsupported-comparison", `${c.ids.name(g.key)} counts the members, and not every one is ${p.size === "wide" ? "wide" : "close"}: drop the size word.`);
        }
        return;
      }
    }
    const g = fits[0]!;
    return fail(agrees({ ...p, size: null }, invert(g.group!.side), null) === "ok" ? "reversed" : "unsupported-comparison",
      `${c.ids.name(g.key)} says ${c.atoms.get(g.subject)?.phrase ?? g.subject} is ${g.group!.side} ${g.direction === "all" ? "all" : "all but one"} of them.`);
  }

  // "The price lies between ‹0› and ‹1›": inside two figures it sits above one and below the other, whether or not a
  // range relation pairs them; outside them it sits on one side of both.
  const ends = R.filter((a) => a.key).map((a) => a.key!);
  if (L.key && (p.dir === "inside" || p.dir === "outside") && ends.length === 2 && !p.negated) {
    const sides = ends.map((y) => relationsBetween(L.key!, y, c).filter((r) => r.kind === "compare").map((r) => ({ r, dir: oriented(r, L.key!, y) })));
    if (sides.every((found) => found.length === 1)) {
      const [a, b] = sides.map((found) => found[0]!);
      const inside = (a!.dir === "above" && b!.dir === "below") || (a!.dir === "below" && b!.dir === "above") || a!.dir === "level" || b!.dir === "level";
      if (inside === (p.dir === "inside")) { used.add(a!.r.key); used.add(b!.r.key); return; }
      return fail("unsupported-comparison", `${describe(a!.r, c)}, and ${describe(b!.r, c).replace(/^\S+ says /, "")}: the figure is not ${p.dir} them.`);
    }
  }

  const lefts = L.key ? [L.key] : L.slots.length ? L.slots : [null];
  const rights = R.map((a) => a.key);
  const pairs: [string | null, string | null][] = [];
  // Neither side found ("peers sit well above the DCF"): one pair of unknowns, which must cite its relation.
  for (const x of lefts) for (const y of rights) if (x !== y || x === null) pairs.push([x, y]);
  if (!pairs.length) return;
  for (const [x, y] of pairs) {
    if (x && y) {
      const ax = c.atoms.get(x)!;
      const ay = c.atoms.get(y)!;
      if (!ax || !ay || ax.unit !== ay.unit || ax.unit === "date" || ax.unit === "count") continue;
      if (c.bad.has(x) || c.bad.has(y)) {
        const b = c.bad.has(x) ? ax : ay;
        fail("nonpositive-value", `{${c.ids.name(b.key)}} (${b.text}) is a value per share at or below zero: no comparison with it means anything. Leave it out.`);
        continue;
      }
      const found = relationsBetween(x, y, c);
      if (!found.length) {
        const refused = c.e.refused.find((r) => r.atoms.includes(x) && r.atoms.includes(y));
        if (refused || ax.basis !== ay.basis) {
          fail("across-bases", `{${c.ids.name(x)}} is on the ${ax.basis} basis and {${c.ids.name(y)}} on the ${ay.basis} basis${refused ? ` (${refused.reason})` : ""}: they are not compared.`);
        } else {
          fail("unsupported-comparison", `no computed relation compares {${c.ids.name(x)}} (${ax.phrase}) with {${c.ids.name(y)}} (${ay.phrase}): compare only figures a relation relates, or leave the comparison out.`);
        }
        continue;
      }
      const verdicts = found.map((r) => ({ r, v: agrees(p, oriented(r, x, y)!, r.size) }));
      const ok = verdicts.find((v) => v.v === "ok");
      if (ok) { used.add(ok.r.key); continue; }
      const first = verdicts[0]!;
      fail(first.v === "reversed" ? "reversed" : "unsupported-comparison", first.v === "size"
        ? `${describe(first.r, c)}: the size word does not match it.`
        : `${describe(first.r, c)}.`);
      continue;
    }
    // One side only: the other is a noun phrase, a pronoun the sentence does not resolve, or nothing.
    const known = x ?? y;
    const otherText = x ? right : left;
    if (!known) {
      if (!cited.length) {
        // Neither side is a figure or the price: nothing to check against, unless the words claim a comparison.
        if (/\b(?:DCF|value|values|multiple|multiples|range|median|case|cases|margin|growth|peers?|deals?|sponsor|buyout)\b/i.test(left + right)) {
          fail("unsupported-comparison", "name both figures by their slots, or cite the relation (R#) this comparison rests on, or the statement (S#) that says it in these words.");
        }
        continue;
      }
      const match = cited.find((r) => (r.kind === "group" ? groupAgrees(r, p, r.group!.side, c) : agrees(p, r.direction, r.size) === "ok"));
      if (match) used.add(match.key);
      else fail("unsupported-comparison", `the cited ${cited.map((r) => c.ids.name(r.key)).join(", ")} ${cited.length > 1 ? "do" : "does"} not say this: name both figures by their slots, or cite the relation that does.`);
      continue;
    }
    const knownAtom = c.atoms.get(known);
    if (!knownAtom || knownAtom.unit === "date" || knownAtom.unit === "count") continue;
    if (c.bad.has(known)) {
      fail("nonpositive-value", `{${c.ids.name(known)}} (${knownAtom.text}) is a value per share at or below zero: no comparison with it means anything. Leave it out.`);
      continue;
    }
    const pool = (cited.length ? cited : c.e.relations).filter((r) => (r.kind === "compare" || r.kind === "range") && (r.subject === known || r.reference.includes(known)));
    const others = (r: Relation) => (r.subject === known ? r.reference : [r.subject]);
    const narrowed = resolveNoun(otherText, pool, others, c);
    // The claim reads other-dir-known when the known side is on the right.
    const sayOf = (r: Relation) => { const other = others(r)[0]!; return x ? oriented(r, known, other) : oriented(r, other, known); };
    const verdicts = narrowed.map((r) => ({ r, v: agrees(p, sayOf(r)!, r.size) }));
    if (!verdicts.length) {
      fail("unsupported-comparison", `no computed relation compares {${c.ids.name(known)}} (${knownAtom.phrase}) this way: name both figures by their slots, or cite the relation.`);
      continue;
    }
    if (verdicts.every((v) => v.v === "ok")) { for (const v of verdicts) used.add(v.r.key); continue; }
    if (verdicts.every((v) => v.v !== "ok")) {
      const first = verdicts[0]!;
      fail(first.v === "reversed" && verdicts.every((v) => v.v === "reversed") ? "reversed" : "unsupported-comparison", `${describe(first.r, c)}.`);
      continue;
    }
    fail("unsupported-comparison", `{${c.ids.name(known)}} is compared with something the sentence does not name, and its relations point different ways: name the other figure by its slot, or cite the relation.`);
  }
}

// ── Naming a figure by a noun phrase ────────────────────────────────────────

const STOP = new Set("the a an of on at to in its it is are and or for with by from as that this these those than per share value values figure".split(" "));
const DISCRIMINATING = new Set(["ebit", "ebitda", "revenue", "pe", "downside", "upside", "base", "first", "final", "average", "lower", "upper", "higher", "median", "quartile", "deal", "peer", "sponsor", "buyout", "wacc", "implied", "margin", "growth", "terminal", "premium", "offer", "ltm", "dcf", "cash", "flow", "income", "exit", "price"]);

function tokens(text: string): string[] {
  return text.toLowerCase()
    .replace(/p\s*\/\s*e\b/g, " pe ").replace(/ev\s*\/\s*/g, " ")
    .replace(/last twelve months|trailing twelve months/g, " ltm ")
    .replace(/[^a-z]+/g, " ").split(" ").filter((w) => w && !STOP.has(w))
    .map((w) => (w.endsWith("s") && w.length > 3 && !/ss$/.test(w) ? w.slice(0, -1) : w))
    .map((w) => (w === "deals" ? "deal" : w === "peers" ? "peer" : w === "case" ? "" : w))
    .filter(Boolean);
}

/** The relations whose other figure the words name best; all of them when the words name none. */
function resolveNoun(text: string, pool: Relation[], others: (r: Relation) => string[], c: Context): Relation[] {
  const words = new Set(tokens(text.replace(/‹\d+›/g, " ")));
  const asked = [...words].filter((w) => DISCRIMINATING.has(w));
  if (!asked.length) return pool;
  const scored = pool.map((r) => {
    const atom = c.atoms.get(others(r)[0]!);
    const have = new Set(tokens(`${atom?.phrase ?? ""} ${atom?.label ?? ""}`));
    const missing = asked.filter((w) => !have.has(w)).length;
    const extra = [...have].filter((w) => DISCRIMINATING.has(w) && !words.has(w)).length;
    return { r, missing, extra };
  }).filter((x) => x.missing === 0);
  if (!scored.length) return pool;
  const best = Math.min(...scored.map((x) => x.extra));
  return scored.filter((x) => x.extra === best).map((x) => x.r);
}

// ── "Peer multiples support the price": a comparison of methods with the price ──

const METHOD = /\b(?:peer|peers|peers'|multiples?|comparables|comps|deals?|deal values|precedents?|control prices|takeover prices|buyout|sponsor prices?|the DCF|cash flows|revenue multiples|earnings multiples)\b/i;
const SUPPORT = /\b(do|does|did)?\s*(not\s+|n't\s+|(?:add|adds|give|gives|offer|offers|lend|lends|provide|provides)\s+(?:little|no|scant|limited)\s+)?(?:support|supports|supported|back|backs|underpin|underpins|justify|justifies|rescue|rescues)\s+(?:(?:for|to)\s+)?(?:the\s+)?(?:share\s+)?(?:price|quote|valuation)\b/i;

function methodSupport(s: Sentence, c: Context, add: Add, used: Set<string>) {
  const hit = SUPPORT.exec(s.skeleton);
  if (!hit || /\b(?:would|could|might|can|will)\b/i.test(s.skeleton.slice(0, hit.index))) return;
  const subject = s.skeleton.slice(0, hit.index);
  if (!METHOD.test(subject)) return;
  const negated = !!hit[2] || /\b(?:no|nor|neither)\b/i.test(subject);
  const want = negated ? ["above"] : ["below", "inside"]; // the price against the method's values
  const pool = [...s.cites.map((k) => c.relations.get(k)), ...inferredRelations(s, c).map((k) => c.relations.get(k))]
    .filter((r): r is Relation => !!r && r.subject === "market.price");
  const sides = pool.map((r) => ({ r, side: r.kind === "group" ? r.group!.side : r.direction }));
  const ok = sides.find((x) => want.includes(x.side));
  if (ok) { used.add(ok.r.key); return; }
  add(pool.length ? "reversed" : "unsupported-comparison", s.where, pool.length
    ? `"${hit[0].trim()}": ${describe(pool[0]!, c)}.`
    : `"${hit[0].trim()}" compares methods with the price: cite the relation (R#) that shows where the price sits against them.`, s);
}

// ── A median described as giving a range ────────────────────────────────────

function medianRange(s: Sentence, c: Context, add: Add) {
  const sk = s.skeleton;
  const quartileEnd = (n: number) => /\.(?:low|high)$/.test(s.slots[n] ?? "") || /quartile/i.test(c.atoms.get(s.slots[n] ?? "")?.phrase ?? "");
  for (const hit of sk.matchAll(/\bmedian\b/gi)) {
    const after = sk.slice(hit.index!, hit.index! + 140);
    const upTo = (pattern: RegExp) => { const m = pattern.exec(after); return m ? after.slice(0, m.index) : null; };
    const toRange = upTo(/\brange\b/i);
    const pair = /‹(\d+)›\s*(?:to|and|–|-)\s*‹(\d+)›/.exec(after);
    const toPair = pair && quartileEnd(Number(pair[1])) && quartileEnd(Number(pair[2])) ? after.slice(0, pair.index) : null;
    const multiple = (text: string) => /p \/ e|ebitda|ebit\b|revenue|premium/i.exec(text)?.[0].toLowerCase() ?? null;
    for (const lead of [toRange, toPair]) {
      if (lead === null || /quartile|[;.]/i.test(lead)) continue;
      // "The median EV / EBITDA gives ‹0›, and the EV / Revenue range ends at ‹1›": another multiple's range.
      const named = multiple(lead.slice(0, 40));
      const last = [...lead.matchAll(/p \/ e|ebitda|ebit\b|revenue|premium/gi)].pop()?.[0].toLowerCase() ?? null;
      if (named && last && named !== last) continue;
      // "gives ‹0› at the median, with a range of ‹1› to ‹2›": the median gave its one value; the range is the method's.
      if (/^median\b[^‹]{0,12},\s*(?:with|and)\b/i.test(lead) ||
        /\b(?:gives?|giving|yields?|yielding|implies|implying|produces?|points? to|puts?|sets?|means?)\b[^,;]{0,30}‹\d+›[^,;]*,\s*(?:with|and)\b/i.test(lead)) continue;
      const derives = /\b(?:gives?|giving|yields?|yielding|implies|implying|produces?|translates? (?:in)?to|points? to|puts?|sets?|generates?|delivers?|means?|supports?)\b|=/i.test(lead);
      if (derives || countWords(lead) <= 6) {
        add("median-range", s.where, "A median gives one value, not a range: the range comes from the lower and upper quartiles. Say which.", s);
        return;
      }
    }
  }
}

// ── What explains the gap ───────────────────────────────────────────────────

const GAP_NOUN = "(?:gap|difference|distance|shortfall|disconnect|premium(?! to\\b)|discount(?![- ]rate|\\s+to\\b))";
/** The model's own scenarios: "the base case relies on margin recovery" describes an assumption, not the gap. */
const SCENARIO = "(?:base|downside|upside|stress)[- ]case";
const CAUSE_VERB = "(?:explain|explains|explained|explaining|account(?:s|ed|ing)? for|drive|drives|drove|driving|cause|causes|caused|causing|make up|makes up|made up|making up|bridge|bridges|bridged|bridging|narrow|narrows|narrowed|narrowing|widen|widens|widened|widening|reconcile|reconciles|reconciled|(?:close|closes|closed|closing)(?! to\\b))";
const DRIVERS: RegExp[] = [
  // A verb of cause with the gap as its object ("explains most of the difference"), or a pronoun for it right after
  // the verb ("Margins do not close it", "explains why the price..."). "What drives that loss" is about a loss.
  new RegExp(`\\b${CAUSE_VERB}\\s+(?:(?:[^\\s.;,]+\\s+){0,4}?${GAP_NOUN}\\b|(?:it|that|this)(?=\\s*(?:[.,;:!?)]|$|\\s+(?:and|but|so|or|either|entirely|fully|alone|completely|away|by itself|on its own)\\b))|why\\b(?=[^.;]{0,80}\\b(?:price|quote|gap|market|valuation|shares|trades?)\\b))`, "i"),
  /\b(?:gap|difference|distance|shortfall|disconnect)\b[^.;]{0,40}?\b(?:is|are|was|comes?|came|stems?|arises?|starts?|begins?|lies|opens?)\s+(?:\w+\s+){0,3}?(?:explained|driven|caused|accounted for|from|due to|because|where)\b/i,
  /\b(?:is|lies)\s+where\s+(?:the|that|this)\s+(?:gap|difference)\b/i,
  new RegExp(`\\b(?:price|quote|valuation|gap|difference|premium|argument|(?<!${SCENARIO.replace("[- ]case", "[- ]")})case|dispute|both)\\b(?:(?!\\band\\b)[^.;,]){0,30}?\\b(?:rest|rests|rested|resting|lean|leans|leaned|leaning|hinge|hinges|hinged|hinging|turn|turns|turned|turning|depend|depends|depended|depending|rely|relies|relied|relying)\\s+(?:\\w+\\s+){0,2}?on\\b`, "i"),
  new RegExp(`(?<!\\b${SCENARIO}\\b[^.;,]{0,40})\\b(?:rest|rests|resting|lean|leans|leaning|hinge|hinges|hinging|turn|turns|turning|depend|depends|depending|rely|relies|relying)\\s+on\\s+(?:\\w+\\s+){0,3}?(?:recover\\w*|whether)\\b`, "i"),
  /\bsupport\s+for\s+(?:assuming|a\s+recovery|the\s+recovery|recovery)\b/i,
  /\b(?:would|could|might|can|will)\b[^.;]{0,80}?\b(?:support|supports|justify|justifies|rescue|rescues|underpin|underpins|vindicate|vindicates)\s+(?:the\s+)?(?:share\s+)?(?:price|quote|valuation)\b/i,
  /\bneed(?:s|ed)?\s+(?:both|either)\b/i,
  /\bswing factor\b|\bthe (?:main |key |real |only )?reason (?:for|behind) (?:the |that |this )?(?:gap|difference|premium|discount|price|quote)\b|\b(?:that|this|which) is why (?:the )?(?:share )?(?:price|quote|gap|valuation)\b/i,
  /\b(?:the\s+)?(?:dispute|crux|debate|disagreement|argument)\s+(?:\w+\s+){0,3}?(?:is|turns|rests|hinges|comes down|centres|centers)\b/i,
  /\bseparat(?:e|es|ed|ing)\s+(?:the\s+)?(?:share\s+)?price\s+from\b/i,
  /\bleav(?:e|es|ing)\s+(?:\w+\s+){0,2}?(?:gap|difference|shortfall)\b/i,
  /\bcarr(?:y|ies|ied|ying)\s+(?:the\s+)?(?:share\s+)?(?:price|quote|valuation)\b/i,
  new RegExp(`\\b${GAP_NOUN}\\b[^.;]{0,60}\\bbecause\\b`, "i"),
];
const WACC_WORDS = /\b(?:wacc|discount rate|cost of capital)\b/i;
const OTHER_DRIVERS = /\b(?:growth|margins?|multiples?|terminal|peers?|deals?|buyout|sponsor|cash flows?|revenue|earnings|capital spending|capex|tax|volume|recover\w*|working capital)\b/i;
const PARTIAL = /\b(?:not|never|cannot|can't|doesn't|don't|does not|do not|fails? to|falls? short|only|part|partly|partially|some of|little of|a fraction|alone|on its own|leaves?|narrows?)\b|‹\d+›\s+of the gap/i;
const NEGATED = /\b(?:not|never|cannot|can't|doesn't|don't|does not|do not|fails? to|falls? short)\b/i;

/** True when a sentence says what explains, drives or closes the gap to the price. */
export function isDriverClaim(text: string): boolean {
  return drives(text.replace(/\[\[[^[\]]+\]\]|\[[^[\]]+\]/g, ""));
}

/** A gap "between net income and EBITDA" is not the gap to the price. */
const OTHER_GAP = /\b(?:gap|difference)\s+between\s+(?![^.;]{0,60}\b(?:price|quote|dcf|value|valuation|model|market)\b)|\b(?:income|earnings|ebitda|ebit|margin|cash|growth|tax|debt|funding|coverage)\s+gap\b/i;

function drives(text: string): boolean {
  return !OTHER_GAP.test(text) && DRIVERS.some((pattern) => pattern.test(text));
}

function driver(s: Sentence, c: Context, add: Add, used: Set<string>) {
  const text = s.skeleton;
  if (!drives(text)) return;
  const explains = c.e.relations.filter((r) => r.explains);
  const cited = [...s.cites, ...inferredRelations(s, c)].map((k) => c.relations.get(k)).filter((r): r is Relation => !!r && r.explains);
  const names = explains.map((r) => c.ids.name(r.key) + "*").join(", ");
  if (!cited.length) {
    add("driver", s.where, explains.length
      ? `This says what explains or closes the gap to the price. Only ${names} supports such a claim: cite it and say only what it says, or delete the claim.`
      : "This says what explains or closes the gap to the price, and no computed relation supports such a claim here: delete it.", s);
    return;
  }
  const r = cited[0]!;
  used.add(r.key);
  const plain = text.replace(/‹\d+›/g, " ");
  if (!WACC_WORDS.test(plain)) return add("driver", s.where, `${c.ids.name(r.key)}* is about the discount rate (WACC): a driver sentence citing it must be about the discount rate.`, s);
  const other = OTHER_DRIVERS.exec(plain);
  if (other) return add("driver", s.where, `${c.ids.name(r.key)}* supports only what a lower discount rate does; "${other[0]}" is not a driver any relation computes: leave it out of this sentence.`, s);
  if (asks(s)) return; // "Does a lower discount rate close the gap? [R38]" asks; the answer is checked where it is given
  const closing = /\b(?:close|closes|closed|closing|bridge|bridges|bridged|explain|explains|explained|cross|crosses|crossed|reach|reaches|reached|eliminate|eliminates|erase|erases)\b/i.test(plain);
  const says = r.direction;
  if (says === "closes-part" && closing && !PARTIAL.test(text)) {
    add("driver", s.where, `${describeGap(r, c)}: it closes only part of the gap, so do not say it closes or explains it.`, s);
  } else if ((says === "crosses" || says === "reaches") && NEGATED.test(plain) && closing) {
    add("driver", s.where, `${describeGap(r, c)}: it does close the gap, so do not say it does not.`, s);
  } else if ((says === "away" || says === "unchanged") && closing && !NEGATED.test(plain)) {
    add("driver", s.where, `${describeGap(r, c)}: a lower discount rate does not move the value toward the price.`, s);
  }
}

function describeGap(r: Relation, c: Context): string {
  return `${c.ids.name(r.key)}* says: ${r.text.replace(SLOT_ALL, (_, key: string) => c.atoms.get(key)?.text ?? key).replace(/\.\s*$/, "")}`;
}

// ── The lead method ─────────────────────────────────────────────────────────

const DCF_LEAD = /\b(?:the\s+)?(?:dcf|discounted cash flow)\b[^.;]{0,30}?\b(?:leads|is the lead(?:ing)? method|lead method|is the primary|primary method|is the main|main method|anchors|carries the most weight|gets the most weight|takes precedence|is the principal)\b/i;
const COMPS_LEAD = /\b(?:peer|peers'?|comparables?|comps|(?:peer\s+)?multiples?|P \/ E|EV \/ EBITDA)\b[^.;]{0,30}?\b(?:leads?|is the lead(?:ing)? method|lead method|primary method|carries the most weight|takes precedence)\b/i;

function leadClaim(s: Sentence, c: Context): "dcf" | "comps" | null {
  const plain = s.skeleton.replace(/‹\d+›/g, " ");
  if (DCF_LEAD.test(plain)) return "dcf";
  if (COMPS_LEAD.test(plain) && !/cross-?check/i.test(plain)) return "comps";
  if (s.cites.some((k) => c.statements.get(k)?.kind === "lead")) return c.e.lead === "comps" ? "comps" : c.e.lead === "dcf" ? "dcf" : null;
  return null;
}

function lead(s: Sentence, c: Context, add: Add) {
  const claim = leadClaim(s, c);
  if (!claim || !c.e.lead) return;
  const statement = c.e.statements.find((x) => x.kind === "lead");
  const ref = statement ? ` (${c.ids.name(statement.key)})` : "";
  if (claim === "dcf" && c.e.lead !== "dcf") add("lead", s.where, `The model's lead method is not the DCF${ref}: do not call the DCF the lead.`, s);
  if (claim === "comps" && c.e.lead === "dcf") add("lead", s.where, `The DCF leads under this model${ref}: peer multiples are its cross-check.`, s);
}

// ── Re-check of a memo the reviewer edited ──────────────────────────────────

/**
 * Re-checks a memo after the reviewer's edits, against the keyed draft it was made from and the same evidence. A
 * sentence the edit left alone keeps its slots and citations. An edited sentence keeps the citations of the draft
 * sentence it most resembles in that part (every check then runs on them again); each figure in it must match exactly
 * one fact, or be the one figure with that text the resembling sentence held. An ambiguous or unknown figure fails,
 * and so does any question or "unavailable" sentence the draft did not have.
 */
export function recheckEdited(edited: unknown, original: KeyedMemo, e: MemoEvidence, options: SlotOptions = {}): SlotResult {
  let digest = "";
  try {
    const c = contextOf(e, options);
    digest = c.digest;
    if (!original || original.evidence !== c.digest) {
      return failed(digest, [{ rule: "evidence", where: "memo", detail: "This is not the evidence the draft was checked against: re-check against the same object." }]);
    }
    const shape = readShape(edited);
    if ("problem" in shape) return failed(digest, [shape.problem]);
    const originalShape = readShape(original);
    if ("problem" in originalShape) return failed(digest, [originalShape.problem]);
    const beforeSentences = new Set<string>();
    const beforeBy = new Map<string, Before>();
    for (const part of partsOf(originalShape.draft)) {
      const list = sentencesOf(part.keyed).map((keyed) => {
        const s = sentence(keyed, part, c);
        const rendered = s.statementsOnly ? s.statementsOnly.map((k) => c.notes.find((n) => n.key === k)!.text).join(" ") : s.rendered;
        for (const piece of rendered.split(/(?<=[.!?])\s+(?=[A-Z$(])/)) beforeSentences.add(norm(piece));
        beforeSentences.add(norm(rendered));
        return { keyed, rendered };
      });
      beforeBy.set(part.where, { keyed: part.keyed, rendered: renderPart(part, c), sentences: list });
    }
    const problems: SlotProblem[] = [];
    const parts = partsOf(shape.draft).map((part) => ({ ...part, keyed: keyedFromEdited(part, beforeBy.get(part.where) ?? null, c, problems) }));
    return checkParts(parts, shape.draft, c, problems, { before: beforeSentences });
  } catch (error) {
    return failed(digest, [{ rule: "invalid", where: "memo", detail: `The checks could not read this memo (${error instanceof Error ? error.message : String(error)}).` }]);
  }
}

interface Before { keyed: string; rendered: string; sentences: { keyed: string; rendered: string }[] }

function keyedFromEdited(part: Part, before: Before | null, c: Context, problems: SlotProblem[]): string {
  // A part the edits left alone keeps its draft form; a caveat in a statement's own words is that statement.
  if (before && part.keyed.trim() === before.rendered.trim()) return before.keyed;
  if (part.kind === "caveat") {
    const note = c.notes.find((n) => !n.context && norm(n.text) === norm(part.keyed));
    if (note) return `[[${note.key}]]`;
  }
  const out: string[] = [];
  for (const text of part.keyed.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z$(])/).map((t) => t.trim()).filter(Boolean)) {
    const same = before?.sentences.find((b) => b.rendered === text);
    if (same) { out.push(same.keyed); continue; }
    out.push(slotted(text, resemble(text, before?.sentences ?? []), part.where, c, problems));
  }
  return out.join(" ");
}

/** The draft sentence an edited one most resembles (shared words), if one clearly does. */
function resemble(text: string, before: { keyed: string; rendered: string }[]): { keyed: string; rendered: string } | null {
  const words = new Set(norm(text).split(" "));
  const scored = before.map((b) => {
    const theirs = new Set(norm(b.rendered).split(" "));
    const shared = [...words].filter((w) => theirs.has(w)).length;
    return { b, score: shared / new Set([...words, ...theirs]).size };
  }).sort((x, y) => y.score - x.score);
  if (!scored.length || scored[0]!.score < 0.4 || (scored[1] && scored[1].score === scored[0]!.score)) return null;
  return scored[0]!.b;
}

/** An edited sentence in stable keys: each figure to the one atom it can be, citations from the sentence it resembles. */
function slotted(text: string, like: { keyed: string; rendered: string } | null, where: string, c: Context, problems: SlotProblem[]): string {
  const inherited = new Map<string, string[]>();
  for (const key of like ? [...like.keyed.matchAll(SLOT_ALL)].map((m) => m[1]!) : []) {
    const shown = c.atoms.get(key)?.text;
    if (shown) inherited.set(shown, [...new Set([...(inherited.get(shown) ?? []), key])]);
  }
  const byText = new Map<string, string[]>();
  for (const atom of c.e.atoms) byText.set(atom.text, [...(byText.get(atom.text) ?? []), atom.key]);
  const texts = [...byText.keys()].sort((a, b) => b.length - a.length);
  let out = "";
  let i = 0;
  while (i < text.length) {
    const hit = texts.find((t) => text.startsWith(t, i) && !/[\w$]/.test(text[i - 1] ?? " ") && !/^(?:\w|[.,]\d|%)/.test(text.slice(i + t.length)));
    if (!hit) { out += text[i]; i++; continue; }
    const mine = inherited.get(hit);
    const all = byText.get(hit)!;
    const key = mine && mine.length === 1 ? mine[0]! : all.length === 1 ? all[0]! : null;
    if (key) out += `{${key}}`;
    else {
      problems.push({ rule: "figure-match", where, sentence: text.slice(0, 240), detail: `"${hit}" matches ${all.length} facts (${all.map(c.ids.name).join(", ")}): an edited figure must match exactly one.` });
      out += `{${all[0]}}`;
    }
    i += hit.length;
  }
  const cites = like ? [...like.keyed.matchAll(CITE_ALL)].map((m) => m[0]).join("") : "";
  return cites ? out.replace(/([.!?]["”’)]?)?$/, (stop) => cites + (stop ?? "")) : out;
}

// ── The writer's retry ──────────────────────────────────────────────────────

/** The problems as one message for the writer's single retry. */
export function retryNote(problems: readonly SlotProblem[]): string {
  return [
    "The draft failed these checks. Fix each one and return the whole memo in the same form.",
    ...problems.map((p, i) => `${i + 1}. [${p.rule}] ${p.where}${p.sentence ? `, "${p.sentence}"` : ""}: ${p.detail}`),
  ].join("\n");
}
