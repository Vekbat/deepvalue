// =============================================================================
// MEMO RELATIONS
// Comparisons between the memo's atoms (memoAtoms.ts), computed by code so the memo drafter cites them instead of
// working them out: the share price against each value and range, the margin and growth the price implies against the
// forecast's and the history's, how much of the gap a one-point change in WACC closes, how much of the DCF is terminal
// value, and group claims over them (all or all but one). Each names the atoms it uses, a direction, a size word
// and a plain sentence whose figures are slots. Optional descriptive watch items. Pure.
//
// Two figures are compared only when they measure the same thing on the same basis: `relate` refuses anything else.
// Nothing here feeds the published briefs or the site; the paid memo lane does not read it yet (plan step 3 will).
// =============================================================================

import {
  DCF_DOUBTED, decimalsOf, inWords, memoAtoms, memoInputFor, type MemoWorkspace, scaleOf, shownValue, slotsIn,
  type Absent, type Atom, type AtomRange, type Basis, type MemoAtoms, type NumberAtom, type Refusal,
} from "./memoAtoms";
import type { MemoFactsInput } from "./memoFacts";
import { percent } from "./format";

// ── Size words ──────────────────────────────────────────────────────────────

export type SizeWord = "close" | "clear" | "wide";

/** The gap's share of the reference figure, in percent: under CLOSE is close, over WIDE is wide, the rest clear. */
export const CLOSE_PERCENT = 3;
export const WIDE_PERCENT = 25;

export const SIZE_RULE: Record<SizeWord, string> = {
  close: "Under 3% of the reference, or under half a percentage point for rates.",
  clear: "3% to 25%, or half to five percentage points for rates, inclusive.",
  wide: "Over 25%, or over five percentage points for rates.",
};

function sizeOf(a: NumberAtom, b: NumberAtom) {
  const gap = Math.abs(a.value - b.value);
  // Allow only machine rounding at the boundaries, not the printed precision.
  if (a.unit === "percent") return gap < 0.005 - Number.EPSILON ? "close" : gap > 0.05 + Number.EPSILON ? "wide" : "clear";
  return sizeWord(gap, b.value);
}

function wording(direction: string, size: SizeWord | null) {
  if (direction === "level") return "level with";
  return (size === "close" ? "just " : size === "wide" ? "well " : "") + direction;
}

/** The figures as shown, as integers in the finer of their two steps: comparisons and ties are exact on them. */
function shownIntegers(a: NumberAtom, b: NumberAtom): [number, number] {
  const scale = Math.max(scaleOf(a), scaleOf(b));
  return [Math.round(a.shown * scale), Math.round(b.shown * scale)];
}

/** The size word for a gap against a reference, both integers in one step; null when the reference is zero or below. */
export function sizeWord(gap: number, reference: number): SizeWord | null {
  if (!(reference > 0)) return null;
  const g = Math.abs(gap);
  const tolerance = 100 * Number.EPSILON * reference;
  if (g * 100 < CLOSE_PERCENT * reference - tolerance) return "close";
  if (g * 100 > WIDE_PERCENT * reference + tolerance) return "wide";
  return "clear";
}

const NO_SHARE = "The reference figure is zero or below, so the gap is no share of it: the relation has a direction only.";

// ── Relations ───────────────────────────────────────────────────────────────

export type RelationKind = "compare" | "range" | "wacc-gap" | "terminal-share" | "group";

export interface Relation {
  /** Stable: the kind and the atoms (or family) it relates, never a position. */
  key: string;
  kind: RelationKind;
  /** Every atom the sentence names. */
  atoms: string[];
  subject: string;
  reference: string[];
  measure: string;
  subjectPeriod: string;
  referencePeriods: string[];
  adjustment: string[];
  requiredCaveats: string[];
  explains: boolean;
  direction: string;
  size: SizeWord | null;
  /** Why there is no size word, when there is none. */
  unsized?: string;
  basis: Basis;
  /** A plain sentence; figures are `{atom.key}` slots. */
  text: string;
  /** For a group claim: which side it counts, its members and the ones not on that side. */
  group?: { family: string; side: "above" | "below"; count: number; of: number; members: string[]; exceptions: string[] };
}

/** A comparison not made because its two figures are on different bases or measure different things. */
export interface RefusedRelation {
  key: string;
  atoms: [string, string];
  reason: string;
}

function sides(subject: Atom, ...references: Atom[]) {
  return {
    subject: subject.key, reference: references.map((r) => r.key), measure: subject.measure,
    subjectPeriod: subject.period, referencePeriods: references.map((r) => r.period),
    adjustment: [subject, ...references].map((a) => String(a.basis)),
    requiredCaveats: [] as string[], explains: false,
  };
}

