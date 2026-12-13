import { describe, expect, it } from "vitest";
import {
  capitalAgainstTarget,
  capitalAdded,
  capitalTarget,
  chargeOffHistory,
  costOfEquityByTerminalReturn,
  creditStress,
  fitLine,
  impliedFlatReturn,
  multipleOnLine,
  payoutCapacity,
  peerRange,
  returnInYear,
  returnOnAverageBook,
  returnsOnAverageBook,
  startingReturn,
  stepsAround,
  valueExcessReturn,
  type ExcessReturnInputs,
  type ExcessReturnValuation,
} from "@/engines/equity";

const BASE: ExcessReturnInputs = {
  book: 100e9,
  excessCapital: 0,
  shares: 1e9,
  costOfEquity: 0.1,
  startingReturn: 0.15,
  terminalReturn: 0.12,
  holdYears: 5,
  fadeEndYear: 10,
  growth: 0.025,
  terminalGrowth: 0.025,
};

const valued = (inputs: ExcessReturnInputs): ExcessReturnValuation => {
  const result = valueExcessReturn(inputs);
  if (!result.ok) throw new Error(result.reason);
  return result;
};

describe("excess return: plan section 8 invariants", () => {
  it("rejects floating-point noise at equal terminal rates while allowing positive stress spreads", () => {
    expect(valueExcessReturn({ ...BASE, costOfEquity: 0.025 - 0.01, terminalGrowth: 0.015 }).ok).toBe(false);
    expect(valueExcessReturn({ ...BASE, costOfEquity: 0.0251 - 0.01, terminalGrowth: 0.015 }).ok).toBe(true);
  });

  it("equals book when the return on book equals the cost of equity, excess capital included", () => {
    for (const excessCapital of [0, 7e9, -3e9]) {
      const result = valued({ ...BASE, excessCapital, startingReturn: 0.1, terminalReturn: 0.1 });
      expect(result.equityValue).toBeCloseTo(BASE.book + excessCapital, 0);
      expect(result.multipleOfBook).toBeCloseTo(1, 12);
      expect(result.presentValueOfExcessReturns).toBeCloseTo(0, 0);
    }
  });

  it("gives the Gordon formula on the dividend discount at a constant return and growth", () => {
    for (const roe of [0.06, 0.12, 0.2]) {
      const result = valued({ ...BASE, startingReturn: roe, terminalReturn: roe });
      // D1 = (ROE − g) × B0, growing at g, discounted at r: D1 ÷ (r − g).
      const gordon = ((roe - 0.025) * BASE.book) / (0.1 - 0.025);
      expect(result.dividendDiscount.equityValue / gordon).toBeCloseTo(1, 12);
      expect(result.equityValue / gordon).toBeCloseTo(1, 12);
      expect(result.years.every((y) => Math.abs(y.distributions - (roe - 0.025) * y.openingBook) < 1)).toBe(true);
    }
  });

  it("agrees with the dividend discount on the same forecast whatever the fade, growth and excess", () => {
    const cases: Partial<ExcessReturnInputs>[] = [
      {},
      { growth: 0.06, terminalGrowth: 0.02, excessCapital: 5e9 },
      { startingReturn: 0.05, terminalReturn: 0.09, holdYears: 2, fadeEndYear: 7 },
      { holdYears: 0, fadeEndYear: 1 },
      { holdYears: 10, fadeEndYear: 10 },
    ];
    for (const change of cases) {
      const result = valued({ ...BASE, ...change });
      expect(result.dividendDiscount.equityValue / result.equityValue).toBeCloseTo(1, 12);
      expect(result.dividendDiscount.perShare! / result.perShare!).toBeCloseTo(1, 12);
    }
  });

  it("holds the starting return to the hold, then fades in a straight line to the terminal return", () => {
    const at = (year: number) => returnInYear(year, BASE);
    expect([1, 2, 3, 4, 5].map(at)).toEqual([0.15, 0.15, 0.15, 0.15, 0.15]);
    expect(at(6)).toBeCloseTo(0.15 - 0.2 * 0.03, 12);
    expect(at(8)).toBeCloseTo(0.15 - 0.6 * 0.03, 12);
    expect(at(10)).toBe(0.12);
    expect(at(14)).toBe(0.12);
  });

  it("values each year by hand: excess return, book roll and the justified terminal multiple", () => {
    const result = valued(BASE);
    const r = 0.1;
    let book = BASE.book;
    let pv = 0;
    for (let t = 1; t <= 10; t += 1) {
      const roe = returnInYear(t, BASE);
      const year = result.years[t - 1]!;
      expect(year.openingBook).toBeCloseTo(book, 0);
      expect(year.earnings).toBeCloseTo(roe * book, 0);
      expect(year.retained).toBeCloseTo(0.025 * book, 0);
      expect(year.excessReturn).toBeCloseTo((roe - r) * book, 0);
      pv += ((roe - r) * book) / (1 + r) ** t;
      book *= 1.025;
    }
    expect(result.presentValueOfExcessReturns).toBeCloseTo(pv, 0);
    const multiple = (0.12 - 0.025) / (0.1 - 0.025);
    expect(result.terminal.multipleOfBook).toBeCloseTo(multiple, 12);
    expect(result.terminal.book).toBeCloseTo(book, 0);
    expect(result.terminal.presentValueOfExcess).toBeCloseTo(((multiple - 1) * book) / 1.1 ** 10, 0);
    expect(result.equityValue).toBeCloseTo(BASE.book + pv + ((multiple - 1) * book) / 1.1 ** 10, 0);
    expect(result.perShare).toBeCloseTo(result.equityValue / 1e9, 9);
  });

  it("refuses a cost of equity at or below terminal growth, no book, or a fade that ends before the hold", () => {
    expect(valueExcessReturn({ ...BASE, costOfEquity: 0.025 }).ok).toBe(false);
    expect(valueExcessReturn({ ...BASE, book: 0 }).ok).toBe(false);
    expect(valueExcessReturn({ ...BASE, holdYears: 6, fadeEndYear: 5 }).ok).toBe(false);
    expect(valueExcessReturn({ ...BASE, startingReturn: Number.NaN }).ok).toBe(false);
  });

  it("finds the flat return the market value implies, and values back to that market value", () => {
    for (const marketValue of [80e9, 150e9, 260e9]) {
      const implied = impliedFlatReturn({ ...BASE, excessCapital: 4e9 }, marketValue)!;
      const back = valued({ ...BASE, excessCapital: 4e9, startingReturn: implied, terminalReturn: implied });
      expect(back.equityValue / marketValue).toBeCloseTo(1, 10);
    }
    // At book, the flat return is the cost of equity.
    expect(impliedFlatReturn(BASE, BASE.book)).toBeCloseTo(0.1, 12);
  });
});

