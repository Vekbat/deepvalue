// The golden for the insurer kind (plan section 8): Progressive's combined ratio against the ratio it tags, worked by
// hand from its 10-K filings (the insurer lines in engineFixture.ts, each with its tag and filing), and every
// intermediate figure of its default valuation asserted against the same arithmetic done here. The full results are
// saved in tests/golden/insurer/ so any change to them shows in the diff.
//
// The market inputs are ILLUSTRATIVE, not saved figures: a $240 price, a 52-week range of $200 to $290, a peer beta
// of 0.80 and the app's snapshot risk-free rate (5.01%) and premium (4.23%). Insurers have no saved prices or betas
// until the orchestrator merges the insurer data (runbook K3).

import { describe, expect, it } from "vitest";
import type { MarketQuote } from "@/data/providers/types";
import { insurerSpec, type InsurerResults } from "@/workspace/kinds/insurer";
import type { KindContext } from "@/workspace/kinds/types";
import { expectMatchesGolden } from "../../helpers/golden";
import { PGR_YEARS, bookExAoci, commonEquity, derivedCombinedRatio, pgrCompany, sharesOutstanding } from "./engineFixture";

const M = 1e6;
const context: KindContext = {
  ticker: "PGR",
  group: "Property & Casualty Insurance",
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: 0.8, peerBetaBasis: "Illustrative beta for the test", peers: [], peerFigures: {} },
};
const quote: MarketQuote = { ticker: "PGR", price: 240, marketCap: null, yearLow: 200, yearHigh: 290, asOf: "2026-12-10", source: "Illustrative" };

const company = pgrCompany();
const defaults = insurerSpec.defaults(company, quote, context);
const results: InsurerResults = insurerSpec.evaluate(company, quote, defaults.settings, context);
const figures = results.figures!;
const year = (fy: number) => PGR_YEARS.find((y) => y.fy === fy)!;
const uw = (fy: number) => results.underwriting.years.find((y) => y.fiscalYear === fy)!;