class BasisError extends Error {
  constructor(a: Atom, b: Atom) {
    super(`${a.key} (${a.basis}) and ${b.key} (${b.basis}) are on different bases, so they are not compared.`);
    this.name = "BasisError";
  }
}

class MeasureError extends Error {
  constructor(a: Atom, b: Atom) {
    super(`${a.key} (${a.measure}, ${a.unit}) and ${b.key} (${b.measure}, ${b.unit}) measure different things, so they are not compared.`);
    this.name = "MeasureError";
  }
}

/** Throws unless the figures can be compared: same basis, same measure, same unit, both numbers. */
function assertComparable(a: Atom, b: Atom): asserts a is NumberAtom {
  if ([a, b].some((atom) => atom.key.startsWith("deals.premium.value") ||
      (atom.key === "market.price" && (atom.unit !== "per-share" || !(atom.value > 0 && atom.shown > 0))) ||
      (atom.unit !== "date" && (!Number.isFinite(atom.value) || !Number.isFinite(atom.shown))))) throw new MeasureError(a, b);
  if (a.basis !== b.basis) throw new BasisError(a, b);
  if (a.measure !== b.measure || a.unit !== b.unit || a.unit === "date") throw new MeasureError(a, b);
}

const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const slot = (atom: Atom): string => `{${atom.key}}`;
const atomsOf = (text: string): string[] => [...new Set(slotsIn(text))].sort();

/**
 * Compares a subject with a reference on the figures as shown: above, below or level, with a size word. Refuses, by
 * throwing, two figures on different bases or of different measures.
 */
function comparePair(subject: Atom, reference: Atom): Relation {
  assertComparable(subject, reference);
  assertComparable(reference, subject);
  const a = subject as NumberAtom;
  const b = reference as NumberAtom;
  const [x, y] = shownIntegers(a, b);
  const key = `compare:${a.key}:${b.key}`;
  if (x === y) {
    const text = `${cap(a.phrase)}, ${slot(a)}, is level with ${b.phrase}, ${slot(b)}, as shown.`;
    return { ...sides(a, b), key, kind: "compare", atoms: atomsOf(text), direction: "level", size: "close", basis: a.basis, text };
  }
  const direction = x > y ? "above" : "below";
  const size = sizeOf(a, b);
  const text = `${cap(a.phrase)}, ${slot(a)}, is ${wording(direction, size)} ${b.phrase}, ${slot(b)}.`;
  return { ...sides(a, b), key, kind: "compare", atoms: atomsOf(text), direction, size, ...(size ? {} : { unsized: NO_SHARE }), basis: a.basis, text };
}

/** A subject against a range, ends included: below it, inside it or above it, sized against the nearer end. */
function compareRange(subject: Atom, range: AtomRange, atoms: ReadonlyMap<string, Atom>): Relation {
  const low = atoms.get(range.low);
  const high = atoms.get(range.high);
  if (!low || !high) throw new Error(`The range ${range.key} has an end missing.`);
  assertComparable(subject, low);
  assertComparable(subject, high);
  assertComparable(low, high);
  const a = subject as NumberAtom;
  const scale = Math.max(scaleOf(a), scaleOf(low), scaleOf(high as NumberAtom));
  const x = Math.round(a.shown * scale);
  const l = Math.round(low.shown * scale);
  const h = Math.round((high as NumberAtom).shown * scale);
  const key = `range:${a.key}:${range.key}`;
  const where = `the range of ${range.phrase}, ${slot(low)} to ${slot(high)}`;
  if (l > h) throw new Error(`The range ${range.key} runs from a higher figure to a lower one.`);
  if (x >= l && x <= h) {
    const text = `${cap(a.phrase)}, ${slot(a)}, is inside ${where}.`;
    return { ...sides(a, low, high), key, kind: "range", atoms: atomsOf(text), direction: "inside", size: null, unsized: "A figure inside a range has no gap to it.", basis: a.basis, text };
  }
  const direction = x > h ? "above" : "below";
  const size = sizeOf(a, (x > h ? high : low) as NumberAtom);
  const text = `${cap(a.phrase)}, ${slot(a)}, is ${wording(direction, size)} ${where}.`;
  return { ...sides(a, low, high), key, kind: "range", atoms: atomsOf(text), direction, size, ...(size ? {} : { unsized: NO_SHARE }), basis: a.basis, text };
}

// Standalone checks are deliberately non-throwing. The company builder uses the
// checked implementations directly to retain the specific refusal reason.
export function relate(subject: Atom, reference: Atom): Relation | null {
  try {
    return comparePair(subject, reference);
  } catch {
    return null;
  }
}

