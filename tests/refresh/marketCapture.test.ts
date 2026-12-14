import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { sha } from "../../src/data/contentDigest";
import { sessions, target } from "../../src/data/reference/exchangeCalendar";
import type { Run } from "../../scripts/refresh/contract";
import { captureMarket, marketSummary } from "../../scripts/refresh/marketCapture";
import { MARKET_ADJUSTMENT, type MarketHistory, type MarketHistoryRequest } from "../../scripts/refresh/marketData";
import { approvedPublicFeeds } from "../../scripts/refresh/policy";
import { Transient } from "../../scripts/refresh/sources";

const run: Run = {
  ...target("2026-12-25"), schema: 1, runId: "test", attempt: 1, mode: "weekly",
  collected: "2026-12-25T23:01:00Z", base: "a".repeat(40), prior: "b".repeat(64), policy: "deterministic-v1",
};
function history({ security, from, through }: MarketHistoryRequest): MarketHistory {
  return {
    provider: "Yahoo Finance", symbol: security.symbol, currency: "USD", exchangeTimezone: "America/New_York",
    adjustment: MARKET_ADJUSTMENT, firstSession: "1980-12-12", splits: [],
    bars: sessions(from, through).map(date => ({ date, open: 21, high: 23, low: 20, close: 22.014, adjustedClose: 20.8 })),
  };
}
const homes: string[] = [];
function setup() {
  const home = mkdtempSync(join(tmpdir(), "weekly-market-"));
  homes.push(home);
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", RUNNER_TEMP: home, REFRESH_COLLECT: "true" };
  const get = vi.fn(async (request: MarketHistoryRequest) => history(request));
  const sleep = vi.fn(async (ms: number) => { expect(ms).toBe(300); });
  const fixture = { provider: { history: get }, now: () => new Date(run.collected), sleep };
  const dir = join(home, "market-capture");
  const read = (name: string) => readFileSync(join(dir, name), "utf8");
  return { env, fixture, sleep, get, dir, read };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

it("uses the holiday-adjusted close, records separate benchmark evidence and hashes each private replay file", async () => {
  const { env, fixture, get, sleep, dir, read } = setup();
  const report = await captureMarket(run, ["BRK-B", "AAPL"], 2, env, fixture);
  expect(report).toMatchObject({ session: "2026-12-24", attempted: 3, fresh: 2, benchmark: true, complete: true, missing: [] });
  expect(sleep).toHaveBeenCalledTimes(2);
  expect(get.mock.calls.map(([r]) => r.security.ticker)).toEqual(["^GSPC", "AAPL", "BRK-B"]);
  for (const [request] of get.mock.calls) expect(request).toMatchObject({ from: "2021-12-24", through: "2026-12-24" });
  expect(report!.indexDigest).toBe(sha(read("index.json")));
  const index = JSON.parse(read("index.json"));
  expect(index.run).toEqual(run);
  expect(readdirSync(dir).sort()).toEqual(["index.json", "market-AAPL.json", "market-BRK-B.json", "market-_GSPC.json", "quotes.json"]);
  for (const [file, hash] of Object.entries(index.files)) expect(sha(read(file))).toBe(hash);
  expect(JSON.parse(read("quotes.json")).AAPL).toMatchObject({ price: 22.01, asOf: "2026-12-24", yearLow: 20, yearHigh: 23 });
  expect(marketSummary(report).join(" ")).toContain("2/2 fresh");
  const again = await captureMarket(run, ["AAPL"], 1, env, fixture);
  expect(again).toMatchObject({ complete: false, attempted: 0, indexDigest: null });
  expect(sha(read("index.json"))).toBe(report!.indexDigest);
});

it("retains valid dry-run inputs after isolated failures without promoting incomplete or unapproved observations", async () => {
  const { env, fixture, get, dir, read } = setup();
  get.mockImplementationOnce(async req => ({ ...history(req), firstSession: "2026-12-24" }))
    .mockImplementationOnce(async req => ({ ...history(req), bars: history(req).bars.slice(0, -1) }))
    .mockImplementationOnce(async req => history(req))
    .mockImplementationOnce(async req => ({ ...history(req), provider: "fixture" }));
  const report = await captureMarket({ ...run, mode: "dry-run" }, ["A", "B", "C", "D"], 4, env, fixture);
  expect(report).toMatchObject({ complete: false, attempted: 5, fresh: 2, benchmark: false, missing: ["^GSPC", "A", "C"] });
  expect(marketSummary(report).join(" ")).toContain("A · missing daily close");
  expect(Object.keys(JSON.parse(read("quotes.json")))).toEqual(["B", "D"]);
  expect(existsSync(join(dir, "index.json"))).toBe(false);
  expect(JSON.parse(read("partial.json")).complete).toBe(false);
});

it("blocks requests in offline modes, before settlement, on permission loss or with an unsafe universe", async () => {
  const { env, fixture, get, dir } = setup();
  for (const mode of ["replay", "investigate", "recovery", "rehearsal"] as const)
    expect(await captureMarket({ ...run, mode }, ["A"], 1, env, fixture)).toBeNull();
  expect(await captureMarket(run, ["A"], 1, { ...env, REFRESH_COLLECT: "false" }, fixture)).toBeNull();
  for (const value of ["false", "no", ""]) {
    expect(await captureMarket(run, ["A"], 1, { ...env, REFRESH_COLLECT_MARKET: value }, fixture))
      .toMatchObject({ complete: false, attempted: 0, missing: ["^GSPC", "A"], stopped: "Market collection disabled" });
  }
  const early = { ...fixture, now: () => new Date("2026-12-24T18:29:59Z") };
  expect(await captureMarket({ ...run, mode: "dry-run" }, ["A"], 1, env, early)).toMatchObject({ complete: false, attempted: 0 });
  for (const bad of [["A"], ["A", "A"], ["A", "../B"]])
    await expect(captureMarket(run, bad, 2, env, fixture)).rejects.toThrow("universe");
  vi.spyOn(approvedPublicFeeds, "has").mockReturnValue(false);
  expect(await captureMarket(run, ["A"], 1, env, fixture)).toMatchObject({ complete: false, attempted: 0 });
  expect(get).not.toHaveBeenCalled();
  expect(existsSync(dir)).toBe(false);
});

it.each([
  [new Transient("sensitive", 120000), 1], [new Error("sensitive HTTP 403."), 1], [new Error("sensitive"), 3],
] as const)("bounds provider failures and suppresses transport details", async (error, attempts) => {
  const { env, fixture, get } = setup();
  get.mockRejectedValue(error);
  const report = await captureMarket(run, ["A", "B", "C", "D"], 4, env, fixture);
  expect(get).toHaveBeenCalledTimes(attempts);
  expect(report).toMatchObject({ complete: false, fresh: 0, attempted: attempts, missing: ["^GSPC", "A", "B", "C", "D"] });
  expect(JSON.stringify([report, marketSummary(report)])).not.toContain("sensitive");
});
