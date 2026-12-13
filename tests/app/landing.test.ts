import { describe, expect, it, vi } from "vitest";
import {
  CAP_BANDS, DEFAULT_QUERY, SCREENS, applyScreen, defaultCompany, filterRows, parseQuery, summarise, writeQuery,
} from "@/components/landing/screen";

vi.mock("server-only", () => ({}));

/** Valuing every saved company takes a few seconds here and more on a shared CI runner. */
const ALL_COMPANIES = 60_000;

describe("the first page's table of companies", () => {
  it("lists every company in the index once, with figures for each one that opens", async () => {
    const { screenRows } = await import("@/components/landing/screenData");
    const { UNIVERSE } = await import("@/data/universe");
    const { UNIVERSE_COUNTS } = await import("@/data/universe/directory");
    const rows = await screenRows();
    expect(rows.map((row) => row.ticker)).toEqual(UNIVERSE.entries.map((entry) => entry.ticker));
    expect(rows.filter((row) => row.state !== "closed").length).toBe(UNIVERSE_COUNTS.saved);
    for (const row of rows) {
      if (row.state === "closed") {
        expect(row.price).toBeNull();
        expect(row.note).toBeTruthy();
        continue;
      }
      expect(row.price).toBeGreaterThan(0);
      expect(row.marketCap).toBeGreaterThan(0);
      // A company valued on a different lens is not led by its DCF here, as on its own page.
      if (row.state === "lens" && row.value !== null) expect(row.method).toBe("Peer P/E");
      if (row.value !== null) expect(row.gap).toBeCloseTo(row.value / row.price! - 1, 3);
      // Every company that opens names the method its value is by.
      if (row.value !== null) expect(row.method).toBeTruthy();
      if (row.kind === "operating" && row.method) expect(["DCF", "Peer P/E", "Peer EV / EBITDA"]).toContain(row.method);
      // A missing figure is null, never a zero standing in for it.
      for (const figure of [row.evEbitda, row.priceToBook, row.dividendYield, row.returnOnEquity]) if (figure !== null) expect(Number.isFinite(figure)).toBe(true);
      if (row.kind !== "operating") expect([row.evEbitda, row.growth, row.margin]).toEqual([null, null, null]);
    }
    // Valued once per process.
    expect(await screenRows()).toBe(rows);
  }, ALL_COMPANIES);

  it("opens on a clean featured model and counts the saved cohort, including unavailable values", async () => {
    const { screenRows } = await import("@/components/landing/screenData");
    const { UNIVERSE } = await import("@/data/universe");
    const rows = await screenRows();
    expect(defaultCompany(rows)).toMatchObject({ ticker: "MSFT", featured: true, state: "open", note: null });
    expect(rows.find((row) => row.ticker === "AMZN")?.state).toBe("review");
    expect(rows.filter((r) => r.featured).map((r) => r.ticker)).toEqual(UNIVERSE.entries.filter((r) => r.featured).map((r) => r.ticker));
    expect(summarise(rows)).toMatchObject({ count: 500, withValue: 492, valueAbove: 180, withheld: 5 });
    const verified = filterRows(rows, parseQuery("?review=0"));
    expect(summarise(verified)).toMatchObject({ count: 349, withValue: 349, valueAbove: 148, withheld: 0 });
    expect(verified.every((row) => row.state !== "review")).toBe(true);
    const bands = CAP_BANDS.map(({ id }) => filterRows(rows, { ...DEFAULT_QUERY, cap: id }));
    expect(new Set(bands.flat()).size).toBe(rows.length);
    expect(bands.every((band) => band.length > 0 && band.length < rows.length / 2)).toBe(true);
  }, ALL_COMPANIES);

  it("removes diagnostics only from landing rows and keeps missing values and review eligibility intact", async () => {
    const { landingRows, screenRows } = await import("@/components/landing/screenData");
    const rows = await landingRows();
    const terminal = await screenRows();
    expect(terminal.find((r) => r.ticker === "AAPL")?.valuation?.review).toContain("the share price");
    expect(terminal.find((r) => r.ticker === "KKR")?.note).toContain("Material segments");
    expect(rows).toEqual(terminal.map((r, i) => ({
      ...r, note: rows[i].note, valuation: r.valuation && { ...r.valuation, review: null },
    })));
    expect(rows.filter((r) => r.gap === null).map((r) => r.ticker)).toEqual(["APTV", "FDX", "HON", "IFF", "KKR", "MRNA", "SPGI", "TSLA"]);
    expect(JSON.stringify(rows)).not.toMatch(/under review|knife-edge|checks? failed|ONE_OFF_MARGIN_GAP|CYCLE_FALL_SHARE|COMMODITY_SPIKE|outside 0.5x|default DCF is|working capital releases/i);
  }, ALL_COMPANIES);

  it("applies each strategy after a URL round trip to a meaningful group of saved companies", async () => {
    const { screenRows } = await import("@/components/landing/screenData");
    const rows = await screenRows();
    const excluded: Record<string, string[]> = {
      lbo: ["XOM", "MU", "CVX", "ORCL", "IVZ"],
      garp: ["IP", "SW", "J", "PEG", "AEE", "DTE", "NI", "CNC", "BG"],
      income: ["F", "KHC", "GIS", "SJM", "IRM", "OMC", "PM"],
      quality: ["EIX", "RCL", "CPAY", "GEN"],
    };
    const counts = Object.fromEntries(SCREENS.map(({ id }) => {
      const query = parseQuery(writeQuery(applyScreen(DEFAULT_QUERY, id)));
      const cohort = filterRows(rows, query);
      const tickers = cohort.map((r) => r.ticker);
      for (const ticker of excluded[id] ?? []) expect(tickers, id).not.toContain(ticker);
      if (id === "deep-value") {
        expect(cohort).toEqual(rows.filter((r) => r.gap !== null && r.gap >= 0.2 && r.gap <= 1 && r.priceEarnings !== null && r.priceEarnings <= 18));
        expect(cohort.filter((r) => r.state === "review").map((r) => r.ticker)).toEqual(["LEN", "ORCL"]);
      }
      if (id === "lbo") {
        expect(cohort).toEqual(rows.filter((r) =>
          r.kind === "operating" && r.marketCap !== null && r.marketCap <= 35e9 &&
          r.netDebtToEbitda !== null && r.netDebtToEbitda <= 3 && r.margin !== null && r.margin >= 0.2 &&
          r.evEbitda !== null && r.evEbitda <= 12 && r.priceEarnings !== null && r.priceEarnings > 0 && r.priceEarnings <= 25,
        ));
      }
      return [id, cohort.length];
    }));
    expect(counts).toEqual({ "deep-value": 49, quality: 50, garp: 19, income: 33, specialist: 77, lbo: 18, featured: 25 });
  }, ALL_COMPANIES);

  it("rebuilds net debt plus other claims over EBITDA and distance from the high from saved USD inputs", async () => {
    const { screenRows, offHigh, netDebtToEbitda } = await import("@/components/landing/screenData");
    const rows = await screenRows();
    const saved = (ticker: string) => rows.find((row) => row.ticker === ticker)!;
    // Dec 8, 2026 closes / 52-week highs and net claims / EBITDA in $m from peer-multiples.json.
    expect(saved("MSFT").netDebtToEbitda).toBe(Math.round((-66836 / 205322) * 100) / 100);
    expect(saved("MSFT").offHigh).toBe(Math.round((476.88 / 559.15 - 1) * 10000) / 10000);
    expect(saved("APD").netDebtToEbitda).toBe(Math.round((13841.9 / 4697.1) * 100) / 100);
    expect(saved("JPM").offHigh).toBe(Math.round((311.53 / 366.5 - 1) * 10000) / 10000);
    // The unrounded values would put both companies just outside these inclusive cutoffs.
    expect(filterRows([saved("MSFT")], parseQuery("leverage=-0.33"))).toHaveLength(1);
    expect(filterRows([saved("JPM")], parseQuery("offHigh=-15"))).toHaveLength(1);
    expect(saved("MRNA").netDebtToEbitda).toBeNull(); // negative EBITDA
    expect(rows.filter((r) => r.kind !== "operating").every((r) => r.netDebtToEbitda === null)).toBe(true);
    expect(netDebtToEbitda(0, 100)).toBe(0);
    expect(offHigh(100, 100)).toBe(0);
    for (const invalid of [null, undefined, -10, 0, NaN, Infinity]) {
      expect(netDebtToEbitda(25, invalid)).toBeNull();
      expect(offHigh(25, invalid)).toBeNull();
    }
    for (const invalid of [null, NaN, Infinity]) {
      expect(netDebtToEbitda(invalid, 100)).toBeNull();
      expect(offHigh(invalid, 100)).toBeNull();
    }
  }, ALL_COMPANIES);

  it("uses the specialist workspace's per-share marks without market, duplicate or illustrative bars", async () => {
    const { screenRows } = await import("@/components/landing/screenData");
    const { loadCompany } = await import("@/workspace/load");
    const { specFor } = await import("@/workspace/kinds");
    const { resolveDataSources } = await import("@/data/sources");
    const rows = await screenRows();
    for (const [ticker, expected] of Object.entries({
      JPM: "Excess return", AXP: "Peer P/E", AIZ: "Peer P/E", RKT: "Peer P/TBV", AMT: "Peer EV / EBITDA",
      ARE: "NAV", WY: "Peer EV / EBITDA", "BRK-B": "SOTP", APO: "SOTP", KKR: "Partial SOTP",
    })) {
      const row = rows.find((candidate) => candidate.ticker === ticker)!;
      const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }));
      if (!loaded.ok || loaded.kind === "operating") throw new Error(ticker);
      const spec = specFor(loaded.kind);
      const { company, quote, context, defaults } = loaded.data;
      const results = spec.evaluate(company, quote, defaults.settings, context);
      const marks = spec.footballRows(results, context, quote)
        .filter((r) => r.method !== "market" && !r.illustrative && r.mid !== null)
        .map((r) => Number(r.mid!.toFixed(2)))
        .filter((value) => value !== row.value);
      expect(row.method, ticker).toBe(expected);
      expect(row.methods?.map((m) => m.value), ticker).toEqual(marks);
      expect(row.methods?.some((m) => m.label === row.method), ticker).toBe(false);
    }
    expect(rows.find((r) => r.ticker === "KKR")!.value).toBeNull();
  }, ALL_COMPANIES);

  it("gives each operating company the valuation its own page opens on, and the saved P/B and yield", async () => {
    process.env.DATA_MODE = "demo";
    const { screenRows } = await import("@/components/landing/screenData");
    const { loadWorkspace } = await import("@/workspace/load");
    const { evaluate } = await import("@/workspace/model");
    const { adjustedFinancials } = await import("@/workspace/adjustments");
    const { toHistoricalFinancials } = await import("@/data/model");
    const rows = await screenRows();
    const { peerFigures } = await import("@/workspace/peers");
    const { compsFor } = await import("@/workspace/relative");
    const { headlineOn } = await import("@/workspace/headlineBand");
    for (const ticker of ["NVDA", "NKE", "KO", "AMZN", "PEG", "MRNA", "HUM"]) {
      const loaded = await loadWorkspace(ticker);
      if (!loaded.ok) throw new Error(loaded.failure.message);
      const { company, quote, defaults } = loaded.data;
      const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
      const results = evaluate(financials, quote, defaults);
      const price = quote?.price ?? null;
      const subject = peerFigures(financials, company.identity.name, "LTM", price);
      const comps = compsFor(subject, defaults, loaded.data.peerSeed ?? {});
      const { headline } = headlineOn(loaded.data.lens, { financials, results, comps, subject, price, investmentsAsCash: defaults.investmentsAsCash });
      const row = rows.find((entry) => entry.ticker === ticker)!;
      if (headline.value === null || headline.value <= 0) expect([row.value, row.gap], ticker).toEqual([null, null]);
      else expect(row.value, ticker).toBeCloseTo(headline.value, 2);
      if (headline.lead === "comps") expect(row.method, ticker).toBe(headline.multiple === "priceEarnings" ? "Peer P/E" : "Peer EV / EBITDA");
    }
    const { savedMultiples } = await import("@/data/reference/peerMultiples");
    const { returnOnEquity } = await import("@/components/landing/screenData");
    for (const row of rows.filter((entry) => entry.kind === "operating" && entry.state !== "closed")) {
      const saved = savedMultiples(row.ticker)!.multiples;
      expect([row.priceToBook, row.dividendYield], row.ticker).toEqual([saved.priceToBook ?? null, saved.dividendYield ?? null]);
    }
    // Return on equity: the last twelve months' net income over common equity at the latest balance sheet.
    const loaded = await loadWorkspace("KO");
    if (!loaded.ok) throw new Error(loaded.failure.message);
    const { company } = loaded.data;
    const income = company.ltm.incomeStatement!.netIncome!.value;
    const sheet = company.ltm.balanceSheet ?? company.annual.balanceSheets.at(-1)!;
    const equity = sheet.totalStockholdersEquity!.value - (sheet.preferredStock?.value ?? 0);
    expect(returnOnEquity(company)).toBeCloseTo(income / equity, 10);
    expect(rows.find((row) => row.ticker === "KO")?.returnOnEquity).toBeCloseTo(income / equity, 4);
  }, ALL_COMPANIES);

  it("makes no network request, whatever the deployment's keys", async () => {
    vi.resetModules();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in this test"));
    vi.stubEnv("DATA_MODE", "");
    vi.stubEnv("FMP_API_KEY", "test-key-not-real");
    vi.stubEnv("SEC_CONTACT_EMAIL", "test@example.com");
    try {
      const { screenRows } = await import("@/components/landing/screenData");
      const rows = await screenRows();
      expect(rows.length).toBe(500);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      fetchSpy.mockRestore();
    }
  }, ALL_COMPANIES);

  it("has the flag file the page draws", async () => {
    // Compared by name, not by asking the disk: a Mac's disk finds US.svg as us.svg, the server's does not.
    const { readdirSync } = await import("node:fs");
    expect(new Set(readdirSync("public/flags")).has("us.svg")).toBe(true);
  });
});

describe("company logos", () => {
  it("serves each saved logo from the site itself, and none for a ticker without one", async () => {
    const { logoUrl } = await import("@/components/ui/CompanyLogo");
    const { readdirSync } = await import("node:fs");
    const saved = (await import("@/data/reference/logos.json")).default.tickers;
    // Every listed ticker has its file, compared by name as the server's disk is case-sensitive.
    const files = new Set(readdirSync("public/logos"));
    expect(saved.filter((ticker) => !files.has(`${ticker}.webp`))).toEqual([]);
    expect(saved.length).toBeGreaterThan(400);
    expect(logoUrl("AAPL")).toBe("/logos/AAPL.webp");
    expect(logoUrl("aapl")).toBe(logoUrl("AAPL"));
    // Not a saved ticker, or not a ticker at all: no address, so the tile shows its initial.
    expect(logoUrl("ZZZZ")).toBeNull();
    expect(logoUrl("../x?y")).toBeNull();
  });
});
