// Local ten-year government yields. Kept apart from the industry beta table so
// the browser can read a bond's name without loading that table.

import type { ReferenceValue } from "./types";

/**
 * Ten-year government bond yields for the currencies a company read from its
 * accounts is most likely to report in, so a company outside the US is not
 * discounted at the US Treasury rate. Each is a dated snapshot from the central
 * bank or finance ministry that publishes it (Switzerland: a market quote).
 */
export const LOCAL_RISK_FREE: Record<string, ReferenceValue & { bond: string }> = {
  GBP: {
    value: 0.0515,
    asOf: "2026-12-04",
    bond: "ten-year UK gilt yield",
    source: "Bank of England, nominal par yield, 10-year gilt (IUDMNPY)",
    url: "https://www.bankofengland.co.uk/statistics/yield-curves",
  },
  EUR: {
    value: 0.0326,
    asOf: "2026-12-07",
    bond: "ten-year euro area AAA government yield",
    source: "European Central Bank, euro area AAA government yield curve, 10-year spot rate",
    url: "https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/html/index.en.html",
  },
  JPY: {
    value: 0.0277,
    asOf: "2026-12-07",
    bond: "ten-year Japanese government bond yield",
    source: "Ministry of Finance Japan, JGB interest rates, 10-year",
    url: "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/index.htm",
  },
  CAD: {
    value: 0.0375,
    asOf: "2026-12-07",
    bond: "ten-year Government of Canada bond yield",
    source: "Bank of Canada, benchmark bond yield, 10-year",
    url: "https://www.bankofcanada.ca/rates/interest-rates/canadian-bonds/",
  },
  AUD: {
    value: 0.0492,
    asOf: "2026-12-02",
    bond: "ten-year Australian government bond yield",
    source: "Reserve Bank of Australia, table F2, 10-year government bond",
    url: "https://www.rba.gov.au/statistics/tables/",
  },
  CHF: {
    value: 0.0058,
    asOf: "2026-12-07",
    bond: "ten-year Swiss Confederation bond yield",
    source: "Trading Economics, Switzerland 10-year government bond yield",
    url: "https://tradingeconomics.com/switzerland/government-bond-yield",
  },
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
