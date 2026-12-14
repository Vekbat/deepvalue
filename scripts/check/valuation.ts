/** Rebuild the saved USD operating models from sales, ratios and financing
 * inputs. Do not call engine helpers in the independent calculation. */
import { strict as assert } from "node:assert";
import { snapshot } from "@/terminal/data";
import { loadCompany } from "@/workspace/load";
import { resolveDataSources } from "@/data/sources";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate } from "@/workspace/model";
import { discountStress } from "@/engines/dcf/engine";
import { rebuild } from "../refresh/reconcileDcf";

async function check() {
  const s = await snapshot();
  const sources = resolveDataSources({ DATA_MODE: "demo" });
  let models = 0, reverse = 0, maxError = 0, maxResidual = 0, crossed = 0;
  for (const row of s.rows.filter(r => r.kind === "operating")) {
    const co = await loadCompany(row.ticker, sources);
    assert(co.ok && co.kind === "operating");
    const { defaults, company, quote } = co.data;
    const f = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
    const results = evaluate(f, quote, defaults);
    const a = results.dcfAssumptions.base, d = results.dcf.base;
    const sales = f.ltm.incomeStatement!.revenue! / 1e6;
    const b = rebuild(a, sales);
    assert(Math.abs(b.rate - d.wacc.wacc) < 1e-10, row.ticker);
    // Absolute values in USD millions. 1e-6 is one dollar.
    assert(Math.abs(b.terminal - d.pvTerminalValue) < 1e-6 && Math.abs(b.ev - d.enterpriseValue) < 1e-6, row.ticker);
    const error = Math.abs(b.price - d.impliedSharePrice);
    assert(error < 1e-7, row.ticker);
    maxError = Math.max(maxError, error);
    models++;
    const stress = rebuild(a, sales, { shift: .01 });
    const appStress = discountStress(d, a, .01);
    assert(appStress != null && Math.abs(stress.price - appStress) < 1e-7, row.ticker);
    if (row.method === "DCF" && row.value != null && row.price != null && row.value > row.price && stress.price < row.price) crossed++;
    const { impliedRevenueCAGR: growth, impliedEbitdaMargin: margin, impliedTerminalGrowthRate: g } = d.reverseDCF;
    for (const [key, value] of Object.entries({ growth, margin, g })) {
      if (value == null) continue;
      const residual = Math.abs(rebuild(a, sales, { [key]: value }).price - quote!.price);
      assert(residual < .005, row.ticker + " " + key);
      maxResidual = Math.max(maxResidual, residual);
      reverse++;
    }
  }
  assert(models > 0 && reverse > 0);
  console.log({ snapshot: s.key, models, maxError, reverse, maxResidual, crossed });
}
void check();