export function relateToRange(subject: Atom, range: AtomRange, atoms: ReadonlyMap<string, Atom>): Relation | null {
  try {
    return compareRange(subject, range, atoms);
  } catch {
    return null;
  }
}

// ── The families compared with the share price ──────────────────────────────

const DCF_CASES = ["dcf.value.downside", "dcf.value.base", "dcf.value.upside"];
const DCF_WACC = ["dcf.value.waccHigher", "dcf.value.base", "dcf.value.waccLower"];
const SPONSOR = ["lbo.sponsorPrice.demanding", "lbo.sponsorPrice.minimum"];
const MULTIPLES = ["evRevenue", "evEbitda", "evEbit", "priceEarnings"];
const DEALS = ["evRevenue", "evEbitda"];
const PEER_MEDIANS = MULTIPLES.map((kind) => `peers.${kind}.value.median`);
const PEER_RANGES = MULTIPLES.map((kind) => `peers.${kind}.value`);
const DEAL_RANGES = DEALS.map((kind) => `deals.${kind}.value`);

/** Groups of relations a claim counts over: its noun, and its members as relation keys from the subject. */
interface Family {
  key: string;
  noun: string;
  subject: string;
  members: (subject: string) => string[];
}

const FAMILIES: Family[] = [
  { key: "dcf-cases", noun: "DCF values per share (downside, base and upside cases)", subject: "market.price", members: (s) => DCF_CASES.map((k) => `compare:${s}:${k}`) },
  { key: "dcf-wacc", noun: "base-case DCF values per share at the base WACC and one percentage point either side", subject: "market.price", members: (s) => DCF_WACC.map((k) => `compare:${s}:${k}`) },
  { key: "peer-medians", noun: "values per share on the peers' median multiples", subject: "market.price", members: (s) => PEER_MEDIANS.map((k) => `compare:${s}:${k}`) },
  { key: "sponsor-prices", noun: "prices per share a sponsor could pay", subject: "market.price", members: (s) => SPONSOR.map((k) => `compare:${s}:${k}`) },
  { key: "central-values", noun: "central values per share (the base-case DCF and each peer median multiple)", subject: "market.price", members: (s) => ["dcf.value.base", ...PEER_MEDIANS].map((k) => `compare:${s}:${k}`) },
  { key: "peer-ranges", noun: "ranges of value per share on the peers' quartile multiples", subject: "market.price", members: (s) => PEER_RANGES.map((k) => `range:${s}:${k}`) },
  { key: "deal-ranges", noun: "ranges of value per share on the deals' quartile multiples", subject: "market.price", members: (s) => DEAL_RANGES.map((k) => `range:${s}:${k}`) },
  { key: "all-ranges", noun: "ranges of value per share (the DCF's cases, the peers' quartiles and the deals' quartiles)", subject: "market.price", members: (s) => ["dcf.cases", ...PEER_RANGES, ...DEAL_RANGES].map((k) => `range:${s}:${k}`) },
  { key: "implied-margin-levels", noun: "EBITDA margins it is compared with on its basis", subject: "dcf.implied.margin", members: (s) => IMPLIED_MARGIN_LEVELS.map((k) => `compare:${s}:${k}`) },
  { key: "implied-growth-levels", noun: "revenue growth rates it is compared with", subject: "dcf.implied.growth", members: (s) => IMPLIED_GROWTH_LEVELS.map((k) => `compare:${s}:${k}`) },
];

/** Levels the implied margin is compared with, where they are on its basis: the forecast's, the trailing and the history's. */
const IMPLIED_MARGIN_LEVELS = ["dcf.margin.first", "dcf.margin.final", "dcf.margin.average", "company.ebitdaMargin", "history.margin.average", "history.margin.latestYear"];
/** Levels the implied growth is compared with: the forecast's and, where the starting assumptions state it, the history's. */
const IMPLIED_GROWTH_LEVELS = ["dcf.growth.first", "dcf.growth.final", "dcf.growth.compound", "history.growth"];

