import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanySnapshot } from "@/data/providers/demo";
import { sessions } from "@/data/reference/exchangeCalendar";
import { decodeYahooHistory, latestSettledMarketSession, marketQuote, quoteHistoryRequest, usMarketSecurity } from "../../scripts/refresh/marketData";
import { runPrices, type PricesIo } from "../../scripts/universe/prices";
import { CRITICAL } from "../../scripts/universe/refresh";

const date = "2026-12-10";
const quoteArgs = ["--date", date, "--only", "AAPL", "MSFT"];
const unix = (day: string) => Date.parse(`${day}T14:30:00Z`) / 1000;

function chartBody(ticker: string, days: string[], price: number, currency = "USD", firstTrade = "1980-12-12") {
  return {
    chart: {
      result: [{
        meta: { symbol: ticker, exchangeTimezoneName: "America/New_York", currency, dataGranularity: "1d", firstTradeDate: unix(firstTrade) },
        timestamp: days.map(unix),
        indicators: {
          quote: [{ open: days.map(() => price), close: days.map(() => price), high: days.map(() => price + 1), low: days.map(() => price - 1) }],
          adjclose: [{ adjclose: days.map(() => price * 0.75) }],
        },
      }],
    },
  };
}

const full = sessions(quoteHistoryRequest(usMarketSecurity("AAPL"), date).from, date);
const response = (ticker: string, price: number) => Response.json(chartBody(ticker, full, price));

function transport(answers: Record<string, Response | "down">): { io: PricesIo; written: Map<string, string>[]; requested: string[] } {
  const written: Map<string, string>[] = [];
  const requested: string[] = [];
  return {
    written,
    requested,
    io: {
      fetch: async (url) => {
        const ticker = decodeURIComponent(new URL(String(url)).pathname.split("/").pop()!);
        requested.push(ticker);
        const answer = answers[ticker];
        return !answer || answer === "down" ? new Response("busy", { status: 503 }) : answer.clone();
      },
      sleep: async () => undefined,
      now: () => new Date("2026-12-13T21:30:00Z"),
      readText: (path) => readFile(path, "utf8"),
      writeAll: async (files) => { written.push(new Map(files)); },
    },
  };
}

const savedQuote = (files: Map<string, string>, ticker: string) => {
  const json = [...files].find(([path]) => path.endsWith(`/${ticker}.json`))?.[1];
  return (JSON.parse(json!) as CompanySnapshot).quote;
};

describe("prices.ts stages every validated price before writing", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes nothing and fails when one transport is down after another has answered", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const test = transport({ AAPL: response("AAPL", 360), MSFT: "down" });
    await expect(runPrices(quoteArgs, test.io)).rejects.toThrow(/did not answer for MSFT/);
    expect(test.requested).toEqual(["AAPL", "MSFT", "MSFT", "MSFT"]);
    expect(test.written).toEqual([]);
  });

  it("writes both companies with regular closes, adjusted share basis and full range", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const test = transport({ AAPL: response("AAPL", 360), MSFT: response("MSFT", 470) });
    await runPrices(quoteArgs, test.io);
    expect(test.written).toHaveLength(1);
    expect(savedQuote(test.written[0]!, "AAPL")).toMatchObject({
      price: 360, yearLow: 359, yearHigh: 361, asOf: date,
      marketEvidence: { symbol: "AAPL", currency: "USD", exchangeTimezone: "America/New_York", adjustment: "split-adjusted-to-target+total-return" },
    });
    expect(savedQuote(test.written[0]!, "MSFT")).toMatchObject({ price: 470, asOf: date });
  });

  it.each([
    ["404", new Response("", { status: 404 })],
    ["empty", Response.json(chartBody("MSFT", [], 470))],
    ["stale", Response.json(chartBody("MSFT", full.slice(0, -1), 470))],
    ["missing past session", Response.json(chartBody("MSFT", full.filter((_, index) => index !== 9), 470))],
    ["duplicate", Response.json(chartBody("MSFT", [...full, date], 470))],
    ["wrong currency", Response.json(chartBody("MSFT", full, 470, "CAD"))],
    ["wrong symbol", response("META", 470)],
    ["nonpositive", response("MSFT", 0)],
  ])("holds every quote when the source is %s", async (_, reply) => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const test = transport({ AAPL: response("AAPL", 360), MSFT: reply });
    await expect(runPrices(quoteArgs, test.io)).rejects.toThrow(/MSFT/);
    expect(test.written).toEqual([]);
  });

  it("writes nothing on a dry run", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const test = transport({ AAPL: response("AAPL", 360), MSFT: response("MSFT", 470) });
    await runPrices([...quoteArgs, "--dry-run"], test.io);
    expect(test.written).toEqual([]);
  });

  it("fails a stale default session rather than moving the target back to the latest vendor bar", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const test = transport({ AAPL: Response.json(chartBody("AAPL", full.slice(1), 360)) });
    await expect(runPrices(["--only", "AAPL"], test.io)).rejects.toThrow(/missing expected close 2026-12-11/);
    expect(test.written).toEqual([]);
  });

  it("bases a short range on a documented new listing and corrects retrieval-basis OHLC for a later split", () => {
    const request = quoteHistoryRequest(usMarketSecurity("SNDK"), "2026-11-19");
    const days = ["2026-11-18", "2026-11-19", "2026-11-20"];
    const body = chartBody("SNDK", days, 90, "USD", "2026-11-18");
    const result = { ...body.chart.result[0]!, events: { splits: { split: { date: unix("2026-11-20"), numerator: 8, denominator: 1 } } } };
    const history = decodeYahooHistory({ chart: { result: [result] } }, request, "2026-11-20");
    expect(history.splits).toEqual([]);
    expect(history.bars.at(-1)).toMatchObject({ date: request.through, close: 720, adjustedClose: 67.5 });
    expect(marketQuote(request, history)).toMatchObject({ price: 720, yearHigh: 728, yearLow: 712 });
  });

  it("holds a split whose already-adjusted returns show the mechanical split move", () => {
    const request = quoteHistoryRequest(usMarketSecurity("SNDK"), "2026-11-20");
    const days = ["2026-11-19", "2026-11-20"];
    const body = chartBody("SNDK", days, 90, "USD", "2026-11-19");
    const result = { ...body.chart.result[0]!, events: { splits: { split: { date: unix("2026-11-20"), numerator: 2, denominator: 1 } } } };
    result.indicators.adjclose[0]!.adjclose[1] = 33.75;
    expect(() => decodeYahooHistory({ chart: { result: [result] } }, request, "2026-11-20"))
      .toThrow(/unreconciled share basis/);
  });

  it("uses the holiday calendar for early closes", () => {
    expect(latestSettledMarketSession(new Date("2026-11-27T18:15:00Z"))).toBe("2026-11-25");
    expect(latestSettledMarketSession(new Date("2026-11-27T18:30:00Z"))).toBe("2026-11-27");
  });

  it("keeps prices a blocking refresh step", () => {
    expect(CRITICAL.has("prices")).toBe(true);
  });
});
