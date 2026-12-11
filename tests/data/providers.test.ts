import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filingUrl } from "@/data/model";
import { EdgarClient } from "@/data/providers/edgar/client";
import { EdgarProvider, factsOfFiling, instanceAsCompanyFacts, latestFiledPeriod } from "@/data/providers/edgar/provider";
import { FmpMarketDataProvider } from "@/data/providers/fmp";
import { CompanyNotFoundError, ProviderUnavailableError } from "@/data/providers/types";
import {
  EQUITY_RISK_PREMIUM,
  INDUSTRY_BETAS,
  RISK_FREE_RATE_SNAPSHOT,
  industryBetaForSic,
  parseTenYearYield,
  riskFreeRate,
} from "@/data/reference";

vi.mock("server-only", () => ({}));
import { resolveDataSources } from "@/data/sources";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers });

describe("EDGAR client", () => {
  let cacheDir: string;
  let clock: number;
  let sleeps: number[];
  let calls: { url: string; headers: Record<string, string>; at: number }[];

  const client = (responses: (() => Response | Promise<Response>)[], options: { maxAttempts?: number } = {}) => {
    let i = 0;
    return new EdgarClient({
      contactEmail: "someone@example.com",
      cacheDir,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
      fetchImpl: (async (url: string, init?: RequestInit) => {
        calls.push({ url, headers: init?.headers as Record<string, string>, at: clock });
        const next = responses[Math.min(i, responses.length - 1)]!;
        i += 1;
        return next();
      }) as typeof fetch,
      ...options,
    });
  };

  beforeEach(async () => {
    cacheDir = await mkdtemp(join(tmpdir(), "edgar-test-"));
    clock = 1_000_000;
    sleeps = [];
    calls = [];
  });
  afterEach(async () => {
    await rm(cacheDir, { recursive: true, force: true });
  });

  it("refuses to start without a contact address", () => {
    expect(() => new EdgarClient({ contactEmail: "" })).toThrow(/SEC_CONTACT_EMAIL/);
    expect(() => new EdgarClient({ contactEmail: "not-an-email" })).toThrow(/SEC_CONTACT_EMAIL/);
  });

  it("names the contact address on every request", async () => {
    await client([() => json({ ok: true })]).getJson("https://data.sec.gov/a.json", 0);
    expect(calls[0]!.headers["User-Agent"]).toBe("deepvalue someone@example.com");
  });

  it("spaces requests so it stays under ten a second", async () => {
    const edgar = client([() => json({})]);
    await Promise.all(["a", "b", "c", "d"].map((name) => edgar.getJson(`https://data.sec.gov/${name}.json`, 0)));
    expect(calls).toHaveLength(4);
    calls.forEach((call, i) => i > 0 && expect(call.at - calls[i - 1]!.at).toBeGreaterThanOrEqual(125));
  });

  it("serves a repeat request from cache, in memory and from disk", async () => {
    const first = client([() => json({ value: 1 })]);
    expect(await first.getJson("https://data.sec.gov/a.json", 60_000)).toEqual({ value: 1 });
    expect(await first.getJson("https://data.sec.gov/a.json", 60_000)).toEqual({ value: 1 });
    expect(calls).toHaveLength(1);

    // A new client with the same cache folder reads the saved copy.
    const second = client([() => json({ value: 2 })]);
    expect(await second.getJson("https://data.sec.gov/a.json", 60_000)).toEqual({ value: 1 });
    expect(calls).toHaveLength(1);
  });

  it("fetches a filing's header page as text, in the same queue and cache", async () => {
    const edgar = client([() => new Response("FILER: CENTRAL INDEX KEY: 0000092103", { status: 200 })]);
    const url = "https://www.sec.gov/Archives/edgar/data/827052/000082705226000059/0000827052-26-000059-index-headers.html";
    await Promise.all([edgar.getJson("https://data.sec.gov/a.json", 0).catch(() => undefined), edgar.getText(url, 60_000)]);
    expect(await edgar.getText(url, 60_000)).toContain("0000092103");
    expect(calls).toHaveLength(2);
    expect(calls[1]!.at - calls[0]!.at).toBeGreaterThanOrEqual(125);
  });

  it("backs off and retries when the SEC says to slow down", async () => {
    const edgar = client([() => json({}, 429), () => json({}, 403), () => json({ ok: true })]);
    expect(await edgar.getJson("https://data.sec.gov/a.json", 0)).toEqual({ ok: true });
    expect(calls).toHaveLength(3);
    expect(sleeps.filter((ms) => ms >= 1000)).toEqual([1000, 2000]);
  });

  it("waits as long as the SEC asks when it sends Retry-After", async () => {
    const edgar = client([() => json({}, 429, { "retry-after": "7" }), () => json({ ok: true })]);
    await edgar.getJson("https://data.sec.gov/a.json", 0);
    expect(sleeps).toContain(7000);
  });

  it("gives up after its attempts and reports a rate limit as one", async () => {
    const edgar = client([() => json({}, 429)], { maxAttempts: 3 });
    const failure = await edgar.getJson("https://data.sec.gov/a.json", 0).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ProviderUnavailableError);
    expect((failure as ProviderUnavailableError).rateLimited).toBe(true);
    expect((failure as Error).message).toMatch(/limiting requests/);
    expect(calls).toHaveLength(3);
  });

  it("does not retry a missing document", async () => {
    const edgar = client([() => json({}, 404)]);
    await expect(edgar.getJson("https://data.sec.gov/a.json", 0)).rejects.toThrow(/no data/);
    expect(calls).toHaveLength(1);
  });

  it("keeps working after a failed request", async () => {
    const edgar = client([() => json({}, 404), () => json({ ok: true })]);
    await expect(edgar.getJson("https://data.sec.gov/a.json", 0)).rejects.toThrow();
    expect(await edgar.getJson("https://data.sec.gov/b.json", 0)).toEqual({ ok: true });
  });

  it("retries when the network drops", async () => {
    const edgar = client([
      () => {
        throw new TypeError("fetch failed");
      },
      () => json({ ok: true }),
    ]);
    expect(await edgar.getJson("https://data.sec.gov/a.json", 0)).toEqual({ ok: true });
  });
});

