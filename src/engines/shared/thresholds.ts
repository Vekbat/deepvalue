// =============================================================================
// CLASSIFICATION THRESHOLDS, SCALED FOR THE STABILITY CHECK
// The rules that classify a company's history (a one-off year, a company that
// has turned profitable, a cyclical peak or a commodity spike, an upside
// one-off, a recurring charge) each turn on a threshold. A company whose value
// swings when one of them moves by a tenth sits on a knife-edge: the universe
// report recomputes each company's headline with every threshold at 0.9 and
// 1.1 times, and with the charges added back at 95% and 105%, and puts any
// company whose headline moves more than 15% under review (scripts/universe/
// stability.ts). Only that check sets a scale; the app always runs at 1.
// =============================================================================

/** The thresholds the stability check moves, by name, with where each is set. */
export const CLASSIFICATION_THRESHOLDS = {
  oneOffMarginGap: "a one-off year's margin gap (ONE_OFF_MARGIN_GAP, engines/shared/defaults.ts)",
  oneOffRevenueMove: "a one-off year's revenue move (ONE_OFF_REVENUE_MOVE)",
  latestMarginShare: "the turned-profitable share of the latest margin (LATEST_MARGIN_SHARE)",
  peakMarginMultiple: "a cyclical peak's margin multiple (PEAK_MARGIN_MULTIPLE)",
  cycleFallShare: "a cyclical peak's fall within the cycle (CYCLE_FALL_SHARE)",
  commoditySpikeMultiple: "a commodity spike's EBITDA multiple (COMMODITY_SPIKE_MULTIPLE)",
  commodityCycleFall: "a commodity spike's fall within the cycle (COMMODITY_CYCLE_FALL)",
  upsideMarginMultiple: "an upside one-off's margin multiple (UPSIDE_MARGIN_MULTIPLE)",
  recurrenceMateriality: "a recurring charge's materiality floor (RECURRING_CHARGE_RULE, workspace/adjustments.ts)",
} as const;

export type ClassificationThreshold = keyof typeof CLASSIFICATION_THRESHOLDS;

/** A scale on each threshold, and on the charges added back to EBITDA ("addBacks"). */
export type ThresholdScales = Partial<Record<ClassificationThreshold | "addBacks", number>>;

let scales: ThresholdScales = {};

/** A threshold's value under the scales in force: its base everywhere but inside withThresholdScales. */
export const scaled = (name: ClassificationThreshold | "addBacks", base: number): number => base * (scales[name] ?? 1);

/** Runs `run` with the thresholds scaled, then restores them. Calls must not overlap: the stability check runs one at a time. */
export async function withThresholdScales<T>(next: ThresholdScales, run: () => Promise<T> | T): Promise<T> {
  const before = scales;
  scales = next;
  try {
    return await run();
  } finally {
    scales = before;
  }
}
