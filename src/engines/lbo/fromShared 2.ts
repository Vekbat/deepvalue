// =============================================================================
// SHARED OPERATING ASSUMPTIONS → LBO OPERATING ASSUMPTIONS
// =============================================================================

import {
  ebitdaMarginForYear,
  forYears,
  valueForYear,
  type SharedOperatingAssumptions,
} from "../shared/projections";
import type { OperatingAssumptions } from "./types/assumptions";

/**
 * Replaces the operating inputs of an LBO case with the shared ones.
 *
 * The LBO projects EBITDA from a margin. The margin is derived from the shared
 * cost lines, and the same lines fill the detailed cost build, so switching
 * the build on or off does not move EBITDA. Buyer-specific inputs (base-rate
 * forecast, management fee, synergies, one-time costs) are kept from `base`,
 * with per-year arrays stretched to the shared horizon.
 */
export function applySharedOperating(
  shared: SharedOperatingAssumptions,
  base: OperatingAssumptions,
): OperatingAssumptions {
  const years = shared.projectionYears;
  const perYear = <T>(build: (yearIndex: number) => T): T[] =>
    Array.from({ length: years }, (_, i) => build(i));

  return {
    ...base,
    projectionYears: years,
    revenueGrowth: forYears(shared.revenueGrowth, years),
    ebitdaMargin: perYear((i) => ebitdaMarginForYear(shared, i)),
    daPercent: forYears(shared.daPercent, years),
    sbcPercent: forYears(shared.sbcPercent, years),
    detailedCostBuild: {
      enabled: base.detailedCostBuild?.enabled ?? false,
      grossMargin: perYear((i) => 1 - valueForYear(shared.cogsPercent, i)),
      sgnaPercent: forYears(shared.sgaPercent, years),
      rdPercent: forYears(shared.rndPercent, years),
      otherOpExPercent: perYear(
        (i) => valueForYear(shared.otherOpexPercent, i) + valueForYear(shared.sbcPercent, i),
      ),
    },
    taxRate: shared.taxRate,
    capexPercent: forYears(shared.capexPercent, years),
    nwcPercent: forYears(shared.nwcPercent, years),
    sofrForecast: forYears(base.sofrForecast, years),
    synergies: {
      ...base.synergies,
      phaseInPct: forYears(base.synergies.phaseInPct, years),
    },
  };
}
