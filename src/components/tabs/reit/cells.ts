// The cells the REIT views build their tables from: a filed figure with its filing, a figure derived from filed ones,
// a model output with its arithmetic, an assumption. Pure.

import type { SheetCell } from "@/components/ui/Sheet";
import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { FigureKind } from "@/workspace/format";
import type { FigureSource } from "@/workspace/store";
import { filingTextSource } from "@/workspace/kinds/reit";
import { figureSource } from "@/workspace/tables/statements";
import type { Term } from "@/workspace/terms";

export const MILLION = 1_000_000;

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/** Amounts in dollars are shown in millions; share and unit counts in millions; everything else as it is. */
const scaled = (value: number, kind: FigureKind): number => (kind === "millions" || kind === "shares" ? value / MILLION : value);

/** A source's note appended: why the figure is shown as it is. */
function withNote(source: FigureSource, note: string): FigureSource {
  switch (source.kind) {
    case "reported":
    case "document":
      return { ...source, note: source.note ? `${source.note}. ${note}` : note };
    case "derived":
    case "model":
      return { ...source, formula: `${source.formula}. ${note}` };
    case "estimated":
      return { ...source, caveat: `${source.caveat} ${note}` };
    default:
      return source;
  }
}

/**
 * A figure from the statements or the REIT lines, opening its filing (or its formula where derived). `negate` shows it
 * taken off (a gain on sale in the FFO bridge), and says so in its source.
 */
export function filedCell(
  company: CompanyFinancials,
  value: SourcedValue | null | undefined,
  kind: FigureKind,
  missing: string,
  options: { negate?: boolean; decimals?: number } = {},
): SheetCell {
  if (!value || !finite(value.value)) return { value: null, kind, decimals: options.decimals, source: { kind: "missing", reason: missing } };
  const source = figureSource(company, value, missing);
  const shown = scaled(options.negate ? -value.value : value.value, kind);
  return {
    value: shown,
    kind,
    decimals: options.decimals,
    source: options.negate && value.value !== 0 ? withNote(source, "Shown with its sign reversed: it is taken off") : source,
  };
}

/** A figure read from the words of a 10-K (FFO as the company reports it): its source names that filing. */
export function filingTextCell(company: CompanyFinancials, value: SourcedValue | null | undefined, filing: { url: string | null; accession: string | null } | null, kind: FigureKind, missing: string): SheetCell {
  if (!value || !finite(value.value)) return { value: null, kind, source: { kind: "missing", reason: missing } };
  return { value: scaled(value.value, kind), kind, source: filingTextSource(company, value, filing, missing) };
}

/** A figure computed by the model on the settings in use, with its arithmetic where given; missing (with the reason) when not finite. */
export function modelCell(value: number | null | undefined, kind: FigureKind, formula: string, terms?: Term[], decimals?: number, missing?: string): SheetCell {
  if (!finite(value)) return { value: null, kind, decimals, source: { kind: "missing", reason: missing ?? `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` } };
  return { value: scaled(value, kind), kind, decimals, source: { kind: "model", formula, ...(terms ? { terms } : {}) } };
}

/** A figure derived from filed figures alone (no assumption), with its formula. */
export function derivedCell(value: number | null | undefined, kind: FigureKind, formula: string, terms?: Term[], decimals?: number, missing?: string): SheetCell {
  if (!finite(value)) return { value: null, kind, decimals, source: { kind: "missing", reason: missing ?? `Not available: ${formula.charAt(0).toLowerCase()}${formula.slice(1)}` } };
  return { value: scaled(value, kind), kind, decimals, source: { kind: "derived", formula, ...(terms ? { terms } : {}) } };
}

/** An empty cell that says why: a line the period does not file. */
export const missingCell = (kind: FigureKind, reason: string): SheetCell => ({ value: null, kind, source: { kind: "missing", reason } });

/** Figure in a sentence, for a title or a tape. */
export { finite };
