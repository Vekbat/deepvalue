import { describe, expect, it, vi } from "vitest";
import { currentComps, historicalComps } from "../helpers/refreshPeers";
import { historicalDcf, rollingDcf } from "../fixtures/dec2026";
import { toHistoricalFinancials } from "@/data/model";
import { loadSavedPeers, loadSnapshot } from "@/data/providers/demo";
import { balanceSheet, cashFlowStatement, incomeStatement, type HistoricalFinancials, type IncomeStatement } from "@/engines/shared/financials";
import { adjustedFinancials, chargesOutsideOperatingIncome, defaultEbitdaAdjustments, recurringCharge, settleOverlappingCharges } from "@/workspace/adjustments";
import { settleRestructuring, derived, type Lines } from "@/data/mapping/build";
import { evaluate } from "@/workspace/model";
import { filedPeerFigures, peerFigures } from "@/workspace/peers";
import { compsFor, type PeerData } from "@/workspace/relative";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/**
 * One-off charges, counted once and on the right side of operating income (outside review finding 1):
 * Intel's first quarter of 2026 tagged one 3,965m charge as both restructuring and impairment, and the two were summed;
 * Trimble's goodwill impairment, filed below operating income, was partly added back to EBITDA.
 */

const M = 1_000_000;

async function open(ticker: string) {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const filed = toHistoricalFinancials(data.company);
  const financials = adjustedFinancials(filed, data.defaults.ebitdaAdjustments);
  return { data, filed, financials, results: evaluate(financials, data.quote, data.defaults) };
}

/** The comparables' median EV / EBITDA value per share, from the saved peers as the app reads them. */
async function compsValue(ticker: string): Promise<number> {
  const { data, financials } = await open(ticker);
  const saved = await loadSavedPeers();
  const peerData: Record<string, PeerData> = {};
  for (const peer of data.defaults.peers) {
    const outside = saved.peers[peer];
    const snapshot = outside ? null : await loadSnapshot(peer);
    const price = outside ? (outside.quote?.price ?? null) : (snapshot!.quote?.price ?? null);
    const figures = outside ? outside.figures : filedPeerFigures(toHistoricalFinancials(snapshot!.financials), peer, "LTM", price);
    peerData[peer] = { ...figures, price, priceSource: price === null ? null : "saved", priceAsOf: null };
  }
  const subject = peerFigures(financials, ticker, "LTM", data.quote?.price ?? null);
  return compsFor(subject, data.defaults, peerData).result.implied.find((entry) => entry.kind === "evEbitda")!.mid.perShare!;
}

describe("Intel: one charge tagged as both restructuring and impairment is added back once", () => {
  it("counts the 3,965m of the first quarter of 2026 once, as the impairment", async () => {
    const { filed } = await open("INTC");
    const quarter = filed.quarterly.incomeStatements.find((q) => q.date === "2026-03-28")!;
    // As filed: the same figure under both names.
    expect(quarter.restructuringCharges).toBe(3965 * M);
    expect(quarter.impairmentCharges).toBe(3965 * M);
    const settled = settleOverlappingCharges(filed);
    const settledQuarter = settled.quarterly.incomeStatements.find((q) => q.date === "2026-03-28")!;
    expect(settledQuarter.restructuringCharges).toBe(0);
    expect(settledQuarter.impairmentCharges).toBe(3965 * M);
    // The twelve months carry both ties (the first and second quarters): 4,073m of restructuring less 3,967m.
    expect(filed.ltm.incomeStatement!.restructuringCharges).toBe(4073 * M);
    expect(settled.ltm.incomeStatement!.restructuringCharges).toBe(106 * M);
    expect(settled.ltm.incomeStatement!.impairmentCharges).toBe(4051 * M);
  });

  it("keeps the charge inside operating income, where its cost lines hold it, and adds it back in full once", async () => {
    const { filed } = await open("INTC");
    // The 4,070m of restructuring and impairment in its operating costs hold the 3,965m; pre-tax income carries only 879m below.
    expect(chargesOutsideOperatingIncome(filed)).toEqual([]);
    const adjustments = defaultEbitdaAdjustments(filed);
    // Impairments are never EBITDA: 107m + 3,965m + 2m − 23m, added back in full. Restructuring recurs (four years of
    // five at half a percent of revenue), so only what is above its 1,850m median would come back: none of the 106m.
    expect(adjustments.impairment).toBeCloseTo(4051, 6);
    expect(adjustments.restructuring).toBe(0);
    expect(adjustments.recurring?.restructuring).toEqual({ median: 1850, filed: 106, booked: 4, years: 5 });
    expect(filed.ltm.incomeStatement!.ebitda! / M).toBeCloseTo(14381, 6);
    const adjusted = adjustedFinancials(filed, adjustments);
    // 14,381m + 4,051m: the replay of the report ($16,646.4m summed both tags and put 44m of it below operating income).
    expect(adjusted.ltm.incomeStatement!.ebitda! / M).toBeCloseTo(18432, 6);
  });

  it("applies the median EV / EBITDA to the single add-back at both closes", async () => {
    const prior = historicalComps("INTC");
    expect(prior.close).toBe(55.35);
    expect(prior.value).toBeCloseTo(56.4, 1);
    expect(prior.value).toBeGreaterThan(prior.close);
    const value = await compsValue("INTC");
    expect(value).toBeCloseTo(currentComps("INTC").value, 9);
    expect(value).toBeGreaterThan((await loadSnapshot("INTC")).quote!.price);
  });
});

