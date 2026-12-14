import { describe, expect, it, vi } from "vitest";
import { reconcileReviewedFilings } from "@/data/mapping/reviewedFilings";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { assertFilingBasis } from "@/data/providers/edgar/eligibility";
import { SAVED_MULTIPLES_PRICE_DATE } from "@/data/reference/peerMultiples";
import { ltmBasisChecks } from "@/data/universe/checks";
import { minorityClaim, shareCount, strategicHoldings } from "@/workspace/capital";
import { peerFigures } from "@/workspace/peers";

vi.mock("server-only", () => ({}));
const M = 1e6;

describe("reviewed September 2026 filing corrections", () => {
  it.each(["ABNB", "AMZN", "APD", "DUK", "SMCI", "URI", "CLX", "FERG"])("%s balances, respects the close, and never compounds an adjustment", async ticker => {
    const { financials: company, quote } = await loadSnapshot(ticker);
    const before = structuredClone(company);
    expect(reconcileReviewedFilings(company)).toEqual(before);
    const close = quote!.asOf;
    expect(close).toBe(SAVED_MULTIPLES_PRICE_DATE);
    expect(company.filings.every(f => f.filed <= close)).toBe(true);
    expect(() => assertFilingBasis(company, close)).not.toThrow();
    const b = toHistoricalFinancials(company).ltm.balanceSheet!;
    expect(b.date).toBe("2026-09-30");
    expect(b.totalAssets).toBe(b.totalLiabilities! + b.totalStockholdersEquity! + (b.minorityInterest ?? 0));
  });

  it("protects the original December 8 filing cutoff even when an amendment arrives", async () => {
    const { financials } = await loadSnapshot("APD");
    // APD's original September 10-K from the Dec 8 save (682cdeea3).
    const original = { accession: "0000002969-26-000050", filed: "2026-11-19", form: "10-K" };
    expect(financials.filings).toContainEqual(expect.objectContaining(original));
    const later = { accession: "0000002969-26-999998", filed: "2026-12-18", form: "10-K/A", accepted: "2026-12-18T20:59:00Z" };
    const basis = { identity: financials.identity, filings: [original, later] };
    expect(() => assertFilingBasis(basis, "2026-12-08")).toThrow(/cutoff/);
    expect(() => assertFilingBasis(basis, "2026-12-18")).not.toThrow();
  });

  it("adds non-overlapping loan tranches and counts the Series A claim once before conversion", async () => {
    const { financials, quote } = await loadSnapshot("SMCI");
    const plain = toHistoricalFinancials(financials);
    const b = plain.ltm.balanceSheet!;
    expect(b.totalDebt).toBe((1962690 + 2014381 + 4668946) * 1000);
    expect(b.totalCurrentLiabilities).toBe(b.accountsPayable! + b.shortTermDebt! + b.deferredRevenue! + b.otherCurrentLiabilities!);
    expect(b.totalNonCurrentLiabilities).toBe(b.longTermDebt! + b.otherNonCurrentLiabilities!);
    const subject = peerFigures(plain, "SMCI", "LTM", quote!.price);
    expect(subject.netDebtAndOtherClaims).toBe((8646017 - 6897497 - 15099 - 152037 + 162 + 4226258) * 1000);
    expect(subject.dilutedShares).toBe(659227367);
    // Independently sum the loan subtotal and convertible notes in each
    // fiscal year's SEC company facts. This also protects opening debt.
    expect(plain.annual.balanceSheets.map(s => s.totalDebt)).toEqual([
      596764, 290302, 476429 + 1697716, 112475 + 4645178, 4056148 + 4664139,
    ].map(amount => amount * 1000));
    const operating = (row: typeof b) => row.totalCurrentAssets! - row.cashAndCashEquivalents! -
      row.shortTermInvestments! - row.totalCurrentLiabilities! + row.shortTermDebt!;
    const opening = plain.quarterly.balanceSheets.find(q => q.date === "2025-09-30")!;
    expect(plain.ltm.cashFlowStatement!.changeInWorkingCapital).toBe(operating(opening) - operating(b));
  });

  it("uses book value for the developing joint venture and adds APD's distinct equity holdings", async () => {
    const { financials, quote } = await loadSnapshot("APD");
    const plain = toHistoricalFinancials(financials);
    expect(financials.ltm.balanceSheet!.equityMethodInvestments!.source).toMatchObject({
      tag: "InvestmentsInAffiliatesSubsidiariesAssociatesAndJointVentures", end: "2026-09-30",
    });
    expect(minorityClaim(plain, quote!.price * 222693409)).toMatchObject({ value: 2870 * M, priceEarnings: null });
    expect(peerFigures(plain, "APD", "LTM", quote!.price).netDebtAndOtherClaims).toBe((177788 - 13317 + 28700 + 2388 - 57140) * 100_000);
  });

  it("uses aligned share and award dates, keeps private investments out of cash and refuses an incomplete tax bridge", async () => {
    const { financials, quote } = await loadSnapshot("AMZN");
    const plain = toHistoricalFinancials(financials);
    const b = plain.ltm.balanceSheet!;
    const mark = (143700 + 146200 - 0.21 * (140300 + 62900)) * M;
    expect(shareCount(plain, 259.43).shares / M).toBeCloseTo(10811 + 223.3 - 22300 / 259.43, 9);
    expect(shareCount(plain, 50).awards).toBe(0);
    expect(shareCount(plain, null).method).toBe("weighted");
    expect(strategicHoldings(plain)?.value).toBe(mark);
    const subject = peerFigures(plain, "AMZN", "LTM", quote!.price);
    expect(subject.netDebtAndOtherClaims).toBe((180332 - 55783 - 58443 - 395) * M - mark);
    expect(subject.longTermInvestments).toBe(0);
    b.privateNoteGain = null;
    expect(strategicHoldings(plain)).toBeNull();
  });

  it.each([["URI", 18363 + 1154], ["DUK", 137753]] as const)("reclassifies %s net PP&E without changing total assets", async (ticker, value) => {
    const { financials } = await loadSnapshot(ticker);
    const b = toHistoricalFinancials(financials).ltm.balanceSheet!;
    expect(b.propertyPlantEquipmentNet).toBe(value * M);
    expect(b.totalNonCurrentAssets).toBe(b.propertyPlantEquipmentNet! + (b.goodwill ?? 0) +
      (b.intangibleAssets ?? 0) + (b.longTermInvestments ?? 0) + b.otherNonCurrentAssets!);
  });

  it("rebuilds Airbnb capex from the MD&A reconciliation without moving investing cash", async () => {
    const { financials } = await loadSnapshot("ABNB");
    const f = toHistoricalFinancials(financials);
    const c = f.ltm.cashFlowStatement!;
    expect(c.capitalExpenditure).toBe(-(33 + 103 - 28) * M);
    expect(c.freeCashFlow).toBe((5012 - 108) * M);
    expect(c.investingCashFlow).toBe(-1319 * M);
    expect(c.investingCashFlow).toBe(c.capitalExpenditure! + c.otherInvestingActivities!);
    expect(f.quarterly.cashFlowStatements.slice(-4).map(x => x.capitalExpenditure! / M)).toEqual([-5, -4, -17, -82]);
  });

  it("does not infer zero capex from an unverified future Airbnb disclosure", async () => {
    const { financials } = await loadSnapshot("ABNB");
    const flow = financials.ltm.cashFlowStatement!;
    flow.date = "2026-12-31";
    flow.capitalExpenditure = { value: 0, source: { kind: "derived", formula: "No purchase of property and equipment" } };
    reconcileReviewedFilings(financials);
    expect(flow.capitalExpenditure).toBeNull();
    expect(flow.freeCashFlow).toBeNull();
  });

  it("does not reapply an external balance when the accession is missing or not yet published", async () => {
    const { financials } = await loadSnapshot("APD");
    const b = financials.ltm.balanceSheet!;
    b.equityMethodInvestments = null;
    const original = financials.source.retrievedAt;
    financials.source.retrievedAt = "2026-11-18";
    expect(reconcileReviewedFilings(financials).ltm.balanceSheet!.equityMethodInvestments).toBeNull();
    financials.source.retrievedAt = original;
    financials.filings = financials.filings.filter(f => f.accession !== "0000002969-26-000050");
    expect(reconcileReviewedFilings(financials).ltm.balanceSheet!.equityMethodInvestments).toBeNull();
  });

  it.each([
    ["CLX", 6720 + 1905 - 1429, 1043 + 265, 662 - 209],
    ["FERG", 31316 + 25249 - 23821, 2789 + 2390 - 2193 + 380 + 312 - 285, 2181 + 1472 - 1884 - (354 + 342 - 247)],
  ] as const)("reconciles %s LTM to four consecutive quarters and source figures", async (ticker, sales, ebitda, fcf) => {
    const { financials } = await loadSnapshot(ticker);
    const f = toHistoricalFinancials(financials);
    expect(ltmBasisChecks(financials)).toEqual([]);
    const quarters = f.quarterly.incomeStatements.slice(-4);
    expect(quarters.map(q => q.date)).toEqual(["2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"]);
    expect(f.ltm.incomeStatement!.revenue).toBe(sales * M);
    expect(f.ltm.incomeStatement!.ebitda).toBe(ebitda * M);
    expect(f.ltm.cashFlowStatement!.freeCashFlow).toBe(fcf * M);
    expect(quarters.reduce((sum, q) => sum + q.revenue!, 0)).toBe(sales * M);
    expect(quarters.reduce((sum, q) => sum + q.ebitda!, 0)).toBe(ebitda * M);
    expect(f.quarterly.cashFlowStatements.slice(-4).reduce((sum, q) => sum + q.freeCashFlow!, 0)).toBe(fcf * M);
    if (ticker === "FERG") {
      expect(f.annual.incomeStatements.at(-1)!.date).toBe("2025-07-31");
      expect(f.ltm.balanceSheet!.netDebt).toBe((5571 + 599 - 476) * M);
      expect(financials.ltm.incomeStatement!.revenue!.source).toMatchObject({ formula: expect.stringContaining("0002011641-26-000002") });
    } else {
      expect(f.annual.incomeStatements.at(-1)!.date).toBe("2026-06-30");
      expect(financials.filings.some(f => f.accession === "0000021076-26-000034")).toBe(true);
    }
  });
});
