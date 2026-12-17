// =============================================================================
// READING A MEMO'S FIGURES
// Finds every figure in a memo's prose and the fact it came from. Used by the
// server's check and by the Memo view to trace and strike figures, so it is
// kept apart from the schema and the instructions to the model (memo.ts): no
// zod and no prompt reach the browser. Pure.
// =============================================================================

import { claimMatches } from "./memoContext";
import type { Memo, MemoRequest } from "./memo";

/** Numbers as they appear in text: digits with separators and decimals, without their sign or unit. */
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/**
 * A date (2026-12-07, or Dec 7, 2026), or a figure as written in prose: a currency sign before
 * it, a % or x after it, when it has them. Dates are matched first so that
 * their parts are never read as figures.
 */
const FIGURE = /(\d{4}-\d{2}-\d{2}|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2}, \d{4})|([-−+]?)([$£€¥₹₩]?)([-−]?)(\d+(?:,\d{3})*(?:\.\d+)?)(%|[x×](?![a-z]))?/gi;

const scales: Record<string, string> = {
  k: "thousand", thousand: "thousand", m: "million", mm: "million", mn: "million", million: "million",
  b: "billion", bn: "billion", billion: "billion", tn: "trillion", trillion: "trillion",
};

/**
 * What makes a number written like a name ("3M") an amount: a currency before
 * it, by sign or code, with or without a space ("$ 3M", "USD 3M", "EUR3M"), a
 * word that states an amount ("charge of 3M", "about 3M", "rose by 3M"), or another
 * number it is ranged or listed with ("2M to 3M", "3M–4M"), or a currency
 * after it ("3M USD", "3M dollars"). Any three capitals before the number
 * count as a currency code, so an unfamiliar code reads as an amount too.
 */
const AMOUNT_BEFORE = [
  /(?:[$£€¥₹₩]|\b[A-Z]{3})\s*$/,
  /\b(?:charges?|costs?|loss(?:es)?|gains?|debt|cash|revenues?|ebitda|fees?|bonus(?:es)?|salar(?:y|ies)|amounts?|sums?|totals?|values?|payments?|savings|expenses?|profits?|income|sales|earnings|proceeds|investments?) of\s+$/i,
  /\b(?:rose|fell|grew|increased|decreased|declined|dropped|climbed|jumped)(?: by| to)?\s+$/i,
  /\b(?:between|about|approx(?:imately|\.)?|roughly|nearly|almost|around|some|over|under|up to|at least|at most|more than|less than|(?:totall?ed|totall?ing|reached|costs?|costing|spent|paid|raised|earned|lost|saved|worth)(?: by)?)\s+$/i,
  /\d\s*(?:thousand|million|billion|trillion|k|mm|mn|m|bn|b|tn)?\s*(?:[-–—]|to|and|or)\s*$/i,
];
const AMOUNT_AFTER = [
  /^\s*(?:[-–—]|to)\s*[-−+]?[$£€¥₹₩]?\d/i,
  /^\s*(?:and|or)\s+[-−+]?[$£€¥₹₩]?\d[\d,.]*\s*(?:thousand|million|billion|trillion|k|mm|mn|m|bn|b|tn)\b/i,
  /^\s*(?:USD|EUR|GBP|CAD|AUD|NZD|JPY|CHF|CNY|RMB|HKD|SGD|INR|KRW|TWD|SEK|NOK|DKK|PLN|MXN|BRL|ZAR|ILS|TRY|AED|SAR|CZK|HUF)\b/,
  /^\s*(?:dollars?|euros?|pounds?|yen|yuan|rupees?)\b/i,
];

/** The same signed amount, currency, scale and suffix must occur together in one fact. */
function figureKey(match: RegExpMatchArray, text: string): string {
  const [written, , before, currency, after, digits, suffix] = match;
  const rest = text.slice(match.index! + written!.length);
  const scale = /^\s*(thousand|million|billion|trillion|k|mm|mn|m|bn|b|tn)\b/i.exec(rest)?.[1]?.toLowerCase();
  const sign = /[-−]/.test(before! + after!) ? "-" : "";
  return sign + currency + canonical(digits!) + (suffix ?? "").toLowerCase().replace("×", "x") + (scale ? scales[scale] : "");
}

// The workspace prints losses as ($12.30), (8.0%) or $(125) million.
// Normalize standalone accounting amounts, without treating the parenthetical
// details in a disclosure or the bounds of a valuation range as losses.
function keysOf(text: string): Set<string> {
  const signed = text.trim().replace(/^([$£€¥₹₩]?)\(([$£€¥₹₩]?\d[\d,.]*(?:%|x)?)\)( (?:million|billion))?$/i, "-$1$2$3");
  return new Set([...signed.matchAll(FIGURE)].filter((match) => !match[1]).map((match) => figureKey(match, signed)));
}

/** A year standing alone in a sentence ("in 2026", "FY2025"): words, not a figure. */
const isYear = (digits: string, unit: boolean): boolean => !unit && /^(19|20)\d\d$/.test(digits);

const numbersOf = (text: string): string[] => (text.match(NUMBER) ?? []).map((token) => token.replace(/,/g, "").replace(/\.$/, ""));

/** The same number however it is written: "1,180" and "1180.0" are one figure. */
const canonical = (token: string): string => String(Number(token.replace(/,/g, "")));

export interface MemoCheck {
  /** How many figures the memo states. */
  figures: number;
  /** Figures in the memo that are not in the facts, as written, with their sign and unit: "$726", "14.2x". */
  unsupported: string[];
}

