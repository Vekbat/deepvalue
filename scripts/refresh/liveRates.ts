import { createHash } from "node:crypto";
import { z } from "zod";
import { shift, target } from "../../src/data/reference/exchangeCalendar";
import { YieldTable, yields } from "../../src/data/reference/yields";
import { canadaTable } from "./canadaTable";
import { fetchEuropeanRate } from "./europeRates";
import { type Currency, decimal, dueWindow, LATE_MAX_AGE, type ObservedRate, RATE_SERIES, type Week } from "./lateRates";
import { fetchPacificRate } from "./pacificRates";
import { rateCsv } from "./rateCsv";
import { fetchTreasury, NoObservation, RateObservation, Refused, SERIES, Transient } from "./sources";
import { together } from "./together";

type Row = z.infer<typeof RateObservation>;
const currencies = Object.keys(SERIES) as Currency[];

const snb = z.object({ r10: z.array(z.tuple([z.number().int(), z.number().nullable()])).min(1).max(400) });
const statcan = z.tuple([z.object({
  status: z.literal("SUCCESS"), object: z.object({
    responseStatusCode: z.literal(0), productId: z.literal(10100139), vectorId: z.literal(39055),
    vectorDataPoint: z.array(z.object({
      refPer: z.iso.date(), value: z.number().nullable(), scalarFactorCode: z.literal(0), statusCode: z.number(),
      securityLevelCode: z.literal(0), frequencyCode: z.literal(1), releaseTime: z.iso.datetime({ local: true, precision: -1 }),
    })).max(LATE_MAX_AGE + 1),
  }),
})]);

async function governmentRate(c: "CAD" | "CHF", week: Week, get: typeof fetch, setBatch: (day: string) => void) {
  const start = shift(week.session, -LATE_MAX_AGE);
  const url = c === "CHF" ? "https://www.snb.ch/public/rates/interestRates" :
    "https://www150.statcan.gc.ca/t1/wds/rest/getDataFromVectorByReferencePeriodRange?vectorIds=39055&startRefPeriod=" +
      start + "&endReferencePeriod=" + week.session;
  // Statistics Canada may return [] while updating the product. Only
  // unavailability can trigger the alternative, never bad series or values.
  let bytes: Uint8Array;
  try {
    bytes = await rateCsv(url, c, 64_000, ["application/json"], get);
  } catch (error) {
    if (c === "CAD" && error instanceof Transient) return canadaTable(week, get, setBatch);
    throw error;
  }
  if (c === "CAD" && !bytes.length) return canadaTable(week, get, setBatch);
  const retrieved = new Date().toISOString();
  const digest = createHash("sha256").update(bytes).digest("hex");
  const payload: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  const rows: Row[] = [];
  function append(date: string, value: number, published: string | null = null) {
    rows.push(RateObservation.parse({ currency: c, series: RATE_SERIES[c], date, value, unit: "percent",
      retrieved, published, digest }));
  }
  if (c === "CHF") {
    // SNB dates are UTC-midnight observation labels, not publication times.
    const parsed = snb.safeParse(payload);
    if (!parsed.success) throw Error("CHF invalid SNB series");
    for (const [stamp, value] of parsed.data.r10) {
      if (stamp % 86400000) throw Error("CHF invalid date");
      const date = new Date(stamp).toISOString().slice(0, 10);
      if (date >= start && date <= week.session && value !== null) append(date, value);
    }
  } else {
    if (Array.isArray(payload) && payload.length === 0) return canadaTable(week, get, setBatch);
    const parsed = statcan.safeParse(payload);
    if (!parsed.success) throw Error("CAD invalid Statistics Canada series, unit or frequency");
    const points = parsed.data[0].object.vectorDataPoint;
    // Before any is set aside as released after the cutoff: a bad one means the feed is wrong, not late.
    if (new Set(points.map(p => p.refPer)).size !== points.length || points.some(p => p.value !== null && !(p.value >= -5 && p.value <= 50)))
      throw Error("CAD invalid or ambiguous observation");
    for (const point of points) {
      if (point.value === null && point.statusCode === 1) continue;
      if (point.statusCode !== 0 || point.value === null || point.refPer < start || point.refPer > week.session ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(point.releaseTime) || point.releaseTime.slice(0, 10) < point.refPer)
        throw Error("CAD invalid publication");
      // Statistics Canada releaseTime is Eastern local. Only this week's weekday releases share the Friday cutoff's
      // DST offset. An earlier one is used only when nothing on time exists, dated by its release day.
      if (point.releaseTime.slice(0, 10) < shift(week.friday, -4)) {
        append(point.refPer, point.value);
        continue;
      }
      const published = new Date(Date.parse(point.releaseTime + "Z") +
        Date.parse(week.cutoff) - Date.parse(week.friday + "T18:00:00Z")).toISOString();
      if (published <= week.cutoff) append(point.refPer, point.value, published);
    }
    if (!rows.some(row => row.published)) {
      try {
        return await canadaTable(week, get, setBatch);
      } catch (error) {
        if (!rows.length || !(error instanceof NoObservation || unreachable(error))) throw error;
      }
    }
  }
  return rows;
}

