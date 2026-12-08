import { describe, expect, it } from "vitest";
import type { WorkspaceInputs } from "@/workspace/model";
import {
  clearOverride,
  createWorkspaceStore,
  setDcfSetting,
  setDeal,
  setHorizon,
  setOverride,
  setShared,
  setSharePrice,
  setTranche,
} from "@/workspace/store";

const flat = (value: number, years = 5): number[] => new Array<number>(years).fill(value);

const inputs = (): WorkspaceInputs => ({
  shared: {
    projectionYears: 5,
    revenueGrowth: [0.1, 0.08, 0.06, 0.04, 0.03],
    cogsPercent: flat(0.55),
    sgaPercent: flat(0.14),
    rndPercent: flat(0.05),
    otherOpexPercent: flat(0),
    sbcPercent: flat(0.01),
    daPercent: flat(0.04),
    capexPercent: flat(0.05),
    nwcPercent: flat(0.1),
    taxRate: 0.25,
  },
  overrides: { dcf: {}, lbo: {} },
  dcf: {
    riskFreeRate: 0.05, beta: 1.1, equityRiskPremium: 0.0423, sizePremium: 0, companySpecificPremium: 0,
    preTaxCostOfDebt: 0.06, equityWeight: 0.9, debtWeight: 0.1, waccOverride: null, terminalGrowthRate: 0.025,
    exitMultiple: 9, terminalValueMethod: "blended", blendWeight: 0.5, useMidYearConvention: true, addBackSBC: false,
    netDebt: 140, minorityInterest: 5, preferredEquity: 0, otherAdjustments: 0, dilutedShares: 50,
    equityInvestments: 0, pensionDeficit: 0, leaseLiabilities: 0, includeLeases: false, shareBasis: "",
    normaliseTerminalYear: true, terminalFixedAssetPercent: 0, stubFraction: 0, valuationDate: null, periodEnd: null, creditRating: null,
  },
  deal: {
    entryMode: "premium", sharePrice: 40, premiumPct: 0.3, entryMultiple: 11, feesPct: 0.02, financingFeesPct: 0, sizingNote: null, minimumCash: 0,
    managementRolloverPct: 0, exitYear: 5, exitMultiple: 11, exitCostsPct: 0.02, managementDilutionPct: 0,
    baseRateForecast: flat(0.045), managementFee: 0,
    tranches: [
      {
        name: "Term loan B", type: "TLB", multipleOfEbitda: 4, commitmentMultiple: null, rateType: "floating",
        fixedRate: null, spread: 0.03, amortizationPct: 0.01, cashSweepPct: 1, cashSweepPriority: 1, maturityYears: 7,
        callProtectionYears: 0, prepaymentPenaltyPct: 0, pikRate: null, commitmentFeePct: null,
      },
    ],
  },
  activeCase: "base",
  sharePrice: null,
  peers: [],
  peerPrices: {},
  deals: [],
  investmentsAsCash: true,
  ebitdaAdjustments: { apply: false, restructuring: 0, impairment: 0, disposalGains: 0, leaseCosts: 0, other: 0 },
});

describe("edits", () => {
  it("change one year of a shared assumption and nothing else", () => {
    const before = inputs();
    const after = setShared(before, "revenueGrowth", 1, 0.09);
    expect(after.shared.revenueGrowth).toEqual([0.1, 0.09, 0.06, 0.04, 0.03]);
    expect(before.shared.revenueGrowth[1]).toBe(0.08);
    expect(after.shared.cogsPercent).toBe(before.shared.cogsPercent);
  });

  it("return the same object when the value does not change, so no undo step is recorded", () => {
    const before = inputs();
    expect(setShared(before, "revenueGrowth", 1, 0.08)).toBe(before);
    expect(setShared(before, "taxRate", 0, 0.25)).toBe(before);
    expect(setDcfSetting(before, "beta", 1.1)).toBe(before);
    expect(setDeal(before, "premiumPct", 0.3)).toBe(before);
    expect(setTranche(before, 0, "spread", 0.03)).toBe(before);
  });

  it("set the tax rate, which has one value for all years", () => {
    expect(setShared(inputs(), "taxRate", 3, 0.21).shared.taxRate).toBe(0.21);
  });

  it("give one model its own value, starting from the shared one", () => {
    const after = setOverride(inputs(), "dcf", "capexPercent", 2, 0.08);
    expect(after.overrides.dcf.capexPercent).toEqual([0.05, 0.05, 0.08, 0.05, 0.05]);
    expect(after.overrides.lbo).toEqual({});
    expect(after.shared.capexPercent).toEqual(flat(0.05));
    // A second edit builds on the first.
    expect(setOverride(after, "dcf", "capexPercent", 0, 0.06).overrides.dcf.capexPercent).toEqual([0.06, 0.05, 0.08, 0.05, 0.05]);
  });

  it("put a model back on the shared value", () => {
    const overridden = setOverride(inputs(), "lbo", "taxRate", 0, 0.28);
    expect(overridden.overrides.lbo.taxRate).toBe(0.28);
    expect(clearOverride(overridden, "lbo", "taxRate").overrides.lbo).toEqual({});
    expect(clearOverride(overridden, "dcf", "taxRate")).toBe(overridden);
  });

  it("stretch every per-year input when the horizon grows, and trim when it shrinks", () => {
    const withOverride = setOverride(inputs(), "dcf", "capexPercent", 4, 0.07);
    const longer = setHorizon(withOverride, 7);
    expect(longer.shared.projectionYears).toBe(7);
    expect(longer.shared.revenueGrowth).toEqual([0.1, 0.08, 0.06, 0.04, 0.03, 0.03, 0.03]);
    expect(longer.overrides.dcf.capexPercent).toEqual([0.05, 0.05, 0.05, 0.05, 0.07, 0.07, 0.07]);
    expect(longer.deal.baseRateForecast).toHaveLength(7);
    expect(setHorizon(longer, 5).shared.revenueGrowth).toEqual([0.1, 0.08, 0.06, 0.04, 0.03]);
  });

  it("pull the exit year in when the horizon shrinks below it", () => {
    const sevenYear = setDeal(setHorizon(inputs(), 7), "exitYear", 7);
    expect(setHorizon(sevenYear, 5).deal.exitYear).toBe(5);
  });

  it("change a deal term and a tranche", () => {
    expect(setDeal(inputs(), "premiumPct", 0.25).deal.premiumPct).toBe(0.25);
    expect(setTranche(inputs(), 0, "multipleOfEbitda", 5).deal.tranches[0]!.multipleOfEbitda).toBe(5);
    expect(setTranche(inputs(), 9, "multipleOfEbitda", 5).deal.tranches).toHaveLength(1);
  });
});

