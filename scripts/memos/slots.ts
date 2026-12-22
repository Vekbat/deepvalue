// =============================================================================
// MEMO LANE: SLOT DRAFTS, THEIR RENDERING AND THEIR CHECKS (plan steps 3 and 4)
// The writer drafts a memo whose figures are slots, `{F7}`, numbered as memoPrompt numbers one company's evidence
// (src/workspace/memoRelations.ts). It cites what a sentence rests on in square brackets: `[R12]` a computed relation,
// `[S3]` a statement, `[W1]` a watch item. Code resolves every slot and citation against the same evidence, saves the
// draft with stable keys (`{dcf.value.base}`, `[[compare:market.price:dcf.value.base]]`) and never with positions, and
// renders the memo: figures exactly as the atoms show them, citations removed.
//
// A citation standing alone as a sentence (`[R44].`) is printed by code from the evidence, and so is every caveat. The
// WACC result and the caveats are meant to be written that way: their wording never varies and no reviewer edits it.
//
// Two levels, and no third:
// - BLOCK (`problems`): what code can be sure of. It costs the writer its one retry. Shape, length of the writer's own
//   words, characters, unknown slots and citations, typed digits and amounts in words, a unit written twice, a name
//   beside a slot that contradicts the fact in it, a comparison or a count the figures contradict, a named cause for
//   the gap to the price, a WACC result the figures contradict, the wrong lead method, "unavailable" sentences, orders
//   to trade, a pasted context note, a headline that would fit any company, and a missing required caveat. The memo as
//   it renders must also have the shape of a published one (checks.ts, shapeProblems).
// - FLAG (`flags`): everything that needs reading. It never costs a retry. Each flag carries the sentence, the reasons
//   and the facts, relations and statements a reader needs beside it, for the reviewer.
//
// Limits: these checks read words, not meaning. A flag is a question, not a finding, and a sentence with neither may
// still be wrong. An invented business fact with a figure beside it, or in words the rules do not know, passes.
//
// The figure rules are in slotFigures.ts and slotFacts.ts, the phrase rules in slotClaims.ts and the prompts in slotPrompt.ts. Pure: no network, no AI, no files. One
// company's problem never throws: every entry point returns a typed result. Nothing on the site imports this file.
// =============================================================================

import { createHash } from "node:crypto";
import type { Memo } from "../../src/ai/memo";
import { SLOT, type Atom, type Statement } from "../../src/workspace/memoAtoms";
import type { MemoEvidence, Relation } from "../../src/workspace/memoRelations";
import { slotFigures, slotMemoProblem, type SlotRecord } from "../../src/workspace/slotMemo";
import { shapeProblems } from "./checks";
import { asPresent, brackets, entryPrice, exitMultiple, takesSide, trailing, type BasisRule } from "./slotBasis";
import { claims, leadNamed, norm, stockHeadline, type ClaimBook, type ClaimRule } from "./slotClaims";
import { attributed, exceptions, offerValues, pairs, signs, type FactRule } from "./slotFacts";
import { comparisons, labels, medianRange, moves, named, plain, titleComparisons, traitsOf, type FigureRule, type Finding, type Reading } from "./slotFigures";

export const SLOT_SHAPE = {
  sections: 4, paragraphs: 2, minWords: 360, maxWords: 560, targetWords: [380, 480], paragraphWords: [40, 45], maxCaveats: 4, headlineWords: 20, headingWords: 8,
} as const;

/**
 * The least a memo may have left after its review: a reviewer's deletion is not the writer's shortfall. A draft has
 * `SHAPE.minWords` in its paragraphs and two paragraphs a section (checks.ts). At one floor for both, a draft of 330
 * words could lose two sentences and no more, so seven of 14 were rejected that edits could have mended.
 */
export const EDITED_SHAPE = { paragraphs: 1, words: 240 } as const;

/** The most a draft may hold before anything parses it, far above any real memo. */
const LIMITS = { text: 2_500, total: 14_000, sections: 8, paragraphs: 8, caveats: 12, edits: 80 } as const;

// ── Results ─────────────────────────────────────────────────────────────────

export type SlotRule =
  | "invalid" | "evidence" | "characters" | "shape" | "length" | "caveats" | "missing-caveat" | "typed-figure" | "unknown-slot" | "unit" | "edit" | "question"
  | FigureRule | FactRule | BasisRule | ClaimRule;

/** What blocks a draft. */
export interface SlotProblem {
  rule: SlotRule;
  /** "headline", "summary", "section 2 heading", "section 2 paragraph 1", "caveat 3", "caveats" or "memo". */
  where: string;
  /** The sentence as it renders, when the problem is in one. */
  sentence?: string;
  /** What is wrong and what to do, naming facts and relations by the numbers the writer was given. */
  detail: string;
}

/** What a reader should look at in one sentence, with the evidence to look at it against. */
export interface SlotFlag {
  id: string;
  where: string;
  sentence: string;
  /** The same sentence in slots and citations, by the numbers memoPrompt gives them. */
  slotted: string;
  reasons: { rule: SlotRule; reason: string }[];
  /** The facts, relations and statements concerned: "R19", its key, and its text with the figures filled in. */
  evidence: { name: string; key: string; text: string }[];
}

/** One sentence of a checked memo, as a reviewer is shown it and may edit it. */
export interface SlotSentence {
  id: string;
  where: string;
  rendered: string;
  slotted: string;
  /** Printed by code from the evidence: not the writer's words, and not open to edits. */
  locked: boolean;
  /** What the sentence cites, as it reads with its figures filled in: a comparison beside the sentence that rests on it. */
  cites: { name: string; key: string; text: string }[];
}

/** A memo in the drafting form: the in-app Memo's shape, with slots and citations in its text. */
export interface SlotDraft {
  headline: string;
  summary: string;
  sections: { heading: string; paragraphs: string[] }[];
  caveats: string[];
}

/** What is saved: the draft with stable keys only, and the digest of the evidence it was resolved against. */
export interface KeyedMemo extends SlotDraft { evidence: string }

export interface SlotResult {
  /** True when nothing blocks. Flags do not count against it. */
  ok: boolean;
  problems: SlotProblem[];
  flags: SlotFlag[];
  sentences: SlotSentence[];
  /** The draft with stable keys: what is saved. Null when the draft could not be read at all. */
  keyed: KeyedMemo | null;
  /** The memo as it would publish. Null when the draft could not be read. */
  memo: Memo | null;
  /** The same memo with a mark at each figure, in what code prints too: what the page takes each figure's source from (slotMemo.ts). */
  text: Memo | null;
  /** The writer's own words: what code prints is not counted. */
  words: number | null;
  /** Relations the memo cites or that bear out a comparison in it; statements and watch items it cites. */
  cites: { relations: string[]; statements: string[]; watch: string[] };
  /** Digest of the evidence the draft was resolved against. */
  evidence: string;
  /** Size words code took out of the writer's answer before checking it (`narrowSizes`). */
  narrowed?: Narrowed[];
}

export interface SlotOptions {
  /** The issuer, for the advice check ("Hold AAPL") and so its own name is not taken for an invented one. */
  issuer?: { ticker: string; company: string };
}

// ── The evidence a draft is written against ─────────────────────────────────

/** Text that could start a line of its own, or open or close the evidence block, in a request or in what code prints. */
const BREAKS_OUT = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]|<<<|>>>/u;

/**
 * Why this evidence cannot be used, or null. Every text in it is one line: a line break inside a statement would read as
 * a relation of its own in the request, and would be printed as fixed text in the memo.
 */
export function evidenceProblem(e: MemoEvidence, issuer?: SlotOptions["issuer"]): string | null {
  const texts: [string, string][] = [
    ...e.atoms.flatMap((a): [string, string][] => [[a.key, a.phrase], [a.key, a.label], [a.key, a.text]]),
    ...[...e.statements, ...e.relations, ...e.watchItems].map((x): [string, string] => [x.key, x.text]),
    ...e.context.flatMap((c): [string, string][] => [[c.key, c.label], [c.key, c.text]]),
    ...(issuer ? [["the company's name", issuer.company], ["the ticker", issuer.ticker]] as [string, string][] : []),
  ];
  const bad = texts.find(([, text]) => BREAKS_OUT.test(text));
  return bad ? `The evidence cannot be used: ${bad[0]} holds a line break, a control character or a block marker.` : null;
}
class EvidenceFault extends Error {}

/** The lead statement where the model also flags its own reliability: which method it runs on, and no claim that it leads. */
const LEAD_IN_DOUBT = "The standard operating model values the company on a DCF, with peer multiples as a cross-check.";

/**
 * The evidence as the memo may use it. A value per share at or below zero (Baxter's peer EV / EBIT median of ($0.75))
 * comes from a negative or tiny EBIT: no comparison with it means anything, so every relation that names one, group
 * claims that count one among their members included, moves to `unrelated` with the reason. The atoms stay as facts.
 * Where the model flags its reliability, "The DCF leads" would contradict what the writer is told: it is reworded.
 * Every entry point below applies this itself; the lane builds memoPrompt from the same view. Idempotent.
 */
export function slotView(e: MemoEvidence): MemoEvidence {
  const bad = new Map(e.atoms.filter((a) => a.unit === "per-share" && a.shown <= 0).map((a) => [a.key, a]));
  const withheld = e.relations.filter((r) => r.atoms.some((key) => bad.has(key)));
  const lead = e.lead === "dcf" && e.statements.some((s) => s.kind === "reliability") ? e.statements.find((s) => s.kind === "lead" && s.text !== LEAD_IN_DOUBT) : undefined;
  if (!withheld.length && !lead) return e;
  return {
    ...e,
    statements: e.statements.map((s) => (s === lead ? { ...s, text: LEAD_IN_DOUBT, atoms: [] } : s)),
    relations: e.relations.filter((r) => !withheld.includes(r)),
    unrelated: [...e.unrelated, ...withheld.map((r) => ({
      key: r.key,
      reason: `Withheld from the memo: it compares against ${r.atoms.filter((key) => bad.has(key)).map((key) => `${bad.get(key)!.phrase} (${bad.get(key)!.text})`).join(" and ")}, a value per share at or below zero.`,
    }))],
  };
}

/** A short digest of the evidence as the memo may use it: a saved draft names the evidence it was resolved against. */
export function evidenceDigest(e: MemoEvidence): string {
  return createHash("sha256").update(JSON.stringify(slotView(e))).digest("hex").slice(0, 16);
}

/** The positional names memoPrompt gives this evidence (F, S, R, W from 1), both ways. */
export interface SlotIds {
  key: (name: string) => string | undefined;
  name: (key: string) => string;
}