describe("Trimble: a goodwill impairment below operating income is not added back", () => {
  it("leaves the whole 562m out, as the statements place it below operating income", async () => {
    const { filed } = await open("TRMB");
    const outside = chargesOutsideOperatingIncome(filed);
    expect(outside).toHaveLength(1);
    expect(outside[0]!.date).toBe("2026-07-03");
    expect(outside[0]!.impairment).toBe(562 * M);
    expect(outside[0]!.restructuring).toBe(0);
    // Its operating costs hold 39.8m beyond cost of revenue, R&D and SG&A; pre-tax income bears 555.9m below operating income.
    expect(outside[0]!.basis).toBe("filed");
    const adjustments = defaultEbitdaAdjustments(filed);
    expect(adjustments.impairment).toBe(0);
    // The restructuring of the twelve months (12.6m and 24.4m...) is inside operating income and added back: 37.0m.
    expect(adjustments.restructuring).toBeCloseTo(37, 6);
    expect(adjustments.outsideOperatingIncome?.[0]).toMatchObject({ date: "2026-07-03", amount: 562, basis: "filed" });
    // 836.5m of EBITDA as filed + 37.0m of restructuring (the report's replay: $873.5m, not the $896.7m that added back 23.2m more).
    const adjusted = adjustedFinancials(filed, adjustments);
    expect(adjusted.ltm.incomeStatement!.ebitda! / M).toBeCloseTo(873.5, 6);
  });

  it("values the December 8 DCF at $48.9 a share to the nearest dime", () => {
    expect(historicalDcf("TRMB").value).toBeCloseTo(48.9, 1);
  });

  it("discounts only the operating adjustments at the saved close", async () => {
    const { data, results } = await open("TRMB");
    const expected = rollingDcf("TRMB", data.quote!.asOf);
    expect(results.dcf.base.wacc.wacc).toBeCloseTo(expected.wacc, 12);
    expect(results.dcf.base.impliedSharePrice).toBeCloseTo(expected.value, 8);
  });
});

