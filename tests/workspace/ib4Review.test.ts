import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { blendedUnlevered, peerBeta, peerDebtWeight, TARGET_DEBT_WEIGHT_CAP, type RegressionBeta } from "@/data/reference/betas";
import { LISTED_MINORITIES, listedMinority } from "@/data/reference/listedMinorities";
import { pandemicRevenue } from "@/data/reference/pandemic";
import { calculateDCF } from "@/engines/dcf";
import { ebitdaMarginForYear } from "@/engines/shared/projections";
import { adjustedFinancials } from "@/workspace/adjustments";
import { minorityClaim } from "@/workspace/capital";
import { CAPTIVE_LBO_REASON, headlineLens } from "@/workspace/lens";
import { evaluate } from "@/workspace/model";
import { liveReview } from "@/workspace/review";
import { impliedTitle, reverseRows } from "@/workspace/tables/dcf";

vi.mock("server-only", () => ({}));
const { loadWorkspace } = await import("@/workspace/load");

/** The fixes from the IB VP's fourth review on the model side. */

const open = async (ticker: string) => {
  process.env.DATA_MODE = "demo";
  const loaded = await loadWorkspace(ticker);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const data = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  return { data, financials, results: evaluate(financials, data.quote, data.defaults) };
};

describe("the WACC (item 3)", () => {
  const beta = (weekly: number, monthly: number | null, debtToEquity = 0): RegressionBeta => ({
    raw: weekly,
    unlevered: weekly,
    observations: 104,
    end: "2026-12-07",
    debtToEquity,
    taxRate: 0.21,
    ...(monthly !== null ? { monthly: { raw: monthly, unlevered: monthly, observations: 59, end: "2026-12" } } : {}),
  });

  it("blends the two-year weekly beta with the five-year monthly one, half and half", () => {
    expect(blendedUnlevered(beta(0.08, 0.32))).toBeCloseTo(0.2, 12);
    expect(blendedUnlevered(beta(0.9, null))).toBe(0.9);
    const lookup = (t: string) => ({ A: beta(0.1, 0.5), B: beta(0.2, 0.6), C: beta(0.3, null) })[t] ?? null;
    expect(peerBeta(["A", "B", "C"], lookup)!.median).toBeCloseTo(0.3, 12);
  });

  it("takes a target capital structure from the peers' median debt weight, held at half (Charter's cable peers)", () => {
    const lookup = (t: string) => ({ A: beta(1, 1, 0.25), B: beta(1, 1, 4), C: beta(1, 1, 9) })[t] ?? null;
    const target = peerDebtWeight(["A", "B", "C"], lookup)!;
    expect(target.median).toBeCloseTo(0.8, 3);
    expect(target.value).toBe(TARGET_DEBT_WEIGHT_CAP);
    expect(target.capped).toBe(true);
  });

  it("opens Charter at the peers' target weight, not its own 84% debt weight on a depressed price", async () => {
    const { data, results } = await open("CHTR");
    expect(data.defaults.dcf.capitalBasis).toBe("peers");
    expect(data.defaults.dcf.debtWeight).toBeLessThanOrEqual(TARGET_DEBT_WEIGHT_CAP);
    expect(results.dcf.base.wacc.costOfEquity).toBeLessThan(0.1);
  });

  it("holds the cost of equity at no less than the cost of debt plus the spread", async () => {
    const { data, financials } = await open("HCA");
    const dcf = evaluate(financials, data.quote, { ...data.defaults, dcf: { ...data.defaults.dcf, beta: 0.1 } }).dcf.base;
    expect(dcf.wacc.costOfEquityFloored).toBe(true);
    expect(dcf.wacc.costOfEquity).toBeCloseTo(data.defaults.dcf.preTaxCostOfDebt + 0.02, 12);
  });
});

describe("the projection base (item 4)", () => {
  it("leaves 3M's 2023 settlement year out of the margins: back near 0.45x, not 0.10x", async () => {
    const { data, results } = await open("MMM");
    expect(data.notes.join(" ")).toContain("FY2023");
    expect(data.notes.join(" ")).not.toContain("cyclical peak");
    expect(results.dcf.base.projectedFinancials[0]!.ebitda).toBeGreaterThan(5000);
  });

  it("starts at the last twelve months' margin and fades to the three-year average", async () => {
    const { data } = await open("HCA");
    const shared = data.defaults.shared;
    const note = data.notes.find((entry) => entry.startsWith("Margins start at the last twelve months'"));
    expect(note).toBeDefined();
    expect(ebitdaMarginForYear(shared, 0)).not.toBeCloseTo(ebitdaMarginForYear(shared, shared.projectionYears - 1), 4);
  });

  it("does not capitalise a commodity spike: Marathon Petroleum grows from its latest fiscal year on mid-cycle margins", async () => {
    const { data, financials, results } = await open("MPC");
    expect(data.notes.some((entry) => entry.includes("commodity price spike") || entry.includes("cyclical peak"))).toBe(true);
    const ltm = financials.ltm.incomeStatement!.revenue! / 1e6;
    expect(results.dcf.base.projectedFinancials[0]!.revenue).toBeLessThan(ltm);
  });

  it("measures Las Vegas Sands' growth past the pandemic years", async () => {
    expect(pandemicRevenue("LVS")!.fall).toBeGreaterThan(0.15);
    const { data } = await open("LVS");
    expect(data.notes.join(" ")).toContain("rebound");
    expect(data.defaults.shared.revenueGrowth[0]).toBeLessThan(0.15);
  });

  it("never reverts managed care's margin upward (UnitedHealth)", async () => {
    const { data, financials } = await open("UNH");
    const shared = data.defaults.shared;
    const ltm = financials.ltm.incomeStatement!;
    const margin = ltm.ebitda! / ltm.revenue!;
    for (let i = 0; i < shared.projectionYears; i += 1) expect(ebitdaMarginForYear(shared, i)).toBeLessThanOrEqual(margin + 0.01);
  });
});

