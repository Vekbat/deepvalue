// =============================================================================
// REFERENCE DATA
// Market-wide inputs to the cost of capital. Each carries the date it describes
// and where it came from, so the interface can show both.
//
//   Risk-free rate        US Treasury daily par yield curve, 10-year; for a
//                         company reporting in pounds, euros, yen, Canadian or
//                         Australian dollars or francs, that country's 10-year
//                         government yield (local.ts)
//   Equity risk premium   Aswath Damodaran, implied premium for the US
//   Industry betas        Aswath Damodaran, betas by sector (US)
//   Industry multiples    Aswath Damodaran, EV / EBITDA by sector (US)
//   Default spreads       Aswath Damodaran, synthetic rating by interest cover
//
// The Treasury yield can be refreshed live (no key needed). The Damodaran
// figures are published once a year and are held here as a dated snapshot.
// =============================================================================

import betaTable from "./damodaran-betas.json";
import multipleTable from "./damodaran-ev-ebitda.json";
import ratingTable from "./damodaran-ratings.json";
import type { ReferenceValue } from "./types";

export type { ReferenceValue } from "./types";
export { LOCAL_RISK_FREE, localRiskFree, riskFreeBond } from "./local";

export interface IndustryBeta {
  industry: string;
  firms: number;
  /** Average levered beta of the companies in the industry. */
  beta: number;
  debtToEquity: number;
  effectiveTaxRate: number;
  unleveredBeta: number;
  cashToFirmValue: number;
  unleveredBetaCashCorrected: number;
}

const TREASURY_URL =
  "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv";

/** Ten-year Treasury yield at the time this snapshot was taken. Used when a live value cannot be fetched. */
export const RISK_FREE_RATE_SNAPSHOT: ReferenceValue = {
  value: 0.0501,
  asOf: "2026-12-07",
  source: "US Department of the Treasury, daily par yield curve, 10-year",
  url: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates",
};

/** Implied equity risk premium for the US at the start of 2026. */
export const EQUITY_RISK_PREMIUM: ReferenceValue = {
  value: 0.0423,
  asOf: "January 2026",
  source: "Aswath Damodaran, NYU Stern: Historical Implied Equity Risk Premiums",
  url: "https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histimpl.html",
};

export const INDUSTRY_BETAS = {
  source: betaTable.source,
  url: betaTable.url,
  asOf: betaTable.dataAsOf,
  industries: betaTable.industries as IndustryBeta[],
};

export const INDUSTRY_MULTIPLES = {
  source: multipleTable.source,
  url: multipleTable.url,
  asOf: multipleTable.dataAsOf,
  industries: multipleTable.industries as { industry: string; firms: number; evToEbitda: number | null }[],
};

export const CREDIT_RATINGS = {
  source: ratingTable.source,
  url: ratingTable.url,
  asOf: ratingTable.dataAsOf,
  grades: ratingTable.grades as { coverageAbove: number; coverageUpTo: number; rating: string; spread: number }[],
};

const MARKET_INDUSTRY = "Total Market (without financials)";

/**
 * Damodaran industry for an SEC industry code. Exact codes first, then the
 * two-digit major group. Codes with no entry fall back to the whole market.
 */
const INDUSTRY_BY_SIC: Record<string, string> = {
  // Exact codes
  "2080": "Beverage (Soft)",
  "2082": "Beverage (Alcoholic)",
  "2834": "Drugs (Pharmaceutical)",
  "2836": "Drugs (Biotechnology)",
  "2840": "Household Products",
  "3021": "Shoe",
  "3523": "Machinery",
  "3531": "Machinery",
  "3571": "Computers/Peripherals",
  "3674": "Semiconductor",
  "3711": "Auto & Truck",
  "3714": "Auto Parts",
  "3724": "Aerospace/Defense",
  "4011": "Transportation (Railroads)",
  "4841": "Cable TV",
  "5211": "Retail (Building Supply)",
  "5331": "Retail (General)",
  "5411": "Retail (Grocery and Food)",
  "5810": "Restaurant/Dining",
  "5812": "Restaurant/Dining",
  "5961": "Retail (General)",
  "6324": "Healthcare Support Services",
  "7370": "Software (Internet)",
  "7372": "Software (System & Application)",
  "7841": "Entertainment",
  "7990": "Entertainment",
  "8062": "Hospitals/Healthcare Facilities",
  // Two-digit major groups
  "13": "Oil/Gas (Production and Exploration)",
  "20": "Food Processing",
  "23": "Apparel",
  "26": "Paper/Forest Products",
  "27": "Publishing & Newspapers",
  "28": "Chemical (Diversified)",
  "29": "Oil/Gas (Integrated)",
  "33": "Steel",
  "35": "Machinery",
  "36": "Electrical Equipment",
  "37": "Aerospace/Defense",
  "38": "Healthcare Products",
  "42": "Trucking",
  "45": "Air Transport",
  "48": "Telecom. Services",
  "49": "Utility (General)",
  "50": "Retail (Distributors)",
  "51": "Food Wholesalers",
  "53": "Retail (General)",
  "54": "Retail (Grocery and Food)",
  "56": "Retail (Special Lines)",
  "58": "Restaurant/Dining",
  "59": "Retail (Special Lines)",
  "70": "Hotel/Gaming",
  "73": "Business & Consumer Services",
  "78": "Entertainment",
  "79": "Recreation",
  "80": "Hospitals/Healthcare Facilities",
  "87": "Engineering/Construction",
};

