// =============================================================================
// DEAL EXTRACTION: WHAT IS ASKED FOR, AND HOW THE ANSWER IS CHECKED
// The schema Claude fills when it reads a deal announcement, the instructions
// it is given, and the check that every figure it returns is backed by a
// passage that is really in the text. No network here: this file is pure, so
// the check can be tested without a key.
//
// The product's claim is that every number is traceable. A model's reading of
// a filing only meets that claim if each figure comes with the words it was
// read from, and those words are confirmed to be in the filing.
// =============================================================================

import { z } from "zod";
import type { ConsiderationType, Deal } from "@/engines/precedents/engine";

/** One figure read from the text: the value, the passage it was read from, and what it measures. */
const Figure = z.object({
  value: z.number().nullable().describe("The figure, in the unit the field asks for. Null when the text does not state it."),
  quote: z
    .string()
    .nullable()
    .describe("The passage the figure was read from, copied from the text character for character, at most 300 characters. Null when the figure is null."),
  basis: z
    .string()
    .nullable()
    .describe('What the figure measures when that needs saying, for example "fiscal year 2023", "last twelve months to 30 September 2023", "includes assumed net debt". Null when there is nothing to add.'),
});

export const DealExtractionSchema = z.object({
  target: z.string().nullable().describe("The company being acquired, as named in the text."),
  acquirer: z.string().nullable().describe("The company or sponsor making the acquisition, as named in the text."),
  announced: z.string().nullable().describe("The date the deal was announced, as YYYY-MM-DD. Null when the text gives no date."),
  consideration: z.enum(["cash", "stock", "mixed", "unknown"]).describe("How the price is paid."),
  enterpriseValueMillions: Figure.describe("Total value of the transaction including debt assumed, in millions of US dollars."),
  equityValueMillions: Figure.describe("Value of the equity purchased, in millions of US dollars."),
  offerPricePerShare: Figure.describe("Price offered for each share of the target, in US dollars."),
  premiumPercent: Figure.describe("Premium of the offer over the target's share price before the deal, in percent: 30 for 30%."),
  revenueMillions: Figure.describe("The target's revenue for the latest full period the text gives, in millions of US dollars."),
  ebitdaMillions: Figure.describe("The target's EBITDA for the latest full period the text gives, in millions of US dollars."),
  notes: z.string().describe("Anything the analyst should know before using these figures: ambiguity, a figure that is the acquirer's rather than the target's, more than one candidate value. Empty when there is nothing."),
});

export type DealExtraction = z.infer<typeof DealExtractionSchema>;
export type ExtractedFigure = z.infer<typeof Figure>;

export const FIGURE_FIELDS = [
  "enterpriseValueMillions",
  "equityValueMillions",
  "offerPricePerShare",
  "premiumPercent",
  "revenueMillions",
  "ebitdaMillions",
] as const;
export type FigureField = (typeof FIGURE_FIELDS)[number];

export const FIGURE_LABEL: Record<FigureField, string> = {
  enterpriseValueMillions: "Enterprise value ($ millions)",
  equityValueMillions: "Equity value ($ millions)",
  offerPricePerShare: "Offer price per share ($)",
  premiumPercent: "Premium paid (%)",
  revenueMillions: "Target's revenue ($ millions)",
  ebitdaMillions: "Target's EBITDA ($ millions)",
};

/** The standing instructions. Kept free of anything that changes between requests, so they can be cached. */
export const EXTRACTION_SYSTEM = `You read announcements of company acquisitions (press releases, 8-K exhibits, merger proxy excerpts) and record the terms of the deal for an analyst building a table of precedent transactions.

The analyst will use your figures to compute valuation multiples, so a wrong figure is worse than a missing one. Record a figure only when the text states it. Do not compute a figure the text does not give: no enterprise value built from a share price and a share count, no premium worked out from two prices, no EBITDA backed out of a multiple. If the text gives a multiple but not the EBITDA, leave EBITDA null and mention the multiple in the notes.

For every figure you record, copy the passage you read it from, character for character, so the analyst can find it in the text. The passage must contain the number itself. Keep it to the sentence or clause that states the figure.

Units: amounts in millions of US dollars (so $68.7 billion is 68700), the premium in percent (so 45% is 45), the offer price in dollars a share. If an amount is in another currency, leave it null and say so in the notes.

Revenue and EBITDA are the target's, not the acquirer's and not the combined company's. Say in the basis which period each covers. A projected or "expected" figure is not a reported one: leave the field null and mention it in the notes.

Where the text gives both an equity value and a total value including debt, record both in their own fields. Where it gives one "transaction value" without saying which, put it in the enterprise value only if the text says it includes debt; otherwise put it in the equity value and say in the notes that the text did not specify.

If the text is not about an acquisition, return nulls and say so in the notes.`;

export const extractionUserMessage = (text: string): string =>
  `Record the terms of the deal announced in the text between the markers.\n\n<<<TEXT\n${text}\nTEXT>>>`;

