// =============================================================================
// MEMO RELATIONS
// Comparisons between the memo's atoms (memoAtoms.ts), computed by code so the memo drafter cites them instead of
// working them out: the share price against each value and range, the margin and growth the price implies against the
// forecast's and the history's, how much of the gap a one-point change in WACC closes, how much of the DCF is terminal
// value, and group claims over them (all, none, all but one). Each names the atoms it uses, a direction, a size word
// and a plain sentence whose figures are slots. Then one or two tests for the next filing. Pure.
//
// Two figures are compared only when they measure the same thing on the same basis: `relate` refuses anything else.
// Nothing here feeds the published briefs or the site; the paid memo lane does not read it yet (plan step 3 will).
// =============================================================================

import {
  inWords, memoAtoms, scaleOf, slotsIn,
  type Absent, type Atom, type AtomRange, type Basis, type MemoAtoms, type NumberAtom, type Refusal,
} from "./memoAtoms";
import type { MemoFactsInput } from "./memoFacts";
import { percent } from "./format";

// ── Size words ──────────────────────────────────────────────────────────────

export type SizeWord = "close" | "clear" | "wide";

/** The gap's share of the reference figure, in percent: under CLOSE is close, over WIDE is wide, the rest clear. */
export const CLOSE_PERCENT = 3;
export const WIDE_PERCENT = 25;

/**
 * The size words, fixed. The gap is |subject − reference| on the figures as shown, as a share of the reference (the
 * second figure named). Exactly 3% and exactly 25% are clear. Figures equal as shown are level, and close. A reference
 * of zero or below has no share to take, so the relation has a direction and no size word, and says why. A figure
 * that is missing gives no relation at all: it is listed as absent, never compared as zero.
 */
export const SIZE_RULE: Record<SizeWord, string> = {
  close: `The gap is under ${CLOSE_PERCENT}% of the reference figure, or there is none.`,
  clear: `The gap is from ${CLOSE_PERCENT}% to ${WIDE_PERCENT}% of the reference figure, both ends included.`,
  wide: `The gap is over ${WIDE_PERCENT}% of the reference figure.`,
};

const SIZE_PHRASE: Record<SizeWord, string> = { close: "by a close margin", clear: "by a clear margin", wide: "by a wide margin" };

/** The figures as shown, as integers in the finer of their two steps: comparisons and ties are exact on them. */
function shownIntegers(a: NumberAtom, b: NumberAtom): [number, number] {
  const scale = Math.max(scaleOf(a), scaleOf(b));
  return [Math.round(a.shown * scale), Math.round(b.shown * scale)];
}

