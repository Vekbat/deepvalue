import { describe, expect, it } from "vitest";
import { adjustedFinancials, defaultEbitdaAdjustments, NOT_EBITDA, RECURRING_CHARGE_RULE, recurringRestructuring } from "@/workspace/adjustments";
import { recurringChargeNotes } from "@/workspace/tables/adjustments";
import { incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";

/** The one-off rule for restructuring: booked in four of the last five years, it recurs. Impairments and acquired R&D are never EBITDA. */

const M = 1_000_000;

/** Five fiscal years and the last twelve months of a company with EBITDA of 10,000m, booking the restructuring given. */
function company(restructuring: number[], ltmRestructuring: number, impairment: number[] = [0, 0, 0, 0, 0], ltmImpairment = 0, research: number[] = [0, 0, 0, 0, 0], ltmResearch = 0): HistoricalFinancials {
  const income = (fiscalYear: number, date: string, period: "FY" | "LTM", charge: number, impaired: number, acquired: number) =>
    incomeStatement({
      date,
      fiscalYear,
      period,
      revenue: 50_000 * M,
      operatingIncome: 8_000 * M,
      ebitda: 10_000 * M,
      restructuringCharges: charge * M,
      impairmentCharges: impaired * M,
      acquiredResearchAndDevelopment: acquired * M,
    });
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: restructuring.map((charge, i) => income(2021 + i, `${2021 + i}-12-31`, "FY", charge, impairment[i]!, research[i]!)),
      balanceSheets: [],
      cashFlowStatements: [],
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: income(2026, "2026-09-30", "LTM", ltmRestructuring, ltmImpairment, ltmResearch), balanceSheet: null, cashFlowStatement: null },
  };
}

describe("a restructuring charge booked in at least four of the last five fiscal years recurs", () => {
  it("adds back only the part above the five years' median (General Motors, 2021 to 2025)", () => {
    const gm = company([216, 522, 1_831, 1_790, 4_939], 6_564);
    expect(RECURRING_CHARGE_RULE).toEqual({ years: 5, booked: 4 });
    expect(recurringRestructuring(gm)).toEqual({ median: 1_790 * M, booked: 5, years: 5 });
    const adjustments = defaultEbitdaAdjustments(gm);
    expect(adjustments.restructuring).toBeCloseTo(6_564 - 1_790, 6);
    expect(adjustments.recurring?.restructuring).toMatchObject({ median: 1_790, filed: 6_564, booked: 5, years: 5 });
    // Each fiscal year is adjusted the same way: 2025's 4,939m adds back 3,149m, 2021's 216m adds back nothing.
    const adjusted = adjustedFinancials(gm, adjustments);
    expect(adjusted.annual.incomeStatements[4]!.ebitda).toBeCloseTo((10_000 + 4_939 - 1_790) * M, 0);
    expect(adjusted.annual.incomeStatements[0]!.ebitda).toBeCloseTo(10_000 * M, 0);
  });

  it("counts four years of five as recurring, and the median over all five", () => {
    // 0, 100, 200, 300, 400: median 200.
    const four = company([0, 100, 200, 300, 400], 500);
    expect(recurringRestructuring(four)).toEqual({ median: 200 * M, booked: 4, years: 5 });
    expect(defaultEbitdaAdjustments(four).restructuring).toBeCloseTo(300, 6);
    // Twelve months under the median add back nothing.
    expect(defaultEbitdaAdjustments(company([0, 100, 200, 300, 400], 150)).restructuring).toBe(0);
  });

  it("adds back whole a charge booked in three years of five or fewer: a one-off", () => {
    const three = company([0, 0, 200, 300, 400], 500);
    expect(recurringRestructuring(three)).toBeNull();
    expect(defaultEbitdaAdjustments(three).restructuring).toBe(500);
    expect(defaultEbitdaAdjustments(three).recurring).toBeUndefined();
  });

  it("adds back every impairment in full, however often booked: a non-cash write-down is never EBITDA", () => {
    expect(NOT_EBITDA).toEqual(["impairment", "acquiredResearch"]);
    const impaired = company([0, 0, 0, 0, 900], 900, [50, 60, 70, 80, 90], 400);
    const adjustments = defaultEbitdaAdjustments(impaired);
    expect(adjustments.restructuring).toBe(900);
    expect(adjustments.impairment).toBe(400);
    expect(adjustments.recurring).toBeUndefined();
    expect(adjustedFinancials(impaired, adjustments).annual.incomeStatements[2]!.ebitda).toBeCloseTo((10_000 + 70) * M, 0);
  });

  it("adds back acquired in-process R&D in full, in the twelve months and each fiscal year (Gilead)", () => {
    const buyer = company([0, 0, 0, 0, 0], 0, undefined, undefined, [939, 944, 1_155, 4_663, 1_024], 11_000);
    const adjustments = defaultEbitdaAdjustments(buyer);
    expect(adjustments.acquiredResearch).toBe(11_000);
    const adjusted = adjustedFinancials(buyer, adjustments);
    expect(adjusted.ltm.incomeStatement!.ebitda).toBeCloseTo(21_000 * M, 0);
    expect(adjusted.annual.incomeStatements[3]!.ebitda).toBeCloseTo((10_000 + 4_663) * M, 0);
  });

  it("states the rule where the add-back is shown, with the median kept and the part added back", () => {
    const adjustments = defaultEbitdaAdjustments(company([216, 522, 1_831, 1_790, 4_939], 6_564));
    const notes = recurringChargeNotes(adjustments);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.mark).toBe("a");
    expect(notes[0]!.field).toBe("restructuring");
    expect(notes[0]!.text).toContain("booked in 5 of the last 5 fiscal years");
    expect(notes[0]!.text).toContain("at least 4 of the last 5 fiscal years");
    expect(notes[0]!.text).toContain("the five years' median of 1,790");
  });
});
