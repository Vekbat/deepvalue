import { createHash } from "node:crypto";
import JSZip from "jszip";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { liveRates } from "../../scripts/refresh/liveRates";
import { fetchEuropeanRate } from "../../scripts/refresh/europeRates";
import { fetchPacificRate } from "../../scripts/refresh/pacificRates";
import { SERIES } from "../../scripts/refresh/sources";

vi.mock("../../scripts/refresh/europeRates", () => ({ fetchEuropeanRate: vi.fn() }));
vi.mock("../../scripts/refresh/pacificRates", () => ({ fetchPacificRate: vi.fn() }));

const friday = "2026-12-11", wed = "2026-12-09", thu = "2026-12-10";
const retrieved = "2026-12-14T00:00:00.000Z";
const observation = (currency: keyof typeof SERIES, date: string, value: number) => ({
  currency, series: SERIES[currency], date, value, unit: "percent" as const, digest: "f".repeat(64),
  published: null, retrieved,
});
const canadian = { refPer: wed, value: 3.12, releaseTime: friday + "T08:30",
  scalarFactorCode: 0, statusCode: 0, securityLevelCode: 0, frequencyCode: 1 };
const swiss = [Date.parse(friday), -0.15];
function feed(points = [canadian], r10 = [swiss]): typeof fetch {
  return async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith(".zip")) throw Error("CAD archive unavailable");
    if (url.hostname === "www150.statcan.gc.ca") {
      expect(url.searchParams.get("vectorIds")).toBe("39055");
      return Response.json([{ status: "SUCCESS", object: { responseStatusCode: 0,
        productId: 10100139, vectorId: 39055, vectorDataPoint: points } }]);
    }
    if (url.hostname === "www.snb.ch") return Response.json({ r10 });
    if (url.hostname === "home.treasury.gov") return new Response("Date,10 Yr\n12/11/2026,4.12");
    throw Error("Unexpected host");
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(retrieved) });
  vi.mocked(fetchEuropeanRate).mockImplementation(async c =>
    [observation(c, c === "GBP" ? wed : thu, 2.415), observation(c, friday, 7)]);
  vi.mocked(fetchPacificRate).mockImplementation(async (c, _day, _get, batch) => {
    if (c === "AUD") batch?.(friday);
    return c === "AUD" ? [observation(c, wed, 4.6)] : [observation(c, thu, 1.125), observation(c, friday, 8)];
  });
});
afterEach(() => vi.useRealTimers());

it("selects the seven session-eligible, signed percentages without claiming a historical capture", async () => {
  const { rates, evidence } = await liveRates(friday,
    feed([canadian, { ...canadian, refPer: thu, releaseTime: friday + "T18:01", value: 5 }]));
  expect(Object.values(rates).map(r => r.value)).toEqual([0.0412, 0.02415, 0.02415, 0.01125, 0.0312, 0.046, -0.0015]);
  expect(Object.values(rates).map(r => r.asOf)).toEqual([friday, wed, thu, thu, wed, wed, friday]);
  expect(rates.CHF.source).toContain("Swiss National Bank");
  expect(rates.CAD.source).toContain("Statistics Canada");
  expect(evidence.pointInTime).toBe(false);
  expect(evidence.observations.find(r => r.currency === "CAD")).toMatchObject({
    published: "2026-12-11T13:30:00.000Z", retrieved,
  });
  expect(evidence.observations.find(r => r.currency === "CHF")).toMatchObject({
    published: null, retrieved, url: "https://www.snb.ch/public/rates/interestRates",
  });
});

it("blocks pre-cutoff collection, stale or ambiguous rates and late releases", async () => {
  const get = vi.fn<typeof fetch>();
  await expect(liveRates("2026-12-18", get)).rejects.toThrow("window");
  expect(get).not.toHaveBeenCalled();
  await expect(liveRates(friday, feed([canadian], [swiss, swiss]))).rejects.toThrow("CHF");
  await expect(liveRates(friday, feed([canadian], [[Date.parse(thu), 0]]))).rejects.toThrow("CHF");
  await expect(liveRates(friday, feed([{ ...canadian, releaseTime: "2026-12-14T08:30" }]))).rejects.toThrow("CAD");
  await expect(liveRates(friday, feed([{ ...canadian, scalarFactorCode: 1 }]))).rejects.toThrow("CAD");
  vi.mocked(fetchPacificRate).mockImplementationOnce(async () => [observation("JPY", wed, 1)]);
  await expect(liveRates(friday, feed())).rejects.toThrow("JPY");
  vi.mocked(fetchPacificRate).mockImplementation(async c => [observation(c, c === "AUD" ? wed : thu, 1)]);
  await expect(liveRates(friday, feed())).rejects.toThrow("AUD");
});

const tableURL = "https://www150.statcan.gc.ca/n1/tbl/csv/10100139-eng.zip";
const modified = "Fri, 11 Dec 2026 13:30:37 GMT";
const heading = '"REF_DATE","GEO","DGUID","Financial market statistics","UOM","UOM_ID","SCALAR_FACTOR",' +
  '"SCALAR_ID","VECTOR","COORDINATE","VALUE","STATUS","SYMBOL","TERMINATED","DECIMALS"';
const benchmark = '"2026-12-09","Canada","2016A000011124","Government of Canada benchmark bond yields, 10 year",' +
  '"Percent","239","units","0","v39055","1.17","3.62","","","","2"';

