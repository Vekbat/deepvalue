import { peerEstimate, withDec8Peers } from "./helpers/terminalPeers";
import q from "@/data/demo/Q.json";
import { dec8, marketFor, stubAt } from "./fixtures/dec2026";
import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { adjustedFinancials } from "@/workspace/adjustments";
import { loadWorkspace } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { attribution, attributionBridge, type Stress } from "@/terminal/attributionEngine";
import { GET, POST } from "@/app/api/terminal/attribution/route";
import { filingHold } from "@/data/universe/filingHolds";

vi.mock("server-only", () => ({}));
vi.mock("@/terminal/data", () => ({ snapshot: () => ({ key: "fixture" }) }));

const flat = { capex: 0, workingCapital: 0, wacc: 0, growth: 0, exit: 0, debt: 0, shares: 0 };
const stress = { ...flat, capex: 10, workingCapital: 20, wacc: 25, growth: -50, debt: 1000, shares: 3 };

// Independent check in USD millions using Q's saved LTM $5,490m sales,
// starting assumptions and terminal asset ratios. No DCF engine imports.
// Straight-line schedules interpolate the first and final year inputs.
const tax = 0.1984325675003403;
// A weekly release may withhold any issuer pending SEC review (src/data/universe/pending-filings.json). The model's own
// figures are read unheld, as tests/helpers/modelData.ts does; only the API checks what a reader is served.
const unheld = { holds: false } as const;
const current = { ...marketFor("Q", tax), stub: stubAt(q.financials.ltm.incomeStatement.date, q.quote.asOf) };

function qValue(growthChange: number, marginChange: number, shock: Stress = flat, basis = current) {
  const da = 0.08995183192017608;
  const { beta, debtWeight, riskFree, premium, stub } = basis;
  const debtRate = riskFree + 0.004;
  const wacc = (1 - debtWeight) * Math.max(debtRate + 0.02, riskFree + beta * premium)
    + debtWeight * debtRate * (1 - tax) + shock.wacc / 10000;
  const terminal = basis.growth + shock.growth / 10000;
  const capex = 0.0544448961094268 + shock.capex / 10000;
  const wc = 0.09625590591107883 + shock.workingCapital / 10000;
  let sales = 5490,
    ev = 0;
  for (let year = 0; year < 5; year++) {
    const weight = year / 4;
    const growth = (1 - weight) * 0.08544499180540677 + weight * 0.03 + growthChange;
    const margin = (1 - weight) * 0.26612021857923496 + weight * 0.28752370365540475 + marginChange;
    const workingInvestment = wc * sales * growth;
    sales *= 1 + growth;
    const nopat = sales * (margin - da) * (1 - tax);
    const fcf = nopat + sales * (da - capex) - workingInvestment;
    const t = year === 0 ? (1 - stub) / 2 : year + 0.5 - stub;
    ev += (fcf * (year === 0 ? 1 - stub : 1)) / (1 + wacc) ** t;
    if (year === 4) {
      const next = (nopat + sales * da * 0.551) * (1 + terminal) - sales * terminal * (0.336 + wc);
      ev += next / (wacc - terminal) / (1 + wacc) ** t;
    }
  }
  return (ev - 2895 - shock.debt - 783.3333333333333 - 2 + 372) / (209.043355 * (1 + shock.shares / 100));
}

