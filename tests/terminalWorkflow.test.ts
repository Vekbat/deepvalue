import { dec8Price, dec8Inputs } from "./helpers/terminalPeers";
import { dec8 } from "./fixtures/dec2026";
import { loadCompany } from "@/workspace/load";
import { resolveDataSources } from "@/data/sources";
import { evaluateReit, reitDefaults, reitScreenFigures } from "@/workspace/kinds/reit";
import { tradingMultiples } from "@/engines/comps/engine";
import { operatingBookAndYield, tradingMetrics } from "@/workspace/peers";
import { savedMultiples } from "@/data/reference/peerMultiples";
import { it, expect, vi } from "vitest";
import { closedBars } from "../scripts/universe/betas";
import { GET, POST } from "@/app/api/terminal/route";
import { research, snapshot } from "@/terminal/data";
import { loadSnapshot } from "@/data/providers/demo";
import { filterRows, DEFAULT_QUERY, parseQuery, writeQuery } from "@/components/landing/screen";
import { initial, requestFilter, findRows, screenReason } from "@/terminal/filters";
import { changes, restore, fresh } from "@/terminal/preferences";
import { coverageRows, metricPeriodEnd } from "@/terminal/catalog";
import { crossings } from "@/terminal/Controls";
import { aggregate, parsePrices, multipleBands } from "@/terminal/prices";
vi.mock("server-only", () => ({}));
const root = "https://example.test/api/terminal";
const query = (requests: unknown[]) => POST(new Request(root, { method: "POST", body: JSON.stringify({ requests }) }));
it("rejects point-in-time claims and drops partially completed weeks and months before regression", async () => {
  const bars = [
    { date: "2026-11", close: 100, sessionEnd: "2026-11-30" },
    { date: "2026-12", close: 100, sessionEnd: "2026-12-08" },
    { date: "2026-11-30", close: 100, sessionEnd: "2026-12-04" },
    { date: "2026-12-07", close: 100, sessionEnd: "2026-12-08" },
  ];
  expect(closedBars(bars, "2026-12-08").map((b) => b.date)).toEqual(["2026-11", "2026-11-30"]);
  expect(closedBars(bars, "")).toEqual([]);
  expect((await GET(new Request(root + "?symbols=APD&asOf=2026-12-08"))).status).toBe(400);
  const d = await snapshot();
  expect(d.pointInTime).toBe(false);
  expect(d.lateBetas).toBe(0);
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
  const saved = { ...r, price: dec8Price("APD") };
  expect(crossings(p.alerts, [saved])[0].crossed).toBe(true);
  expect(crossings([{ ...alerts[0], anchor: 301 }], [saved])[0].crossed).toBe(false);
  const { quote } = await loadSnapshot("APD");
  expect(r.price).toBe(quote!.price);
  expect(crossings(p.alerts, [r])[0].crossed).toBe(quote!.price > 300);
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

it("separates REIT common P/E from P/FFO in Markets, Terminal and metric requests", async () => {
  const reits = (await snapshot()).rows.filter((r) => r.kind === "reit" && r.state !== "closed");
  expect(reits).toHaveLength(28);
  const { results } = await (await query(reits.flatMap(({ ticker }) => [
    { ticker, metric: "PE", period: "LTM" },
    { ticker, metric: "P_FFO", period: "BASE" },
  ]))).json();
  const [header, ...exported] = coverageRows(reits, ["priceEarnings", "priceToFfo"], "https://example.test");
  expect(header.slice(4, 7)).toEqual(["P / E (x)", "P / FFO (x)", "FFO period end"]);
  const markets = filterRows(reits, { ...DEFAULT_QUERY, priceEarnings: { min: null, max: 15 } });
  const pe = requestFilter("Show companies with P/E at most 15x")!;
  const pffo = requestFilter("Show companies with P/FFO at most 15x")!;
  const historical = [];
  const ffoOnly: string[] = [];
  for (const [i, row] of reits.entries()) {
    const { financials, quote } = await loadSnapshot(row.ticker);
    const sector = financials.sector;
    if (sector?.kind !== "reit" || !sector.ltm || !quote) throw new Error(row.ticker);
    const common = sector.ltm.netIncomeToCommon!.value;
    const equity = quote.price * sector.ltm.sharesOutstanding!.value;
    const expected = common > 0 ? equity / common : null;
    // Reprice the same filed denominators at the December 8 close for the original screen.
    const company = await loadCompany(row.ticker, resolveDataSources({ DATA_MODE: "demo" }));
    if (!company.ok || company.kind !== "reit") throw new Error(row.ticker);
    const { context } = company.data;
    const prior = { ...quote, price: dec8Price(row.ticker), asOf: dec8 };
    const { settings } = reitDefaults(financials, prior, context);
    const model = evaluateReit(financials, prior, settings, context);
    const saved = { ...row, price: prior.price, ...reitScreenFigures(financials, model) };
    historical.push(saved);
    const ffo = model.valuation.perShare.ffo;
    const expectedFfo = ffo != null && ffo > 0 ? quote.price / ffo : null;
    expect(row.priceToFfo, row.ticker).toEqual(expectedFfo);
    if ((expected == null || expected > 15) && expectedFfo != null && expectedFfo <= 15) ffoOnly.push(row.ticker);
    expect(row.priceEarnings, row.ticker).toEqual(expected);
    expect(exported[i].slice(4, 7)).toEqual([expected, row.priceToFfo, row.ffoPeriodEnd]);
    expect(results[2 * i], row.ticker).toMatchObject(expected == null ? { error: expect.any(String) } : { value: expected, periodEnd: sector.ltm.date });
    expect(markets.includes(row), row.ticker).toBe(expected != null && expected <= 15);
    expect(!screenReason(row, pe), row.ticker).toBe(markets.includes(row));
    expect(!screenReason(row, pffo), row.ticker).toBe(row.priceToFfo != null && row.priceToFfo <= 15);
    expect(results[2 * i + 1], row.ticker).toMatchObject(row.priceToFfo == null ? { error: expect.any(String) } : { value: row.priceToFfo });
    if (row.ticker === "O") {
      expect(saved.priceEarnings).toBeCloseTo(59.26 * 950997048 / 1355748000, 10);
      expect(saved.priceToFfo).toBeCloseTo(59.26 / 4.25, 10);
      expect(row.priceEarnings).toBeCloseTo(quote.price * 950997048 / 1355748000, 10);
      expect(metricPeriodEnd(row, "priceToFfo", null)).toBe("2025-12-31");
      expect(metricPeriodEnd(row, "priceEarnings", null)).toBe("2026-09-30");
      expect(results[2 * i + 1]).toMatchObject({ periodEnd: "2025-12-31" });
      expect(row.priceToFfo).toBeCloseTo(quote.price / 4.25, 10);
      expect(results[2 * i + 1].periodEnd).toBe("2025-12-31");
    }
  }
  expect(reits.filter(r => !markets.includes(r) && !screenReason(r, pffo)).map(r => r.ticker).sort())
    .toEqual(ffoOnly.sort());
  const priorMarkets = filterRows(historical, { ...DEFAULT_QUERY, priceEarnings: { min: null, max: 15 } });
  expect(historical.filter(r => !priorMarkets.includes(r) && !screenReason(r, pffo)).map(r => r.ticker).sort())
    .toEqual(["ARE", "BXP", "DOC", "HST", "KIM", "MAA", "O"]);
}, 30000);

it("screens raw figures at the same threshold through commands, forms and saved links", async () => {
  const { rows } = await snapshot();
  const ato = rows.find(r => r.ticker === "ATO")!;
  const expectedGrowth = 4980252000 / 4702755000 - 1;
  expect(ato.growth).toBeCloseTo(expectedGrowth, 12);
  const growth = requestFilter("show companies with revenue growth at least 5.9%")!;
  expect(screenReason(ato, growth)).toBeNull();
  for (const value of [0.05899999, 0.059, 0.05900001]) {
    const row = { ...ato, growth: value };
    const pass = value >= 0.059;
    const alert = { ticker: "ATO", field: "growth" as const, direction: "below" as const, limit: 5.9, anchor: 6 };
    expect(crossings([alert], [row])[0].crossed).toBe(!pass);
    expect(!screenReason(row, growth)).toBe(pass);
    expect(!screenReason(row, { ...initial, minGrowth: "5.9" })).toBe(pass);
    expect(filterRows([row], parseQuery("growth=5.9"))).toHaveLength(Number(pass));
    expect(!screenReason(row, requestFilter("Show companies with revenue growth above 5.9%")!)).toBe(value > 0.059);
    expect(!screenReason(row, requestFilter("Show companies with revenue growth below 5.9%")!)).toBe(value < 0.059);
  }
  const link = writeQuery(parseQuery("growth=5.9008"));
  expect(filterRows([ato], parseQuery(link))).toEqual([]);
  const ppg = rows.find(r => r.ticker === "PPG")!;
  const { financials, quote } = await loadSnapshot("PPG");
  const prior = dec8Inputs.PPG;
  const metrics = tradingMetrics({ ...savedMultiples("PPG")!, ...prior }, prior.price);
  const historical = tradingMultiples(metrics);
  const frozenMarket = 122.79 * 220900000;
  expect(metrics.marketValue).toBe(frozenMarket);
  expect(historical.evEbitda).toBeCloseTo((frozenMarket + 5771000000) / 2796000000, 12);
  expect(historical.priceEarnings).toBeCloseTo(frozenMarket / 1570000000, 12);
  expect(operatingBookAndYield(financials, prior.price).priceToBook).toBeCloseTo(frozenMarket / 8486000000, 12);
  const market = quote!.price * 220900000;
  expect(ppg.marketCap).toBe(market);
  expect(ppg.evEbitda).toBeCloseTo((market + 5771000000) / 2796000000, 12);
  expect(ppg.priceEarnings).toBeCloseTo(market / 1570000000, 12);
  expect(ppg.priceToBook).toBeCloseTo(market / 8486000000, 12);
  expect(ppg.margin).toBeCloseTo(2796 / 16692, 12);
}, 30000);