describe("the cost-of-equity by terminal-return grid moves the right way on every axis", () => {
  const grid = costOfEquityByTerminalReturn(BASE, stepsAround(0.1, 0.01, 2), stepsAround(0.12, 0.02, 2));

  it("is centred on the settings", () => {
    expect(grid.costsOfEquity).toEqual([0.08, 0.09, 0.1, 0.11, 0.12]);
    expect(grid.terminalReturns).toEqual([0.08, 0.1, 0.12, 0.14, 0.16]);
    expect(grid.perShare[2]![2]).toBeCloseTo(valued(BASE).perShare!, 9);
  });

  it("falls as the cost of equity rises and rises with the terminal return", () => {
    for (let i = 0; i < 5; i += 1) {
      for (let j = 0; j < 5; j += 1) {
        if (i > 0) expect(grid.perShare[i]![j]!).toBeLessThan(grid.perShare[i - 1]![j]!);
        if (j > 0) expect(grid.perShare[i]![j]!).toBeGreaterThan(grid.perShare[i]![j - 1]!);
      }
    }
  });

  it("rises with the starting return, with growth when the return beats the cost of equity, and with excess capital", () => {
    const at = (change: Partial<ExcessReturnInputs>) => valued({ ...BASE, ...change }).equityValue;
    expect(at({ startingReturn: 0.17 })).toBeGreaterThan(at({}));
    expect(at({ growth: 0.05 })).toBeGreaterThan(at({}));
    expect(at({ startingReturn: 0.07, terminalReturn: 0.08, growth: 0.05 })).toBeLessThan(at({ startingReturn: 0.07, terminalReturn: 0.08 }));
    expect(at({ excessCapital: 1e9 }) - at({})).toBeCloseTo(1e9, 0);
    expect(at({ holdYears: 8 })).toBeGreaterThan(at({}));
  });
});

