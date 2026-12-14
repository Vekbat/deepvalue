import { createHash } from "node:crypto";
import { z } from "zod";
import { shift, target } from "../../src/data/reference/exchangeCalendar";
import { YieldTable, yields } from "../../src/data/reference/yields";
import { canadaTable } from "./canadaTable";
import { fetchEuropeanRate } from "./europeRates";
import { fetchPacificRate } from "./pacificRates";
import { RATE_POLICY } from "./rateCalendar";
import { rateCsv } from "./rateCsv";
import { fetchTreasury, RATE_MAX_AGE, RateObservation, SERIES, Transient } from "./sources";

type Currency = keyof typeof SERIES;
type Week = ReturnType<typeof target>;
type Row = z.infer<typeof RateObservation>;
const currencies = Object.keys(SERIES) as Currency[];
const series = { ...SERIES, CHF: "SNB r10 Swiss Confederation 10Y spot", CAD: "Statistics Canada v39055" };

// Publisher holidays affecting Wednesday-Friday lags, independent of NYSE.
const closures = {
  // https://www.gov.uk/bank-holidays (England and Wales)
  GBP: ["2026-12-25", "2026-12-28", "2027-01-01", "2027-03-26", "2027-03-29",
    "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28", "2028-04-14"],
  // https://www.ecb.europa.eu/ecb/contacts/working-hours/html/index.en.html (TARGET)
  EUR: ["2026-12-25", "2027-01-01", "2027-03-26", "2027-03-29", "2028-04-14", "2028-04-17"],
  // https://www.boj.or.jp/en/about/outline/holi.htm
  JPY: ["2026-12-31", "2027-01-01", "2027-02-11", "2027-04-29", "2027-05-03", "2027-05-04",
    "2027-05-05", "2027-08-11", "2027-09-23", "2027-11-03", "2027-12-31"],
};

function dueDay(c: keyof typeof closures, week: Week) {
  let remaining: number = RATE_POLICY[c].lag;
  for (let date = week.friday; date >= shift(week.session, -RATE_MAX_AGE[c]); date = shift(date, -1)) {
    if ([0, 6].includes(new Date(date).getUTCDay()) || closures[c].includes(date)) continue;
    if (remaining > 0) remaining--;
    else if (date <= week.session) return date;
  }
  throw Error(c + " release beyond age limit");
}

const snb = z.object({ r10: z.array(z.tuple([z.number().int(), z.number().nullable()])).min(1).max(400) });
const statcan = z.tuple([z.object({
  status: z.literal("SUCCESS"), object: z.object({
    responseStatusCode: z.literal(0), productId: z.literal(10100139), vectorId: z.literal(39055),
    vectorDataPoint: z.array(z.object({
      refPer: z.iso.date(), value: z.number().nullable(), scalarFactorCode: z.literal(0), statusCode: z.number(),
      securityLevelCode: z.literal(0), frequencyCode: z.literal(1), releaseTime: z.iso.datetime({ local: true, precision: -1 }),
    })).max(8),
  }),
})]);