describe("EDGAR provider", () => {
  const tickers = {
    "0": { cik_str: 860730, ticker: "HCA", title: "HCA Healthcare, Inc." },
    "1": { cik_str: 21344, ticker: "KO", title: "COCA COLA CO" },
    "2": { cik_str: 1707925, ticker: "KOF", title: "COCA COLA FEMSA" },
  };
  const provider = () =>
    new EdgarProvider({
      getJson: async (url: string) => {
        if (url.includes("company_tickers")) return tickers;
        throw new Error(`unexpected request ${url}`);
      },
    } as unknown as EdgarClient);

  it("ranks an exact ticker first, then ticker prefixes, then names", async () => {
    expect((await provider().search("ko")).map((r) => r.ticker)).toEqual(["KO", "KOF"]);
    expect((await provider().search("coca")).map((r) => r.ticker)).toEqual(["KO", "KOF"]);
    expect((await provider().search("hca"))[0]).toEqual({ ticker: "HCA", name: "HCA Healthcare", cik: "0000860730" });
    // Names are shown as people write them, not as the SEC registers them.
    expect((await provider().search("kof"))[0]!.name).toBe("Coca Cola Femsa");
  });

  it("says so when a ticker does not exist", async () => {
    await expect(provider().getFinancials("ZZZZ")).rejects.toBeInstanceOf(CompanyNotFoundError);
  });
});

