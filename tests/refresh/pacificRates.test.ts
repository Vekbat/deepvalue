import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { target } from "@/data/reference/exchangeCalendar";
import { fetchPacificRate } from "../../scripts/refresh/pacificRates";
import { selectRate, SERIES } from "../../scripts/refresh/sources";

const session = "2026-12-11";
const now = "2026-12-11T22:00:00.000Z";
beforeEach(() => { vi.useFakeTimers({ now: Date.parse(now) }); });
afterEach(() => { vi.useRealTimers(); });

const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const csv = (bytes: string | Buffer<ArrayBuffer>, mime = "text/csv") =>
  new Response(bytes, { headers: { "Content-Type": mime } });

const jgb = (rows: string[], title = "Interest Rate (December 2026)") => [
  title + ",".repeat(15) + "(Unit : %)",
  "Date,1Y,2Y,3Y,4Y,5Y,6Y,7Y,8Y,9Y,10Y,15Y,20Y,25Y,30Y,40Y",
  ...rows, "",
].join("\r\n");
const day = (date: string, rate: string) => [date, ...Array(9).fill("1.2"), rate, ...Array(5).fill("-")].join(",");
const sample = day("2026/12/10", "-0.125");
const f2 = [
  "\uFEFFF2 CAPITAL MARKET YIELDS – GOVERNMENT BONDS",
  "Title,A,B,C,Australian Government 10 year bond,Australian Government Indexed Bond",
  'Description,"A","B","C","Yields on Australian government bonds, interpolated, 10 years maturity","Indexed 10 years"',
  "Frequency,Daily,Daily,Daily,Daily,Daily", "Type,Original,Original,Original,Original,Original",
  "Units,A,B,C,Per cent per annum,E", "", "", "Source,RBA,RBA,RBA,RBA,RBA",
  "Publication date,11-Dec-2026,11-Dec-2026,11-Dec-2026,11-Dec-2026,11-Dec-2026",
  "Series ID,FCMYGBAG2D,FCMYGBAG3D,FCMYGBAG5D,FCMYGBAG10D,FCMYGBAGID",
  "20-May-2013,,,,3.100", "09-Dec-2026,1,2,3,4.125,1.245", "", "",
].join("\r\n");

