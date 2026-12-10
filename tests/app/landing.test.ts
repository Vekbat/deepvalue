import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("the landing page's featured data", () => {
  it("values every featured company on its saved data, with a DCF range around its base case", async () => {
    const { wallCompanies } = await import("@/components/landing/featuredData");
    const { FEATURED } = await import("@/data/universe/directory");
    const wall = await wallCompanies();
    expect(wall.map((row) => row.ticker)).toEqual(FEATURED.map((entry) => entry.ticker));
    for (const row of wall) {
      expect(row.price).toBeGreaterThan(0);
      expect(row.yearLow).toBeLessThanOrEqual(row.yearHigh);
      expect(row.asOf).toMatch(/^\d{4}-\d{2}-\d{2}/);
      if (row.dcf) {
        expect(row.dcf.downside).toBeLessThanOrEqual(row.dcf.base);
        expect(row.dcf.base).toBeLessThanOrEqual(row.dcf.upside);
      }
    }
    // Valued once per process.
    expect(await wallCompanies()).toBe(wall);
  });

  it("makes no network request for the wall, whatever the deployment's keys", async () => {
    vi.resetModules();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("no network in this test"));
    vi.stubEnv("DATA_MODE", "");
    vi.stubEnv("FMP_API_KEY", "test-key-not-real");
    vi.stubEnv("SEC_CONTACT_EMAIL", "test@example.com");
    try {
      const { wallCompanies } = await import("@/components/landing/featuredData");
      const wall = await wallCompanies();
      expect(wall.length).toBe(25);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      fetchSpy.mockRestore();
    }
  });

  it("counts every company once by its home country, and lists the US dollar first among the currencies", async () => {
    const { homeCountries, localCurrencies } = await import("@/components/landing/featuredData");
    const countries = homeCountries();
    expect(countries.reduce((sum, entry) => sum + entry.count, 0)).toBe(500);
    expect(countries[0]).toMatchObject({ code: "us", country: "United States" });
    const currencies = localCurrencies();
    expect(currencies[0]?.currency).toBe("USD");
    expect(new Set(currencies.map((entry) => entry.currency)).size).toBe(currencies.length);
    for (const entry of currencies) expect(entry.value).toBeGreaterThan(0);
  });

  it("has a flag file for every flag the page draws", async () => {
    // Compared by name, not by asking the disk: a Mac's disk finds US.svg as us.svg, the server's does not.
    const { readdirSync } = await import("node:fs");
    const files = new Set(readdirSync("public/flags"));
    const { homeCountries, localCurrencies } = await import("@/components/landing/featuredData");
    for (const code of [...homeCountries().map((entry) => entry.code), ...localCurrencies().map((entry) => entry.flag), "us", "gb"]) {
      expect(files.has(`${code}.svg`), code).toBe(true);
    }
  });

  it("offers only example companies that are featured", async () => {
    const { TEAR_SHEET_COMPANIES } = await import("@/components/landing/companies");
    const { FEATURED } = await import("@/data/universe/directory");
    for (const ticker of TEAR_SHEET_COMPANIES) expect(FEATURED.some((entry) => entry.ticker === ticker)).toBe(true);
  });
});
