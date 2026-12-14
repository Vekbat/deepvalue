import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import type { ValuationCase } from "@/engines/shared/defaults";
import { adjustedFinancials } from "@/workspace/adjustments";
import { loadCompany } from "@/workspace/load";
import { entryFigures, entryOptions, evaluate, type WorkspaceInputs } from "@/workspace/model";
import { dilution, models } from "../../scripts/refresh/reconcileOperating";
import { Audit } from "../../scripts/refresh/reconcileStatements";

vi.mock("server-only", () => ({}));

async function buyout(ticker: string, scenario: ValuationCase, setup?: (inputs:WorkspaceInputs) => void) {
  const loaded = await loadCompany(ticker,resolveDataSources({DATA_MODE:"demo"}));
  if (!loaded.ok || loaded.kind !== "operating") throw Error("Missing "+ticker);
  const {company,quote} = loaded.data;
  const defaults = structuredClone(loaded.data.defaults);
  setup?.(defaults);
  const f = adjustedFinancials(toHistoricalFinancials(company),defaults.ebitdaAdjustments);
  const {ltmRevenue,ltmEbitda:ebitda,cash,otherClaims:other} = entryFigures(f,entryOptions(defaults,quote!.price));
  const results = evaluate(f,quote,defaults);
  const lbo = results.lbo[scenario];
  if (!lbo.ok) throw Error(lbo.error);
  function inspect() {
    const audit = new Audit(ticker,company.ltm.incomeStatement!.date);
    models(audit,results,ltmRevenue,dilution(company,quote!.price).shares,{defaults,ebitda,cash,other});
    return audit;
  }
  const checked = inspect();
  expect(checked.issues).toEqual([]);
  const gates = () => inspect().issues.map(issue => issue.gate);
  return { output:lbo.output, assumptions:results.lboOperating[scenario], gates, values:checked.calculations };
}

describe("Independent saved LBO reconciliation", () => {
  it("rejects a fabricated sweep even when all tranche balances still roll forward", async () => {
    const {output:o,gates,values} = await buyout("HCA","base");
    expect(values.baseLboSweepY1USD).toBeGreaterThan(0);
    expect(values.baseLboMoic).toBeCloseTo(values.baseLboProceedsUSD! / o.sourcesAndUses.sponsorEquity,10);
    const tranche = o.debtSchedule.find(t=>t.trancheType==="TLB")!;
    tranche.years[0].cashSweepRepayment += 100e6;
    tranche.years.forEach((y,i) => {
      if (i) y.beginningBalance -= 100e6;
      y.endingBalance -= 100e6;
    });
    o.cashFlowWaterfall.years[0].totalCashSweep += 100e6;
    o.exitAnalysis.debtAtExit -= 100e6;
    const issues = gates();
    expect(issues).not.toContain("base.lbo.roll");
    expect(issues).not.toContain("base.lbo.carry");
    expect(issues).toEqual(expect.arrayContaining(["base.lbo.y1.sweep","base.lbo.y1.Term loan B.end","base.lbo.exitDebt"]));
  });

  it("checks case assumptions, circularity evidence, exit and both return measures", async () => {
    const {output:o,assumptions,gates,values} = await buyout("HCA","upside");
    assumptions.ebitdaMargin[0] += .01;
    o.diagnostics.circularity.converged = false;
    o.diagnostics.circularity.iterations.at(-1)!.maxInterestDelta += 10;
    o.exitAnalysis.exitMultiple += 1;
    o.exitAnalysis.sponsorExitEquity = 0;
    o.returns.grossMoic = 10;
    o.returns.grossIrr = values.upsideLboIrr! + .000051;
    expect(gates()).toEqual(expect.arrayContaining(["y1.margin","convergence","interestDelta","multiple",
      "grossProceeds","moic","irr"].map(k=>"upside.lbo."+k)));
  });

  it("counts AEE's earlier cures as invested and deducts the exit deficit only from proceeds", async () => {
    const {output:o,gates,values} = await buyout("AEE","base");
    const hold = o.cashFlowWaterfall.years.slice(0,o.exitAnalysis.exitYear);
    const prior = hold.slice(0,-1).reduce((total,y)=>total+y.liquidityShortfall,0);
    const settlement = hold.at(-1)!.liquidityShortfall;
    expect(prior).toBeGreaterThan(1);
    expect(settlement).toBeGreaterThan(1);
    expect(values.baseLboCuresUSD).toBeCloseTo(prior,2);
    expect(values.baseLboProceedsUSD).toBeCloseTo(o.exitAnalysis.sponsorExitEquity-settlement,2);
    o.returns.sponsorEquityInvested += settlement;
    o.returns.sponsorExitEquity += settlement;
    o.returns.cashFlows[2] += 100;
    hold[1].liquidityShortfall += 100;
    expect(gates()).toEqual(expect.arrayContaining(["base.lbo.invested","base.lbo.proceeds","base.lbo.flow2","base.lbo.y2.cure"]));
  });

  it("requires zero proceeds and unavailable IRR on a fully impaired downside exit", async () => {
    const {output:o,gates,values} = await buyout("APA","downside",({deal})=>{ deal.exitMultiple = 1; });
    expect(values.downsideLboMoic).toBe(0);
    expect(values.downsideLboIrr).toBeNull();
    o.returns.grossIrr = 0;
    o.returns.sponsorExitEquity = -100;
    expect(gates()).toEqual(expect.arrayContaining(["downside.lbo.irr","downside.lbo.proceeds"]));
  });
});