export function slotIds(e: MemoEvidence): SlotIds {
  const v = slotView(e);
  const lists: [string, readonly { key: string }[]][] = [["F", v.atoms], ["S", v.statements], ["R", v.relations], ["W", v.watchItems]];
  const names = new Map(lists.flatMap(([letter, list]) => list.map((x, i): [string, string] => [x.key, letter + (i + 1)])));
  const keys = new Map([...names].map(([key, name]) => [name, key]));
  return { key: (name) => keys.get(name), name: (key) => names.get(key) ?? key };
}

interface Context extends ClaimBook {
  ids: SlotIds;
  statements: Map<string, Statement>;
  /** Any statement, relation or watch item, as it renders. */
  printed: Map<string, string>;
  /** The same, with a mark at each figure. */
  marked: Map<string, string>;
  /** Words with a digit that the evidence itself uses as names ("F5"), and the issuer's. */
  names: Set<string>;
  /** Words of the issuer's and the peers' names that end in a stop: the "Yum!" of "Yum! Brands". */
  stops: string[];
  digest: string;
}

const SLOTS = new RegExp(SLOT.source, "g");
const CITES = /\[\[([^[\]]+)\]\]/g;
/** Statements that are not limitations: who the peers are, how the terminal value is made, which method leads, what the sponsor pays. */
const NOT_CAVEATS = new Set(["peers", "terminal-method", "lead", "entry-price"]);
const isCaveat = (s: Statement | undefined): s is Statement => !!s && !NOT_CAVEATS.has(s.kind);

/** The statements a memo may give as caveats, by the names memoPrompt gives them: the writer has to be told which they are. */
export function limitations(e: MemoEvidence): string[] {
  const ids = slotIds(e);
  return e.statements.filter(isCaveat).map((s) => ids.name(s.key));
}