it("keeps the restricted CanDeal series blocked and rejects bad requests before I/O", async () => {
  const get = vi.fn(async () => Response.json({ observations: [] }));
  await expect(fetchPacificRate("CAD", session, get)).rejects.toThrow("CanDeal");
  for (const date of ["2026-02-29", "2026-12-12", "2026-12-11#e", "2029-01-02"])
    await expect(fetchPacificRate("JPY", date, get)).rejects.toThrow();
  await expect(fetchPacificRate("CHF" as "JPY", session, get)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});

it("uses the MOF 10Y percent column, preserves its sign and hashes the original Shift_JIS bytes", async () => {
  const data = Buffer.concat([
    Buffer.from(jgb([day("2026/12/3", "2"), sample]) + ",".repeat(15) + '\r\n"  '),
    Buffer.from([0x81, 0xa6]), // Shift_JIS reference mark
    Buffer.from('If you cannot download the latest csv data, clear the cache."' + ",".repeat(15) + "\r\n"),
  ]);
  const get = vi.fn(async () => csv(data));
  const rows = await fetchPacificRate("JPY", session, get);
  expect(get).toHaveBeenCalledWith("https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv",
    expect.objectContaining({ signal: expect.any(AbortSignal), redirect: "error", credentials: "omit" }));
  expect(rows).toEqual([{ currency: "JPY", date: "2026-12-10", series: SERIES.JPY, unit: "percent",
    value: -0.125, published: null, retrieved: now, digest: digest(data) }]);
  expect(selectRate(rows, "JPY", target(session), "2026-12-10").rate.value).toBe(-0.00125);
});

it("keeps the MOF historical response's own digest when the requested session rolled off the current file", async () => {
  const history = jgb([day("2026/11/26", "0.95"), day("2026/11/30", "1.12")], "Interest Rate");
  const get = vi.fn().mockResolvedValueOnce(csv(jgb([sample]))).mockResolvedValueOnce(csv(history));
  const rows = await fetchPacificRate("JPY", "2026-11-27", get);
  expect(get.mock.calls[1][0]).toBe("https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv");
  expect(rows).toEqual([expect.objectContaining({ date: "2026-11-26", value: 0.95, digest: digest(history), published: null })]);
});

it("identifies the RBA nominal bond, preserves a batch date as day-only and excludes old data", async () => {
  const get = vi.fn(async () => csv(f2, "application/octet-stream"));
  const rows = await fetchPacificRate("AUD", session, get);
  expect(get).toHaveBeenCalledWith("https://www.rba.gov.au/statistics/tables/csv/f2-data.csv", expect.anything());
  expect(rows).toEqual([{ currency: "AUD", date: "2026-12-09", series: SERIES.AUD, unit: "percent",
    value: 4.125, published: null, retrieved: now, digest: digest(f2) }]);
  expect(selectRate(rows, "AUD", target(session), "2026-12-09").rate.value).toBe(0.04125);
});

it("fails closed on unconfirmed metadata, wrong units, malformed dates, missing or ambiguous observations", async () => {
  const valid = jgb([sample]);
  for (const raw of [
    valid.replace("10Y", "9Y"), valid.replace("Unit : %", "Unit : bp"), valid.replace("December", "November"),
    valid.replace("12/10", "12/32"), valid.replace("12/10", "12/5"), valid.replace("12/10", "12/2"),
    ...["", "-", "4e2", "51", "NaN", "  "].map(v => valid.replace("-0.125", v)),
    jgb([sample, sample]), jgb([sample, "", sample]), jgb([sample.slice(0, -2)]),
  ]) {
    const get = vi.fn(async () => csv(raw));
    await expect(fetchPacificRate("JPY", session, get)).rejects.toThrow("JPY");
    expect(get).toHaveBeenCalledTimes(1);
  }
  for (const raw of [
    f2.replace("FCMYGBAG10D", "FCMYGBAGID"), f2.replace("FCMYGBAGID", "FCMYGBAG10D"),
    f2.replace("Per cent per annum", "Basis points"), f2.replaceAll("RBA", "Vendor"),
    f2.replace("10 year bond", "10 year indexed bond"), f2.replaceAll("Daily", "Monthly"),
    f2.replaceAll("11-Dec", "08-Dec"), f2.replaceAll("11-Dec", "15-Dec"), f2.replace("09-Dec", "31-Feb"),
    f2.replace("4.125", ""), f2.replace("4.125", "4.125%"), f2.replace(",1.245", ""),
  ]) await expect(fetchPacificRate("AUD", session, async () => csv(raw))).rejects.toThrow("AUD");
});

it("caps retries at three attempts, respects Retry-After and never retries invalid content or redirection", async () => {
  for (const response of [
    new Response("<html>"), new Response(null, { status: 302 }), new Response(null, { status: 403 }),
    new Response(null, { status: 429, headers: { "Retry-After": "180" } }), csv("x".repeat(33_000)),
    new Response("x", { headers: { "Content-Type": "text/csv", "Content-Length": "1000000" } }),
  ]) {
    const get = vi.fn(async () => response);
    await expect(fetchPacificRate("JPY", session, get)).rejects.toThrow();
    expect(get).toHaveBeenCalledTimes(1);
  }
  const when = new Date(Date.now() + 5000).toUTCString();
  const get = vi.fn(async () => new Response(null, { status: 503, headers: { "Retry-After": when } }));
  const check = expect(fetchPacificRate("JPY", session, get)).rejects.toThrow("503");
  await vi.advanceTimersByTimeAsync(4999);
  expect(get).toHaveBeenCalledTimes(1);
  await vi.runAllTimersAsync();
  await check;
  expect(get).toHaveBeenCalledTimes(3);
});

it("retrieves the preceding month's lagged JGB when Friday is the first session", async () => {
  vi.setSystemTime(new Date("2027-10-01T22:30:00.000Z"));
  const get = vi.fn().mockResolvedValueOnce(csv(jgb([day("2027/10/1", "3.12")], "Interest Rate (October 2027)")))
    .mockResolvedValueOnce(csv(jgb([day("2027/9/30", "2.95")], "Interest Rate")));
  const rows = await fetchPacificRate("JPY", "2027-10-01", get, undefined, "2027-09-30");
  expect(rows).toEqual([expect.objectContaining({ date: "2027-09-30", value: 2.95 })]);
});
