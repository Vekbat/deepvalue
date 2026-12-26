import { createHash } from "node:crypto";
import type { z } from "zod";
import { isIsoDay } from "../../src/data/reference/closedPeriods";
import { isSession, shift } from "../../src/data/reference/exchangeCalendar";
import { NoObservation, RATE_MAX_AGE, RateObservation, SERIES } from "./sources";
import { rateCsv } from "./rateCsv";

type Currency = "GBP" | "EUR";
const maxBytes = 64 * 1024;
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const ecbSeries = "B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y";
const ecbHeader = "KEY,FREQ,REF_AREA,CURRENCY,PROVIDER_FM,INSTRUMENT_FM,PROVIDER_FM_ID,DATA_TYPE_FM," +
  "TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,OBS_PRE_BREAK,OBS_COM,TIME_FORMAT,BREAKS,COLLECTION,COMPILING_ORG," +
  "DISS_ORG,DOM_SER_IDS,FM_CONTRACT_TIME,FM_COUPON_RATE,FM_IDENTIFIER,FM_LOT_SIZE,FM_MATURITY,FM_OUTS_AMOUNT," +
  "FM_PUT_CALL,FM_STRIKE_PRICE,PUBL_MU,PUBL_PUBLIC,UNIT_INDEX_BASE,COMPILATION,COVERAGE,DECIMALS,SOURCE_AGENCY," +
  "SOURCE_PUB,TITLE,TITLE_COMPL,UNIT,UNIT_MULT";
const columns = ecbHeader.split(",");

function boeDate(iso: string) {
  const [year, month, day] = iso.split("-");
  return [day, months[Number(month) - 1], year].join("/");
}

// https://www.bankofengland.co.uk/boeapps/database/Help.asp (automatic CSV, exclude provisional data)
// https://data.ecb.europa.eu/help/api/data (full attributes include the unit and multiplier)
function endpoint(currency: Currency, start: string, session: string) {
  if (currency === "GBP") {
    const query = new URLSearchParams({
      "csv.x": "yes", Datefrom: boeDate(start), Dateto: boeDate(session), SeriesCodes: SERIES.GBP,
      CSVF: "TN", UsingCodes: "Y", VPD: "N", VFD: "N",
    });
    return "https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp?" + query;
  }
  return `https://data-api.ecb.europa.eu/service/data/YC/${ecbSeries}?startPeriod=${start}&endPeriod=${session}&format=csvdata`;
}

function boeRow(line: string) {
  const match = /^(\d{2}) ([A-Z][a-z]{2}) (\d{4}),([^,]+)$/.exec(line);
  if (!match || !months.includes(match[2])) throw Error("GBP invalid row");
  const month = String(months.indexOf(match[2]) + 1).padStart(2, "0");
  return { date: [match[3], month, match[1]].join("-"), raw: match[4] };
}

function ecbRow(line: string) {
  // SDMX-CSV includes quoted titles containing commas. Consume exactly one
  // single-line field per pinned column, including empty trailing fields.
  const source = line + ",";
  const field = /(?:"((?:[^"\r\n]|"")*)"|([^",\r\n]*)),/gy;
  const row: Record<string, string> = {};
  for (const column of columns) {
    const match = field.exec(source);
    if (!match) throw Error("EUR invalid row");
    row[column] = match[1]?.replaceAll('""', '"') ?? match[2];
  }
  const key = [row.FREQ, row.REF_AREA, row.CURRENCY, row.PROVIDER_FM, row.INSTRUMENT_FM,
    row.PROVIDER_FM_ID, row.DATA_TYPE_FM].join(".");
  if (field.lastIndex !== source.length || row.KEY !== "YC." + ecbSeries || key !== ecbSeries ||
      row.UNIT !== "PCPA" || row.UNIT_MULT !== "0" || row.COLLECTION !== "E" ||
      row.OBS_STATUS !== "A" || row.OBS_CONF !== "F" || row.SOURCE_AGENCY !== "")
    throw Error("EUR invalid series, unit or observation status");
  return { date: row.TIME_PERIOD, raw: row.OBS_VALUE };
}

function observations(bytes: Uint8Array, currency: Currency, start: string, session: string, maxAge: number) {
  const retrieved = new Date().toISOString();
  const digest = createHash("sha256").update(bytes).digest("hex");
  const csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const [header, ...lines] = csv.replace(/\r?\n$/, "").split(/\r?\n/);
  if (header !== (currency === "GBP" ? "DATE," + SERIES.GBP : ecbHeader) || lines.length > maxAge + 1)
    throw Error(currency + " invalid CSV");
  if (!lines.length) throw new NoObservation(currency + " CSV has no observations");
  const seen = new Set<string>();
  return lines.map(line => {
    const { date, raw } = currency === "GBP" ? boeRow(line) : ecbRow(line);
    if (!isIsoDay(date) || date < start || date > session || date > retrieved.slice(0, 10) ||
        [0, 6].includes(new Date(date).getUTCDay()) || seen.has(date)) throw Error(currency + " invalid observation date");
    seen.add(date);
    if (!/^-?\d+(\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) throw Error(currency + " invalid percent");
    // Neither CSV establishes a publication instant for a particular vintage.
    return RateObservation.parse({
      currency, series: SERIES[currency], date, value: Number(raw), unit: "percent", published: null, retrieved, digest,
    });
  });
}

/** Read-only diagnostics. ECB yield curves are for public information only.
 * This reader grants no permission to publish or use observations for valuation. */
export async function fetchEuropeanRate(currency: Currency, session: string, get: typeof fetch = fetch,
  maxAge: number = RATE_MAX_AGE[currency]):
Promise<z.infer<typeof RateObservation>[]> {
  if ((currency !== "GBP" && currency !== "EUR") || !isIsoDay(session) || !isSession(session))
    throw Error("Invalid European rate request");
  const start = shift(session, -maxAge);
  const url = endpoint(currency, start, session);
  const bytes = await rateCsv(url, currency, maxBytes, ["text/csv", "application/csv"], get);
  return observations(bytes, currency, start, session, maxAge);
}