/** Nothing was read from the publisher, after the retries each request already makes (sources.ts bounded). */
const unreachable = (error: unknown) => error instanceof Transient || error instanceof Refused;

/**
 * Every valid observation the publisher lists for the weeks a late rate may come from. `feed` says whether it was read.
 * Only a non-USD publisher may be unreachable. A changed series, unit or format, a repeated date or an impossible value
 * always stops.
 */
async function observations(c: Currency, week: Week, get: typeof fetch) {
  const source: { url: string; batch: string | null } = { url: "", batch: null };
  const read: typeof fetch = (input, options) => {
    source.url = String(input);
    return get(input, options);
  };
  const setBatch = (date: string) => { source.batch = date; };
  const { to } = dueWindow(c, week);
  let rows: Row[] = [], feed: "read" | "unavailable" = "read";
  try {
    rows = c === "USD" ? await fetchTreasury(Number(week.session.slice(0, 4)), read) :
      c === "EUR" || c === "GBP" ? await fetchEuropeanRate(c, week.session, read, LATE_MAX_AGE) :
      c === "JPY" || c === "AUD" ? await fetchPacificRate(c, week.session, read, setBatch, to, LATE_MAX_AGE) :
      await governmentRate(c, week, read, setBatch);
  } catch (error) {
    if (c === "USD" || !(error instanceof NoObservation || unreachable(error))) throw error;
    if (unreachable(error)) feed = "unavailable";
  }
  if (c === "AUD" && feed === "read" && !source.batch) throw Error("AUD missing F2 batch");
  // Every row read is checked, not only those that can be used: a bad one means the feed is wrong, never just late.
  const today = new Date().toISOString().slice(0, 10);
  const sorted = rows.toSorted((a, b) => b.date.localeCompare(a.date));
  for (const [i, row] of sorted.entries())
    if (row.currency !== c || row.series !== RATE_SERIES[c] || row.unit !== "percent" || sorted[i + 1]?.date === row.date ||
        !(row.value >= -5 && row.value <= 50) || row.date > today || [0, 6].includes(new Date(row.date).getUTCDay()) ||
        (row.published && (row.published > week.cutoff || row.published > row.retrieved)))
      throw Error(c + " invalid or ambiguous observation for " + row.date);
  const dated = sorted.filter(r => r.date <= to);
  return { rows, dated, feed, ...source };
}

