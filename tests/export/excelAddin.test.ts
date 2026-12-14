import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { SaxesParser } from "saxes";
import { describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "@/data/providers/demo";
import { savedMultiples } from "@/data/reference/peerMultiples";
import { snapshot } from "@/terminal/data";
import { resolveRequests } from "@/terminal/requests";
import { GET, POST } from "@/app/api/terminal/route";
import metadata from "../../public/excel/functions.json";

vi.mock("server-only", () => ({}));

const asset = (name: string) => readFileSync("public/excel/" + name, "utf8");
const observation = { value: 100, source: "Test filing", period: "FY2025", unit: "USD" };

class FormulaError {
  constructor(readonly code: string, readonly message: string) {}
}
type RequestRow = Record<string, string>;
function host(answer: (requests: RequestRow[]) => unknown = requests => requests.map(() => observation)) {
  const functions: Record<string, (...args: string[]) => Promise<unknown>> = {};
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const { requests } = JSON.parse(String(init.body));
    return Response.json({ key: "saved", results: answer(requests) });
  });
  const context = {
    fetch, AbortController, setTimeout, clearTimeout, crypto, TextEncoder,
    CustomFunctions: {
      associate(id: string, fn: typeof functions[string]) { functions[id] = fn; },
      Error: FormulaError, ErrorCode: { notAvailable: "#N/A" },
    },
  };
  runInNewContext(asset("functions.js"), context);
  const runtime = (context as typeof context & { DeepValue: {
    literal: (s: string) => RequestRow | null;
    client: () => { lookup: (request: RequestRow) => Promise<unknown> };
    shared: { clear: (key?: string) => void; pin: (key: string) => boolean; accepts: (key: string) => boolean };
    loadHistory: (text: string) => Promise<string>;
  } }).DeepValue;
  return { functions, fetch, runtime };
}

