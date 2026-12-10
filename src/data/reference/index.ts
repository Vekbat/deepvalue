// =============================================================================
// REFERENCE DATA
// Market-wide inputs to the cost of capital. Each carries the date it describes
// and where it came from, so the interface can show both.
//
//   Risk-free rate        US Treasury daily par yield curve, 10-year; for a
//                         company reporting in pounds, euros, yen, Canadian or
//                         Australian dollars or francs, that country's 10-year
//                         government yield (local.ts)
//   Equity risk premium   Aswath Damodaran, implied premium for the US; for a
//                         company reporting in another currency, that premium
//                         plus Damodaran's country risk premium for the country
//   Industry betas        Aswath Damodaran, betas by sector, for the region
//                         the reporting currency points to (US, Europe, Japan,
//                         Australia/NZ/Canada, or global)
//   Industry multiples    Aswath Damodaran, EV / EBITDA by sector, same regions
//   Default spreads       Aswath Damodaran, synthetic rating by interest cover
//
// The Treasury yield can be refreshed live (no key needed). The Damodaran
// figures are published once a year and are held here as a dated snapshot.
// =============================================================================

import betaTable from "./damodaran-betas.json";
import multipleTable from "./damodaran-ev-ebitda.json";
import ratingTable from "./damodaran-ratings.json";
import regionalTable from "./damodaran-regional.json";
import countryTable from "./damodaran-country-risk.json";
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

/** The regions Damodaran publishes industry tables for. */
export type Region = "us" | "europe" | "japan" | "rest" | "global";

type MultipleRow = { industry: string; firms: number; evToEbitda: number | null };
interface RegionTables {
  region: string;
  betas: { source: string; url: string; asOf: string; industries: IndustryBeta[] };
  multiples: { source: string; url: string; asOf: string; industries: MultipleRow[] };
}

type RegionalFile = {
  regions: Record<string, { region: string; betas: { source: string; url: string; dataAsOf: string; industries: IndustryBeta[] }; multiples: { source: string; url: string; dataAsOf: string; industries: MultipleRow[] } }>;
};

const REGIONAL: Record<Exclude<Region, "us">, RegionTables> = Object.fromEntries(
  Object.entries((regionalTable as RegionalFile).regions).map(([key, entry]) => [
    key,
    {
      region: entry.region,
      betas: { source: entry.betas.source, url: entry.betas.url, asOf: entry.betas.dataAsOf, industries: entry.betas.industries },
      multiples: { source: entry.multiples.source, url: entry.multiples.url, asOf: entry.multiples.dataAsOf, industries: entry.multiples.industries },
    },
  ]),
) as Record<Exclude<Region, "us">, RegionTables>;

/** Damodaran's industry tables for a region. */
export function industryTables(region: Region = "us"): RegionTables {
  if (region === "us") return { region: "US", betas: INDUSTRY_BETAS, multiples: INDUSTRY_MULTIPLES };
  return REGIONAL[region];
}

const REGION_BY_CURRENCY: Record<string, Region> = {
  USD: "us",
  GBP: "europe",
  EUR: "europe",
  CHF: "europe",
  SEK: "europe",
  NOK: "europe",
  DKK: "europe",
  PLN: "europe",
  JPY: "japan",
  CAD: "rest",
  AUD: "rest",
  NZD: "rest",
};

/** The region whose industry tables suit a company reporting in a currency. Unknown currencies use the global tables. */
export function regionForCurrency(currency: string | null | undefined): Region {
  const code = (currency ?? "").trim().toUpperCase();
  if (!code) return "us";
  return REGION_BY_CURRENCY[code] ?? "global";
}

/** The country whose sovereign risk stands for a currency. Euro reporters take Germany, matching the AAA euro yield used for them. */
const COUNTRY_BY_CURRENCY: Record<string, string> = {
  GBP: "United Kingdom",
  EUR: "Germany",
  CHF: "Switzerland",
  SEK: "Sweden",
  NOK: "Norway",
  DKK: "Denmark",
  PLN: "Poland",
  JPY: "Japan",
  CAD: "Canada",
  AUD: "Australia",
  NZD: "New Zealand",
};

export interface CountryRisk {
  country: string;
  rating: string;
  defaultSpread: number;
  countryRiskPremium: number;
  equityRiskPremium: number;
}

