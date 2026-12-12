import { it, expect, vi } from "vitest";
import { closedBars } from "../scripts/universe/betas";
import { GET, POST } from "@/app/api/terminal/route";
import { research, snapshot } from "@/terminal/data";
import { requestFilter, findRows, screenReason } from "@/terminal/filters";
import { changes, restore, fresh } from "@/terminal/preferences";
import { crossings } from "@/terminal/Controls";
import { aggregate, parsePrices, multipleBands } from "@/terminal/prices";
vi.mock("server-only", () => ({}));
const root = "https://example.test/api/terminal";
const query = (requests: unknown[]) => POST(new Request(root, { method: "POST", body: JSON.stringify({ requests }) }));
it("rejects point-in-time claims and drops partially completed weeks and months before regression", async () => {
  const bars = ["2026-11", "2026-12", "2026-12-02", "2026-12-03", "2026-12-11"].map((date) => ({ date, close: 100 }));
  expect(closedBars(bars, "2026-12-08").map((b) => b.date)).toEqual(["2026-11", "2026-12-02"]);
  expect(closedBars(bars, "")).toEqual([]);
  expect((await GET(new Request(root + "?symbols=APD&asOf=2026-12-08"))).status).toBe(400);
  const d = await snapshot();
  expect(d.pointInTime).toBe(false);
  expect(d.lateBetas).toBe(115);
}, 30000);
it("translates strict conditions, checks US address and excludes missing or boundary observations", async () => {
  const f = requestFilter(
    "Find US specialty chemicals companies trading below 15x EV/EBITDA with positive revenue growth, EBITDA margins above 15% and net leverage below 3x.",
  )!;
  const d = await snapshot();
  const r = d.rows.find((r) => r.ticker === "PPG")!;
  expect(
    findRows(d.rows, f, {})
      .filter((row) => !screenReason(row, f))
      .map((row) => row.ticker),
  ).toEqual(["PPG"]);
  expect(r.leverage).toBeCloseTo(5248 / 2796, 8);
  for (const patch of [
    { growth: 0 },
    { margin: 0.15 },
    { leverage: 3 },
    { leverage: null },
    { evEbitda: 15 },
    { country: null },
  ])
    expect(screenReason({ ...r, ...patch }, f)).toBeTruthy();
  expect(requestFilter("Find US specialty chemicals companies trading below 15x EV/EBITDA next quarter")).toBeNull();
}, 30000);
it("pins a quarter, reconciles cash, and distinguishes filed EBITDA from adjusted", async () => {
  const requests = [
    { ticker: "APD", metric: "REVENUE", period: "FY2026Q4" },
    { ticker: "APD", metric: "EBITDA", period: "FY2026" },
    { ticker: "APD", metric: "EBITDA", period: "LTM" },
    { ticker: "APD", metric: "FCF", period: "FY2026" },
  ];
  const { results } = await (
    await query([
      ...requests,
      { ...requests[0], snapshot: "other" },
      { ...requests[0], period: "FY2026Q5" },
      { ...requests[0], asOf: "2020-01-01" },
    ])
  ).json();
  expect(results[0].periodEnd).toBe("2026-09-30");
  expect(results[1].value).toBe(1545200000);
  expect(results[1].source).toContain("OperatingIncomeLoss");
  expect(results[2].value).toBe(4697100000);
  expect(results[3].value).toBe(476800000);
  expect(results.slice(4).every((v: { error: string }) => v.error)).toBeTruthy();
  expect((await query(Array(101).fill(requests[0]))).status).toBe(400);
  expect((await query(["a".repeat(65000)])).status).toBe(413);
  for (const t of ["APD", "JPM", "DD", "PPG", "PLD", "MET"])
    expect((await research(t))?.cash?.residual).toBeCloseTo(0, 6);
}, 30000);
it("preserves personal data through a shared screen and fires only on threshold crossing", async () => {
  const d = await snapshot();
  const r = d.rows.find((r) => r.ticker === "APD")!;
  const alerts = [{ ticker: "APD", field: "price" as const, direction: "above" as const, limit: 300, anchor: 300 }];
  const p = restore(
    JSON.stringify({ ...fresh, alerts }),
    new URLSearchParams({ screen: JSON.stringify({ selected: "Q", alerts: [] }) }),
  );
  expect(p.selected).toBe("Q");
  expect(crossings(p.alerts, [r])[0].crossed).toBe(true);
  expect(crossings(alerts, [{ ...r, price: null }])[0].crossed).toBe(false);
  expect(crossings([{ ...alerts[0], anchor: 301 }], [r])[0].crossed).toBe(false);
  expect(changes([r], { date: d.date, key: d.key, rows: [{ ...r, accession: "old" }] }).join()).toContain("old → ");
}, 30000);
it("aggregates dated observations without substituting close or volume", () => {
  const csv =
    "date,ticker,close,adjusted,volume\\n2025-01-06,AAA,41,40,12\\n2025-01-07,AAA,,39,30\\n2025-01-13,AAA,42,41,".replaceAll(
      "\\n",
      "\n",
    );
  const bars = parsePrices(csv);
  expect(aggregate(bars, "Weekly")[0]).toMatchObject({ date: "2025-01-07", close: null, adjusted: 39, volume: 42 });
  expect(aggregate(bars, "Monthly")[0].volume).toBeNull();
  expect(() => parsePrices(csv + "\n2025-01-06,AAA,41,40,12")).toThrow("Duplicate");
  expect(() => parsePrices(csv.replace("41,40", "41,"))).toThrow();
});
it("parses multiple metric families and rejects wrong dimensions", () => {
  expect(
    requestFilter("Show US companies with market cap above $10bn and ROE above 12% and EV/revenue under 5x")?.rules,
  ).toEqual([
    { field: "marketCap", op: ">", limit: 10000 },
    { field: "returnOnEquity", op: ">", limit: 12 },
    { field: "evSales", op: "<", limit: 5 },
  ]);
  expect(requestFilter("Find companies with gross margin above 15x")).toBeNull();
  expect(requestFilter("Find companies with growth above 3%")).toBeNull();
});

it("uses only trailing observations for EV bands, preserves event dates and rejects late financials", () => {
  const header = "date,ticker,close,adjusted,volume,ev,ltm_ebitda,published,source,event";
  const csv = [
    header,
    ...Array.from(
      { length: 21 },
      (_, i) =>
        "2025-01-" +
        String(i + 1).padStart(2, "0") +
        ",TEST,20,19,5," +
        (i + 1) * 100 +
        ",100,2024-12-31,fixture," +
        (i === 3 ? "earnings" : ""),
    ),
  ].join("\n");
  const daily = parsePrices(csv);
  expect(aggregate(daily, "Monthly")[0].events).toEqual(["2025-01-04 · earnings"]);
  const bands = multipleBands(daily);
  expect(bands[18].mid).toBeNull();
  expect(bands[19]).toEqual({ multiple: 20, low: 5.75, mid: 10.5, high: 15.25, percentile: 100 });
  expect(bands[20].mid).toBe(11.5);
  daily[1].valuation!.ebitda = -100;
  expect(multipleBands(daily)[1].multiple).toBeNull();
  expect(multipleBands(daily)[20].percentile).toBeNull();
  expect(() => parsePrices(csv.replace("2024-12-31", "2025-01-01"))).toThrow("publication");
  expect(() => parsePrices(csv.replace("fixture", ""))).toThrow("source");
});
