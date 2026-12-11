import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate } from "@/workspace/model";
import { STRUCTURAL_TAX_RANGE, TAX_RATE_CEILING, effectiveTaxRate } from "@/engines/shared/defaults";
import type { HistoricalFinancials } from "@/engines/shared/financials";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** The IB VP's five improvements after the eighth review's pass, on the saved data of the companies he named. */

const open = async (ticker: string) => {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  return { data, financials, results: evaluate(financials, data.quote, data.defaults) };
};
const notes = (data: { fieldNotes: { field: string; message: string }[] }, field: string): string =>
  data.fieldNotes.filter((n) => n.field === field).map((n) => n.message).join(" ");

describe("year one's EBITDA against the last twelve months (item 1)", () => {
  it("explains Mosaic's, Solventum's and Incyte's step from the twelve months to year one", async () => {
    for (const ticker of ["MOS", "SOLV", "INCY"]) {
      const { data } = await open(ticker);
      expect(notes(data, "margins"), ticker).toMatch(/Year one's EBITDA of about [\d,]+ million \(a [\d.]+% margin\) is \d\.\d times the last twelve months'/);
    }
  });

  it("calls Mosaic's twelve months the bottom of the price cycle or a charge, and starts Gilead's year one at them", async () => {
    expect(notes((await open("MOS")).data, "margins")).toContain("the bottom of the price cycle");
    // Gilead's acquired in-process R&D is added back to EBITDA (NOT_EBITDA), so its twelve months are no longer a trough.
    const gilead = notes((await open("GILD")).data, "margins");
    expect(gilead).toContain("Margins start at the last twelve months'");
    expect(gilead).not.toContain("Year one's EBITDA");
  });

  it("says nothing where year one starts at the twelve months' margin", async () => {
    const { data } = await open("KLAC");
    expect(notes(data, "margins")).not.toContain("Year one's EBITDA");
  });
});

describe("structurally high tax at a commodity producer (item 2)", () => {
  const withRates = (rates: number[]): HistoricalFinancials =>
    ({
      annual: {
        incomeStatements: rates.map((rate, i) => ({ fiscalYear: 2021 + i, date: `${2021 + i}-12-31`, revenue: 1000, incomeBeforeTax: 100, incomeTaxExpense: rate * 100 })),
      },
    }) as unknown as HistoricalFinancials;

  it("holds 31% and 41% at the 35% ceiling for a commodity producer, and falls back to 25% elsewhere", () => {
    expect(effectiveTaxRate(withRates([0.31, 0.41]), { structural: true })).toMatchObject({ rate: TAX_RATE_CEILING, structural: { years: [{ fiscalYear: 2021 }, { fiscalYear: 2022 }] } });
    expect(effectiveTaxRate(withRates([0.31, 0.41])).rate).toBe(0.25);
  });

  it("does not hold a year outside 30% to 45% at the ceiling", () => {
    expect(effectiveTaxRate(withRates([0.31, 0.59]), { structural: true }).structural).toBeUndefined();
    expect(STRUCTURAL_TAX_RANGE).toEqual({ low: 0.3, high: 0.45 });
  });

  it("taxes Newmont at 35% with a note that does not blame one-off charges, and leaves Gen Digital at 25%", async () => {
    const newmont = await open("NEM");
    expect(newmont.data.defaults.shared.taxRate).toBe(0.35);
    expect(notes(newmont.data, "taxRate")).toContain("every one of those years was between 30% and 45%");
    expect(notes(newmont.data, "taxRate")).not.toContain("one-off items have distorted");
    expect((await open("GEN")).data.defaults.shared.taxRate).toBe(0.25);
  });
});

describe("Solventum's rating on the forecast's year one (item 3)", () => {
  it("holds Solventum at Ba1/BB+ on year one's cover alone, and says why on the cost of debt", async () => {
    const { data, results } = await open("SOLV");
    const rating = data.defaults.dcf.creditRating!;
    // Round 10: one floor held on a forecast (cover, not leverage) earns a notch below investment grade, not Baa2.
    expect(rating).toMatchObject({ rating: "Ba1/BB+", cappedFrom: "B1/B+", yearOne: { applied: true, floorsHeld: 1 } });
    expect(rating.yearOne!.leverage).toBeGreaterThan(2.5);
    expect(rating.yearOne!.ebitdaCover).toBeGreaterThan(4);
    expect(rating.yearOne!.ebitda / rating.yearOne!.ltmEbitda).toBeGreaterThan(1.5);
    expect(data.defaults.dcf.preTaxCostOfDebt).toBeLessThan(0.07);
    expect(results.dcf.base.impliedSharePrice / data.quote!.price).toBeGreaterThan(1);
    expect(results.dcf.base.impliedSharePrice / data.quote!.price).toBeLessThan(1.5);
  });

  it("leaves a rating its cover already earns alone", async () => {
    const { data } = await open("DD");
    expect(data.defaults.dcf.creditRating?.yearOne).toBeUndefined();
  });
});

describe("chipmakers at the trough of the cycle (item 4)", () => {
  it("notes Microchip's revenue a third below its FY2023 peak, and that the default does not assume a recovery", async () => {
    const { data } = await open("MCHP");
    expect(notes(data, "revenueGrowth")).toMatch(/is 3\d% below FY2023's 8,439 million: a chip business in the down-leg of its cycle/);
    expect(notes(data, "revenueGrowth")).toContain("the default does not assume a recovery");
  });

  it("says nothing for chip businesses whose revenue is near its peak", async () => {
    for (const ticker of ["ADI", "AMAT", "KLAC"]) {
      expect(notes((await open(ticker)).data, "revenueGrowth"), ticker).not.toContain("down-leg of its cycle");
    }
  });
});

describe("GE's margins on the restated years only (item 5)", () => {
  it("leaves FY2021 out of GE Aerospace's margins (FY2022 is restated by the FY2024 10-K) and starts year one at the twelve months'", async () => {
    const { data, results } = await open("GE");
    expect(notes(data, "margins")).toContain("Margins use FY2022 to FY2025, leaving out FY2021");
    expect(notes(data, "margins")).not.toContain("cyclical peak");
    const yearOne = results.dcf.base.projectedFinancials[0]!.ebitda;
    expect(yearOne).toBeGreaterThan(results.dcfHistoricals.ltmEbitda!);
  });
});
