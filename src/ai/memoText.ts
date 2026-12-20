// =============================================================================
// READING A MEMO'S FIGURES
// Finds every figure in a memo's prose and the fact it came from. Used by the
// server's check and by the Memo view to trace and strike figures, so it is
// kept apart from the schema and the instructions to the model (memo.ts): no
// zod and no prompt reach the browser. A figure the first reading finds in no
// fact is read a second time, with the same amount and more tolerance for the
// words around it (memoContext.ts; docs/memos.md, "How figures are matched").
// Pure.
// =============================================================================

import { amountLabel, claimMatches, claimMatchesAgain, roleMatches } from "./memoContext";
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
const accountingSigned = (text: string) => text.trim().replace(/^([$£€¥₹₩]?)\(([$£€¥₹₩]?\d[\d,.]*(?:%|x)?)\)( (?:million|billion))?$/i, "-$1$2$3");

function keysOf(text: string): Set<string> {
  const signed = accountingSigned(text);
  return new Set([...signed.matchAll(FIGURE)].filter((match) => !match[1]).map((match) => figureKey(match, signed)));
}

/** A dollar amount written with the word after it ("12 billion dollars") is the same amount as "$12 billion". */
const DOLLARS_AFTER = /^\s*(?:(?:thousand|million|billion|trillion)\s+)?(?:US\s+)?dollars?\b/i;
const withDollar = (key: string) => key.replace(/^(-?)/, "$1$$");

/** Keep each amount paired with its own description in a multi-figure disclosure. */
function amountsIn(fact: MemoRequest["facts"][number]) {
  const signed = accountingSigned(fact.value);
  return [...signed.matchAll(FIGURE)].filter(m => !m[1]).map(m => {
    const end = m.index + m[0].length;
    const key = figureKey(m, signed);
    const label = amountLabel(fact.label, signed, m.index, end);
    return { key: !m[3] && DOLLARS_AFTER.test(signed.slice(end)) ? withDollar(key) : key, label };
  });
}

/** For replay only. This lookup has no claim to validate and never decides a citation. */
export function dollarCandidate(text: string, facts: MemoRequest["facts"]) {
  if (!/^\$[\d,]+(?:\.\d+)? (?:million|billion)$/i.test(text)) return;
  const match = text.matchAll(FIGURE).next().value;
  if (!match) return;
  const key = figureKey(match, text);
  return facts.find(f => amountsIn(f).some(a => a.key === key && a.label === "Revenue"));
}

const SCALE_AFTER = /^\s*(thousand|million|billion|trillion|k|mm|mn|m|bn|b|tn)\b/i;

// A currency outside parentheses or a scale after them makes the sign
// unambiguous. Otherwise a positive parenthetical aside is possible too.
function accountingForm(text: string, match: RegExpMatchArray) {
  const [written, date, before, currency, after, digits, suffix] = match;
  const start = match.index!, end = start + written!.length;
  if (date || before || after || text[start - 1] !== "(" || text[end] !== ")") return null;
  const scale = SCALE_AFTER.exec(text.slice(end + 1))?.[1]?.toLowerCase();
  const outer = /[$£€¥₹₩]/.test(text[start - 2] ?? "") ? text[start - 2]! : "";
  if (!outer && !currency && !scale && !suffix) return null;
  const key = "-" + outer + currency + canonical(digits!) + (suffix ?? "").toLowerCase().replace("×", "x") + (scale ? scales[scale] : "");
  return { start: start - 1 - outer.length, end: end + 1, key, required: !!(outer || scale) };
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
export function memoSegments(text: string, request: Pick<MemoRequest, "company" | "asOf" | "facts"> & { ticker?: string },
  resolved?: (start: number, signedKey: string, end: number, fact: number) => void): MemoSegment[] {
  // Some insurers publish their per-share interval under a generic label
  // and identify the actual peer method in a separate field.
  const peerPE = request.facts.some(f => f.label === "Method" && f.value === "P/E against peers");
  const inValue = request.facts.map((fact) => keysOf(fact.value));
  const inLabel = request.facts.map((fact) => keysOf(fact.label));
  const outside = new Set([...numbersOf(request.asOf.replace(/-/g, " ")), ...numbersOf(request.company)].map(canonical));
  let valueAmounts: ReturnType<typeof amountsIn>[] | undefined;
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
    const accounting = accountingForm(text, match);
    const value = accounting?.required ? accounting.key : date ? "" : figureKey(match, text);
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
    // Both readings see the entire accounting token, including any outer currency.
    const from = accounting?.start ?? start, to = accounting?.end ?? at;
    const matches = claimMatches(text, from, to);
    const role = roleMatches(text, from, to);
    const supports = (numbers: Set<string>, index: number) => {
      if (!numbers.has(value)) return false;
      const label = request.facts[index]!.label;
      return role(label) && (matches(label) || (peerPE && label === "Value per share" && matches("Value per share on peer P/E")));
    };
    let fact = inValue.findIndex(supports);
    if (fact < 0 && unit) fact = inLabel.findIndex(supports);
    if (fact < 0 && !unit && (outside.has(value) || (/^\d+$/.test(digits!) && Number(digits) <= 12))) {
      words(written);
      continue;
    }
    let key = value;
    if (fact < 0) {
      const again = claimMatchesAgain(text, from, to, request.company, request.ticker);
      valueAmounts ??= request.facts.map(amountsIn);
      const read = (wanted: string) => valueAmounts!.findIndex(amounts => amounts.some(a => a.key === wanted && role(a.label) && again(a.label)));
      fact = read(value);
      if (fact < 0 && accounting && !accounting.required) {
        key = accounting.key;
        fact = read(key);
      }
    }
    if (fact >= 0) resolved?.(from, key, to, fact);
    if (accounting && key === accounting.key && fact >= 0) {
      const last = segments.at(-1);
      if (last?.kind === "text") {
        last.text = last.text.slice(0, from - start);
        if (!last.text) segments.pop();
      }
      segments.push({ kind: "figure", text: text.slice(from, to), fact });
      at = to;
    } else segments.push({ kind: "figure", text: written, fact: fact >= 0 ? fact : null });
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