/** A run of the memo's prose: words, or a figure and the fact it was found in (null when it is in none). */
export type MemoSegment = { kind: "text"; text: string } | { kind: "figure"; text: string; fact: number | null };

/** All of the memo's prose, in reading order. */
export function memoText(memo: Memo): string {
  return [memo.headline, memo.summary, ...memo.sections.flatMap((section) => [section.heading, ...section.paragraphs]), ...memo.caveats].join("\n");
}

/**
 * Splits prose into words and figures, and finds each figure among the facts:
 * first in a fact's value, then in its label ("a 20% yearly return"). Small
 * whole numbers used for counting ("three cases", "5 years") are words unless
 * a fact states them, as are numbers from the company's name and the date,
 * which the model is given outside the facts.
 */
export function memoSegments(text: string, request: Pick<MemoRequest, "company" | "asOf" | "facts">): MemoSegment[] {
  // Some insurers publish their per-share interval under a generic label
  // and identify the actual peer method in a separate field.
  const peerPE = request.facts.some(f => f.label === "Method" && f.value === "P/E against peers");
  const inValue = request.facts.map((fact) => keysOf(fact.value));
  const inLabel = request.facts.map((fact) => keysOf(fact.label));
  const outside = new Set([...numbersOf(request.asOf.replace(/-/g, " ")), ...numbersOf(request.company)].map(canonical));

  const segments: MemoSegment[] = [];
  const words = (piece: string): void => {
    if (!piece) return;
    const last = segments.at(-1);
    if (last?.kind === "text") last.text += piece;
    else segments.push({ kind: "text", text: piece });
  };
  let at = 0;
  for (const match of text.matchAll(FIGURE)) {
    const [written, date, , , , digits] = match;
    const start = match.index;
    words(text.slice(at, start));
    at = start + written.length;
    const value = date ? "" : figureKey(match, text);
    const unit = !date && value !== canonical(digits!);
    // The digits in names like L3Harris and in CET1 can coincide with a
    // count in a disclosure. Keep the whole name out of the source links.
    const nameAt = (name: string) => {
      const offset = name.indexOf(written);
      return offset >= 0 && start >= offset && text.startsWith(name, start - offset) ? start - offset + name.length : -1;
    };
    // A name whose digits run straight into its letters, as in 3M, is the
    // name, never a scaled amount: "3M's valuation" is the company, not "3
    // million". The only unit read must be letters of the name itself, and
    // the whole name must end there, so "$3M", "3MM" and "3 million" stay figures.
    // A possessive is always the name; otherwise an amount's context makes
    // it an amount ("USD 3M", "$ 3M", "charge of 3M", "2M to 3M"), as it would be
    // in any other company's memo.
    const nameRunsOn = (name: string) => {
      const end = nameAt(name);
      if (end <= at || !/\p{L}/u.test(text.charAt(at)) || /[\p{L}\p{N}]/u.test(text.charAt(end))) return false;
      const after = text.slice(end, end + 24);
      if (/^['’]s\b/.test(after)) return true;
      const before = text.slice(Math.max(0, start - 24), start);
      return !AMOUNT_BEFORE.some(context => context.test(before)) && !AMOUNT_AFTER.some(context => context.test(after));
    };
    const inName = !unit ? [request.company, "CET1"].some(name => nameAt(name) >= 0)
      : written === digits && nameRunsOn(request.company);
    if (date || inName || isYear(digits!, unit)) {
      words(written);
      continue;
    }
    const matches = claimMatches(text, start, at);
    const supports = (numbers: Set<string>, index: number) => {
      if (!numbers.has(value)) return false;
      const label = request.facts[index]!.label;
      return matches(label) || (peerPE && label === "Value per share" && matches("Value per share on peer P/E"));
    };
    let fact = inValue.findIndex(supports);
    // A label holds a figure only as part of what it names ("a 20% yearly return"), so only a figure with its unit is looked for there.
    if (fact < 0 && unit) fact = inLabel.findIndex(supports);
    const isCount = /^\d+$/.test(digits!) && Number(digits) <= 12 && !unit;
    if (fact >= 0) segments.push({ kind: "figure", text: written, fact });
    else if ((!unit && outside.has(value)) || isCount) words(written);
    else segments.push({ kind: "figure", text: written, fact: null });
  }
  words(text.slice(at));
  return segments;
}

/** Looks up every figure in the memo among the facts. */
export function checkMemo(memo: Memo, request: MemoRequest): MemoCheck {
  const figures = memoSegments(memoText(memo), request).filter((segment) => segment.kind === "figure");
  const unsupported: string[] = [];
  for (const figure of figures) {
    if (figure.fact === null && !unsupported.includes(figure.text)) unsupported.push(figure.text);
  }
  return { figures: figures.length, unsupported };
}

/** The reader's index includes only amounts actually mentioned, in reading
 * order. A range can supply two different amounts from the same fact. */
export function memoCitations(segments: MemoSegment[]) {
  const seen = new Set<string>();
  const citations: { fact: number; amount: string }[] = [];
  segments.forEach((segment, index) => {
    if (segment.kind !== "figure" || segment.fact === null) return;
    const next = segments[index + 1];
    const amount = segment.text + (next?.kind === "text" ? memoScale(next.text) : "");
    const key = segment.fact + "/" + amount;
    if (seen.has(key)) return;
    seen.add(key);
    citations.push({ fact: segment.fact, amount });
  });
  return citations;
}

export function memoScale(text: string) {
  return /^ ?(?:thousand|million|billion|trillion|bn|mm|mn|tn|m|b|k)\b/i.exec(text)?.[0] ?? "";
}