describe("Office.js shared runtime with a fixture host", () => {
  it("resolves manifest resources and registers the IDs Excel advertises", () => {
    const xml = asset("manifest.xml");
    new SaxesParser({ xmlns: true }).write(xml).close();
    const ids = new Set([...xml.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
    for (const match of xml.matchAll(/resid="([^"]+)"/g)) expect(ids.has(match[1])).toBe(true);
    expect(xml).toContain('id="Namespace" DefaultValue="DV"');
    expect(xml).toContain('<Runtime resid="Pane.Url" lifetime="long"/>');
    expect(Object.keys(host().functions)).toEqual(metadata.functions.map(fn => fn.id));
    for (const name of ["pane.html", "functions.json", "functions.js"]) {
      expect(xml).toContain("https://localhost:3000/excel/" + name);
      expect(asset(name)).toBeTruthy();
    }
  });

  it("sends the registered functions through the real saved catalog and batch route", async () => {
    const { functions, fetch } = host();
    fetch.mockImplementation((url, init) => POST(new Request("https://localhost" + url, init)));
    const { key } = await (await GET(new Request("https://localhost/api/terminal?catalog=1"))).json();
    const [sales, margin, ev, grid, history, stale] = await Promise.all([
      functions.GET("AAPL", "REVENUE", "FY2025", "LATEST"),
      functions.GET("MSFT", "EBITDA_MARGIN", "FY2025", key),
      functions.GET("APD", "EV_EBITDA", "LTM"),
      functions.TABLE("Chemicals", "Trading_Comps"),
      functions.HISTORY("NVDA", "PRICE", "2024-01-01", "2025-12-31"),
      functions.GET("MSFT", "EBITDA_MARGIN", "FY2025", "stale"),
    ]);
    expect(sales).toBe(416161e6);
    // Saved MSFT cash flow tag msft:DepreciationAmortizationAndOther includes "other".
    expect(margin).toBeCloseTo((128528 + 29433) / 281724, 10);
    const apd = savedMultiples("APD")!;
    const quote = (await loadSnapshot("APD")).quote!;
    expect(apd.priceAsOf).toBe(quote.asOf);
    expect(apd.price).toBe(quote.price);
    expect(apd.netDebtAndOtherClaims).toBeTypeOf("number");
    expect(apd.dilutedShares).toBeGreaterThan(0);
    expect(apd.ebitda).toBeGreaterThan(0);
    expect(ev).toBeCloseTo((quote.price * apd.dilutedShares! + apd.netDebtAndOtherClaims!) / apd.ebitda!, 9);
    expect((grid as unknown[][]).find(r => r[0] === "APD")?.[1]).toBe(quote.price);
    expect(history).toMatchObject({ code: "#N/A" });
    expect(stale).toMatchObject({ code: "#N/A" });
    expect(fetch).toHaveBeenCalledTimes(1);
  }, 30000);

  it("retains the December 8 APD quote and valuation through the pinned GET and TABLE path", async () => {
    // 2230f18 APD saved USD amounts. Reconstruct the historical monitor inputs
    // before applying the original USD millions / shares in millions control.
    const data = await snapshot();
    const row = data.rows.find(r => r.ticker === "APD")!;
    const key = "897dd8c02810da3d";
    const historical = { ...data, key, date: "2026-12-08", rows: [
      { ...row, price: 310.55, enterprise: 82999338164.95, ebitda: 4697100000, evEbitda: 82999338164.95 / 4697100000 },
    ] };
    const { functions, fetch } = host();
    fetch.mockImplementation(async (_, init) => Response.json({
      key, results: await resolveRequests(historical, JSON.parse(String(init.body)).requests),
    }));
    const [ev, grid] = await Promise.all([
      functions.GET("APD", "EV_EBITDA", "LTM", key),
      functions.TABLE("Chemicals", "Trading_Comps", key),
    ]);
    expect(ev).toBeCloseTo((310.55 * 222.693409 + 13841.9) / 4697.1, 2);
    expect((grid as unknown[][]).find(r => r[0] === "APD")?.[1]).toBe(310.55);
  }, 30000);

  it("deduplicates concurrent lookups, splits batches at 100, preserves order and invalidates on refresh", async () => {
    const { functions, fetch, runtime } = host(rows => rows.map(({ ticker }) => ({ ...observation, value: Number(ticker) })));
    const price = (i: number) => functions.GET(String(i), "PRICE", "CLOSE");
    const sequence = [0, 0, ...Array.from({ length: 101 }, (_, i) => i)];
    expect(await Promise.all(sequence.map(price))).toEqual(sequence);
    await price(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init.body)).requests.length])).toEqual([
      ["/api/terminal", 100], ["/api/terminal", 1],
    ]);
    runtime.shared.clear();
    await price(0);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("pins cached and split batches to one key until the reviewed refresh, independent of private prices", async () => {
    const { functions, fetch, runtime } = host();
    const session = (key: string, value: number) => async (_url: string, init: RequestInit) =>
      Response.json({ key, results: JSON.parse(String(init.body)).requests.map(() => ({ ...observation, value })) });
    const price = (ticker: string) => functions.GET(ticker, "PRICE", "CLOSE");
    fetch.mockImplementationOnce(session("first", 100)).mockImplementation(session("second", 120));
    expect(await price("AAPL")).toBe(100);
    const csv = await runtime.loadHistory("date,ticker,close,adjusted,volume\n2026-12-04,AAPL,50,49,1000");
    const history = (...version: string[]) => functions.HISTORY("AAPL", "ADJUSTED_PRICE", "2026-12-01", "2026-12-15", ...version);
    expect(await history()).toEqual([["Date", "Adjusted USD"], ["2026-12-04", 49]]);
    expect(await history("first")).toMatchObject({ code: "#N/A" });
    expect(await functions.GET("AAPL", "PRICE", "CLOSE", csv)).toMatchObject({ code: "#N/A" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await price("MSFT")).toMatchObject({ code: "#N/A" });
    runtime.shared.clear("second");
    expect(await price("MSFT")).toBe(120);
    expect(await history(csv)).toEqual([["Date", "Adjusted USD"], ["2026-12-04", 49]]);
    fetch.mockImplementationOnce(session("second", 120)).mockImplementationOnce(session("third", 135));
    const split = await Promise.all(Array.from({ length: 101 }, (_, i) => price("T" + i)));
    expect(split.slice(0, 100)).toEqual(Array(100).fill(120));
    expect(split[100]).toMatchObject({ code: "#N/A" });
    expect(JSON.stringify(fetch.mock.calls)).not.toContain("csv-");
  });

  it("isolates builder previews and reserves the inserted key until workbook refresh", async () => {
    const { functions, fetch, runtime } = host();
    const request = runtime.literal('=DV.GET("APD","EV_EBITDA","LTM")')!;
    const preview = () => runtime.client().lookup(request);
    const calculate = () => functions.GET("APD", "EV_EBITDA", "LTM");
    const session = (key: string, value: number) => Response.json({ key, results: [{ ...observation, value }] });
    fetch.mockResolvedValueOnce(session("a", 10)).mockResolvedValueOnce(session("b", 11));
    expect(await preview()).toMatchObject({ key: "a", value: 10 });
    expect(await preview()).toMatchObject({ key: "b", value: 11 });
    expect(runtime.shared.accepts("b")).toBe(true);
    expect(runtime.shared.pin("b")).toBe(true);
    expect(runtime.shared.pin("c")).toBe(false);
    // A rollover between writing the cell and Excel's asynchronous calculation
    // must fail closed, even if the builder has already previewed the new data.
    fetch.mockImplementation(async () => session("c", 12));
    expect(await preview()).toMatchObject({ key: "c", value: 12 });
    expect(await calculate()).toMatchObject({ code: "#N/A" });
    runtime.shared.clear("c");
    expect(await calculate()).toBe(12);
    fetch.mockImplementation(async () => session("d", 13));
    expect(await preview()).toMatchObject({ key: "d", value: 13 });
    expect(await calculate()).toBe(12);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it("discards pre-refresh responses before they can set the next generation's key", async () => {
    const { functions, fetch, runtime } = host();
    let complete!: (response: Response) => void;
    const received = new Promise<void>(start => {
      fetch.mockImplementationOnce(() => new Promise<Response>(resolve => {
        complete = resolve;
        start();
      }));
    });
    const pending = functions.GET("APD", "PRICE", "CLOSE");
    await received;
    runtime.shared.clear("saved");
    complete(Response.json({ key: "previous", results: [observation] }));
    expect(await pending).toMatchObject({ code: "#N/A" });
    expect(await functions.GET("APD", "PRICE", "CLOSE")).toBe(100);
    fetch.mockResolvedValueOnce(Response.json({ key: "saved", results: [{ ...observation, snapshot: "previous" }] }));
    expect(await functions.GET("AAPL", "PRICE", "CLOSE")).toMatchObject({ code: "#N/A" });
  });

  it("returns typed errors for a missing fact, bad shape, missing source, wrong snapshot and offline service", async () => {
    const { functions, fetch } = host(rows => rows.map(({ metric }) =>
      metric === "PRICE" ? { error: "No history" } : metric === "BAD" ? { ...observation, value: null } :
        metric === "MISSING" ? { ...observation, source: null } : observation));
    const responses = await Promise.all([
      functions.HISTORY("NVDA", "PRICE", "2024-01-01", "2025-12-31"),
      functions.GET("APD", "BAD", "LTM"),
      functions.GET("APD", "MISSING", "LTM"),
      functions.GET("APD", "REVENUE", "FY2025", "old"),
    ]);
    for (const result of responses) expect(result).toMatchObject({ code: "#N/A" });
    fetch.mockRejectedValueOnce(new Error("offline"));
    expect(await functions.GET("APD", "REVENUE", "FY2025")).toMatchObject({ code: "#N/A" });
    expect(await functions.GET("APD", "REVENUE", "FY2025")).toBe(100);
  });

  it("keeps unavailable observations distinct from numeric zeros in comparison tables", async () => {
    const { functions } = host(() => [{ ...observation, value: [["Issuer", "Margin"], ["A", 0], ["B", null]] }]);
    expect(await functions.TABLE("Chemicals", "Trading_Comps")).toEqual([
      ["Issuer", "Margin"], ["A", 0], ["B", new FormulaError("#N/A", "No observation.")],
    ]);
  });

  it("only previews literal DV arguments and leaves references and other formulas in Excel", () => {
    const { runtime } = host();
    expect(runtime.literal('=DV.GET("APD","EV_EBITDA","LTM")')).toEqual({
      ticker: "APD", metric: "EV_EBITDA", period: "LTM", snapshot: "LATEST",
    });
    expect(runtime.literal('=DV.GET($A5,B$3,$B$1,$B$2)')).toBeNull();
    expect(runtime.literal('=DV.GET("a","b","c")+A1')).toBeNull();
    expect(runtime.literal('=SUM(A1:A10)')).toBeNull();
    expect(runtime.literal('=DV.TABLE("x")')).toBeNull();
  });
});