async function governmentRate(c: "CAD" | "CHF", week: Week, get: typeof fetch, setBatch: (day: string) => void) {
  const start = shift(week.session, -RATE_MAX_AGE[c]);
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
    rows.push(RateObservation.parse({ currency: c, series: series[c], date, value, unit: "percent",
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
    if (!points.length) return canadaTable(week, get, setBatch);
    for (const point of points) {
      if (point.value === null && point.statusCode === 1) continue;
      if (point.statusCode !== 0 || point.value === null || point.refPer < start || point.refPer > week.session ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(point.releaseTime) || point.releaseTime.slice(0, 10) < point.refPer)
        throw Error("CAD invalid publication");
      // Statistics Canada releaseTime is Eastern local. Only accept this week's
      // weekday releases, which share the Friday cutoff's DST offset.
      if (point.releaseTime.slice(0, 10) < shift(week.friday, -4)) continue;
      const published = new Date(Date.parse(point.releaseTime + "Z") +
        Date.parse(week.cutoff) - Date.parse(week.friday + "T18:00:00Z")).toISOString();
      if (published <= week.cutoff) append(point.refPer, point.value, published);
    }
  }
  return rows;
}

async function collect(c: Currency, week: Week, get: typeof fetch) {
  const source: { url: string; batch: string | null } = { url: "", batch: null };
  const read: typeof fetch = (input, options) => {
    source.url = String(input);
    return get(input, options);
  };
  const scheduled = c === "GBP" || c === "EUR" || c === "JPY" ? dueDay(c, week) : week.session;
  const rows = c === "USD" ? await fetchTreasury(Number(week.session.slice(0, 4)), read) :
    c === "EUR" || c === "GBP" ? await fetchEuropeanRate(c, week.session, read) :
    c === "JPY" || c === "AUD" ? await fetchPacificRate(c, week.session, read, date => { source.batch = date; }, scheduled) :
    await governmentRate(c, week, read, date => { source.batch = date; });
  const { url, batch } = source;
  const latest = rows.filter(r => r.date <= week.session).sort((a, b) => b.date.localeCompare(a.date))[0];
  const holidayBatch = ["2026-12-25", "2027-01-01", "2027-03-26", "2028-04-14"].includes(week.friday);
  if (c === "AUD" && batch !== week.friday && !(holidayBatch && batch === shift(week.friday, -1)))
    throw Error("AUD missing current F2 batch");
  // SIX closes on Christmas Eve and New Year's Eve. SNB reports no r10 then.
  const due = c === "CHF" && /-12-(24|31)$/.test(week.session) ? shift(week.session, -1) :
    c === "CAD" || c === "AUD" ? latest?.date : scheduled;
  const selected = rows.filter(r => r.date === due);
  const row = selected[0];
  if (selected.length !== 1 || row.currency !== c || row.series !== series[c] || row.unit !== "percent" ||
      row.date < shift(week.session, -RATE_MAX_AGE[c]) || [0, 6].includes(new Date(row.date).getUTCDay()) ||
      (row.published && (row.published > week.cutoff || row.published > row.retrieved)) ||
      (c === "CAD" && row.date < shift(week.friday, -4)) ||
      (c === "AUD" && (row.date < shift(week.friday, holidayBatch ? -3 : -2) || row.date > shift(week.friday, -2))))
    throw Error(c + " missing, stale or ambiguous observation for " + due);
  return { ...row, url, batch };
}

// A post-cutoff reconstruction by observation date and publication lag, never
// a claim that all seven vintages were captured or authenticated before 6pm.
export async function liveRates(friday: string, get: typeof fetch = fetch) {
  const week = target(friday);
  if (Date.now() < Date.parse(week.cutoff)) throw Error("Incomplete Friday rate collection window");
  const observations = await Promise.all(currencies.map(c => collect(c, week, get)));
  const rates = YieldTable.parse(yields);
  for (const row of observations) {
    const rate = rates[row.currency];
    rate.asOf = row.date;
    rate.value = Number((row.value / 100).toPrecision(14));
  }
  rates.CHF.source = "Swiss National Bank, Swiss Confederation 10-year spot interest rate";
  rates.CHF.url = "https://www.snb.ch/en/srv/current_interest_exchange_rates";
  rates.CHF.bond = "ten-year Swiss Confederation spot yield";
  rates.CAD.source = "Adapted from Statistics Canada, table 10-10-0139-01, Government of Canada 10-year benchmark, " +
    rates.CAD.asOf + ". This does not constitute an endorsement by Statistics Canada of this product.";
  rates.CAD.url = "https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1010013901";
  return { rates: YieldTable.parse(rates), evidence: { ...week, mode: "reconstructed", pointInTime: false, observations } };
}
