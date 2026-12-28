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
//   to trade, a pasted context note, a headline that would fit any company, a missing required caveat, and a figure used
//   without the statement it misleads without. The memo as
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
import { MULTIPLE_LABEL } from "../../src/engines/comps/engine";
import { SLOT, type Atom, type Statement } from "../../src/workspace/memoAtoms";
import type { MemoEvidence, Relation } from "../../src/workspace/memoRelations";
import { slotFigures, slotMemoProblem, type Cleared, type SlotRecord } from "../../src/workspace/slotMemo";
import { memoDigest, unread } from "./allowed.mjs";
import { shapeProblems } from "./checks";
import { asPresent, brackets, entryPrice, exitMultiple, takesSide, trailing, type BasisRule } from "./slotBasis";
import { claims, leadNamed, norm, stockHeadline, type ClaimBook, type ClaimRule } from "./slotClaims";
import { attributed, exceptions, offerValues, pairs, signs, type FactRule } from "./slotFacts";
import { comparisons, labels, medianRange, moves, plain, titleComparisons, type FigureRule, type Finding, type Reading } from "./slotFigures";

export const SLOT_SHAPE = {
  sections: 4, paragraphs: 2, minWords: 360, maxWords: 560, targetWords: [380, 480], paragraphWords: [40, 45], maxCaveats: 4, headlineWords: 20, headingWords: 8,
} as const;

/**
 * The least a memo may have left after its review: a reviewer's deletion is not the writer's shortfall. A draft has
 * `SHAPE.minWords` in its paragraphs (checks.ts). At one floor for both, a draft of 330 words could lose two sentences
 * and no more, so seven of 14 were rejected that edits could have mended. Its sections keep both their paragraphs
 * (`applyEdits`).
 */
export const EDITED_SHAPE = { paragraphs: SLOT_SHAPE.paragraphs, words: 240 } as const;

/** The most a draft may hold before anything parses it, far above any real memo. */
const LIMITS = { text: 2_500, total: 14_000, sections: 8, paragraphs: 8, caveats: 12, edits: 80 } as const;

// ── Results ─────────────────────────────────────────────────────────────────

export type SlotRule =
  | "invalid" | "evidence" | "characters" | "shape" | "length" | "caveats" | "missing-caveat" | "missing-statement" | "price-side" | "typed-figure" | "unknown-slot" | "unit" | "edit" | "question"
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
const figuresIn = (marked: string) => new Set([...marked.matchAll(SLOTS)].map((m) => m[1]!));
/** A multiple's name, one word of a title and not three. Any other " / " counts as it is written. */
const MULTIPLE = new RegExp(`\\b(?:${Object.values(MULTIPLE_LABEL).join("|")})\\b`, "g");
/** Statements that are not limitations: who the peers are, how the terminal value is made, which method leads, what the sponsor pays; and an acquisition in the trailing figures, which belongs beside them (`statedWith`), not at the foot of the memo. */
const NOT_CAVEATS = new Set(["peers", "terminal-method", "lead", "entry-price", "trailing-acquisition"]);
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

