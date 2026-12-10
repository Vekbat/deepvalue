import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { toHistoricalFinancials } from "@/data/model";
import type { CompanySnapshot } from "@/data/providers/demo";
import { pretaxOperatingIncome } from "@/data/mapping/build";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate } from "@/workspace/model";
import { filedPeerFigures } from "@/workspace/peers";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** The split review after round ten (GPT and Gemini reviewers), on the saved data of the companies it named. */

const open = async (ticker: string) => {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  return { data, financials, results: evaluate(financials, data.quote, data.defaults) };
};
const snapshot = (ticker: string): CompanySnapshot => JSON.parse(readFileSync(`src/data/demo/${ticker}.json`, "utf8")) as CompanySnapshot;

describe("interest the filings tag only as paid in cash", () => {
  it("gives GE an interest expense, from interest paid, and rates it on it rather than as a company with none", async () => {
    // GE tags interest paid in its 10-Ks only, so the fiscal years carry it and the rating reads them.
    const fy = snapshot("GE").financials.annual.incomeStatements.at(-1)!;
    expect(fy.interestExpense?.value).toBeGreaterThan(500e6);
    expect(fy.interestExpense?.source.kind === "derived" && fy.interestExpense.source.formula).toContain("Interest paid in cash");
    const { data } = await open("GE");
    // Rated on its interest cover (about 12x since round eleven carried interest paid into the twelve months), not
    // as a company with none to pay.
    const rating = data.defaults.dcf.creditRating!;
    expect(rating.interestCover).not.toBeNull();
    expect(rating.interestCover!).toBeGreaterThan(5);
    expect(rating.interestCover!).toBeLessThan(20);
  });

  it("no longer rates NextEra, with debt near half its capital, Aaa/AAA", async () => {
    const { data } = await open("NEE");
    expect(data.defaults.dcf.preTaxCostOfDebt).toBeGreaterThan(0.0541);
  });

  it("leaves a captive finance arm's interest out of it: the mapper's list is the workspace's", async () => {
    const { CAPTIVE_FINANCE_FILERS } = await import("@/data/mapping/build");
    const { CAPTIVE_FINANCE } = await import("@/workspace/lens");
    expect([...CAPTIVE_FINANCE_FILERS].sort()).toEqual([...CAPTIVE_FINANCE].sort());
    const pcar = snapshot("PCAR").financials.annual.incomeStatements.at(-1)!;
    const formula = pcar.interestExpense?.source.kind === "derived" ? pcar.interestExpense.source.formula : "";
    expect(formula).not.toContain("Interest paid in cash");
  });
});

describe("net interest is taken off pre-tax income once", () => {
  it("does not subtract interest income again from a net interest expense", () => {
    const derived = (value: number, formula: string) => ({ value, source: { kind: "derived" as const, formula } });
    const reported = (value: number) => ({ value, source: { kind: "reported" as const, taxonomy: "us-gaap", tag: "X", filing: 0, start: "", end: "" } });
    const lines = {
      incomeBeforeTax: reported(100),
      _netInterestIncome: reported(-20),
      interestIncome: reported(10),
      interestExpense: derived(20, "Net interest expense (interest income is netted against it)"),
    };
    expect(pretaxOperatingIncome(lines as never)).toBe(120);
  });
});

describe("an Up-C's P/E", () => {
  it("puts TKO's earnings on the same basis as its share count, units included", () => {
    const snap = snapshot("TKO");
    const f = filedPeerFigures(toHistoricalFinancials(snap.financials), "TKO", "LTM", snap.quote!.price);
    const pe = (snap.quote!.price * f.dilutedShares!) / f.netIncome!;
    expect(pe).toBeLessThan(80);
  });
});