describe("the market-implied view (item 5)", () => {
  it("solves for the growth and the margin that give the share price", async () => {
    const { data, results } = await open("AAPL");
    const dcf = results.dcf.base;
    const margin = dcf.reverseDCF.impliedEbitdaMargin!;
    expect(margin).toBeGreaterThan(0);
    // Re-running the DCF at the implied margin gives the share price.
    const assumptions = results.dcfAssumptions.base;
    const shifted = { ...assumptions, cogsPercent: dcf.projectedFinancials.map((year, i) => (assumptions.cogsPercent[i] ?? 0) + year.ebitdaMargin - margin) };
    expect(calculateDCF(results.dcfHistoricals, shifted).impliedSharePrice).toBeCloseTo(data.quote!.price, 1);
    expect(impliedTitle(dcf, data.quote)).toContain((margin * 100).toFixed(1) + "% EBITDA margin");
    expect(reverseRows(dcf, data.defaults.dcf.terminalGrowthRate, data.quote).rows.map((row) => row.key)).toEqual(["impliedGrowth", "impliedMargin", "impliedTerminal", "impliedValue"]);
  });

  it("serves the starting peers with the page, so the comparables lead UnitedHealth's first paint", async () => {
    const { data } = await open("UNH");
    expect(Object.keys(data.peerSeed ?? {}).sort()).toEqual([...data.defaults.peers].sort());
    expect(headlineLens(data.lens, { ltmEbitda: 1, terminalShare: 0.5 })).toMatchObject({ lead: "comps", multiple: "priceEarnings" });
  });
});

describe("captives (item 6)", () => {
  it.each(["GM", "DE", "CAT"])("%s: comps lead on P/E and no buyout is modelled", async (ticker) => {
    const { data, results } = await open(ticker);
    expect(data.lens?.captiveFinance).toBe(true);
    expect(headlineLens(data.lens, { ltmEbitda: 1, terminalShare: 0.5 }).lead).toBe("comps");
    expect(results.lbo.base).toEqual({ ok: false, error: CAPTIVE_LBO_REASON });
    expect(results.sponsorPrice.base.reason).toBe(CAPTIVE_LBO_REASON);
  });

  it("nets GM Financial's receivables out of the comparables' consolidated net debt (the DCF's bridge takes the industrial business's own instead)", async () => {
    const { data } = await open("GM");
    const { peerFigures } = await import("@/workspace/peers");
    const figures = peerFigures(toHistoricalFinancials(data.company), "GM", "LTM", data.quote!.price);
    expect(figures.netDebtAndOtherClaims! / 1e9).toBeLessThan(30);
  });
});

describe("listed minorities at market (item 7)", () => {
  it("values Sands China's minority at its price, not Las Vegas Sands' P/E on their profit", async () => {
    const listed = listedMinority("LVS")!;
    // src/data/reference/listedMinorities.json at e8c52acd. The 2025 annual
    // report used in the Dec 8 capture predates the September ownership update.
    const annual = { parentShare: 0.748, shares: 8_093_379_566, price: 10.16, usdPerUnit: 0.12764 };
    const snapshot = await loadSnapshot("LVS");
    if (listed.priceDate === "2026-12-08") {
      // The legacy file rounded both quote and FX after computing the claim.
      expect(listed).toMatchObject({ ...annual, minorityValueUsd: 2_644_908_623 });
    } else {
      expect(listed.fxDate).toBe(snapshot.quote!.asOf);
      expect(listed.minorityValueUsd).toBe(Math.round(
        (1 - listed.parentShare) * listed.shares * listed.price * listed.usdPerUnit,
      ));
    }
    if (LISTED_MINORITIES.source.startsWith("Yahoo Finance regular close")) {
      expect(listed.ownershipAsOf).toBe("2026-09-30");
      expect(listed.ownershipSource).toContain("0001300514-26-000103");
      expect(listed.ownershipSource).toContain("75.56 %");
      expect(listed.parentShare).toBe(0.7556);
    } else {
      expect(listed.ownershipSource).toContain("74.80% ownership");
      expect(listed.parentShare).toBeCloseTo(annual.parentShare, 3);
    }
    const financials = toHistoricalFinancials(snapshot.financials);
    const claim = minorityClaim(financials, 25e9);
    expect(claim.value).toBe(listed.minorityValueUsd);
    expect(claim.basis).toContain("Sands China");
    expect(claim.value).toBeGreaterThan(2e9);
  });
});

describe("the review reason, recomputed on edit (item 2)", () => {
  const lens = { utility: false, managedCare: false, review: "The DCF is 5.3x the share price." };

  it("keeps the saved reason at the starting assumptions, and recomputes it once edited", async () => {
    const { data, financials, results } = await open("CHTR");
    expect(liveReview(lens, false, financials, results, data.quote)).toBe(lens);
    const edited = liveReview(lens, true, financials, results, data.quote);
    expect(edited.reviewEdited).toBe(true);
    expect(edited.review).toContain("The DCF on the assumptions in use is");
    expect(edited.review).toContain("x the share price");
    // An edit that brings the DCF back in range clears it.
    const inRange = evaluate(financials, data.quote, { ...data.defaults, dcf: { ...data.defaults.dcf, waccOverride: 0.085 } });
    expect(liveReview(lens, true, financials, inRange, data.quote).review).toBeNull();
  });

  it("leaves a company not opened under review alone", async () => {
    const { data, financials, results } = await open("HCA");
    const clean = { ...lens, review: null };
    expect(liveReview(clean, true, financials, results, data.quote)).toBe(clean);
  });
});