describe("PGR's combined ratio, by hand from the 10-K, against the ratio it tags", () => {
  it("derives 87.4% for 2025 from losses, acquisition costs and other underwriting expense over premiums earned", () => {
    // (53,959 + 6,096 + 11,329) ÷ 81,661 = 71,384 ÷ 81,661 = 87.415%.
    expect(derivedCombinedRatio(year(2025))).toBeCloseTo(71_384 / 81_661, 15);
    const y = uw(2025);
    expect(y.combinedRatio).toBeCloseTo(71_384 / 81_661, 12);
    expect(y.combinedRatio!.toFixed(4)).toBe("0.8742");
    // Loss ratio 53,959 ÷ 81,661 = 66.08%; expense ratio (6,096 + 11,329) ÷ 81,661 = 21.34%.
    expect(y.lossRatio).toBeCloseTo(53_959 / 81_661, 12);
    expect(y.acquisitionRatio).toBeCloseTo(6_096 / 81_661, 12);
    expect(y.otherExpenseRatio).toBeCloseTo(11_329 / 81_661, 12);
    expect(y.expenseRatio).toBeCloseTo(17_425 / 81_661, 12);
    expect(y.expenseComplete).toBe(true);
    expect(y.lossRatio! + y.expenseRatio!).toBeCloseTo(y.combinedRatio!, 15);
  });

  it("agrees to the tenth with the 87.4% tagged for the underwriting operations, and within 0.1 point of the 87.5% tagged for Personal Lines", () => {
    const y = uw(2025);
    expect(y.reportedCombinedRatio).toBe(0.874);
    expect((y.combinedRatio! * 100).toFixed(1)).toBe("87.4");
    expect(y.combinedRatioGap).toBeCloseTo(71_384 / 81_661 - 0.874, 12);
    // The runbook's 87.5% is Progressive's Personal Lines segment, the larger part of the book; the whole is 87.4%.
    expect(Math.abs(y.combinedRatio! - 0.875)).toBeLessThan(0.001);
  });

  it("explains the 1.5-point gap in 2024: Progressive nets its $1,064m of fees and other revenues against expenses", () => {
    const y = uw(2024);
    // Ours: (49,060 + 5,383 + 9,462) ÷ 70,799 = 90.26%. Tagged 88.8%.
    expect(y.combinedRatio).toBeCloseTo(63_905 / 70_799, 12);
    expect(y.reportedCombinedRatio).toBe(0.888);
    expect(y.combinedRatioGap!).toBeGreaterThan(0.014);
    // The underwriting operations' revenue (premiums + fees and other revenues) is 71,863 and their pre-tax profit 7,958
    // (pgr:PremiumsEarnedFeesAndOtherRevenue, pgr:PretaxUnderwritingProfitLoss): their expenses are our 63,905 exactly,
    // and netting the 1,064 of fees gives Progressive's ratio.
    expect(71_863 - 7_958).toBe(63_905);
    expect(((63_905 - (71_863 - 70_799)) / 70_799).toFixed(3)).toBe("0.888");
    // In 2025 the $1,224m policyholder credit expense (pgr:PolicyholderCreditExpenseProfitLimit) Progressive adds and
    // the $1,196m of fees it nets nearly cancel: (71,384 + 1,224 − 1,196) ÷ 81,661 = 87.45%, tagged 87.4%.
    expect(71_384 + 1_224).toBe(82_857 - 10_249);
    expect(((71_384 + 1_224 - 1_196) / 81_661).toFixed(3)).toBe("0.874");
  });

  it("shows each year's ratios, reserve development and investment yield for the Underwriting tab", () => {
    const years = results.underwriting.years;
    expect(years.map((y) => y.label)).toEqual(["FY 2021", "FY 2022", "FY 2023", "FY 2024", "FY 2025"]);
    expect(years.map((y) => y.combinedRatio!.toFixed(4))).toEqual(PGR_YEARS.map((y) => derivedCombinedRatio(y).toFixed(4)));
    expect(years.map((y) => y.combinedRatio!.toFixed(3))).toEqual(["0.969", "0.973", "0.964", "0.903", "0.874"]);
    // Tagged only for 2023 to 2025; derived lines are not "reported".
    expect(years.map((y) => y.reportedCombinedRatio)).toEqual([null, null, 0.949, 0.888, 0.874]);
    // Premiums growth: 81,661 ÷ 70,799 − 1 = 15.3%; none for 2021, the first year.
    expect(uw(2025).premiumsGrowth).toBeCloseTo(81_661 / 70_799 - 1, 12);
    expect(uw(2021).premiumsGrowth).toBeNull();
    // Prior-year development 2025: −1,394 ÷ 81,661 = −1.7 points (favourable); accident year 87.4% + 1.7 = 89.1%.
    expect(uw(2025).priorYearDevelopmentRatio).toBeCloseTo(-1_394 / 81_661, 12);
    expect(uw(2025).accidentYearCombinedRatio).toBeCloseTo((71_384 + 1_394) / 81_661, 12);
    // 2023's adverse 1,094 is +1.9 points.
    expect(uw(2023).priorYearDevelopmentRatio).toBeCloseTo(1_094 / 58_664.4, 12);
    // Underwriting result 2025: 81,661 − 71,384 = 10,277.
    expect(uw(2025).underwritingResult).toBeCloseTo(10_277 * M, 0);
    // Net investment yield: 3,549 ÷ ((80,250 + 97,373) ÷ 2) = 4.00%; 2021 on its closing investments alone.
    expect(uw(2025).netInvestmentYield).toBeCloseTo(3_549 / ((80_250 + 97_373) / 2), 12);
    expect(uw(2025).investmentYieldBasis).toBe("average");
    expect(uw(2021).investmentYieldBasis).toBe("closing");
    // Leverage on book: investments 97,373, reserves 43,310 and premiums 81,661 over common equity 30,323.
    expect(uw(2025).investmentLeverage).toBeCloseTo(97_373 / 30_323, 12);
    expect(uw(2025).reservesToEquity).toBeCloseTo(43_310 / 30_323, 12);
    expect(uw(2025).premiumsToEquity).toBeCloseTo(81_661 / 30_323, 12);
    // Five-year median combined ratio: 2023's 96.4% (87.4%, 90.3%, 96.4%, 96.9%, 97.3%); cumulative development −807.0 over
    // 304,734.3 of premiums, a quarter of a point favourable.
    expect(results.underwriting.medianCombinedRatio).toBeCloseTo(derivedCombinedRatio(year(2023)), 12);
    expect(results.underwriting.medianYears).toBe(5);
    const development = PGR_YEARS.reduce((s, y) => s + y.priorYearDevelopment, 0);
    const premiums = PGR_YEARS.reduce((s, y) => s + y.premiums, 0);
    expect(development).toBeCloseTo(-807.0, 6);
    expect(results.underwriting.cumulativeDevelopmentRatio).toBeCloseTo(development / premiums, 12);
    expect(results.underwriting.latest).toBe(uw(2025));
    expect(results.underwriting.combinedRatioApplies).toBe(true);
  });
});

