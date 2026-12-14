import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { target } from "@/data/reference/exchangeCalendar";
import { fetchEuropeanRate } from "../../scripts/refresh/europeRates";
import { selectRate, SERIES, Transient } from "../../scripts/refresh/sources";

// Synthetic values, with the publisher's full SDMX-CSV schema.
const session = "2026-12-11";
const retrieved = "2026-12-11T22:00:00.000Z";
const gbp = "DATE,IUDMNPY\r\n09 Dec 2026,0\r\n10 Dec 2026,4.125\r\n";
const series = "YC.B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y";
const euro = {
  KEY: series,
  FREQ: "B", REF_AREA: "U2", CURRENCY: "EUR", PROVIDER_FM: "4F", INSTRUMENT_FM: "G_N_A",
  PROVIDER_FM_ID: "SV_C_YM", DATA_TYPE_FM: "SR_10Y", TIME_PERIOD: session, OBS_VALUE: "-0.1234567891",
  OBS_STATUS: "A", OBS_CONF: "F", OBS_PRE_BREAK: "", OBS_COM: "", TIME_FORMAT: "P1D", BREAKS: "",
  COLLECTION: "E", COMPILING_ORG: "", DISS_ORG: "", DOM_SER_IDS: "", FM_CONTRACT_TIME: "",
  FM_COUPON_RATE: "", FM_IDENTIFIER: "", FM_LOT_SIZE: "", FM_MATURITY: "", FM_OUTS_AMOUNT: "",
  FM_PUT_CALL: "", FM_STRIKE_PRICE: "", PUBL_MU: "", PUBL_PUBLIC: "", UNIT_INDEX_BASE: "",
  COMPILATION: "", COVERAGE: "", DECIMALS: "6", SOURCE_AGENCY: "", SOURCE_PUB: "",
  TITLE: '"Synthetic, ""test"" curve"', TITLE_COMPL: "", UNIT: "PCPA", UNIT_MULT: "0",
};
const eur = Object.keys(euro).join(",") + "\n" + Object.values(euro).join(",") + "\n";
const csv = (body: string, type = "text/csv") => new Response(body, {
  headers: { "content-type": type, "last-modified": "Fri, 11 Dec 2026 12:00:00 GMT" },
});
const sha256 = (source: string) => createHash("sha256").update(source).digest("hex");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(retrieved));
});
afterEach(() => vi.useRealTimers());

it("selects the non-provisional Bank of England 10Y par series and preserves percent and exact response digest", async () => {
  const get = vi.fn<typeof fetch>().mockResolvedValue(csv(gbp, "application/csv"));
  const rows = await fetchEuropeanRate("GBP", session, get);
  const [url, options] = get.mock.calls[0];
  const request = new URL(String(url));
  expect(request.origin + request.pathname).toBe("https://www.bankofengland.co.uk/boeapps/database/_iadb-fromshowcolumns.asp");
  expect(Object.fromEntries(request.searchParams)).toEqual({
    "csv.x": "yes", Datefrom: "04/Dec/2026", Dateto: "11/Dec/2026", SeriesCodes: "IUDMNPY",
    CSVF: "TN", UsingCodes: "Y", VPD: "N", VFD: "N",
  });
  expect(options).toMatchObject({ credentials: "omit", redirect: "error", cache: "no-store", signal: expect.any(AbortSignal) });
  const base = { currency: "GBP", series: SERIES.GBP, unit: "percent", retrieved, published: null, digest: sha256(gbp) };
  expect(rows).toEqual([{ ...base, date: "2026-12-09", value: 0 }, { ...base, date: "2026-12-10", value: 4.125 }]);
  expect(selectRate(rows, "GBP", target(session), "2026-12-10").rate.value).toBe(0.04125);
  expect(() => selectRate(rows, "GBP", target(session), session)).toThrow();
});

it("selects only the ECB AAA spot curve, including a negative percent, with no inferred release timestamp", async () => {
  const get = vi.fn<typeof fetch>().mockResolvedValue(csv(eur, "text/csv; charset=UTF-8"));
  const rows = await fetchEuropeanRate("EUR", session, get);
  expect(String(get.mock.calls[0][0])).toBe("https://data-api.ecb.europa.eu/service/data/YC/" +
    "B.U2.EUR.4F.G_N_A.SV_C_YM.SR_10Y?startPeriod=2026-12-04&endPeriod=2026-12-11&format=csvdata");
  expect(rows).toEqual([{ currency: "EUR", series: SERIES.EUR, date: session, unit: "percent", value: -0.1234567891,
    retrieved, published: null, digest: sha256(eur) }]);
  expect(selectRate(rows, "EUR", target(session), session).rate.value).toBeCloseTo(-0.001234567891, 15);
});

it("rejects unsupported requests before any network activity", async () => {
  const get = vi.fn<typeof fetch>();
  for (const day of ["2026-02-30", "2026-12-12", "2026-12-11&format=json", "2026-12-25"])
    await expect(fetchEuropeanRate("GBP", day, get)).rejects.toThrow();
  await expect(fetchEuropeanRate("USD" as "GBP", session, get)).rejects.toThrow();
  expect(get).not.toHaveBeenCalled();
});

