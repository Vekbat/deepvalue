// Blackstone's sum of the parts at the spec's defaults, every intermediate figure asserted: fee-related earnings by
// segment from the fiscal 2025 10-K on 1.5 times the traditional managers' median EV/EBITDA, net accrued performance
// revenues at 70%, Blackstone's own investments at book, the bridge (senior notes, cash, the shares and Holdings units),
// the sensitivity grid and the headline range, and the fee business LBO. The context's benchmarks are the saved figures
// at prices of 2026-12-08 (a fixture: benchmarkSnapshot.ts), and the note gives their date. The quote is made up for the test.

import { describe, expect, it } from "vitest";
import type { MarketQuote } from "@/data/providers/types";
import { partsSpec, readBenchmark } from "@/workspace/kinds/parts";
import type { KindContext } from "@/workspace/kinds/types";
import { SNAPSHOT_BENCHMARKS } from "./benchmarkSnapshot";
import { BX_BRIDGE, BX_FRE_TOTAL, BX_SEGMENTS, balanceSheetInvestments, bxCompany, netAccruedPerformanceRevenues } from "./engineFixture";

const context: KindContext = {
  ticker: "BX",
  group: "Asset Management & Custody Banks",
  deals: [],
  reference: { riskFreeRate: 0.0501, riskFreeAsOf: "2026-12-07", equityRiskPremium: 0.0423, peerBeta: null, peerBetaBasis: "None", peers: [], peerFigures: {}, benchmarks: SNAPSHOT_BENCHMARKS },
};
const quote: MarketQuote = { ticker: "BX", price: 150, marketCap: null, yearLow: 120, yearHigh: 190, asOf: "2026-12-10", source: "Illustrative" };

const company = bxCompany();
const defaults = partsSpec.defaults(company, quote, context);
const results = partsSpec.evaluate(company, quote, defaults.settings, context);
const part = (id: string) => results.valuation.parts.find((p) => p.id === id)!;

// The traditional managers' saved EV/EBITDA (BLK 16.81, TROW 5.82, BEN 13.30, IVZ 9.61): median (9.61 + 13.30) ÷ 2.
const MEDIAN = 11.455;
const FRE_MULTIPLE = 1.5 * MEDIAN; // 17.1825

describe("the parts", () => {
  it("reads the fee multiple from the traditional managers, with its source", () => {
    const reading = readBenchmark("traditionalManagers", context);
    expect(reading.values.map((x) => [x.ticker, x.value, x.from])).toEqual([
      ["BLK", 16.81, "saved"],
      ["TROW", 5.82, "saved"],
      ["BEN", 13.3, "saved"],
      ["IVZ", 9.61, "saved"],
    ]);
    expect(reading.median).toBeCloseTo(MEDIAN, 12);
    expect(reading.multiple).toBeCloseTo(FRE_MULTIPLE, 12);
    expect(defaults.fieldNotes!["part:realEstate"]).toMatch(/1\.5 × the median EV\/EBITDA of 4 traditional asset managers, 11\.46x; see Comps\./);
  });

  it("has a part for each segment's fee-related earnings, then the performance fees and the investments", () => {
    expect(results.valuation.parts.map((p) => [p.id, p.method])).toEqual([
      ["realEstate", "multiple"],
      ["privateEquity", "multiple"],
      ["creditAndInsurance", "multiple"],
      ["multiAssetInvesting", "multiple"],
      ["performanceFees", "faceValue"],
      ["investments", "bookMultiple"],
    ]);
    expect(results.segments.map((s) => [s.id, s.role, s.valuedIn])).toEqual(BX_SEGMENTS.map((s) => [s.id, "feeEarnings", s.id]));
  });

  it("values each segment's fee-related earnings at 17.18x", () => {
    const expected: Record<string, [number, number]> = {
      realEstate: [2_211_279_000, 37_995_301_417.5],
      privateEquity: [1_875_834_000, 32_231_517_705],
      creditAndInsurance: [1_397_350_000, 24_009_966_375],
      multiAssetInvesting: [253_074_000, 4_348_444_005],
    };
    for (const [id, [fre, value]] of Object.entries(expected)) {
      const p = part(id);
      expect(p.metric!.value).toBe(fre);
      expect(p.multiple!.value).toBeCloseTo(FRE_MULTIPLE, 12);
      expect(p.value!).toBeCloseTo(value, 2);
      expect(p.metric!.source).toMatchObject({ kind: "reported", tag: "bx:FeeRelatedEarnings", accession: "0001193125-26-082531", form: "10-K", end: "2025-12-31" });
    }
    const fees = ["realEstate", "privateEquity", "creditAndInsurance", "multiAssetInvesting"].reduce((s, id) => s + part(id).value!, 0);
    expect(fees).toBeCloseTo(98_585_229_502.5, 2);
    expect(fees).toBeCloseTo(BX_FRE_TOTAL[2025]! * FRE_MULTIPLE, 2);
  });

  it("counts net accrued performance revenues at 70%", () => {
    // 12,980,356,000 + 577,467,000 − 1,081,738,000 − 5,733,563,000.
    expect(netAccruedPerformanceRevenues()).toBe(6_742_522_000);
    expect(part("performanceFees").metric!.value).toBe(6_742_522_000);
    expect(part("performanceFees").haircut!.value).toBe(0.3);
    expect(part("performanceFees").value!).toBeCloseTo(4_719_765_400, 2);
    expect(part("performanceFees").metric!.source).toMatchObject({ kind: "derived" });
  });

  it("holds Blackstone's own investments at book", () => {
    // Partnership 6,546,190,000 + other 7,145,029,000 + corporate treasury 359,657,000.
    expect(balanceSheetInvestments()).toBe(14_050_876_000);
    expect(part("investments").multiple!.value).toBe(1);
    expect(part("investments").value).toBe(14_050_876_000);
  });

  it("gives each part's share of the total", () => {
    expect(part("realEstate").shareOfTotal!).toBeCloseTo(37_995_301_417.5 / 117_355_870_902.5, 12);
    expect(part("investments").shareOfTotal!).toBeCloseTo(14_050_876_000 / 117_355_870_902.5, 12);
    expect(results.valuation.parts.reduce((s, p) => s + p.shareOfTotal!, 0)).toBeCloseTo(1, 12);
  });
});