export const COUNTRY_RISK = {
  source: countryTable.source,
  url: countryTable.url,
  asOf: countryTable.dataAsOf,
  countries: countryTable.countries as CountryRisk[],
};

/**
 * The equity risk premium for a company reporting in a currency: the implied
 * US premium (Damodaran's mature-market premium) plus the country risk premium
 * for the currency's country. US dollars and unknown currencies take the US premium.
 */
/**
 * A local government's ten-year yield with the sovereign's own default spread taken off: what is
 * left is the riskless rate in that currency. The default risk is then counted once, in the
 * country risk premium, not in both. The US Treasury yield is used as it is, as Damodaran does.
 */
export function risklessLocalRate<T extends ReferenceValue>(currency: string | null | undefined, local: T): T & { defaultSpread: number; country: string | null } {
  const code = (currency ?? "").trim().toUpperCase();
  const name = code === "USD" ? undefined : COUNTRY_BY_CURRENCY[code];
  const country = name ? COUNTRY_RISK.countries.find((entry) => entry.country === name) : undefined;
  if (!country || !(country.defaultSpread > 0)) return { ...local, defaultSpread: 0, country: country?.country ?? null };
  const value = Math.round((local.value - country.defaultSpread) * 10000) / 10000;
  return {
    ...local,
    value,
    source: `${local.source}, less the default spread for ${country.country}'s ${country.rating} rating (${(country.defaultSpread * 100).toFixed(2)}%, Damodaran)`,
    defaultSpread: country.defaultSpread,
    country: country.country,
  };
}

export function equityRiskPremiumFor(currency: string | null | undefined): ReferenceValue & { country: CountryRisk | null } {
  const code = (currency ?? "").trim().toUpperCase();
  const name = COUNTRY_BY_CURRENCY[code];
  const country = name ? COUNTRY_RISK.countries.find((entry) => entry.country === name) : undefined;
  if (!country) return { ...EQUITY_RISK_PREMIUM, country: null };
  return {
    value: Math.round((EQUITY_RISK_PREMIUM.value + country.countryRiskPremium) * 10000) / 10000,
    asOf: COUNTRY_RISK.asOf,
    source: `Aswath Damodaran, NYU Stern: mature-market premium ${(EQUITY_RISK_PREMIUM.value * 100).toFixed(2)}% plus the country risk premium for ${country.country} (${country.rating}), ${(country.countryRiskPremium * 100).toFixed(2)}%`,
    url: COUNTRY_RISK.url,
    country,
  };
}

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
export function industryEvToEbitda(industry: string, region: Region = "us"): { value: number; industry: string } {
  const find = (name: string) => industryTables(region).multiples.industries.find((entry) => entry.industry === name);
  const own = find(industry);
  if (own?.evToEbitda) return { value: own.evToEbitda, industry };
  return { value: find(MARKET_INDUSTRY)!.evToEbitda!, industry: MARKET_INDUSTRY };
}

/** What the whole market without financials trades at, EV ÷ EBITDA, in a region's table. */
export function marketEvToEbitda(region: Region = "us"): { value: number; industry: string } {
  return industryEvToEbitda(MARKET_INDUSTRY, region);
}

export function industryBetaForSic(sic: string | null, region: Region = "us"): IndustryBetaMatch {
  const find = (name: string): IndustryBeta | undefined =>
    industryTables(region).betas.industries.find((entry) => entry.industry === name);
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
const TREASURY_CACHE_MS = 6 * 60 * 60 * 1000;
const treasuryCache = new Map<string, { at: number; value: ReferenceValue & { live: boolean } }>();

export async function riskFreeRate(
  fetchImpl: typeof fetch = fetch,
  today: Date = new Date(),
): Promise<ReferenceValue & { live: boolean }> {
  const year = today.getUTCFullYear();
  const url = `${TREASURY_URL}/${year}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${year}&page&_format=csv`;
  // The yield is published once a day: one read serves every page for six hours.
  const cached = treasuryCache.get(url);
  if (cached && fetchImpl === fetch && today.getTime() - cached.at < TREASURY_CACHE_MS) return cached.value;
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const value = { ...parseTenYearYield(await response.text()), live: true };
    if (fetchImpl === fetch) treasuryCache.set(url, { at: today.getTime(), value });
    return value;
  } catch {
    return { ...RISK_FREE_RATE_SNAPSHOT, live: false };
  }
}
