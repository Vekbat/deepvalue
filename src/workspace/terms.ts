// =============================================================================
// THE ARITHMETIC BEHIND A FIGURE
// A computed figure can carry the terms it was computed from, in order, so the
// sources panel shows the sum with its values ("135,124 ÷ 217.2 = $622.08")
// and not only the recipe. Read top to bottom, as a calculator's tape: each
// term after the first is applied to the running result. Pure.
// =============================================================================

import { formatFigure, type FigureKind } from "./format";

export type TermForm = "reported" | "derived" | "estimated" | "market" | "input" | "model";

export interface Term {
  /** How the term is applied to the running result; absent on the first. */
  op?: "+" | "−" | "×" | "÷";
  label: string;
  /** The value as the app shows it. */
  display: string;
  /** Where the term comes from, so it is set in its own form. */
  form: TermForm;
}

/** One term of a tape. A missing value makes the whole tape missing: no tape is shown with a hole in it. */
export function term(label: string, value: number | null | undefined, kind: FigureKind, form: TermForm, op?: Term["op"], decimals?: number): Term | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return { op, label, display: formatFigure(value, kind, decimals), form };
}

/** The tape, or nothing when any term is missing. */
export function tape(...terms: (Term | null)[]): Term[] | undefined {
  return terms.every((entry): entry is Term => entry !== null) ? terms : undefined;
}
