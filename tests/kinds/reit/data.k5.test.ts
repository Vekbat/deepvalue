// The REIT K5 round-1 rules (findings/cov-cause-reit-outliers.json): each cited rule or mapping change with its test.
import { describe, expect, it } from "vitest";
import { ruleValues, type SupplementFiling } from "@/data/mapping/applySupplements";
import { REIT_SUPPLEMENTS } from "@/data/mapping/sectorSupplements/reit";
import type { InstanceFact } from "@/data/providers/edgar/instance";
import { impliedCapRate, navClaims, type ReitFigures } from "@/engines/reit";
import { REIT_RULES, reitLines, reitSector } from "@/data/mapping/sector/reit";
import type { SectorContext, SectorLinesRead } from "@/data/mapping/sector/context";
import type { SourcedValue } from "@/data/model";

const M = 1e6;
const fact = (concept: string, value: number, end: string, start?: string, extra: Partial<InstanceFact> = {}): InstanceFact =>
  ({ concept, value, unit: "USD", end, ...(start ? { start } : {}), decimals: "-5", dimensions: {}, ...extra }) as InstanceFact;
const filing = (facts: InstanceFact[], form = "10-Q"): SupplementFiling => ({ accession: "0000000000-26-000001", form, filed: "2026-10-30", facts });
const ruleFor = (ticker: string, line: string) => {
  const found = REIT_SUPPLEMENTS.filter((rule) => rule.ticker === ticker && rule.line === line);
  expect(found, `${ticker} ${line}`).toHaveLength(1);
  return found[0]!;
};
const byEnd = (values: Map<string, { end: string; value: number }>): Record<string, number> => Object.fromEntries([...values.values()].map((v) => [v.end, v.value]));

describe("R5: DLR operating income on one basis", () => {
  it("reads the figure before gains where the 10-Q tags it, else OperatingIncomeLoss as the 10-K filed it, replacing the company facts", () => {
    const rule = ruleFor("DLR", "operatingIncome");
    expect(rule.mode).toBe("replace");
    // The 2026 10-Q: OperatingIncomeLoss includes gains; the extension does not.
    const quarter = ruleValues(
      rule,
      filing([
        fact("us-gaap:OperatingIncomeLoss", 1037.2 * M, "2026-09-30", "2026-01-01"),
        fact("dlr:OperatingIncomeLossExcludingGainLossOnDispositionOfAssets", 1019.9 * M, "2026-09-30", "2026-01-01"),
        fact("us-gaap:OperatingIncomeLoss", 1498.6 * M, "2025-09-30", "2025-01-01"),
        fact("dlr:OperatingIncomeLossExcludingGainLossOnDispositionOfAssets", 545.9 * M, "2025-09-30", "2025-01-01"),
      ]),
    );
    expect(byEnd(quarter)).toEqual({ "2026-09-30": 1019.9 * M, "2025-09-30": 545.9 * M });
    // The FY2025 10-K has no extension: OperatingIncomeLoss, which there excludes the gains.
    const year = ruleValues(rule, filing([fact("us-gaap:OperatingIncomeLoss", 658.5 * M, "2025-12-31", "2025-01-01")], "10-K"));
    expect(byEnd(year)).toEqual({ "2025-12-31": 658.5 * M });
    // The last twelve months on one basis: revenue 7,096.3m less operating expenses 5,963.8m.
    expect(658.5 + 1019.9 - 545.9).toBeCloseTo(7096.3 - 5963.8, 1);
  });
});