/** Letters, plain punctuation and currency signs. No other alphabet's digits, no invisible characters, none of the marks these checks use inside, and none a person reading the memo would not be shown (`plain`, allowed.mjs). */
const ALLOWED = /^[\x20-;=?A-_a-~\u00A0-\u00AC\u00AE-\u00B1\u00B4-\u00B8\u00BA\u00BB\u00BF-\u024F\u1E00-\u1EFF\u2009\u2010-\u2015\u2018-\u201E\u2022\u2026\u202F\u20AC\u2122\u2212]*$/;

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
  return found.filter((f, i) => (f.level === "block" ? found.findIndex((g) => g.level === "block" && g.rule === f.rule && g.reason === f.reason) === i : !blocked.has(f.rule)));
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
  draft.sections.forEach((s, i) => { if (s.paragraphs.length !== SLOT_SHAPE.paragraphs) add("shape", `section ${i + 1}`, `${s.paragraphs.length} paragraphs: each section has exactly ${SLOT_SHAPE.paragraphs}.`); });
  if (new Set(draft.sections.map((s) => s.heading.trim().toLowerCase())).size !== draft.sections.length) add("shape", "memo", "Two sections share a heading: each asks a different question.");

  c.caveats = caveatsIn(draft, saved, c);
  const used = new Set<string>();
  const cited = new Set<string>();
  const texts = { keyed: new Map<string, string>(), rendered: new Map<string, string>(), marked: new Map<string, string>() };
  const caveats: string[][] = [];
  const printed = new Set<string>();
  let own = 0;
  let dcfLead: string | null = null;
  const shown: Shown[] = [];

  for (const part of partsOf(draft)) {
    const keyed = toKeyed(part.keyed, saved, c, (detail) => add("unknown-slot", part.where, detail));
    texts.keyed.set(part.id, keyed ?? "");
    texts.rendered.set(part.id, "");
    texts.marked.set(part.id, "");
    if (keyed === null) continue;
    if (part.kind === "caveat") { caveats.push(caveatOf(part, keyed, c, caveats.flat(), add)); continue; }
    const list = sentencesOf({ ...part, keyed }, c);
    // What code prints, it prints once: "[R46]. [R46]." says nothing twice.
    let ending: string[] = [];
    const prints: string[] = [];
    for (const s of list) {
      if (!s.locked) { ending = []; continue; }
      const now = s.alone.filter((key) => !c.caveats.has(key) && !printed.has(key));
      ending.push(...now);
      prints.push(...now);
      for (const key of now) printed.add(key);
      [s.rendered, s.marked] = [now.map((key) => c.printed.get(key)).join(" "), now.map((key) => c.marked.get(key)).join(" ")];
    }
    const text = list.map((s) => s.rendered).filter(Boolean).join(" ");
    if (!text) add("shape", part.where, "Empty: every part needs text.");
    else if (part.kind !== "paragraph" && list.every((s) => s.locked)) add("shape", part.where, "A citation alone: this part needs words of its own.");
    if (/\*\*|^#+\s|^\s*[-•]\s/.test(keyed)) add("shape", part.where, "Plain prose only: no markdown or bullets.");
    if ((part.kind === "headline" || part.kind === "heading") && list.length > 1) add("shape", part.where, `The ${part.kind} is one sentence.`);
    const most = part.kind === "headline" ? SLOT_SHAPE.headlineWords : part.kind === "heading" ? SLOT_SHAPE.headingWords : Infinity;
    if (countWords(text.replace(MULTIPLE, (name) => name.replace(/ /g, ""))) > most) add("shape", part.where, `More than ${most} words.`);
    texts.rendered.set(part.id, text);
    texts.marked.set(part.id, list.map((s) => s.marked).filter(Boolean).join(" "));
    texts.keyed.set(part.id, list.map((s) => s.keyed).join(" "));
    shown.push({ where: part.where, kind: part.kind, figures: figuresIn(list.map((s) => s.marked).join(" ")), prints, ending });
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
  // Asked of a new draft only: a memo already saved stands as it was read.
  const implied = !saved && SIDES_WITH_PRICE.test(texts.rendered.get("summary") ?? "") ? IMPLIED.filter((key) => c.atoms.has(key)) : [];
  if (implied.length && !implied.some((key) => shown.some((p) => p.kind === "paragraph" && p.figures.has(key)))) add("price-side", "memo", `The memo sides with the share price and does not state what that price implies: give ${implied.map((key) => `{${c.ids.name(key)}}`).join(" or ")} in a paragraph, as an objection, and answer it.`);
  const reliability = dcfLead ? c.e.statements.find((s) => s.kind === "reliability") : undefined;
  if (reliability) need(reliability.key, `calling the DCF the lead method (${dcfLead})`);
  for (const [key, by] of required) if (!kept.flat().includes(key)) add("missing-caveat", "caveats", `Add [${c.ids.name(key)}] to the caveats: ${by.slice(0, 3).join(", ")}${by.length > 3 ? " and others" : ""} require it.`);
  for (const keys of kept) shown.push({ where: "caveats", kind: "caveat", figures: figuresIn(keys.map((k) => c.marked.get(k)).join(" ")), prints: [], ending: [] });
  for (const p of endings(shown, c)) add(p.rule, p.where, p.detail);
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

/** The side as the writer is told to give it, in the summary's first words (slotPrompt.ts). A summary that names it otherwise is the reviewer's to read. */
const SIDES_WITH_PRICE = /^We (?:tentatively )?side(?: tentatively)? with the (?:current )?share price\b/i;
const IMPLIED = ["dcf.implied.margin", "dcf.implied.growth"];

/** What a reader is shown in one part: its figures, the evidence code prints there, and what of it ends the part, in order. */
interface Shown { where: string; kind: Kind; figures: Set<string>; prints: string[]; ending: string[] }

/**
 * Where a statement a figure misleads without (`statedWith`) is not printed for the reader: it stands at the end of the
 * first paragraph that shows one of its figures, or of the memo's first paragraph where only a title, the summary or a
 * caveat does. A paragraph ends with the statements it needs, in the evidence's order, then the watch item, if it has
 * it, which ends the memo. The writer is given
 * this same rule (`endingRule`, slotPrompt.ts). What counts is what is printed: a citation beside a sentence is not.
 */
function endings(shown: readonly Shown[], c: Context): { rule: SlotRule; where: string; detail: string }[] {
  const body = shown.filter((p) => p.kind === "paragraph"), watch = c.e.watchItems.map((w) => w.key).reverse(), name = (key: string) => `[${c.ids.name(key)}]`;
  const needs = new Map<Shown, Statement[]>();
  for (const s of c.e.statements) {
    const uses = (p: Shown) => !!s.statedWith?.some((key) => p.figures.has(key));
    const place = body.find(uses) ?? (shown.some(uses) ? body[0] : undefined);
    if (place) needs.set(place, [...(needs.get(place) ?? []), s]);
  }
  return shown.flatMap((p): { rule: SlotRule; where: string; detail: string }[] => {
    const statements = needs.get(p) ?? [], order = [...statements.map((s) => s.key), ...watch.filter((key) => p.prints.includes(key))];
    const last = watch.at(-1);
    if (last && p !== body.at(-1) && p.prints.includes(last)) return [{ rule: "shape", where: p.where, detail: `${name(last)} ends the memo's last paragraph, and code prints it once: take it out here.` }];
    if (p.kind !== "paragraph" || order.every((key, i) => p.ending.at(i - order.length) === key)) return [];
    if (!statements.length) return [{ rule: "shape", where: p.where, detail: `End this paragraph with ${order.map((key) => `${name(key)}.`).join(" ")} Nothing follows.` }];
    const figures = [...new Set(statements.flatMap((s) => s.statedWith!))].filter((key) => shown.some((x) => x.figures.has(key))).slice(0, 4).map((key) => `{${c.ids.name(key)}}`);
    const early = statements.flatMap((s) => shown.filter((x) => x !== p && x.prints.includes(s.key)).map((x) => ` ${name(s.key)} stands in ${x.where} now, and code prints it once: take it out there.`));
    return [{ rule: "missing-statement", where: p.where, detail: `${figures.join(", ")} mislead${figures.length > 1 ? "" : "s"} without ${statements.map((s) => name(s.key)).join(" and ")}. After its own sentences, end this paragraph with ${order.map((key) => `${name(key)}.`).join(" ")} Each stands alone and code prints it; a citation beside a sentence prints nothing.${early.join("")}` }];
  });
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

/** A passing memo's template and its figures' sources. Throws where they do not agree with its plain text. */
export function slotTemplate(result: SlotResult, e: MemoEvidence): Pick<SlotRecord, "keyed" | "text" | "figures"> {
  if (!result.ok || !result.keyed || !result.memo || !result.text) throw new Error("Only a memo that passes its checks is saved");
  // The evidence is parsed from a file in the lane: a source keeps the order its fields have there.
  const figures = slotFigures(result.text, slotView(e));
  const problem = slotMemoProblem(result.memo, { text: result.text, figures });
  if (problem) throw new Error(`The memo cannot be saved: ${problem}`);
  return { keyed: result.keyed, text: result.text, figures };
}

/** A passing memo as it is saved beside its plain text. Throws unless it is `written`, the draft its writer wrote, or `cleared` says a person has read exactly this text. */
export function slotRecord(result: SlotResult, e: MemoEvidence, written: Pick<SlotResult, "memo" | "keyed">, cleared?: Cleared): SlotRecord {
  const slots: SlotRecord = { ...slotTemplate(result, e), written: memoDigest(written.memo, written.keyed), ...(cleared ? { cleared } : {}) };
  const problem = unread({ memo: result.memo, slots });
  if (problem) throw new Error(problem);
  return slots;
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

/** What became of one sentence, for a person to read. */
export interface EditChange {
  id: string; where: string; before: string;
  /** Null: it is gone. */
  after: string | null;
  /** What the reviewer asked for: null to delete it, else its replacement as it would read. */
  asked: string | null;
  /** Why code did something else than that. */
  code?: string;
  /** What to look at. */
  look: string;
}
export type EditedResult = SlotResult & { changes: EditChange[] };

/*
 * No list of words can say whether an edit changes what a memo claims, so none decides it: a memo that differs at all
 * from what its writer wrote is never accepted here (`settleReview`), and a person reads it or it fails. The words below
 * only save that person the clear cases, and point at what to look for. Finding none of them proves nothing.
 */

/** It opens by limiting or answering what stands before it. */
const OPENS_A_LIMIT = /^(?:but|yet|still|however|even|only|except\w*|although|though|while|whereas|nonetheless|nevertheless|instead|conversely|otherwise|unless|if|(?:by|in) contrast|on the (?:other hand|contrary)|that said|not|nor|rather|at least|the exception)\b/i;
/** It limits, denies or doubts something. */
const LIMITING = /\b(?:not|no|none|nothing|never|neither|nor|cannot|without|only|merely|solely|alone|unless|until|except\w*|but|yet|however|although|though|despite|while|whereas|rather|instead|otherwise|even|still|hardly|barely|little|less|few(?:er)?|too|most(?:ly)?|largely|partly|some|may|might|could|perhaps|if|whether|weak\w*|limited|modest\w*|fails?|lacks?)\b|n['’]t\b/i;
/** It speaks of the sentence before it: "This holds only ...". "This company" and "this price" name what the memo is about. */
const LEANS_BACK = /^(?:(?:and|so|then|at|on|in|for|with|by|from|against|under|of|all)\s+)*(?:it|its|they|them|both|either|each|the (?:same|former|latter|other|opposite|reverse)|(?:this|that|these|those|such)(?! (?:company|business|price|share price|filing)\b))\b/i;
/** How far a piece of the evidence may be used: "so we treat it only as a sensitivity check". */
const HOW_FAR = /\b(?:sensitivity|check|reference|weigh\w*|trust\w*|rel(?:y|ies)|reserve)\b/i;
/** The side the memo takes, in its own voice. */
const TAKES_SIDE = /\bwe\b(?:\s+[\w'’]+){0,4}?\s+(?:side|prefer|favou?r|weigh|trust|reject|discount|disagree|outweigh|back|stand|keep our)\b|\b(?:less|more|little|no|most) weight\b|\bour (?:view|preference|judg?ement) (?:is|stays|remains|holds)\b/i;
/** The other side's case, put by the memo: "the strongest case against us is ...". */
const THEIR_CASE = /\b(?:case|argument|point|objection|evidence)s? against (?:us|our|this|that)\b/i;
/** It speaks for the price, or puts an objection. */
const FOR_THE_PRICE = /\b(?:supports?|supported|justif(?:y|ies|ied)|defends?|defensible|backs?|underpins?|vindicates?|favou?rs?)\b[^.;:]{0,40}\b(?:price|quote|market|shares|stock)\b|\bobjections?\b|\brebut\w*/i;
/** It answers without a "but" or a "we": "The DCF tells a different story." */
const DIFFERS = /\b(?:different|opposite|other|another)\s+(?:story|picture|answer|view|conclusion|direction|verdict|reading|result|way)\b|\b(?:disagrees?|contradicts?|contradicted|otherwise|outweigh\w*|says? no)\b/i;

/** Why these words clearly cannot go, or null. `after`: they are a sentence, and the one before it stays. */
function mustStay(text: string, after: boolean): string | null {
  if (TAKES_SIDE.test(text) && !THEIR_CASE.test(text)) return "it says which side the memo takes";
  if (OPENS_A_LIMIT.test(text)) return "it opens by limiting or answering what stays";
  if (after && LEANS_BACK.test(text) && LIMITING.test(text)) return "it speaks of the sentence before it, which stays, and limits it";
  return HOW_FAR.test(text) && LIMITING.test(text) ? "it limits how far a piece of the evidence may be used" : null;
}

/** An objection that stays in a section while every answer code can see to it there has gone. One that says whose it is reads as the other side's anyway, so only the answers before the next objection are its own. */
function unanswered(section: Sentence[], stays: (s: Sentence) => boolean): { objection: Sentence; answer: Sentence } | null {
  const objects = ({ reading: { text } }: Sentence) => (FOR_THE_PRICE.test(text) || THEIR_CASE.test(text)) && !TAKES_SIDE.test(text) && !/\b(?:no|not|nor|never|neither|hardly|little|cannot|fails?|without|nothing|none)\b|n['’]t\b/i.test(text);
  for (const [i, objection] of section.entries()) {
    if (!stays(objection) || !objects(objection)) continue;
    const after = section.slice(i + 1), next = THEIR_CASE.test(objection.reading.text) ? after.findIndex(objects) : -1;
    const said = (next < 0 ? after : after.slice(0, next)).filter((s, j) => !s.locked && !objects(s) && (TAKES_SIDE.test(s.reading.text) || DIFFERS.test(s.reading.text) || (OPENS_A_LIMIT.test(s.reading.text) && objects(section[i + j]!))));
    if (said.length && !said.some(stays)) return { objection, answer: said[0]! };
  }
  return null;
}

/** A text's words and marks alone, to compare two. */
const bare = (keyed: string) => tidy(keyed.replace(CITES, "")).replace(/[.!]$/, "").trim();

/** A keyed text as it reads in this sentence's place. */
const readAs = (keyed: string, s: Sentence, c: Context) => sentencesOf({ id: s.id, where: s.where, kind: s.kind, keyed }, c).map((x) => x.rendered).join(" ");

/**
 * The reviewer's replacement, if it is its sentence's own words less a whole clause at the end (", and ...", ", so ...",
 * ", because ..."), and what it takes off. Nothing else is ever used: a wording of the reviewer's own is nobody's claim.
 */
function cutShort(asked: string, old: Sentence, c: Context): { keyed: string; gone: string } | null {
  const [text, more] = split(asked, c), cites = (keyed: string) => [...keyed.matchAll(CITES)].map((m) => m[1]!);
  if (!text || more || cites(text).some((key) => !old.reading.cites.includes(key))) return null;
  const at = [...old.keyed.matchAll(/,\s+(?:and|so|because)\s+/gi)].find((m) => bare(old.keyed.slice(0, m.index)) === bare(text));
  if (!at && bare(old.keyed) !== bare(text)) return null;
  return { keyed: text.replace(/[.!]$/, "") + (/[.!?]["'”’)]*$/.exec(old.keyed)?.[0] ?? ""), gone: at ? plain(old.keyed.slice(at.index + at[0].length)) : "" };
}

/**
 * Applies the reviewer's edits to a saved memo, by sentence and on the slotted text, and checks the result as a draft. It
 * decides only what a person is not asked to read: `ok` says no clear rule is broken, never that the memo says what it
 * said. What code printed is not editable.
 *
 * A replacement is its sentence less a clause at the end (`cutShort`). Of any other the reader is not shown the wording:
 * the reviewer found the sentence wrong, so code takes it out, and says so. A headline or a heading holds a place and says
 * what stands under it, which code cannot read: with no such replacement the memo fails.
 *
 * No paragraph may be left empty. A section is two paragraphs, the second backing or answering the first, and code cannot
 * tell which: with one gone, an objection may stand as the memo's last word (Freeport's did, in the December pilot).
 */
export function applyEdits(keyed: KeyedMemo, edits: readonly SlotEdit[], e: MemoEvidence, options: SlotOptions = {}): EditedResult {
  const changes: EditChange[] = [];
  let digest = "";
  try {
    const c = contextOf(e, options);
    digest = c.digest;
    const before = checkSlotDraft(keyed?.evidence ? keyed : null, e, options);
    if (!before.keyed) return { ...before, changes };
    if (!Array.isArray(edits) || edits.length > LIMITS.edits) return { ...failed(digest, [{ rule: "edit", where: "memo", detail: "The edits must be a list, at most one for each sentence." }]), changes };
    const problems: SlotProblem[] = [], draft = structuredClone(before.keyed) as SlotDraft;
    c.caveats = caveatsIn(draft, true, c);
    const parts = partsOf(draft).filter((p) => p.kind !== "caveat").map((p) => ({ ...p, list: sentencesOf(p, c) })), all = parts.flatMap((p) => p.list);
    /** What each edited sentence is now ("": gone), and the words that went. */
    const texts = new Map<string, string>(), gone = new Map<string, string>(), code = new Map<string, string>(), asked = new Map<string, string | null>();
    const no = (s: Sentence | undefined, detail: string) => { problems.push({ rule: "edit", where: s?.where ?? "memo", detail, ...(s ? { sentence: s.rendered } : {}) }); };
    for (const [n, edit] of edits.entries()) {
      const s = all.find((x) => x.id === edit?.id);
      if (!s || edits.findIndex((x) => x?.id === s.id) !== n || !["keep", "delete", "replace"].includes(edit.action)) { no(s, `No sentence "${String(edit?.id)}" to edit, or it is edited twice, or the action is not keep, delete or replace.`); continue; }
      if (edit.action === "keep") continue;
      if (s.locked) { no(s, "This sentence is printed by code from the evidence and cannot be edited or deleted."); continue; }
      const given = typeof edit.text === "string" ? edit.text.trim() : "", next = edit.action === "delete" || !given || badText(given) ? null : toKeyed(given, false, c, () => {});
      asked.set(s.id, edit.action === "delete" ? null : next === null ? given : readAs(next, s, c));
      const cut = next === null ? null : cutShort(next, s, c);
      if (cut) { texts.set(s.id, cut.keyed); gone.set(s.id, cut.gone); continue; }
      const why = edit.action === "delete" ? `A ${s.kind} is never deleted` : "Its replacement is not the sentence's own words less a clause at the end";
      if (s.kind === "headline" || s.kind === "heading") { no(s, `${why}.`); continue; }
      if (edit.action === "replace") code.set(s.id, why);
      texts.set(s.id, "");
      gone.set(s.id, s.reading.text);
    }

    const left = (s: Sentence) => texts.get(s.id) ?? s.keyed, stays = (s: Sentence | undefined) => !!s && !!left(s);
    for (const [n, s] of all.entries()) {
      const why = gone.get(s.id) ? mustStay(gone.get(s.id)!, !stays(s) && stays(all[n - 1])) : null;
      if (why) no(s, `${stays(s) ? "What the edit cuts from it" : "It"} cannot go: ${why}.`);
    }
    for (const [i] of draft.sections.entries()) {
      const section = parts.filter((p) => p.id.startsWith(`s${i + 1}.p`)).flatMap((p) => p.list);
      const open = unanswered(section, (s) => !s.locked && stays(s));
      if (open) no(open.answer, `Without it nothing answers "${open.objection.rendered.slice(0, 160)}", which would read as the memo's view.`);
    }
    for (const [n, s] of all.entries()) {
      if (!texts.has(s.id)) continue;
      const text = texts.get(s.id)!, went = gone.get(s.id), next = all[n + 1];
      const look = s.kind === "heading" ? "a heading can hold the only limit on what stands under it" : !went ? "its words are the same, and what it cites is not"
        : LIMITING.test(went) ? "the words that went limit or deny something, and that may be a claim that stays" : /[‹{]/.test(went) ? "what stays may need the figure that went" : "what went is a judgement with no figure, and what stays may rest on it";
      const leans = went && next && !next.locked && stays(next) && LEANS_BACK.test(next.reading.text) ? `, and "${readAs(left(next), next, c)}" may speak of it` : "";
      changes.push({ id: s.id, where: s.where, before: s.rendered, after: text ? readAs(text, s, c) : null, asked: asked.get(s.id) ?? null, ...(code.has(s.id) ? { code: code.get(s.id)! } : {}), look: look + leans });
    }
    const next = assemble(new Map(parts.map((p) => [p.id, p.list.map(left).filter(Boolean).join(" ")])), draft, draft.caveats);
    // What is left of a paragraph may be a citation that prints nothing there: it is as empty as one with no text.
    for (const p of parts.filter((x) => x.kind === "paragraph" && !x.list.some((s) => stays(s) && (!s.locked || s.rendered)))) {
      problems.push({ rule: "edit", where: p.where, detail: "The edits leave nothing of this paragraph: what it backed or answered would stand without it." });
    }
    const after = checkDraft(next, true, c);
    problems.push(...after.problems.filter((p) => !problems.some((q) => q.rule === p.rule && q.where === p.where)));
    return { ...after, problems, ok: problems.length === 0, changes };
  } catch (error) {
    return { ...fault(digest, error), changes };
  }
}

// ── The writer's retry ──────────────────────────────────────────────────────

/** What blocks, for the writer's single retry: data, for a problem quotes the draft it is in. */
export const retryProblems = (problems: readonly SlotProblem[]) =>
  (Array.isArray(problems) ? problems : []).map(({ rule, where, sentence, detail }: SlotProblem) => ({ rule, where, ...(sentence ? { sentence } : {}), detail }));
