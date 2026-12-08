// =============================================================================
// SHARED OPERATING PROJECTIONS
// One set of operating assumptions that drives every model which projects the
// business forward (DCF and LBO today).
//
// Two pieces live here:
//   1. projectRevenueDrivenLines: the arithmetic both engines share. Revenue
//      compounds from a base; D&A, stock-based compensation and capex are a
//      percentage of revenue; the change in working capital is a percentage of
//      the change in revenue. Both engines call it, so they cannot drift.
//   2. SharedOperatingAssumptions: the inputs a user sets once. Each engine has
//      a mapper (`dcf/fromShared`, `lbo/fromShared`) that turns the set into
//      its own assumption shape.
// =============================================================================

// ── 1. Shared arithmetic ────────────────────────────────────────────────────

/** Per-year driver lookups. `yearIndex` is zero-based: 0 is the first projected year. */
export interface RevenueDrivers {
  growthRate: (yearIndex: number) => number;
  daPercent: (yearIndex: number) => number;
  sbcPercent: (yearIndex: number) => number;
  capexPercent: (yearIndex: number) => number;
  /** Change in working capital as a fraction of the change in revenue. */
  nwcPercent: (yearIndex: number) => number;
}

export interface RevenueDrivenYear {
  priorRevenue: number;
  growthRate: number;
  revenue: number;
  depreciationAndAmortization: number;
  stockBasedCompensation: number;
  /** Positive: an outflow. */
  capex: number;
  /** Positive: working capital absorbed cash. */
  changeInNwc: number;
}

export function projectRevenueDrivenLines(
  baseRevenue: number,
  years: number,
  drivers: RevenueDrivers,
): RevenueDrivenYear[] {
  const projected: RevenueDrivenYear[] = [];
  let priorRevenue = baseRevenue;

  for (let i = 0; i < years; i += 1) {
    const growthRate = drivers.growthRate(i);
    const revenue = priorRevenue * (1 + growthRate);

    projected.push({
      priorRevenue,
      growthRate,
      revenue,
      depreciationAndAmortization: revenue * drivers.daPercent(i),
      stockBasedCompensation: revenue * drivers.sbcPercent(i),
      capex: revenue * drivers.capexPercent(i),
      changeInNwc: (revenue - priorRevenue) * drivers.nwcPercent(i),
    });

    priorRevenue = revenue;
  }

  return projected;
}

// ── 2. The shared assumption set ────────────────────────────────────────────

export type ProjectionHorizon = 5 | 7 | 10;

/**
 * Every array holds one value per projected year. An array shorter than the
 * horizon repeats its last value.
 */
export interface SharedOperatingAssumptions {
  projectionYears: ProjectionHorizon;
  /** Year-on-year revenue growth, as a decimal. */
  revenueGrowth: number[];

  // Cost lines, each as a fraction of revenue. They are stated before
  // depreciation, amortization and stock-based compensation, which have their
  // own lines below, so nothing is counted twice.
  cogsPercent: number[];
  sgaPercent: number[];
  rndPercent: number[];
  otherOpexPercent: number[];

  sbcPercent: number[];
  daPercent: number[];
  capexPercent: number[];
  /** Change in working capital as a fraction of the change in revenue. */
  nwcPercent: number[];
  taxRate: number;
}

/** Reads a per-year value, repeating the last one past the end of the array. */
export function valueForYear(values: number[], yearIndex: number): number {
  if (values.length === 0) return 0;
  return values[Math.min(yearIndex, values.length - 1)] ?? 0;
}

/** Stretches or trims a per-year array to exactly `years` values. */
export function forYears(values: number[], years: number): number[] {
  return Array.from({ length: years }, (_, i) => valueForYear(values, i));
}

/**
 * EBITDA as a fraction of revenue implied by the cost lines. Stock-based
 * compensation is treated as an expense, so this is EBITDA after SBC.
 */
export function ebitdaMarginForYear(
  assumptions: SharedOperatingAssumptions,
  yearIndex: number,
): number {
  const grossMargin = 1 - valueForYear(assumptions.cogsPercent, yearIndex);
  const otherAndSbc =
    valueForYear(assumptions.otherOpexPercent, yearIndex) +
    valueForYear(assumptions.sbcPercent, yearIndex);
  return (
    grossMargin -
    valueForYear(assumptions.sgaPercent, yearIndex) -
    valueForYear(assumptions.rndPercent, yearIndex) -
    otherAndSbc
  );
}

// ── Local overrides ─────────────────────────────────────────────────────────
// A model may replace any shared input with its own value. The override is
// kept beside the shared set, never written into it, so the interface can show
// which inputs a model has changed and offer to put them back.

export type OperatingOverrides = Partial<SharedOperatingAssumptions>;

export type OperatingField = keyof SharedOperatingAssumptions;

function sameValue(a: number | number[], b: number | number[]): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, i) => value === b[i]);
  }
  return a === b;
}

export interface ResolvedOperatingAssumptions {
  assumptions: SharedOperatingAssumptions;
  /** Fields where the model's own value differs from the shared one. */
  overridden: OperatingField[];
}

export function resolveOperatingAssumptions(
  shared: SharedOperatingAssumptions,
  overrides: OperatingOverrides = {},
): ResolvedOperatingAssumptions {
  const overridden: OperatingField[] = [];

  for (const field of Object.keys(overrides) as OperatingField[]) {
    const value = overrides[field];
    if (value !== undefined && !sameValue(value, shared[field])) {
      overridden.push(field);
    }
  }

  const definedOverrides = Object.fromEntries(
    Object.entries(overrides).filter(([, value]) => value !== undefined),
  ) as OperatingOverrides;

  return { assumptions: { ...shared, ...definedOverrides }, overridden };
}
