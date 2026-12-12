// The golden for the bank kind (plan section 8): JPMorgan Chase's tangible book per share and ROTCE worked by hand
// from its 10-K filings (the bank lines in engineFixture.ts, each with its tag and filing), and every intermediate
// figure of its default valuation asserted against the same arithmetic done here. The full results are saved in
// tests/golden/bank/ so any change to them shows in the diff.
//
// The market inputs are ILLUSTRATIVE, not saved figures: a $300 price, a 52-week range of $240 to $330, a peer beta
// of 1.10 and the app's snapshot risk-free rate (5.01%) and premium (4.23%). Banks have no saved prices or betas
// until the orchestrator merges the bank data (runbook K3).

import { describe, expect, it } from "vitest";
import type { MarketQuote } from "@/data/providers/types";
import { bankSpec, type BankResults } from "@/workspace/kinds/bank";
import type { KindContext } from "@/workspace/kinds/types";
import { expectMatchesGolden } from "../../helpers/golden";
import { JPM_YEARS, commonEquity, jpmCompany, otherIntangibles, tangibleCommonEquity } from "./engineFixture";

const M = 1e6;
const context: KindContext = {
  ticker: "JPM",
  group: "Diversified Banks",
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: 1.1, peerBetaBasis: "Illustrative beta for the test", peers: [], peerFigures: {} },
};
const quote: MarketQuote = { ticker: "JPM", price: 300, marketCap: null, yearLow: 240, yearHigh: 330, asOf: "2026-12-10", source: "Illustrative" };

const company = jpmCompany();
const defaults = bankSpec.defaults(company, quote, context);
const results: BankResults = bankSpec.evaluate(company, quote, defaults.settings, context);
const figures = results.figures!;
const year = (fy: number) => JPM_YEARS.find((y) => y.fy === fy)!;

describe("JPM tangible book per share and ROTCE, by hand from the 10-K", () => {
  it("derives other intangibles, common equity and tangible common equity at each year end", () => {
    // FY2025: goodwill, MSRs and other intangibles 64,458 − goodwill 52,731 − MSRs 9,167 = 2,560.
    expect(otherIntangibles(year(2025))).toBe(2_560);
    // Common equity: total stockholders' equity 362,438 − preferred 20,045 = 342,393.
    expect(commonEquity(year(2025))).toBe(342_393);
    // Tangible common equity: 342,393 − 52,731 − 2,560 = 287,102.
    expect(tangibleCommonEquity(year(2025))).toBe(287_102);
    expect(JPM_YEARS.map(tangibleCommonEquity)).toEqual([208_092, 212_042, 244_615, 269_269, 287_102]);
    expect(figures.tangibleCommonEquity).toBe(287_102 * M);
    expect(figures.periods.map((p) => p.tangibleCommonEquity)).toEqual([208_092, 212_042, 244_615, 269_269, 287_102].map((x) => x * M));
  });

  it("gives tangible book per share of $106.48 at 2025 year end (JPM reports $107.56, adding back the deferred tax on intangibles)", () => {
    expect(figures.shares).toBe(2_696.2 * M);
    expect(figures.tangibleBookPerShare).toBeCloseTo(287_102 / 2_696.2, 10);
    expect(figures.tangibleBookPerShare!.toFixed(2)).toBe("106.48");
    // Book per share on common equity matches JPM's reported $126.99.
    expect(figures.bookPerShare!.toFixed(2)).toBe("126.99");
  });

  it("gives ROTCE on average tangible common equity: 20.0% for 2025, 22.1% for 2024, 20.9% for 2023 (JPM reports 20%, 22%, 21%)", () => {
    const rotce = (fy: number) => year(fy).niCommon / ((tangibleCommonEquity(year(fy - 1)) + tangibleCommonEquity(year(fy))) / 2);
    // 55,681 ÷ ((269,269 + 287,102) ÷ 2 = 278,185.5) = 20.016%.
    expect(figures.rotce.averageBook).toBe(278_185.5 * M);
    expect(figures.rotce.returnOnBook).toBeCloseTo(rotce(2025), 12);
    expect(figures.rotce.returnOnBook!.toFixed(4)).toBe("0.2002");
    const years = figures.rotceYears;
    // 2021 has no opening year in the fixture: its return is on the closing book, 46,503 ÷ 208,092.
    expect(years[0]).toMatchObject({ fiscalYear: 2021, basis: "closing" });
    expect(years[0]!.returnOnBook).toBeCloseTo(46_503 / 208_092, 12);
    for (const fy of [2022, 2023, 2024, 2025]) expect(years.find((y) => y.fiscalYear === fy)!.returnOnBook).toBeCloseTo(rotce(fy), 12);
    expect(years.map((y) => y.returnOnBook!.toFixed(3))).toEqual(["0.223", "0.171", "0.209", "0.221", "0.200"]);
    // ROE on average common equity: 55,681 ÷ ((324,708 + 342,393) ÷ 2).
    expect(figures.roe.returnOnBook).toBeCloseTo(55_681 / ((324_708 + 342_393) / 2), 12);
  });

  it("reads the other figures the overview shows", () => {
    // EPS on diluted shares 2,781.5m (base statements): 55,681 ÷ 2,781.5 = 20.02, as JPM reports.
    expect(figures.earningsPerShare!.toFixed(2)).toBe("20.02");
    // Efficiency: 95,640 ÷ (95,443 + 87,004).
    expect(figures.efficiency).toBeCloseTo(95_640 / (95_443 + 87_004), 12);
    // Credit cost: provision 14,212 ÷ average loans (1,299,590 + 1,408,905) ÷ 2.
    expect(figures.creditCost).toBeCloseTo(14_212 / ((1_299_590 + 1_408_905) / 2), 12);
    expect(figures.netInterestMargin).toBeNull();
    // Effective tax: 15,547 ÷ 72,595 (base statements).
    expect(figures.taxRate).toBeCloseTo(15_547 / 72_595, 12);
    expect(figures.dividendsPerShare).toBe(5.8);
    // CET1 from capital ÷ RWA, not the rounded tagged ratio: 288,469 ÷ 1,981,692 = 14.557%.
    expect(figures.cet1Ratio).toBeCloseTo(288_469 / 1_981_692, 12);
    expect(figures.requiredCet1Ratio).toBe(0.115);
    expect(figures.latest).toEqual({ date: "2025-12-31", label: "FY 2025", isLtm: false });
  });
});

