// The REIT engine's invariants (plan section 8): NAV falls as the cap rate rises and rises with NOI growth on every
// cell of the grid; the dividend discount equals Gordon's formula when growth is constant; AFFO is at or below FFO;
// NAV at the implied cap rate is the price; the comparables move the right way; no clock, no network.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adjustedFundsFromOperations,
  capRateRange,
  dividendDiscount,
  enterpriseRange,
  fundsFromOperations,
  impliedCapRate,
  ladderOfYears,
  maturityLadder,
  navClaims,
  navGrid,
  netAssetValue,
  peerRange,
  stepsAround,
  valueReit,
  yieldRange,
  type ReitFigures,
  type ReitValuationInputs,
} from "@/engines/reit";

/** A plain REIT in round numbers: NOI 500, debt 3,000, 100 shares and 10 units. */
const figures = (over: Partial<ReitFigures> = {}): ReitFigures => ({
  rentalRevenue: 700,
  propertyOperatingCosts: 200,
  noi: 500,
  generalAndAdministrative: null,
  netIncomeToCommon: 250,
  realEstateDepreciation: 200,
  gainsOnSale: 30,
  impairments: 10,
  netIncomeToUnits: 20,
  straightLineRent: 15,
  recurringCapex: null,
  ebitda: 480,
  interestExpense: 120,
  dividendsPerShare: 3,
  cash: 100,
  totalAssets: 9_000,
  totalLiabilities: 3_400,
  totalDebt: 3_000,
  goodwill: 50,
  intangibleAssets: 50,
  realEstateAtCost: 10_000,
  accumulatedDepreciation: 2_000,
  realEstateNet: 8_000,
  developmentAtCost: 400,
  incomeInvestments: null,
  preferred: 100,
  noncontrollingInterests: 300,
  temporaryEquity: 20,
  partnershipInterest: 200,
  commonEquity: 5_000,
  shares: 100,
  partnershipUnits: 10,
  ...over,
});

