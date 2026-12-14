import { afterEach, describe, expect, it, vi } from "vitest";
import { createYahooMarketProvider, requirePublicMarketFeed, usMarketSecurity } from "../../scripts/refresh/marketData";
import { Transient } from "../../scripts/refresh/sources";
import { approvedPublicFeeds } from "../../scripts/refresh/policy";
import { legacyRefresh } from "../../scripts/universe/refresh";
import { refreshMembers } from "../../scripts/universe/members";
import { runBetas } from "../../scripts/universe/betas";
import { writeMinorities } from "../../scripts/universe/listed-minorities";
import { closeOn, runPrices } from "../../scripts/universe/prices";

const day = "2026-12-10";
const request = { security: usMarketSecurity("AAPL"), from: day, through: day };
const now = () => new Date("2026-12-11T23:00:00Z");
const success = () => Response.json({ chart: { result: [{
  meta: { symbol: "AAPL", currency: "USD", exchangeTimezoneName: "America/New_York", firstTradeDate: 345600000, dataGranularity: "1d" },
  timestamp: [Date.parse(day + "T14:30:00Z") / 1000],
  indicators: { quote: [{ open: [100], high: [102], low: [99], close: [101] }], adjclose: [{ adjclose: [100] }] },
}] } });

function fixture() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const sleep = vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);
  const provider = createYahooMarketProvider({ fetch, sleep, now });
  return { fetch, sleep, history: () => provider.history(request) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("public market feed policy", () => {
  it("allows existing public market observations but keeps the paid provider disabled", async () => {
    const network = vi.fn<typeof fetch>().mockResolvedValueOnce(success());
    vi.stubGlobal("fetch", network);
    // Exercise the manual policy independently of the runner's earlier stop.
    for (const key of ["CI", "GITHUB_ACTIONS", "REFRESH_COLLECT"]) vi.stubEnv(key, undefined);
    expect(() => requirePublicMarketFeed("Yahoo Finance")).not.toThrow();
    expect((await createYahooMarketProvider().history(request)).bars[0].close).toBe(101);
    expect(String(network.mock.calls[0][0])).toMatch(/^https:\/\/query1\.finance\.yahoo\.com\/v8\/finance\/chart\/AAPL\?/);
    await expect(runPrices(["--fmp", "--dry-run"])).rejects.toThrow(/Financial Modeling Prep requires reviewed public/);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it.each(["CI", "GITHUB_ACTIONS", "REFRESH_COLLECT"])("stops paid validation before provider access under %s", async key => {
    const network = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", network);
    for (const flag of ["CI", "GITHUB_ACTIONS", "REFRESH_COLLECT"]) vi.stubEnv(flag, flag === key ? "true" : undefined);
    await expect(runPrices(["--fmp", "--dry-run"])).rejects.toThrow("--fmp is available only for manual validation.");
    expect(network).not.toHaveBeenCalled();
  });

  it("blocks revoked chart, price, benchmark and paid paths before any request regardless of runtime flags", async () => {
    vi.spyOn(approvedPublicFeeds, "has").mockReturnValue(false);
    const network = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", network);
    vi.stubEnv("REFRESH_COLLECT", "true");
    vi.stubEnv("REFRESH_PUBLISH", "true");
    vi.stubEnv("REFRESH_KILL", "false");
    const rights = /Yahoo Finance requires reviewed public collection and redistribution/;
    await expect(createYahooMarketProvider().history(request)).rejects.toThrow(rights);
    await expect(createYahooMarketProvider({ fetch, now, sleep: async () => {} }).history(request)).rejects.toThrow(rights);
    await expect(closeOn("AAPL", day)).rejects.toThrow(rights);
    await expect(runPrices(["--only", "AAPL", "--dry-run"])).rejects.toThrow(rights);
    await expect(runPrices(["--fmp", "--dry-run"])).rejects.toThrow(rights);
    await expect(runBetas(["--monthly-only", "--dry-run"])).rejects.toThrow(rights);
    expect(() => requirePublicMarketFeed("Financial Modeling Prep")).toThrow(/reviewed public/);
    expect(network).not.toHaveBeenCalled();
  });

  it("checks all active feeds before legacy collection or writing membership, even in SEC cache mode",async()=>{
    const request=vi.fn<typeof fetch>();
    vi.stubGlobal("fetch",request);
    const rights=/Index membership requires reviewed public/;
    await expect(refreshMembers()).rejects.toThrow(rights);
    await expect(legacyRefresh(["--members","--from-cache"])).rejects.toThrow(rights);
    await expect(legacyRefresh(["--members","--skip","prices,betas"])).rejects.toThrow(rights);
    vi.spyOn(approvedPublicFeeds, "has").mockReturnValue(false);
    await expect(legacyRefresh(["--from-cache"])).rejects.toThrow(/Yahoo Finance requires reviewed public/);
    expect(request).not.toHaveBeenCalled();
  });

  it("never consults the paid provider in a fixture run", async () => {
    const network = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", network);
    const io = { ...fixture(), readText: vi.fn(), writeAll: vi.fn() };
    await expect(runPrices(["--fmp", "--dry-run"], io)).rejects.toThrow(/unavailable in fixture runs/);
    expect(io.fetch).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it("blocks unapproved frozen sources and synthetic values before processing the tracked minority file", async () => {
    const tracked = "src/data/reference/listedMinorities.json";
    vi.spyOn(approvedPublicFeeds, "has").mockReturnValue(false);
    await expect(writeMinorities(tracked, { provider: "Yahoo Finance" }, day)).rejects.toThrow(/reviewed public/);
    await expect(writeMinorities(tracked, { provider: "fixture" }, day)).rejects.toThrow(/approved public/);
  });
});

describe("bounded chart transport", () => {
  it("uses a non-network fixture URL, request timeout, no redirects and truthful identification", async () => {
    const io = fixture();
    io.fetch.mockResolvedValueOnce(success());
    expect((await io.history()).bars[0].close).toBe(101);
    const [url, options] = io.fetch.mock.calls[0];
    expect(String(url)).toMatch(/^fixture:\/\/market\/v8\/finance\/chart\/AAPL\?/);
    expect(options?.signal).toBeInstanceOf(AbortSignal);
    expect(options?.redirect).toBe("error");
    expect(new Headers(options?.headers).get("user-agent")).toMatch(/^DeepValue\//);
  });

  it("honors seconds and HTTP-date Retry-After before a successful third attempt", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now().getTime());
    const io = fixture();
    io.fetch.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "3" } }))
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "Retry-After": new Date(Date.now() + 6000).toUTCString() } }))
      .mockResolvedValueOnce(success());
    await io.history();
    expect(io.sleep.mock.calls).toEqual([[3000], [6000]]);
    expect(io.fetch).toHaveBeenCalledTimes(3);
  });

  it("does not retry early if the server asks for a delay beyond the deadline", async () => {
    const io = fixture();
    io.fetch.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "120" } }));
    await expect(io.history()).rejects.toBeInstanceOf(Transient);
    expect(io.sleep).not.toHaveBeenCalled();
    expect(io.fetch).toHaveBeenCalledTimes(1);
  });

  it("backs off with jitter on transport resets and stops after three attempts", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const io = fixture();
    io.fetch.mockRejectedValue(new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }));
    await expect(io.history()).rejects.toBeInstanceOf(Transient);
    expect(io.sleep.mock.calls).toEqual([[700], [1200]]);
    expect(io.fetch).toHaveBeenCalledTimes(3);
  });

  it("limits timeout attempts and does not retry non-transient connection errors", async () => {
    const io = fixture();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort());
    io.fetch.mockImplementation(async (_, options) => {
      options?.signal?.throwIfAborted();
      return success();
    });
    await expect(io.history()).rejects.toThrow(/timeout/);
    expect(timeout.mock.calls).toEqual([[25000], [25000], [25000]]);
    timeout.mockRestore();
    const tls = fixture();
    tls.fetch.mockRejectedValue(new TypeError("fetch failed", { cause: { code: "CERT_HAS_EXPIRED" } }));
    await expect(tls.history()).rejects.toThrow(/fetch failed/);
    expect(tls.fetch).toHaveBeenCalledOnce();
  });

  it.each([301, 400, 401, 403, 404, 501])("never retries permanent HTTP %d", async (status) => {
    const io = fixture();
    io.fetch.mockResolvedValue(new Response("denied", { status }));
    await expect(io.history()).rejects.toThrow(/AAPL/);
    expect(io.fetch).toHaveBeenCalledTimes(1);
    expect(io.sleep).not.toHaveBeenCalled();
  });

  it("treats invalid JSON as permanent without echoing raw content", async () => {
    const io = fixture();
    io.fetch.mockResolvedValueOnce(new Response("invalid provider response"));
    await expect(io.history()).rejects.toThrow(/^Yahoo Finance AAPL: invalid JSON\.$/);
    expect(io.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([null, "1", "2000001"])("cancels oversized streams with Content-Length %s", async (length) => {
    const io = fixture();
    const cancel = vi.fn();
    const stream = new ReadableStream({ pull(controller) { controller.enqueue(new Uint8Array(500_001)); }, cancel });
    io.fetch.mockResolvedValueOnce(new Response(stream, { headers: length ? { "Content-Length": length } : {} }));
    await expect(io.history()).rejects.toThrow(/size limit/);
    expect(cancel).toHaveBeenCalledOnce();
    expect(io.fetch).toHaveBeenCalledTimes(1);
  });
});
