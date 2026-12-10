// =============================================================================
// VALUATION MEMO: WHAT IS ASKED FOR, AND HOW THE ANSWER IS CHECKED
// The memo is written by Claude from a list of facts the app computed. Claude
// is given no other numbers and is told to use only these. Afterwards every
// figure in the memo is looked up in the facts; one that is not there is
// flagged to the reader. Pure: no network here.
// =============================================================================

import { z } from "zod";
import { longDate } from "@/workspace/format";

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
  // The date in the form the app shows dates in, so a note that mentions it reads like the rest of the page.
  return `Write the valuation note for ${request.company} (${request.ticker}), as of ${longDate(request.asOf)}, from these facts. Write any date the way the facts and this line write them, as "Dec 7, 2026".\n\n<<<FACTS\n${facts}\nFACTS>>>`;
}

export const MAX_FACTS = 120;

/** Checks a memo request arriving over the network before it is sent on. */
export const MemoRequestSchema = z.object({
  company: z.string().min(1).max(120),
  ticker: z.string().regex(/^[A-Z0-9][A-Z0-9.-]{0,9}$/),
  // A real calendar date, not only its shape: 2026-13-01 would pass the pattern and fail when the memo is prepared.
  asOf: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((date) => !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().startsWith(date)),
  facts: z
    .array(z.object({ label: z.string().min(1).max(200), value: z.string().min(1).max(600) }))
    .min(3)
    .max(MAX_FACTS),
});

export * from "./memoText";