function groupClaim(family: Family, side: "above" | "below", members: Relation[], atoms: ReadonlyMap<string, Atom>, ranges: Map<string, AtomRange>): Relation | null {
  const subject = atoms.get(family.subject)!;
  const on = members.filter((relation) => relation.direction === side);
  const off = members.filter((relation) => relation.direction !== side);
  if (off.length > 1 || (off.length && members.length < 3)) return null;
  const quantifier = off.length ? "all-but-one" : "all";
  const claim = `${side} ${off.length ? "all but one of the " + inWords(members.length) : members.length === 2 ? "both" : "all " + inWords(members.length)}`;
  const exception = off[0];
  const range = exception && ranges.get(exception.key.split(":")[2]!);
  const other = exception && atoms.get(exception.reference[0]!)!;
  const name = range ? `the range of ${range.phrase}, {${range.low}} to {${range.high}}` : other ? `${other.phrase}, ${slot(other)}` : "";
  const categories = new Set(members.map((m) => m.reference[0]!.split(".")[0]));
  const noun = family.key === "all-ranges"
    ? "valuation ranges (" + [categories.has("dcf") && "DCF cases", categories.has("peers") && "peer quartiles", categories.has("deals") && "deal multiples"].filter(Boolean).join(", ") + ")"
    : family.noun;
  const text = `${cap(subject.phrase)}, ${slot(subject)}, is ${claim} ${noun}.` + (name ? ` The exception is ${name}.` : "");
  return {
    ...sides(subject, ...members.flatMap((member) => member.reference.map((key) => atoms.get(key)!))),
    key: `group:${family.key}:${side}`, kind: "group",
    atoms: [...new Set([...atomsOf(text), ...members.flatMap((member) => member.atoms)])].sort(),
    direction: quantifier, size: null, unsized: "A group claim counts its members; each member has its own size word.",
    basis: subject.basis, text,
    group: { family: family.key, side, count: on.length, of: members.length, members: members.map((m) => m.key), exceptions: off.map((m) => m.key) },
  };
}

export interface WatchItem {
  key: string;
  measure: string;
  basis: Basis;
  now: string;
  forecast: string;
  atoms: string[];
  text: string;
}

export interface MemoEvidence extends MemoAtoms {
  relations: Relation[];
  watchItems: WatchItem[];
  /** Comparisons refused because their figures are on different bases. */
  refused: RefusedRelation[];
  /** Comparisons and tests not made, and why: a missing figure is never compared as zero. */
  unrelated: Absent[];
}

export type MemoEvidenceResult = MemoEvidence | { ok: false; refused: Refusal };

/** A company's atoms, relations and watch items, or why it gets none. */
export function workspaceEvidence(kind: string, workspace: MemoWorkspace | null): MemoEvidenceResult {
  try {
    return memoEvidence(kind, workspace && kind === "operating" ? memoInputFor(workspace) : null);
  } catch {
    return { ok: false, refused: { code: "invalid-input", reason: "Could not evaluate this company." } };
  }
}

export function memoEvidence(kind: string, input: MemoFactsInput | null): MemoEvidenceResult {
  const atoms = memoAtoms(kind, input);
  if (!atoms.ok) return atoms;
  try {
    return memoRelations(input ? withEntryPrice(atoms, input) : atoms);
  } catch {
    return { ok: false, refused: { code: "invalid-input", reason: "Could not verify this company's comparisons." } };
  }
}

const ENTRY_PREMIUM = "lbo.entryPremium";

/**
 * What the sponsor pays, stated: its returns are earned from the modelled entry price, which in a public buyout is the
 * share price plus a premium. Without it "a sponsor paying today's price would earn {lbo.irr.base}" reads as true.
 */
function withEntryPrice(given: MemoAtoms, { inputs: { deal } }: MemoFactsInput): MemoAtoms {
  const entry = given.atoms.find((atom) => atom.key === "lbo.entryMultiple");
  const { premiumPct: premium } = deal;
  if (!entry || deal.entryMode !== "premium" || deal.sharePrice === null || !Number.isFinite(premium)) return given;
  const text = percent(Math.abs(premium));
  const shown = shownValue(text, "percent")!;
  const atom: NumberAtom = {
    key: ENTRY_PREMIUM, label: "Buyout entry price against the share price", phrase: `the buyout entry price's ${premium < 0 ? "discount" : "premium"} to the share price`,
    text, unit: "percent", measure: "entry-premium", period: "entry", basis: "buyout", source: entry.source, value: Math.abs(premium), shown, decimals: decimalsOf(text),
  };
  // A premium too small to print is still one: "at the share price itself" is said only where the two are equal.
  const at = premium === 0 ? "at the share price itself" : shown === 0 ? "at almost exactly the share price" : `at a price {${atom.key}} ${premium < 0 ? "below" : "above"} the share price`;
  const statement = `The sponsor's returns assume buying the company ${at}, or {${entry.key}} EBITDA${shown === 0 ? "" : ", and not at the share price"}.`;
  return {
    ...given,
    atoms: [...given.atoms, ...(shown === 0 ? [] : [atom])],
    statements: [...given.statements, { key: "statement.entryPrice", kind: "entry-price", text: statement, atoms: slotsIn(statement), from: { label: atom.label, value: text } }],
  };
}

