// The goldens for the REIT kind (plan section 8): Prologis and Simon Property Group worked by hand from their fiscal
// 2025 10-K filings (the REIT lines in engineFixture.ts, each with its tag and filing), and every intermediate figure
// of the default valuation asserted against the same arithmetic done here. The full results are saved in
// tests/golden/reit/ so any change to them shows in the diff.
//
// The market inputs are ILLUSTRATIVE, not saved figures: PLD at $125 (52 weeks $100 to $135), SPG at $180 ($150 to
// $195), a peer beta of 0.90 and the app's snapshot risk-free rate (5.01%) and premium (4.23%). REITs have no saved
// prices, betas or peer figures until the orchestrator merges the REIT data (runbook K3), so the cap rates are the
// property types' starting points and the comparables bars are not drawn.

import { describe, expect, it } from "vitest";
import type { MarketQuote } from "@/data/providers/types";
import { reitSpec, type ReitResults } from "@/workspace/kinds/reit";
import type { KindContext } from "@/workspace/kinds/types";
import { expectMatchesGolden } from "../../helpers/golden";
import { PLD_HAND, SPG_HAND, pldCompany, spgCompany } from "./engineFixture";

const K = 1e3;
const context = (ticker: string, group: string): KindContext => ({
  ticker,
  group,
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: 0.9, peerBetaBasis: "Illustrative beta for the test", peers: [], peerFigures: {} },
});
const quote = (ticker: string, price: number, yearLow: number, yearHigh: number): MarketQuote => ({ ticker, price, marketCap: null, yearLow, yearHigh, asOf: "2026-12-10", source: "Illustrative" });

/** The dividend discount done longhand: FFO grown, paid out, discounted; Gordon on the year after the last. */
function ddmByHand(ffoPerShare: number, payout: number, growth: number, years: number, terminalGrowth: number, ke: number): number {
  let ffo = ffoPerShare;
  let total = 0;
  for (let t = 1; t <= years; t += 1) {
    ffo *= 1 + growth;
    total += (ffo * payout) / (1 + ke) ** t;
  }
  const terminal = (ffo * (1 + terminalGrowth) * payout) / (ke - terminalGrowth);
  return total + terminal / (1 + ke) ** years;
}

// ── Prologis ─────────────────────────────────────────────────────────────────