function contextOf(raw: MemoEvidence, options: SlotOptions): Context {
  const unusable = evidenceProblem(raw, options.issuer);
  if (unusable) throw new EvidenceFault(unusable);
  const view = slotView(raw);
  const shown = new Map(view.atoms.map((a) => [a.key, a.text]));
  const fill = (text: string) => text.replace(SLOTS, (whole, key: string) => shown.get(key) ?? whole);
  // A phrase may hold a figure of its own ("a {lbo.targetReturn.minimum} yearly return").
  const e: MemoEvidence = { ...view, atoms: view.atoms.map((a) => ({ ...a, phrase: fill(a.phrase) })) };
  const atoms = new Map(e.atoms.map((a): [string, Atom] => [a.key, a]));
  const cited = [...e.statements, ...e.relations, ...e.watchItems];
  const own = [...e.statements.map((s) => s.text), ...(options.issuer ? [`${options.issuer.company} ${options.issuer.ticker}`] : [])].join(" ").replace(SLOTS, " ");
  const words = `${own} ${cited.map((x) => x.text).join(" ")} ${e.atoms.map((a) => `${a.phrase} ${a.label} ${a.text}`).join(" ")} ${plain("DCF WACC LTM IRR")}`;
  // "The peers are Starbucks, Yum! Brands and Darden Restaurants." The statement's own full stop is no part of a name.
  const peers = e.statements.filter((s) => s.kind === "peers").map((s) => s.text.replace(/\.\s*$/, ""));
  return {
    e, atoms, ids: slotIds(e), issuer: options.issuer,
    stops: [...new Set([options.issuer?.company ?? "", ...peers].join(" ").split(/[\s,;:()]+/).filter((w) => /[\p{L}\d][.!?]$/u.test(w)))],
    statements: new Map(e.statements.map((s) => [s.key, s])),
    relations: new Map(e.relations.map((r): [string, Relation] => [r.key, r])),
    printed: new Map(cited.map((x) => [x.key, fill(x.text)])), marked: new Map(cited.map((x) => [x.key, x.text])),
    notes: [...e.statements.map((s) => ({ key: s.key, text: fill(s.text), context: false })), ...e.context.map((c) => ({ key: c.key, text: c.text, context: true }))],
    caveats: new Set(),
    names: new Set(own.split(/[\s,;:()]+/).filter((w) => /\d/.test(w)).map((w) => w.replace(/[.'’]+$/, ""))),
    vocabulary: new Set(words.toLowerCase().split(/[^\p{L}\d&'’-]+/u).flatMap((w) => [w, w.replace(/['’]s?$/, "")])),
    digest: evidenceDigest(raw),
  };
}

// ── Reading a draft ─────────────────────────────────────────────────────────

type Kind = "headline" | "summary" | "heading" | "paragraph" | "caveat";
interface Part { id: string; where: string; kind: Kind; keyed: string }

const partsOf = (memo: SlotDraft): Part[] => [
  { id: "headline", where: "headline", kind: "headline", keyed: memo.headline },
  { id: "summary", where: "summary", kind: "summary", keyed: memo.summary },
  ...memo.sections.flatMap((s, i): Part[] => [
    { id: `s${i + 1}.h`, where: `section ${i + 1} heading`, kind: "heading", keyed: s.heading },
    ...s.paragraphs.map((p, j): Part => ({ id: `s${i + 1}.p${j + 1}`, where: `section ${i + 1} paragraph ${j + 1}`, kind: "paragraph", keyed: p })),
  ]),
  ...memo.caveats.map((c, i): Part => ({ id: `c${i + 1}`, where: `caveat ${i + 1}`, kind: "caveat", keyed: c })),
];

/** The memo made of these texts, by part id, in the shape of `shape`. */
const assemble = (texts: Map<string, string>, shape: SlotDraft, caveats: string[]): SlotDraft => ({
  headline: texts.get("headline")!, summary: texts.get("summary")!,
  sections: shape.sections.map((s, i) => ({ heading: texts.get(`s${i + 1}.h`)!, paragraphs: s.paragraphs.map((_, j) => texts.get(`s${i + 1}.p${j + 1}`)!) })),
  caveats,
});

/** Letters, plain punctuation and currency signs. No other alphabet's digits, no invisible characters, and none of the marks these checks use inside. */
const ALLOWED = /^[\x20-\x7E\u00A0-\u00AC\u00AE-\u00B1\u00B4-\u00B8\u00BA\u00BB\u00BF-\u024F\u1E00-\u1EFF\u2009\u2010-\u2015\u2018-\u201E\u2022\u2026\u202F\u20AC\u2122\u2212]*$/;

/** The draft's shape, sizes and characters, before any pattern runs over it. */
function readDraft(candidate: unknown): { draft: SlotDraft } | { problem: SlotProblem } {
  const bad = (detail: string, rule: SlotRule = "shape", where = "memo") => ({ problem: { rule, where, detail } });
  if (!candidate || typeof candidate !== "object") return bad("Not a memo: return one object with headline, summary, sections and caveats.");
  const m = candidate as Record<string, unknown>;
  if (typeof m.headline !== "string" || typeof m.summary !== "string") return bad("The headline and summary must be strings.");
  if (!Array.isArray(m.sections) || !Array.isArray(m.caveats)) return bad("Sections and caveats must be lists.");
  if (m.sections.length > LIMITS.sections || m.caveats.length > LIMITS.caveats) return bad("Far too many sections or caveats.");
  const sections: SlotDraft["sections"] = [];
  for (const s of m.sections as (Record<string, unknown> | null)[]) {
    if (!s || typeof s.heading !== "string" || !Array.isArray(s.paragraphs) || s.paragraphs.length > LIMITS.paragraphs || !s.paragraphs.every((p) => typeof p === "string")) {
      return bad("Each section needs a heading and a short list of paragraphs, all strings.");
    }
    sections.push({ heading: s.heading, paragraphs: [...(s.paragraphs as string[])] });
  }
  if (!m.caveats.every((c) => typeof c === "string")) return bad("Each caveat must be a string.");
  const draft: SlotDraft = { headline: m.headline, summary: m.summary, sections, caveats: [...(m.caveats as string[])] };
  const parts = partsOf(draft);
  if (parts.reduce((sum, p) => sum + p.keyed.length, 0) > LIMITS.total) return bad("The draft is far longer than a memo.", "length");
  for (const part of parts) {
    const problem = badText(part.keyed);
    if (problem) return bad(problem.detail, problem.rule, part.where);
  }
  return { draft };
}

function badText(text: string): { rule: SlotRule; detail: string } | null {
  if (text.length > LIMITS.text) return { rule: "length", detail: `${text.length} characters: far longer than a paragraph.` };
  if (/\n|\r|\t/.test(text)) return { rule: "shape", detail: "Plain prose only: no line breaks or tabs." };
  if (ALLOWED.test(text)) return null;
  const odd = [...text].find((ch) => !ALLOWED.test(ch))!;
  return { rule: "characters", detail: `The character U+${odd.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")} is not allowed: use plain letters and punctuation, and slots for figures.` };
}

const TOKEN = /\{([^{}]*)\}|\[\[([^[\]]*)\]\]|\[([^[\]]*)\]/g;

/**
 * One text in stable keys. A fresh draft names evidence by position ({F7}, [R12]); a saved one by stable key. Mixing
 * them is refused, so a draft cannot name a key it was never shown. Null when anything in it is unknown.
 */
function toKeyed(text: string, saved: boolean, c: Context, fail: (detail: string) => void): string | null {
  let good = true;
  const no = (detail: string) => { good = false; fail(detail); return ""; };
  const keyed = text.replace(TOKEN, (whole, slot: string | undefined, stable: string | undefined, cite: string | undefined) => {
    if (slot !== undefined) {
      const name = slot.trim();
      const key = saved ? (c.atoms.has(name) ? name : undefined) : /^F\d+$/.test(name) ? c.ids.key(name) : undefined;
      if (key) return `{${key}}`;
      return no(/^[RSW]\d+\*?$/.test(name) ? `${whole} is not a figure: cite it in square brackets, [${name.replace(/\*$/, "")}], and write figures as {F#}.` : `${whole} is not in the facts: figures are written {F#} with a number from the list.`);
    }
    return (stable ?? cite ?? "").split(/\s*[,;]\s*/).map((item) => {
      const id = item.trim().replace(/\*$/, "");
      const key = saved ? (stable !== undefined && c.printed.has(id) ? id : undefined) : stable === undefined && /^[RSW]\d+$/.test(id) ? c.ids.key(id) : undefined;
      if (key) return `[[${key}]]`;
      return no(/^F\d+$/.test(id) ? `[${id}] is a figure: write it as {${id}}.` : `${whole} cites nothing in the evidence: cite only the R, S and W numbers listed.`);
    }).join("");
  });
  if (good && /[{}[\]]/.test(keyed.replace(SLOTS, "").replace(CITES, ""))) no("A brace or bracket is left over: figures are {F#} and citations [R#], [S#] or [W#], nothing else.");
  return good ? keyed : null;
}

// ── Sentences ───────────────────────────────────────────────────────────────

interface Sentence extends SlotSentence {
  keyed: string;
  kind: Kind;
  /** The sentence as it renders, with a mark at each figure. */
  marked: string;
  /** The sentence as the checks read it. */
  reading: Reading;
  /** For a sentence that is citations alone: what they are. */
  alone: string[];
}

/** A full stop here ends no sentence: "A. O. Smith", "U.S.", "Inc.". The one after "P / E" does. */
const ABBREVIATED = /(?:(?<!\/ ?)\b[A-Z]|\b(?:Inc|Corp|Co|Ltd|vs|No|St|Mr|Ms|Dr|approx|incl|e\.g|i\.e))\.$/;

/** A stop inside a name, while the text is split: characters no draft may hold (`ALLOWED`). */
const MASKS: Record<string, string> = { "!": "\uE000", "?": "\uE001", ".": "\uE002" };
const unmask = (text: string) => text.replace(/[\uE000-\uE002]/g, (ch) => Object.keys(MASKS).find((k) => MASKS[k] === ch)!);

/**
 * Splits a text into sentences. Citations after a full stop belong to the sentence before them, unless they carry a
 * full stop of their own or open the text: then they stand alone, and code prints what they cite. The WACC result has
 * no other place, so cited after a finished sentence it stands alone with or without one. A company's own name ends
 * no sentence ("Yum! Brands"), unless a citation follows it ("Crocs, Inc. [S5]").
 */
function split(text: string, c: Context): string[] {
  const keyed = c.stops.reduce((all, word) => all.replace(new RegExp(String.raw`(?<![\p{L}\d])${word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}(?=\s+[^\s[])`, "gu"), () => word.slice(0, -1) + MASKS[word.at(-1)!]!), text);
  const moved = keyed
    .replace(/^\s*((?:\[\[[^[\]]+\]\]\s*)+)(?=["“(]?[A-Z{])/, (_, cites: string) => cites.trim() + ". ")
    .replace(/([.!?]["”’)]?)\s*((?:\[\[[^[\]]+\]\]\s*)+)(?![.[])/g, (whole, stop: string, group: string, at: number, all: string) => {
      const keys = [...group.matchAll(CITES)].map((m) => m[1]!);
      const alone = keys.filter((key) => c.relations.get(key)?.explains).map((key) => `[[${key}]]. `).join("");
      const cites = keys.filter((key) => !c.relations.get(key)?.explains).map((key) => `[[${key}]]`).join("");
      if (/\]\]$/.test(all.slice(0, at))) return alone ? `${stop} ${alone}${cites}${cites && " "}` : whole;
      return `${cites}${stop} ${alone}`;
    });
  const out: string[] = [];
  for (const piece of moved.split(/(?<=[.!?]["”’)]?)\s+(?=["“(]?[A-Z{[$])/).map((s) => s.trim()).filter(Boolean)) {
    if (out.length && ABBREVIATED.test(out.at(-1)!)) out[out.length - 1] += " " + piece;
    else out.push(piece);
  }
  return out.map(unmask);
}

const tidy = (text: string) => text.replace(/\s+([.,;:!?)])/g, "$1").replace(/\(\s+/g, "(").replace(/\s{2,}/g, " ").trim();
const countWords = (text: string) => text.split(/\s+/).filter(Boolean).length;
const slotted = (keyed: string, c: Context) => keyed.replace(CITES, (_, key: string) => `[${c.ids.name(key)}]`).replace(SLOTS, (_, key: string) => `{${c.ids.name(key)}}`);

function sentencesOf(part: Part, c: Context): Sentence[] {
  const texts = split(part.keyed, c);
  return texts.map((keyed, i) => {
    const slots: string[] = [];
    const cites = [...keyed.matchAll(CITES)].map((m) => m[1]!);
    const marked = tidy(keyed.replace(CITES, "").replace(SLOTS, (_, key: string) => `‹${slots.push(key) - 1}›`));
    const alone = cites.length > 0 && !marked.replace(/[.\s]/g, "") ? [...new Set(cites)] : [];
    // A limitation the memo gives as a caveat is printed there, once: cited alone in the body it prints nothing.
    const rendered = alone.length ? alone.filter((key) => !c.caveats.has(key)).map((key) => c.printed.get(key)).join(" ") : marked.replace(/‹(\d+)›/g, (_, n: string) => c.atoms.get(slots[Number(n)]!)!.text);
    const template = alone.length ? alone.filter((key) => !c.caveats.has(key)).map((key) => c.marked.get(key)).join(" ") : marked.replace(/‹(\d+)›/g, (_, n: string) => `{${slots[Number(n)]!}}`);
    return {
      id: ["summary", "paragraph"].includes(part.kind) ? `${part.id}.${i + 1}` : part.id, where: part.where, kind: part.kind, keyed, rendered, marked: template,
      slotted: slotted(keyed, c), locked: alone.length > 0, alone, cites: [...new Set(cites)].map((key) => ({ name: c.ids.name(key), key, text: c.printed.get(key) ?? key })), reading: { text: plain(marked), slots, cites },
    };
  });
}

// ── The checks on one sentence ──────────────────────────────────────────────

type Any = Finding<SlotRule>;

function check(s: Sentence, earlier: Sentence | null, c: Context, used: Set<string>): Any[] {
  if (s.locked) return [];
  const found: Any[] = [...units(s, c)];
  // As the writer typed it: plain() turns "1 percentage point lower" into a word.
  for (const word of s.keyed.replace(CITES, " ").replace(SLOTS, " ").split(/[\s,;:()"“”]+/)) {
    const bare = word.replace(/[.!?'’]+$/, "").replace(/['’]s$/, "");
    if (/\d/.test(word) && !c.names.has(bare)) found.push({ level: "block", rule: "typed-figure", reason: `"${bare}" is typed: write every figure as a slot such as {F7}; a figure that is not in the facts cannot be used. "One percentage point" goes in words.` });
  }
  const before = earlier && !earlier.locked ? earlier.reading : null;
  const compared = comparisons(s.reading, before, c, used);
  // A headline or heading with no slot is read as a title; the sentence rules would only guess at its two sides.
  const title = s.kind === "headline" || s.kind === "heading" ? titleComparisons(s.reading, c, c.issuer, s.kind === "headline") : null;
  found.push(...labels(s.reading, before, c), ...medianRange(s.reading), ...moves(s.reading, c), ...signs(s.reading, c), ...pairs(s.reading, c), ...exceptions(s.reading, c), ...attributed(s.reading, c), ...offerValues(s.reading, c),
    ...trailing(s.reading, before, c), ...asPresent(s.reading, c), ...entryPrice(s.reading, c), ...exitMultiple(s.reading, c), ...brackets(s.reading, before, c), ...(s.kind === "summary" ? takesSide(s.reading) : []), ...(title ?? compared), ...claims(s.reading, s.rendered, c),
    ...(s.kind === "headline" ? stockHeadline(s.rendered, c.issuer) : []));
  // One reason per rule is enough for a reader, and a block says it already.
  const blocked = new Set(found.filter((f) => f.level === "block").map((f) => f.rule));
  return found.filter((f, i) => (f.level === "block" ? found.findIndex((g) => g.rule === f.rule && g.reason === f.reason) === i : !blocked.has(f.rule)));
}

/** "‹0› points the same way", "‹0› clearly points to": the verb. */
const POINTS_VERB = /^\s*points? (?:(?:\w+ly|also|instead|still|even) )?(?:(?:to|towards?|at|out|away|beyond|back|elsewhere|upwards?|downwards?)\b|(?:in )?(?:the|that|this|an?|its|our) (?:[\w-]+ )?(?:way|direction|path|picture|conclusion|side)\b|in favou?r\b)/i;
/** Points as a unit: at the end of a phrase or before "of" beside any figure, and beside a percentage wherever it is no verb. */
const pointsUnit = (after: string, atom: Atom) => !POINTS_VERB.test(after) && (atom.unit === "percent" ? /^\s*points?\b/i : /^\s*points?(?:\s*(?:[.,;:!?)]|$)| of\b)/i).test(after);

/** A unit or sign written again beside a figure that carries it. */
function units(s: Sentence, c: Context): Any[] {
  const text = s.reading.text;
  return [...text.matchAll(/‹(\d+)›/g)].flatMap((hit): Any[] => {
    const atom = c.atoms.get(s.reading.slots[Number(hit[1])]!)!;
    const before = text.slice(0, hit.index);
    const after = text.slice(hit.index + hit[0].length);
    const what = /[$€£]\s*$|\b(?:USD|US\$)\s*$/.test(before) ? "carries its own currency sign"
      : /(?:^|[\s(])[-−+]$|\b(?:is|are|was|were|be|of|at|to|equals?)\s+[-−–+]\s*$|\b(?:minus|plus)\s+$/i.test(before) || (/(?:\b(?:is|are|was|were|of|at|to)|[:=])\s*\($/.test(before) && /^\)/.test(after)) ? "carries its own sign; brackets or a minus make it negative"
      : /^[A-Za-z0-9%$]/.test(after) ? "runs into the next word"
      : /^\s*(?:%|percent\b|per cent\b|pct\b|(?:percentage|basis) points?\b|pp\b|bps\b|million\b|billion\b|trillion\b|thousand\b|mn\b|bn\b|x\b|times\b|dollars?\b|usd\b)/i.test(after) || pointsUnit(after, atom) || (atom.unit === "years" && /^\s*years?\b/i.test(after)) ? "carries its own unit"
      : /^\s*‹\d+›/.test(after) ? "runs into the next figure" : null;
    return what ? [{ level: "block", rule: "unit", reason: `{${c.ids.name(atom.key)}} is "${atom.text}" and ${what}: write the slot alone, with words between figures.` }] : [];
  });
}

// ── The whole draft ─────────────────────────────────────────────────────────

const EMPTY = { relations: [], statements: [], watch: [] };
const failed = (evidence: string, problems: SlotProblem[]): SlotResult => ({ ok: false, problems, flags: [], sentences: [], keyed: null, memo: null, text: null, words: null, cites: EMPTY, evidence });
const fault = (digest: string, error: unknown) => error instanceof EvidenceFault ? failed(digest, [{ rule: "evidence", where: "memo", detail: error.message }]) : failed(digest, [{ rule: "invalid", where: "memo", detail: `The checks could not read this (${error instanceof Error ? error.message : String(error)}).` }]);

/**
 * Checks a draft against the evidence it was written from and renders it: a writer's draft, in positions, or a saved
 * one, which names its evidence by digest and is refused against any other. Never throws.
 */
export function checkSlotDraft(candidate: unknown, e: MemoEvidence, options: SlotOptions = {}): SlotResult {
  let digest = "";
  try {
    const c = contextOf(e, options);
    digest = c.digest;
    const read = readDraft(candidate);
    if ("problem" in read) return failed(digest, [read.problem]);
    const names = (candidate as Record<string, unknown>).evidence;
    if (names !== undefined && names !== digest) return failed(digest, [STALE]);
    return checkDraft(read.draft, names !== undefined, c);
  } catch (error) {
    return fault(digest, error);
  }
}
const STALE: SlotProblem = { rule: "evidence", where: "memo", detail: "This memo was resolved against other evidence: check it against the object it names." };

function checkDraft(draft: SlotDraft, saved: boolean, c: Context): SlotResult {
  const problems: SlotProblem[] = [];
  const flags: SlotFlag[] = [];
  const sentences: SlotSentence[] = [];
  const add = (rule: SlotRule, where: string, detail: string, sentence?: string) => { problems.push({ rule, where, detail, ...(sentence ? { sentence: sentence.slice(0, 400) } : {}) }); };

  if (draft.sections.length !== SLOT_SHAPE.sections) add("shape", "memo", `${draft.sections.length} sections: write exactly ${SLOT_SHAPE.sections}.`);
  draft.sections.forEach((s, i) => { if (s.paragraphs.length > SLOT_SHAPE.paragraphs || s.paragraphs.length < (saved ? EDITED_SHAPE.paragraphs : SLOT_SHAPE.paragraphs)) add("shape", `section ${i + 1}`, `${s.paragraphs.length} paragraphs: each section has exactly ${SLOT_SHAPE.paragraphs}.`); });
  if (new Set(draft.sections.map((s) => s.heading.trim().toLowerCase())).size !== draft.sections.length) add("shape", "memo", "Two sections share a heading: each asks a different question.");

  c.caveats = caveatsIn(draft, saved, c);
  const used = new Set<string>();
  const cited = new Set<string>();
  const texts = { keyed: new Map<string, string>(), rendered: new Map<string, string>(), marked: new Map<string, string>() };
  const caveats: string[][] = [];
  const printed = new Set<string>();
  let own = 0;
  let dcfLead: string | null = null;

  for (const part of partsOf(draft)) {
    const keyed = toKeyed(part.keyed, saved, c, (detail) => add("unknown-slot", part.where, detail));
    texts.keyed.set(part.id, keyed ?? "");
    texts.rendered.set(part.id, "");
    texts.marked.set(part.id, "");
    if (keyed === null) continue;
    if (part.kind === "caveat") { caveats.push(caveatOf(part, keyed, c, caveats.flat(), add)); continue; }
    const list = sentencesOf({ ...part, keyed }, c);
    // What code prints, it prints once: "[R46]. [R46]." says nothing twice.
    for (const s of list.filter((x) => x.locked)) {
      const prints = s.alone.filter((key) => !c.caveats.has(key) && !printed.has(key));
      for (const key of prints) printed.add(key);
      [s.rendered, s.marked] = [prints.map((key) => c.printed.get(key)).join(" "), prints.map((key) => c.marked.get(key)).join(" ")];
    }
    const text = list.map((s) => s.rendered).filter(Boolean).join(" ");
    if (!text) add("shape", part.where, "Empty: every part needs text.");
    else if (part.kind !== "paragraph" && list.every((s) => s.locked)) add("shape", part.where, "A citation alone: this part needs words of its own.");
    if (/\*\*|^#+\s|^\s*[-•]\s/.test(keyed)) add("shape", part.where, "Plain prose only: no markdown or bullets.");
    if ((part.kind === "headline" || part.kind === "heading") && list.length > 1) add("shape", part.where, `The ${part.kind} is one sentence.`);
    const most = part.kind === "headline" ? SLOT_SHAPE.headlineWords : part.kind === "heading" ? SLOT_SHAPE.headingWords : Infinity;
    if (countWords(text) > most) add("shape", part.where, `More than ${most} words.`);
    texts.rendered.set(part.id, text);
    texts.marked.set(part.id, list.map((s) => s.marked).filter(Boolean).join(" "));
    texts.keyed.set(part.id, list.map((s) => s.keyed).join(" "));
    for (const [i, s] of list.entries()) {
      for (const key of s.reading.cites) cited.add(key);
      // Every figure of a relation in one sentence states that relation, cited or not.
      for (const x of c.e.relations) if (x.atoms.every((key) => s.reading.slots.includes(key))) used.add(x.key);
      if (!s.locked) own += countWords(s.rendered);
      if (leadNamed(s.reading.text) === "dcf" || s.reading.cites.some((k) => c.statements.get(k)?.kind === "lead") && c.e.lead === "dcf") dcfLead ??= s.where;
      const found = check(s, list[i - 1] ?? null, c, used);
      for (const f of found) if (f.level === "block") add(f.rule, s.where, f.reason, s.rendered);
      const open = found.filter((f) => f.level === "flag");
      if (open.length) flags.push(flagOf(s, open, c));
      if (s.rendered) sentences.push({ id: s.id, where: s.where, rendered: s.rendered, slotted: s.slotted, locked: s.locked, cites: s.cites });
    }
  }

  // Caveats: printed by code from the statements the writer cites; every one a relation requires must be there.
  const kept = caveats.filter((keys) => keys.length);
  kept.forEach((keys, i) => sentences.push({ id: `c${i + 1}`, where: `caveat ${i + 1}`, rendered: keys.map((k) => c.printed.get(k)).join(" "), slotted: keys.map((k) => `[${c.ids.name(k)}]`).join(""), locked: true,
    cites: keys.map((k) => ({ name: c.ids.name(k), key: k, text: c.printed.get(k)! })) }));
  const required = new Map<string, string[]>();
  const need = (key: string, by: string) => required.set(key, [...(required.get(key) ?? []), by]);
  for (const key of new Set([...used, ...cited])) for (const caveat of c.relations.get(key)?.requiredCaveats ?? []) need(caveat, c.ids.name(key));
  const reliability = dcfLead ? c.e.statements.find((s) => s.kind === "reliability") : undefined;
  if (reliability) need(reliability.key, `calling the DCF the lead method (${dcfLead})`);
  for (const [key, by] of required) if (!kept.flat().includes(key)) add("missing-caveat", "caveats", `Add [${c.ids.name(key)}] to the caveats: ${by.slice(0, 3).join(", ")}${by.length > 3 ? " and others" : ""} require it.`);
  const limits = limitations(c.e);
  const most = Math.max(SLOT_SHAPE.maxCaveats, required.size);
  if (limits.length && !kept.length) add("caveats", "caveats", `No caveats: give at least one of the limitations, ${limits.map((x) => `[${x}]`).join(", ")}, as its citation alone.`);
  if (kept.length > most) add("caveats", "caveats", `${kept.length} caveats: give at most ${most}, the ones that matter.`);

  // What is left of an edited memo is measured on its paragraphs alone (EDITED_SHAPE, below).
  if ((!saved && own < SLOT_SHAPE.minWords) || own > SLOT_SHAPE.maxWords) add("length", "memo", `${own} words of your own: write ${SLOT_SHAPE.targetWords[0]} to ${SLOT_SHAPE.targetWords[1]}, ${SLOT_SHAPE.paragraphWords[0]} to ${SLOT_SHAPE.paragraphWords[1]} a paragraph (headline, summary, headings and paragraphs count; what code prints does not).`);
  const printedCaveats = kept.map((keys) => keys.map((k) => c.printed.get(k)).join(" "));
  const memo: Memo = assemble(texts.rendered, draft, printedCaveats);
  // The shape a published memo is held to (checks.ts), on the memo as it would publish: for a draft, a body of at least
  // 300 words above all; for a saved memo, which a reviewer may have cut, EDITED_SHAPE. A company with no limitation to
  // print is the one other difference: there is nothing to ask the writer for.
  if (!problems.some((p) => ["shape", "length", "caveats", "unknown-slot"].includes(p.rule))) {
    for (const detail of shapeProblems(memo.caveats.length ? memo : { ...memo, caveats: ["-"] }, saved ? EDITED_SHAPE : undefined)) add(/words|characters/.test(detail) ? "length" : "shape", "memo", `${detail}.`);
  }
  const all = [...new Set([...cited, ...used, ...kept.flat()])].sort();
  return {
    ok: problems.length === 0, problems, flags, sentences,
    keyed: { evidence: c.digest, ...assemble(texts.keyed, draft, kept.map((keys) => keys.map((k) => `[[${k}]]`).join(""))) },
    memo, text: assemble(texts.marked, draft, kept.map((keys) => keys.map((k) => c.marked.get(k)).join(" "))),
    words: own, evidence: c.digest,
    cites: { relations: all.filter((k) => c.relations.has(k)), statements: all.filter((k) => c.statements.has(k)), watch: all.filter((k) => !c.relations.has(k) && !c.statements.has(k)) },
  };
}

/** A size word code took out of a draft: which, and where. */
export interface Narrowed { where: string; words: string; sentence: string }

/**
 * A draft without the size words its relations do not bear out: "well below" where the relation says "below", both
 * figures printed beside it. Taking the word out only narrows the claim, the direction is checked, and it spares a
 * retry or an edit for a word. Nothing else in the draft changes, and a draft that cannot be read comes back as it was.
 */
export function narrowSizes(candidate: unknown, e: MemoEvidence, options: SlotOptions = {}): { draft: unknown; narrowed: Narrowed[] } {
  const same = { draft: candidate, narrowed: [] };
  try {
    const c = contextOf(e, options);
    const read = readDraft(candidate);
    if ("problem" in read || (candidate as Record<string, unknown>).evidence !== undefined) return same;
    const narrowed: Narrowed[] = [];
    const texts = new Map(partsOf(read.draft).map((part) => {
      const keyed = part.kind === "caveat" ? null : toKeyed(part.keyed, false, c, () => {});
      const list = keyed === null ? [] : sentencesOf({ ...part, keyed }, c);
      const now = list.map((s, i) => {
        if (s.locked) return s.keyed;
        const { text } = s.reading;
        const earlier = list[i - 1];
        // Last first, so an earlier word keeps its place.
        return comparisons(s.reading, earlier && !earlier.locked ? earlier.reading : null, c, new Set()).flatMap((f) => (f.narrow ? [f.narrow] : [])).sort((a, b) => b.at - a.at).reduce((all, { words, at }) => {
          const count = (whole: string) => whole.split(words).length - 1;
          const parts = all.split(words);
          // The nth of these words in the sentence as it is checked is the nth as it was written, or it stays.
          if (count(text) !== count(s.keyed)) return all;
          const n = count(text.slice(0, at)) + 1;
          narrowed.unshift({ where: s.where, words, sentence: s.rendered });
          return parts.slice(0, n).join(words) + parts.slice(n).join(words).replace(/^\s+/, "");
        }, s.keyed);
      });
      return [part.id, now.some((text, i) => text !== list[i]!.keyed) ? slotted(now.join(" "), c) : part.keyed];
    }));
    return narrowed.length ? { draft: assemble(texts, read.draft, read.draft.caveats), narrowed } : same;
  } catch {
    return same;
  }
}

/** The limitations a draft gives as caveats, read before its body is: a caveat is printed once. */
function caveatsIn(draft: SlotDraft, saved: boolean, c: Context): Set<string> {
  const keys: string[] = [];
  for (const part of partsOf(draft).filter((p) => p.kind === "caveat")) keys.push(...caveatOf(part, toKeyed(part.keyed, saved, c, () => {}) ?? "", c, keys, () => {}));
  return new Set(keys);
}

/** The limitations one caveat stands for: the statements it cites, or the one whose words it repeats. The writer's own words are not used. */
function caveatOf(part: Part, keyed: string, c: Context, already: string[], add: (rule: SlotRule, where: string, detail: string) => void): string[] {
  const statements = [...new Set([...keyed.matchAll(CITES)].map((m) => m[1]!))].filter((k) => c.statements.has(k));
  if (!statements.length) statements.push(...c.notes.filter((n) => !n.context && norm(n.text) === norm(keyed)).map((n) => n.key));
  if (!statements.length) add("caveats", part.where, "A caveat is a statement: write it as [S#] alone, and code prints it.");
  return statements.filter((k) => isCaveat(c.statements.get(k)) && !already.includes(k));
}

/** A sentence's flags, with what a reader needs beside it: the facts concerned and every relation the sentence cites. */
function flagOf(s: Sentence, found: Any[], c: Context): SlotFlag {
  const keys = [...new Set([...found.flatMap((f) => f.keys ?? []), ...s.reading.cites])];
  const text = (key: string) => { const a = c.atoms.get(key); return a ? `${a.phrase}: ${a.text}` : c.printed.get(key) ?? c.notes.find((n) => n.key === key)?.text ?? key; };
  return {
    id: s.id, where: s.where, sentence: s.rendered, slotted: s.slotted,
    reasons: found.map(({ rule, reason }) => ({ rule, reason })), evidence: keys.map((key) => ({ name: c.ids.name(key), key, text: text(key) })),
  };
}

/** The sentence checks alone, on one text of a draft in positions: no rule about the whole memo. Never throws. */
export function checkSentences(text: string, e: MemoEvidence, options: SlotOptions = {}): Pick<SlotResult, "problems" | "flags"> {
  const problems: SlotProblem[] = [];
  const flags: SlotFlag[] = [];
  try {
    const c = contextOf(e, options);
    const where = "paragraph";
    const bad = badText(text);
    const keyed = bad ? null : toKeyed(text, false, c, (detail) => problems.push({ rule: "unknown-slot", where, detail }));
    if (bad) problems.push({ ...bad, where });
    const list = keyed === null ? [] : sentencesOf({ id: "p", where, kind: "paragraph", keyed }, c);
    for (const [i, s] of list.entries()) {
      const found = check(s, list[i - 1] ?? null, c, new Set());
      for (const f of found) if (f.level === "block") problems.push({ rule: f.rule, where, detail: f.reason, sentence: s.rendered });
      if (found.some((f) => f.level === "flag")) flags.push(flagOf(s, found.filter((f) => f.level === "flag"), c));
    }
  } catch (error) {
    problems.push(...fault("", error).problems);
  }
  return { problems, flags };
}

/** A passing memo as it is saved beside its plain text: what was reviewed, its template and its figures' sources. Throws where the two do not agree. */
export function slotRecord(result: SlotResult, e: MemoEvidence): SlotRecord {
  if (!result.ok || !result.keyed || !result.memo || !result.text) throw new Error("Only a memo that passes its checks is saved");
  // The evidence is parsed from a file in the lane: a source keeps the order its fields have there.
  const figures = slotFigures(result.text, slotView(e));
  const problem = slotMemoProblem(result.memo, { text: result.text, figures });
  if (problem) throw new Error(`The memo cannot be saved: ${problem}`);
  return { keyed: result.keyed, text: result.text, figures };
}

/** Renders a saved memo against the evidence it names. Null when the evidence is another object, or any key is unknown. */
export function renderKeyed(keyed: KeyedMemo, e: MemoEvidence): Memo | null {
  const result = keyed?.evidence ? checkSlotDraft(keyed, e) : null;
  return result && !result.problems.some((p) => p.rule === "unknown-slot") ? result.memo : null;
}

// ── The reviewer's edits ────────────────────────────────────────────────────

/** One reviewer decision on a sentence of `SlotResult.sentences`. A sentence left out is kept. */
export interface SlotEdit {
  id: string;
  action: "keep" | "delete" | "replace";
  /** The replacement, in slots and citations by number, as the reviewer was shown them. */
  text?: string;
}

const FUNCTION_WORDS = new Set(("a an the and or of to in on at by for with from as is are was were be been being has have had do does did it its this that these those their they them there here " +
  "which who whose what when where how such own other another some any each per into also still yet then than may might could can would about one same itself").split(" "));
const QUALIFIERS = new Set("not no never cannot nor neither without may might could would can only partly partially some unless if nearly almost about around roughly".split(" "));
const HEDGES = new Set("may might could perhaps possibly".split(" "));
const stem = (word: string) => word.replace(/['’]s?$/, "").replace(/(?:ies|es|s|ed|ing|ly)$/, "");
const wordsOf = (text: string) => text.toLowerCase().replace(CITES, " ").replace(SLOTS, " ").replace(/n['’]t\b/g, " not").split(/[^\p{L}'’-]+/u).filter(Boolean);
/** Each qualifier with the word it governs: "does not close" is not → clos. */
const governed = (words: string[]) => words.flatMap((w, i) => (QUALIFIERS.has(w) ? [stem(words.slice(i + 1).find((x) => !FUNCTION_WORDS.has(x) && !QUALIFIERS.has(x)) ?? "")] : []));

/** Words that limit a claim or give it its sign: an edit never drops one. */
const LIMITS_A_CLAIM = new Set(("not no never cannot nor neither without only unless until except if although though however despite may might could would can partly partially mostly some most many almost nearly about around roughly " +
  "least short outside beyond out reference positive negative loss losses profit gain gains minus below zero downside nothing none nobody nowhere alone").split(" "));
/** Words that turn a claim round, doubt it or make it small: "the evidence hardly supports the price", "we doubt that ...". */
const DOUBTS_A_CLAIM = new RegExp(String.raw`^(?:hardly|barely|scarcely|rarely|seldom|unlikely|little|less|few|fewer|too|doubt\w*|lack\w*|fail\w*|den(?:y|ies|ied)|reject\w*|question\w*|disput\w*|disagree\w*|insufficient\w*|inadequate\w*|wrong\w*|false\w*|untrue`
  + String.raw`|s[ck]eptic\w*|unconvinc\w*|implausibl\w*|improbabl\w*|impossib\w*|absurd\w*|premature\w*|myths?|misconceptions?|fallac\w*|stretch|contradict\w*|refut\w*|undermin\w*|undercut\w*|weak\w*|poor(?:ly)?|modest(?:ly)?|slight(?:ly)?|mild(?:er|ly)?|limited|thin(?:ly)?|tentative\w*|partial|overstat\w*|exaggerat\w*|mislead\w*|mistak\w*|incorrect\w*|inaccurate\w*|unproven|untested|unwarranted|unjustified)$`);
const kept = (words: string[]) => words.filter((w) => LIMITS_A_CLAIM.has(w) || DOUBTS_A_CLAIM.test(w));
/** What a claim is measured against. Without it "cheap beside Walmart" is "cheap". */
const MEASURED_AGAINST = /^(?:beside|against|versus|relative|compared)$/;
/** Where a claim holds. Without it "supported in the upside case" is "supported". */
const HOLDS_WHERE = /\b(?:in|under|on|at|by) (?:(?:the|our|its|an?|one) )?(?:[\w-]+ )?(?:cases?|scenarios?|theory|principle|paper|part|best|isolation|glance|sight|itself)\b/gi;
/** Words that say whose claim it is, or that it is only supposed: "the forecast assumes margins will recover". */
const FRAMES_A_CLAIM = /^(?:assum\w*|suppos\w*|expect\w*|imagin\w*|claim\w*|argu\w*|believ\w*|think\w*|hop(?:e|es|ing)|say|says|said|suggest\w*|appears?|seems?|looks?|critics?|bulls?|bears?)$/;

/** Where one clause of a sentence ends and another begins, so that either could stand alone. "But" and "although" qualify what they follow. */
const JOINT = /^(?:,? (?:and|while|whereas|so) |; )/i;
const FINITE = /\b(?:is|are|was|were|has|have|had|does|do|did|can|could|will|would|implies|assumes?|gives?|puts?|sits?|stands?|takes?|falls?|rises?|requires?|leaves?|reach(?:es)?|exceeds?|yields?|starts?|ends?|makes?|accounts?|pays?|earns?|trades?|remains?|comes?)\b/i;
/** Any verb these memos are written with, to tell a sentence from a name: wider than FINITE, for a heading's "needs", "favours" or "tests". */
const FINITE_OR_OTHER = new RegExp(String.raw`${FINITE.source}|\b(?:must|should|may|might|cannot|needs?|asks?|wants?|favou?rs?|tests?|decides?|offers?|points?|supports?|shows?|leans?|rests?|depends?|hinges?|turns?|rel(?:y|ies)|drives?|sets?|holds?|carr(?:y|ies)|looks?|seems?|appears?|beats?|lags?|leads?|matters?|says?|tells?|argues?|explains?|limits?|caps?|covers?|clears?|misses|buys?|costs?|runs?|works?|fits?|bears?|backs?|sides?|prefers?|narrows?|widens?|slips?|fades?|slows?|grows?|expects?|demands?|hides?|flatters?|understates?|overstates?|outruns?|outpaces?|moves?|imply|think|trust|weigh|agrees?|disagrees?|brackets?|straddles?|reads?|sees?|finds?|keeps?|adds?|cuts?|lifts?)\b`, "i");
/** Words that tie the two halves of a sentence together. */
const TIED = /\b(?:both|either|neither|whether|between|not only|if|unless|although|though|each|together|combined|respectively)\b/i;
const bare = (keyed: string) => tidy(keyed.replace(CITES, "")).replace(/[.!]$/, "").trim();
/** What follows only gives the reason for the clause before it, which says the same without one. */
const REASON = /^(?:, because |: |; )/i;
/** Whether an edit cuts a sentence at the reason it gives for itself, word for word: "We still prefer the cash-flow view, because ...". */
const cutsReason = (old: string, next: string) => bare(old).startsWith(bare(next)) && REASON.test(bare(old).slice(bare(next).length)) && FINITE_OR_OTHER.test(bare(next));

/**
 * What an edit cut from the front of its sentence that may govern the rest, or null. "We are skeptical that", "Nothing in"
 * and "The evidence contradicts the view that" each turn the words after them round, and no list of such openings ends. So a
 * replacement opens as its sentence did. It may lose a whole clause before ", so" or ", and", or one of two subjects
 * ("Peers and sponsors point below the price").
 */
function openingCut(old: string, next: string, lent: Set<string>): string | null {
  const start = (text: string) => bare(text).replace(/^(?:the|an?)\s+/i, "");
  const [was, is] = [start(old), start(next)];
  const first = (text: string) => wordsOf(text)[0] ?? "";
  if (!first(is) || first(was) === first(is)) return null;
  if (!wordsOf(was).includes(first(is))) return lent.has(stem(first(is))) ? null : was.split(/\s+/).slice(0, 4).join(" ");
  const at = was.search(new RegExp(String.raw`(?<![\p{L}'’-])${first(is)}(?![\p{L}-])`, "iu"));
  const gone = was.slice(0, Math.max(0, at)).replace(/\b(?:the|an?)\s+$/i, "");
  const governs = wordsOf(gone).some((w) => /^(?:that|whether|if|unless|although|though|because|since|when)$/.test(w) || FRAMES_A_CLAIM.test(w)) || kept(wordsOf(gone)).length > 0;
  const clause = /(?:,? (?:so|and|while|whereas|but)|;|:)\s*$/i.test(gone) && FINITE_OR_OTHER.test(gone);
  const subject = /^(?:[\p{L}&.'’-]+,? ){1,3}and $/iu.test(gone) && !FINITE_OR_OTHER.test(gone);
  return !gone || (!governs && (clause || subject)) ? null : gone.trim();
}

/** "The price is not low because the forecast is cautious", cut to "The price is not low": what followed was in the reach of the "not". */
function negationCut(old: string, next: string): boolean {
  const rest = bare(old).startsWith(bare(next)) ? bare(old).slice(bare(next).length) : "";
  return /^ (?!(?:and|while|whereas) )/i.test(rest) && /\b(?:not|never|no|nor|neither|cannot|hardly|without)\b|n['’]t\b/i.test(bare(next));
}

/** Whether an edit takes out a "that" and keeps words from the clause it opened: "supports the view that the price is high" is not "supports the price". */
function clauseLost(had: string[], mine: string[]): boolean {
  const opens = (words: string[]) => words.filter((w) => w === "that" || w === "whether").length;
  if (opens(mine) >= opens(had)) return false;
  const kept = new Set(mine.filter((w) => !FUNCTION_WORDS.has(w)));
  const same = had.findIndex((w, i) => w !== mine[i]);
  return had.slice(Math.max(same, had.findIndex((w, i) => i >= same && (w === "that" || w === "whether")))).some((w) => kept.has(w));
}

/**
 * Why a replacement of a sentence with a figure in it is refused, or null. Nobody reads the memo after an edit, and a
 * figure's meaning is in the words around it, so those words stay: the replacement is the sentence itself, or the
 * sentence less one or more whole clauses at its end, each with a subject and a verb of its own.
 */
function clauseCut(old: string, next: string): string | null {
  const [was, is] = [bare(old), bare(next)];
  if (was === is) return null;
  const say = (why: string) => `A sentence with a figure can only lose whole clauses at its end, with the rest word for word: ${why}. Delete the sentence, or reject.`;
  if (!was.startsWith(is)) return say("these are not its own words in its own order");
  const joint = JOINT.exec(was.slice(is.length));
  if (!joint) return say("the cut falls inside a clause");
  const gone = was.slice(is.length + joint[0].length);
  const verb = FINITE.exec(gone);
  if (!FINITE.test(is) || !verb || !/\w/.test(gone.slice(0, verb.index)) || /\{/.test(gone.slice(0, verb.index))) return say("what is left or what is cut is no sentence of its own");
  if (TIED.test(is) || TIED.test(gone)) return say("its two halves belong together");
  if (kept(wordsOf(gone)).length) return say(`the cut drops "${kept(wordsOf(gone))[0]}", which limits the claim`);
  // "Growth is {F1} and the margin is {F2} in the first year": the period may belong to both.
  const after = gone.split("}");
  const names = named(plain(after.at(-1)!));
  if (after.length > 1 ? /\w/.test(after.at(-1)!) : names.time || names.case) return say("the words after the last figure may belong to the part that stays");
  return null;
}

/** A sentence that leans on the one before it: "It is ...", "Even this is ...", "The upside case does too." */
const LEANS_BACK = new RegExp(String.raw`^(?:(?:even|but|yet|and|so|still|at|on|in|for|with|by|from|against|under|of|only|all|then)\s+)*(?:it|this|that|these|those|they|them|such|both|neither|either|each|none|the (?:same|former|latter|other|others|opposite|reverse|second))\b|^(?:so|nor) (?:does|do|did|is|are|has|have|can|will)\b|\b(?:does|do|did|is|are|was|were|has|have|can|will)\s+(?:too|so|not|as well|likewise)\s*[.!]?$|\b(?:too|as well|likewise)\s*[.!]?$`, "i");

/**
 * Looser than LEANS_BACK, for a sentence whose neighbour code took out with nobody looking: a conclusion that has lost
 * its premise ("So the price ..."), or "that pace" further in ("does not need that opening pace").
 */
const LEANS_LOOSELY = /^(?:so|thus|therefore|hence|accordingly|consequently|as a result|for that reason)\b|\b(?:this|these|those|such)\s+(?!(?:is|are)\b)\w|\b(?:to|than|at|for|of|on|with|beyond|below|above|from|by|in|against|let|need|give|see|read|treat|outweigh)\s+that\b(?!\s+(?:the|a|an|is|are|we|it|its)\b)/i;
/** Its object is what came before: "The price depends on it", "The price requires that recovery". */
const POINTS_AT = new RegExp(String.raw`^(?:(?!\b(?:and|but|which|that|if|when|because|while|as|than|where|whose|who)\b)[^,;:])*?\b(?:it|them|this|that|these|those)(?=\s*(?:[.,;:!?]|$)|\s+(?:to|in|for|from|at|on|with|by|before|after|until|over|even|too|alone|instead|today|yet|now)\b)`
  + String.raw`|\b(?:need|requir|assum|tak|mak|reach|leav|reflect|deliver|repeat|sustain|earn|support|justif|explain|match|beat|reject|doubt|accept|share|dispute)\w*\s+that\s+(?:[\w-]*[^s\s]\s+)?[\w-]+(?=\s*(?:[.,;:!?]|$)|\s+(?:in|on|at|for|to|of|from|by|with|before|after)\b)`, "i");
/** What limits or answers the sentence before it: "But ...", "The exception is ...", "We give this less weight". */
const HOLDS_BACK = /^(?:but|yet|still|however|even so|that said|only|except|although|though|nonetheless|nevertheless|instead|conversely|by contrast|on the other hand)\b|\bexceptions?\b/i;
const TAKES_SIDE = /\bwe\b(?:\s+[\w'’]+){0,4}?\s+(?:side|prefer|favou?r|weigh|trust|reject|discount|disagree|outweigh|back|stand|keep our)\b|\b(?:less|more|little|no|most) weight\b|\bour (?:view|preference|judg?ement) (?:is|stays|remains|holds)\b/i;

/** The other side's case, put by the memo: "the strongest case against us is ...". Taking it out leaves the memo's own view. */
const THEIR_CASE = /\b(?:case|argument|point|objection|evidence)s? against (?:us|our|this|that)\b/i;
/** The sentence before an answer, where it speaks for the other side or for the price. */
const OBJECTS = /\b(?:supports?|supported|justif(?:y|ies|ied)|defensible|defends?|backs?|underpins?|vindicates?|rebut\w*|objections?|counter\w*|challeng\w*|argues?|argument|case) ?\b/i;
const ANSWERS = /^(?:but|yet|still|however|even so|that said|nonetheless|nevertheless|instead|by contrast|on the other hand)\b/i;

/** It says the other side is wrong without a "but" or a "we": "The DCF tells a different story." */
const DIFFERS = /\b(?:different|opposite|other|another)\s+(?:story|picture|answer|view|conclusion|direction|verdict|reading|result|way)\b|\b(?:disagrees?|contradicts?|contradicted|otherwise|outweigh\w*|says? no)\b/i;
/** It speaks for the price, or puts the case against the memo's own view. */
const FOR_THE_PRICE = /\b(?:supports?|supported|justif(?:y|ies|ied)|defends?|defensible|backs?|underpins?|vindicates?|favou?rs?)\b[^.;:]{0,40}\b(?:price|quote|market|shares|stock)\b|\bobjections?\b|\brebut\w*/i;
const objects = (s: Sentence) => (FOR_THE_PRICE.test(s.reading.text) || THEIR_CASE.test(s.reading.text)) && !TAKES_SIDE.test(s.reading.text) && !/\b(?:no|not|nor|never|neither|hardly|little|cannot|fails?|without|nothing|none)\b|n['’]t\b/i.test(s.reading.text);
/** A "but" or a "still" answers the sentence it follows, and nothing further back. */
const replies = (s: Sentence, before: Sentence | undefined) => TAKES_SIDE.test(s.reading.text) || DIFFERS.test(s.reading.text) || (ANSWERS.test(s.reading.text) && !!before && objects(before));

/**
 * An objection that stays in a section while everything that answered it there has gone, whoever took it out and whichever
 * paragraph it was in. `left` says whether a sentence stays. One that says whose it is ("the strongest case against us")
 * reads as the other side's with or without a reply, so only the replies before the next objection are its own.
 */
function unanswered(section: Sentence[], left: (s: Sentence) => boolean): { objection: Sentence; answer: Sentence } | null {
  for (const [i, objection] of section.entries()) {
    if (!left(objection) || !objects(objection)) continue;
    const after = section.slice(i + 1);
    const next = THEIR_CASE.test(objection.reading.text) ? after.findIndex(objects) : -1;
    const said = (next < 0 ? after : after.slice(0, next)).filter((s, j) => !s.locked && !objects(s) && replies(s, section[i + j]));
    if (said.length && !said.some(left)) return { objection, answer: said[0]! };
  }
  return null;
}

/**
 * Whether the memo needs this sentence, which its reviewer deleted: it is the answer to what stays before it, or the
 * side the summary takes. Without it the objection would stand as the memo's own view.
 */
function answers(s: Sentence, before: Sentence | null, sameParagraph: boolean): boolean {
  if (THEIR_CASE.test(s.reading.text)) return false;
  const side = TAKES_SIDE.test(s.reading.text);
  if (s.kind === "summary" && side) return true;
  if (!before) return false;
  return (side && sameParagraph) || ((side || ANSWERS.test(s.reading.text)) && OBJECTS.test(before.reading.text) && !TAKES_SIDE.test(before.reading.text));
}

const root = (word: string) => stem(word.toLowerCase());
/** One word from another: recover, recovery, recoveries. */
const akin = (a: string, b: string) => { const [x, y] = [root(a), root(b)]; let n = 0; while (n < x.length && x[n] === y[n]) n++; return x === y || (n >= 5 && n >= Math.min(x.length, y.length) - 1); };
/** Names the whole memo uses, which no one sentence brings in. */
const USUAL = new Set(("company business market model forecast forecasts case cases valuation valuations value values multiple multiples range ranges group period year years quarter filing assumption assumptions evidence figure figures " +
  "shares stock price prices record history rate margin margins growth revenue earnings profit profits cash flows sponsor buyer buyers investor investors peers deals median medians result results").split(" "));

/** "The recovery is central": a thing the sentence now gone brought in, and nothing left before it does. */
function namesWhatIsGone(text: string, gone: string, before: string): boolean {
  const [lost, had] = [wordsOf(gone), wordsOf(before)];
  return [...text.matchAll(/\bthe ([a-z][a-z'’-]{4,})/gi)].some(([, word]) => {
    const w = word!.toLowerCase();
    return !USUAL.has(w) && !Object.keys(named(w)).length && lost.some((x) => x.length > 4 && akin(x, w)) && !had.some((x) => x.length > 4 && akin(x, w));
  });
}

/** "Our base case averages {F21} and ends at {F22}": of what, only the sentence now gone said, for neither this one nor the one left before it does. */
function rateOfWhat(s: Reading, before: Reading | null, atoms: Context["atoms"]): boolean {
  const names = named(plain(s.text)), had = named(plain(before?.text ?? "")).measure ?? [];
  return !names.measure && !names.method && s.slots.some((key) => /%\)?$/.test(atoms.get(key)?.text ?? "") && !(traitsOf(key).measure ?? []).some((m) => had.includes(m)));
}

/** A sentence code deleted after the review, or wrote anew (`now`): which, and why. Nobody chose it, so it is always on record. */
export interface AutomaticDeletion { id: string; where: string; sentence: string; why: string; now?: string }

/** Headings code can write: a topic, no claim. A section that gives what the price implies is about that; any other is about what most of its figures are. */
const TOPICS: [figures: RegExp, heading: string][] = [
  [/^dcf\.implied\.margin/, "The margin the price implies"], [/^dcf\.implied\.growth/, "The growth the price implies"], [/^peers\./, "The peer comparison"], [/^(?:deals|announcements)\./, "The deal comparison"], [/^lbo\./, "The buyout test"],
  [/^dcf\.(?:value|enterpriseValue|exitMultiple|terminal|wacc)/, "The cash flow valuation"], [/^dcf\./, "The base-case forecast"], [/^(?:company|history)\./, "The recent record"],
];
const PLAIN_HEADINGS = [...TOPICS.map(([, heading]) => heading), "Further evidence", "What remains", "Other points"];

/** The heading code gives a section whose own cannot stand: its topic, and one no other section has. */
function plainHeading(left: string[], taken: string[]): string {
  const slots = left.flatMap((text) => [...text.matchAll(SLOTS)].map((m) => m[1]!));
  const count = ([figures]: (typeof TOPICS)[number]) => slots.filter((key) => figures.test(key)).length * (/implied/.test(figures.source) ? 100 : 1);
  const free = (heading: string) => !taken.some((x) => x.trim().toLowerCase() === heading.toLowerCase());
  const topics = TOPICS.map((t) => ({ heading: t[1], n: count(t) })).filter((t) => t.n && free(t.heading)).sort((a, b) => b.n - a.n);
  return topics[0]?.heading ?? PLAIN_HEADINGS.slice(TOPICS.length).find(free)!;
}

/** "..., so we give them no weight against our view": the conclusion that a sentence and its replacement both end on, word for word. It takes the memo's side and needs no reason beside it. */
function sharedConclusion(old: string, next: string): string | null {
  const [was, is] = [old, next].map((text) => /[,;] so (we [^{},;]+)$/i.exec(bare(text))?.[1]);
  return was && was === is && TAKES_SIDE.test(was) ? `${was[0]!.toUpperCase()}${was.slice(1)}.` : null;
}
export type EditedResult = SlotResult & { automatic: AutomaticDeletion[] };

/**
 * Applies the reviewer's edits to a saved memo and checks the result as a draft. Edits are made on the slotted text, by
 * sentence. A sentence with a figure can be deleted or lose whole clauses (`clauseCut`). Any other replacement may use only the slots and citations its sentence had, and no word of substance that neither
 * the sentence nor what it cites contains: it can narrow a claim, never make one. What code printed is not editable.
 *
 * Two edits that cannot stand as given have a safe answer, and it is always to delete. A replacement of a sentence in
 * the summary or a paragraph that breaks a rule: the reviewer found the sentence wrong, so it goes. A sentence that
 * refers back to one now gone, or now shorter: it goes too. Deleting is not safe where the sentence holds back what
 * stays before it, or is the side the summary takes: without it an objection would stand as the memo's view, or a claim
 * without its exception. Then the memo fails, and so it does where the reviewer's own deletion would take the answer to
 * an objection that stays, or the summary's side. A headline is never deleted. A paragraph left empty is
 * dropped while its section keeps another.
 *
 * A section's heading can be deleted or refused with no harm to what it heads: code writes the section's topic there,
 * which claims nothing (`plainHeading`). And where a sentence and its refused replacement end on the same "so we ...",
 * that conclusion stands alone, for the writer and the reviewer both kept it word for word.
 */
export function applyEdits(keyed: KeyedMemo, edits: readonly SlotEdit[], e: MemoEvidence, options: SlotOptions = {}): EditedResult {
  const automatic: AutomaticDeletion[] = [];
  let digest = "";
  try {
    const c = contextOf(e, options);
    digest = c.digest;
    const before = checkSlotDraft(keyed?.evidence ? keyed : null, e, options);
    if (!before.keyed) return { ...before, automatic };
    if (!Array.isArray(edits) || edits.length > LIMITS.edits) return { ...failed(digest, [{ rule: "edit", where: "memo", detail: "The edits must be a list, at most one for each sentence." }]), automatic };
    const problems: SlotProblem[] = [];
    const draft = structuredClone(before.keyed) as SlotDraft;
    c.caveats = caveatsIn(draft, true, c);
    const parts = partsOf(draft).filter((p) => p.kind !== "caveat").map((p) => ({ ...p, list: sentencesOf(p, c) }));
    const known = new Map(before.sentences.map((s) => [s.id, s]));
    const done = new Set<string>();
    const texts = new Map<string, string>();
    /** Sentences whose replacement was refused, and why. */
    const refused = new Map<string, string>();
    const no = (id: string, detail: string) => { problems.push({ rule: "edit", where: known.get(id)?.where ?? "memo", detail, sentence: known.get(id)?.rendered }); };
    for (const edit of edits) {
      const target = known.get(edit?.id);
      if (!target || done.has(edit.id) || !["keep", "delete", "replace"].includes(edit.action)) { no(edit?.id, `No sentence "${String(edit?.id)}" to edit, or it is edited twice, or the action is not keep, delete or replace.`); continue; }
      done.add(edit.id);
      if (edit.action === "keep") continue;
      if (target.locked) { no(edit.id, "This sentence is printed by code from the evidence and cannot be edited or deleted."); continue; }
      const { list, kind } = parts.find((p) => p.list.some((s) => s.id === edit.id))!;
      const at = list.findIndex((s) => s.id === edit.id);
      if (edit.action === "delete") { if (kind === "heading") refused.set(edit.id, "The reviewer deleted this heading."); else texts.set(edit.id, ""); continue; }
      const next = replacement(edit.text, list[at]!, list[at - 1] ?? null, c);
      if (!("problems" in next)) texts.set(edit.id, next.keyed);
      else if (kind !== "headline") {
        const why = `Its replacement was refused: ${next.problems.map((p) => `[${p.rule}] ${p.detail}`).join(" ")}`;
        const rest = kind === "heading" ? null : sharedConclusion(list[at]!.keyed, String(edit.text));
        if (rest && !opensAQuestion(list[at]!, sentencesOf({ id: edit.id, where: target.where, kind, keyed: rest }, c)[0]!, list[at - 1] ?? null, c).length) {
          texts.set(edit.id, rest);
          automatic.push({ id: edit.id, where: target.where, sentence: target.rendered, why, now: rest });
        } else refused.set(edit.id, why);
      } else for (const p of next.problems) problems.push({ rule: p.rule, where: target.where, detail: p.detail, sentence: String(edit.text).slice(0, 400) });
    }

    const left = (s: Sentence) => texts.get(s.id) ?? s.keyed;
    const stays = (s: Sentence) => !!left(s) && !s.locked;
    /** What became of the text just before the sentence being read, and the words that went. */
    let lost = null as "deleted" | "cut" | null;
    let gone = "";
    let said = "";
    for (const [n, { kind, id, list }] of parts.entries()) {
      if (kind === "heading") continue;
      // A second paragraph can lean on the end of the first. A new section starts afresh.
      const second = id.endsWith(".p2") && n > 0;
      if (!second) lost = null;
      for (const [i, s] of list.entries()) {
        const near = list.slice(0, i).reverse().find(stays) ?? null;
        const before = near ?? (second ? parts[n - 1]!.list.filter(stays).at(-1) ?? null : null);
        const remove = (why: string) => {
          if ((before && HOLDS_BACK.test(s.reading.text)) || (near && TAKES_SIDE.test(s.reading.text)) || (kind === "summary" && TAKES_SIDE.test(s.reading.text))) {
            no(s.id, `${why} Deleting it is not safe either: it limits or answers what stays, or says which side the memo takes.`);
          } else automatic.push({ id: s.id, where: s.where, sentence: s.rendered, why });
          texts.set(s.id, "");
          [lost, gone] = ["deleted", `${lost ? gone : ""} ${s.keyed}`];
        };
        if (refused.has(s.id)) { remove(refused.get(s.id)!); continue; }
        const text = left(s);
        if (!text) {
          if (answers(s, before, near !== null)) no(s.id, "Deleting it is not safe: it answers what stays before it, or says which side the memo takes, and without it an objection would read as the memo's view. Reject the memo instead.");
          [lost, gone] = ["deleted", `${lost ? gone : ""} ${s.keyed}`];
          continue;
        }
        const [now] = text === s.keyed ? [s] : sentencesOf({ id: s.id, where: s.where, kind: s.kind, keyed: text }, c);
        // What code prints stands on its own, and may print nothing here: the sentence after it still follows the one before.
        if (now?.locked) continue;
        // A sentence that leaned on one now gone, or now shorter, says something else.
        if (lost && now && (LEANS_BACK.test(now.reading.text) || POINTS_AT.test(now.reading.text) || (lost === "deleted" && LEANS_LOOSELY.test(now.reading.text)) || namesWhatIsGone(now.reading.text, gone, said) || rateOfWhat(now.reading, before?.reading ?? null, c.atoms))) { remove("It refers back to a sentence that is gone or cut."); continue; }
        [lost, gone] = text !== s.keyed && bare(text) !== bare(s.keyed) ? ["cut", s.keyed.replace(bare(text), " ")] : [null, ""];
        said += ` ${text}`;
      }
    }
    const sections = draft.sections.map((_, i) => ({ heading: parts.find((p) => p.id === `s${i + 1}.h`)!.list, body: parts.filter((p) => p.id.startsWith(`s${i + 1}.p`)).flatMap((p) => p.list) }));
    for (const { body } of sections) {
      const open = unanswered(body, stays);
      if (open && !problems.some((p) => p.sentence === open.answer.rendered)) no(open.answer.id, `Without it nothing answers "${open.objection.rendered.slice(0, 160)}", which would read as the memo's view. Reject the memo instead.`);
    }
    for (const { heading: [heading], body } of sections) {
      if (!heading || !refused.has(heading.id)) continue;
      const now = plainHeading(body.filter(stays).map(left), sections.flatMap((x) => (x.heading[0] && x.heading[0] !== heading ? [left(x.heading[0])] : [])));
      texts.set(heading.id, now);
      automatic.push({ id: heading.id, where: heading.where, sentence: heading.rendered, why: refused.get(heading.id)!, now });
    }
    const joined = new Map(parts.map((p) => [p.id, p.list.map(left).filter(Boolean).join(" ")]));
    const next = assemble(joined, draft, draft.caveats);
    // What is left of a paragraph may be a citation that prints nothing there: it is as empty as one with no text.
    const prints = (id: string) => parts.find((p) => p.id === id)!.list.some((s) => left(s) && (!s.locked || s.rendered));
    next.sections = next.sections.map((s, i) => {
      const full = s.paragraphs.filter((_, j) => prints(`s${i + 1}.p${j + 1}`));
      return { ...s, paragraphs: full.length ? full : s.paragraphs };
    });
    const after = checkDraft(next, true, c);
    const all = [...problems, ...after.problems.filter((p) => !problems.some((q) => q.rule === p.rule && q.where === p.where))];
    return { ...after, problems: all, ok: all.length === 0, automatic };
  } catch (error) {
    return { ...fault(digest, error), automatic };
  }
}

/** What the checks say of a sentence as edited and did not say before. Nobody reads the memo after this, so an edit may not leave a sentence that would need reading for a new reason. */
function opensAQuestion(old: Sentence, next: Sentence, earlier: Sentence | null, c: Context): Any[] {
  const rules = new Set(check(old, earlier, c, new Set()).map((f) => f.rule));
  return check(next, earlier, c, new Set()).filter((f) => f.level === "block" || !rules.has(f.rule));
}

function replacement(text: unknown, old: Sentence, earlier: Sentence | null, c: Context): { keyed: string } | { problems: { rule: SlotRule; detail: string }[] } {
  const out: { rule: SlotRule; detail: string }[] = [];
  const no = (detail: string, rule: SlotRule = "edit") => { out.push({ rule, detail }); };
  if (typeof text !== "string" || !text.trim()) return { problems: [{ rule: "edit", detail: "A replacement needs its text." }] };
  const bad = badText(text);
  if (bad) return { problems: [bad] };
  const keyed = toKeyed(text.trim(), false, c, (detail) => no(detail, "unknown-slot"));
  if (keyed === null) return { problems: out };
  const list = sentencesOf({ id: old.id, where: old.where, kind: old.kind, keyed }, c);
  const next = list[0]!;
  if (list.length !== 1) no("A replacement is one sentence: an edit adds none.");
  if (next.locked) no("A replacement needs words of its own.");
  // The next sentence follows on the same line: without its full stop the two would run together.
  const ends = (whole: string) => /[.!?]["'”’)]*$/.test(tidy(whole.replace(CITES, "")).trim());
  if (ends(old.keyed) && !ends(keyed)) no("A replacement ends with a full stop, as its sentence did.");
  const tail = (words: string[]) => words.at(-1) ?? "";
  if (!old.reading.slots.length && FUNCTION_WORDS.has(tail(wordsOf(keyed))) && tail(wordsOf(keyed)) !== tail(wordsOf(old.keyed))) no(`A replacement cannot end on "${tail(wordsOf(keyed))}": that is no whole sentence.`);
  if (TAKES_SIDE.test(old.reading.text) && !TAKES_SIDE.test(next.reading.text) && !THEIR_CASE.test(old.reading.text)) no("The edit drops the side the memo takes: delete the sentence, or reject.");
  const over = (mine: string[], had: string[]) => mine.filter((k, i) => mine.slice(0, i + 1).filter((x) => x === k).length > had.filter((x) => x === k).length);
  for (const key of new Set([...over(next.reading.slots, old.reading.slots), ...over(next.reading.cites, old.reading.cites)])) no(`${c.ids.name(key)} is not in the sentence being replaced: an edit adds no figure and no citation.`);
  if (old.reading.slots.length) {
    const refused = clauseCut(old.keyed, keyed);
    if (refused) no(refused);
  }
  if (/[?]/.test(text) || /\b(?:unclear|not clear|uncertain|an open question)\s+(?:whether|if|how|why)\b|\bquestion is (?:whether|how|if|why)\b/i.test(text) && !/\bwhether\b/i.test(old.rendered)) {
    if (!/\?/.test(old.rendered)) no("The edit adds a question: narrow or delete an unsupported claim instead of asking about it.", "question");
  }
  const had = wordsOf(old.keyed);
  const mine = wordsOf(keyed);
  const stems = had.map(stem);
  const lent = new Set(wordsOf(old.reading.cites.map((k) => c.printed.get(k) ?? "").join(" ")).map(stem));
  if (old.kind === "heading" || old.kind === "headline") {
    if (FINITE_OR_OTHER.test(bare(old.keyed)) && !FINITE_OR_OTHER.test(bare(keyed))) no("Without its verb it names a subject and says nothing of it.");
  }
  const added = mine.filter((w) => !FUNCTION_WORDS.has(w) && !stems.includes(stem(w)) && !lent.has(stem(w)));
  if (added.length) no(`"${[...new Set(added)].join(", ")}": an edit adds no claim. New words may come only from a relation or statement the sentence already cites.`);
  // A hedge in place of a claim the evidence does not support leaves the claim standing.
  const hedges = mine.filter((w) => HEDGES.has(w) && !had.includes(w));
  if (hedges.length) no(`"${hedges.join(", ")}": an edit does not hedge an unsupported claim. Narrow it to what the evidence says, or delete it.`);
  // Dropping "not" or "may" from a claim that stays, or adding "not" to one, makes another claim.
  const [was, is] = [governed(had), governed(mine)];
  const free = (words: string[], bound: string[], w: string) => Math.max(0, words.filter((x) => stem(x) === w).length - bound.filter((x) => x === w).length);
  if (was.some((w) => w && free(mine, is, w) > free(had, was, w)) || (over(is, was).length && mine.some((w) => /^(?:not|no|never|cannot|nor|neither|without)$/.test(w)) && !had.some((w) => /^(?:not|no|never|cannot|nor|neither|without)$/.test(w)))) no("The edit changes what a word such as \"not\", \"may\" or \"only\" applies to, which makes another claim.");
  // Cut at its end and otherwise word for word, a sentence keeps every word that framed what stays.
  const framed = bare(old.keyed).startsWith(bare(keyed)) ? [] : had.filter((w) => FRAMES_A_CLAIM.test(w));
  if (!cutsReason(old.keyed, keyed)) {
    const places = [...bare(old.keyed).matchAll(HOLDS_WHERE)].map((m) => m[0].toLowerCase()).filter((x) => !bare(keyed).toLowerCase().includes(x));
    const lost = [...[...kept(had), ...framed, ...had.filter((w) => MEASURED_AGAINST.test(w))].filter((w) => !mine.includes(w)), ...places];
    if (lost.length) no(`The edit drops "${lost[0]}", which limits the claim: delete the sentence, or reject.`);
  }
  const front = openingCut(old.keyed, keyed, lent);
  if (front) no(`The edit drops "${front}" from the front, and the rest may hang on it: delete the sentence, or reject.`);
  else if (negationCut(old.keyed, keyed)) no("The edit cuts words that a \"not\" before them applies to, which makes another claim: delete the sentence, or reject.");
  else if (clauseLost(had, mine)) no("The edit takes out a \"that\" and keeps words of the clause it opened, which can turn a claim round.");
  let from = 0;
  for (const w of mine.map(stem).filter((w) => stems.filter((x) => x === w).length === 1 && !FUNCTION_WORDS.has(w))) {
    const at = stems.indexOf(w);
    if (at < from && !lent.has(w)) { no("The edit puts the sentence's own words in another order, which can turn a claim round."); break; }
    from = Math.max(from, at);
  }
  for (const f of opensAQuestion(old, next, earlier, c)) no(f.reason, f.rule);
  return out.length ? { problems: out } : { keyed };
}

// ── The writer's retry ──────────────────────────────────────────────────────

/** What blocks, for the writer's single retry: data, for a problem quotes the draft it is in. */
export const retryProblems = (problems: readonly SlotProblem[]) =>
  (Array.isArray(problems) ? problems : []).map(({ rule, where, sentence, detail }: SlotProblem) => ({ rule, where, ...(sentence ? { sentence } : {}), detail }));