describe("JPM default settings, each from runbook section 9", () => {
  const s = defaults.settings;
  it("prices equity by CAPM on the levered peer beta, held between 8% and 14%", () => {
    expect(s.costOfEquity).toBeCloseTo(0.0501 + 1.1 * 0.0423, 12);
  });

  it("starts at the average of the latest ROTCE and the median of the last three fiscal years, on tangible equity held at the target", () => {
    // Each year end's TCE less its CET1 above the 12.5% target: the excess is added at face, so it earns nothing here, and
    // its own yield (the average excess × 5.01% risk-free × (1 − 21%)) comes out of the earnings.
    const excess = (cet1: number, rwa: number) => cet1 - 0.125 * rwa;
    const x2022 = excess(218_934, 1_653_538);
    const x2023 = excess(250_585, 1_671_995);
    const x2024 = excess(275_513, 1_757_460);
    const x2025 = excess(288_469, 1_981_692);
    const [h2022, h2023, h2024, h2025] = [212_042 - x2022, 244_615 - x2023, 269_269 - x2024, 287_102 - x2025];
    const rate = 0.0501 * (1 - 0.21);
    const r2023 = (47_760 - ((x2022 + x2023) / 2) * rate) / ((h2022 + h2023) / 2);
    const r2024 = (56_868 - ((x2023 + x2024) / 2) * rate) / ((h2023 + h2024) / 2);
    const r2025 = (55_681 - ((x2024 + x2025) / 2) * rate) / ((h2024 + h2025) / 2);
    // Median of 23.18%, 26.38% and 23.39% is 2025's 23.39%; with no LTM after FY2025, FY2025 stands for the latest.
    expect([r2023, r2024, r2025].sort()[1]).toBe(r2025);
    expect(s.startingReturn).toBeCloseTo(r2025, 12);
    // On all TCE it would be 20.47%: 2025's 20.02% and the median, 2023's 20.92%.
    const all2023 = 47_760 / ((212_042 + 244_615) / 2);
    const all2025 = 55_681 / ((269_269 + 287_102) / 2);
    expect(figures.starting.median).toBeCloseTo(all2023, 12);
    expect(figures.starting.value).toBeCloseTo((all2025 + all2023) / 2, 12);
    expect(defaults.fieldNotes!.startingReturn).toContain("On all tangible common equity it would be 20.5% (the last twelve months' 20.0%)");
  });

  it("sets the terminal ROTCE at the cost of equity plus half the gap (16.5%), within the cap raised to seven points by three years above it", () => {
    const half = s.costOfEquity + 0.5 * (s.startingReturn - s.costOfEquity);
    // On the target book 2023 23.2%, 2024 26.4%, 2025 23.4%: the lowest is above 9.66% + 7 = 16.66%, so the cap is seven
    // points, and half the gap (16.53%) is just within it.
    expect(half).toBeGreaterThan(s.costOfEquity + 0.05);
    expect(half).toBeLessThan(s.costOfEquity + 0.07);
    expect(s.terminalReturn).toBeCloseTo(half, 12);
    expect([s.holdYears, s.fadeEndYear, s.growth, s.terminalGrowth]).toEqual([5, 10, 0.025, 0.025]);
  });

  it("targets CET1 at the 11.5% requirement plus a point, 12.5%, the own three-year average shown beside it", () => {
    const own = (250_585 / 1_671_995 + 275_513 / 1_757_460 + 288_469 / 1_981_692) / 3;
    expect(s.capitalTarget).toBeCloseTo(0.115 + 0.01, 12);
    expect(defaults.fieldNotes!.capitalTarget).toContain(`Its own 3-year average CET1 ratio, ${(own * 100).toFixed(2)}%, is shown beside it, not used.`);
    expect(defaults.fieldNotes!.capitalTarget).toMatch(/^CET1 target 12\.50%: the 11\.5% the regulator requires, tagged in its filings \(.+\) plus a 1\.0% management buffer, never below 10%\./);
    expect(s.addExcessCapital).toBe(true);
    expect([s.family, s.headline]).toEqual(["moneyCentre", "excessReturn"]);
  });

  it("notes every default that departs from a plain reading, and beside its setting", () => {
    expect(defaults.notes.length).toBe(6);
    expect(Object.keys(defaults.fieldNotes!).sort()).toEqual(["capitalTarget", "costOfEquity", "fadeEndYear", "growth", "startingReturn", "terminalReturn"]);
    expect(defaults.fieldNotes!.startingReturn).toContain("no quarter is filed after it");
    expect(defaults.fieldNotes!.terminalReturn).toContain("within the cap of the cost of equity plus 7 points, as the lowest of the last 3 fiscal years' ROTCE on tangible equity held at the CET1 target (2023 23.2%, 2024 26.4%, 2025 23.4%) is above 16.7%");
    // The list gives the start and its basis; the setting's own note adds the arithmetic (the excess's own yield).
    const start = defaults.notes.find((n) => n.startsWith("Starting ROTCE"))!;
    expect(defaults.fieldNotes!.startingReturn.startsWith(start)).toBe(true);
    expect(defaults.fieldNotes!.startingReturn).toContain("is added at face, so the return is read on the equity that earns it");
    expect(start).not.toContain("is added at face");
    expect(defaults.fieldNotes!.terminalReturn).toContain("set by the record of the last three fiscal years alone");
  });
});