describe("the bridge", () => {
  const b = results.valuation.bridge;
  it("adds the parts, takes off the senior notes and adds the cash", () => {
    expect(b.sumOfParts).toBeCloseTo(117_355_870_902.5, 2);
    expect(b.corporateDebt).toBe(BX_BRIDGE.seniorNotes);
    expect(b.preferred).toBe(0);
    expect(b.noncontrollingInterests).toBe(0);
    expect(b.corporateCash).toBe(BX_BRIDGE.cash);
    expect(b.equityValue).toBeCloseTo(117_355_870_902.5 - 12_318_723_000 + 2_631_241_000, 2);
    expect(b.equityValue).toBeCloseTo(107_668_388_902.5, 2);
  });
  it("spreads the value over the shares and the Holdings units", () => {
    expect(b.shares).toBe(783_183_010 + 445_586_312);
    expect(b.shares).toBe(1_228_769_322);
    expect(b.perShare!).toBeCloseTo(107_668_388_902.5 / 1_228_769_322, 10);
    expect(b.perShare!).toBeCloseTo(87.6229, 4);
    expect(results.headline.perShare).toBe(b.perShare);
    expect(b.steps.find((s) => s.label === "Shares")!.formula).toBe("Common shares + Units exchangeable one for one");
  });
  it("says why no noncontrolling interest is taken off", () => {
    expect(defaults.notes.join(" ")).toMatch(/No noncontrolling interest is subtracted/);
  });
});

describe("the segments' reconciliation", () => {
  it("adds the segments to the total the segment note gives", () => {
    expect(results.reconciliation.sumOfSegments).toBe(5_737_537_000);
    expect(results.reconciliation.segmentTotal!.value).toBe(5_737_537_000);
    expect(results.reconciliation.gap).toBe(0);
    expect(results.reconciliation.reconciledTo!.value).toBe(7_171_646_000);
  });
});