describe("PLD: FFO, NAV and the Cap rate tab by hand from the 10-K", () => {
  const ctx = context("PLD", "Industrial REITs");
  const q = quote("PLD", 125, 100, 135);
  const company = pldCompany();
  const defaults = reitSpec.defaults(company, q, ctx);
  const results: ReitResults = reitSpec.evaluate(company, q, defaults.settings, ctx);
  const v = results.valuation;
  const h = PLD_HAND[2025];

  // By hand, thousands of dollars.
  const noi = h.rentalRevenue - h.rentalExpenses; // 8,158,904 − 1,964,137 = 6,194,767
  const gains = h.developmentGains + h.otherGains; // 257,731 + 685,831 = 943,562
  const unitsShare = h.opNetIncomeToCommon - h.netIncomeToCommon; // 3,403,353 − 3,322,349 = 81,004
  const ffo = h.netIncomeToCommon + h.depreciation - gains + unitsShare; // 5,085,819
  const count = h.shares + h.units; // 929,153,000 + 21,758,000 = 950,911,000
  const affo = ffo - h.straightLineRent - 0.08 * noi; // 5,085,819 − 691,090 − 495,581.36 = 3,899,147.64
  const development = h.prestabilized + h.underDevelopment + h.land; // 7,907,162
  const cash = 1_145_647; // base fixture: CashAndCashEquivalentsAtCarryingValue
  const totalAssets = 98_724_256;
  const intangibles = 1_495_510;
  const otherAssets = totalAssets - cash - (h.realEstateAtCost - h.accumulatedDepreciation) - intangibles; // 15,682,892
  const debt = 35_037_073;
  const otherLiabilities = 40_970_248 - debt; // 5,933,175
  const otherNci = 4_560_830 - h.unitsAtBook; // 3,316,713
  const netOther = development + cash + otherAssets - debt - otherLiabilities - h.preferred - otherNci; // −19,615,208
  // General and administrative, the segment note's non-segment line: capitalised at the cap rate and taken off.
  const ga = 469_114;
  // NAV on in-place NOI (growth 0): the basis the peers' implied cap rates are on. A growth moves the grid's rows.
  const navAt = (cap: number, growth = 0) => ((noi * (1 + growth) - ga) / cap + netOther) / (count / K);
  // EBITDAre (Nareit), built: pre-tax income 3,769,316 + interest 1,002,344 + D&A 2,626,028 − gains on selling real
  // estate 943,562 − earnings from unconsolidated entities 402,531 = 6,051,595 (the base EBITDA, 6,983,892, kept both).
  const ebitda = 3_769_316 + 1_002_344 + 2_626_028 - gains - 402_531;
  // PLD's 10-K prints FFO in dollars and no figure a share: its NAREIT FFO $5,680m over its 956,832 thousand diluted
  // weighted shares (units included), $5.9363 (src/data/sector/text/reit-ffo.json). P/FFO, the payout and the dividend
  // discount use it; our derived figure stands beside it.
  const reportedPs = 5.9363;
  expect(reportedPs).toBeCloseTo(5_680 / 956.832, 4);

  it("starts from the industrial type's cap rate, growth and recurring capital expenditure, and CAPM", () => {
    expect(defaults.settings).toMatchObject({ subtype: "industrial", lead: "nav", capRate: 0.0525, noiGrowth: 0.04, recurringCapexShare: 0.08, forecastYears: 5, terminalGrowth: 0.025 });
    expect(defaults.settings.costOfEquity).toBeCloseTo(0.0501 + 0.9 * 0.0423, 12); // 8.817%
    expect(defaults.settings.payoutRatio).toBeCloseTo(4.04 / reportedPs, 12); // 68.1% of reported FFO (75.5% of ours)
    expect(defaults.fieldNotes?.capRate).toContain("Fewer than 3 industrial peers");
  });

  it("derives NOI, FFO and AFFO", () => {
    expect(noi).toBe(6_194_767);
    expect(ffo).toBe(5_085_819);
    expect(results.figures.noi).toBe(noi * K);
    expect(v.ffo.ffo).toBe(ffo * K);
    expect(v.ffo.bridge.map((line) => line.amount)).toEqual([3_322_349 * K, 2_626_028 * K, -943_562 * K, 0, 81_004 * K]);
    expect(v.perShare.sharesAndUnits).toBe(950_911_000);
    expect(v.perShare.ffoDerived).toBeCloseTo((ffo * K) / count, 10); // $5.35
    expect(v.perShare).toMatchObject({ ffo: reportedPs, ffoBasis: "reported" });
    expect(v.affo.recurringCapexBasis).toBe("shareOfNoi");
    expect(v.affo.recurringCapex).toBeCloseTo(0.08 * noi * K, 2);
    expect(v.affo.affo).toBeCloseTo(affo * K, 2);
    expect(v.perShare.affo).toBeCloseTo((affo * K) / count, 10); // $4.10
  });

  it("explains the gap to PLD's reported Nareit FFO of $5,680m", () => {
    // PLD's own: 3,322 + real estate D&A 2,539 − gains on other dispositions 685 − noncontrolling adjustments 47
    // + its share of joint ventures' adjustments 551 = 5,680. Ours keeps all D&A (+87), takes off development gains
    // PLD keeps (−258), and has no joint-venture line (−551) and adds the units' share (+81) where PLD nets 47 off.
    expect(results.reportedFfo).toMatchObject({ ffo: 5_680_000 * K, perShare: reportedPs, basis: "computed", fiscalYear: 2025, accession: "0001193125-26-051453" });
    expect(results.reportedFfo.oursPerShare).toBeCloseTo((ffo * K) / count, 10);
    expect(results.reportedFfo.gapPerShare).toBeCloseTo((ffo * K) / count - reportedPs, 10); // −$0.59
    const gap = ffo - 5_680_000;
    expect(gap).toBe(-594_181);
    expect(Math.round(gap / 1000)).toBe(2_626 - 2_539 - 258 - 551 + 81 + 47); // −594, to the million
  });

  it("finds the claims on the properties", () => {
    expect(v.claims).toMatchObject({
      developmentAtCost: development * K,
      cash: cash * K,
      otherAssets: otherAssets * K,
      debt: debt * K,
      otherLiabilities: otherLiabilities * K,
      preferred: h.preferred * K,
      otherNoncontrolling: otherNci * K,
      sharesAndUnits: count,
    });
    expect(otherAssets).toBe(15_682_892);
    expect(netOther).toBe(-19_615_208);
  });

  it("values the properties at 5.25% on in-place NOI", () => {
    expect(v.nav.capitalisedNoi).toBeCloseTo(noi * K, 2); // 6,194,767
    expect(v.nav.propertyValue).toBeCloseTo((noi * K) / 0.0525, 0); // 117,995,562
    expect(v.nav.capitalisedGa).toBeCloseTo((ga * K) / 0.0525, 0); // 8,935,505
    expect(v.nav.netAssetValue).toBeCloseTo(((noi - ga) / 0.0525 + netOther) * K, 0); // 89,444,849
    expect(v.nav.perShare).toBeCloseTo(navAt(0.0525), 8); // $94.06
    expect(v.nav.perShare).toBeCloseTo(94.0623, 3); // 103.46 before G&A; 108.42 on next year's NOI, grown 4%
    expect(v.nav.bridge.reduce((sum, line) => sum + line.amount, 0)).toBeCloseTo(v.nav.netAssetValue!, 0);
    expect(v.navRange.low).toBeCloseTo(navAt(0.0575), 8); // $97.20
    expect(v.navRange.high).toBeCloseTo(navAt(0.0475), 8); // $122.01
    expect(results.headline).toMatchObject({ method: "Net asset value at the property type's conventional cap rate (not a private-market appraisal)", fellBack: null });
    expect(results.headline.perShare).toBe(v.nav.perShare);
  });

  it("finds the cap rate $125 implies on in-place NOI", () => {
    const implied = (noi - ga) / (125 * (count / K) - netOther);
    expect(v.impliedCapRate).toBeCloseTo(implied, 12);
    expect(v.impliedCapRate).toBeCloseTo(0.04135, 5);
    // NAV at the implied cap rate is the price: one basis.
    expect(navAt(implied)).toBeCloseTo(125, 8);
  });

  it("computes the multiples and the drivers a regression reads", () => {
    const m = v.multiples;
    const ffoPs = reportedPs;
    expect(m.priceToFfo).toBeCloseTo(125 / ffoPs, 10); // 21.1x on reported FFO (23.4x on ours)
    expect(m.priceToAffo).toBeCloseTo(125 / ((affo * K) / count), 10); // 30.5x
    expect(m.dividendYield).toBeCloseTo(4.04 / 125, 12);
    expect(m.priceToNav).toBeCloseTo(125 / navAt(0.0525), 10);
    // EV = market value of shares and units + debt + preferred + other noncontrolling − cash, over EBITDAre.
    const ev = 125 * count + (debt + h.preferred + otherNci - cash) * K;
    expect(ebitda).toBe(6_051_595);
    expect(m.evToEbitda).toBeCloseTo(ev / (ebitda * K), 10); // 25.8x (22.4x on the base EBITDA)
    expect(m.noiGrowth).toBeCloseTo(noi / (7_514_705 - 1_765_385) - 1, 12); // 7.7%
    expect(m.ffoGrowth).toBeCloseTo(ffo / (3_725_754 + 2_580_519 - (413_743 + 904_136) + (3_818_862 - 3_725_754)) - 1, 12); // 0.1%
    expect(m.payoutRatio).toBeCloseTo(4.04 / ffoPs, 12);
  });

  it("discounts the dividend on FFO", () => {
    const s = defaults.settings;
    const ffoPs = reportedPs;
    expect(v.dividendDiscount.perShare).toBeCloseTo(ddmByHand(ffoPs, s.payoutRatio!, 0.04, 5, 0.025, s.costOfEquity), 8);
    expect(results.dividendDiscountRange.low).toBeCloseTo(ddmByHand(ffoPs, s.payoutRatio!, 0.04, 5, 0.025, s.costOfEquity + 0.01), 8);
    expect(results.dividendDiscountRange.high).toBeCloseTo(ddmByHand(ffoPs, s.payoutRatio!, 0.04, 5, 0.025, s.costOfEquity - 0.01), 8);
  });

  it("gives the Cap rate tab its grid, leverage and ladder", () => {
    const c = v.capRate;
    expect(c.byCapRate.map((cell) => cell.capRate)).toEqual([0.0475, 0.05, 0.0525, 0.055, 0.0575].map((rate) => expect.closeTo(rate, 12)));
    c.byCapRate.forEach((cell) => expect(cell.perShare).toBeCloseTo(navAt(cell.capRate), 8));
    // Rows: in-place NOI, and in-place moved by the type's year of growth (4%) either way.
    expect(c.grid.growths).toEqual([-0.04, 0, 0.04].map((g) => expect.closeTo(g, 12)));
    c.grid.growths.forEach((g, i) => c.grid.capRates.forEach((cap, j) => expect(c.grid.perShare[i]![j]).toBeCloseTo(navAt(cap, g), 8)));
    expect(c.leverage.netDebtToEbitda).toBeCloseTo((debt - cash) / ebitda, 12); // 5.6x
    expect(c.leverage.debtToGrossAssets).toBeCloseTo(debt / (totalAssets + h.accumulatedDepreciation), 12); // 30.9%
    expect(c.leverage.interestCover).toBeCloseTo(ebitda / 1_002_344, 12);
    const total = h.maturities.reduce((sum, amount) => sum + amount, 0);
    expect(total).toBe(35_578_046);
    expect(c.maturities.total).toBe(total * K);
    expect(c.maturities.rungs.map((rung) => rung.amount)).toEqual(h.maturities.map((amount) => amount * K));
    expect(c.maturities.dueWithinTwoYears).toBeCloseTo((h.maturities[0] + h.maturities[1]) / total, 12); // 11.2%
  });

  it("passes its output checks at $125", () => {
    const checks = reitSpec.outputChecks(results, q);
    expect(Object.fromEntries(checks.map((check) => [check.id, check.ok]))).toEqual({ navToPrice: true, impliedCapRate: true, affoBelowFfo: true });
  });

  it("matches its golden", () => {
    expectMatchesGolden("reit/pld-defaults", defaults);
    expectMatchesGolden("reit/pld-results", results);
    expectMatchesGolden("reit/pld-page", {
      headline: reitSpec.headline(results),
      football: reitSpec.footballRows(results, ctx, q),
      checks: reitSpec.outputChecks(results, q),
      memo: reitSpec.memoFacts(results, company, q),
      share: reitSpec.shareFigures(company, results, q),
      peer: reitSpec.peerFigures(company, 125),
      filing: reitSpec.filingCheckFigures.map((figure) => ({ id: figure.id, read: figure.read(company) })),
    });
  });
});

