// =============================================================================
// VALUATION MEMO: WHAT IS ASKED FOR, AND HOW THE ANSWER IS CHECKED
// The memo is written by Claude from a list of facts the app computed. Claude
// is given no other numbers and is told to use only these. Afterwards every
// figure in the memo is looked up in the facts; one that is not there is
// flagged to the reader. Pure: no network here.
// =============================================================================

import { z } from "zod";

/** One thing the memo may say: a label and the figure exactly as the app shows it. */
export interface Fact {
  /** What the figure is, in words: "DCF value per share, base case". */
  label: string;
  /** The figure as shown in the app: "$725.58", "6.9%", "12.6x", "$210,667 million". Or a sentence, for a caveat. */
  value: string;
}

export interface MemoRequest {
  company: string;
  ticker: string;
  /** The date the memo is written for, ISO format. */
  asOf: string;
  facts: Fact[];
}

export const MemoSchema = z.object({
  headline: z.string().describe("One sentence stating what the valuation shows, with the central figures."),
  summary: z.string().describe("Two or three sentences: the range of value across the methods and what drives it."),
  sections: z
    .array(
      z.object({
        heading: z.string().describe("A plain heading of a few words."),
        paragraphs: z.array(z.string()).describe("One or two short paragraphs."),
      }),
    )
    .describe("Three to five sections: one per method that has results, then what the result is most sensitive to."),
  caveats: z.array(z.string()).describe("What a reader must know before relying on this: data that was estimated or missing, methods with no result, assumptions that carry the answer. One sentence each."),
});

export type Memo = z.infer<typeof MemoSchema>;

export const MEMO_SYSTEM = `You write short valuation notes for an analyst, from results a valuation model has already computed. The reader is a finance professional who will check your figures against the model, so the note must be exact, plain and free of padding.

You are given a list of facts: each is a label and a figure, formatted as the model shows it. These are the only figures you may use.

Rules for figures:
- Use a figure only if it is in the facts, and write it exactly as given, character for character: "$725.58", not "$726" or "about $725"; "6.9%", not "roughly 7%".
- Do not compute new figures: no differences, averages, percentages of one figure against another, or midpoints, unless that exact figure is in the facts.
- If you need to compare two figures, state both and say which is higher; do not state the gap.

What to write:
- A headline sentence, then a summary of two or three sentences.
- A section for each valuation method that has results, saying what it implies and on what assumptions. Skip a method the facts say has no result, and say in the caveats that it is missing.
- A section on what the answer depends on most, drawn from the facts given (for example the share of value in the terminal value, the discount rate, the exit multiple).
- Caveats: every fact labelled as a caveat or data note must be reflected, in your own words.

If the facts say the precedent transactions are sample deals, do not use their figures at all; say in the caveats that no real precedent transactions were entered.

This is an educational tool. Do not recommend buying, selling or holding the shares, do not give a price target, and do not predict the share price. Describe what the model shows.

Write in plain sentences. No bullet points inside paragraphs, no bold, no headings beyond the section headings asked for. Around 350 words in total.`;

export function memoUserMessage(request: MemoRequest): string {
  const facts = request.facts.map((fact) => `- ${fact.label}: ${fact.value}`).join("\n");
  return `Write the valuation note for ${request.company} (${request.ticker}), as of ${request.asOf}, from these facts.\n\n<<<FACTS\n${facts}\nFACTS>>>`;
}

export const MAX_FACTS = 120;

/** Checks a memo request arriving over the network before it is sent on. */
export const MemoRequestSchema = z.object({
  company: z.string().min(1).max(120),
  ticker: z.string().regex(/^[A-Z][A-Z0-9.-]{0,9}$/),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  facts: z
    .array(z.object({ label: z.string().min(1).max(200), value: z.string().min(1).max(600) }))
    .min(3)
    .max(MAX_FACTS),
});

// ── Checking the memo against the facts ─────────────────────────────────────

/** Numbers as they appear in text: digits with separators and decimals, without their sign or unit. */
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/**
 * A date (2026-12-07), or a figure as written in prose: a dollar sign before
 * it, a % or x after it, when it has them. Dates are matched first so that
 * their parts are never read as figures.
 */
const FIGURE = /(\d{4}-\d{2}-\d{2})|(\$)?(\d[\d,]*(?:\.\d+)?)(%|x(?![a-z]))?/gi;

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
  const inValue = request.facts.map((fact) => new Set(numbersOf(fact.value).map(canonical)));
  const inLabel = request.facts.map((fact) => new Set(numbersOf(fact.label).map(canonical)));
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
    const [written, date, dollar, digits, suffix] = match;
    const start = match.index;
    words(text.slice(at, start));
    at = start + written.length;
    const unit = Boolean(dollar || suffix);
    if (date || isYear(digits!, unit)) {
      words(written);
      continue;
    }
    const value = canonical(digits!);
    let fact = inValue.findIndex((numbers) => numbers.has(value));
    // A label holds a figure only as part of what it names ("a 20% yearly return"), so only a figure with its unit is looked for there.
    if (fact < 0 && unit) fact = inLabel.findIndex((numbers) => numbers.has(value));
    const isCount = /^\d+$/.test(digits!) && Number(digits) <= 12 && !unit;
    if (fact >= 0) segments.push({ kind: "figure", text: written, fact });
    else if (outside.has(value) || isCount) words(written);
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