describe("the grid and the headline range", () => {
  const grid = results.grid!;
  it("steps the FRE multiple by a turn and the haircut by ten points", () => {
    grid.rows.values.forEach((x, i) => expect(x).toBeCloseTo(FRE_MULTIPLE - 2 + i, 9));
    expect(grid.columns.values).toEqual([0.1, 0.2, 0.3, 0.4, 0.5]);
    expect(grid.perShare[2]![2]).toBeCloseTo(results.headline.perShare!, 10);
  });
  it("moves each cell by the fee-related earnings or the performance fees a step is worth", () => {
    const perTurn = BX_FRE_TOTAL[2025]! / 1_228_769_322;
    const perTenPoints = (0.1 * 6_742_522_000) / 1_228_769_322;
    expect(grid.perShare[3]![2]! - grid.perShare[2]![2]!).toBeCloseTo(perTurn, 9);
    expect(grid.perShare[2]![1]! - grid.perShare[2]![2]!).toBeCloseTo(perTenPoints, 9);
  });
  it("takes the range from the inner square", () => {
    expect(results.range.low).toBeCloseTo(grid.perShare[1]![3]!, 12);
    expect(results.range.high).toBeCloseTo(grid.perShare[3]![1]!, 12);
    expect(results.headline.low!).toBeCloseTo(82.4049, 4);
    expect(results.headline.high!).toBeCloseTo(92.841, 4);
  });
});

describe("the fee business LBO", () => {
  const lbo = results.feeLbo!;
  const r = lbo.result!;
  if (!r.ok) throw new Error(r.reason);
  it("starts from the filed growth, capped, and the risk-free rate plus a spread", () => {
    // (5,737,537,000 ÷ 4,349,328,000)^(1/2) − 1 = 14.86%, held at the 10% cap.
    expect((5_737_537_000 / 4_349_328_000) ** 0.5 - 1).toBeCloseTo(0.1486, 4);
    expect(lbo.settings.growth).toBe(0.1);
    expect(lbo.settings.interestRate).toBeCloseTo(0.0751, 12);
    expect(defaults.fieldNotes!["feeLbo.growth"]).toMatch(/14\.9% a year from fiscal 2023 to 2025; held at 10\.0%/);
  });
  it("buys all the fee-related earnings at the parts' multiple with 4x debt", () => {
    expect(lbo.input!.feeEarnings).toBe(5_737_537_000);
    expect(lbo.input!.entryMultiple).toBeCloseTo(FRE_MULTIPLE, 12);
    expect(r.entry.enterpriseValue).toBeCloseTo(98_585_229_502.5, 2);
    expect(r.entry.debt).toBe(22_950_148_000);
    expect(r.entry.equity).toBeCloseTo(75_635_081_502.5, 2);
  });
  it("returns 16.5% a year over five years, and a 20% return allows 15.35x", () => {
    expect(r.exit.feeEarnings).toBeCloseTo(5_737_537_000 * 1.1 ** 5, 2);
    expect(r.exit.debt).toBe(0);
    expect(r.moic).toBeCloseTo(2.1426, 4);
    expect(r.irr).toBeCloseTo(0.1646, 4);
    expect(r.affordableMultiple).toBeCloseTo(15.3509, 4);
    expect(lbo.perShareAtTarget!).toBeCloseTo((107_668_388_902.5 - 98_585_229_502.5 + r.affordableEnterpriseValue) / 1_228_769_322, 9);
    expect(lbo.perShareAtTarget!).toBeCloseTo(79.0708, 4);
  });
});

describe("the page's other figures", () => {
  it("draws the trading range, the sum of the parts and the fee business LBO", () => {
    const rows = partsSpec.footballRows(results, context, quote);
    expect(rows.map((r) => r.id)).toEqual(["market", "sumOfParts", "feeLbo"]);
    const lbo = rows.find((r) => r.id === "feeLbo")!;
    expect(lbo.low).toBeLessThan(lbo.mid!);
    expect(lbo.mid!).toBeLessThan(lbo.high);
  });
  it("passes its checks at the made-up price", () => {
    const checks = partsSpec.outputChecks(results, quote);
    expect(checks.map((c) => [c.id, c.ok])).toEqual([
      ["valueToPrice", true],
      ["partsValued", true],
      ["segmentsReconcile", true],
      ["shares", true],
      ["partsSumToBridge", true],
    ]);
  });
  it("gives P/FRE on the shares and units, P/E on diluted EPS", () => {
    expect(results.own.feeEarningsPerShare!).toBeCloseTo(5_737_537_000 / 1_228_769_322, 12);
    expect(results.crossCheck.own.priceToFre!).toBeCloseTo(150 / (5_737_537_000 / 1_228_769_322), 9);
    expect(results.crossCheck.own.priceEarnings!).toBeCloseTo(150 / 3.87, 9);
    expect(results.crossCheck.method).toBeNull();
  });
});