async function archive(row = benchmark, period = wed, stamp = modified) {
  const zip = new JSZip();
  const date = new Date(stamp);
  zip.file("10100139.csv", "\uFEFF" + [heading, benchmark.replace(wed, "2026-12-08").replace("3.62", "3.71"), row]
    .join("\r\n"), { date });
  zip.file("10100139_MetaData.csv", 'header\n"Bank of Canada, money market and other interest rates","10100139",' +
    '"176-0048","url",1,"CURRENT","Daily","1960-07-22","' + period + '","2",\n', { date });
  return zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE", streamFiles: true });
}

function tableFeed(data: ArrayBuffer, stamp = modified, vector = () => Response.json([])): typeof fetch {
  return async input => {
    if (String(input) === tableURL) return new Response(data, {
      headers: { "content-type": "application/zip", "last-modified": stamp },
    });
    if (String(input).includes("vectorIds=39055")) return vector();
    return feed()(input);
  };
}

it("uses the same official Canadian series for empty or unavailable JSON, preserving the archive vintage", async () => {
  vi.useRealTimers();
  const data = await archive();
  vi.useFakeTimers({ now: Date.parse(retrieved) });
  for (const vector of [() => Response.json([{status:"SUCCESS",object:{responseStatusCode:0,
    productId:10100139,vectorId:39055,vectorDataPoint:[{...canadian,releaseTime:friday+"T18:01"}]}}]),
    () => Response.json([]), () => new Response(null, {
    status: 503, headers: { "retry-after": "120" },
  })]) {
    const { rates, evidence } = await liveRates(friday, tableFeed(data, modified, vector));
    expect(rates.CAD).toMatchObject({ value: 0.0362, asOf: wed });
    expect(evidence.observations.find(r => r.currency === "CAD")).toMatchObject({
      series: "Statistics Canada v39055", value: 3.62, date: wed, batch: friday, published: null,
      retrieved, url: tableURL, digest: createHash("sha256").update(new Uint8Array(data)).digest("hex"),
    });
  }
  const malformed = () => Response.json([{ status: "SUCCESS", object: { responseStatusCode: 0,
    productId: 10100139, vectorId: 39054, vectorDataPoint: [canadian] } }]);
  await expect(liveRates(friday, tableFeed(data, modified, malformed))).rejects.toThrow("CAD invalid");
});

it("refuses stale, undated, late, inaccurate and oversized Statistics Canada releases", async () => {
  vi.useRealTimers();
  const data = await archive();
  const invalid = await Promise.all([
    archive(benchmark.replace("v39055", "v39054")), archive(benchmark.replace("Percent", "Basis points")),
    archive(benchmark.replace("3.62", "")), archive(benchmark + "\n" + benchmark),
    archive(benchmark.replace(wed, thu), thu), archive(benchmark.replace(wed, "2026-12-04"), "2026-12-04"),
  ]);
  vi.useFakeTimers({ now: Date.parse(retrieved) });
  for (const stamp of ["", "Thu, 10 Dec 2026 13:30:37 GMT", "Fri, 11 Dec 2026 23:00:01 GMT",
    "Mon, 14 Dec 2026 13:30:37 GMT"]) {
    await expect(liveRates(friday, tableFeed(data, stamp))).rejects.toThrow("CAD");
  }
  for (const file of invalid) await expect(liveRates(friday, tableFeed(file))).rejects.toThrow("CAD");
  const view = new DataView(data);
  const central = view.getUint32(data.byteLength - 6, true);
  view.setUint32(central + 16, 0, true);
  await expect(liveRates(friday, tableFeed(data))).rejects.toThrow("corrupt");
  view.setUint32(central + 24, 200_000_000, true);
  await expect(liveRates(friday, tableFeed(data))).rejects.toThrow("size");
});

it.each([
  ["2026-12-25","2026-12-24","2026-12-22","2026-12-23","2026-12-24"],
  ["2027-01-01","2026-12-31","2026-12-29","2026-12-30","2026-12-29"],
])("reconstructs seven holiday-week rates including a Thursday StatCan batch for %s",
  async (holiday,session,tuesday,wednesday,japan)=>{
    vi.useRealTimers();
    const stamp=new Date(session+"T13:30:37Z").toUTCString();
    const zip=await archive(benchmark.replace(wed,tuesday),tuesday,stamp);
    vi.useFakeTimers({now:Date.parse(holiday+"T23:15:00Z")});
    vi.mocked(fetchEuropeanRate).mockImplementation(async c=>[observation(c,c==="GBP"?tuesday:wednesday,2)]);
    vi.mocked(fetchPacificRate).mockImplementation(async (c,_date,_get,batch)=>{
      if(c==="AUD")batch?.(session);
      return [observation(c,c==="AUD"?tuesday:japan,1)];
    });
    const result=await liveRates(holiday,async input=>{
      const url=new URL(String(input));
      if(url.hostname==="home.treasury.gov")return new Response("Date,10 Yr\n12/"+session.slice(-2)+"/2026,4.12");
      if(url.hostname==="www.snb.ch")return Response.json({r10:[[Date.parse(wednesday),0.12]]});
      return tableFeed(zip,stamp)(input);
    });
    expect(result.evidence.session).toBe(session);
    expect(result.evidence.observations).toHaveLength(7);
    expect(result.rates.CAD.asOf).toBe(tuesday);
    expect(result.rates.USD.asOf).toBe(session);
  });