/**
 * What memoRelations adds to the atoms, each with the figures it is worked out from: what they mislead without, it does.
 * Dropped from its input, so running it on its own output changes nothing.
 */
const DERIVED_ATOMS = new Map([["dcf.waccGap.closed", ["market.price", "dcf.value.base", "dcf.value.waccLower", "dcf.value.waccHigher"]]]);
const DERIVED_RANGES = new Set(["dcf.cases", "dcf.waccRange"]);

/**
 * The atoms the valuation runs on. The DCF tab always holds an exit multiple, but it moves nothing unless the terminal
 * value uses one: given as a fact, memos argued from it ("the exit multiple the DCF relies on").
 */
function inUse(given: MemoAtoms): MemoAtoms {
  const method = given.statements.find((s) => s.kind === "terminal-method");
  if (!method || /exit multiple/i.test(method.text) || !given.atoms.some((a) => a.key === "dcf.exitMultiple")) return given;
  return {
    ...given,
    atoms: given.atoms.filter((a) => a.key !== "dcf.exitMultiple"),
    absent: [...given.absent, { key: "dcf.exitMultiple", reason: "The DCF's terminal value does not use an exit multiple, so it is no part of the valuation." }],
  };
}

/** The relations and watch items over a company's atoms. Pure in the atoms alone. */
export function memoRelations(all: MemoAtoms): MemoEvidence {
  const given = inUse(all);
  const atoms = new Map<string, Atom>(given.atoms.filter((atom) => !DERIVED_ATOMS.has(atom.key)).map((atom) => [atom.key, atom]));
  const ranges = given.ranges.filter((range) => !DERIVED_RANGES.has(range.key));
  const relations = new Map<string, Relation>();
  const refused: RefusedRelation[] = [];
  const unrelated: Absent[] = [];

  const compare = (subjectKey: string, referenceKey: string): void => {
    const key = `compare:${subjectKey}:${referenceKey}`;
    const a = atoms.get(subjectKey);
    const b = atoms.get(referenceKey);
    if (!a || !b) {
      unrelated.push({ key, reason: `${!a ? subjectKey : referenceKey} is absent, so nothing is compared with it.` });
      return;
    }
    try {
      relations.set(key, comparePair(a, b));
    } catch (error) {
      if (!(error instanceof BasisError || error instanceof MeasureError)) throw error;
      refused.push({ key, atoms: [a.key, b.key], reason: error.message });
    }
  };
  const compareToRange = (subjectKey: string, range: AtomRange | undefined, rangeKey: string): void => {
    const key = `range:${subjectKey}:${rangeKey}`;
    const a = atoms.get(subjectKey);
    if (!a || !range) {
      unrelated.push({ key, reason: `${!a ? subjectKey : rangeKey} is absent, so nothing is compared with it.` });
      return;
    }
    try {
      relations.set(key, compareRange(a, range, atoms));
    } catch (error) {
      if (error instanceof BasisError || error instanceof MeasureError) refused.push({ key, atoms: [a.key, range.key], reason: error.message });
      else unrelated.push({ key, reason: (error as Error).message });
    }
  };

  // The DCF's own ranges: its cases, and its base case one WACC point either side.
  const derivedRange = (key: string, phrase: string, low: string, high: string): void => {
    const l = atoms.get(low);
    const h = atoms.get(high);
    if (!l || !h || l.unit === "date" || h.unit === "date") {
      unrelated.push({ key: `range:${key}`, reason: `${!l ? low : high} is absent, so there is no range.` });
      return;
    }
    const [x, y] = shownIntegers(l, h);
    if (x > y) {
      unrelated.push({ key: `range:${key}`, reason: `${low} is above ${high}, so they make no range.` });
      return;
    }
    ranges.push({ key, phrase, low, high });
  };
  derivedRange("dcf.cases", "DCF values per share from the downside case to the upside case", "dcf.value.downside", "dcf.value.upside");
  derivedRange("dcf.waccRange", "base-case DCF values per share from WACC one percentage point higher to one point lower", "dcf.value.waccHigher", "dcf.value.waccLower");
  const rangeByKey = new Map(ranges.map((range) => [range.key, range]));

  // The share price against each value and each range.
  for (const reference of [...DCF_CASES, "dcf.value.waccHigher", "dcf.value.waccLower", ...PEER_MEDIANS, ...SPONSOR]) compare("market.price", reference);
  for (const key of ["dcf.cases", "dcf.waccRange", ...PEER_RANGES, ...DEAL_RANGES]) compareToRange("market.price", rangeByKey.get(key), key);

  // The margin and growth the price implies against the forecast's, the trailing and the history's levels, on one basis.
  for (const [kind, levels] of [["margin", IMPLIED_MARGIN_LEVELS], ["growth", IMPLIED_GROWTH_LEVELS]] as const) {
    const first = atoms.get(`dcf.${kind}.first`);
    const flat = first && given.flatPaths?.includes(kind);
    for (const level of levels) {
      if (flat && level.startsWith("dcf.") && level !== first!.key) continue;
      compare(`dcf.implied.${kind}`, level);
    }
  }
  for (const kind of ["margin", "growth", "ufcf"]) compare(`dcf.${kind}.final`, `dcf.${kind}.first`);
  compare("dcf.margin.final", "company.ebitdaMargin");
  for (const peer of PEER_MEDIANS) compare("dcf.value.base", peer);
  for (const target of ["minimum", "demanding"]) compare("lbo.irr.base", "lbo.targetReturn." + target);

  waccGap(atoms, relations, unrelated);
  terminalShare(atoms, relations, unrelated);

  // Group claims, over the members that exist: two or more.
  for (const family of FAMILIES) {
    const members = family.members(family.subject).map((key) => relations.get(key)).filter((relation): relation is Relation => Boolean(relation));
    if (members.length < 2) {
      unrelated.push({ key: `group:${family.key}`, reason: `Fewer than two of its comparisons exist (${inWords(members.length)}).` });
      continue;
    }
    for (const side of ["above", "below"] as const) {
      if (["dcf-cases", "dcf-wacc"].includes(family.key) && members.length !== 3) continue;
      if (family.key === "central-values" && !members.some((m) => m.reference.includes("dcf.value.base"))) continue;
      const claim = groupClaim(family, side, members, atoms, rangeByKey);
      if (!claim) continue;
      relations.set(claim.key, claim);
    }
  }

  for (const relation of relations.values()) {
    const keys = [relation.subject, ...relation.reference];
    relation.adjustment = keys.map((key) => adjustment(atoms.get(key)!, given));
    relation.requiredCaveats = given.statements.filter(({ kind, text }) =>
      // A warning that doubts more than the DCF goes with every value on a multiple too: it may be the one it doubts.
      (keys.some((k) => /^(?:peers|deals)\./.test(k)) && kind === "reliability" && text !== DCF_DOUBTED) ||
      (keys.some((k) => k.startsWith("lbo.")) && ["buyout-too-large", "returnConstraint"].includes(kind)) ||
      (keys.some((k) => k.startsWith("peers.")) && kind === "olderPeer") ||
      (keys.some((k) => k.startsWith("dcf.")) && ["reliability", "finance-arm", "mixedPeriods", "oneOff", "commodity", "chipCycle", "release", "debtEstimate"].includes(kind))
    ).map((s) => s.key);
  }
  const watchItems = watches(given, atoms);
  const statements = given.statements.map((s) => {
    if (!s.statedWith) return s;
    const own = s.statedWith.filter((key) => !DERIVED_ATOMS.has(key));
    return { ...s, statedWith: [...own, ...[...DERIVED_ATOMS].filter(([key, from]) => atoms.has(key) && from.some((x) => own.includes(x))).map(([key]) => key)].sort() };
  });
  const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return {
    ...given,
    statements,
    atoms: [...atoms.values()].sort(byKey),
    ranges: ranges.sort(byKey),
    relations: [...relations.values()].sort(byKey),
    watchItems,
    refused: refused.sort(byKey),
    unrelated: unrelated.sort(byKey),
  };
}

