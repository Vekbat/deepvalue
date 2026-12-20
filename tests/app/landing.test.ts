import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** Valuing every saved company takes a few seconds here and more on a shared CI runner. */
const ALL_COMPANIES = 60_000;

describe("the first page's table of companies", () => {
  it("lists every company in the index once, with figures for each one that opens", async () => {
    const { screenRows } = await import("@/components/landing/screenData");
    const { filingHold, withheldCarry, PRICED } = await import("@/data/universe/filingHolds");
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
      if (withheldCarry(filingHold(row.ticker))) {
        for (const field of PRICED) if (field in row) expect(Reflect.get(row, field), field).toBeNull();
      } else {
        expect(row.price).toBeGreaterThan(0);
        expect(row.marketCap).toBeGreaterThan(0);
      }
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

  it("gives each operating company the valuation its own page opens on, and the saved P/B and yield", async () => {
    process.env.DATA_MODE = "demo";
    const { modelRows, screenRows } = await import("@/components/landing/screenData");
    const { carriedRow, publishedSnapshot } = await import("@/data/universe/carried");
    const { filingHold, publishedRow, withheldCarry } = await import("@/data/universe/filingHolds");
    const { loadWorkspace } = await import("@/workspace/load");
    const { evaluate } = await import("@/workspace/model");
    const { adjustedFinancials } = await import("@/workspace/adjustments");
    const { toHistoricalFinancials } = await import("@/data/model");
    const rows = await screenRows();
    const models = await modelRows();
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
      // The model row, before any filing hold: a weekly release may withhold any of these issuers
      // (src/data/universe/pending-filings.json), and the model is still checked when it does.
      const model = models.find((entry) => entry.ticker === ticker)!;
      if (headline.value === null || headline.value <= 0) expect([model.value, model.gap], ticker).toEqual([null, null]);
      else expect(model.value, ticker).toBeCloseTo(headline.value, 2);
      if (headline.lead === "comps") expect(model.method, ticker).toBe(headline.multiple === "priceEarnings" ? "Peer P/E" : "Peer EV / EBITDA");
      // A carry publishes its prior row. An ordinary hold masks the model.
      const hold = filingHold(ticker);
      const row = rows.find((entry) => entry.ticker === ticker)!;
      const carried = await carriedRow<typeof row>(hold);
      expect(row, ticker).toEqual(carried ?? publishedRow(model, hold));
      if (hold && !carried) expect([row.state, row.value, row.method, row.gap], ticker).toEqual(["review", null, null, null]);
    }
    const { peerMultiples } = await import("@/data/reference/peerMultiples");
    const { returnOnEquity } = await import("@/components/landing/screenData");
    for (const row of rows.filter((entry) => entry.kind === "operating" && entry.state !== "closed")) {
      // A carried issuer's row is its last good release's (src/data/universe/carried.ts), so its figures are the
      // ones the peer file lists for it at that release's close (its `carried` entry), not this week's own figures.
      if (withheldCarry(filingHold(row.ticker))) {
        expect([row.priceToBook, row.dividendYield]).toEqual([null, null]);
        continue;
      }
      const saved = peerMultiples(row.ticker)!.multiples;
      // The generator rounds its companion figures for the saved file. Screens retain raw values.
      const book = row.priceToBook === null ? null : Math.round(row.priceToBook * 100) / 100;
      const yieldRate = row.dividendYield === null ? null : Math.round(row.dividendYield * 10000) / 10000;
      expect([book, yieldRate], row.ticker).toEqual([saved.priceToBook ?? null, saved.dividendYield ?? null]);
    }
    // Return on equity: the last twelve months' net income over common equity at the latest balance sheet.
    const { financials: company } = await publishedSnapshot("KO");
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
