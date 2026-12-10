import { describe, expect, it, vi } from "vitest";
import { checkStatementExtraction, type StatementExtraction } from "@/ai/statementExtraction";
import type { ReportText } from "@/data/documents/text";
import { lastClosedSession } from "../../scripts/universe/prices";

vi.mock("server-only", () => ({}));

/** Round eleven's review of the app (GPT): the findings that were real, each held by a test. */

const answer = (values: { fiscalYear: number; value: number }[], quote = "Revenue | 125 | 80"): StatementExtraction => ({
  companyName: "Test",
  ticker: null,
  exchange: null,
  currency: "USD",
  business: "Test",
  sic: null,
  fiscalYears: [
    { fiscalYear: 2025, start: null, end: "2025-12-31" },
    { fiscalYear: 2024, start: null, end: "2024-12-31" },
  ],
  rows: [{ line: "income.revenue", printedLabel: "Revenue", part: 1, quote, scale: "millions", values }],
  notes: "",
});
const report = (header: string): ReportText => ({ format: "Spreadsheet", parts: [{ number: 1, location: "Sheet: Income", text: `In millions\n${header}\nRevenue | 125 | 80\nCost of sales | 60 | 40` }] });

describe("an uploaded figure in another year's column", () => {
  it("is left out, not verified, when the years are swapped against the header", () => {
    const checked = checkStatementExtraction(answer([{ fiscalYear: 2025, value: 80 }, { fiscalYear: 2024, value: 125 }]), report(" | FY2025 | FY2024"));
    expect(checked.rows[0]!.values.map((v) => v.status)).toEqual(["wrong-column", "wrong-column"]);
  });

  it("is verified when the years match the header, whichever way it runs", () => {
    const newestFirst = checkStatementExtraction(answer([{ fiscalYear: 2025, value: 125 }, { fiscalYear: 2024, value: 80 }]), report(" | 2025 | 2024"));
    expect(newestFirst.rows[0]!.values.every((v) => v.status === "verified")).toBe(true);
    const oldestFirst = checkStatementExtraction(answer([{ fiscalYear: 2024, value: 125 }, { fiscalYear: 2025, value: 80 }]), report(" | 2024 | 2025"));
    expect(oldestFirst.rows[0]!.values.every((v) => v.status === "verified")).toBe(true);
  });
});

describe("the memo allowance", () => {
  it("is charged once for a memo, not again when the same memo is served from memory or in flight", async () => {
    vi.resetModules();
    let calls = 0;
    vi.doMock("@/ai/client", async (original) => ({
      ...(await original<typeof import("@/ai/client")>()),
      modelInUse: () => "test-model",
      askStructured: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { ok: true, value: { headline: "x", sections: [] }, model: "test-model", usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0 } };
      },
    }));
    vi.doMock("@/ai/memo", async (original) => ({ ...(await original<typeof import("@/ai/memo")>()), checkMemo: () => ({ figures: 0, verified: 0, problems: [] }) }));
    const { writeMemo } = await import("@/ai/writeMemo");
    const request = { company: "Apple", ticker: "AAPL", asOf: "2026-12-08", facts: [1, 2, 3].map((n) => ({ label: `f${n}`, value: `${n}` })) };
    let charges = 0;
    const charge = () => {
      charges += 1;
      return { ok: true as const };
    };
    const [a, b] = await Promise.all([writeMemo(request, charge), writeMemo(request, charge)]);
    const c = await writeMemo(request, charge);
    expect([a.ok, b.ok, c.ok]).toEqual([true, true, true]);
    expect(calls).toBe(1);
    expect(charges).toBe(1);
    vi.doUnmock("@/ai/client");
    vi.doUnmock("@/ai/memo");
  });

  it("refuses a date that is not on the calendar before anything else", async () => {
    const { MemoRequestSchema } = await import("@/ai/memo");
    const facts = [1, 2, 3].map((n) => ({ label: `f${n}`, value: `${n}` }));
    expect(MemoRequestSchema.safeParse({ company: "A", ticker: "A", asOf: "2026-13-01", facts }).success).toBe(false);
    expect(MemoRequestSchema.safeParse({ company: "A", ticker: "A", asOf: "2026-02-30", facts }).success).toBe(false);
    expect(MemoRequestSchema.safeParse({ company: "A", ticker: "A", asOf: "2026-02-28", facts }).success).toBe(true);
  });
});

describe("request bodies", () => {
  it("are refused past the limit as they stream, with no length stated", async () => {
    const { readBody } = await import("@/app/api/bodyLimit");
    const big = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i += 1) controller.enqueue(new Uint8Array(1024));
        controller.close();
      },
    });
    const refused = await readBody(new Request("http://localhost/x", { method: "POST", body: big, duplex: "half" } as RequestInit), 4096);
    expect(refused instanceof Response && refused.status).toBe(413);
    const fine = await readBody(new Request("http://localhost/x", { method: "POST", body: "hello" }), 4096);
    expect(fine instanceof Uint8Array && fine.byteLength).toBe(5);
  });
});