describe("price provider", () => {
  const provider = (response: () => Response) => {
    const urls: string[] = [];
    const fmp = new FmpMarketDataProvider(
      "test-key",
      (async (url: string) => {
        urls.push(url);
        return response();
      }) as typeof fetch,
      () => new Date("2026-12-07T12:00:00Z"),
    );
    return { fmp, urls };
  };

  it("reads price, market value and the 52-week range", async () => {
    const { fmp, urls } = provider(() =>
      json([{ symbol: "HCA", price: 430.5, marketCap: 1.05e11, yearHigh: 460, yearLow: 290, timestamp: 1_796_500_000 }]),
    );
    expect(await fmp.getQuote("hca")).toEqual({
      ticker: "HCA",
      price: 430.5,
      marketCap: 1.05e11,
      yearHigh: 460,
      yearLow: 290,
      asOf: new Date(1_796_500_000_000).toISOString().slice(0, 10),
      source: "Financial Modeling Prep",
    });
    expect(urls[0]).toContain("symbol=HCA");
  });

  it("returns nothing, not a zero price, for an unknown ticker", async () => {
    expect(await provider(() => json([])).fmp.getQuote("ZZZZ")).toBeNull();
    expect(await provider(() => json([{ symbol: "X", price: 0 }])).fmp.getQuote("X")).toBeNull();
  });

  it("returns nothing for a ticker the plan does not cover", async () => {
    expect(await provider(() => json({}, 402)).fmp.getQuote("TSM")).toBeNull();
  });

  it("explains a daily limit and a rejected key", async () => {
    await expect(provider(() => json({}, 429)).fmp.getQuote("HCA")).rejects.toThrow(/daily request limit/);
    await expect(provider(() => json({}, 401)).fmp.getQuote("HCA")).rejects.toThrow(/rejected the key/);
  });

  it("will not be created without a key", () => {
    expect(() => new FmpMarketDataProvider("  ")).toThrow(/FMP_API_KEY/);
  });
});

describe("choosing data sources", () => {
  it("uses saved data when nothing is configured", () => {
    const sources = resolveDataSources({});
    expect(sources).toMatchObject({ demoFinancials: true, demoPrices: true });
    expect(sources.financials.name).toBe("Saved demo data");
    expect(sources.market.name).toBe("Saved demo data");
  });

  it("goes to the SEC for statements once a contact address is set", () => {
    const sources = resolveDataSources({ SEC_CONTACT_EMAIL: "someone@example.com" });
    expect(sources.financials.name).toBe("SEC EDGAR");
    expect(sources).toMatchObject({ demoFinancials: false, demoPrices: true });
  });

  it("uses live prices once a price key is set", () => {
    const sources = resolveDataSources({ FMP_API_KEY: "test-key" });
    expect(sources.market.name).toBe("Financial Modeling Prep");
    expect(sources).toMatchObject({ demoFinancials: true, demoPrices: false });
  });

  it("treats blank values as not set", () => {
    expect(resolveDataSources({ SEC_CONTACT_EMAIL: "  ", FMP_API_KEY: "" })).toMatchObject({
      demoFinancials: true,
      demoPrices: true,
    });
  });

  it("can be forced onto saved data", () => {
    const sources = resolveDataSources({ DATA_MODE: "demo", SEC_CONTACT_EMAIL: "someone@example.com", FMP_API_KEY: "k" });
    expect(sources).toMatchObject({ demoFinancials: true, demoPrices: true });
  });
});

