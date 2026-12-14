import { createHash } from "node:crypto";
import type { z } from "zod";
import { isIsoDay } from "../../src/data/reference/closedPeriods";
import { isSession, shift } from "../../src/data/reference/exchangeCalendar";
import { bounded, RATE_MAX_AGE, RateObservation, SERIES, Transient } from "./sources";

type Currency = "CAD" | "JPY" | "AUD";
type Observation = z.infer<typeof RateObservation>;
const jgb = "https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/";
const rba = "https://www.rba.gov.au/statistics/tables/csv/f2-data.csv";
const months = "January February March April May June July August September October November December".split(" ");

async function download(url: string, limit: number, get: typeof fetch) {
  const bytes = await bounded(async signal => {
    const response = await get(url, {
      signal, redirect: "error", credentials: "omit", cache: "no-store",
      headers: { "User-Agent": "DeepValue/1.0 (public rate diagnostic)", Accept: "text/csv, application/octet-stream" },
    }).catch((cause: unknown) => {
      const error = cause as { code?: string; cause?: { code?: string } };
      if (["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
        "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"]
        .includes(error?.cause?.code ?? error?.code ?? "")) throw new Transient("Rate connection");
      throw Error("Rate request failed");
    });
    const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const length = response.headers.get("content-length");
    if (response.status !== 200 || !response.body || response.redirected || (response.url && response.url !== url) ||
        (mime !== "text/csv" && !(url === rba && mime === "application/octet-stream")) ||
        (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))) {
      await response.body?.cancel().catch(() => {});
      if ([408, 429, 500, 502, 503, 504].includes(response.status)) {
        const after = response.headers.get("retry-after") ?? "0";
        const delay = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
        throw new Transient("Rate HTTP " + response.status, Number.isFinite(delay) ? delay : 90_000);
      }
      throw Error("Invalid rate response");
    }
    const reader = response.body.getReader();
    const buffer = new Uint8Array(limit);
    let offset = 0;
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new Transient("Rate body interrupted"); });
      if (done) return buffer.subarray(0, offset);
      if (offset + value.length > limit) {
        await reader.cancel().catch(() => {});
        throw Error("Rate CSV size");
      }
      buffer.set(value, offset);
      offset += value.length;
    }
  });
  const retrieved = new Date().toISOString();
  const digest = createHash("sha256").update(bytes).digest("hex");
  const lines = new TextDecoder(url === rba ? "utf-8" : "shift_jis", { fatal: true })
    .decode(bytes).trimEnd().split(/\r?\n/);
  return { lines, retrieved, digest };
}

function rbaDate(raw: string) {
  const parts = /^(\d{2})-([A-Z][a-z]{2})-(\d{4})$/.exec(raw);
  if (!parts) throw Error("AUD date");
  const month = months.findIndex(name => name.slice(0, 3) === parts[2]) + 1;
  const date = [parts[3], String(month).padStart(2, "0"), parts[1]].join("-");
  if (!isIsoDay(date)) throw Error("AUD date");
  return date;
}

// Source: RBA (publication year in F2). Financial Data, sections 3 and 5
// of https://www.rba.gov.au/copyright/ . Accept only the RBA's own nominal series.
function f2(lines: string[], retrieved: string) {
  const field = (index: number, key: string) => {
    const cells = lines[index]?.split(",");
    if (cells?.length !== 6 || cells[0] !== key) throw Error("AUD columns");
    return cells[4];
  };
  if (lines[0] !== "F2 CAPITAL MARKET YIELDS – GOVERNMENT BONDS" ||
      field(1, "Title") !== "Australian Government 10 year bond" ||
      !lines[2]?.startsWith('Description,"') ||
      lines[2].split('","')[3] !== "Yields on Australian government bonds, interpolated, 10 years maturity" ||
      field(3, "Frequency") !== "Daily" || field(4, "Type") !== "Original" ||
      field(5, "Units") !== "Per cent per annum" || lines[6] || lines[7] ||
      field(8, "Source") !== "RBA" || field(10, "Series ID") !== "FCMYGBAG10D" ||
      lines[10].split(",").filter(id => id === "FCMYGBAG10D").length !== 1) throw Error("AUD F2 series");
  // A batch day without a time cannot establish a particular publication instant.
  const publication = rbaDate(field(9, "Publication date"));
  const today = new Date(retrieved).toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
  if (publication > today) throw Error("AUD future publication");
  return lines.slice(11).filter(Boolean).map(line => {
    const cells = line.split(",");
    const date = rbaDate(cells[0]);
    if (date > publication) throw Error("AUD observation after publication");
    return { date, raw: cells[4], width: cells.length };
  });
}

