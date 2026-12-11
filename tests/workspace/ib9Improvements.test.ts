import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { toHistoricalFinancials } from "@/data/model";
import type { CompanySnapshot } from "@/data/providers/demo";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate } from "@/workspace/model";
import { waccRows } from "@/workspace/tables/dcf";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** The IB VP's three improvements after the ninth review's pass, on the saved data of the companies he named. */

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
/** The cost of debt's explanation, as the WACC table shows it. */
const costOfDebtBasis = async (ticker: string): Promise<string> => {
  const { data, results } = await open(ticker);
  const row = waccRows(data.defaults, data.defaults, results.dcf.base, "Test", () => {}).rows.find((entry) => entry.key === "preTaxCostOfDebt");
  const source = row?.cells?.[0]?.source;
  return source && "basis" in source ? source.basis : "";
};
const snapshot = (ticker: string): CompanySnapshot =>
  JSON.parse(readFileSync(new URL(`../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as CompanySnapshot;
const restatedFrom = (ticker: string): string | undefined =>
  snapshot(ticker).financials.warnings.find((w) => w.code === "history-restated")?.period;

describe("the first restated year, from each year's own filing (item 1)", () => {
  it("counts a year an earlier 10-K already restated on the same basis as like-for-like", () => {
    // GE's FY2022 is from its FY2024 10-K, which states FY2023 as the latest 10-K does; WDC's FY2023 and 3M's FY2022 likewise.
    expect(restatedFrom("GE")).toBe("FY2022");
    expect(restatedFrom("WDC")).toBe("FY2023");
    expect(restatedFrom("MMM")).toBe("FY2022");
    expect(snapshot("GE").financials.warnings.find((w) => w.code === "history-restated")!.message).toContain(
      "FY2022 is from an earlier 10-K already restated on the same basis",
    );
  });

  it("keeps the boundary where the earlier 10-K was on the old basis", () => {
    // DuPont's FY2022 is from its FY2024 10-K, before Qnity's separation.
    expect(restatedFrom("DD")).toBe("FY2023");
  });

  it("runs a commodity producer's cycle tests on the like-for-like years left, and says so", async () => {
    for (const ticker of ["OXY", "LYB"]) {
      const text = notes((await open(ticker)).data, "margins");
      expect(text, ticker).toContain("Margins and the cycle tests use FY2023 to FY2025");
      expect(text, ticker).not.toContain("do not run");
    }
  });

  it("does not run them on a short history elsewhere: TKO's merger year is not a cycle", async () => {
    const { data, results } = await open("TKO");
    const text = notes(data, "margins");
    expect(text).toContain("Margins use FY2023 to FY2025");
    expect(text).toContain("do not run on fewer outside a commodity producer");
    expect(text).not.toContain("cyclical peak");
    expect(results.dcf.base.projectedFinancials[0]!.ebitda).toBeGreaterThan(results.dcfHistoricals.ltmEbitda! * 0.95);
    const ge = notes((await open("GE")).data, "margins");
    expect(ge).toContain("before the restatement for it, which FY2022 and later years carry and earlier years do not");
  });
});

describe("gains on equity securities held out of operating income (item 2)", () => {
  it("takes GE's 5,846m of gains on its retained stakes out of FY2023 operating income", () => {
    const fy2023 = snapshot("GE").financials.annual.incomeStatements.find((s) => s.fiscalYear === 2023)!;
    // 4,468m before round ten's review; plus 1,067m of interest paid, which now stands in for the untagged interest expense.
    expect(fy2023.operatingIncome!.value).toBe(5_535_000_000);
    expect(fy2023.operatingIncome!.source.kind === "derived" && fy2023.operatingIncome!.source.formula).toContain(
      "gains on equity securities held (5,846m)",
    );
  });

  it("adds back a loss on equity securities held, in words that say so", () => {
    const ltm = snapshot("FOXA").financials.ltm.incomeStatement!;
    const formula = ltm.operatingIncome!.source.kind === "derived" ? ltm.operatingIncome!.source.formula : "";
    expect(formula).toContain("+ losses on equity securities held (781m)");
    expect(formula).not.toContain("(-");
  });

  it("leaves a company that reports operating income alone", () => {
    const fy = snapshot("AAPL").financials.annual.incomeStatements.at(-1)!;
    expect(fy.operatingIncome!.source.kind).toBe("reported");
  });

  it("values GE below the twelve months' margin held flat, with no peak or one-off in its margins", async () => {
    const { data, results } = await open("GE");
    const ratio = results.dcf.base.impliedSharePrice / data.quote!.price;
    expect(ratio).toBeGreaterThan(0.4);
    expect(ratio).toBeLessThan(0.7);
  });
});

describe("the rating retest on a forecast, and the tax wording (item 3)", () => {
  it("rates Take-Two on its filed cover now its impairments recur and stay in EBITDA", async () => {
    // Take-Two booked impairments in four of its last five fiscal years (465m to 3,545m): under the one-off rule's
    // recurrence test their 465m median stays in EBITDA, its twelve months' EBITDA no longer covers interest, and the
    // forecast's year one is not retested. It was held at Baa2/BBB on year one when every impairment was added back.
    const rating = (await open("TTWO")).data.defaults.dcf.creditRating!;
    expect(rating.rating).toBe("B3/B-");
    expect(rating.yearOne).toBeUndefined();
  });

  it("says Solventum's cover passes and its leverage does not, so it is held a notch below", async () => {
    const basis = await costOfDebtBasis("SOLV");
    expect(basis).toContain("one of the two tests");
    expect(basis).toContain("Ba1/BB+");
  });

  it("does not call a rate high in every profitable year 'not high in every year'", async () => {
    const gen = notes((await open("GEN")).data, "taxRate");
    expect(gen).toContain("in every profitable year of the last three");
    expect(gen).not.toContain("not high in every year");
    for (const ticker of ["GEV", "TWLO"]) {
      const text = notes((await open(ticker)).data, "taxRate");
      expect(text, ticker).toContain("the only profitable year of the last three");
    }
  });
});