/** The longest text accepted, in characters. A full merger proxy is longer; the announcement or its summary of terms is what is wanted. */
export const MAX_SOURCE_CHARACTERS = 400_000;

// ── Checking the answer against the text ────────────────────────────────────

export type FigureStatus =
  /** The passage is in the text and contains the figure. */
  | "verified"
  /** The passage is in the text, but the figure could not be found in it. */
  | "number-not-in-quote"
  /** The passage is not in the text. */
  | "quote-not-found"
  /** A figure with no passage to back it. */
  | "no-quote"
  /** The text does not state this figure. */
  | "not-stated";

export interface CheckedFigure extends ExtractedFigure {
  field: FigureField;
  status: FigureStatus;
}

export interface CheckedExtraction {
  extraction: DealExtraction;
  figures: CheckedFigure[];
  /** How many figures were returned, and how many of those are verified. */
  stated: number;
  verified: number;
}

/** Text reduced to what matters for finding a passage: lower case, one space between words, plain quotes and dashes. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SCALE_WORDS: [RegExp, number][] = [
  [/^\s*(trillion|tn)\b/, 1_000_000],
  [/^\s*(billion|bn)\b/, 1_000],
  [/^\s*b\b/, 1_000],
  [/^\s*(million|mn|mm)\b/, 1],
  [/^\s*m\b/, 1],
  [/^\s*(thousand|k)\b/, 0.001],
];

/**
 * Every number in a passage, as the amounts it could stand for: the bare
 * number, and, where a scale word follows it, the amount in millions.
 */
export function numbersIn(passage: string): { bare: number; inMillions: number | null }[] {
  const found: { bare: number; inMillions: number | null }[] = [];
  const text = normalise(passage);
  const pattern = /\d[\d,]*(?:\.\d+)?/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const bare = Number(match[0].replace(/,/g, ""));
    if (!Number.isFinite(bare)) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 12);
    const scale = SCALE_WORDS.find(([word]) => word.test(after))?.[1] ?? null;
    found.push({ bare, inMillions: scale === null ? null : bare * scale });
  }
  return found;
}

const close = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(b) * 0.005, 0.005);

/** True when the passage states the figure, in the unit the field is held in. */
export function quoteStates(field: FigureField, value: number, quote: string): boolean {
  const numbers = numbersIn(quote);
  if (field === "offerPricePerShare" || field === "premiumPercent") return numbers.some((n) => close(n.bare, value));
  // An amount in millions: stated with a scale word, or written out in full dollars, or already in millions in a table.
  return numbers.some((n) => (n.inMillions !== null && close(n.inMillions, value)) || close(n.bare / 1_000_000, value) || close(n.bare, value));
}

export function checkExtraction(extraction: DealExtraction, sourceText: string): CheckedExtraction {
  const source = normalise(sourceText);
  const figures = FIGURE_FIELDS.map((field): CheckedFigure => {
    const figure = extraction[field];
    let status: FigureStatus;
    if (figure.value === null) status = "not-stated";
    else if (!figure.quote || !figure.quote.trim()) status = "no-quote";
    else if (!source.includes(normalise(figure.quote))) status = "quote-not-found";
    else status = quoteStates(field, figure.value, figure.quote) ? "verified" : "number-not-in-quote";
    return { ...figure, field, status };
  });
  const stated = figures.filter((figure) => figure.status !== "not-stated");
  return { extraction, figures, stated: stated.length, verified: stated.filter((figure) => figure.status === "verified").length };
}

export const STATUS_TEXT: Record<FigureStatus, string> = {
  verified: "Found in the text",
  "number-not-in-quote": "The passage is in the text, but this figure is not in the passage. Check it before using it.",
  "quote-not-found": "The passage given is not in the text. Do not use this figure without finding it yourself.",
  "no-quote": "No passage was given for this figure. Do not use it without finding it yourself.",
  "not-stated": "Not stated in the text",
};

/**
 * The deal an extraction describes, keeping only the figures that were found
 * in the text. A figure that failed its check is left empty, to be typed by the
 * analyst after reading the passage.
 */
export function dealFromExtraction(checked: CheckedExtraction, id: string, sourceLabel: string): Deal {
  const { extraction } = checked;
  const verified = (field: FigureField): number | null => {
    const figure = checked.figures.find((entry) => entry.field === field)!;
    return figure.status === "verified" ? figure.value : null;
  };
  const premium = verified("premiumPercent");
  return {
    id,
    target: extraction.target?.trim() || "Not named",
    acquirer: extraction.acquirer?.trim() || "Not stated",
    announced: extraction.announced && /^\d{4}-\d{2}-\d{2}$/.test(extraction.announced) ? extraction.announced : "",
    enterpriseValue: verified("enterpriseValueMillions"),
    equityValue: verified("equityValueMillions"),
    revenue: verified("revenueMillions"),
    ebitda: verified("ebitdaMillions"),
    premium: premium === null ? null : premium / 100,
    consideration: extraction.consideration as ConsiderationType,
    source: sourceLabel,
  };
}
