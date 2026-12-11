// =============================================================================
// AN INSURER'S CAPITAL AGAINST ITS OWN HISTORY
// Runbook section 9: a property and casualty insurer holds premiums to equity
// at its five-year median; a life insurer holds equity to assets at its
// five-year median. Equity above what that ratio needs on today's premiums or
// assets is excess, valued at face; equity below it is a shortfall the owners
// must make good. The ratio is stated as an analyst states it (premiums to
// equity as a multiple, equity to assets as a percentage) and turned into the
// equity each dollar of base needs for the arithmetic. Pure.
// =============================================================================

import { capitalAgainstTarget, type CapitalPosition } from "../capital";
import { median } from "../history";

/** premiumsToEquity: premiums earned ÷ equity (P&C, reinsurers). equityToAssets: equity ÷ assets net of separate accounts (life). */
export type InsurerCapitalBasis = "premiumsToEquity" | "equityToAssets";

export interface InsurerCapitalYear {
  fiscalYear: number;
  /** The equity the method values, at the year end. */
  equity: number | null;
  /** Premiums earned over the year, or assets at the year end. */
  base: number | null;
}

export interface InsurerCapitalRule {
  basis: InsurerCapitalBasis;
  /** Each fiscal year's stated ratio, oldest first, where both figures are filed and positive. */
  ratios: { fiscalYear: number; ratio: number }[];
  /** Years in the median. */
  years: number;
  /** The median stated ratio: the target. */
  target: number | null;
}

/** The fiscal years the median is taken over. */
export const CAPITAL_RULE_YEARS = 5;

/** The ratio as stated for the basis: premiums ÷ equity, or equity ÷ assets. Null where either is missing or not positive. */
export function statedRatio(basis: InsurerCapitalBasis, equity: number | null, base: number | null): number | null {
  if (equity === null || base === null || !Number.isFinite(equity) || !Number.isFinite(base) || equity <= 0 || base <= 0) return null;
  return basis === "premiumsToEquity" ? base / equity : equity / base;
}

/** Equity needed per dollar of base at a stated ratio: 1 ÷ premiums-to-equity, or equity-to-assets as it is. */
export function equityPerBase(basis: InsurerCapitalBasis, stated: number): number | null {
  if (!Number.isFinite(stated) || stated <= 0) return null;
  return basis === "premiumsToEquity" ? 1 / stated : stated;
}

/** The median of the last fiscal years' stated ratios (runbook: five). */
export function insurerCapitalRule(basis: InsurerCapitalBasis, years: InsurerCapitalYear[], window = CAPITAL_RULE_YEARS): InsurerCapitalRule {
  const ratios = years
    .map((year) => ({ fiscalYear: year.fiscalYear, ratio: statedRatio(basis, year.equity, year.base) }))
    .filter((entry): entry is { fiscalYear: number; ratio: number } => entry.ratio !== null)
    .slice(-window);
  return { basis, ratios, years: ratios.length, target: median(ratios.map((entry) => entry.ratio)) };
}

export interface InsurerCapitalPosition extends CapitalPosition {
  basis: InsurerCapitalBasis;
  /** Today's ratio as stated for the basis. */
  stated: number;
  /** The target as stated for the basis. */
  statedTarget: number;
}

/** Equity against what the stated target needs on today's base; null where a figure is missing or not positive. */
export function insurerCapitalPosition(basis: InsurerCapitalBasis, equity: number | null, base: number | null, statedTarget: number | null): InsurerCapitalPosition | null {
  if (statedTarget === null) return null;
  const perBase = equityPerBase(basis, statedTarget);
  const stated = statedRatio(basis, equity, base);
  if (perBase === null || stated === null) return null;
  const position = capitalAgainstTarget(equity, base, perBase);
  return position ? { ...position, basis, stated, statedTarget } : null;
}