describe("reference data", () => {
  const csv = [
    'Date,"1 Mo","2 Mo","10 Yr","30 Yr"',
    "12/04/2026,4.28,4.34,5.01,5.37",
    "12/07/2026,4.28,4.36,5.03,5.37",
    "12/03/2026,4.30,4.35,4.98,5.36",
  ].join("\n");

  it("reads the latest ten-year yield from the Treasury file, whatever the row order", () => {
    expect(parseTenYearYield(csv)).toMatchObject({ value: 0.0503, asOf: "2026-12-07" });
  });

  it("rejects a file that is not the yield curve", () => {
    expect(() => parseTenYearYield("a,b\n1,2")).toThrow(/expected format/);
  });

  it("returns the live yield when the Treasury answers", async () => {
    const rate = await riskFreeRate((async () => new Response(csv)) as typeof fetch, new Date("2026-12-07"));
    expect(rate).toMatchObject({ value: 0.0503, live: true });
  });

  it("falls back to the dated snapshot when the Treasury cannot be reached", async () => {
    const rate = await riskFreeRate((async () => new Response("", { status: 503 })) as typeof fetch);
    expect(rate).toEqual({ ...RISK_FREE_RATE_SNAPSHOT, live: false });
  });

  it("carries a date and a source on every figure", () => {
    for (const reference of [RISK_FREE_RATE_SNAPSHOT, EQUITY_RISK_PREMIUM]) {
      expect(reference.value).toBeGreaterThan(0.01);
      expect(reference.value).toBeLessThan(0.15);
      expect(reference.asOf.length).toBeGreaterThan(3);
      expect(reference.url).toMatch(/^https:\/\//);
    }
    expect(INDUSTRY_BETAS.asOf).toBe("January 2026");
    expect(INDUSTRY_BETAS.source).toContain("Damodaran");
    expect(INDUSTRY_BETAS.industries.length).toBeGreaterThan(90);
  });

  it("finds an industry beta from the SEC industry code", () => {
    expect(industryBetaForSic("8062")).toMatchObject({ matched: true, beta: { industry: "Hospitals/Healthcare Facilities" } });
    expect(industryBetaForSic("3674").beta.industry).toBe("Semiconductor");
    // No exact entry: falls back to the two-digit group.
    expect(industryBetaForSic("2000").beta.industry).toBe("Food Processing");
  });

  it("falls back to the whole market, and says so, for a code it does not know", () => {
    expect(industryBetaForSic("9999")).toMatchObject({ matched: false, beta: { industry: "Total Market (without financials)" } });
    expect(industryBetaForSic(null).matched).toBe(false);
  });

  it("maps every industry it names to a row in the table", () => {
    for (const sic of ["2080", "2834", "3571", "4011", "5211", "5331", "5812", "6324", "7370", "7372", "7990", "13", "49", "87"]) {
      expect(industryBetaForSic(sic).matched, sic).toBe(true);
    }
  });
});

describe("filing links", () => {
  it("point at the filing's folder on sec.gov", () => {
    expect(filingUrl("0000860730", "0001193125-26-044769")).toBe(
      "https://www.sec.gov/Archives/edgar/data/860730/000119312526044769/",
    );
  });
});

describe("filings the SEC lists under a co-registrant", () => {
  const row = (accn: string, val: number, start = "2026-04-01", end = "2026-06-30") => ({ start, end, val, accn, form: "10-Q", filed: "2026-07-30" });
  const facts = (tags: Record<string, { unit?: string; rows: ReturnType<typeof row>[] }>, dei = false) => ({
    facts: {
      "us-gaap": Object.fromEntries(Object.entries(tags).map(([tag, { unit, rows }]) => [tag, { units: { [unit ?? "USD"]: rows } }])),
      ...(dei ? { dei: { EntityCommonStockSharesOutstanding: { units: { shares: [{ end: "2026-07-20", val: 1, accn: "A", form: "10-Q", filed: "2026-07-30" }] } } } } : {}),
    },
  });
  // The parent's own facts: last year's second quarter, as its own 10-Q stated it.
  const own = facts({ Revenues: { rows: [row("OWN", 4_103_400_000, "2025-04-01", "2025-06-30")] } });

  it("takes only that filing's statement facts when they are the parent's: EPS present, figures agree", () => {
    const coFiler = facts(
      {
        Revenues: { rows: [row("A", 4_357_000_000), row("A", 4_103_000_000, "2025-04-01", "2025-06-30"), row("SUB", 9)] },
        EarningsPerShareDiluted: { unit: "USD/shares", rows: [row("A", 1.38)] },
      },
      true,
    );
    // 4,103 to the million agrees with 4,103.4 within rounding.
    const found = factsOfFiling("A", coFiler, own)!;
    expect(found).toMatchObject({ compared: 1, agreed: 1 });
    expect(found.facts.facts["us-gaap"]!.Revenues!.units!.USD!.map((r) => r.val)).toEqual([4_357_000_000, 4_103_000_000]);
    expect(found.facts.facts.dei).toBeUndefined();
  });

  it("refuses a subsidiary's own figures: no EPS, or figures that disagree", () => {
    const noEps = facts({ Revenues: { rows: [row("A", 4_357_000_000), row("A", 4_103_000_000, "2025-04-01", "2025-06-30")] } });
    expect(factsOfFiling("A", noEps, own)).toBeNull();
    const disagree = facts({
      Revenues: { rows: [row("A", 3_000_000_000), row("A", 2_900_000_000, "2025-04-01", "2025-06-30")] },
      EarningsPerShareDiluted: { unit: "USD/shares", rows: [row("A", 1.38)] },
    });
    expect(factsOfFiling("A", disagree, own)).toBeNull();
  });

  it("counts EPS from continuing operations as the parent's EPS (Kimco, Regency)", () => {
    const coFiler = facts({
      Revenues: { rows: [row("A", 4_357_000_000), row("A", 4_103_000_000, "2025-04-01", "2025-06-30")] },
      IncomeLossFromContinuingOperationsPerDilutedShare: { unit: "USD/shares", rows: [row("A", 0.41)] },
    });
    expect(factsOfFiling("A", coFiler, own)).toMatchObject({ compared: 1, agreed: 1 });
  });

  it("turns a filing's instance into company facts: plain us-gaap, dei and srt figures, one per period, conflicts dropped", () => {
    const fact = (concept: string, value: number | null, unit: string | null, end: string, start?: string, dimensions: Record<string, string> = {}) => ({
      concept, value, unit, end, ...(start ? { start } : {}), decimals: "-6", dimensions,
    });
    const read = {
      cik: "1", accession: "A", form: "10-Q", filed: "2026-11-05",
      facts: [
        fact("us-gaap:Revenues", 10, "USD", "2026-09-30", "2026-07-01"),
        fact("us-gaap:Revenues", 10, "USD", "2026-09-30", "2026-07-01"),
        fact("us-gaap:Revenues", 4, "USD", "2026-09-30", "2026-07-01", { "srt:SegmentsAxis": "x:A" }),
        fact("us-gaap:Assets", 5, "USD", "2026-09-30"),
        fact("us-gaap:Assets", 6, "USD", "2026-09-30"),
        fact("dei:EntityCommonStockSharesOutstanding", 7, "shares", "2026-10-31"),
        // Citigroup states total assets in millions on the balance sheet and in billions in a summary table.
        { ...fact("us-gaap:Liabilities", 2_941_271_000_000, "USD", "2026-09-30"), decimals: "-6" },
        { ...fact("us-gaap:Liabilities", 2_941_000_000_000, "USD", "2026-09-30"), decimals: "-9" },
        { ...fact("us-gaap:LiabilitiesCurrent", 2_941_271_000_000, "USD", "2026-09-30"), decimals: "-6" },
        { ...fact("us-gaap:LiabilitiesCurrent", 2_942_000_000_000, "USD", "2026-09-30"), decimals: "-9" },
        fact("c:Own", 8, "USD", "2026-09-30"),
      ],
    };
    const out = instanceAsCompanyFacts(read as Parameters<typeof instanceAsCompanyFacts>[0]);
    expect(out.facts["us-gaap"]!.Revenues!.units!.USD!.map((r) => r.val)).toEqual([10]);
    expect(out.facts["us-gaap"]!.Assets).toBeUndefined();
    expect(out.facts.dei!.EntityCommonStockSharesOutstanding!.units!.shares![0]!.val).toBe(7);
    expect(out.facts.c).toBeUndefined();
    expect(out.facts["us-gaap"]!.Liabilities!.units!.USD![0]!.val).toBe(2_941_271_000_000);
    expect(out.facts["us-gaap"]!.LiabilitiesCurrent).toBeUndefined();
  });

  it("reads the latest period the company filed a 10-K or 10-Q for", () => {
    expect(
      latestFiledPeriod({ filings: { recent: { form: ["8-K", "10-Q", "10-K", "DEF 14A"], reportDate: ["2026-11-01", "2026-09-30", "2025-12-31", "2026-04-01"] } } }),
    ).toBe("2026-09-30");
  });
});
