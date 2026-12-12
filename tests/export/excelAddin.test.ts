import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { SaxesParser } from "saxes";
import { describe, expect, it, vi } from "vitest";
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
    fetch, AbortController, setTimeout, clearTimeout,
    CustomFunctions: {
      associate(id: string, fn: typeof functions[string]) { functions[id] = fn; },
      Error: FormulaError, ErrorCode: { notAvailable: "#N/A" },
    },
  };
  runInNewContext(asset("functions.js"), context);
  const runtime = (context as typeof context & { DeepValue: {
    literal: (s: string) => RequestRow | null;
    shared: { clear: () => void };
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
    // The saved monitor publishes multiples to two decimals, within 0.005 turns.
    expect(ev).toBeCloseTo((310.55 * 222.693409 + 17457.5666667) / 4697.1, 2);
    expect((grid as unknown[][]).find(r => r[0] === "APD")?.[1]).toBe(310.55);
    expect(history).toMatchObject({ code: "#N/A" });
    expect(stale).toMatchObject({ code: "#N/A" });
    expect(fetch).toHaveBeenCalledTimes(1);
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
