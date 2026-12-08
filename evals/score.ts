// =============================================================================
// SCORING AN EXTRACTION
// Compares what Claude read from an announcement with what the announcement
// states. A figure the text does not give must come back empty: inventing one
// is the worst mistake this feature can make, and it is counted apart. Pure.
// =============================================================================

import { FIGURE_FIELDS, type CheckedExtraction, type FigureField } from "../src/ai/dealExtraction";

/** What an announcement states. A figure may be one value, any of several the text gives, or null for "not stated". */
export interface ExpectedDeal {
  target: string[];
  acquirer: string[];
  announced: string;
  consideration: "cash" | "stock" | "mixed" | "unknown";
  /**
   * For a text that gives one "transaction value" without making clear whether
   * debt is in it: the value must appear as either the enterprise value or the
   * equity value, and the other must be empty.
   */
  transactionValueMillions?: number;
  figures: Partial<Record<FigureField, number | number[] | null>>;
}

export interface EvalDeal {
  id: string;
  description: string;
  url: string;
  expected: ExpectedDeal;
}

export type Verdict =
  | "correct"
  /** A figure was returned that the text does not state. */
  | "invented"
  /** The text states the figure and it was not returned. */
  | "missed"
  /** A figure was returned, and it is the wrong one. */
  | "wrong";

export interface FieldScore {
  field: string;
  verdict: Verdict;
  expected: string;
  got: string;
}

export interface DealScore {
  id: string;
  fields: FieldScore[];
  correct: number;
  total: number;
  invented: number;
  /** Figures returned, and how many of them the app's own check found in the text. */
  stated: number;
  verified: number;
}

const close = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(Math.abs(b) * 0.005, 0.005);
const show = (value: unknown): string => (value === null || value === undefined ? "not stated" : Array.isArray(value) ? value.join(" or ") : String(value));
const names = (text: string | null, expected: string[]): boolean => text !== null && expected.some((name) => text.toLowerCase().includes(name.toLowerCase()));

function figureVerdict(got: number | null, expected: number | number[] | null): Verdict {
  if (expected === null) return got === null ? "correct" : "invented";
  if (got === null) return "missed";
  return [expected].flat().some((value) => close(got, value)) ? "correct" : "wrong";
}

export function scoreDeal(deal: EvalDeal, checked: CheckedExtraction): DealScore {
  const { extraction } = checked;
  const { expected } = deal;
  const fields: FieldScore[] = [
    { field: "target", verdict: names(extraction.target, expected.target) ? "correct" : extraction.target === null ? "missed" : "wrong", expected: expected.target[0]!, got: show(extraction.target) },
    { field: "acquirer", verdict: names(extraction.acquirer, expected.acquirer) ? "correct" : extraction.acquirer === null ? "missed" : "wrong", expected: expected.acquirer[0]!, got: show(extraction.acquirer) },
    { field: "announced", verdict: extraction.announced === expected.announced ? "correct" : extraction.announced === null ? "missed" : "wrong", expected: expected.announced, got: show(extraction.announced) },
    { field: "consideration", verdict: extraction.consideration === expected.consideration ? "correct" : "wrong", expected: expected.consideration, got: extraction.consideration },
  ];

  const transactionValue = expected.transactionValueMillions;
  for (const field of FIGURE_FIELDS) {
    const got = extraction[field].value;
    if (transactionValue !== undefined && (field === "enterpriseValueMillions" || field === "equityValueMillions")) continue;
    if (!(field in expected.figures)) continue;
    const want = expected.figures[field] ?? null;
    fields.push({ field, verdict: figureVerdict(got, want), expected: show(want), got: show(got) });
  }
  if (transactionValue !== undefined) {
    const enterprise = extraction.enterpriseValueMillions.value;
    const equity = extraction.equityValueMillions.value;
    const given = [enterprise, equity].filter((value): value is number => value !== null);
    const verdict: Verdict = given.length === 0 ? "missed" : given.length === 1 && close(given[0]!, transactionValue) ? "correct" : given.length === 2 ? "invented" : "wrong";
    fields.push({ field: "transaction value (enterprise or equity, not both)", verdict, expected: String(transactionValue), got: `enterprise ${show(enterprise)}, equity ${show(equity)}` });
  }

  return {
    id: deal.id,
    fields,
    correct: fields.filter((field) => field.verdict === "correct").length,
    total: fields.length,
    invented: fields.filter((field) => field.verdict === "invented").length,
    stated: checked.stated,
    verified: checked.verified,
  };
}

export interface EvalSummary {
  deals: number;
  correct: number;
  total: number;
  accuracy: number;
  invented: number;
  stated: number;
  verified: number;
}

export function summarise(scores: DealScore[]): EvalSummary {
  const sum = (pick: (score: DealScore) => number): number => scores.reduce((acc, score) => acc + pick(score), 0);
  const total = sum((score) => score.total);
  return {
    deals: scores.length,
    correct: sum((score) => score.correct),
    total,
    accuracy: total === 0 ? 0 : sum((score) => score.correct) / total,
    invented: sum((score) => score.invented),
    stated: sum((score) => score.stated),
    verified: sum((score) => score.verified),
  };
}