const inputs = (over: Partial<ReitValuationInputs> = {}): ReitValuationInputs => ({
  figures: figures(),
  trailing: { noiGrowth: 0.05, ffoGrowth: 0.04 },
  maturities: ladderOfYears({ year1: 300, year2: 400, year3: 500, year4: 600, year5: 700, after: 500 }),
  price: 60,
  assumptions: { capRate: 0.06, noiGrowth: 0.03, recurringCapexShare: 0.1, costOfEquity: 0.09, dividendGrowth: 0.03, forecastYears: 5, terminalGrowth: 0.025, payoutRatio: null },
  peers: [],
  deals: [],
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe("FFO and AFFO", () => {
  it("follows the Nareit bridge and sums it", () => {
    const ffo = fundsFromOperations(figures());
    expect(ffo.ffo).toBe(250 + 200 - 30 + 10 + 20);
    expect(ffo.bridge.reduce((sum, line) => sum + line.amount, 0)).toBe(ffo.ffo);
  });

  it("puts AFFO at or below FFO whenever straight-line rent and recurring capital expenditure are not negative", () => {
    for (const straightLineRent of [0, 5, 50, null]) {
      for (const share of [0, 0.05, 0.2]) {
        for (const recurringCapex of [null, 0, 40]) {
          const f = figures({ straightLineRent, recurringCapex });
          const ffo = fundsFromOperations(f).ffo!;
          const affo = adjustedFundsFromOperations(ffo, f, share);
          expect(affo.affo!).toBeLessThanOrEqual(ffo);
          expect(affo.recurringCapexBasis).toBe(recurringCapex === null ? "shareOfNoi" : "tagged");
        }
      }
    }
  });

  it("fails with a reason, not a number, when a line it needs is missing", () => {
    expect(fundsFromOperations(figures({ netIncomeToCommon: null }))).toMatchObject({ ok: false, ffo: null });
    expect(fundsFromOperations(figures({ realEstateDepreciation: null }))).toMatchObject({ ok: false, ffo: null });
    expect(adjustedFundsFromOperations(100, figures({ noi: null, recurringCapex: null }), 0.1)).toMatchObject({ ok: false, affo: null });
  });
});

describe("net asset value", () => {
  const { claims } = navClaims(figures());

  it("counts other assets, other liabilities and the other noncontrolling interests at book", () => {
    // Other assets: 9,000 − 100 − (10,000 − 2,000) − 50 − 50 = 800. Other liabilities: 3,400 − 3,000 = 400.
    // Other noncontrolling: 300 + 20 − the units' 200 = 120.
    expect(claims).toMatchObject({ developmentAtCost: 400, cash: 100, otherAssets: 800, debt: 3_000, otherLiabilities: 400, preferred: 100, otherNoncontrolling: 120, sharesAndUnits: 110 });
    const nav = netAssetValue(500, claims, 0.05, 0.02);
    expect(nav.perShare).toBeCloseTo((510 / 0.05 + 400 + 100 + 800 - 3_000 - 400 - 100 - 120) / 110, 12);
  });

  it("takes the units' book pro rata to common equity where it is not filed", () => {
    // Units' book: common equity 1,000 × 10 units ÷ 100 shares = 100; other noncontrolling 300 + 20 − 100 = 220.
    const pro = navClaims(figures({ partnershipInterest: null, commonEquity: 1_000 })).claims!;
    expect(pro.otherNoncontrolling).toBeCloseTo(220, 12);
    // Never below nothing: with the units' share of equity above all the noncontrolling interests, none are taken off.
    expect(navClaims(figures({ partnershipInterest: null })).claims!.otherNoncontrolling).toBe(0);
  });

  it("falls as the cap rate rises, at every growth", () => {
    for (const growth of [-0.02, 0, 0.03, 0.08]) {
      let before = Infinity;
      for (let cap = 0.02; cap <= 0.15; cap += 0.0025) {
        const perShare = netAssetValue(500, claims, cap, growth).perShare!;
        expect(perShare).toBeLessThan(before);
        before = perShare;
      }
    }
  });

  it("moves the right way on both axes of the grid", () => {
    const grid = navGrid(500, claims, stepsAround(0.06, 0.0025, 2), stepsAround(0.03, 0.01, 1));
    expect(grid.capRates).toHaveLength(5);
    expect(grid.growths).toHaveLength(3);
    for (let i = 0; i < grid.growths.length; i += 1) {
      for (let j = 0; j < grid.capRates.length; j += 1) {
        const cell = grid.perShare[i]![j]!;
        if (j > 0) expect(cell).toBeLessThan(grid.perShare[i]![j - 1]!); // higher cap rate, lower NAV
        if (i > 0) expect(cell).toBeGreaterThan(grid.perShare[i - 1]![j]!); // higher growth, higher NAV
      }
    }
  });

  it("gives back the price at the cap rate the price implies, with no growth", () => {
    for (const price of [20, 45, 60, 90]) {
      const implied = impliedCapRate(500, claims, price)!;
      expect(netAssetValue(500, claims, implied, 0).perShare).toBeCloseTo(price, 9);
    }
    // A REIT whose other assets exceed the price leaves nothing for the properties.
    const rich = navClaims(figures({ cash: 9_000, totalAssets: 18_000 })).claims!;
    expect(impliedCapRate(500, rich, 10)).toBeNull();
  });

  it("refuses without NOI, a share count or the debt", () => {
    expect(netAssetValue(null, claims, 0.06, 0.03).ok).toBe(false);
    expect(netAssetValue(-5, claims, 0.06, 0.03).ok).toBe(false);
    expect(navClaims(figures({ shares: null })).claims).toBeNull();
    expect(navClaims(figures({ totalDebt: null })).claims).toBeNull();
  });
});

describe("the dividend discount", () => {
  it("equals Gordon's formula when growth is constant", () => {
    for (const [g, ke] of [
      [0.02, 0.08],
      [0.025, 0.09],
      [0.03, 0.12],
    ] as const) {
      const result = dividendDiscount({ ffoPerShare: 5, payoutRatio: 0.7, growth: g, years: 5, terminalGrowth: g, costOfEquity: ke });
      expect(result.perShare).toBeCloseTo((5 * (1 + g) * 0.7) / (ke - g), 9);
    }
  });

  it("rises with growth and falls with the cost of equity", () => {
    const at = (growth: number, costOfEquity: number) => dividendDiscount({ ffoPerShare: 5, payoutRatio: 0.7, growth, years: 5, terminalGrowth: 0.025, costOfEquity }).perShare!;
    expect(at(0.05, 0.09)).toBeGreaterThan(at(0.03, 0.09));
    expect(at(0.03, 0.1)).toBeLessThan(at(0.03, 0.09));
  });

  it("refuses when the cost of equity is not above terminal growth, or there is no payout", () => {
    expect(dividendDiscount({ ffoPerShare: 5, payoutRatio: 0.7, growth: 0.03, years: 5, terminalGrowth: 0.09, costOfEquity: 0.09 }).ok).toBe(false);
    expect(dividendDiscount({ ffoPerShare: 5, payoutRatio: null, growth: 0.03, years: 5, terminalGrowth: 0.025, costOfEquity: 0.09 }).ok).toBe(false);
  });
});

describe("the comparables", () => {
  it("need three peers", () => {
    expect(peerRange([15, 18], 4)).toBeNull();
    expect(peerRange([15, 18, 20], 4)).toMatchObject({ mid: 72 });
  });

  it("move the right way: higher multiples and lower yields and cap rates give a higher value", () => {
    const low = peerRange([10, 12, 14], 4)!;
    const high = peerRange([16, 18, 20], 4)!;
    expect(high.mid).toBeGreaterThan(low.mid);
    expect(yieldRange([0.03, 0.035, 0.04], 3)!.mid).toBeGreaterThan(yieldRange([0.05, 0.055, 0.06], 3)!.mid);
    const { claims } = navClaims(figures());
    const navAt = (cap: number) => netAssetValue(500, claims, cap, 0.03).perShare;
    const tight = capRateRange([0.045, 0.05, 0.055], navAt)!;
    const wide = capRateRange([0.065, 0.07, 0.075], navAt)!;
    expect(tight.mid).toBeGreaterThan(wide.mid);
    expect(tight.low).toBeLessThanOrEqual(tight.high);
    const ev = enterpriseRange([14, 16, 18], 480, 3_120, 110)!;
    expect(ev.mid).toBeCloseTo((16 * 480 - 3_120) / 110, 12);
    expect(ev.low).toBeLessThan(ev.high);
  });

  it("are not drawn with no peers or deals", () => {
    const v = valueReit(inputs());
    expect(Object.values(v.comps).filter((range) => range && !Array.isArray(range))).toEqual([]);
    expect(v.precedents).toMatchObject({ deals: 0, capRate: null, priceToFfo: null });
  });
});

describe("the debt ladder", () => {
  it("shares out the principal and counts what falls due within two years", () => {
    const ladder = maturityLadder(ladderOfYears({ year1: 300, year2: 400, year3: 500, year4: 600, year5: 700, after: 500 }), 2_950);
    expect(ladder.total).toBe(3_000);
    expect(ladder.rungs.reduce((sum, rung) => sum + rung.share!, 0)).toBeCloseTo(1, 12);
    expect(ladder.dueWithinTwoYears).toBeCloseTo(700 / 3_000, 12);
  });

  it("is empty, not zero, when no maturity is filed", () => {
    const ladder = maturityLadder(ladderOfYears({ year1: null, year2: null, year3: null, year4: null, year5: null, after: null }), 2_950);
    expect(ladder.ok).toBe(false);
  });
});

describe("valueReit", () => {
  it("is pure: no clock, no network, the same answer twice", () => {
    const now = vi.spyOn(Date, "now");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const first = valueReit(inputs());
    const second = valueReit(inputs());
    expect(second).toEqual(first);
    expect(now).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("brackets the NAV with the cap rate 50bp either side, and the grid's centre is the NAV", () => {
    const v = valueReit(inputs());
    expect(v.navRange.low!).toBeLessThan(v.nav.perShare!);
    expect(v.navRange.high!).toBeGreaterThan(v.nav.perShare!);
    expect(v.capRate.grid.perShare[1]![2]).toBeCloseTo(v.nav.perShare!, 12);
    expect(v.capRate.byCapRate[2]!.perShare).toBeCloseTo(v.nav.perShare!, 12);
  });

  it("puts the NAV and the implied cap rate on one NOI: at its own implied cap rate the NAV is the price, whatever the growth", () => {
    for (const noiGrowth of [-0.05, 0, 0.03, 0.08]) {
      const assumptions = { ...inputs().assumptions, noiGrowth };
      const implied = valueReit(inputs({ assumptions })).impliedCapRate!;
      const atImplied = valueReit(inputs({ assumptions: { ...assumptions, capRate: implied } }));
      expect(atImplied.nav.perShare).toBeCloseTo(60, 9);
      expect(atImplied.multiples.priceToNav).toBeCloseTo(1, 9);
      // The growth moves only the grid's rows, a year's growth (at least a point) either side of in-place NOI.
      expect(atImplied.capRate.grid.growths).toEqual([-Math.max(Math.abs(noiGrowth), 0.01), 0, Math.max(Math.abs(noiGrowth), 0.01)]);
    }
    // The NOI given for the NAV is the one the implied cap rate is taken on too.
    const runRate = valueReit(inputs({ navNoi: 600 }));
    expect(runRate.nav.capitalisedNoi).toBe(600);
    expect(runRate.impliedCapRate).toBeCloseTo((600 / 500) * valueReit(inputs()).impliedCapRate!, 12);
  });

  it("capitalises general and administrative at the cap rate and takes it off, and the implied cap rate is struck after it", () => {
    const withGa = inputs({ figures: figures({ generalAndAdministrative: 40 }) });
    const v = valueReit(withGa);
    const without = valueReit(inputs());
    expect(v.nav.capitalisedGa).toBeCloseTo(40 / 0.06, 9);
    expect(v.nav.netAssetValue! - without.nav.netAssetValue!).toBeCloseTo(-40 / 0.06, 9);
    expect(v.nav.bridge.reduce((sum, line) => sum + line.amount, 0)).toBeCloseTo(v.nav.netAssetValue!, 9);
    expect(v.impliedCapRate).toBeCloseTo((460 / 500) * without.impliedCapRate!, 12);
    // At its own implied cap rate the NAV is still the price; the run rate's G&A replaces the figures' where given.
    const atImplied = valueReit({ ...withGa, assumptions: { ...withGa.assumptions, capRate: v.impliedCapRate! } });
    expect(atImplied.nav.perShare).toBeCloseTo(60, 9);
    expect(valueReit({ ...withGa, navGa: 80 }).nav.capitalisedGa).toBeCloseTo(80 / 0.06, 9);
    // The grid's rows move NOI, not G&A.
    expect(v.capRate.grid.perShare[1]![2]).toBeCloseTo(v.nav.perShare!, 12);
  });

  it("works without a price: no multiples, the NAV still found", () => {
    const v = valueReit(inputs({ price: null }));
    expect(v.nav.ok).toBe(true);
    expect(v.impliedCapRate).toBeNull();
    expect(v.multiples).toMatchObject({ priceToFfo: null, priceToAffo: null, priceToNav: null, evToEbitda: null, dividendYield: null, impliedCapRate: null });
    expect(v.multiples.debtToGrossAssets).not.toBeNull();
  });

  it("draws comparables and deals from three of each", () => {
    const peers = [12, 14, 16].map((p, i) => ({ ticker: `P${i}`, figures: { priceToFfo: p, priceToAffo: p + 4, evToEbitda: p + 2, impliedCapRate: 0.05 + i * 0.005, dividendYield: 0.04, priceToNav: 1 } }));
    const deals = [0.05, 0.055, 0.06].map((capRate) => ({ capRate, priceToFfo: 15 }));
    const v = valueReit(inputs({ peers, deals }));
    expect(v.comps.priceToFfo!.mid).toBeCloseTo(14 * v.perShare.ffo!, 12);
    // On in-place NOI, the basis the peers' and deals' cap rates are on: no growth.
    expect(v.comps.impliedCapRate!.mid).toBeCloseTo(netAssetValue(500, v.claims, 0.055).perShare!, 12);
    expect(v.precedents.capRate!.mid).toBeCloseTo(netAssetValue(500, v.claims, 0.055).perShare!, 12);
    expect(v.precedents.priceToFfo!.mid).toBeCloseTo(15 * v.perShare.ffo!, 12);
  });
  it("puts P/FFO, the payout, the FFO dividend discount and the peers' and deals' P/FFO on reported FFO a share where given", () => {
    const peers = [12, 14, 16].map((p, i) => ({ ticker: `P${i}`, figures: { priceToFfo: p } }));
    const deals = [0.05, 0.055, 0.06].map((capRate) => ({ capRate, priceToFfo: 15 }));
    const derived = valueReit(inputs({ peers, deals }));
    const reported = valueReit(inputs({ peers, deals, ffoPerShare: derived.perShare.ffo! * 1.1 }));
    expect(derived.perShare.ffoBasis).toBe("derived");
    expect(reported.perShare).toMatchObject({ ffoBasis: "reported", ffoDerived: derived.perShare.ffo });
    expect(reported.perShare.ffo).toBeCloseTo(derived.perShare.ffo! * 1.1, 12);
    expect(reported.multiples.priceToFfo).toBeCloseTo(derived.multiples.priceToFfo! / 1.1, 12);
    expect(reported.multiples.payoutRatio).toBeCloseTo(derived.multiples.payoutRatio! / 1.1, 12);
    expect(reported.comps.priceToFfo!.mid).toBeCloseTo(14 * reported.perShare.ffo!, 12);
    expect(reported.precedents.priceToFfo!.mid).toBeCloseTo(15 * reported.perShare.ffo!, 12);
    // At today's payout the dividend is today's either way; at a payout set by hand it is paid from the reported FFO.
    expect(reported.dividendDiscount.perShare).toBeCloseTo(derived.dividendDiscount.perShare!, 6);
    const atHalf = (ffoPerShare: number | null) => valueReit(inputs({ ffoPerShare, assumptions: { ...inputs().assumptions, payoutRatio: 0.5 } })).dividendDiscount.perShare!;
    expect(atHalf(derived.perShare.ffo! * 1.1)).toBeCloseTo(atHalf(null) * 1.1, 6);
    // AFFO, the NAV and EV/EBITDA do not move.
    expect(reported.perShare.affo).toBe(derived.perShare.affo);
    expect(reported.nav.perShare).toBe(derived.nav.perShare);
    expect(reported.multiples.evToEbitda).toBe(derived.multiples.evToEbitda);
    // A reported figure of none or below zero leaves the derived one.
    expect(valueReit(inputs({ ffoPerShare: null })).perShare.ffoBasis).toBe("derived");
    expect(valueReit(inputs({ ffoPerShare: -1 })).perShare.ffo).toBe(derived.perShare.ffo);
  });
});
