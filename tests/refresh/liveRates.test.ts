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