/**
 * How much of the gap between the share price and the base-case DCF value a one-point change in WACC closes: one
 * point lower when the price is above the value, one point higher when it is below. On the values as shown, so a
 * reader can check it; the share is a new atom, dcf.waccGap.closed.
 */
function waccGap(atoms: Map<string, Atom>, relations: Map<string, Relation>, unrelated: Absent[]): void {
  const key = "wacc-gap:market.price:dcf.value.base";
  const price = atoms.get("market.price");
  const base = atoms.get("dcf.value.base");
  if (!price || !base) {
    unrelated.push({ key, reason: `${!price ? "market.price" : "dcf.value.base"} is absent.` });
    return;
  }
  if (price.unit !== "per-share" || base.unit !== "per-share" || !relations.has("compare:market.price:dcf.value.base")) {
    unrelated.push({ key, reason: "The price and DCF are not comparable." });
    return;
  }
  const [p, v] = shownIntegers(price as NumberAtom, base as NumberAtom);
  if (p === v) {
    unrelated.push({ key, reason: "The share price equals the base-case DCF value as shown: there is no gap to close." });
    return;
  }
  const lower = p > v;
  const movedKey = lower ? "dcf.value.waccLower" : "dcf.value.waccHigher";
  const moved = atoms.get(movedKey);
  if (!moved) {
    unrelated.push({ key, reason: `${movedKey} is absent.` });
    return;
  }
  if (moved.unit !== "per-share" || !relations.has("compare:market.price:" + movedKey)) {
    unrelated.push({ key, reason: "The stressed DCF is not comparable." });
    return;
  }
  const cents = (atom: NumberAtom) => Math.round(atom.shown * 100);
  const gap = Math.abs(cents(price) - cents(base));
  const delta = (cents(moved) - cents(base)) * (lower ? 1 : -1);
  if (!gap || !Number.isSafeInteger(gap * 200) || !Number.isSafeInteger(delta * 200)) {
    unrelated.push({ key, reason: "Cannot measure this gap in whole cents." });
    return;
  }
  const change = lower ? "lower" : "higher";
  const direction = delta < 0 ? "away" : delta === 0 ? "unchanged" : delta > gap ? "crosses" : delta === gap ? "reaches" : "closes-part";
  const start = `A WACC one percentage point ${change} takes the base DCF from ${slot(base)} to ${slot(moved)}`;
  let text = start + (direction === "crosses" ? ", crossing" : direction === "reaches" ? ", reaching"
    : direction === "away" ? ", farther from" : ", unchanged relative to") + ` the share price of ${slot(price)}.`;
  if (direction === "closes-part") {
    const rounded = Math.round(100 * delta / gap);
    const edge = 100 * delta < gap ? "under 1%" : 100 * delta > 99 * gap ? "over 99%" : null;
    const share: NumberAtom = {
      key: "dcf.waccGap.closed", label: "Share of the gap closed by a one-point WACC change",
      phrase: "the share of the gap closed", text: edge ?? rounded + "%", unit: "percent",
      measure: "gap-closed", period: price.period, basis: price.basis,
      source: { kind: "derived", formula: "DCF price movement in cents divided by original gap in cents." },
      value: delta / gap, shown: (edge ? (delta * 100 < gap ? 1 : 99) : rounded) / 100, decimals: 0,
    };
    atoms.set(share.key, share);
    text = start + `, closing ${slot(share)} of the gap to the share price of ${slot(price)}.`;
  }
  relations.set(key, {
    ...sides(base, moved, price), explains: true, key, kind: "wacc-gap", atoms: atomsOf(text), direction, size: null,
    unsized: "Sensitivity on the displayed cents.", basis: price.basis, text,
  });
}

