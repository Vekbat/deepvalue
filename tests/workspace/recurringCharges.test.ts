import { describe, expect, it } from "vitest";
import { adjustedFinancials, classificationFinancials, defaultEbitdaAdjustments, NOT_EBITDA, RECURRING_CHARGE_RULE, recurringCharge } from "@/workspace/adjustments";
import { recurringChargeNotes } from "@/workspace/tables/adjustments";
import { incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";

/**
 * The one-off rule for restructuring and acquired in-process R&D: booked at 0.5% of revenue or more in four of the last
 * five years, it recurs, and only the part above the booked years' median is added back. Impairments are never EBITDA,
 * nor are the asset write-downs a filing splits out of its restructuring charges: only the cash costs are tested.
 */

const M = 1_000_000;

/** Five fiscal years and the last twelve months of a company with revenue of 50,000m (a 250m floor) and EBITDA of 10,000m. */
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

describe("a charge booked, at half a percent of revenue or more, in at least four of the last five fiscal years recurs", () => {
  it("adds back only the part above the booked years' median, in the twelve months and each fiscal year", () => {
    const recurring = company([300, 522, 1_831, 1_790, 4_939], 6_564);
    expect(RECURRING_CHARGE_RULE).toEqual({ years: 5, booked: 4, materiality: 0.005 });
    expect(recurringCharge(recurring, "restructuring")).toEqual({ median: 1_790 * M, booked: 5, years: 5 });
    const adjustments = defaultEbitdaAdjustments(recurring);
    expect(adjustments.restructuring).toBeCloseTo(6_564 - 1_790, 6);
    expect(adjustments.recurring?.restructuring).toMatchObject({ median: 1_790, filed: 6_564, booked: 5, years: 5 });
    // 2025's 4,939m adds back 3,149m; 2021's 300m, under the median, adds back nothing.
    const adjusted = adjustedFinancials(recurring, adjustments);
    expect(adjusted.annual.incomeStatements[4]!.ebitda).toBeCloseTo((10_000 + 4_939 - 1_790) * M, 0);
    expect(adjusted.annual.incomeStatements[0]!.ebitda).toBeCloseTo(10_000 * M, 0);
    // Twelve months under the median add back nothing.
    expect(defaultEbitdaAdjustments(company([300, 522, 1_831, 1_790, 4_939], 1_000)).restructuring).toBe(0);
  });

  it("does not count a year whose charge is under half a percent of its revenue, and takes the median over the booked years", () => {
    // 250m is half a percent of 50,000m. 0 and 249 are not booked; 300, 400, 500 and 600 are: median 450, not 400.
    expect(recurringCharge(company([0, 300, 400, 500, 600], 700), "restructuring")).toEqual({ median: 450 * M, booked: 4, years: 5 });
    // Two years under the floor (Newmont's 4m to 38m on 11bn to 21bn of revenue): a one-off, added back whole.
    const small = company([100, 249, 300, 400, 500], 700);
    expect(recurringCharge(small, "restructuring")).toBeNull();
    expect(defaultEbitdaAdjustments(small).restructuring).toBe(700);
    expect(defaultEbitdaAdjustments(small).recurring).toBeUndefined();
  });

  it("adds back whole a charge booked in three years of five or fewer", () => {
    const three = company([0, 0, 300, 400, 500], 600);
    expect(recurringCharge(three, "restructuring")).toBeNull();
    expect(defaultEbitdaAdjustments(three).restructuring).toBe(600);
  });

  it("adds back every impairment in full, however often booked: a non-cash write-down is never EBITDA", () => {
    expect(NOT_EBITDA).toEqual(["impairment"]);
    const impaired = company([0, 0, 0, 0, 900], 900, [500, 600, 700, 800, 900], 400);
    const adjustments = defaultEbitdaAdjustments(impaired);
    expect(adjustments.impairment).toBe(400);
    expect(adjustments.recurring).toBeUndefined();
    expect(adjustedFinancials(impaired, adjustments).annual.incomeStatements[2]!.ebitda).toBeCloseTo((10_000 + 700) * M, 0);
  });

  it("keeps the median of acquired in-process R&D bought every year (Gilead), and adds back whole one bought in three years of five (Merck)", () => {
    const gilead = company([0, 0, 0, 0, 0], 0, undefined, undefined, [939, 944, 1_155, 4_663, 1_024], 12_707);
    expect(recurringCharge(gilead, "acquiredResearch")).toEqual({ median: 1_024 * M, booked: 5, years: 5 });
    const adjustments = defaultEbitdaAdjustments(gilead);
    expect(adjustments.acquiredResearch).toBeCloseTo(12_707 - 1_024, 6);
    const adjusted = adjustedFinancials(gilead, adjustments);
    expect(adjusted.ltm.incomeStatement!.ebitda).toBeCloseTo((10_000 + 12_707 - 1_024) * M, 0);
    expect(adjusted.annual.incomeStatements[3]!.ebitda).toBeCloseTo((10_000 + 4_663 - 1_024) * M, 0);
    const merck = company([0, 0, 0, 0, 0], 0, undefined, undefined, [1_556, 0, 11_409, 3_456, 0], 13_811);
    expect(recurringCharge(merck, "acquiredResearch")).toBeNull();
    expect(defaultEbitdaAdjustments(merck).acquiredResearch).toBe(13_811);
  });

  it("gives the classification tests every charge in full, the median kept or not", () => {
    const both = company([300, 522, 1_831, 1_790, 4_939], 6_564, undefined, undefined, [939, 944, 1_155, 4_663, 1_024], 12_707);
    const classified = classificationFinancials(both);
    expect(classified.ltm.incomeStatement!.ebitda).toBeCloseTo((10_000 + 6_564 + 12_707) * M, 0);
    expect(classified.annual.incomeStatements[0]!.ebitda).toBeCloseTo((10_000 + 300 + 939) * M, 0);
  });

  it("states the rule where the add-back is shown, one note for each recurring line", () => {
    const both = company([300, 522, 1_831, 1_790, 4_939], 6_564, undefined, undefined, [939, 944, 1_155, 4_663, 1_024], 12_707);
    const notes = recurringChargeNotes(defaultEbitdaAdjustments(both));
    expect(notes.map((n) => [n.field, n.mark])).toEqual([
      ["restructuring", "a"],
      ["acquiredResearch", "b"],
    ]);
    expect(notes[0]!.text).toContain("booked (at 0.5% of revenue or more) in 5 of the last 5 fiscal years");
    expect(notes[0]!.text).toContain("the booked years' median of 1,790");
    expect(notes[1]!.text).toMatch(/^Acquired in-process R&D recurs: /);
  });
});

describe("the asset write-downs a filing splits out of its restructuring charges are impairments", () => {
  /** Sets each period's write-downs, in $ millions: apart from the impairment line, or carried by it too. */
  const writtenDown = (financials: HistoricalFinancials, annual: number[], ltm: number, line: "restructuringWriteDowns" | "restructuringWriteDownsInImpairment" = "restructuringWriteDowns") => {
    financials.annual.incomeStatements.forEach((income, i) => (income[line] = annual[i]! * M));
    financials.ltm.incomeStatement![line] = ltm * M;
    return financials;
  };

  it("tests only the cash costs for recurrence, at half a percent of revenue measured on them, and adds the write-downs back in full (Air Products)", () => {
    // Air Products' shape, four times its size: 3,747m in 2025 and 3,152m in 2026 were mostly plant written down.
    const filed = company([300, 1_000, 230, 15_000, 12_600], 12_600);
    expect(recurringCharge(filed, "restructuring")).toEqual({ median: 6_800 * M, booked: 4, years: 5 });
    const split = writtenDown(company([300, 1_000, 230, 15_000, 12_600], 12_600), [0, 870, 0, 13_130, 9_860], 9_860);
    // Cash costs of 300, 130, 230, 1,870 and 2,740: three years at 250m or more, so a one-off.
    expect(recurringCharge(split, "restructuring")).toBeNull();
    const adjustments = defaultEbitdaAdjustments(split);
    expect(adjustments.restructuring).toBeCloseTo(2_740, 6);
    expect(adjustments.impairment).toBeCloseTo(9_860, 6);
    expect(adjustments.restructuringWriteDowns).toBeCloseTo(9_860, 6);
    expect(adjustments.recurring).toBeUndefined();
    expect(adjustedFinancials(split, adjustments).annual.incomeStatements[1]!.ebitda).toBeCloseTo((10_000 + 1_000) * M, 0);
  });

  it("keeps the median of the cash costs where they recur", () => {
    const split = writtenDown(company([400, 500, 600, 700, 900], 1_000), [100, 0, 50, 0, 300], 200);
    // Cash costs of 300, 500, 550, 700 and 600: all booked, median 550; the twelve months' 800 adds back 250.
    expect(recurringCharge(split, "restructuring")).toEqual({ median: 550 * M, booked: 5, years: 5 });
    const adjustments = defaultEbitdaAdjustments(split);
    expect(adjustments.restructuring).toBeCloseTo(250, 6);
    expect(adjustments.impairment).toBeCloseTo(200, 6);
    expect(adjustments.recurring?.restructuring).toMatchObject({ median: 550, filed: 800 });
  });

  it("adds back once write-downs the impairment line already carries, and never more than the charge (Becton Dickinson)", () => {
    const carried = writtenDown(company([300, 300, 300, 300, 300], 642, undefined, 450), [0, 0, 0, 0, 0], 465, "restructuringWriteDownsInImpairment");
    const adjustments = defaultEbitdaAdjustments(carried);
    // 642m of restructuring held 465m of write-downs the 450m impairment line carries too: 465m added back, not 915m;
    // the 177m of cash costs is under the 300m median kept.
    expect(adjustments.impairment).toBeCloseTo(465, 6);
    expect(adjustments.restructuring).toBe(0);
    expect(adjustedFinancials(carried, adjustments).ltm.incomeStatement!.ebitda).toBeCloseTo((10_000 + 465) * M, 0);
    const capped = writtenDown(company([0, 0, 0, 0, 0], 100), [0, 0, 0, 0, 0], 150);
    expect(defaultEbitdaAdjustments(capped)).toMatchObject({ restructuring: 0, impairment: 100, restructuringWriteDowns: 100 });
  });
});