describe("the first page", () => {
  it("draws from the saved data alone, with no address to read", async () => {
    vi.resetModules();
    process.env.DATA_MODE = "demo";
    const { default: Home } = await import("@/app/page");
    // It takes no search parameters, so it is drawn once when the site is built; a view in the address is read in the browser.
    expect(Home.length).toBe(0);
    await expect(Home()).resolves.toBeTruthy();
    // It values every saved company: a few seconds here, more on a shared CI runner.
  }, 60_000);
});

describe("the price refresh's close", () => {
  it("never takes today's bar before the session has settled", () => {
    const days = ["2026-12-07", "2026-12-08", "2026-12-09"];
    expect(lastClosedSession(days, new Date("2026-12-09T15:00:00Z"))).toBe("2026-12-08"); // 10 am in New York
    expect(lastClosedSession(days, new Date("2026-12-09T22:00:00Z"))).toBe("2026-12-09"); // 5 pm
    expect(lastClosedSession(days, new Date("2026-12-10T15:00:00Z"))).toBe("2026-12-09");
    expect(lastClosedSession([], new Date())).toBeNull();
  });
});

describe("a live price source that fails for a moment", () => {
  it("gives the saved price, labelled, rather than none", async () => {
    vi.resetModules();
    vi.doMock("@/data/providers/fmp", () => ({
      FmpMarketDataProvider: class {
        name = "FMP";
        async getQuote(): Promise<never> {
          throw new Error("503");
        }
      },
    }));
    const { resolveDataSources } = await import("@/data/sources");
    const sources = resolveDataSources({ FMP_API_KEY: "test-not-a-key" });
    const quote = await sources.market.getQuote("AAPL");
    expect(quote?.price).toBeGreaterThan(0);
    expect(quote?.source).toContain("live price unavailable");
    vi.doUnmock("@/data/providers/fmp");
  });
});

describe("the year-column check, round twelve", () => {
  const one = (text: string, quote: string, values: { fiscalYear: number; value: number }[], years = [2025, 2024]) =>
    checkStatementExtraction(
      {
        ...answer(values),
        fiscalYears: years.map((fiscalYear) => ({ fiscalYear, start: null, end: `${fiscalYear}-12-31` })),
        rows: [{ line: "income.revenue", printedLabel: "Row", part: 1, quote, scale: "millions", values }],
      },
      { format: "PDF", parts: [{ number: 1, location: "Page 1", text }] },
    ).rows[0]!.values.map((v) => v.status);

  it("keeps a correct row beneath a label that names two years, or a row whose figures look like years", () => {
    const text = "Consolidated Statements of Income\n2025   2024\nRevenue   10,000   9,000\nRestructuring (2024 and 2025 plan)   100   50\nOperating income   3,900   3,450";
    expect(one(text, "Operating income   3,900   3,450", [{ fiscalYear: 2025, value: 3900 }, { fiscalYear: 2024, value: 3450 }])).toEqual(["verified", "verified"]);
    const years = "Consolidated Statements of Income\n2025   2024\nRevenue   8500   7900\nSG&A   2024   2025\nOperating income   1800   1500";
    expect(one(years, "Operating income   1800   1500", [{ fiscalYear: 2025, value: 1800 }, { fiscalYear: 2024, value: 1500 }])).toEqual(["verified", "verified"]);
  });

  it("catches swapped years under FY25 headers, split headers, dated headers and passages over two lines", () => {
    const swapped = [{ fiscalYear: 2025, value: 80 }, { fiscalYear: 2024, value: 125 }];
    expect(one("FY25   FY24\nRevenue   125   80", "Revenue   125   80", swapped)).toEqual(["wrong-column", "wrong-column"]);
    expect(one("2025\n2024\nRevenue   125   80", "Revenue   125   80", swapped)).toEqual(["wrong-column", "wrong-column"]);
    expect(one("December 31, 2025   December 31, 2024\nRevenue   125   80", "Revenue   125   80", swapped)).toEqual(["wrong-column", "wrong-column"]);
    expect(one("2025   2024\nTotal operating revenues\n125   80", "Total operating revenues\n125   80", swapped)).toEqual(["wrong-column", "wrong-column"]);
  });

  it("catches swaps beside a notes column, repeated figures and opposite signs", () => {
    expect(one("Note   2025   2024\nIncome tax   12   12   15", "Income tax   12   12   15", [{ fiscalYear: 2025, value: 15 }, { fiscalYear: 2024, value: 12 }])).toEqual(["wrong-column", "wrong-column"]);
    expect(
      one("2025   2024   2023\nRevenue   100   100   80", "Revenue   100   100   80", [{ fiscalYear: 2025, value: 80 }, { fiscalYear: 2024, value: 100 }, { fiscalYear: 2023, value: 100 }], [2025, 2024, 2023]),
    ).toEqual(["wrong-column", "verified", "wrong-column"]);
    expect(one("2025   2024\nOperating income   (100)   100", "Operating income   (100)   100", [{ fiscalYear: 2025, value: 100 }, { fiscalYear: 2024, value: -100 }])).toEqual(["wrong-column", "wrong-column"]);
  });
});