describe("R6: CCI net change in cash", () => {
  const INCLUDING = "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect";
  const EXCLUDING = "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseExcludingExchangeRateEffect";

  it("adds the change before currency effects to the currency effect CCI files under the 'including' tag", () => {
    const rule = ruleFor("CCI", "netChangeInCash");
    expect(rule.mode).toBe("replace");
    // 10-K filed 2026: fiscal 2023 −47m and +1m; fiscal 2024 15m and −1m.
    const recent = ruleValues(
      rule,
      filing(
        [
          fact(EXCLUDING, -47 * M, "2023-12-31", "2023-01-01"),
          fact(INCLUDING, 1 * M, "2023-12-31", "2023-01-01"),
          fact(EXCLUDING, 15 * M, "2024-12-31", "2024-01-01"),
          fact(INCLUDING, -1 * M, "2024-12-31", "2024-01-01"),
        ],
        "10-K",
      ),
    );
    expect(byEnd(recent)).toEqual({ "2023-12-31": -46 * M, "2024-12-31": 14 * M });
    // 10-K filed 2022: continuing operations 147m, discontinued −62m, no currency effect tagged.
    const older = ruleValues(
      rule,
      filing(
        [fact("us-gaap:NetCashProvidedByUsedInContinuingOperations", 147 * M, "2021-12-31", "2021-01-01"), fact("us-gaap:NetCashProvidedByUsedInDiscontinuedOperations", -62 * M, "2021-12-31", "2021-01-01")],
        "10-K",
      ),
    );
    expect(byEnd(older)).toEqual({ "2021-12-31": 85 * M });
    // A 10-Q tags the change before currency effects and the effect apart: the rule gives the change itself.
    expect(byEnd(ruleValues(rule, filing([fact(EXCLUDING, 18 * M, "2024-03-31", "2024-01-01")])))).toEqual({ "2024-03-31": 18 * M });
  });

  it("files the currency effect from the same tag, only where no currency effect is tagged", () => {
    const rule = ruleFor("CCI", "fxEffectOnCash");
    expect(rule.mode).toBe("fill");
    expect(byEnd(ruleValues(rule, filing([fact(INCLUDING, -1 * M, "2024-12-31", "2024-01-01")], "10-K")))).toEqual({ "2024-12-31": -1 * M });
  });
});

