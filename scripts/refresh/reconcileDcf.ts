/** Rebuild the saved USD operating models from sales, ratios and financing
 * inputs. Do not call engine helpers in the independent calculation. */
import { strict as assert } from "node:assert";
import type { DCFAssumptions } from "@/engines/dcf/types";

export function rebuild(a: DCFAssumptions, startingSales: number,
  overrides: { growth?: number; margin?: number; g?: number; shift?: number } = {}) {
  assert(a.projectionYears === 5 && a.useMidYearConvention && a.terminalValueMethod === "perpetuity" && !a.addBackSBC);
  const debt = a.debtWeight;
  assert(Math.abs(1 - debt - a.equityWeight) < 1e-10);
  const equityRate = Math.max(a.riskFreeRate + a.beta * a.erp + a.sizePremium + a.companySpecificPremium,
    a.presTaxCostOfDebt + (a.costOfEquityFloorSpread ?? 0));
  const rate = (1 - debt) * equityRate + debt * a.presTaxCostOfDebt * (1 - a.taxRate[0]!) + (overrides.shift ?? 0);
  const stub = a.stubFraction ?? 0;
  const g = overrides.g ?? a.terminalGrowthRate;
  assert(rate > g && a.dilutedShares > 0);
  let sales = startingSales, pv = 0, next = 0;
  for (let i = 0; i < 5; i++) {
    const prev = sales;
    sales *= 1 + (overrides.growth ?? a.revenueGrowthRates[i]!);
    const margin = overrides.margin ?? 1 - a.cogsPercent[i]! - a.sgaPercent[i]! - a.rndPercent[i]!
      - a.sbcPercent[i]! - a.otherExpensesPercent![i]!;
    const da = sales * a.daPercent[i]!;
    const ebit = sales * margin - da;
    const nopat = ebit - Math.max(0, ebit) * a.taxRate[i]!;
    const fcff = nopat + da - sales * a.capexPercent[i]! - (sales - prev) * a.nwcPercent[i]!;
    const time = i === 0 ? (1 - stub) / 2 : i + .5 - stub;
    pv += fcff * (i === 0 ? 1 - stub : 1) / (1 + rate) ** time;
    if (i === 4) next = a.normaliseTerminalYear
      ? (nopat + da * a.terminalAmortizationShare!) * (1 + g) - sales * g * (a.nwcPercent[i]! + a.terminalFixedAssetPercent!)
      : fcff * (1 + g);
  }
  const terminal = next / (rate - g) / (1 + rate) ** (4.5 - stub);
  const ev = pv + terminal;
  const claims = a.netDebt + a.minorityInterest + a.preferredEquity - a.otherAdjustments;
  return { rate, ev, terminal, price: (ev - claims) / a.dilutedShares };
}

