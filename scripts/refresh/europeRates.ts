import { createHash } from "node:crypto";
import type { z } from "zod";
import { isIsoDay } from "../../src/data/reference/closedPeriods";
import { isSession, shift } from "../../src/data/reference/exchangeCalendar";
import { bounded, RATE_MAX_AGE, RateObservation, SERIES, Transient } from "./sources";

type Currency = "GBP" | "EUR";
const budget = 90_000;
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

function observations(bytes: Uint8Array, currency: Currency, start: string, session: string) {
  const retrieved = new Date().toISOString();
  const digest = createHash("sha256").update(bytes).digest("hex");
  const csv = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const [header, ...lines] = csv.replace(/\r?\n$/, "").split(/\r?\n/);
  if (header !== (currency === "GBP" ? "DATE," + SERIES.GBP : ecbHeader) ||
      !lines.length || lines.length > RATE_MAX_AGE[currency] + 1) throw Error(currency + " invalid CSV");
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

async function readCsv(response: Response, url: string, currency: Currency) {
  const size = response.headers.get("content-length");
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.redirected || (response.url && response.url !== url) || response.status !== 200 || !response.body ||
      (mime !== "text/csv" && mime !== "application/csv") ||
      (size !== null && (!/^\d+$/.test(size) || Number(size) > maxBytes))) {
    await response.body?.cancel().catch(() => {});
    if ([408, 429, 500, 502, 503, 504].includes(response.status)) {
      const after = response.headers.get("retry-after") ?? "0";
      const delay = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
      throw new Transient(currency + " HTTP " + response.status, Number.isFinite(delay) ? delay : budget);
    }
    throw Error(currency + " invalid response");
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new Transient(currency + " interrupted CSV"); });
    if (done) return bytes.subarray(0, offset);
    if (offset + value.length > maxBytes) {
      await reader.cancel().catch(() => {});
      throw Error(currency + " CSV size");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
}

/** Read-only diagnostics. ECB yield curves are for public information only.
 * This reader grants no permission to publish or use observations for valuation. */
export async function fetchEuropeanRate(currency: Currency, session: string, get: typeof fetch = fetch):
Promise<z.infer<typeof RateObservation>[]> {
  if ((currency !== "GBP" && currency !== "EUR") || !isIsoDay(session) || !isSession(session))
    throw Error("Invalid European rate request");
  const start = shift(session, -RATE_MAX_AGE[currency]);
  const url = endpoint(currency, start, session);
  const bytes = await bounded(async signal => {
    const response = await get(url, {
      signal, redirect: "error", credentials: "omit", cache: "no-store",
      headers: { "User-Agent": "DeepValue/1.0 (public rate diagnostic)", Accept: "text/csv, application/csv" },
    }).catch((cause: unknown) => {
      const error = cause as { code?: string; cause?: { code?: string } };
      if (["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
        "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"]
        .includes(error?.cause?.code ?? error?.code ?? "")) throw new Transient(currency + " connection");
      throw Error(currency + " request failed");
    });
    return readCsv(response, url, currency);
  }, budget);
  return observations(bytes, currency, start, session);
}
