import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { toHistoricalFinancials } from "@/data/model";
import type { CompanySnapshot } from "@/data/providers/demo";
import { adjustedFinancials, gainBorne } from "@/workspace/adjustments";
import { effectiveTaxRate } from "@/engines/shared/defaults";
import { creditRatingFor, dcfRange, dcfRangeBasis, evaluate } from "@/workspace/model";
import { calculateDCF } from "@/engines/dcf/engine";
import { compsFor } from "@/workspace/relative";
import { filedPeerFigures, peerFigures, subjectFigures } from "@/workspace/peers";
import { dcfCases } from "../fixtures/dcf";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** Round twelve: the third review (GPT on valuation, Gemini on the app), on the saved data it named. */

const snapshot = (ticker: string): CompanySnapshot => JSON.parse(readFileSync(`src/data/demo/${ticker}.json`, "utf8")) as CompanySnapshot;
const history = (ticker: string) => toHistoricalFinancials(snapshot(ticker).financials);
const open = async (ticker: string) => {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  return { data, financials, results: evaluate(financials, data.quote, data.defaults) };
};

describe("a commodity producer's tax rate high year after year", () => {
  it("is used as measured where its average is already under the 35% ceiling (ConocoPhillips' 34%)", () => {
    const cop = effectiveTaxRate(history("COP"), { structural: true });
    expect(cop.structural).toBeDefined();
    expect(cop.rate).toBeCloseTo(cop.structural!.average, 6);
    expect(cop.rate).toBeLessThan(0.35);
  });
});

describe("a disposal loss beside interest filled from a net figure", () => {
  it("is borne by Newmont's FY2023 operating income: interest income is not taken off the net interest again", () => {
    const fy2023 = history("NEM").annual.incomeStatements.find((s) => s.fiscalYear === 2023)!;
    expect(fy2023.interestExpenseNet).toBe(true);
    expect(gainBorne(fy2023, history("NEM").annual.incomeStatements)).toBe(-197e6);
  });
});

describe("the LBO value bridge", () => {
  it("sums to the sponsor's gain, underwater exits and exit-year settlements included", async () => {
    let checked = 0;
    for (const ticker of ["MPC", "PSX", "SNDK", "FSLR", "ALB", "HCA"]) {
      const { results } = await open(ticker);
      const lbo = results.lbo.base;
      if (!lbo.ok) continue;
      checked += 1;
      const r = lbo.output.returns;
      const gain = r.sponsorExitEquity + r.totalDividends - r.sponsorEquityInvested;
      const sum = r.valueCreationBridge.reduce((acc, item) => acc + item.value, 0);
      expect(Math.abs(sum - gain), ticker).toBeLessThan(Math.max(1e3, Math.abs(gain) * 1e-9));
      if (gain !== 0) expect(r.valueCreationBridge.reduce((acc, item) => acc + (item.pct ?? 0), 0), ticker).toBeCloseTo(1, 6);
    }
    expect(checked).toBeGreaterThanOrEqual(5);
  });
});

describe("the comparables follow the DCF's choice on GE's reserve-backed investments", () => {
  it("count them as cash for the company valued only when the user chooses to; never for a peer", async () => {
    const { data, financials } = await open("GE");
    const subject = peerFigures(financials, "GE", "LTM", data.quote?.price ?? null);
    expect(subject.reserveInvestments ?? 0).toBeGreaterThan(30e9);
    expect(subjectFigures(subject, true).netDebtAndOtherClaims!).toBeCloseTo(subject.netDebtAndOtherClaims! - subject.reserveInvestments!, 0);
    expect(subjectFigures(subject, false)).toBe(subject);
    // The comparables' implied value per share moves with the choice, by the investments per share.
    const tickers = ["RTX", "HON", "GD", "LMT", "NOC"];
    const peerData = Object.fromEntries(
      tickers.map((ticker) => {
        const price = snapshot(ticker).quote!.price;
        return [ticker, { ...filedPeerFigures(history(ticker), ticker, "LTM", price), ticker, price, priceSource: null, priceAsOf: null }];
      }),
    );
    const mid = (asCash: boolean) =>
      compsFor(subject, { peers: tickers, peerPrices: {}, investmentsAsCash: asCash }, peerData).result.implied.find((range) => range.kind === "evEbitda")!.mid.perShare!;
    expect(mid(true) - mid(false)).toBeCloseTo((subject.reserveInvestments! + (subject.longTermInvestments ?? 0)) / subject.dilutedShares!, 2);
    // As a peer, GE's figures leave them out of its net debt.
    expect(filedPeerFigures(history("GE"), "GE", "LTM", null).longTermInvestments).toBe(0);
  });
});

describe("interest carried from an older year", () => {
  it("is scaled to the debt as it stands (Apple's FY2023 interest on 111bn of debt, 80bn now)", () => {
    const rating = creditRatingFor(history("AAPL"), { netCash: false, hasDebt: true });
    expect(rating.periods.some((p) => /scaled to today's debt \(7\d% of that year's\)/.test(p.label))).toBe(true);
    expect(rating.interestCover!).toBeGreaterThan(40);
  });
});

describe("a blend with no weight on the perpetuity", () => {
  it("is priced, checked and ranged as the exit multiple alone", () => {
    const base = dcfCases.find((c) => c.name === "large-cap-base")!;
    const exit = calculateDCF(base.historicals, { ...base.assumptions, terminalValueMethod: "exitMultiple" });
    const blend = calculateDCF(base.historicals, { ...base.assumptions, terminalValueMethod: "blended", blendWeight: 0 });
    expect(blend.impliedSharePrice).toBeCloseTo(exit.impliedSharePrice, 9);
    expect(dcfRange(blend)).toEqual(dcfRange(exit));
    expect(dcfRangeBasis(blend)).toMatch(/exit multiple ±1×/);
    const equal = calculateDCF(base.historicals, { ...base.assumptions, terminalValueMethod: "blended", blendWeight: 0, waccOverride: 0.08, terminalGrowthRate: 0.08 });
    expect(equal.errors.some((e) => /must exceed terminal growth/.test(e))).toBe(false);
  });
});

describe("an Up-C's P/E on its fiscal year", () => {
  it("is the price over the filing's own diluted EPS (TKO, Carvana)", () => {
    for (const ticker of ["TKO", "CVNA"]) {
      const financials = history(ticker);
      const fyOnly = { ...financials, ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null } };
      const price = snapshot(ticker).quote!.price;
      const figures = peerFigures(fyOnly, ticker, "FY", price);
      const eps = financials.annual.incomeStatements.at(-1)!.epsDiluted!;
      expect((price * figures.dilutedShares!) / figures.netIncome!, ticker).toBeCloseTo(price / eps, 6);
    }
  });
});

describe("tax notes", () => {
  it("say where the clean years' average is held at the floor (Qualcomm), and keep a decimal on the years", async () => {
    const { data } = await open("QCOM");
    const note = data.notes.join(" ");
    expect(note).toMatch(/average \d+\.\d%; the tax rate is held at the floor of 15\.0%/);
    const cop = await open("COP");
    expect(cop.data.notes.join(" ")).toMatch(/No year is left out, and the average is used as measured/);
  });
});