describe("the placement rules, on constructed statements", () => {
  const quarter = (i: number, over: Partial<IncomeStatement>): IncomeStatement =>
    incomeStatement({ date: `2026-0${i + 1}-28`, fiscalYear: 2026, period: "Q1", revenue: 1000 * M, operatingIncome: 200 * M, costOfRevenue: 400 * M, sellingGeneralAndAdministrativeExpenses: 300 * M, researchAndDevelopmentExpenses: 100 * M, incomeBeforeTax: 200 * M, ...over });
  const company = (quarters: IncomeStatement[]): HistoricalFinancials => ({
    symbol: "TEST",
    currency: "USD",
    annual: { incomeStatements: [], balanceSheets: [balanceSheet({ date: "2026-12-31", fiscalYear: 2026, period: "FY" })], cashFlowStatements: [cashFlowStatement({ date: "2026-12-31", fiscalYear: 2026, period: "FY" })] },
    quarterly: { incomeStatements: quarters, balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  });
  const base = [0, 1, 2, 3].map((i) => quarter(i, {}));

  it("places an impairment below operating income when pre-tax income bears it and the operating costs cannot hold it", () => {
    // Operating income 200m on a 20% margin; a 600m impairment cuts pre-tax income to -400m with no cost line to hold it.
    const below = quarter(4, { impairmentCharges: 600 * M, incomeBeforeTax: -400 * M });
    const found = chargesOutsideOperatingIncome(company([...base, below]));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ impairment: 600 * M, restructuring: 0, basis: "filed" });
  });

  it("leaves one inside operating income where the operating costs hold it, whatever the margin test would say", () => {
    // The operating costs carry 600m beyond the named lines, and pre-tax income bears nothing extra below.
    const inside = quarter(4, { operatingIncome: -400 * M, costOfRevenue: 400 * M, sellingGeneralAndAdministrativeExpenses: 300 * M, researchAndDevelopmentExpenses: 100 * M, impairmentCharges: 600 * M, incomeBeforeTax: -400 * M });
    expect(chargesOutsideOperatingIncome(company([...base, inside]))).toEqual([]);
  });

  it("estimates from the margin, and says so, where the statements do not carry the cost lines", () => {
    const bare = (i: number, over: Partial<IncomeStatement> = {}) => quarter(i, { costOfRevenue: null, sellingGeneralAndAdministrativeExpenses: null, researchAndDevelopmentExpenses: null, incomeBeforeTax: null, ...over });
    const found = chargesOutsideOperatingIncome(company([0, 1, 2, 3].map((i) => bare(i)).concat(bare(4, { impairmentCharges: 600 * M }))));
    expect(found).toHaveLength(1);
    expect(found[0]!.basis).toBe("estimated");
    expect(found[0]!.impairment).toBeGreaterThan(0);
  });

  it("counts a charge tagged under both names once, and two different charges as two", () => {
    const tied = company([...base, quarter(4, { restructuringCharges: 80 * M, impairmentCharges: 80 * M })]);
    const settled = settleOverlappingCharges(tied).quarterly.incomeStatements.at(-1)!;
    expect(settled.restructuringCharges).toBe(0);
    expect(settled.impairmentCharges).toBe(80 * M);
    const apart = company([...base, quarter(4, { restructuringCharges: 30 * M, impairmentCharges: 80 * M })]);
    expect(settleOverlappingCharges(apart)).toBe(apart);
  });

  it("settles the same tie in a capture, as the mapping reads a filing", () => {
    const reported = (value: number, tag: string) => ({ value, source: { kind: "reported" as const, taxonomy: "us-gaap", tag, filing: 0, start: "2025-12-28", end: "2026-03-28" } });
    const lines: Lines = { restructuringCharges: reported(3965 * M, "RestructuringCharges"), impairmentCharges: reported(3965 * M, "AssetImpairmentCharges") };
    settleRestructuring(lines);
    expect(lines.restructuringCharges!.value).toBe(0);
    expect(lines.restructuringCharges!.source.kind).toBe("derived");
    const apart: Lines = { restructuringCharges: reported(30 * M, "RestructuringCharges"), impairmentCharges: reported(3965 * M, "AssetImpairmentCharges") };
    settleRestructuring(apart);
    expect(apart.restructuringCharges!.value).toBe(30 * M);
    void derived;
  });

  it("keeps the documented recurrence test on what is left of a settled charge", () => {
    const years = [2021, 2022, 2023, 2024, 2025].map((year) => incomeStatement({ date: `${year}-12-31`, fiscalYear: year, period: "FY", revenue: 1000 * M, operatingIncome: 100 * M, restructuringCharges: 10 * M }));
    const recurring = { ...company([]), annual: { incomeStatements: years, balanceSheets: [], cashFlowStatements: [] } };
    expect(recurringCharge(recurring, "restructuring")).toEqual({ median: 10 * M, booked: 5, years: 5 });
  });
});