describe("returns on average book and the starting return", () => {
  it("averages opening and closing book, and uses the closing book for the first year", () => {
    const years = returnsOnAverageBook([
      { date: "2023-12-31", fiscalYear: 2023, earnings: 10, book: 100 },
      { date: "2024-12-31", fiscalYear: 2024, earnings: 12, book: 120 },
      { date: "2025-12-31", fiscalYear: 2025, earnings: null, book: 130 },
    ]);
    expect(years.map((y) => y.basis)).toEqual(["closing", "average", "average"]);
    expect(years[0]!.returnOnBook).toBeCloseTo(0.1, 12);
    expect(years[1]!.returnOnBook).toBeCloseTo(12 / 110, 12);
    expect(years[2]!.returnOnBook).toBeNull();
  });

  it("reads no return on a book that is not positive at either end: an average across a sign change is not a base", () => {
    // Rocket's 2025: −68m on an average of −525m and 10,063m of tangible equity, across the Up-C collapse.
    const years = returnsOnAverageBook([
      { date: "2024-12-31", fiscalYear: 2024, earnings: 30, book: -525 },
      { date: "2025-12-31", fiscalYear: 2025, earnings: -68, book: 10_063 },
      { date: "2026-12-31", fiscalYear: 2026, earnings: 1_304, book: 11_744 },
    ]);
    expect(years.map((y) => y.returnOnBook)).toEqual([null, null, 1_304 / ((10_063 + 11_744) / 2)]);
    expect(years[1]!.averageBook).toBe((10_063 - 525) / 2);
    // A positive average over a negative closing book is no return either.
    expect(returnOnAverageBook({ date: "2025-12-31", fiscalYear: 2025, earnings: 5, book: -10 }, 100).returnOnBook).toBeNull();
    expect(startingReturn(years[2]!.returnOnBook, years.map((y) => y.returnOnBook), 3).value).toBe(years[2]!.returnOnBook);
  });

  it("averages the latest return with the median of the last three fiscal years", () => {
    const start = startingReturn(0.2, [0.1, 0.3, 0.18, 0.22], 3);
    expect(start).toMatchObject({ latest: 0.2, median: 0.22, years: 3 });
    expect(start.value).toBeCloseTo(0.21, 12);
    expect(startingReturn(null, [0.1, 0.12], 3).value).toBeCloseTo(0.11, 12);
    expect(startingReturn(0.14, [], 3).value).toBe(0.14);
  });
});

describe("capital against a target, and the payout it allows", () => {
  it("targets the requirement plus a point, never below 10%; 10% without a requirement or where leverage binds", () => {
    // The own average is a label only: a bank that built capital is not held to it.
    expect(capitalTarget([0.2, 0.13, 0.14, 0.15], null)).toMatchObject({ ownAverage: 0.14, required: null, target: 0.1, setBy: "floor" });
    expect(capitalTarget([0.15, 0.15, 0.15], 0.115)).toMatchObject({ target: expect.closeTo(0.125, 12), fromRequired: expect.closeTo(0.125, 12), setBy: "required" });
    expect(capitalTarget([0.11, 0.11], 0.07)).toMatchObject({ target: 0.1, fromRequired: expect.closeTo(0.08, 12), setBy: "floor" });
    expect(capitalTarget([0.3, 0.28], 0.07, { leverageBinds: true })).toMatchObject({ required: null, target: 0.1, setBy: "leverage" });
    expect(capitalTarget([null, null], null)).toMatchObject({ ownAverage: null, target: 0.1, setBy: "floor" });
  });

  it("adds capital above the target in full, and takes a shortfall off only as far as CET1 is below the requirement", () => {
    const base = 1_000;
    // Held 140 against a 125 target: 15 added.
    expect(capitalAdded(140 - 125, 140, base, 0.115)).toBe(15);
    // Held 120: 5 short of the target but above the 115 requirement: nothing taken off.
    expect(capitalAdded(120 - 125, 120, base, 0.115)).toBe(0);
    // Held 110: 15 short of the target, 5 short of the requirement: 5 taken off.
    expect(capitalAdded(110 - 125, 110, base, 0.115)).toBeCloseTo(-5, 12);
    // No requirement known: no shortfall is taken off.
    expect(capitalAdded(90 - 100, 90, base, null)).toBe(0);
  });

  it("measures the excess over the target on the base, and the buybacks next year's earnings allow", () => {
    const position = capitalAgainstTarget(30, 200, 0.12)!;
    expect(position.ratio).toBeCloseTo(0.15, 12);
    expect(position.required).toBeCloseTo(24, 12);
    expect(position.excess).toBeCloseTo(6, 12);
    expect(capitalAgainstTarget(30, 0, 0.12)).toBeNull();
    const payout = payoutCapacity({ excess: 6, distributableNextYear: 10, dividends: 4, marketValue: 240, price: 12 });
    expect(payout).toEqual({ excessToday: 6, distributableNextYear: 10, dividends: 4, buybacks: 12, shareOfMarketValue: 0.05, sharesRetired: 1 });
    expect(payoutCapacity({ excess: -6, distributableNextYear: 10, dividends: 4, marketValue: null, price: null }).buybacks).toBe(6);
  });
});

