import { describe, expect, it } from "vitest";
import { underwritingYear } from "@/engines/equity/insurer/underwriting";

const base = {
  date: "2025-12-31", fiscalYear: 2025, label: "FY 2025", premiumsEarned: 100, claimsIncurred: 60, acquisitionCosts: 20, otherUnderwritingExpense: 10,
  priorYearDevelopment: null, netInvestmentIncome: null, investments: null, openingInvestments: null, reserves: null, equity: null, reportedCombinedRatio: null, priorPremiumsEarned: null,
};

describe("the expense ratio", () => {
  it("adds acquisition costs and other underwriting expense", () => {
    expect(underwritingYear(base).combinedRatio).toBeCloseTo(0.9);
  });
  it("uses the stated total where there is one: a one-line filer, or the parts with the filer's own charges and fees", () => {
    expect(underwritingYear({ ...base, underwritingExpenses: 28 }).combinedRatio).toBeCloseTo(0.88);
    expect(underwritingYear({ ...base, acquisitionCosts: null, otherUnderwritingExpense: null, underwritingExpenses: 31 }).combinedRatio).toBeCloseTo(0.91);
  });
});
