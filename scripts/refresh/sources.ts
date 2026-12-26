import { z } from "zod";
import { createHash } from "node:crypto";
import { type target } from "../../src/data/reference/exchangeCalendar";
import { yields } from "../../src/data/reference/yields";

export const SERIES = {
  USD: "Treasury daily par 10 Yr",
  GBP: "IUDMNPY",
  EUR: "ECB AAA spot 10Y",
  JPY: "MOF JGB 10Y",
  CAD: "BoC benchmark 10Y",
  AUD: "RBA F2 10Y",
  CHF: "Trading Economics Switzerland 10Y",
} as const;
export const RATE_MAX_AGE = {USD:4, GBP:7, EUR:7, JPY:7, CAD:7, AUD:7, CHF:7} as const;
const time = z.iso.datetime({ offset: true });
export const RateObservation = z.strictObject({
  currency: z.enum(Object.keys(SERIES) as (keyof typeof SERIES)[]),
  series: z.string(), date: z.iso.date(), published: time.nullable(), retrieved: time,
  unit: z.enum(["percent", "decimal"]), value: z.number(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
type Week = ReturnType<typeof target>;

// due = last expected observation from this publisher's pinned release calendar.
// An unavailable series is a hold for any model dependent on that currency.
export function selectRate(rows: unknown[], currency: keyof typeof SERIES, week: Week, due: string) {
  z.iso.date().parse(due);
  if (due > week.session || Date.parse(week.session) - Date.parse(due) > RATE_MAX_AGE[currency] * 86400000)
    throw Error(currency + " release calendar outside lag policy");
  const selected = rows.map(r => RateObservation.parse(r)).filter(r => r.currency === currency && r.date <= week.session
    && Date.parse(r.published ?? r.retrieved) <= Date.parse(week.cutoff)).sort((a,b) => b.date.localeCompare(a.date));
  const row = selected[0];
  if (!row || row.series !== SERIES[currency] || row.date !== due || selected[1]?.date === row.date ||
      (row.published && Date.parse(row.published) > Date.parse(row.retrieved)))
    throw Error(currency + " missing, ambiguous or ineligible observation");
  const value = row.unit === "percent" ? row.value / 100 : row.value;
  if (value < -0.05 || value > 0.5) throw Error(currency + " rate unit or value");
  return { rate: { ...yields[currency], value, asOf: row.date }, lagging: row.date !== week.session, evidence: row };
}

export function treasury(csv: string, retrieved: string) {
  if (Buffer.byteLength(csv) > 2e6) throw Error("Treasury size");
  const [head,...lines] = csv.replaceAll('"','').trim().split(/\r?\n/);
  const columns = head.split(",").map(c => c.trim());
  const col = columns.indexOf("10 Yr");
  if (columns[0] !== "Date" || col < 1 || columns.lastIndexOf("10 Yr") !== col) throw Error("Treasury columns");
  const digest = createHash("sha256").update(csv).digest("hex");
  return lines.map(line => {
    const cells = line.split(",");
    const [m,d,y] = cells[0].split("/");
    if (cells.length !== columns.length || !/^-?\d+(\.\d+)?$/.test(cells[col])) throw Error("Treasury row");
    return RateObservation.parse({currency:"USD",series:SERIES.USD, date:[y,m.padStart(2,"0"),d.padStart(2,"0")].join("-"),
      unit:"percent", value:Number(cells[col]), published:null, retrieved, digest});
  });
}

export class Transient extends Error {
  constructor(message: string, readonly retryAfter = 0) { super(message); }
}

/** The publisher answered with a valid, current series, but nothing usable for the dates asked. */
export class NoObservation extends Error {}
/** The publisher refused the request (HTTP 401 or 403), so nothing was read. */
export class Refused extends Error {}

export async function bounded<T>(fetchOnce: (signal: AbortSignal) => Promise<T>, budget = 90000,
  pause = (ms: number) => new Promise(resolve => setTimeout(resolve,ms))) {
  const deadline = Date.now() + budget;
  for (let attempt = 1; ; attempt++) {
    const left = deadline - Date.now();
    if (left < 1) throw new Transient("Source deadline");
    const signal = AbortSignal.timeout(Math.min(left,25000));
    try {
      return await fetchOnce(signal);
    } catch (reason) {
      const error = signal.aborted ? new Transient("Source timeout") : reason;
      if (!(error instanceof Transient) || attempt >= 3) throw error;
      const delay = Math.max(error.retryAfter, 500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 400));
      if (Date.now() + delay >= deadline) throw error;
      await pause(delay);
    }
  }
}

export async function fetchTreasury(year: number, get = fetch) {
  if (!Number.isInteger(year) || year < 2019 || year > 2028) throw Error("Treasury year");
  const url = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/" +
    year + "/all?type=daily_treasury_yield_curve&field_tdr_date_value=" + year + "&page&_format=csv";
  return bounded(async signal => {
    const res = await get(url, { signal, redirect:"error" }).catch(() => { throw new Transient("Treasury connection"); });
    if (res.status === 429 || res.status >= 500 || res.status === 408) {
      const after = res.headers.get("retry-after") ?? "0";
      const wait = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
      throw new Transient("Treasury HTTP " + res.status, Number.isFinite(wait) ? wait : 90000);
    }
    if (!res.ok || !res.body) throw Error("Treasury invalid response");
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > 2e6) { await reader.cancel(); throw Error("Treasury size"); }
      parts.push(value);
    }
    return treasury(Buffer.concat(parts).toString("utf8"), new Date().toISOString());
  });
}
