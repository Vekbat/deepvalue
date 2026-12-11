// =============================================================================
// AN INSURER'S CAPITAL AGAINST ITS OWN HISTORY
// Runbook section 9: a property and casualty insurer holds premiums to equity
// at its five-year median; a life insurer holds equity to assets at its
// five-year median. The median is taken over the years of the five with
// positive net income to common (decision K10 round 1, point 1): a loss year
// depletes equity, so its ratio is not the capital the business runs on.
// Equity above what that ratio needs on today's premiums or assets is excess,
// valued at face; equity below it is a shortfall against the company's own
// history, not a regulatory one (risk-based capital is not read), so the
// caller shows it and does not deduct it. The ratio is stated as an analyst
// states it (premiums to equity as a multiple, equity to assets as a
// percentage) and turned into the equity each dollar of base needs. Pure.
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
  /** Net income to common over the year, as filed: a year without a positive figure is left out of the median. */
  netIncomeToCommon: number | null;
}

export interface InsurerCapitalRule {
  basis: InsurerCapitalBasis;
  /** The stated ratio of each fiscal year in the median, oldest first: of the last five with both figures filed and positive, those with positive net income to common. */
  ratios: { fiscalYear: number; ratio: number }[];
  /** The years of the five left out of the median, oldest first: net income to common is a loss or zero, or not filed. */
  leftOut: { fiscalYear: number; ratio: number; netIncomeToCommon: number | null }[];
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

/** Net income to common above zero: the years the median is taken over. */
const earned = (value: number | null): boolean => value !== null && Number.isFinite(value) && value > 0;

/** The median of the stated ratios of the last fiscal years (runbook: five) with positive net income to common; no target where none has. */
export function insurerCapitalRule(basis: InsurerCapitalBasis, years: InsurerCapitalYear[], window = CAPITAL_RULE_YEARS): InsurerCapitalRule {
  const measured = years
    .map((year) => ({ fiscalYear: year.fiscalYear, ratio: statedRatio(basis, year.equity, year.base), netIncomeToCommon: year.netIncomeToCommon }))
    .filter((entry): entry is { fiscalYear: number; ratio: number; netIncomeToCommon: number | null } => entry.ratio !== null)
    .slice(-window);
  const ratios = measured.filter((entry) => earned(entry.netIncomeToCommon)).map(({ fiscalYear, ratio }) => ({ fiscalYear, ratio }));
  const leftOut = measured.filter((entry) => !earned(entry.netIncomeToCommon));
  return { basis, ratios, leftOut, years: ratios.length, target: median(ratios.map((entry) => entry.ratio)) };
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
