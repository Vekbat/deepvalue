// K5 round 3 (banker review 1): the REIT spec on the saved companies, rule by rule.

import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { readReit, reitSpec, RUN_RATE_THRESHOLD } from "@/workspace/kinds/reit";

const snapshotOf = async (ticker: string) => (await import(`@/data/demo/${ticker}.json`)).default as unknown as { financials: CompanyFinancials; quote: MarketQuote | null };

describe("AMT's dividends per share", () => {
  it("are the 10-K's declared distributions for fiscal 2025, standing for the twelve months no filing gives", async () => {
    const { financials } = await snapshotOf("AMT");
    const read = readReit(financials);
    expect(read.period?.isLtm).toBe(true);
    expect(read.figures.dividendsPerShare).toBe(6.8);
    const source = read.sources.dividendsPerShare?.source;
    expect(source?.kind).toBe("derived");
    expect(source?.kind === "derived" && source.formula).toContain("Common Stock $ 6.80 $ 3,180.8");
    expect(source?.kind === "derived" && source.formula).toContain("0001053507-26-000035");
  });
});

describe("the run rate", () => {
  it("is the NAV's NOI where the latest quarter's × 4 is more than 5% above the twelve months', and not otherwise", async () => {
    for (const ticker of ["WELL", "VTR", "PSA"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.navNoi.basis, ticker).toBe("runRate");
      expect(read.navNoi.value).toBeCloseTo(read.navNoi.quarter!.noi * 4, 6);
      expect(read.navNoi.value! / read.navNoi.twelveMonths!).toBeGreaterThan(1 + RUN_RATE_THRESHOLD);
      expect(read.navNoi.twelveMonths).toBe(read.figures.noi);
      expect(read.navNoi.note).toContain("not the twelve months'");
    }
    // BXP's is 4.8% above: the twelve months stand. IRM's NOI rests on its 10-K's words, with no quarter on the same lines.
    for (const ticker of ["BXP", "IRM", "SPG"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.navNoi.basis, ticker).toBe("twelveMonths");
      expect(read.navNoi.value).toBe(read.figures.noi);
    }
    expect(readReit((await snapshotOf("IRM")).financials).navNoi.note).toContain("no quarter's NOI is read on the same lines");
  });

  it("takes the NAV and the implied cap rate on the same NOI, so the NAV at the implied cap rate is the price", async () => {
    const { financials, quote } = await snapshotOf("WELL");
    const context = { ticker: "WELL", group: "Health Care REITs", deals: [], reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} } };
    const defaults = reitSpec.defaults(financials, quote, context as never);
    const results = reitSpec.evaluate(financials, quote, defaults.settings, context as never);
    expect(results.valuation.nav.capitalisedNoi).toBe(results.navNoi.value);
    const implied = results.valuation.impliedCapRate!;
    const atImplied = reitSpec.evaluate(financials, quote, { ...defaults.settings, capRate: implied }, context as never);
    expect(atImplied.valuation.nav.perShare).toBeCloseTo(quote!.price, 6);
  });
});

describe("AFFO as reported", () => {
  it("is what P/AFFO and the payout to AFFO are on where the 10-K prints it, ours beside it", async () => {
    const { financials, quote } = await snapshotOf("AMT");
    const context = { ticker: "AMT", group: "Specialized REITs", deals: [], reference: { riskFreeRate: 0.045, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.045, peerBeta: 1, peerBetaBasis: "test", peers: [], peerFigures: {} } };
    const results = reitSpec.evaluate(financials, quote, reitSpec.defaults(financials, quote, context as never).settings, context as never);
    expect(results.reportedAffo).toMatchObject({ basis: "computed", fiscalYear: 2025, accession: "0001053507-26-000035" });
    expect(results.valuation.perShare.affo).toBeCloseTo(10.7553, 4);
    expect(results.valuation.perShare.affoBasis).toBe("reported");
    expect(results.valuation.multiples.priceToAffo).toBeCloseTo(quote!.price / 10.7553, 6);
    expect(results.reportedAffo.oursPerShare).toBe(results.valuation.perShare.affoDerived);
    expect(reitSpec.defaults(financials, quote, context as never).notes.join(" ")).toContain("P/AFFO and the payout to AFFO use AFFO per share as the 10-K reports it for fiscal 2025");
    // CCI prints none: P/AFFO stays on ours.
    const cci = await snapshotOf("CCI");
    const cciResults = reitSpec.evaluate(cci.financials, cci.quote, reitSpec.defaults(cci.financials, cci.quote, context as never).settings, context as never);
    expect(cciResults.valuation.perShare.affoBasis).toBe("derived");
    expect(cciResults.reportedAffo.basis).toBe("none");
  });
});

describe("EBITDA for EV/EBITDA", () => {
  it("is the 10-K's EBITDAre where it states it (HST, INVH, MAA), the year's standing for the twelve months", async () => {
    for (const [ticker, amount, quote] of [
      ["HST", 1_731e6, "EBITDAre $ 1,731 $ 1,726 0.3 %"],
      ["INVH", 1_505_803e3, "EBITDA re 1,505,803 1,332,642 1,372,715"],
      ["MAA", 1_198_071e3, "EBITDA re 1,198,071 1,236,097"],
    ] as const) {
      const read = readReit((await snapshotOf(ticker)).financials);
      expect(read.figures.ebitda, ticker).toBe(amount);
      const source = read.sources.ebitda?.source;
      expect(source?.kind === "derived" && source.formula, ticker).toContain(quote);
    }
  });

  it("is otherwise built on the Nareit definition, gains on sale and the joint ventures' income taken out, for the named REITs and every EV/EBITDA lead", async () => {
    for (const ticker of ["BXP", "REG", "UDR", "PLD", "FRT", "DOC", "EXR", "AMT", "CCI", "SBAC", "DLR", "EQIX", "IRM", "WY"]) {
      const read = readReit((await snapshotOf(ticker)).financials);
      const source = read.sources.ebitda?.source;
      expect(source?.kind === "derived" && source.formula, ticker).toContain("EBITDAre (Nareit), built");
      expect(source?.kind === "derived" && source.formula, ticker).toMatch(/equity-method/);
    }
  });
});
