// K5 round 4 (banker review 2 and the shared-2 follow-ups): the REIT spec on the saved companies, change by change.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { ladderOfYears, maturityLadder } from "@/engines/reit";
import { readReit, reitSpec } from "@/workspace/kinds/reit";
import { ladderRows } from "@/components/tabs/reit/navTables";

const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };
const contextOf = (ticker: string, group: string) => ({
  ticker,
  group,
  deals: [],
  reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} },
});
const resultsOf = async (ticker: string, group: string) => {
  const { financials, quote } = await snapshotOf(ticker);
  const context = contextOf(ticker, group) as never;
  return { financials, quote, results: reitSpec.evaluate(financials, quote, reitSpec.defaults(financials, quote, context).settings, context) };
};

describe("the debt maturity ladder, from sector.maturityLadder", () => {
  it("shares nothing out and gives no two-year figure where the ladder is incomplete, keeping the amounts", () => {
    const ladder = maturityLadder({ rungs: [{ id: "rung0", label: "Twelve months to 2027-09-30", amount: 1_500, withinTwoYears: true }], complete: false }, 5_839);
    expect(ladder).toMatchObject({ ok: true, complete: false, total: 1_500, dueWithinTwoYears: null });
    expect(ladder.rungs[0]).toMatchObject({ amount: 1_500, share: null });
    expect(maturityLadder(ladderOfYears({ year1: 300, year2: 400, year3: null, year4: null, year5: null, after: 300 }), 1_000).dueWithinTwoYears).toBeCloseTo(0.7, 12);
  });

  it("labels PLD's rungs by the calendar years its 10-Q states, with the rest of 2026, and counts two years to the end of 2027", async () => {
    const { financials, results } = await resultsOf("PLD", "Industrial REITs");
    const ladder = results.valuation.capRate.maturities;
    expect(ladder.rungs.map((rung) => rung.label)).toEqual(["Rest of 2026", "2027", "2028", "2029", "2030", "After 2030"]);
    expect(ladder.total! / 1e6).toBeCloseTo(37_350.5, 0);
    expect(ladder.complete).toBe(true);
    expect(results.ladder).toMatchObject({ basis: "filing", form: "10-Q", date: "2026-09-30", withinTwoYearsTo: "2027-12-31" });
    expect(ladder.dueWithinTwoYears).toBeCloseTo((1_190.5 + 2_045.7) / 37_350.5, 4);
    const rows = ladderRows(results, financials);
    expect(rows.find((row) => row.key === "dueWithinTwoYears")!.label).toBe("Due by 2027-12-31, within two years");
    expect(JSON.stringify(rows)).toContain("0001193125-26-436160");
  });

  it("shows MAA's and SBAC's incomplete ladders as amounts, with no shares and no two-year figure, and the reason", async () => {
    for (const [ticker, group] of [
      ["MAA", "Multi-Family Residential REITs"],
      ["SBAC", "Telecom Tower REITs"],
    ] as const) {
      const { financials, quote, results } = await resultsOf(ticker, group);
      const ladder = results.valuation.capRate.maturities;
      expect(ladder.complete, ticker).toBe(false);
      expect(ladder.dueWithinTwoYears, ticker).toBeNull();
      expect(ladder.rungs.every((rung) => rung.share === null && rung.amount !== null), ticker).toBe(true);
      const due = ladderRows(results, financials).find((row) => row.key === "dueWithinTwoYears")!;
      expect(JSON.stringify(due), ticker).toContain("incomplete");
      const memo = reitSpec.memoFacts(results, financials, quote);
      expect(memo.some((fact) => fact.label.startsWith("Debt due within two years")), ticker).toBe(false);
      expect(memo.find((fact) => fact.label === "Debt maturity ladder")?.value, ticker).toContain("incomplete");
    }
  });

  it("falls back to the six lines only where no filing's ladder is read whole (AMT, DLR, KIM, O, EXR), and BXP keeps its reason", async () => {
    for (const ticker of ["AMT", "DLR", "KIM", "O", "EXR"]) {
      const { financials } = await snapshotOf(ticker);
      expect(financials.sector?.maturityLadder, ticker).toBeNull();
      const read = readReit(financials);
      expect(read.ladder.basis, ticker).toBe("lines");
      expect(read.ladder.date, ticker).toBe("2025-12-31");
      expect(read.ladder.withinTwoYearsTo, ticker).toBe("2027-12-31");
    }
    const bxp = await resultsOf("BXP", "Office REITs");
    expect(bxp.results.ladder.basis).toBe("none");
    expect(bxp.results.valuation.capRate.maturities.ok).toBe(false);
    expect(bxp.results.ladderGap).toContain("4,298,063");
  });

  it("reads the filing's own ladder for the other 22", async () => {
    for (const ticker of ["ARE", "CCI", "CPT", "DOC", "EQIX", "ESS", "FRT", "HST", "INVH", "IRM", "MAA", "PLD", "PSA", "REG", "SBAC", "SPG", "UDR", "VICI", "VMRK", "VTR", "WELL", "WY"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.ladder.basis, ticker).toBe("filing");
      expect(read.ladder.accession, ticker).toMatch(/^\d{10}-\d{2}-\d{6}$/);
    }
  });
});

describe("own AFFO for IRM, CCI, SBAC and DLR, from their fourth-quarter earnings releases", () => {
  it("is what P/AFFO and the payout to AFFO use, ours beside it, and the note names the release", async () => {
    const expected: Record<string, [string, number]> = { IRM: ["Other Specialized REITs", 5.17], CCI: ["Telecom Tower REITs", 4.36], DLR: ["Data Center REITs", 6.55], SBAC: ["Telecom Tower REITs", (343_916 + 342_117 + 354_913 + 340_445) / 107_533] };
    for (const [ticker, [group, perShare]] of Object.entries(expected)) {
      const { financials, quote, results } = await resultsOf(ticker, group);
      expect(results.reportedAffo.perShare, ticker).toBeCloseTo(perShare, 3);
      expect(results.valuation.perShare.affoBasis, ticker).toBe("reported");
      expect(results.valuation.multiples.priceToAffo, ticker).toBeCloseTo(quote!.price / results.reportedAffo.perShare!, 6);
      expect(results.reportedAffo.oursPerShare, ticker).not.toBeNull();
      const context = contextOf(ticker, group) as never;
      expect(reitSpec.defaults(financials, quote, context).notes.join(" "), ticker).toContain("fourth-quarter earnings release (8-K, Exhibit 99.1)");
    }
  });
});

describe("IRM's general and administrative expense", () => {
  it("is the 10-K's General, Administrative and Other, 1,015.6m, not selling, general and administrative; the year's stands for the twelve months", async () => {
    const { financials, results } = await resultsOf("IRM", "Other Specialized REITs");
    const read = readReit(financials);
    expect(read.figures.generalAndAdministrative).toBe(1_015_578_000);
    const source = read.sources.generalAndAdministrative!.source;
    expect(source.kind === "derived" && source.formula).toContain("General, Administrative and Other $ 1,015,578 $ 977,345");
    expect(source.kind === "derived" && source.formula).toContain("0001020569-26-000013");
    // The NAV capitalises it (twelve months' basis), not the tagged SG&A.
    expect(results.navNoi.ga.value).toBe(1_015_578_000);
    expect(results.navNoi.ga.note).not.toContain("selling");
    // Fiscal 2024 has its own, for the year's columns.
    const fy2024 = financials.sector!.kind === "reit" ? financials.sector!.annual.find((year) => year.date === "2024-12-31") : undefined;
    expect(fy2024).toBeDefined();
  });
});
