import "server-only";
import countries from "@/data/reference/countries.json";
import { RISK_FREE_RATE_SNAPSHOT } from "@/data/reference";
import { LOCAL_RISK_FREE } from "@/data/reference/local";
import { toHistoricalFinancials } from "@/data/model";
import { FEATURED, displayName } from "@/data/universe/directory";
import { adjustedFinancials } from "@/workspace/adjustments";
import { resolveDataSources } from "@/data/sources";
import { loadWorkspace } from "@/workspace/load";
import { evaluate } from "@/workspace/model";

/** One featured company on the landing page's wall: its price, its 52-week range and its DCF's three cases. */
export interface WallCompany {
  ticker: string;
  name: string;
  /** Valued on another lens than the DCF, or opening with figures under review: the cell says so. */
  note: "different lens" | "under review" | null;
  price: number;
  /** The day the saved price is from. */
  asOf: string;
  yearLow: number;
  yearHigh: number;
  dcf: { downside: number; base: number; upside: number } | null;
}

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);

/**
 * Valued on the saved snapshots alone, whatever the deployment's data sources: the wall makes no request to the SEC or
 * a price feed, so 25 companies cost nothing on a cold start. Its prices are the saved ones, and it says so.
 */
async function build(): Promise<WallCompany[]> {
  const rows: WallCompany[] = [];
  const saved = resolveDataSources({ DATA_MODE: "demo" });
  for (const entry of FEATURED) {
    const loaded = await loadWorkspace(entry.ticker, saved);
    if (!loaded.ok || !loaded.data.quote) continue;
    const { company, quote, defaults } = loaded.data;
    if (!finite(quote.yearLow) || !finite(quote.yearHigh)) continue;
    const results = evaluate(adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments), quote, defaults);
    const [downside, base, upside] = [results.dcf.downside, results.dcf.base, results.dcf.upside].map((output) => output.impliedSharePrice);
    rows.push({
      ticker: entry.ticker,
      name: displayName(entry.name),
      note: entry.state === "covered-different-lens" ? "different lens" : entry.state === "covered-with-review" ? "under review" : null,
      price: quote.price,
      asOf: quote.asOf,
      yearLow: quote.yearLow,
      yearHigh: quote.yearHigh,
      dcf: finite(downside) && finite(base) && finite(upside) ? { downside, base, upside } : null,
    });
  }
  return rows;
}

let wall: Promise<WallCompany[]> | null = null;

/** The featured companies on their saved data, valued once per server process: the figures change only with the data. */
export function wallCompanies(): Promise<WallCompany[]> {
  wall ??= build().catch((error: unknown) => {
    wall = null;
    throw error;
  });
  return wall;
}

/** Where the universe reports from, by the address on each company's SEC filings, most first. */
export function homeCountries(): { code: string; country: string; count: number }[] {
  const counts = new Map<string, { code: string; country: string; count: number }>();
  for (const { countryCode, country } of Object.values(countries.companies)) {
    const entry = counts.get(countryCode) ?? { code: countryCode.toLowerCase(), country, count: 0 };
    entry.count += 1;
    counts.set(countryCode, entry);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.country.localeCompare(b.country));
}

/** The flag for each reporting currency with a saved ten-year yield (ISO 3166 codes; the euro area as EU). */
const CURRENCY_FLAG: Record<string, string> = { USD: "us", GBP: "gb", EUR: "eu", JPY: "jp", CAD: "ca", AUD: "au", CHF: "ch" };

/**
 * The currencies a company can be discounted in at its own government's rate, the US dollar first. The US yield is
 * the saved one; a company page asks the Treasury for the latest when it opens.
 */
export function localCurrencies(): { currency: string; flag: string; bond: string; value: number; asOf: string }[] {
  const usd = { currency: "USD", flag: "us", bond: "ten-year US Treasury yield", value: RISK_FREE_RATE_SNAPSHOT.value, asOf: RISK_FREE_RATE_SNAPSHOT.asOf };
  return [
    usd,
    ...Object.entries(LOCAL_RISK_FREE)
      .filter(([currency]) => CURRENCY_FLAG[currency])
      .map(([currency, rate]) => ({ currency, flag: CURRENCY_FLAG[currency]!, bond: rate.bond, value: rate.value, asOf: rate.asOf })),
  ];
}

export { CURRENCY_FLAG };