describe("R7: SPG and PSA base share counts", () => {
  it("fill the base balance sheet's count with the same cited reads as the REIT line, and only fill", () => {
    for (const ticker of ["SPG", "PSA"]) {
      const sector = ruleFor(ticker, "sector:sharesOutstanding");
      const base = ruleFor(ticker, "sharesOutstanding");
      expect(base.mode).toBe("fill");
      expect(base.read).toEqual(sector.read);
      expect(base.combine).toBe(sector.combine);
      expect(base.unit).toBeUndefined();
    }
    // Simon: Class A issued less treasury, plus Class B, at 2025-12-31.
    const shares = (concept: string, value: number, dimensions: Record<string, string> = {}) => fact(concept, value, "2025-12-31", undefined, { unit: "shares", dimensions });
    const values = ruleValues(
      ruleFor("SPG", "sharesOutstanding"),
      filing([
        shares("us-gaap:CommonStockSharesOutstanding", 343_060_687, { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassAMember" }),
        shares("us-gaap:TreasuryStockCommonShares", 17_844_817),
        shares("us-gaap:CommonStockSharesOutstanding", 8_000, { "us-gaap:StatementClassOfStockAxis": "us-gaap:CommonClassBMember" }),
      ], "10-K"),
    );
    expect(byEnd(values)).toEqual({ "2025-12-31": 325_223_870 });
    // No other REIT gains a base share count rule.
    expect(new Set(REIT_SUPPLEMENTS.filter((rule) => rule.line === "sharesOutstanding").map((rule) => rule.ticker))).toEqual(new Set(["SPG", "PSA"]));
  });
});

/** A REIT in round numbers, in millions: total assets 10,000, net real estate 6,000, cash 100, intangibles 200. */
const reitFigures = (over: Partial<ReitFigures> = {}): ReitFigures => ({
  rentalRevenue: 700, propertyOperatingCosts: 200, noi: 500, netIncomeToCommon: 250, realEstateDepreciation: 200, gainsOnSale: 0, impairments: 0, netIncomeToUnits: 0,
  straightLineRent: 0, recurringCapex: null, ebitda: 480, generalAndAdministrative: null, interestExpense: 120, dividendsPerShare: 3, cash: 100, totalAssets: 10_000, totalLiabilities: 3_400,
  totalDebt: 3_000, goodwill: 0, intangibleAssets: 200, realEstateAtCost: 8_000, accumulatedDepreciation: 2_000, realEstateNet: 6_000, developmentAtCost: null, incomeInvestments: null,
  preferred: 0, noncontrollingInterests: 0, temporaryEquity: 0, partnershipInterest: 0, commonEquity: 6_000, shares: 100, partnershipUnits: 0,
  ...over,
});

describe("R1: income-earning investments are not also other assets", () => {
  it("takes the lease, loan and timber investments out of other assets, and so out of the implied cap rate", () => {
    const plain = navClaims(reitFigures()).claims!;
    expect(plain.otherAssets).toBe(10_000 - 100 - 6_000 - 200);
    const withLeases = navClaims(reitFigures({ incomeInvestments: 3_000 })).claims!;
    expect(withLeases.otherAssets).toBe(plain.otherAssets - 3_000);
    expect(withLeases.notes.otherAssets).toMatch(/lease, loan and timber investments whose income is in NOI/);
    // At 40 a share the property value the price implies is 4,000 + 3,000 − (100 + 3,700 − 3,400) = 6,600; 7,600 less once the investments are out.
    expect(impliedCapRate(500, plain, 40)).toBeCloseTo(500 / (4_000 - (100 + 3_700 - 3_400)), 10);
    expect(impliedCapRate(500, withLeases, 40)).toBeCloseTo(500 / (4_000 - (100 + 700 - 3_400)), 10);
  });

  it("reads the line from the lease investment tags, and VICI's, WELL's and WY's from cited rules", () => {
    const line = REIT_RULES.find((rule) => rule.line === "incomeInvestments")!;
    expect(line.statement).toBe("balance");
    expect(line.candidates.map((candidate) => candidate.tag).slice(1)).toEqual([
      "NetInvestmentInLeaseExcludingAccruedInterestAfterAllowanceForCreditLoss",
      "SalesTypeLeaseNetInvestmentInLeaseAfterAllowanceForCreditLoss",
      "DirectFinancingLeaseNetInvestmentInLease",
    ]);
    expect(new Set(REIT_SUPPLEMENTS.filter((rule) => rule.line === "sector:incomeInvestments").map((rule) => rule.ticker))).toEqual(new Set(["VICI", "WELL", "WY"]));
    // VICI at 2026-09-30: sales-type leases + lease financing receivables + loans and securities.
    const axis = "us-gaap:AccountsNotesLoansAndFinancingReceivableByReceivableTypeAxis";
    const receivable = "us-gaap:FinancingReceivableExcludingAccruedInterestAfterAllowanceForCreditLoss";
    const values = ruleValues(
      ruleFor("VICI", "sector:incomeInvestments"),
      filing([
        fact("us-gaap:NetInvestmentInLeaseExcludingAccruedInterestAfterAllowanceForCreditLoss", 24_370.6 * M, "2026-09-30"),
        fact(receivable, 19_235.8 * M, "2026-09-30", undefined, { dimensions: { [axis]: "us-gaap:FinanceReceivablesMember" } }),
        fact(receivable, 2_984.0 * M, "2026-09-30", undefined, { dimensions: { [axis]: "vici:LoansReceivableAndSecuritiesMember" } }),
        fact(receivable, 22_219.8 * M, "2026-09-30"),
      ]),
    );
    expect(byEnd(values)["2026-09-30"]).toBeCloseTo(46_590.4 * M, -3);
  });
});

describe("R2: net real estate at the balance date", () => {
  const at = (value: number, tag: string, end: string, taxonomy = "us-gaap"): SourcedValue => ({ value: value * M, source: { kind: "reported", taxonomy, tag, filing: 0, end } });
  const derived = (value: number, formula: string): SourcedValue => ({ value, source: { kind: "derived", formula } });
  const noBase = { income: null, balance: null };
  const COST = "RealEstateInvestmentPropertyAtCost";
  const DEPRECIATION = "RealEstateInvestmentPropertyAccumulatedDepreciation";

  it("takes the tagged net, else cost less depreciation filed at one date in one statement, else nothing", () => {
    const lines = (read: SectorLinesRead) => reitLines({ lines: read, base: noBase, derived, group: null }).realEstateNet;
    expect(lines({ realEstateNet: at(61_245.3, "RealEstateInvestmentPropertyNet", "2026-09-30"), realEstateAtCost: at(63_773.9, COST, "2025-12-31") })!.value).toBe(61_245.3 * M);
    expect(lines({ realEstateAtCost: at(29_844.9, "RealEstateGrossAtCarryingValue", "2025-12-31"), accumulatedDepreciation: at(10_666.6, "RealEstateAccumulatedDepreciation", "2025-12-31") })!.value).toBeCloseTo(19_178.3 * M, -3);
    // A cost of one date against the depreciation of another, or Schedule III's cost against the balance sheet's depreciation: no net.
    expect(lines({ realEstateAtCost: at(63_773.9, "RealEstateGrossAtCarryingValue", "2025-12-31"), accumulatedDepreciation: at(12_125.2, DEPRECIATION, "2026-09-30") })).toBeNull();
    expect(lines({ realEstateAtCost: at(36_170.6, COST, "2025-12-31"), accumulatedDepreciation: at(10_700.1, "RealEstateAccumulatedDepreciation", "2025-12-31") })).toBeNull();
  });

  it("carries cost and depreciation as a pair and the annual net where the quarter gives neither; takes PP&E net only from a REIT that does not tag real estate", () => {
    const header = (date: string, period: "FY" | "LTM", fiscalYear = 2025) => ({ date, period, fiscalYear });
    const contextOf = (year: SectorLinesRead, ltm: SectorLinesRead): SectorContext =>
      ({
        ticker: "TEST",
        read: () => ({ annual: [{ header: header("2025-12-31", "FY"), lines: year }], quarterly: [], ltm: { header: header("2026-09-30", "LTM", 2026), lines: ltm } }),
        base: { annual: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] }, quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] }, ltm: {}, filings: [] },
        derived,
        warn: () => undefined,
      }) as unknown as SectorContext;
    // Welltower: Schedule III cost at the year end only, depreciation and the tagged net at the quarter.
    const well = reitSector(
      contextOf(
        { realEstateAtCost: at(63_773.9, "RealEstateGrossAtCarryingValue", "2025-12-31"), accumulatedDepreciation: at(10_350.6, DEPRECIATION, "2025-12-31"), realEstateNet: at(53_423.3, "RealEstateInvestmentPropertyNet", "2025-12-31") },
        { accumulatedDepreciation: at(12_125.2, DEPRECIATION, "2026-09-30"), realEstateNet: at(61_245.3, "RealEstateInvestmentPropertyNet", "2026-09-30") },
      ),
    )!.ltm!;
    expect(well.realEstateNet!.value).toBe(61_245.3 * M);
    expect([well.realEstateAtCost!.value, well.accumulatedDepreciation!.value]).toEqual([63_773.9 * M, 10_350.6 * M]);
    // A REIT with nothing at the quarter: the annual report's net, named as such.
    const carried = reitSector(contextOf({ realEstateAtCost: at(29_844.9, "RealEstateGrossAtCarryingValue", "2025-12-31"), accumulatedDepreciation: at(10_666.6, "RealEstateAccumulatedDepreciation", "2025-12-31") }, {}))!.ltm!;
    expect(carried.realEstateNet!.value).toBeCloseTo(19_178.3 * M, -3);
    expect(carried.realEstateNet!.source.kind === "derived" && carried.realEstateNet!.source.formula).toMatch(/^As at 2025-12-31, from the annual report/);
    // Corporate equipment is not a property REIT's net real estate; a hotel REIT's property and equipment is.
    const property = reitSector(contextOf({ realEstateAtCost: at(28_241.9, COST, "2025-12-31") }, { realEstateNet: at(70.3, "PropertyPlantAndEquipmentNet", "2026-09-30") }))!.ltm!;
    expect(property.realEstateNet).toBeNull();
    const hotel = reitSector(contextOf({ realEstateAtCost: at(21_164, "PropertyPlantAndEquipmentGross", "2025-12-31") }, { realEstateNet: at(9_625, "PropertyPlantAndEquipmentNet", "2026-09-30") }))!.ltm!;
    expect(hotel.realEstateNet!.value).toBe(9_625 * M);
  });

  it("values the NAV on the net at the balance date, and counts no other assets without one", () => {
    const claims = navClaims(reitFigures({ realEstateNet: 7_000 })).claims!;
    expect(claims.otherAssets).toBe(10_000 - 100 - 7_000 - 200);
    const none = navClaims(reitFigures({ realEstateNet: null })).claims!;
    expect(none.otherAssets).toBe(0);
    expect(none.notes.otherAssets).toMatch(/not filed .*cannot be told apart/);
  });
});
