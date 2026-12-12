// =============================================================================
// A DEAL READ FROM TEXT: WHAT THE SCREEN SHOWS
// The parts of deal extraction the browser needs: the figures looked for, the
// app's verdict on each, and the deal they make. Kept apart from the schema and
// the instructions to the model (dealExtraction.ts), so neither zod nor the
// prompt is sent to the browser. Pure.
// =============================================================================

import type { ConsiderationType, Deal } from "@/engines/precedents/engine";
import type { DealExtraction, ExtractedFigure } from "./dealExtraction";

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

/** The longest text read in one request. */
export const MAX_SOURCE_CHARACTERS = 400_000;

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

export const STATUS_TEXT: Record<FigureStatus, string> = {
  verified: "Found in the text",
  "number-not-in-quote": "The passage does not support the amount, unit or meaning of this field. The figure is excluded.",
  "quote-not-found": "The passage given is not in the text, so the figure is not added.",
  "no-quote": "No passage was given for this figure, so it is not added.",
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