/** The size word for a gap against a reference, both integers in one step; null when the reference is zero or below. */
export function sizeWord(gap: number, reference: number): SizeWord | null {
  if (!(reference > 0)) return null;
  const g = Math.abs(gap);
  if (g * 100 < CLOSE_PERCENT * reference) return "close";
  if (g * 100 > WIDE_PERCENT * reference) return "wide";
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
  /**
   * compare: above, below or level. range: above, inside or below (ends inside). wacc-gap: closes-all, closes-part or
   * does-not-close. terminal-share: negative, under-half, half-to-three-quarters, over-three-quarters or over-all.
   * group: all, all-but-one, none or some.
   */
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

export class BasisError extends Error {
  constructor(a: Atom, b: Atom) {
    super(`${a.key} (${a.basis}) and ${b.key} (${b.basis}) are on different bases, so they are not compared.`);
    this.name = "BasisError";
  }
}

export class MeasureError extends Error {
  constructor(a: Atom, b: Atom) {
    super(`${a.key} (${a.measure}, ${a.unit}) and ${b.key} (${b.measure}, ${b.unit}) measure different things, so they are not compared.`);
    this.name = "MeasureError";
  }
}

/** Throws unless the figures can be compared: same basis, same measure, same unit, both numbers. */
export function assertComparable(a: Atom, b: Atom): asserts a is NumberAtom {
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
export function relate(subject: Atom, reference: Atom): Relation {
  assertComparable(subject, reference);
  assertComparable(reference, subject);
  const a = subject as NumberAtom;
  const b = reference as NumberAtom;
  const [x, y] = shownIntegers(a, b);
  const key = `compare:${a.key}:${b.key}`;
  if (x === y) {
    const text = `${cap(a.phrase)}, ${slot(a)}, is level with ${b.phrase}, ${slot(b)}, as shown.`;
    return { key, kind: "compare", atoms: atomsOf(text), direction: "level", size: "close", basis: a.basis, text };
  }
  const direction = x > y ? "above" : "below";
  const size = sizeWord(x - y, y);
  const text = `${cap(a.phrase)}, ${slot(a)}, is ${direction} ${b.phrase}, ${slot(b)}${size ? ", " + SIZE_PHRASE[size] : ""}.`;
  return { key, kind: "compare", atoms: atomsOf(text), direction, size, ...(size ? {} : { unsized: NO_SHARE }), basis: a.basis, text };
}

/** A subject against a range, ends included: below it, inside it or above it, sized against the nearer end. */
export function relateToRange(subject: Atom, range: AtomRange, atoms: ReadonlyMap<string, Atom>): Relation {
  const low = atoms.get(range.low);
  const high = atoms.get(range.high);
  if (!low || !high) throw new Error(`The range ${range.key} has an end missing.`);
  assertComparable(subject, low);
  assertComparable(subject, high);
  assertComparable(low, high);
  const a = subject as NumberAtom;
  const [x, l] = shownIntegers(a, low as NumberAtom);
  const [, h] = shownIntegers(a, high as NumberAtom);
  const key = `range:${a.key}:${range.key}`;
  const where = `the range of ${range.phrase}, ${slot(low)} to ${slot(high)}`;
  if (l > h) throw new Error(`The range ${range.key} runs from a higher figure to a lower one.`);
  if (x >= l && x <= h) {
    const text = `${cap(a.phrase)}, ${slot(a)}, is inside ${where}.`;
    return { key, kind: "range", atoms: atomsOf(text), direction: "inside", size: null, unsized: "A figure inside a range has no gap to it.", basis: a.basis, text };
  }
  const direction = x > h ? "above" : "below";
  const end = x > h ? h : l;
  const size = sizeWord(x - end, end);
  const text = `${cap(a.phrase)}, ${slot(a)}, is ${direction} ${where}${size ? ", " + SIZE_PHRASE[size] : ""}.`;
  return { key, kind: "range", atoms: atomsOf(text), direction, size, ...(size ? {} : { unsized: NO_SHARE }), basis: a.basis, text };
}

// ── The families compared with the share price ──────────────────────────────

const DCF_CASES = ["dcf.value.downside", "dcf.value.base", "dcf.value.upside"];
const DCF_WACC = ["dcf.value.waccHigher", "dcf.value.base", "dcf.value.waccLower"];
const SPONSOR = ["lbo.sponsorPrice.demanding", "lbo.sponsorPrice.minimum"];
const MULTIPLES = ["evRevenue", "evEbitda", "evEbit", "priceEarnings"];
const DEALS = ["evRevenue", "evEbitda", "premium"];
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
  { key: "deal-ranges", noun: "ranges of value per share on the deals' quartile multiples and premiums", subject: "market.price", members: (s) => DEAL_RANGES.map((k) => `range:${s}:${k}`) },
  { key: "all-ranges", noun: "ranges of value per share (the DCF's cases, the peers' quartiles and the deals' quartiles)", subject: "market.price", members: (s) => ["dcf.cases", ...PEER_RANGES, ...DEAL_RANGES].map((k) => `range:${s}:${k}`) },
  { key: "implied-margin-levels", noun: "EBITDA margins it is compared with on its basis", subject: "dcf.implied.margin", members: (s) => IMPLIED_MARGIN_LEVELS.map((k) => `compare:${s}:${k}`) },
  { key: "implied-growth-levels", noun: "revenue growth rates it is compared with", subject: "dcf.implied.growth", members: (s) => IMPLIED_GROWTH_LEVELS.map((k) => `compare:${s}:${k}`) },
];

/** Levels the implied margin is compared with, where they are on its basis: the forecast's, the trailing and the history's. */
const IMPLIED_MARGIN_LEVELS = ["dcf.margin.first", "dcf.margin.final", "dcf.margin.average", "company.ebitdaMargin", "history.margin.average", "history.margin.latestYear"];
/** Levels the implied growth is compared with: the forecast's and, where the starting assumptions state it, the history's. */
const IMPLIED_GROWTH_LEVELS = ["dcf.growth.first", "dcf.growth.final", "dcf.growth.compound", "history.growth"];

const QUANTIFIER = (count: number, of: number): "all" | "none" | "all-but-one" | "some" =>
  count === of ? "all" : count === 0 ? "none" : of >= 3 && count === of - 1 ? "all-but-one" : "some";

function groupClaim(family: Family, side: "above" | "below", members: Relation[], atoms: ReadonlyMap<string, Atom>): Relation {
  const subject = atoms.get(family.subject)!;
  const on = members.filter((relation) => relation.direction === side);
  const off = members.filter((relation) => relation.direction !== side);
  const quantifier = QUANTIFIER(on.length, members.length);
  const n = inWords(members.length);
  const claim = quantifier === "all" ? `${side} every one of the ${n}`
    : quantifier === "none" ? `${side} none of the ${n}`
    : quantifier === "all-but-one" ? `${side} all but one of the ${n}`
    : `${side} ${inWords(on.length)} of the ${n}`;
  const not = quantifier === "all-but-one" ? `: not ${referenceOf(off[0]!, atoms)}` : "";
  const text = `${cap(subject.phrase)}, ${slot(subject)}, is ${claim} ${family.noun}${not}.`;
  return {
    key: `group:${family.key}:${side}`, kind: "group",
    atoms: [...new Set([...atomsOf(text), ...members.flatMap((member) => member.atoms)])].sort(),
    direction: quantifier, size: null, unsized: "A group claim counts its members; each member has its own size word.",
    basis: subject.basis, text,
    group: { family: family.key, side, count: on.length, of: members.length, members: members.map((m) => m.key), exceptions: off.map((m) => m.key) },
  };
}

/** The reference a member relation compares its subject with, in words and slots. */
function referenceOf(relation: Relation, atoms: ReadonlyMap<string, Atom>): string {
  const [, , key] = relation.key.split(":");
  const atom = atoms.get(key!);
  if (atom) return `${atom.phrase}, ${slot(atom)}`;
  const ends = relation.atoms.filter((k) => k.startsWith(key! + ".")).sort();
  const low = ends.find((k) => k.endsWith(".low"));
  const high = ends.find((k) => k.endsWith(".high"));
  return low && high ? `the range ${slot(atoms.get(low)!)} to ${slot(atoms.get(high)!)}` : "one of them";
}

// ── The evidence ────────────────────────────────────────────────────────────

/**
 * A test for the company's next filing: which measure, over which period, and which way would strengthen or weaken the
 * case. "The case" is the base-case DCF value per share against the share price; a test is no forecast of either.
 */
export interface FilingTest {
  key: "filing.margin" | "filing.growth";
  /** What to read in the filing. */
  measure: string;
  /** The period it covers, in words with slots. */
  period: string;
  basis: Basis;
  /** Where the measure stands now, when the memo has it. */
  now?: string;
  /** The threshold at which a reading strengthens the case, and on which side of it. */
  strengthens: { atom: string; side: "at-or-above" | "at-or-below" };
  weakens: { atom: string; side: "at-or-above" | "at-or-below" };
  /** Every atom the sentence names. */
  atoms: string[];
  text: string;
}

export interface MemoEvidence extends MemoAtoms {
  relations: Relation[];
  filingTests: FilingTest[];
  /** Comparisons refused because their figures are on different bases. */
  refused: RefusedRelation[];
  /** Comparisons and tests not made, and why: a missing figure is never compared as zero. */
  unrelated: Absent[];
}

export type MemoEvidenceResult = MemoEvidence | { ok: false; refused: Refusal };

/** A company's atoms, relations and filing tests, or why it gets none. */
export function memoEvidence(kind: string, input: MemoFactsInput | null): MemoEvidenceResult {
  const atoms = memoAtoms(kind, input);
  return atoms.ok ? memoRelations(atoms) : atoms;
}

/** What memoRelations adds to the atoms: dropped from its input, so running it on its own output changes nothing. */
const DERIVED_ATOMS = new Set(["dcf.waccGap.closed"]);
const DERIVED_RANGES = new Set(["dcf.cases", "dcf.waccRange"]);

/** The relations and filing tests over a company's atoms. Pure in the atoms alone. */
export function memoRelations(given: MemoAtoms): MemoEvidence {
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
      relations.set(key, relate(a, b));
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
      relations.set(key, relateToRange(a, range, atoms));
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
  for (const level of IMPLIED_MARGIN_LEVELS) compare("dcf.implied.margin", level);
  for (const level of IMPLIED_GROWTH_LEVELS) compare("dcf.implied.growth", level);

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
      const claim = groupClaim(family, side, members, atoms);
      relations.set(claim.key, claim);
    }
  }

  const filingTests = filingTestsFor(atoms, relations, refused, unrelated);
  const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return {
    ok: true,
    statements: given.statements,
    context: given.context,
    absent: given.absent,
    atoms: [...atoms.values()].sort(byKey),
    ranges: ranges.sort(byKey),
    relations: [...relations.values()].sort(byKey),
    filingTests,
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
  assertComparable(price, base);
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
  assertComparable(moved, base);
  const scale = Math.max(scaleOf(price as NumberAtom), scaleOf(base as NumberAtom), scaleOf(moved as NumberAtom));
  const [P, V, M] = [price, base, moved].map((atom) => Math.round((atom as NumberAtom).shown * scale));
  const closed = (M! - V!) / (P! - V!);
  const change = lower ? "lower" : "higher";
  const verb = lower ? "raises" : "lowers";
  if (!(closed > 0)) {
    const text = `A WACC one percentage point ${change} does not move the base-case DCF value per share, ${slot(base)}, toward the share price, ${slot(price)}: it gives ${slot(moved)}.`;
    relations.set(key, { key, kind: "wacc-gap", atoms: atomsOf(text), direction: "does-not-close", size: null, unsized: "Nothing of the gap is closed.", basis: price.basis, text });
    return;
  }
  const share: NumberAtom = {
    key: "dcf.waccGap.closed", label: `Share of the gap between the share price and the base-case DCF value that a WACC one percentage point ${change} closes`,
    phrase: `the share of the gap to the share price that a WACC one percentage point ${change} closes`, text: percent(closed, 0), unit: "percent",
    measure: "gap-closed", period: price.period, basis: price.basis,
    source: { kind: "derived", formula: `(DCF value per share with WACC one percentage point ${change} − base-case DCF value per share) ÷ (share price − base-case DCF value per share), on the values as shown.` },
    value: closed, shown: Number((Math.round(closed * 100) / 100).toFixed(2)), decimals: 0,
  };
  atoms.set(share.key, share);
  const text = closed >= 1
    ? `A WACC one percentage point ${change} ${verb} the base-case DCF value per share from ${slot(base)} to ${slot(moved)}, which closes the whole gap to the share price, ${slot(price)}.`
    : `A WACC one percentage point ${change} ${verb} the base-case DCF value per share from ${slot(base)} to ${slot(moved)}, closing ${slot(share)} of the gap to the share price, ${slot(price)}.`;
  relations.set(key, {
    key, kind: "wacc-gap", atoms: atomsOf(text), direction: closed >= 1 ? "closes-all" : "closes-part", size: null,
    unsized: "The share of the gap closed is stated as a figure.", basis: price.basis, text,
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
  relations.set(key, { key, kind: "terminal-share", atoms: atomsOf(text), direction, size: null, unsized: "A share of a whole is placed in fixed bands, not sized.", basis: share.basis, text });
}

/**
 * One or two tests for the next filing, from the company's own figures: the reported EBITDA margin and revenue growth,
 * each against the base case's first-year level and the level the share price implies. A threshold only from atoms,
 * on the measured figure's basis. Never a price forecast: each says what a reading would do to the case, the base-case
 * DCF value per share against the share price.
 */
function filingTestsFor(atoms: Map<string, Atom>, relations: Map<string, Relation>, refused: RefusedRelation[], unrelated: Absent[]): FilingTest[] {
  const price = atoms.get("market.price");
  const base = atoms.get("dcf.value.base");
  const period = atoms.get("company.period");
  const pair = relations.get("compare:market.price:dcf.value.base");
  if (!price || !base || !period || !pair || pair.direction === "level") {
    unrelated.push({ key: "filing", reason: !pair ? "There is no base-case DCF value against the share price, so no case to test." : pair.direction === "level" ? "The share price equals the base-case DCF value as shown, so a reading cannot move the case either way." : "company.period is absent." });
    return [];
  }
  // The price above the value: the price implies more than the base case, so a reading at or below the base case's level
  // strengthens the case and one at or above the price's weakens it. The price below the value: the other way round.
  const priceAbove = pair.direction === "above";
  const lower = priceAbove ? "lower" : "higher";
  const specs = [
    {
      key: "filing.margin" as const, measured: "company.ebitdaMargin", forecast: "dcf.margin.first", whole: "dcf.margin.average", implied: "dcf.implied.margin",
      measure: "EBITDA margin, with EBITDA adjusted as here", what: "margin", basis: "consolidated" as Basis,
    },
    {
      key: "filing.growth" as const, measured: null, forecast: "dcf.growth.first", whole: "dcf.growth.compound", implied: "dcf.implied.growth",
      measure: "revenue growth against the same twelve months a year earlier", what: "growth", basis: "consolidated" as Basis,
    },
  ];
  const tests: { test: FilingTest; gap: number }[] = [];
  for (const spec of specs) {
    const forecast = atoms.get(spec.forecast);
    const whole = atoms.get(spec.whole);
    const implied = atoms.get(spec.implied);
    if (!forecast || !whole || !implied || forecast.unit === "date" || whole.unit === "date" || implied.unit === "date") {
      unrelated.push({ key: spec.key, reason: `${!forecast ? spec.forecast : !whole ? spec.whole : spec.implied} is absent, so there is no threshold.` });
      continue;
    }
    // The filing reports the measure on the company's consolidated basis: a threshold on another basis does not apply.
    const off = [forecast, whole, implied].find((atom) => atom.basis !== spec.basis);
    if (off) {
      refused.push({ key: spec.key, atoms: [spec.forecast, spec.implied], reason: `The filing reports the ${spec.what} consolidated; ${off.key} is on the ${off.basis} basis, so it is no threshold for it.` });
      continue;
    }
    const [f, i] = shownIntegers(forecast, implied);
    if (f === i) {
      unrelated.push({ key: spec.key, reason: "The base case's first-year level and the level the share price implies are the same as shown, so a reading cannot separate them." });
      continue;
    }
    // The price implies one level in every year; the base case's path moves. A year's reading separates the two only
    // when the first year sits on the same side of the implied level as the whole forecast does (its average margin or
    // compound growth): a path that starts above the implied level and ends below it cannot be read from one year.
    const [w, i2] = shownIntegers(whole, implied);
    if (w === i2 || (i2 > w) !== (i > f)) {
      unrelated.push({
        key: spec.key,
        reason: w === i2
          ? `The ${spec.what} the share price implies equals the forecast's ${spec.whole === "dcf.margin.average" ? "average" : "compound"} ${spec.what} as shown, so a reading cannot separate them.`
          : `The base case's first-year ${spec.what} is on the other side of the ${spec.what} the share price implies from the forecast as a whole, so one year's reading cannot separate them.`,
      });
      continue;
    }
    // A reading at or beyond the base case's level, away from the price's, supports the base case; one at or beyond the
    // price's supports the price. Which way that moves the value is the DCF's own: the words follow the levels.
    const strengthenSide = i > f ? "at-or-below" : "at-or-above";
    const weakenSide = i > f ? "at-or-above" : "at-or-below";
    const words = (side: string) => side.replace(/-/g, " ");
    const now = spec.measured && atoms.has(spec.measured) ? spec.measured : undefined;
    const periodText = `the twelve months to the first quarter or year the company reports after ${slot(period)}`;
    const text = `Next filing: the ${spec.measure}, for ${periodText}. ${now ? `It is ${slot(atoms.get(now)!)} over ${slot(period)}. ` : ""}`
      + `A reading ${words(strengthenSide)} ${slot(forecast)}, the base case's first-year ${spec.what}, would strengthen the base case's ${lower} value, ${slot(base)}, against the share price, ${slot(price)}; `
      + `a reading ${words(weakenSide)} ${slot(implied)}, the ${spec.what} the share price implies, would weaken it. A reading between the two settles neither.`;
    tests.push({
      gap: Math.abs(i - f) / Math.max(Math.abs(f), 1),
      test: {
        key: spec.key, measure: spec.measure, period: periodText, basis: spec.basis, ...(now ? { now } : {}),
        strengthens: { atom: forecast.key, side: strengthenSide }, weakens: { atom: implied.key, side: weakenSide },
        atoms: atomsOf(text), text,
      },
    });
  }
  // The wider gap first: the reading that separates the two levels most plainly.
  return tests.sort((a, b) => b.gap - a.gap || (a.test.key < b.test.key ? -1 : 1)).map(({ test }) => test);
}
