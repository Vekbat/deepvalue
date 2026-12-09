// =============================================================================
// PANDEMIC REVENUE
// The covered companies whose revenue fell by more than 15% in the pandemic's
// first fiscal year, with their revenue before it. Written by
// scripts/universe/pandemic.ts from SEC EDGAR. Their growth is measured from
// the year before the pandemic, not from the recovery years the saved history
// starts in (src/engines/shared/defaults.ts).
// =============================================================================

import file from "./pandemic-revenue.json";

export interface PandemicRevenue {
  /** The last fiscal year before the pandemic: its end date, ISO, and revenue in dollars. */
  before: { end: string; revenue: number };
  /** The fiscal year after it. */
  after: { end: string; revenue: number };
  /** The fall from one to the other, as a share. */
  fall: number;
}

interface PandemicFile {
  source: string;
  url: string;
  method: string;
  retrieved: string;
  companies: Record<string, PandemicRevenue>;
}

export const PANDEMIC_REVENUE = file as PandemicFile;

export function pandemicRevenue(ticker: string): PandemicRevenue | null {
  return PANDEMIC_REVENUE.companies[ticker.trim().toUpperCase()] ?? null;
}