// ── Simon Property Group ─────────────────────────────────────────────────────

describe("SPG: FFO, NAV and the Cap rate tab by hand from the 10-K", () => {
  const ctx = context("SPG", "Retail REITs");
  const q = quote("SPG", 180, 150, 195);
  const company = spgCompany();
  const defaults = reitSpec.defaults(company, q, ctx);
  const results: ReitResults = reitSpec.evaluate(company, q, defaults.settings, ctx);
  const v = results.valuation;
  const h = SPG_HAND[2025];

  const noi = h.noi; // tagged: 4,914,715
  const unitsShare = h.opNetIncomeToCommon - h.netIncomeToCommon; // 5,354,802 − 4,624,275 = 730,527
  const ffo = h.netIncomeToCommon + h.depreciation - h.gains + unitsShare; // 3,893,765
  const count = h.shares + h.units; // 325,223,870 + 55,689,714 = 380,913,584
  const affo = ffo - h.straightLineRent - 0.12 * noi;
  const cash = 823_147;
  const debt = 28_430_175;
  const otherAssets = 40_606_466 - cash - (h.realEstateAtCost - h.accumulatedDepreciation) - 20_098; // goodwill 20,098 → 9,518,664
  const otherLiabilities = 33_901_073 - debt; // 5,470,898
  const otherNci = 1_263_819 + 233_306 - h.unitsAtBook; // noncontrolling + temporary equity − OP units → 612,212
  const netOther = h.development + cash + otherAssets - debt - otherLiabilities - h.preferred - otherNci;
  const ga = 60_888; // "General and administrative 60,888 44,743", the NOI reconciliation
  const navAt = (cap: number, growth = 0) => ((noi * (1 + growth) - ga) / cap + netOther) / (count / K);

  it("starts from the retail type", () => {
    expect(defaults.settings).toMatchObject({ subtype: "retail", lead: "nav", capRate: 0.065, noiGrowth: 0.025, recurringCapexShare: 0.12 });
  });

  it("reads NOI as tagged; the statement's own lines give the same to within $0.3m", () => {
    expect(results.figures.noi).toBe(noi * K);
    // Total revenue 6,364,505 − property costs 1,450,050 = 4,914,455; lease income alone less the costs leaves out
    // fees and other income (525m), so the tagged NOI is the one used.
    expect(6_364_505 - h.propertyCosts).toBe(4_914_455);
    expect(Math.abs(noi - (6_364_505 - h.propertyCosts))).toBeLessThan(300);
  });

  it("derives FFO and explains the gap to SPG's reported $12.34 a share", () => {
    expect(ffo).toBe(3_893_765);
    expect(v.ffo.ffo).toBe(ffo * K);
    expect(v.perShare.ffoDerived).toBeCloseTo((ffo * K) / count, 10); // $10.22
    expect(v.perShare).toMatchObject({ ffo: 12.34, ffoBasis: "reported" });
    expect(results.reportedFfo).toMatchObject({ perShare: 12.34, basis: "reported", source: { source: { kind: "document", quote: "Diluted FFO per share $ 12.34" } } });
    expect(results.reportedFfo.gapPerShare).toBeCloseTo((ffo * K) / count - 12.34, 10);
    // SPG adds its share of joint ventures' (and Klépierre's) depreciation, 811,690, which no consolidated line gives:
    // $2.13 of the $2.12 gap per share and unit.
    expect(811_690 / (count / K)).toBeCloseTo(2.13, 2);
    expect(v.affo.affo).toBeCloseTo(affo * K, 2);
  });

  it("finds the claims, NAV, the implied cap rate and the multiples", () => {
    expect(otherAssets).toBe(9_518_664);
    expect(otherNci).toBe(612_212);
    expect(v.claims).toMatchObject({ developmentAtCost: h.development * K, cash: cash * K, otherAssets: otherAssets * K, otherLiabilities: otherLiabilities * K, preferred: h.preferred * K, otherNoncontrolling: otherNci * K });
    expect(v.nav.perShare).toBeCloseTo(navAt(0.065), 8);
    expect(v.nav.perShare).toBeCloseTo(134.6142, 3); // G&A taken off (137.07 before; 142.04 on next year's NOI, grown 2.5%)
    expect(v.impliedCapRate).toBeCloseTo((noi - ga) / (180 * (count / K) - netOther), 12);
    expect(v.multiples.priceToFfo).toBeCloseTo(180 / 12.34, 10); // 14.6x on the reported $12.34 (17.6x on ours)
    expect(v.multiples.dividendYield).toBeCloseTo(8.55 / 180, 12);
    expect(v.multiples.noiGrowth).toBeCloseTo(noi / 4_626_974 - 1, 12); // 6.2%
    expect(v.multiples.ffoGrowth).toBeCloseTo(ffo / (2_367_559 + 1_265_340 + 75_818 + (2_725_765 - 2_367_559)) - 1, 12); // −4.3%
    // EBITDAre, built: pre-tax income 5,384,399 + interest 974,835 + D&A 1,426,423 − gains on sale 2,887,460 − income
    // from unconsolidated entities 504,088 = 4,394,109 (the base EBITDA, operating income + D&A, was 4,601,819).
    expect(results.figures.ebitda).toBe((5_384_399 + 974_835 + 1_426_423 - h.gains - 504_088) * K);
    expect(v.capRate.leverage.netDebtToEbitda).toBeCloseTo(((debt - cash) * K) / results.figures.ebitda!, 12);
    expect(v.capRate.leverage.debtToGrossAssets).toBeCloseTo(debt / (40_606_466 + h.accumulatedDepreciation), 12); // 46.4%
    const total = h.maturities.reduce((sum, amount) => sum + amount, 0);
    expect(v.capRate.maturities.total).toBe(total * K);
    expect(v.capRate.maturities.dueWithinTwoYears).toBeCloseTo((h.maturities[0] + h.maturities[1]) / total, 12); // 34.4%
  });

  it("passes its output checks at $180", () => {
    const checks = reitSpec.outputChecks(results, q);
    expect(checks.every((check) => check.ok)).toBe(true);
  });

  it("matches its golden", () => {
    expectMatchesGolden("reit/spg-results", results);
    expectMatchesGolden("reit/spg-page", {
      headline: reitSpec.headline(results),
      football: reitSpec.footballRows(results, ctx, q),
      memo: reitSpec.memoFacts(results, company, q),
      share: reitSpec.shareFigures(company, results, q),
      peer: reitSpec.peerFigures(company, 180),
      filing: reitSpec.filingCheckFigures.map((figure) => ({ id: figure.id, read: figure.read(company) })),
    });
  });
});