export interface IndustryBetaMatch {
  beta: IndustryBeta;
  /** False when the industry code had no entry and the whole market was used. */
  matched: boolean;
}

/** The rating and default spread Damodaran's table gives an interest cover (EBIT ÷ interest expense). */
export function ratingForInterestCover(cover: number): { rating: string; spread: number } {
  const grades = CREDIT_RATINGS.grades;
  const grade =
    grades.find((entry) => cover >= entry.coverageAbove && cover < entry.coverageUpTo) ??
    (cover >= grades[grades.length - 1]!.coverageAbove ? grades[grades.length - 1]! : grades[0]!);
  return { rating: grade.rating, spread: grade.spread };
}

/**
 * Median-style EV / EBITDA for an industry (firms with positive EBITDA), or
 * the whole market's when the industry has none.
 */
export function industryEvToEbitda(industry: string): { value: number; industry: string } {
  const find = (name: string) => INDUSTRY_MULTIPLES.industries.find((entry) => entry.industry === name);
  const own = find(industry);
  if (own?.evToEbitda) return { value: own.evToEbitda, industry };
  return { value: find(MARKET_INDUSTRY)!.evToEbitda!, industry: MARKET_INDUSTRY };
}

export function industryBetaForSic(sic: string | null): IndustryBetaMatch {
  const find = (name: string): IndustryBeta | undefined =>
    INDUSTRY_BETAS.industries.find((entry) => entry.industry === name);
  const name = sic ? (INDUSTRY_BY_SIC[sic] ?? INDUSTRY_BY_SIC[sic.slice(0, 2)]) : undefined;
  const beta = name ? find(name) : undefined;
  if (beta) return { beta, matched: true };
  return { beta: find(MARKET_INDUSTRY)!, matched: false };
}

/**
 * Parses the Treasury's daily yield curve CSV and returns the most recent
 * ten-year yield.
 */
export function parseTenYearYield(csv: string): ReferenceValue {
  const [headerLine, ...rows] = csv.trim().split(/\r?\n/);
  const header = (headerLine ?? "").split(",").map((cell) => cell.replace(/"/g, "").trim());
  const dateColumn = header.indexOf("Date");
  const yieldColumn = header.indexOf("10 Yr");
  if (dateColumn < 0 || yieldColumn < 0) {
    throw new Error("The Treasury yield file is not in the expected format.");
  }

  let latest: { iso: string; value: number } | null = null;
  for (const row of rows) {
    const cells = row.split(",");
    const [month, day, year] = (cells[dateColumn] ?? "").split("/");
    const value = Number(cells[yieldColumn]);
    if (!month || !day || !year || !Number.isFinite(value) || cells[yieldColumn] === "") continue;
    const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (!latest || iso > latest.iso) latest = { iso, value };
  }
  if (!latest) throw new Error("The Treasury yield file has no ten-year yields.");

  return {
    // Published in percent to two decimals; convert without picking up floating-point noise.
    value: Math.round(latest.value * 100) / 10_000,
    asOf: latest.iso,
    source: RISK_FREE_RATE_SNAPSHOT.source,
    url: RISK_FREE_RATE_SNAPSHOT.url,
  };
}

/**
 * The latest ten-year Treasury yield. Falls back to the saved snapshot when
 * the Treasury cannot be reached, so a valuation never fails for want of it.
 */
export async function riskFreeRate(
  fetchImpl: typeof fetch = fetch,
  today: Date = new Date(),
): Promise<ReferenceValue & { live: boolean }> {
  const year = today.getUTCFullYear();
  const url = `${TREASURY_URL}/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
  try {
    const response = await fetchImpl(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return { ...parseTenYearYield(await response.text()), live: true };
  } catch {
    return { ...RISK_FREE_RATE_SNAPSHOT, live: false };
  }
}
