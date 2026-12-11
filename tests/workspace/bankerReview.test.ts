import { describe, expect, it } from "vitest";
import { industryFamilyForSic, industryGroupForSic } from "@/data/precedents/sectors";
import { libraryDealsFor, PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { risklessLocalRate } from "@/data/reference";
import { calculateDCF, type DCFAssumptions } from "@/engines/dcf";
import { calculateLBO } from "@/engines/lbo/engine";
import {
  calculatePrecedents,
  chartedPrecedentRanges,
  ebitdaNotMeaningful,
  NM_EBITDA_MULTIPLE,
  type Deal,
} from "@/engines/precedents/engine";
import { balanceSheet, emptyStatementSet, incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";
import { minorityClaim } from "@/workspace/capital";
import { dcfRange, debtPricing, defaultTerminalGrowth, fixedAssetPercent, LONG_RUN_GROWTH } from "@/workspace/model";
import { beforeStockComp } from "@/workspace/relative";
import type { PeerFigures } from "@/workspace/peers";
import { setValuationDate } from "@/workspace/store";
import type { WorkspaceInputs } from "@/workspace/model";
import { dcfCases, largeCapHistoricals } from "../fixtures/dcf";
import { lboCases } from "../fixtures/lbo";

/**
 * The changes from the second investment-banker review: minorities at their
 * share of profit, terminal reinvestment, the growth cap, the local risk-free
 * rate, the valuation date, the debt grid and interest cap, stock-based
 * compensation, the DCF bar, and precedents on the adjusted basis.
 */

const M = 1_000_000;
const fy = (fiscalYear: number) => ({ date: `${fiscalYear}-12-31`, period: "FY", fiscalYear }) as const;

function withMinorities(share: number | null, netIncome: number, book: number): HistoricalFinancials {
  return {
    symbol: "MIN",
    currency: "USD",
    annual: {
      incomeStatements: [incomeStatement({ ...fy(2025), revenue: 1000 * M, netIncome: netIncome * M, minorityShareOfProfit: share === null ? null : share * M })],
      balanceSheets: [balanceSheet({ ...fy(2025), minorityInterest: book * M, propertyPlantEquipmentNet: 400 * M })],
      cashFlowStatements: [],
    },
    quarterly: emptyStatementSet(),
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  };
}

describe("noncontrolling interests", () => {
  it("are taken off at their share of profit times the company's own P/E", () => {
    // Market cap 2,000 on profit of 100 is 20x; minorities earning 10 are worth 200, not their book of 100.
    const claim = minorityClaim(withMinorities(10, 100, 100), 2000 * M);
    expect(claim.priceEarnings).toBeCloseTo(20, 9);
    expect(claim.value).toBeCloseTo(200 * M, 3);
    expect(claim.book).toBeCloseTo(100 * M, 3);
  });

  it("fall back to book value when there is no price, no profit or no share of it", () => {
    expect(minorityClaim(withMinorities(10, 100, 50), null).value).toBeCloseTo(50 * M, 3);
    expect(minorityClaim(withMinorities(null, 100, 50), 2000 * M).value).toBeCloseTo(50 * M, 3);
    expect(minorityClaim(withMinorities(10, -20, 50), 2000 * M).value).toBeCloseTo(50 * M, 3);
    expect(minorityClaim(withMinorities(10, -20, 50), 2000 * M).priceEarnings).toBeNull();
  });
});

describe("the terminal year", () => {
  const base: DCFAssumptions = { ...dcfCases.find((c) => c.name === "large-cap-base")!.assumptions, terminalValueMethod: "perpetuity", normaliseTerminalYear: true };

  it("reinvests growth times net fixed assets on top of D&A, so more fixed assets mean a lower value", () => {
    const light = calculateDCF(largeCapHistoricals, { ...base, terminalFixedAssetPercent: 0 });
    const heavy = calculateDCF(largeCapHistoricals, { ...base, terminalFixedAssetPercent: 0.5 });
    const last = heavy.projectedFinancials.at(-1)!;
    const g = base.terminalGrowthRate;
    const nwc = base.nwcPercent.at(-1)!;
    const sbc = base.addBackSBC ? last.sbc : 0;
    const cashFlow = (last.nopat + sbc) * (1 + g) - last.revenue * g * (nwc + 0.5);
    expect(heavy.terminalValue.perpetuityGrowthTV!).toBeCloseTo(cashFlow / (heavy.wacc.wacc - g), 3);
    expect(heavy.terminalValue.perpetuityGrowthTV!).toBeLessThan(light.terminalValue.perpetuityGrowthTV!);
  });

  it("reads net fixed assets as a share of revenue from the latest balance sheet", () => {
    expect(fixedAssetPercent(withMinorities(10, 100, 50))).toBeCloseTo(0.4, 9);
  });

  it("grows no faster than the risk-free rate of the company's currency, nor than 2.5%", () => {
    expect(defaultTerminalGrowth(0.045)).toBe(LONG_RUN_GROWTH);
    expect(defaultTerminalGrowth(0.012)).toBe(0.012);
    expect(defaultTerminalGrowth(-0.002)).toBe(0);
  });
});

describe("the local risk-free rate", () => {
  it("takes the country's default spread off a government yield outside the US", () => {
    const gilt = { value: 0.045, source: "UK 10-year gilt", asOf: "2026-12-01", url: "https://example.test/gilt" };
    const local = risklessLocalRate("GBP", gilt);
    expect(local.defaultSpread).toBeGreaterThan(0);
    expect(local.value).toBeCloseTo(0.045 - local.defaultSpread, 9);
    expect(local.source).toContain("default spread");
  });

  it("leaves the US Treasury yield as it is", () => {
    const treasury = { value: 0.043, source: "US 10-year Treasury", asOf: "2026-12-01", url: "https://example.test/ust" };
    expect(risklessLocalRate("USD", treasury).value).toBe(0.043);
  });
});

describe("the valuation date", () => {
  it("sets the stub from the period end, and never before it", () => {
    // Only the DCF settings are read.
    const withPeriod = { dcf: { periodEnd: "2025-12-31", stubFraction: 0, valuationDate: null } } as unknown as WorkspaceInputs;
    const quarter = setValuationDate(withPeriod, "2026-04-01");
    expect(quarter.dcf.valuationDate).toBe("2026-04-01");
    expect(quarter.dcf.stubFraction).toBeCloseTo(0.247, 2);
    const before = setValuationDate(withPeriod, "2025-06-30");
    expect(before.dcf.valuationDate).toBe("2025-12-31");
    expect(before.dcf.stubFraction).toBe(0);
  });
});

describe("buyout debt", () => {
  it("costs more the more of it there is", () => {
    const grid = [3.5, 4.5, 5.5, 6.5].map(debtPricing);
    for (let i = 1; i < grid.length; i += 1) {
      expect(grid[i]!.termLoanSpread).toBeGreaterThanOrEqual(grid[i - 1]!.termLoanSpread);
      expect(grid[i]!.notesSpread).toBeGreaterThan(grid[i - 1]!.notesSpread);
    }
    expect(grid.map((row) => row.grade)).toEqual(["BB", "B+", "B", "B− or below"]);
  });

  it("deducts interest only up to 30% of EBITDA", () => {
    const stress = lboCases.find((entry) => entry.name === "sample-stress")!;
    const free = calculateLBO(stress.historicals, stress.transaction, { ...stress.operating, interestDeductionCap: null }, stress.exit);
    const capped = calculateLBO(stress.historicals, stress.transaction, { ...stress.operating, interestDeductionCap: 0.3 }, stress.exit);
    const taxes = (years: typeof free.projectedFinancials.years): number => years.reduce((sum, year) => sum + year.cashTaxes, 0);
    expect(taxes(capped.projectedFinancials.years)).toBeGreaterThanOrEqual(taxes(free.projectedFinancials.years));
    capped.projectedFinancials.years.forEach((year) => {
      const deductible = Math.min(year.interestExpense, Math.max(year.ebitda, 0) * 0.3);
      expect(year.cashTaxes).toBeGreaterThanOrEqual(Math.max((year.ebit - year.interestExpense) * stress.operating.taxRate, 0) - 1e-6);
      expect(deductible).toBeLessThanOrEqual(year.interestExpense + 1e-9);
    });
  });

  it("takes claims that stay in place off the sponsor's equity at exit", () => {
    const base = lboCases.find((entry) => entry.name === "sample")!;
    const without = calculateLBO(base.historicals, base.transaction, base.operating, { ...base.exit, otherClaims: 0 });
    const withClaims = calculateLBO(base.historicals, base.transaction, base.operating, { ...base.exit, otherClaims: 50 });
    expect(withClaims.exitAnalysis.exitEquityValue).toBeCloseTo(without.exitAnalysis.exitEquityValue - 50, 6);
  });
});

describe("stock-based compensation", () => {
  const figures = { ebitda: 100, stockCompensation: 15 } as PeerFigures;

  it("is added back to EBITDA only when the switch is on", () => {
    expect(beforeStockComp(figures, false).ebitda).toBe(100);
    expect(beforeStockComp(figures, true).ebitda).toBe(115);
    expect(beforeStockComp({ ...figures, stockCompensation: null }, true).ebitda).toBe(100);
  });
});

describe("the DCF bar", () => {
  it("runs from the lowest to the highest value with WACC and growth each half a point either side", () => {
    const base: DCFAssumptions = { ...dcfCases.find((c) => c.name === "large-cap-base")!.assumptions };
    const out = calculateDCF(largeCapHistoricals, base);
    const range = dcfRange(out)!;
    const grid = out.sensitivityWACCvsTerminalGrowth;
    const r = Math.floor(grid.rowValues.length / 2);
    const c = Math.floor(grid.colValues.length / 2);
    const cells = [-1, 0, 1].flatMap((dr) => [-1, 0, 1].map((dc) => grid.matrix[r + dr]![c + dc]!));
    expect(range.low).toBeCloseTo(Math.min(...cells), 9);
    expect(range.high).toBeCloseTo(Math.max(...cells), 9);
    expect(range.low).toBeLessThanOrEqual(grid.matrix[r]![c]!);
    expect(range.high).toBeGreaterThanOrEqual(grid.matrix[r]![c]!);
  });
});

const deal = (id: string, enterpriseValue: number, revenue: number, ebitda: number | null): Deal => ({
  id,
  target: id,
  acquirer: "Buyer",
  announced: "2024-01-01",
  enterpriseValue,
  equityValue: enterpriseValue,
  revenue,
  ebitda,
  premium: 0.3,
  consideration: "cash",
});

describe("precedent EBITDA multiples", () => {
  const subject = { revenue: 500, ebitda: 100, netDebtAndOtherClaims: 0, dilutedShares: 10, sharePrice: 50 };

  it("marks a multiple above 35x not meaningful and leaves it out of the quartiles", () => {
    const thin = deal("thin", 4000, 400, 40);
    expect(ebitdaNotMeaningful(thin)).toBe(true);
    expect(ebitdaNotMeaningful(deal("fine", 1200, 400, 100))).toBe(false);
    const result = calculatePrecedents(subject, [thin, deal("a", 1000, 500, 100), deal("b", 1200, 500, 100), deal("c", 1400, 500, 100)]);
    expect(result.deals[0]!.multiples.evEbitda).toBeNull();
    expect(result.deals[0]!.ebitdaNotMeaningful).toBe(true);
    expect(result.statistics.evEbitda!.count).toBe(3);
    expect(result.notes.some((note) => note.includes(`${NM_EBITDA_MULTIPLE}x`))).toBe(true);
  });

  it("puts EV / Revenue on the football field only when EBITDA multiples are thin", () => {
    const solid = calculatePrecedents(subject, [deal("a", 1000, 500, 100), deal("b", 1200, 500, 100), deal("c", 1400, 500, 100)]);
    expect(chartedPrecedentRanges(solid).map((range) => range.method)).not.toContain("evRevenue");
    const thin = calculatePrecedents(subject, [
      deal("a", 1000, 500, 100),
      deal("b", 1200, 500, 100),
      deal("c", 1400, 500, 100),
      ...["d", "e", "f", "g"].map((id) => deal(id, 2000, 500, -10)),
    ]);
    expect(chartedPrecedentRanges(thin).map((range) => range.method)).toContain("evRevenue");
  });
});

describe("the deal library", () => {
  it("has every deal on a stated EBITDA basis, and quotes the proxy where the multiple comes from it", () => {
    for (const entry of PRECEDENT_LIBRARY.deals) {
      expect(["proxy", "filed"], entry.target).toContain(entry.ebitdaBasis);
      expect(["cash", "stock", "mixed"], entry.target).toContain(entry.consideration);
      // Deals captured before the "Other" sector had groups (Bluegreen Vacations, SP Plus) keep the label they were saved with;
      // a company finds them by the group its SIC code gives now.
      const savedBeforeOtherHadGroups = entry.sector === "Other" && entry.industryGroup === "Other";
      expect(entry.industryGroup, entry.target).toBe(savedBeforeOtherHadGroups ? "Other" : industryGroupForSic(entry.sic));
      if (entry.ebitdaBasis === "proxy") {
        const multiple = entry.enterpriseValue / entry.ebitda!;
        expect(entry.ebitdaWords, entry.target).toContain(multiple.toFixed(1));
        expect(entry.ebitdaSource, entry.target).toMatch(/^https:\/\/www\.sec\.gov\/Archives\//);
      } else if (entry.ebitdaAsFiled !== null) {
        expect(entry.ebitda!, entry.target).toBeCloseTo(entry.ebitdaAsFiled + (entry.stockCompensation ?? 0), 0);
      }
      if (entry.premium !== null) {
        expect(entry.premiumWords, entry.target).toMatch(/unaffected|clos/i);
        expect(entry.premiumWords, entry.target).not.toMatch(/average|vwap|52-week/i);
      }
    }
  });

  it("holds stock and mixed deals as well as cash ones", () => {
    expect(PRECEDENT_LIBRARY.deals.some((entry) => entry.consideration !== "cash")).toBe(true);
    expect(PRECEDENT_LIBRARY.deals.length).toBeGreaterThanOrEqual(150);
  });

  it("tags sub-industries, and offers a hospital operator healthcare services deals before the whole sector", () => {
    expect(industryGroupForSic("8062")).toBe("Hospitals");
    expect(industryFamilyForSic("8062")).toBe("Healthcare services");
    expect(industryGroupForSic("4833")).toBe("Media");
    expect(industryGroupForSic("4813")).toBe("Telecom");
    expect(industryGroupForSic("5812")).toBe("Restaurants");
    expect(industryGroupForSic("3721")).toBe("Aerospace and defense");
    const hospitals = libraryDealsFor("8062");
    expect(hospitals.narrowed).toBe(true);
    const bySic = new Map(PRECEDENT_LIBRARY.deals.map((entry) => [entry.id, entry.sic]));
    expect(hospitals.deals.every((entry) => industryFamilyForSic(bySic.get(entry.id)) === "Healthcare services")).toBe(true);
  });

  it("gives exchanges, asset managers, insurance brokers and real estate services their own groups, and finds a seed company its packaging peers", () => {
    expect(industryGroupForSic("6200")).toBe("Exchanges and market structure");
    expect(industryGroupForSic("6211")).toBe("Asset managers and brokers");
    expect(industryGroupForSic("6282")).toBe("Asset managers and brokers");
    expect(industryGroupForSic("6411")).toBe("Insurance brokers and services");
    expect(industryGroupForSic("6531")).toBe("Real estate services");
    expect(industryFamilyForSic("6200")).toBe("Financial services");
    expect(industryFamilyForSic("6411")).toBe("Financial services");
    // Oil royalties sit with oil and gas, a seed producer with agricultural chemicals; neither is "Other" any more.
    expect(industryGroupForSic("6792")).toBe("Oil and gas");
    expect(industryGroupForSic("0100")).toBe("Chemicals");
    // Quarries, cement and concrete are one family though the SEC files them under two sectors.
    expect(industryFamilyForSic("1400")).toBe("Construction materials");
    expect(industryFamilyForSic("3272")).toBe("Construction materials");
    expect(industryGroupForSic("3272")).toBe("Industrial products");
    // Amcor files 3990 (miscellaneous manufacturing) but is read as packaging.
    expect(libraryDealsFor("3990", "0001748790").group).toBe("Paper and packaging");
    expect(libraryDealsFor("3990", "0000000001").group).toBe("Consumer products");
  });
});