describe("JPM valuation, every intermediate figure", () => {
  const s = defaults.settings;
  const r = s.costOfEquity;
  const g = 0.025;

  it("measures CET1 against the target: $40.76bn above it, added to the value at face", () => {
    const required = s.capitalTarget! * 1_981_692 * M;
    expect(results.capital.position!.required).toBeCloseTo(required, 0);
    expect(results.capital.position!.excess).toBeCloseTo(288_469 * M - required, 0);
    expect((results.capital.position!.excess / 1e9).toFixed(2)).toBe("40.76");
    expect(results.capital.excessAdded).toBe(results.capital.position!.excess);
    expect(results.inputs!.book + results.inputs!.excessCapital).toBeCloseTo(287_102 * M, 0);
  });

  it("values the excess return by hand: ten years, then the justified multiple", () => {
    const er = results.excessReturn;
    if (!er.ok) throw new Error(er.reason);
    const book0 = 287_102 * M - results.capital.excessAdded;
    let book = book0;
    let pv = 0;
    for (let t = 1; t <= 10; t += 1) {
      const roe = t <= 5 ? s.startingReturn : s.startingReturn + ((t - 5) / 5) * (s.terminalReturn - s.startingReturn);
      expect(er.years[t - 1]!.returnOnBook).toBeCloseTo(roe, 12);
      pv += ((roe - r) * book) / (1 + r) ** t;
      book *= 1 + g;
    }
    const multiple = (s.terminalReturn - g) / (r - g);
    const terminal = ((multiple - 1) * book) / (1 + r) ** 10;
    const value = book0 + results.capital.excessAdded + pv + terminal;
    expect(er.presentValueOfExcessReturns / pv).toBeCloseTo(1, 12);
    expect(er.terminal.multipleOfBook).toBeCloseTo(multiple, 12);
    expect(er.terminal.presentValueOfExcess / terminal).toBeCloseTo(1, 12);
    expect(er.equityValue / value).toBeCloseTo(1, 12);
    expect(er.perShare).toBeCloseTo(value / (2_696.2 * M), 9);
    // Year 1: earnings at the starting ROTCE, 2.5% kept to grow the book, the rest paid out.
    const y1 = er.years[0]!;
    expect(y1.earnings).toBeCloseTo(s.startingReturn * book0, 0);
    expect(y1.distributions).toBeCloseTo((s.startingReturn - g) * book0, 0);
    // The dividend discount on the same forecast agrees.
    expect(er.dividendDiscount.equityValue / er.equityValue).toBeCloseTo(1, 12);
    expect(results.headline.perShare).toBe(er.perShare);
    expect(results.headline.method).toBe("excess return on tangible book");
    expect(results.headline.perShare!.toFixed(2)).toBe("226.76");
  });

  it("gives the grid and the headline range from it", () => {
    const grid = results.grid!;
    expect(grid.costsOfEquity.map((x) => x.toFixed(5))).toEqual([r - 0.02, r - 0.01, r, r + 0.01, r + 0.02].map((x) => x.toFixed(5)));
    expect(grid.terminalReturns.map((x) => x.toFixed(5))).toEqual([-0.04, -0.02, 0, 0.02, 0.04].map((d) => (s.terminalReturn + d).toFixed(5)));
    // The grid's terminal returns are rounded to a ten-thousandth of a point, so its centre is the headline to the cent.
    expect(grid.perShare[2]![2]).toBeCloseTo(results.headline.perShare!, 2);
    expect(results.headline.low).toBe(grid.perShare[3]![1]);
    expect(results.headline.high).toBe(grid.perShare[1]![3]);
  });

  it("finds the ROTCE the illustrative $300 price implies", () => {
    expect(results.marketValue).toBe(300 * 2_696.2 * M);
    // With no excess and growth at terminal growth, the flat return solves P/TBV = (ROTCE − g) ÷ (r − g) on the target book.
    const target = results.inputs!.book;
    const closedForm = g + ((300 * 2_696.2 * M - results.capital.excessAdded) / target) * (r - g);
    expect(results.impliedRotce).toBeCloseTo(closedForm, 10);
    expect(results.comps.own.priceToTangibleBook).toBeCloseTo(300 / (287_102 / 2_696.2), 10);
    expect(results.comps.own.priceEarnings).toBeCloseTo(300 / (55_681 / 2_781.5), 10);
    expect(results.comps.own.priceToBook).toBeCloseTo(300 / (342_393 / 2_696.2), 10);
    expect(results.comps.own.dividendYield).toBeCloseTo(5.8 / 300, 12);
  });

  it("works the payout: the excess today plus next year's distributable earnings, less dividends at $5.80", () => {
    const payout = results.capital.payout!;
    const book0 = results.inputs!.book;
    expect(payout.excessToday).toBe(results.capital.position!.excess);
    expect(payout.distributableNextYear).toBeCloseTo((s.startingReturn - g) * book0, 0);
    expect(payout.dividends).toBeCloseTo(5.8 * 2_696.2 * M, 0);
    expect(payout.buybacks).toBeCloseTo(payout.excessToday + (s.startingReturn - g) * book0 - 5.8 * 2_696.2 * M, 0);
  });

  it("stresses credit at 1x, 2x and 3x the five-year peak charge-off rate, 2025's 0.73%, without moving the value", () => {
    const peak = 9_849 / ((1_299_590 + 1_408_905) / 2);
    expect(results.stress.history.peak).toMatchObject({ fiscalYear: 2025, basis: "average" });
    expect(results.stress.history.peak!.rate).toBeCloseTo(peak, 12);
    expect(results.stress.history.rates.map((x) => x.rate.toFixed(4))).toEqual(["0.0028", "0.0027", "0.0052", "0.0067", "0.0073"].map((x, i) => (i === 0 ? (2_865 / 1_010_206).toFixed(4) : x)));
    const tax = 15_547 / 72_595;
    const [one, two, three] = results.stress.cases;
    // 1x: 0.73% × 1,408,905 = 10,247 is below the 14,212 provision already taken, so nothing changes.
    expect(one!.creditCost).toBeCloseTo(peak * 1_408_905 * M, 0);
    expect(one!.additionalBeforeTax).toBe(0);
    // 2x: 20,493 − 14,212 = 6,281 before tax.
    expect(two!.additionalBeforeTax).toBeCloseTo((2 * peak * 1_408_905 - 14_212) * M, 0);
    expect(two!.netIncomeToCommon).toBeCloseTo((55_681 - (2 * peak * 1_408_905 - 14_212) * (1 - tax)) * M, 0);
    expect(three!.cet1RatioAfter).toBeCloseTo((288_469 - (3 * peak * 1_408_905 - 14_212) * (1 - tax)) / 1_981_692, 12);
    expect(three!.aboveRequired).toBe(true);
    expect(results.stress.changesValue).toBe(false);
    const unstressed = bankSpec.evaluate(company, quote, { ...defaults.settings, stressMultiples: [5, 10] }, context);
    expect(unstressed.excessReturn).toEqual(results.excessReturn);
  });

  it("draws the market and excess-return bars, and no comparables or precedents bar without peers or deals", () => {
    const rows = bankSpec.footballRows(results, context, quote);
    expect(rows.map((row) => row.id)).toEqual(["market", "excessReturn"]);
    expect(rows[1]).toMatchObject({ method: "dcf", low: results.headline.low, mid: results.headline.perShare, high: results.headline.high });
    expect(results.precedents).toEqual({ deals: 0, priceToTangibleBook: null, priceEarnings: null });
  });

  it("passes its output checks at the illustrative price", () => {
    const checks = bankSpec.outputChecks(results, quote);
    expect(checks.map((c) => [c.id, c.ok])).toEqual([
      ["valueToPrice", true],
      ["tangibleBook", true],
      ["rotce", true],
      ["cet1", true],
      ["dividendDiscount", true],
    ]);
  });

  it("matches the saved golden in full", () => {
    expectMatchesGolden("bank/jpm-defaults", defaults);
    // Preserve every original result. Check the added discount-rate scenarios
    // independently via dividends ((ROE − 2.5%) × opening book) discounted
    // over ten years plus the Gordon value of the year eleven distribution.
    const { rateRisk, ...unchanged } = results;
    expectMatchesGolden("bank/jpm-results", unchanged);
    expect(rateRisk.bound).toBe(null);
    expect(rateRisk.raw.rate).toBeCloseTo(0.09663, 12);
    expect(rateRisk.raw.perShare).toBeCloseTo(226.7592494294422, 9);
    expect(rateRisk.lower.perShare).toBeCloseTo(256.95968544770267, 9);
    expect(rateRisk.higher.perShare).toBeCloseTo(203.73412019926081, 9);
    expectMatchesGolden("bank/jpm-page", {
      headline: bankSpec.headline(results),
      football: bankSpec.footballRows(results, context, quote),
      checks: bankSpec.outputChecks(results, quote),
      memo: bankSpec.memoFacts(results, company, quote),
      share: bankSpec.shareFigures(company, results, quote),
      peer: bankSpec.peerFigures(company, 300),
      filing: Object.fromEntries(bankSpec.filingCheckFigures.map((f) => [f.id, f.read(company)])),
    });
  });
});