function jgbMonth(line: string, historical: boolean) {
  const cells = line.split(",");
  if (cells.length !== 16 || cells[15] !== "(Unit : %)" || cells.slice(1, 15).some(Boolean)) throw Error("JPY units");
  if (historical && cells[0] === "Interest Rate") return null;
  const title = /^Interest Rate \(([A-Z][a-z]+) (\d{4})\)$/.exec(cells[0]);
  if (historical || !title || !months.includes(title[1])) throw Error("JPY title");
  return title[2] + "-" + String(months.indexOf(title[1]) + 1).padStart(2, "0");
}

// Source: Ministry of Finance Japan, constant-maturity JGB yields. Normalize
// dates only. https://www.mof.go.jp/english/about_mof/notice/index.html
function japan(lines: string[], month: string | null) {
  if (lines[1] !== "Date,1Y,2Y,3Y,4Y,5Y,6Y,7Y,8Y,9Y,10Y,15Y,20Y,25Y,30Y,40Y") throw Error("JPY tenors");
  // The current-month file ends with a Shift_JIS note after a blank line.
  const blank = lines.findIndex(line => line === "" || line === ",".repeat(15));
  if (blank >= 0 && (blank !== lines.length - 2 || !/^"\s*※If you cannot download the latest csv data/.test(lines[blank + 1])))
    throw Error("JPY trailer");
  return lines.slice(2, blank < 0 ? undefined : blank).map(line => {
    const cells = line.split(",");
    const parts = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(cells[0]);
    if (!parts || cells.length !== 16) throw Error("JPY row");
    const date = [parts[1], parts[2].padStart(2, "0"), parts[3].padStart(2, "0")].join("-");
    if (!isIsoDay(date) || (month && date.slice(0, 7) !== month)) throw Error("JPY date");
    return { date, raw: cells[10], width: cells.length };
  });
}

/** Diagnostics only. The caller must independently establish the due date and vintage. */
export async function fetchPacificRate(currency: Currency, session: string, get: typeof fetch = fetch): Promise<Observation[]> {
  // Valet bond_yields_benchmark / BD.CDN.10YR.DQ.YLD metadata source_notes
  // restrict reuse to licensed parties. https://www.bankofcanada.ca/terms/ §2.3.
  if (currency === "CAD") throw Error("CAD benchmark requires CanDeal permissions");
  if ((currency !== "JPY" && currency !== "AUD") || !isIsoDay(session) || !isSession(session))
    throw Error("Invalid Pacific rate request");
  const start = shift(session, -RATE_MAX_AGE[currency]);
  let file = currency === "JPY" ? await download(jgb + "jgbcme.csv", 32_768, get) : await download(rba, 512_000, get);
  let month = currency === "JPY" ? jgbMonth(file.lines[0], false) : null;
  // After month rollover, MOF moves the prior session to the historical file.
  if (month && month > session.slice(0, 7)) {
    file = await download(jgb + "historical/jgbcme_all.csv", 2_000_000, get);
    month = jgbMonth(file.lines[0], true);
  }
  const { lines, retrieved, digest } = file;
  const records = currency === "JPY" ? japan(lines, month) : f2(lines, retrieved);
  const observations: Observation[] = [];
  for (const { date, raw, width } of records) {
    if (date < start || date > session) continue;
    if (date > retrieved.slice(0, 10) || [0, 6].includes(new Date(date).getUTCDay()) ||
        date <= (observations.at(-1)?.date ?? "")) throw Error(currency + " observation date");
    if ((currency === "AUD" && width !== 6) || !/^-?\d+(\.\d+)?$/.test(raw) ||
        Number(raw) < -5 || Number(raw) > 50) throw Error(currency + " invalid percent");
    observations.push(RateObservation.parse({
      currency, series: SERIES[currency], date, value: Number(raw), unit: "percent", published: null, retrieved, digest,
    }));
  }
  if (!observations.length) throw Error(currency + " missing observations");
  return observations;
}
