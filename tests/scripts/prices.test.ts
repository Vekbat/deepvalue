import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompanySnapshot } from "@/data/providers/demo";
import { runPrices, type PricesIo } from "../../scripts/universe/prices";
import { CRITICAL } from "../../scripts/universe/refresh";

/** A Yahoo chart reply with one bar on each given day at a price. */
const chart = (days: string[], price: number): Response =>
  new Response(
    JSON.stringify({
      chart: {
        result: [
          {
            meta: { exchangeTimezoneName: "America/New_York" },
            timestamp: days.map((day) => Math.floor(Date.parse(`${day}T14:30:00Z`) / 1000)),
            indicators: { quote: [{ close: days.map(() => price), high: days.map(() => price + 1), low: days.map(() => price - 1) }] },
          },
        ],
      },
    }),
    { status: 200 },
  );

/** A transport that answers for the tickers given and fails the rest, with no waiting. */
function io(answers: Record<string, Response | "down">): { io: PricesIo; written: Map<string, string>[]; requested: string[] } {
  const written: Map<string, string>[] = [];
  const requested: string[] = [];
  return {
    written,
    requested,
    io: {
      fetch: (async (url: string | URL | Request) => {
        const ticker = decodeURIComponent(new URL(String(url)).pathname.split("/").pop()!);
        requested.push(ticker);
        const answer = answers[ticker];
        if (!answer || answer === "down") return new Response("busy", { status: 503 });
        return answer.clone();
      }) as typeof fetch,
      sleep: async () => undefined,
      readText: (path) => readFile(path, "utf8"),
      writeAll: async (files) => {
        written.push(new Map(files));
      },
    },
  };
}

const priceOf = (text: string): { price: number; asOf: string } => (JSON.parse(text) as CompanySnapshot).quote!;

describe("prices.ts writes every price or none", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes nothing and fails when Yahoo does not answer for one company part way through", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    // AAPL answers with a new close; MSFT, next in the list, never does.
    const t = io({ AAPL: chart(["2026-12-10"], 360), MSFT: "down" });
    await expect(runPrices(["--date", "2026-12-10", "--only", "AAPL", "MSFT"], t.io)).rejects.toThrow(/did not answer for MSFT/);
    expect(t.requested.filter((ticker) => ticker === "AAPL")).toHaveLength(1);
    // The retries were made, and no file was written, AAPL's included.
    expect(t.requested.filter((ticker) => ticker === "MSFT")).toHaveLength(3);
    expect(t.written).toEqual([]);
  });

  it("writes every snapshot and the peers file together, once, after the last company", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const t = io({ AAPL: chart(["2026-12-10"], 360), MSFT: chart(["2026-12-10"], 470) });
    await runPrices(["--date", "2026-12-10", "--only", "AAPL", "MSFT"], t.io);
    expect(t.written).toHaveLength(1);
    const files = t.written[0]!;
    const names = [...files.keys()].map((path) => path.split("/").pop());
    expect(names).toEqual(expect.arrayContaining(["AAPL.json", "MSFT.json", "peers.json"]));
    expect(priceOf(files.get([...files.keys()].find((path) => path.endsWith("/AAPL.json"))!)!)).toMatchObject({ price: 360, asOf: "2026-12-10" });
    expect(priceOf(files.get([...files.keys()].find((path) => path.endsWith("/MSFT.json"))!)!)).toMatchObject({ price: 470, asOf: "2026-12-10" });
  });

  it.each([new Response("", { status: 404 }), chart([], 470), chart(["2026-12-09"], 470)])(
    "identifies a retained stale quote when no bar exists for the target close",
    async (reply) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const t = io({ AAPL: chart(["2026-12-10"], 360), MSFT: reply });
      await runPrices(["--date", "2026-12-10", "--only", "AAPL", "MSFT"], t.io);
      const retained = priceOf(await t.io.readText("src/data/demo/MSFT.json")).asOf;
      expect(log).toHaveBeenCalledWith(expect.stringContaining(`no price for 1: MSFT (retained ${retained}, requested 2026-12-10)`));
      expect([...t.written[0]!.keys()].some((path) => path.endsWith("/MSFT.json"))).toBe(false);
    },
  );

  it("writes nothing on a dry run", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const t = io({ AAPL: chart(["2026-12-10"], 360), MSFT: chart(["2026-12-10"], 470) });
    await runPrices(["--date", "2026-12-10", "--dry-run", "--only", "AAPL", "MSFT"], t.io);
    expect(t.written).toEqual([]);
  });

  it("stops when the day's anchor, Apple's chart, cannot be read, before any company", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const t = io({ AAPL: "down" });
    await expect(runPrices(["--only", "MSFT"], t.io)).rejects.toThrow(/did not answer for AAPL/);
    expect(t.written).toEqual([]);
  });
});

describe("the refresh and a failed price step", () => {
  it("stops there, opening no pull request, rather than build the multiples and report on prices not refreshed", () => {
    expect(CRITICAL.has("prices")).toBe(true);
  });
});
