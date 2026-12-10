import { describe, expect, it, vi } from "vitest";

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
      if (row.state === "lens") expect(row.dcf).toBeNull();
      if (row.dcf !== null) expect(row.gap).toBeCloseTo(row.dcf / row.price! - 1, 3);
    }
    // Valued once per process.
    expect(await screenRows()).toBe(rows);
  }, ALL_COMPANIES);

  it("gives each company the DCF its own page opens on", async () => {
    process.env.DATA_MODE = "demo";
    const { screenRows } = await import("@/components/landing/screenData");
    const { loadWorkspace } = await import("@/workspace/load");
    const { evaluate } = await import("@/workspace/model");
    const { adjustedFinancials } = await import("@/workspace/adjustments");
    const { toHistoricalFinancials } = await import("@/data/model");
    const rows = await screenRows();
    for (const ticker of ["NVDA", "NKE", "KO"]) {
      const loaded = await loadWorkspace(ticker);
      if (!loaded.ok) throw new Error(loaded.failure.message);
      const { company, quote, defaults } = loaded.data;
      const base = evaluate(adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments), quote, defaults).dcf.base.impliedSharePrice;
      expect(rows.find((row) => row.ticker === ticker)?.dcf, ticker).toBeCloseTo(base, 2);
    }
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
  it("asks Logo.dev for a ticker's logo with the publishable key, and asks nothing without one", async () => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_LOGO_DEV_TOKEN", "");
    const off = await import("@/components/ui/CompanyLogo");
    expect(off.LOGOS_ON).toBe(false);
    expect(off.logoUrl("AAPL")).toBeNull();

    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_LOGO_DEV_TOKEN", "pk_test_not_real");
    try {
      const { logoUrl } = await import("@/components/ui/CompanyLogo");
      const url = new URL(logoUrl("brk-b")!);
      expect(url.origin).toBe("https://img.logo.dev");
      expect(url.pathname).toBe("/ticker/BRK-B");
      expect(url.searchParams.get("token")).toBe("pk_test_not_real");
      // An error where there is no logo, so the tile shows its own initial.
      expect(url.searchParams.get("fallback")).toBe("404");
      expect(logoUrl("AAPL")).toBe(logoUrl("aapl"));
      // Nothing that is not a ticker reaches the address.
      expect(logoUrl("../x?y")).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
