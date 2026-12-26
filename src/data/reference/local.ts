// Local ten-year government yields. Kept apart from the industry beta table so
// the browser can read a bond's name without loading that table.

import type { ReferenceValue } from "./types";

import { yields } from "./yields";

/** A rate its publisher had not updated in time says so wherever its source is shown, beside its own date. */
export function datedSource({ late, ...rate }: typeof yields.GBP): ReferenceValue & { bond: string } {
  return late ? { ...rate, source: `${rate.source.replace(/\.$/, "")} (late: the figure for ${late.due} was not available at this release)` } : rate;
}

export const LOCAL_RISK_FREE: Record<string, ReferenceValue & { bond: string }> = {
  GBP: datedSource(yields.GBP), EUR: datedSource(yields.EUR), JPY: datedSource(yields.JPY),
  CAD: datedSource(yields.CAD), AUD: datedSource(yields.AUD), CHF: datedSource(yields.CHF),
};

/** The local ten-year yield for a reporting currency, or null for US dollars and currencies with no entry. */
export function localRiskFree(currency: string | null | undefined): (ReferenceValue & { bond: string }) | null {
  const code = (currency ?? "").trim().toUpperCase();
  return LOCAL_RISK_FREE[code] ?? null;
}

/** The bond the starting risk-free rate is taken from, for labels: "ten-year US Treasury yield". */
export function riskFreeBond(currency: string | null | undefined): string {
  return localRiskFree(currency)?.bond ?? "ten-year US Treasury yield";
}
