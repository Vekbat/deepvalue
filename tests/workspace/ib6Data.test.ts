import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { universeEntry } from "@/data/universe";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate } from "@/workspace/model";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** The IB VP's sixth review, on the saved data of the companies he named. */

const open = async (ticker: string) => {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  return { data, financials, results: evaluate(financials, data.quote, data.defaults) };
};

const M = 1_000_000;

describe("last twelve months on two bases (item 1)", () => {
  it("sends Honeywell, Aptiv, FedEx, S&P Global and IFF to review, each with the business it separated named", async () => {
    const named: Record<string, RegExp> = {
      HON: /^The last twelve months include Aerospace Technologies, spun off on June 29, 2026/,
      APTV: /^The last twelve months include Electrical Distribution Systems, spun off on April 1, 2026/,
      FDX: /^The last twelve months include FedEx Freight, spun off on June 1, 2026/,
      SPGI: /^The last twelve months include Mobility, spun off on July 1, 2026/,
      IFF: /^The last twelve months include Food Ingredients, held for sale/,
    };
    for (const [ticker, reason] of Object.entries(named)) {
      const snapshot = await loadSnapshot(ticker);
      expect(snapshot!.financials.warnings.find((w) => w.code === "ltm-restated-basis")?.message, ticker).toMatch(reason);
      expect(universeEntry(ticker)?.state, ticker).toBe("covered-with-review");
      expect(universeEntry(ticker)?.review, ticker).toMatch(reason);
    }
  });

  it("builds Cummins' twelve months to September 2026 across its change of revenue tag", async () => {
    const ltm = (await loadSnapshot("CMI"))!.financials.ltm.incomeStatement!;
    expect(ltm.date).toBe("2026-09-30");
    // 33,670 (2025, Revenues) + 27,293 − 25,134 (2026 and 2025 nine months, contract revenue).
    expect(ltm.revenue!.value).toBe(35_829 * M);
  });

  it("reads NetApp's twelve months against its total revenue, not a part of it", async () => {
    const company = (await loadSnapshot("NTAP"))!.financials;
    expect(company.ltm.incomeStatement!.revenue!.value).toBe(7_986 * M);
    expect(company.warnings.map((w) => w.code)).not.toContain("ltm-mixes-bases");
  });

  it("puts Becton Dickinson's first quarter of fiscal 2026 on the basis of the half year that restated it", async () => {
    const company = (await loadSnapshot("BDX"))!.financials;
    const q1 = company.quarterly.incomeStatements.find((q) => q.date === "2025-12-31")!;
    expect(q1.revenue!.value).toBe(4_486 * M);
    const four = company.quarterly.incomeStatements.slice(-4).reduce((a, q) => a + q.revenue!.value, 0);
    expect(four).toBe(company.ltm.incomeStatement!.revenue!.value);
  });
});

describe("one-off gains out of EBITDA (item 3)", () => {
  it("takes General Mills' 1,049m yogurt gain out of fiscal 2026", async () => {
    const { financials } = await open("GIS");
    const fy2026 = financials.annual.incomeStatements.find((s) => s.fiscalYear === 2026)!;
    // 3,215m: its restructuring recurs (booked in four of five years), so the 74m median stays in EBITDA.
    expect(fy2026.ebitda! / M).toBeCloseTo(3_215, -1);
  });

  it("takes Ingersoll Rand's and Medtronic's quarter of gains off their twelve months", async () => {
    for (const [ticker, date] of [["IR", "2026-09-30"], ["MDT", "2026-10-30"]] as const) {
      const { data } = await open(ticker);
      expect(data.defaults.ebitdaAdjustments.upsideQuarters?.map((q) => q.date), ticker).toEqual([date]);
      expect(data.defaults.ebitdaAdjustments.other, ticker).toBeLessThan(-300);
    }
  });
});

describe("the rating before amortisation (item 4)", () => {
  it("rates Viatris, Baxter and International Paper no lower than Baa2/BBB, on EBITDA covering interest more than four times", async () => {
    for (const ticker of ["VTRS", "BAX", "IP"]) {
      const { data } = await open(ticker);
      expect(data.defaults.dcf.creditRating, ticker).toMatchObject({ rating: "Baa2/BBB", cappedFrom: expect.any(String) });
      expect(data.defaults.dcf.creditRating?.ebitdaCover, ticker).toBeGreaterThan(4);
    }
    const viatris = await open("VTRS");
    // The cost of equity's floor now sits two points above a BBB's cost of debt, not a B3's: 8.1%, not 12.1%.
    expect(viatris.results.dcf.base.wacc.costOfEquity).toBeLessThan(0.09);
    expect(viatris.results.dcf.base.wacc.wacc).toBeLessThan(0.08);
  });
});

describe("the growth history (item 5)", () => {
  it("leaves S&P Global's IHS Markit year and TKO's WWE years out of first-year growth", async () => {
    const spgi = await open("SPGI");
    expect(spgi.data.notes.join(" ")).toContain("leaving out FY2021 to FY2022, revenue up 35%");
    expect(spgi.data.defaults.shared.revenueGrowth[0]).toBeLessThan(0.12);
    const tko = await open("TKO");
    expect(tko.data.defaults.shared.revenueGrowth[0]).toBeCloseTo(0.05, 9);
  });

  it("measures DuPont's growth from FY2023, the first year its FY2025 10-K restated without Qnity, and no longer reviews it", async () => {
    const { data } = await open("DD");
    expect(data.company.warnings.find((w) => w.code === "history-restated")?.period).toBe("FY2023");
    expect(data.defaults.shared.revenueGrowth[0]).toBeGreaterThan(0);
    expect(universeEntry("DD")?.state).toBe("covered");
  });
});
