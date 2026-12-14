// Local ten-year government yields. Kept apart from the industry beta table so
// the browser can read a bond's name without loading that table.

import type { ReferenceValue } from "./types";

import { yields } from "./yields";

const { GBP, EUR, JPY, CAD, AUD, CHF } = yields;
export const LOCAL_RISK_FREE: Record<string, ReferenceValue & { bond: string }> = { GBP, EUR, JPY, CAD, AUD, CHF };

/** The local ten-year yield for a reporting currency, or null for US dollars and currencies with no entry. */
export function localRiskFree(currency: string | null | undefined): (ReferenceValue & { bond: string }) | null {
  const code = (currency ?? "").trim().toUpperCase();
  return LOCAL_RISK_FREE[code] ?? null;
}

/** The bond the starting risk-free rate is taken from, for labels: "ten-year US Treasury yield". */
export function riskFreeBond(currency: string | null | undefined): string {
  return localRiskFree(currency)?.bond ?? "ten-year US Treasury yield";
}
