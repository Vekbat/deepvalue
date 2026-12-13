import { cashBridge } from "@/terminal/cashBridge";
import assert from "node:assert/strict";
import { loadCompany } from "@/workspace/load";
import { resolveDataSources } from "@/data/sources";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate } from "@/workspace/model";
import { VALUATION_CASES } from "@/engines/shared/defaults";
const near = (a: number, b: number, tol: number) => assert(Math.abs(a - b) <= tol, JSON.stringify({ a, b, tol }));
async function audit() {
  const rows = [];
  let largestIRRGap = 0;
  let debtYears = 0,
    dcf = 0,
    irrs = 0,
    lbos = 0;
  for (const ticker of "AAPL MSFT AMZN NVDA GOOGL APD LIN PPG Q DD IFF JPM MRNA PLD MET".split(" ")) {
    const r = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }));
    if (!r.ok) throw Error(ticker);
    const company = r.data.company;
    const b = company.annual.balanceSheets.at(-1)!,
      c = company.annual.cashFlowStatements.at(-1)!;
    assert.equal(b.date, c.date);
    assert(b.totalAssets && b.totalLiabilities && b.totalStockholdersEquity);
    const claims = [b.totalLiabilities, b.totalStockholdersEquity, b.minorityInterest, b.temporaryEquity].flatMap(
      (v) => (v ? [v.value] : []),
    );
    const gap = b.totalAssets.value - claims.reduce((s, v) => s + v);
    near(gap, 0, 1);
    assert(c.operatingCashFlow && c.investingCashFlow && c.financingCashFlow && c.netChangeInCash);
    const residual =
      c.netChangeInCash.value - c.operatingCashFlow.value - c.investingCashFlow.value - c.financingCashFlow.value;
    const bridge = cashBridge(company);
    assert(bridge);
    const items = [...(bridge.ref?.exchange !== undefined ? [bridge.ref.exchange] : []), ...(bridge.ref?.discontinued ?? [])];
    near(
      residual,
      items.reduce((s, x) => s + x * 1e6, 0),
      1,
    );
    near(bridge.residual, 0, 1e-6);
    rows.push([
      ticker,
      b.date,
      gap / 1e6,
      residual / 1e6,
      items.join(" + ") || "No residual",
      bridge.residual.toFixed(6),
      bridge.ref?.url ?? "",
    ]);
    if (r.kind !== "operating") continue;
    const { defaults, quote } = r.data;
    const m = evaluate(
      adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments),
      quote,
      defaults,
    );
    for (const scenario of VALUATION_CASES) {
      const output = m.dcf[scenario],
        a = m.dcfAssumptions[scenario],
        w = output.wacc;
      const cost = w.isOverride
        ? a.waccOverride!
        : w.equityWeightUsed * w.costOfEquity + w.debtWeightUsed * w.afterTaxCostOfDebt;
      near(cost, w.wacc, 1e-10);
      // Rebuild the post-forecast cash flow and discount each terminal method independently.
      const last = output.projectedFinancials.at(-1)!;
      const growth = a.terminalGrowthRate;
      const nwc = Array.isArray(a.nwcPercent) ? a.nwcPercent.at(-1)! : a.nwcPercent;
      const investment = last.revenue * growth * (nwc + Math.max(0, a.terminalFixedAssetPercent ?? 0));
      const amortization = Math.max(last.da, 0) * (a.terminalAmortizationShare ?? 0);
      const terminalCash = a.normaliseTerminalYear
        ? (last.nopat + (a.addBackSBC ? last.sbc : 0) + amortization) * (1 + growth) - investment
        : last.ufcf * (1 + growth);
      const exit = last.ebitda * a.exitMultiple;
      const years = a.projectionYears - (a.stubFraction ?? 0);
      const p =
        a.terminalValueMethod === "perpetuity"
          ? 1
          : a.terminalValueMethod === "exitMultiple"
            ? 0
            : (a.blendWeight ?? 0.5);
      const tv = output.terminalValue;
      near(exit, tv.exitMultipleTV, 1);
      let pv = ((1 - p) * exit) / (1 + cost) ** years;
      if (p > 0) {
        assert(cost > growth && tv.perpetuityGrowthTV !== null);
        const perpetuity = terminalCash / (cost - growth);
        near(perpetuity, tv.perpetuityGrowthTV, 1);
        pv += (p * perpetuity) / (1 + cost) ** (years - (a.useMidYearConvention ? 0.5 : 0));
      }
      near(pv, tv.pvTerminalValue, 1);
      const ev = output.pvUFCFs.reduce((s, n) => s + n, pv);
      near(ev, output.enterpriseValue, Math.max(1, Math.abs(ev) * 1e-10));
      near(
        (ev - a.netDebt - a.minorityInterest - a.preferredEquity + a.otherAdjustments) / a.dilutedShares,
        output.impliedSharePrice,
        0.00001,
      );
      dcf++;
      const model = m.lbo[scenario];
      if (!model.ok) continue;
      lbos++;
      const { sourcesAndUses: s, debtSchedule, returns } = model.output;
      const tolerance = Math.max(1e-6, s.totalUses * 1e-9);
      near(s.totalUses, s.totalDebt + s.managementRollover + s.sponsorEquity + s.otherSources, tolerance);
      for (const t of debtSchedule)
        for (const [i, y] of t.years.entries()) {
          if (i) near(y.beginningBalance, t.years[i - 1].endingBalance, tolerance);
          near(
            y.endingBalance,
            y.beginningBalance + y.pikInterest + y.revolverDraw - y.mandatoryAmortization - y.cashSweepRepayment,
            tolerance,
          );
          debtYears++;
        }
      const { cashFlows: f, grossIrr: irr, grossMoic: moic, sponsorEquityInvested: equity } = returns;
      if (irr != null) {
        const pv = (rate: number) => f.reduce((npv, cf, i) => npv + cf / (1 + rate) ** i, 0);
        let left = -0.99999,
          right = 10;
        assert(pv(left) * pv(right) <= 0);
        for (let iteration = 0; iteration < 80; iteration++) {
          const mid = (left + right) / 2;
          if (pv(mid) * pv(left) > 0) left = mid;
          else right = mid;
        }
        // The existing IRR solver promises 1 bp in rate space. Compare independently solved rates, not dollar NPV.
        near(irr, right, 0.0001);
        largestIRRGap = Math.max(largestIRRGap, Math.abs(irr - right));
        irrs++;
      }
      if (moic != null) near(moic, 1 + f.reduce((sum, v) => sum + v, 0) / equity, 1e-9);
    }
  }
  console.log(
    "Ticker,Annual end,Balance residual USD m,Cash before reconciliation USD m,FX then discontinued CFO CFI CFF USD m,Residual USD m,10-K",
  );
  rows.forEach((row) => console.log(row.join(",")));
  console.error({ dcf, lbos, debtYears, irrs, largestIRRGap });
}
void audit();