describe("PGR book and returns, by hand", () => {
  it("takes common equity net of the Series B preferred until 2024, and book excluding AOCI", () => {
    expect(PGR_YEARS.map(commonEquity)).toEqual([17_737.7, 15_397.1, 19_783.2, 25_591, 30_323].map((x, i) => (i < 3 ? expect.closeTo(x, 9) : x)));
    expect(figures.commonEquity).toBe(30_323 * M);
    expect(figures.bookExAoci).toBe((30_323 - 103) * M);
    expect(bookExAoci(year(2025))).toBe(30_220);
    expect(figures.aoci).toBe(103 * M);
    expect(figures.shares).toBe(586 * M);
    expect(sharesOutstanding(year(2025))).toBe(586);
    // Book value per share: 30,323 ÷ 586.0 = $51.75; excluding AOCI 30,220 ÷ 586.0 = $51.57.
    expect(figures.bookPerShare!.toFixed(2)).toBe("51.75");
    expect(figures.bookExAociPerShare!.toFixed(2)).toBe("51.57");
    // EPS on the base statements' 588.1m diluted shares: 11,308 ÷ 588.1 = $19.23, as filed.
    expect(figures.dilutedShares).toBe(588.1 * M);
    expect(figures.earningsPerShare!.toFixed(2)).toBe("19.23");
    expect(figures.dividendsPerShare).toBe(13.9);
    expect(figures.latest).toEqual({ date: "2025-12-31", label: "FY 2025", isLtm: false });
  });

  it("measures ROE on average common equity: 40.4% for 2025, 37.3% for 2024, 22.0% for 2023, 4.2% for 2022", () => {
    const roe = (fy: number) => year(fy).niCommon / ((commonEquity(year(fy - 1)) + commonEquity(year(fy))) / 2);
    // 11,308 ÷ ((25,591 + 30,323) ÷ 2 = 27,957) = 40.45%.
    expect(figures.roe.averageBook).toBe(27_957 * M);
    expect(figures.roe.returnOnBook).toBeCloseTo(roe(2025), 12);
    // 2021 has no opening year in the fixture: its return is on the closing book, 3,324 ÷ 17,737.7.
    expect(figures.roeYears[0]).toMatchObject({ fiscalYear: 2021, basis: "closing" });
    expect(figures.roeYears[0]!.returnOnBook).toBeCloseTo(3_324 / 17_737.7, 12);
    for (const fy of [2022, 2023, 2024, 2025]) expect(figures.roeYears.find((y) => y.fiscalYear === fy)!.returnOnBook).toBeCloseTo(roe(fy), 12);
    expect(figures.roeYears.map((y) => y.returnOnBook!.toFixed(3))).toEqual(["0.187", "0.042", "0.220", "0.373", "0.404"]);
    // On book excluding AOCI: 11,308 ÷ ((27,014 + 30,220) ÷ 2).
    expect(figures.roeExAoci.returnOnBook).toBeCloseTo(11_308 / ((27_014 + 30_220) / 2), 12);
  });
});