/** Terminal value's share of the base-case DCF enterprise value, against fixed bands, on the share as shown. */
function terminalShare(atoms: Map<string, Atom>, relations: Map<string, Relation>, unrelated: Absent[]): void {
  const key = "terminal-share:dcf.terminalShare";
  const share = atoms.get("dcf.terminalShare");
  const ev = atoms.get("dcf.enterpriseValue");
  if (!share || share.unit === "date" || !ev || ev.unit === "date") {
    unrelated.push({ key, reason: `${!share ? "dcf.terminalShare" : "dcf.enterpriseValue"} is absent.` });
    return;
  }
  if (!Number.isFinite(ev.value) || !Number.isFinite(share.value) || ev.basis !== share.basis || ev.measure !== "enterprise-value" || share.measure !== "terminal-share" ||
      share.unit !== "percent" || ev.unit !== "millions" || !Number.isFinite(share.shown) || !Number.isFinite(ev.shown)) {
    unrelated.push({ key, reason: "Terminal share and enterprise value require the same DCF basis." });
    return;
  }
  if (!(ev.shown > 0)) {
    unrelated.push({ key, reason: "The base-case DCF enterprise value is not above zero, so a share of it has no meaning." });
    return;
  }
  const t = Math.round(share.shown * 100);
  const [direction, words] = t < 0 ? ["negative", "below zero: the terminal value takes from it"]
    : t < 50 ? ["under-half", "less than half of it"]
    : t <= 75 ? ["half-to-three-quarters", "from half to three quarters of it"]
    : t <= 100 ? ["over-three-quarters", "more than three quarters of it"]
    : ["over-all", "more than the whole of it, so the forecast years' cash flows are below zero in present value"];
  const text = `Terminal value is ${slot(share)} of the base-case DCF enterprise value, ${slot(ev)}: ${words}.`;
  relations.set(key, { ...sides(share, ev), key, kind: "terminal-share", atoms: atomsOf(text), direction, size: null, unsized: "A share of a whole is placed in fixed bands, not sized.", basis: share.basis, text });
}

