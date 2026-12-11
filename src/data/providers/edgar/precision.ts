// =============================================================================
// A FIGURE STATED TWICE
// A filing may state one figure twice, once rounded (a summary table in billions
// beside the statement in millions). These keep the precise statement; two that
// differ by more than the rounding conflict.
// =============================================================================

/** A figure and its precision: decimals as a number, INF as Infinity. */
export interface StatedFigure {
  value: number;
  decimals: number;
}

/** A fact's decimals attribute as a number of decimal places; INF (or none) as Infinity. */
export const precisionOf = (decimals: string | number | null | undefined): number => {
  if (decimals === undefined || decimals === null || decimals === "INF") return Infinity;
  const parsed = Number(decimals);
  return Number.isFinite(parsed) ? parsed : Infinity;
};

/**
 * Two statements of one figure: the same, or the less precise one is the other rounded (a summary table in billions
 * beside the statement in millions), which keeps the precise one; otherwise they conflict and neither is used.
 */
export function sameFigure<T extends StatedFigure>(a: T, b: T): T | null {
  if (a.value === b.value) return a.decimals >= b.decimals ? a : b;
  const [fine, coarse] = a.decimals >= b.decimals ? [a, b] : [b, a];
  if (!Number.isFinite(coarse.decimals) || fine.decimals === coarse.decimals) return null;
  return Math.abs(fine.value - coarse.value) <= 0.5 * 10 ** -coarse.decimals ? fine : null;
}
