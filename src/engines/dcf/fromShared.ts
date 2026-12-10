// =============================================================================
// SHARED OPERATING ASSUMPTIONS ↔ DCF ASSUMPTIONS
// =============================================================================

import {
  forYears,
  projectRevenueDrivenLines,
  valueForYear,
  type ProjectionHorizon,
  type SharedOperatingAssumptions,
} from "../shared/projections";
import type { DCFAssumptions } from "./types";

const HORIZONS: readonly number[] = [5, 7, 10];

/** Revenue for each projected year, from a base and a growth schedule. */
function revenuePath(baseRevenue: number, years: number, growth: number[]): number[] {
  return projectRevenueDrivenLines(baseRevenue, years, {
    growthRate: (i) => valueForYear(growth, i),
    daPercent: () => 0,
    sbcPercent: () => 0,
    capexPercent: () => 0,
    nwcPercent: () => 0,
  }).map((year) => year.revenue);
}

/**
 * Replaces the operating inputs of a DCF assumption set with the shared ones.
 * Discount rate, terminal value and equity bridge inputs are kept from `base`.
 *
 * @param baseRevenue The revenue projections grow from, in the DCF's units
 *                    (see `projectionBaseRevenue`). The DCF holds "other
 *                    expenses" as an amount, so the shared percentage has to
 *                    be applied to each year's revenue here.
 */
export function applySharedOperating(
  shared: SharedOperatingAssumptions,
  base: DCFAssumptions,
  baseRevenue: number,
): DCFAssumptions {
  const years = shared.projectionYears;
  const revenue = revenuePath(baseRevenue, years, shared.revenueGrowth);

  return {
    ...base,
    projectionYears: years,
    revenueGrowthRates: forYears(shared.revenueGrowth, years),
    cogsPercent: forYears(shared.cogsPercent, years),
    sgaPercent: forYears(shared.sgaPercent, years),
    rndPercent: forYears(shared.rndPercent, years),
    daPercent: forYears(shared.daPercent, years),
    sbcPercent: forYears(shared.sbcPercent, years),
    otherExpenses: revenue.map((value, i) => value * valueForYear(shared.otherOpexPercent, i)),
    otherExpensesPercent: forYears(shared.otherOpexPercent, years),
    taxRate: new Array<number>(years).fill(shared.taxRate),
    nwcPercent: forYears(shared.nwcPercent, years),
    capexPercent: forYears(shared.capexPercent, years),
  };
}

/**
 * Reads the shared operating inputs back out of a DCF assumption set.
 *
 * The shared set has one tax rate and a horizon of 5, 7 or 10 years; a DCF
 * with a different horizon cannot be expressed, and a tax rate that varies by
 * year is represented by its first year.
 */
export function sharedOperatingFromDcf(
  assumptions: DCFAssumptions,
  baseRevenue: number,
): SharedOperatingAssumptions {
  const years = assumptions.projectionYears;
  if (!HORIZONS.includes(years)) {
    throw new Error(`Shared projections cover 5, 7 or 10 years; this DCF projects ${years}.`);
  }

  const growth = Array.from({ length: years }, (_, i) => assumptions.revenueGrowthRates[i] ?? 0);
  const revenue = revenuePath(baseRevenue, years, growth);

  return {
    projectionYears: years as ProjectionHorizon,
    revenueGrowth: growth,
    cogsPercent: forYears(assumptions.cogsPercent, years),
    sgaPercent: forYears(assumptions.sgaPercent, years),
    rndPercent: forYears(assumptions.rndPercent, years),
    otherOpexPercent: revenue.map((value, i) =>
      value !== 0 ? valueForYear(assumptions.otherExpenses, i) / value : 0,
    ),
    sbcPercent: forYears(assumptions.sbcPercent, years),
    daPercent: forYears(assumptions.daPercent, years),
    capexPercent: forYears(assumptions.capexPercent, years),
    nwcPercent: forYears(assumptions.nwcPercent, years),
    taxRate: valueForYear(assumptions.taxRate, 0),
  };
}