describe("PGR default settings, each from runbook section 9", () => {
  const s = defaults.settings;
  const r2023 = 3_864.8 / ((15_397.1 + 19_783.2) / 2);

  it("values a P&C insurer on book value, with premiums to equity, leading with the excess return", () => {
    expect([s.family, s.equityBasis, s.capitalBasis, s.headline]).toEqual(["pc", "book", "premiumsToEquity", "excessReturn"]);
  });

  it("prices equity by CAPM on the levered peer beta, held at the insurer floor of 9% (CAPM gives 8.39%)", () => {
    expect(0.0501 + 0.8 * 0.0423).toBeLessThan(0.09);
    expect(s.costOfEquity).toBe(0.09);
    expect(defaults.fieldNotes!.costOfEquity).toContain("gives 8.39%; held at the 9.0% floor for insurers");
  });

  it("starts at 2025's earnings with underwriting at the five-year median combined ratio: 19.7%, the median 22.0% and 2025's 40.4% beside it", () => {
    // Sorted: 4.2%, 18.7%, 22.0%, 37.3%, 40.4%: the plain median is 2023's 22.0%, shown beside the starting return.
    expect(results.starting!.median).toBeCloseTo(r2023, 12);
    expect(results.starting!.years).toBe(5);
    expect(results.starting!.latest).toBeCloseTo(figures.roe.returnOnBook!, 12);
    // A P&C insurer: 11,308 + (87.4% − 96.4%) × 81,661 × (1 − 21%) = 11,308 − 5,806 = 5,502, on the average of 2024's
    // 25,591 and 2025's 30,323 of common equity (27,957): 19.7%. Investment income stays at 2025's.
    const cr2025 = derivedCombinedRatio(year(2025));
    const median = derivedCombinedRatio(year(2023));
    const earnings = 11_308 + (cr2025 - median) * 81_661 * (1 - 0.21);
    expect(earnings.toFixed(0)).toBe("5502");
    expect(results.starting!.normalised).toMatchObject({ earnings: 11_308 * M, premiumsEarned: 81_661 * M, averageBook: 27_957 * M, taxRate: 0.21, medianYears: 5 });
    expect(results.starting!.normalised!.combinedRatio).toBeCloseTo(cr2025, 12);
    expect(results.starting!.normalised!.medianCombinedRatio).toBeCloseTo(median, 12);
    expect(results.starting!.method).toBe("normalised");
    expect(s.startingReturn).toBeCloseTo(earnings / 27_957, 12);
    expect(s.startingReturn.toFixed(4)).toBe("0.1968");
  });

  it("caps the terminal ROE at the cost of equity plus five points (half the gap would be 14.3%)", () => {
    const half = s.costOfEquity + 0.5 * (s.startingReturn - s.costOfEquity);
    expect(half.toFixed(4)).toBe("0.1434");
    // At the cap every insurer shares one terminal multiple: (14% − 2.5%) ÷ (9% − 2.5%) = 1.77x book.
    expect(defaults.fieldNotes!.terminalReturn).toContain("shares one terminal multiple, (14.0% − 2.5%) ÷ (9.0% − 2.5%) = 1.77x book value");
    expect(s.terminalReturn).toBeCloseTo(s.costOfEquity + 0.05, 12);
    expect([s.holdYears, s.fadeEndYear, s.growth, s.terminalGrowth]).toEqual([5, 10, 0.025, 0.025]);
  });

  it("holds premiums to equity at its five-year median, 2024's 2.77x", () => {
    const ratios = PGR_YEARS.map((y) => y.premiums / commonEquity(y));
    // 2.50x, 3.20x, 2.97x, 2.77x, 2.69x: the median is 2024's 70,799 ÷ 25,591.
    expect(ratios.map((x) => x.toFixed(2))).toEqual(["2.50", "3.20", "2.97", "2.77", "2.69"]);
    expect(s.capitalTarget).toBeCloseTo(70_799 / 25_591, 12);
    expect(s.addExcessCapital).toBe(true);
  });

  it("notes every default that departs from a plain reading, and beside its setting", () => {
    expect(defaults.notes.length).toBe(7);
    expect(Object.keys(defaults.fieldNotes!).sort()).toEqual(["capitalTarget", "costOfEquity", "equityBasis", "fadeEndYear", "growth", "startingReturn", "terminalReturn"]);
    expect(defaults.fieldNotes!.equityBasis).toContain("AOCI included");
    expect(defaults.fieldNotes!.startingReturn).toContain("no quarter is filed after it");
    expect(defaults.fieldNotes!.startingReturn).toContain(
      "Net income to common 11,308m − 5,806m (premiums earned 81,661m × the 9.0-point gap between the 96.4% median and FY 2025's 87.4%, after 21% tax) = 5,502m",
    );
    expect(defaults.fieldNotes!.startingReturn).toContain("the 5-year median ROE 22.0%");
    expect(defaults.fieldNotes!.terminalReturn).toContain("capped");
    expect(defaults.fieldNotes!.capitalTarget).toContain("2.77x");
  });
});