describe("saved DCF attribution", () => {
  it("retains the December 8 Q attribution inputs and both sides of the stress", async () => {
    const historical = {
      stub: stubAt("2026-09-30", dec8), riskFree: 0.0501, premium: 0.0423, growth: 0.025, debtWeight: 0.03,
      beta: (Math.round((0.67 * 1.679 + 0.33) * 1000) / 1000) * (1 + (1 - tax) * 0.03 / 0.97),
    };
    const loaded = await loadWorkspace("Q", resolveDataSources({ DATA_MODE: "demo" }));
    if (!loaded.ok) throw new Error(loaded.failure.message);
    const { defaults, company, quote } = loaded.data;
    const inputs = { ...defaults, dcf: {
      ...defaults.dcf, riskFreeRate: 0.0501, equityRiskPremium: 0.0423, preTaxCostOfDebt: 0.0541,
      beta: 1.4910705344624848, debtWeight: 0.03, equityWeight: 0.97, terminalGrowthRate: 0.025,
      stubFraction: 0.189, valuationDate: dec8,
    } };
    const financials = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
    const result = evaluate(financials, { ...quote!, price: 109.83, asOf: dec8 }, inputs);
    expect(historical.stub).toBe(0.189);
    expect(qValue(0, 0, flat, historical)).toBeCloseTo(57.60896229323238, 8);
    expect(qValue(0.02, 0.02, flat, historical)).toBeCloseTo(70.40372907852895, 8);
    expect(qValue(-0.02, -0.02, flat, historical)).toBeCloseTo(46.242918687552596, 8);
    expect(qValue(0.02, 0.02, stress, historical)).toBeCloseTo(58.36870752070089, 8);
    expect(attributionBridge(result, "upside")!.start).toBeCloseTo(qValue(0, 0, flat, historical), 8);
    expect(attributionBridge(result, "upside")!.end).toBeCloseTo(qValue(0.02, 0.02, flat, historical), 8);
    expect(attributionBridge(result, "downside")!.end).toBeCloseTo(qValue(-0.02, -0.02, flat, historical), 8);
    expect(attributionBridge(result, "upside", stress)!.end).toBeCloseTo(qValue(0.02, 0.02, stress, historical), 8);
  });

  it("ties Q upside, downside and isolated paths to an independent perpetuity model", async () => {
    const result = (await attribution("Q", undefined, unheld))!;
    for (const side of ["upside", "downside"] as const) {
      const b = result[side]!;
      const d = side === "upside" ? 0.02 : -0.02;
      const start = qValue(0, 0);
      expect(b.start).toBeCloseTo(start, 8);
      expect(b.end).toBeCloseTo(qValue(d, d), 8);
      expect(b.effects[0]!.delta).toBeCloseTo(qValue(d, 0) - start, 8);
      expect(b.effects[1]!.delta).toBeCloseTo(qValue(0, d) - start, 8);
      expect(b.effects[2]!.delta).toBeCloseTo(qValue(d, d) - qValue(d, 0) - qValue(0, d) + start, 8);
    }
  });

  it("ties a joint stress and every isolated Q change to the same independent model", async () => {
    const b = (await attribution("Q", stress, unheld))!.upside!;
    expect(b.end).toBeCloseTo(qValue(0.02, 0.02, stress), 8);
    const drivers = {
      Capex: "capex",
      "Working capital": "workingCapital",
      WACC: "wacc",
      Terminal: "growth",
      "Net debt": "debt",
      Shares: "shares",
    } as const;
    for (const [key, input] of Object.entries(drivers)) {
      expect(b.effects.find((e) => e.label === key)!.delta).toBeCloseTo(
        qValue(0, 0, { ...flat, [input]: stress[input] }) - qValue(0, 0),
        8,
      );
    }
    expect(b.effects.reduce((s, e) => s + e.delta, b.start)).toBeCloseTo(b.end, 9);
  });

  it("keeps peer quartiles independent of DCF adjustments", async () => {
    // The saved model, whatever the published release withholds: the API itself publishes (holds applied).
    const current = (await attribution("APD", stress, { holds: false }))!;
    expect(current.peer).toEqual((await attribution("APD", undefined, { holds: false }))!.peer);
    expect(current.peer!.count).toBe(4);
    for (const [key, q] of [["low", 0.25], ["mid", 0.5], ["high", 0.75]] as const) {
      expect(current.peer![key].perShare).toBeCloseTo(peerEstimate("APD", null, q).price, 7);
    }
    expect(current.upside!.effects.find((e) => e.label === "Net debt")!.delta).toBeCloseTo(-1000 / 222.693409, 8);
    const result = (await withDec8Peers("APD", (ticker) => attribution(ticker, stress)))!;
    expect(result.peer!.count).toBe(4);
    expect(result.peer!.mid.perShare).toBeCloseTo(((19.21870032648783 + 20.084098916457616) / 2 * 4697.1 - 13841.9) / 222.693409, 7);
    expect(result.peer!.high.perShare).toBeCloseTo(((0.75 * 20.084098916457616 + 0.25 * 24.941880744460057) * 4697.1 - 13841.9) / 222.693409, 7);
    expect(result.upside!.effects.find((e) => e.label === "Net debt")!.delta).toBeCloseTo(-1000 / 222.693409, 8);
  });

  it("retains signed equity shortfalls and abstains on specialists", async () => {
    const result = (await attribution("MRNA", undefined, unheld))!;
    expect(result.upside!.start).toBeLessThan(0);
    expect(result.upside!.delta).toBeLessThan(0);
    expect(result.peer).toBeNull();
    expect(await attribution("JPM", undefined, unheld)).toBeNull();
  });

  it("rejects stale snapshots, invalid shocks, and an impossible perpetuity", async () => {
    const url = (ticker = "Q") => `https://example.test/api/terminal/attribution?ticker=${ticker}&snapshot=`;
    const post = (body: unknown, ticker = "Q") => POST(new Request(url(ticker) + "fixture", { method: "POST", body: JSON.stringify(body) }));
    expect((await GET(new Request(url() + "stale"))).status).toBe(409);
    expect((await post({ ...flat, shares: -100 })).status).toBe(400);
    // The impossible perpetuity is refused by the model itself, held or not, and the API answers 422.
    expect(await attribution("Q", { ...flat, growth: 1000 }, unheld)).toMatchObject({ upside: null, downside: null });
    expect((await post({ ...flat, growth: 1000 })).status).toBe(422);
    if (filingHold("Q")) {
      // Withheld pending SEC review: the API serves no attribution for Q, saved or stressed. The figures it would
      // serve are tied to the independent model unheld above.
      expect((await GET(new Request(url() + "fixture"))).status).toBe(422);
      expect((await post(stress)).status).toBe(422);
      // HCA anchors the public receipt. PendingFilings rejects any register that withholds it.
      expect((await GET(new Request(url("HCA") + "fixture"))).status).toBe(200);
      expect((await post(stress, "HCA")).status).toBe(200);
      return;
    }
    const saved = await (await GET(new Request(url() + "fixture"))).json();
    expect(saved.upside.end).toBeCloseTo(qValue(0.02, 0.02), 8);
    const bumped = await (await post(stress)).json();
    expect(bumped.upside.end).toBeCloseTo(qValue(0.02, 0.02, stress), 8);
  });
});