async function collect(c: Currency, week: Week, get: typeof fetch): Promise<ObservedRate> {
  const { rows, dated, feed, url, batch } = await observations(c, week, get);
  const { from, to } = dueWindow(c, week);
  // The F2 file states its batch day. One after this week was issued after the cutoff, so none of its rows is used.
  const later = c === "AUD" && batch !== null && batch > week.friday;
  if (c === "AUD" && !later && rows.some(r => r.date > to)) throw Error("AUD unexpected observation after " + to);
  const row = later ? undefined : dated[0];
  if (row && row.date >= from) return { ...row, url, batch };
  if (c === "USD") throw Error("USD missing, stale or ambiguous observation for " + from);
  const saved = yields[c];
  const kept = !row || row.date < saved.asOf;
  const date = kept ? saved.asOf : row.date;
  if (date >= from) throw Error(c + " saved observation " + date + " is not in the publisher's current release");
  if (date < shift(week.session, -LATE_MAX_AGE))
    throw Error(c + " newest observation " + date + " is over " + LATE_MAX_AGE + " days before " + week.session);
  const late = { due: from, from: kept ? "saved" as const : "publisher" as const, feed };
  return kept ? { currency: c, series: RATE_SERIES[c], date, value: Number((saved.value * 100).toPrecision(14)), unit: "percent",
    published: null, retrieved: null, digest: null, url, batch, late } : { ...row, url, batch, late };
}

const closedWeek = (friday: string) => {
  const week = target(friday);
  if (Date.now() < Date.parse(week.cutoff)) throw Error("Incomplete Friday rate collection window");
  return week;
};

// A post-cutoff reconstruction by observation date and publication lag, never
// a claim that all seven vintages were captured or authenticated before 6pm.
export async function liveRates(friday: string, get: typeof fetch = fetch) {
  const week = closedWeek(friday);
  const observations = await together(currencies.map(c => () => collect(c, week, get)));
  const rates = structuredClone(YieldTable.parse(yields));
  for (const { currency, date, value, late } of observations) {
    const rate: (typeof rates)["USD"] & { late?: { due: string } } = rates[currency];
    rate.asOf = date;
    if (late?.from !== "saved") rate.value = decimal(value);
    delete rate.late;
    if (late) rate.late = { due: late.due };
  }
  rates.CHF.source = "Swiss National Bank, Swiss Confederation 10-year spot interest rate";
  rates.CHF.url = "https://www.snb.ch/en/srv/current_interest_exchange_rates";
  rates.CHF.bond = "ten-year Swiss Confederation spot yield";
  rates.CAD.source = "Adapted from Statistics Canada, table 10-10-0139-01, Government of Canada 10-year benchmark, " +
    rates.CAD.asOf + ". This does not constitute an endorsement by Statistics Canada of this product.";
  rates.CAD.url = "https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1010013901";
  return { rates: YieldTable.parse(rates), evidence: { ...week, mode: "reconstructed", pointInTime: false, observations } };
}

/**
 * Re-reads a week already published. Each saved rate must still be the publisher's figure for its own date. One published
 * late may since have been overtaken by the observation it waited for: the release keeps the rate it was published with,
 * and the next week takes the newer one. Returns a line for each currency.
 */
export async function recheckRates(friday: string, get: typeof fetch = fetch): Promise<string[]> {
  const week = closedWeek(friday);
  return together(currencies.map(c => async () => {
    const saved: { asOf: string; value: number; late?: { due: string } } = yields[c];
    const { dated, feed, batch } = await observations(c, week, get);
    if (feed === "unavailable") return c + " " + saved.asOf + " not re-read: the publisher could not be reached";
    if (!dated.length && c !== "USD") return c + " " + saved.asOf + " not re-read: the publisher's current file has nothing for this week";
    const same = dated.find(r => r.date === saved.asOf);
    if (!same) throw Error(c + " observation changed since publication");
    if (decimal(same.value) !== saved.value) throw Error(c + " yield changed since publication");
    if (dated[0].date === saved.asOf) return c + " " + saved.asOf + " " + saved.value;
    // A later F2 file adds days to a week whose own batch, out by the Thursday, ended sooner.
    const later = c === "AUD" && batch !== null && batch > week.friday;
    if (!saved.late && !later) throw Error(c + " observation changed since publication");
    return c + " " + saved.asOf + " " + saved.value + (saved.late ? ", published late" : "") + ". The publisher has since issued " + dated[0].date;
  }));
}
