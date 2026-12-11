// =============================================================================
// SUM OF THE PARTS: SENSITIVITY
// Value per share as two assumptions move together: a multiple (or a scale on
// several parts' multiples) on one axis, a haircut, a tax rate or another
// multiple on the other. Each cell re-values the parts; nothing is
// interpolated. Pure.
// =============================================================================

import type { PartInput, PartsInput } from "./types";
import { valueParts } from "./value";

/**
 * One axis of the grid. "multiple" and "haircut" and "taxRate" set the named parts' assumption to each value;
 * "multipleScale" multiplies the named parts' own multiples by each value (1 leaves them as they are).
 */
export interface PartsAxis {
  label: string;
  partIds: string[];
  field: "multiple" | "multipleScale" | "haircut" | "taxRate";
  values: number[];
}

export interface PartsGrid {
  rows: PartsAxis;
  columns: PartsAxis;
  /** Value per share, rows × columns; null where a cell cannot be valued. */
  perShare: (number | null)[][];
}

function apply<S>(part: PartInput<S>, axis: PartsAxis, value: number): PartInput<S> {
  if (!axis.partIds.includes(part.id)) return part;
  switch (axis.field) {
    case "multiple":
      return { ...part, multiple: { value, basis: `${axis.label} set to ${value}` } };
    case "multipleScale":
      return part.multiple ? { ...part, multiple: { value: part.multiple.value * value, basis: `${part.multiple.basis}, × ${value}` } } : part;
    case "haircut":
      return { ...part, haircut: { value, basis: `${axis.label} set to ${value}` } };
    case "taxRate":
      return part.tax ? { ...part, tax: { ...part.tax, rate: { value, basis: `${axis.label} set to ${value}` } } } : part;
  }
}

/** The input with one axis set to a value. */
export const withAxis = <S>(input: PartsInput<S>, axis: PartsAxis, value: number): PartsInput<S> => ({
  ...input,
  parts: input.parts.map((part) => apply(part, axis, value)),
});

export function partsGrid<S>(input: PartsInput<S>, rows: PartsAxis, columns: PartsAxis): PartsGrid {
  return {
    rows,
    columns,
    perShare: rows.values.map((r) => columns.values.map((c) => valueParts(withAxis(withAxis(input, rows, r), columns, c)).bridge.perShare)),
  };
}

/** Values a step apart either side of a centre, e.g. gridSteps(17, 1, 2) → [15, 16, 17, 18, 19]. */
export const gridSteps = (centre: number, step: number, n: number, floor = -Infinity): number[] =>
  Array.from({ length: 2 * n + 1 }, (_, i) => Math.max(Math.round((centre + (i - n) * step) * 1e9) / 1e9, floor));