describe("charge-offs and the credit stress", () => {
  it("measures net charge-offs over average loans and the peak of the last five years", () => {
    const history = chargeOffHistory([
      { fiscalYear: 2019, netChargeOffs: 50, loans: 1000 },
      { fiscalYear: 2020, netChargeOffs: 30, loans: 1000 },
      { fiscalYear: 2021, netChargeOffs: 10, loans: 1000 },
      { fiscalYear: 2022, netChargeOffs: 12, loans: 1400 },
      { fiscalYear: 2023, netChargeOffs: null, loans: 1500 },
      { fiscalYear: 2024, netChargeOffs: 20, loans: 1500 },
      { fiscalYear: 2025, netChargeOffs: 25, loans: 1500 },
    ]);
    expect(history.rates[0]).toMatchObject({ fiscalYear: 2019, rate: 0.05, basis: "closing" });
    expect(history.rates[3]!.averageLoans).toBe(1200);
    // The last five measured years are 2020, 2021, 2022, 2024 and 2025: 2019's 5% has rolled out.
    expect(history.years).toBe(5);
    expect(history.peak).toMatchObject({ fiscalYear: 2020, rate: 0.03 });
  });

  it("charges multiples of the peak rate in place of the provision, never less, and takes the after-tax cost from CET1", () => {
    const cases = creditStress({ peakRate: 0.01, loans: 1000, provision: 15, netIncomeToCommon: 50, taxRate: 0.25, cet1Capital: 120, riskWeightedAssets: 1000, targetRatio: 0.11, requiredRatio: 0.1, multiples: [1, 2, 3] });
    expect(cases.map((c) => c.creditCost)).toEqual([10, 20, 30]);
    expect(cases.map((c) => c.additionalBeforeTax)).toEqual([0, 5, 15]);
    expect(cases[2]!.additionalAfterTax).toBeCloseTo(11.25, 12);
    expect(cases[2]!.netIncomeToCommon).toBeCloseTo(38.75, 12);
    expect(cases[2]!.earningsChange).toBeCloseTo(-0.225, 12);
    expect(cases[2]!.cet1RatioAfter).toBeCloseTo(0.10875, 12);
    expect(cases[2]!.cet1RatioChange).toBeCloseTo(-0.01125, 12);
    expect(cases.map((c) => c.aboveTarget)).toEqual([true, true, false]);
    expect(cases.map((c) => c.aboveRequired)).toEqual([true, true, true]);
    // Worse with every multiple.
    expect(cases[1]!.cet1RatioAfter!).toBeLessThan(cases[0]!.cet1RatioAfter!);
  });
});

describe("price against book and return across peers", () => {
  it("fits the line exactly through collinear points, and reads the company against it", () => {
    const points = [0.08, 0.1, 0.12, 0.16, 0.2].map((x, i) => ({ ticker: `P${i}`, x, y: 0.2 + 10 * x }));
    const fit = fitLine(points)!;
    expect(fit.slope).toBeCloseTo(10, 10);
    expect(fit.intercept).toBeCloseTo(0.2, 10);
    expect(fit.rSquared).toBeCloseTo(1, 10);
    const on = multipleOnLine(points, 0.15, 2.0)!;
    expect(on.fitted).toBeCloseTo(1.7, 10);
    expect(on.residual).toBeCloseTo(0.3, 10);
    expect(fitLine(points.slice(0, 3))).toBeNull();
    expect(fitLine(points.map((p) => ({ ...p, x: 0.1 })))).toBeNull();
  });

  it("applies a peer multiple's quartiles to the company's own figure, with at least three peers", () => {
    const range = peerRange([1, 2, 3, null, -1], 10)!;
    expect([range.low, range.mid, range.high]).toEqual([15, 20, 25]);
    expect(peerRange([1, 2], 10)).toBeNull();
    expect(peerRange([1, 2, 3], -5)).toBeNull();
  });
});
