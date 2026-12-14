import { type target } from "../../src/data/reference/exchangeCalendar";
import { fetchEuropeanRate } from "./europeRates";
import { fetchPacificRate } from "./pacificRates";
import { RateObservation, SERIES, Transient } from "./sources";

const currencies = ["GBP", "EUR", "JPY", "AUD"] as const;
type Currency = typeof currencies[number];
type Week = ReturnType<typeof target>;
type Fetcher = (currency: Currency, session: string) => Promise<unknown[]>;
const retrieve: Fetcher = (currency, session) =>
  currency === "GBP" || currency === "EUR" ? fetchEuropeanRate(currency, session) : fetchPacificRate(currency, session);

// A successful availability probe is deliberately not a source approval.
// Report observation dates only. Do not forward a value to any generator.
export async function probeRates(week: Week, get: Fetcher = retrieve) {
  return Promise.all(currencies.map(async currency => {
    try {
      const rows = (await get(currency, week.session)).map(row => RateObservation.parse(row));
      const dates = new Set(rows.map(row => row.date));
      if (dates.size !== rows.length || !rows.length || rows.some(row =>
        row.currency !== currency || row.series !== SERIES[currency] || row.date > week.session ||
        (row.published && Date.parse(row.published) > Date.parse(row.retrieved)))) throw Error();
      const latest = rows.sort((a, b) => b.date.localeCompare(a.date))[0];
      const byCutoff = Date.parse(latest.published ?? latest.retrieved) <= Date.parse(week.cutoff);
      return { currency, observed: latest.date, status: byCutoff ? "calendar unverified" : "vintage unverified", retryable: false };
    } catch (error) {
      const retryable = error instanceof Transient;
      return { currency, observed: null, status: retryable ? "temporarily unavailable" : "invalid response", retryable };
    }
  }));
}