describe("a typed share price", () => {
  it("is read by the buyout too, so the offer can be priced off it", () => {
    const next = setSharePrice(inputs(), 42);
    expect(next.sharePrice).toBe(42);
    expect(next.deal.sharePrice).toBe(42);
  });

  it("puts the buyout back on a multiple when it is cleared", () => {
    const priced = { ...setSharePrice(inputs(), 42) };
    priced.deal = { ...priced.deal, entryMode: "premium" };
    const cleared = setSharePrice(priced, null);
    expect(cleared.sharePrice).toBeNull();
    expect(cleared.deal.entryMode).toBe("multiple");
  });

  it("changes nothing when the price is the same", () => {
    const priced = setSharePrice(inputs(), 42);
    expect(setSharePrice(priced, 42)).toBe(priced);
  });

  it("survives a reset, which is for assumptions", () => {
    const store = createWorkspaceStore(inputs());
    store.getState().edit((current) => setSharePrice(current, 42));
    store.getState().edit((current) => setDcfSetting(current, "beta", 2));
    store.getState().reset();
    expect(store.getState().inputs.sharePrice).toBe(42);
    expect(store.getState().inputs.deal.sharePrice).toBe(42);
    expect(store.getState().inputs.dcf.beta).toBe(inputs().dcf.beta);
  });
});

describe("undo and redo", () => {
  it("step back and forward through edits", () => {
    const store = createWorkspaceStore(inputs());
    store.getState().edit((i) => setShared(i, "taxRate", 0, 0.21));
    store.getState().edit((i) => setDcfSetting(i, "beta", 1.3));
    expect(store.getState().inputs.dcf.beta).toBe(1.3);

    store.getState().undo();
    expect(store.getState().inputs.dcf.beta).toBe(1.1);
    expect(store.getState().inputs.shared.taxRate).toBe(0.21);

    store.getState().undo();
    expect(store.getState().inputs.shared.taxRate).toBe(0.25);
    store.getState().undo(); // nothing left; must not throw
    expect(store.getState().past).toHaveLength(0);

    store.getState().redo();
    store.getState().redo();
    expect(store.getState().inputs.dcf.beta).toBe(1.3);
    expect(store.getState().future).toHaveLength(0);
  });

  it("drop the redo steps after a new edit", () => {
    const store = createWorkspaceStore(inputs());
    store.getState().edit((i) => setShared(i, "taxRate", 0, 0.21));
    store.getState().undo();
    store.getState().edit((i) => setShared(i, "taxRate", 0, 0.3));
    expect(store.getState().future).toHaveLength(0);
    store.getState().redo();
    expect(store.getState().inputs.shared.taxRate).toBe(0.3);
  });

  it("record nothing for an edit that changes nothing", () => {
    const store = createWorkspaceStore(inputs());
    store.getState().edit((i) => setShared(i, "taxRate", 0, 0.25));
    expect(store.getState().past).toHaveLength(0);
    expect(store.getState().previous).toBeNull();
  });

  it("remember the inputs before the last edit, so moved figures can be marked", () => {
    const store = createWorkspaceStore(inputs());
    store.getState().edit((i) => setShared(i, "taxRate", 0, 0.21));
    expect(store.getState().previous!.shared.taxRate).toBe(0.25);
    store.getState().undo();
    expect(store.getState().previous!.shared.taxRate).toBe(0.21);
  });

  it("reset to the opening inputs as one undoable step, keeping the case in view", () => {
    const store = createWorkspaceStore(inputs());
    store.getState().edit((i) => setShared(i, "taxRate", 0, 0.21));
    store.getState().setCase("upside");
    store.getState().reset();
    expect(store.getState().inputs.shared.taxRate).toBe(0.25);
    expect(store.getState().inputs.activeCase).toBe("upside");
    store.getState().undo();
    expect(store.getState().inputs.shared.taxRate).toBe(0.21);
  });

  it("treat a change of case as a change of view: no undo step, nothing marked as moved", () => {
    const store = createWorkspaceStore(inputs());
    store.getState().setCase("downside");
    expect(store.getState().inputs.activeCase).toBe("downside");
    expect(store.getState().past).toHaveLength(0);
    expect(store.getState().previous).toBeNull();
  });
});