describe("PGR valuation, every intermediate figure", () => {
  const s = defaults.settings;
  const r = s.costOfEquity;
  const g = 0.025;

  it("measures equity against premiums at the target: $0.81bn above what 2.77x needs, added to the value", () => {
    // Required: 81,661 ÷ (70,799 ÷ 25,591) = 29,517.2; excess 30,323 − 29,517.2 = 805.8.
    const required = 81_661 / (70_799 / 25_591);
    const position = results.capital.position!;
    expect(position.required).toBeCloseTo(required * M, 0);
    expect(position.excess).toBeCloseTo((30_323 - required) * M, 0);
    expect((position.excess / 1e9).toFixed(2)).toBe("0.81");
    expect(position.stated).toBeCloseTo(81_661 / 30_323, 12);
    expect(position.statedTarget).toBe(s.capitalTarget);
    expect(results.capital.excessAdded).toBe(position.excess);
    expect(results.capital.excessPerShare).toBeCloseTo(position.excess / (586 * M), 12);
    expect(results.inputs!.book).toBeCloseTo(required * M, 0);
    expect(results.inputs!.book + results.inputs!.excessCapital).toBeCloseTo(30_323 * M, 0);
  });

  it("values the excess return by hand: ten years, then the justified multiple", () => {
    const er = results.excessReturn;
    if (!er.ok) throw new Error(er.reason);
    const book0 = 30_323 * M - results.capital.excessAdded;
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
    // (14% − 2.5%) ÷ (9% − 2.5%) = 11.5 ÷ 6.5.
    expect(er.terminal.multipleOfBook.toFixed(3)).toBe("1.769");
    expect(er.terminal.presentValueOfExcess / terminal).toBeCloseTo(1, 12);
    expect(er.equityValue / value).toBeCloseTo(1, 12);
    expect(er.perShare).toBeCloseTo(value / (586 * M), 9);
    // Year 1: earnings at the starting ROE on the book the premiums need, 2.5% kept, the rest paid out.
    const y1 = er.years[0]!;
    expect(y1.earnings).toBeCloseTo(s.startingReturn * book0, 0);
    expect(y1.distributions).toBeCloseTo((s.startingReturn - g) * book0, 0);
    expect(er.dividendDiscount.equityValue / er.equityValue).toBeCloseTo(1, 12);
    expect(results.headline.perShare).toBe(er.perShare);
    expect(results.headline.method).toBe("excess return on book value");
    expect(results.headline.perShare!.toFixed(2)).toBe("105.78");
    expect(results.equityPerShare!.toFixed(2)).toBe("51.75");
    // 2.04x book: a 19.7% return for five years on a cost of equity of 9.0% is worth about twice the book.
    expect(er.multipleOfBook!.toFixed(2)).toBe("2.04");
  });

  it("gives the grid and the headline range from it", () => {
    const grid = results.grid!;
    expect(grid.costsOfEquity.map((x) => x.toFixed(5))).toEqual([r - 0.02, r - 0.01, r, r + 0.01, r + 0.02].map((x) => x.toFixed(5)));
    expect(grid.terminalReturns.map((x) => x.toFixed(5))).toEqual([-0.04, -0.02, 0, 0.02, 0.04].map((d) => (s.terminalReturn + d).toFixed(5)));
    expect(grid.perShare[2]![2]).toBeCloseTo(results.headline.perShare!, 6);
    expect(results.headline.low).toBe(grid.perShare[3]![1]);
    expect(results.headline.high).toBe(grid.perShare[1]![3]);
  });

  it("finds the ROE the illustrative $240 price implies, and the multiples at it", () => {
    expect(results.marketValue).toBe(240 * 586 * M);
    const target = results.inputs!.book;
    const closedForm = g + ((240 * 586 * M - results.capital.excessAdded) / target) * (r - g);
    expect(results.impliedReturn).toBeCloseTo(closedForm, 10);
    expect(results.impliedReturn!.toFixed(3)).toBe("0.333");
    expect(results.comps.own.priceToBook).toBeCloseTo(240 / (30_323 / 586), 10);
    expect(results.comps.own.priceToBookExAoci).toBeCloseTo(240 / (30_220 / 586), 10);
    expect(results.comps.own.priceEarnings).toBeCloseTo(240 / (11_308 / 588.1), 10);
    expect(results.comps.own.dividendYield).toBeCloseTo(13.9 / 240, 12);
  });

  it("works the payout: the variable dividend in the $13.90 declared leaves no buyback capacity next year", () => {
    const payout = results.capital.payout!;
    const book0 = results.inputs!.book;
    expect(payout.excessToday).toBeCloseTo(results.capital.excessAdded, 0);
    expect(payout.distributableNextYear).toBeCloseTo((s.startingReturn - g) * book0, 0);
    expect(payout.dividends).toBeCloseTo(13.9 * 586 * M, 0);
    // 806 + (19.7% − 2.5%) × 29,517 = 5,877 against 8,145 of dividends at 2025's rate: nothing left for buybacks.
    const before = results.capital.excessAdded + (s.startingReturn - g) * book0 - 13.9 * 586 * M;
    expect((before / 1e9).toFixed(2)).toBe("-2.27");
    expect(payout.buybacks).toBe(0);
  });

  it("draws the market and excess-return bars, and no comparables or precedents bar without peers or deals", () => {
    const rows = insurerSpec.footballRows(results, context, quote);
    expect(rows.map((row) => row.id)).toEqual(["market", "excessReturn"]);
    expect(rows[1]).toMatchObject({ method: "dcf", label: "Excess return on book", low: results.headline.low, mid: results.headline.perShare, high: results.headline.high });
    expect(results.precedents).toEqual({ deals: 0, family: "pc", priceToBook: null, priceToBookExAoci: null, priceEarnings: null });
  });

  it("puts the value under review at the illustrative price and names the driver", () => {
    const checks = insurerSpec.outputChecks(results, quote);
    expect(checks.map((c) => [c.id, c.ok])).toEqual([
      ["valueToPrice", false],
      ["book", true],
      ["returnOnEquity", true],
      ["combinedRatio", true],
      ["capital", true],
      ["dividendDiscount", true],
    ]);
    // $105.78 ÷ $240 = 0.44x: the normalised ROE fading to 14.0% against the 33.3% the price implies.
    expect(checks[0]!.message).toContain("0.44x the share price");
    expect(checks[0]!.message).toContain("the default ROE of 19.7% fading to 14.0% against the 33.3% the price implies at a 9.0% cost of equity");
    expect(checks[3]!.message).toContain("agrees with the 87.4% the company tags");
    // ROE excluding AOCI 11,308 ÷ ((27,014 + 30,220) ÷ 2) = 39.5%, above the 20% a P&C insurer earns through the cycle;
    // the check passes because the value starts from the normalised 19.7%, within it.
    expect(checks[2]!.message).toContain("ROE excluding AOCI of 39.5% over FY 2025 is above the 20% a property and casualty insurer earns through the cycle: a peak year's return. The value does not start from it");
  });

  it("reads the filing check's 13 figures from the last fiscal year", () => {
    const read = Object.fromEntries(insurerSpec.filingCheckFigures.map((f) => [f.id, f.read(company)?.value ?? null]));
    expect(insurerSpec.filingCheckFigures).toHaveLength(13);
    expect(read).toEqual({
      premiumsEarned: 81_661 * M,
      claimsIncurred: 53_959 * M,
      acquisitionCosts: 6_096 * M,
      netInvestmentIncome: 3_549 * M,
      netIncomeToCommon: 11_308 * M,
      dilutedShares: 588.1 * M,
      dilutedEps: 19.23,
      totalAssets: 123_039 * M,
      investments: 97_373 * M,
      reserves: 43_310 * M,
      commonEquity: 30_323 * M,
      aoci: 103 * M,
      combinedRatio: 0.874,
    });
  });

  it("matches the saved golden in full", () => {
    expectMatchesGolden("insurer/pgr-defaults", defaults);
    // Preserve every original result. Check the added discount-rate scenarios
    // independently via dividends ((ROE − 2.5%) × opening book) discounted
    // over ten years plus the Gordon value of the year eleven distribution.
    const { rateRisk, ...unchanged } = results;
    expectMatchesGolden("insurer/pgr-results", unchanged);
    expect(rateRisk.bound).toBe("floor");
    expect(rateRisk.raw.rate).toBeCloseTo(0.08394, 12);
    expect(rateRisk.raw.perShare).toBeCloseTo(115.27441547748563, 9);
    expect(rateRisk.lower.perShare).toBeCloseTo(122.53702400246266, 9);
    expect(rateRisk.higher.perShare).toBeCloseTo(93.37271727847835, 9);
    expectMatchesGolden("insurer/pgr-page", {
      headline: insurerSpec.headline(results),
      football: insurerSpec.footballRows(results, context, quote),
      checks: insurerSpec.outputChecks(results, quote),
      memo: insurerSpec.memoFacts(results, company, quote),
      share: insurerSpec.shareFigures(company, results, quote),
      peer: insurerSpec.peerFigures(company, 240),
      filing: Object.fromEntries(insurerSpec.filingCheckFigures.map((f) => [f.id, f.read(company)])),
    });
  });
});
