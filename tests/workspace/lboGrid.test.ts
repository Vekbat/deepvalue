import { describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { EQUITY_RISK_PREMIUM, RISK_FREE_RATE_SNAPSHOT, industryBetaForSic } from "@/data/reference";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { defaultInputs, entryExitGrid, evaluate } from "@/workspace/model";

describe("the entry against exit multiple grid", () => {
  it.each(DEMO_TICKERS)("%s: its cell at the multiples in use is the headline IRR, in every case", async (ticker) => {
    const snapshot = await loadSnapshot(ticker);
    const financials = toHistoricalFinancials(snapshot.financials);
    const industry = industryBetaForSic(snapshot.financials.identity.sic);
    const { inputs } = defaultInputs(financials, snapshot.quote, {
      riskFreeRate: RISK_FREE_RATE_SNAPSHOT.value,
      equityRiskPremium: EQUITY_RISK_PREMIUM.value,
      industryBeta: industry.beta.beta,
      industryDebtToEquity: industry.beta.debtToEquity,
    });
    const results = evaluate(financials, snapshot.quote, inputs);
    for (const valuationCase of VALUATION_CASES) {
      const lbo = results.lbo[valuationCase];
      if (!lbo.ok) continue;
      const entry = lbo.output.entryValuation.entryMultiple;
      const exit = lbo.output.exitAnalysis.exitMultiple;
      const grid = entryExitGrid(financials, { ...inputs, activeCase: valuationCase }, valuationCase, entry);
      const centre = grid.find((cell) => Math.abs(cell.entryMultiple - entry) < 1e-9 && Math.abs(cell.exitMultiple - exit) < 1e-9);
      expect(centre, `${ticker} ${valuationCase}`).toBeDefined();
      if (lbo.output.returns.grossIrr === null) expect(centre!.irr).toBeNull();
      else expect(centre!.irr!).toBeCloseTo(lbo.output.returns.grossIrr, 9);
    }
  });
});