it("rejects bad series, malformed dates, ambiguous or missing observations and non-finite rates", async () => {
  for (const body of [
    gbp.replace("IUDMNPY", "IUDLNPY"), "DATE,IUDMNPY\n", gbp.replace("Dec", "Foo"), gbp.replace("09 Dec", "31 Nov"),
    gbp.replace("09 Dec", "03 Dec"), gbp.replace("09 Dec", "05 Dec"), gbp.replace("09 Dec", "14 Dec"),
    gbp.replace("09 Dec", "10 Dec"), gbp.replace("09 Dec 2026", "2026-12-09"),
    ...["", " ", "NA", "NaN", "-Infinity", "4%", "4e0", "9".repeat(400), "4,125"].map(v => gbp.replace("4.125", v)),
  ]) {
    const get = vi.fn<typeof fetch>().mockResolvedValue(csv(body));
    await expect(fetchEuropeanRate("GBP", session, get)).rejects.toThrow(/GBP/);
    expect(get).toHaveBeenCalledTimes(1);
  }
});

it("fails closed on changed SDMX dimensions, units, status, publisher, dates or CSV shape", async () => {
  for (const body of [
    eur.replace("OBS_VALUE", "UNIT"), eur.replace(".SR_10Y", ".SR_1Y"), eur.replace(",SR_10Y,", ",PY_10Y,"),
    eur.replace(",4F,", ",XX,"), eur.replace(",G_N_A,", ",G_N_C,"), eur.replace(",EUR,", ",USD,"),
    eur.replace("PCPA", "DEC"), eur.replace("PCPA,0", "PCPA,1"), eur.replace(",A,F,", ",P,F,"),
    eur.replace(",A,F,", ",A,C,"), eur.replace(",E,", ",A,"), eur.replace(",6,,", ",6,XX,"),
    eur.replace(session, "2026-12-32"), eur.replace(euro.OBS_VALUE, ""), eur.replace('curve"', "curve"),
    eur.replace("PCPA,0", "PCPA,0,extra"), eur.replace("PCPA,0", "PCPA"),
  ]) await expect(fetchEuropeanRate("EUR", session, async () => csv(body))).rejects.toThrow(/EUR/);
  vi.setSystemTime(new Date("2026-12-10T23:00:00Z"));
  await expect(fetchEuropeanRate("EUR", session, async () => csv(eur))).rejects.toThrow(/date/);
});

it("rejects redirects, foreign responses, non-CSV data and oversized declared or streamed bytes", async () => {
  const changed = csv(gbp);
  Object.defineProperty(changed, "url", { value: "https://example.invalid/other.csv" });
  const redirected = csv(gbp);
  Object.defineProperty(redirected, "redirected", { value: true });
  const large = csv(gbp);
  large.headers.set("content-length", "65537");
  const streamed = csv("x".repeat(65537));
  streamed.headers.set("content-length", "1");
  for (const response of [changed, redirected, large, streamed, csv(gbp, "text/html"), new Response(null, { status: 403 })]) {
    const get = vi.fn<typeof fetch>().mockResolvedValue(response);
    await expect(fetchEuropeanRate("GBP", session, get)).rejects.toThrow(/GBP/);
    expect(get).toHaveBeenCalledTimes(1);
  }
});

it("honors both Retry-After formats and limits attempts to three", async () => {
  const busy = (retry: string) => new Response(null, { status: 429, headers: { "retry-after": retry } });
  const get = vi.fn<typeof fetch>().mockResolvedValueOnce(busy("3"))
    .mockResolvedValueOnce(busy(new Date(Date.now() + 8_000).toUTCString())).mockResolvedValueOnce(csv(gbp));
  const result = fetchEuropeanRate("GBP", session, get);
  await vi.advanceTimersByTimeAsync(2_999);
  expect(get).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(get).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect((await result)[0].retrieved).toBe("2026-12-11T22:00:08.000Z");
  const reset = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("transport", { cause: { code: "ECONNRESET" } }));
  const failure = expect(fetchEuropeanRate("EUR", session, reset)).rejects.toBeInstanceOf(Transient);
  await vi.runAllTimersAsync();
  await failure;
  expect(reset).toHaveBeenCalledTimes(3);
  const long = vi.fn<typeof fetch>().mockResolvedValue(busy("3600"));
  await expect(fetchEuropeanRate("EUR", session, long)).rejects.toBeInstanceOf(Transient);
  expect(long).toHaveBeenCalledTimes(1);
});

it("keeps a year-end publication gap empty and never backdates a later vintage", async () => {
  const week = target("2027-01-01");
  vi.setSystemTime(new Date("2027-01-04T13:00:00Z"));
  await expect(fetchEuropeanRate("GBP", week.session, async () => csv("DATE,IUDMNPY\n"))).rejects.toThrow(/CSV/);
  const later = await fetchEuropeanRate("GBP", week.session, async () => csv("DATE,IUDMNPY\n30 Dec 2026,-0.125"));
  expect(later[0].value).toBe(-0.125);
  expect(() => selectRate(later, "GBP", week, "2026-12-30")).toThrow(/ineligible/);
});