function adjustment(atom: Atom, given: MemoAtoms): string {
  const key = atom.key;
  if (key.startsWith("deals.")) return key.includes(".evEbitda.") ? "control EV / EBITDA before stock compensation" : "control EV / revenue";
  if (key.startsWith("peers.")) return key.includes(".evEbitda.") ? "trading EBITDA " + (given.beforeStockComp ? "before" : "after") + " stock compensation"
    : key.includes(".priceEarnings.") ? "trading P/E on diluted ownership including exchangeable units" : "trading multiple";
  if (key.startsWith("lbo.")) return "sponsor financing assumptions";
  if (atom.measure === "revenue-growth") return "consolidated revenue";
  if (key.startsWith("dcf.") && given.statements.some((s) => s.kind === "finance-arm")) return "finance arm valued separately, consolidated revenue";
  if (atom.measure === "ebitda-margin" || key.startsWith("dcf.")) return "model EBITDA after operating adjustments";
  if (key === "market.price") return atom.source.kind === "market" ? "unadjusted closing price" : "analyst price";
  return atom.basis;
}

function watches(given: MemoAtoms, atoms: Map<string, Atom>): WatchItem[] {
  const base = atoms.get("dcf.value.base");
  if (given.lead !== "dcf" || base?.unit !== "per-share" || !(base.shown > 0) || !atoms.has("company.period")) return [];
  const items: WatchItem[] = [];
  for (const kind of ["growth", "margin"]) {
    const key = "watch." + kind;
    if (given.absent.some((a) => a.key === key)) continue;
    const growth = kind === "growth";
    const now = atoms.get(growth ? "company.revenueGrowth" : "company.ebitdaMargin");
    const forecast = atoms.get("dcf." + kind + ".first");
    if (!now || !forecast || now.basis !== "consolidated" || forecast.basis !== now.basis ||
        now.measure !== forecast.measure || now.unit !== "percent" || forecast.unit !== "percent") continue;
    const metric = growth ? "year-over-year revenue growth" : "EBITDA margin (operating income plus D&A divided by revenue)";
    const text = `Watch ${metric}. It was ${slot(now)} for {company.period}. The base DCF assumes ${slot(forecast)} for its first forecast year, a different period from the next filing's trailing twelve months.`;
    items.push({ key, measure: now.measure, now: now.key, forecast: forecast.key, basis: now.basis, text, atoms: atomsOf(text) });
  }
  return items;
}

/** Positional aliases are local to this view. The checker resolves them by the
 * same ordered arrays and validates stable keys and metadata on MemoEvidence. */
export function memoPrompt(e: MemoEvidence): string {
  const facts = new Map(e.atoms.map((a, i) => [a.key, "F" + (i + 1)]));
  const statements = new Map(e.statements.map((s, i) => [s.key, "S" + (i + 1)]));
  const slots = (text: string) => text.replace(/\{([^}]+)\}/g, (_, key) => "{" + facts.get(key) + "}");
  const ids = (keys: string[]) => keys.map((k) => facts.get(k)).join(",");
  const entry = facts.get(ENTRY_PREMIUM);
  return [
    "Facts in USD. DCF and company EBITDA use model adjustments. Subject EBITDA adds back available stock compensation for " +
      (e.beforeStockComp ? "deals and peers" : "deals only") + ". Implied rates hold every year, all other assumptions fixed.",
    ...e.atoms.map((a) => `${facts.get(a.key)} ${slots(a.phrase)} = ${a.text}` +
      (a.basis === "dcf-ex-finance-arm" ? (a.measure === "ebitda-margin" ? " (ex finance arm, consolidated revenue)" : " (ex finance arm)") : "") +
      (a.sample ? " n={" + facts.get(a.sample.countKey) + "}" : "") + (a.key.startsWith("deals.premium.value") ? " (own price plus premium)" : "") +
      (entry && (a.key.startsWith("lbo.irr.") || a.key === "lbo.moic") ? " (from the entry price, not the share price)" : "")),
    "Statements",
    ...e.statements.map((s) => statements.get(s.key) + " " + slots(s.text)),
    "Relations. Only * can explain a price gap. Require listed S caveats.",
    ...e.relations.map((r, i) => {
      const claim = r.kind === "compare" || r.kind === "range"
        ? `${facts.get(r.subject)} ${wording(r.direction, r.size)} ${r.kind === "range" ? "range " : ""}${ids(r.reference)}`
        : slots(r.text);
      return `R${i + 1}${r.explains ? "*" : ""} ${claim} ${r.requiredCaveats.map((k) => statements.get(k)).join(",")}`.trim();
    }),
    "Watch items",
    ...e.watchItems.map((w, i) => "W" + (i + 1) + " " + slots(w.text)),
  ].join("\n");
}
