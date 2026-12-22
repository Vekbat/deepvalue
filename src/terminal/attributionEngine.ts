import "server-only";
import { screenModelPrice } from "./modelPrice";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { calculateDCF, type DCFAssumptions, type DCFOutput } from "@/engines/dcf";
import { effectiveTerminalMethod } from "@/engines/dcf/engine";
import { adjustedFinancials } from "@/workspace/adjustments";
import { shareEstimateNote } from "@/workspace/peerSources";
import { loadCompany } from "@/workspace/load";
import { evaluate, type WorkspaceResults } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor } from "@/workspace/relative";

export type Stress = {
  capex: number;
  workingCapital: number;
  wacc: number;
  growth: number;
  exit: number;
  debt: number;
  shares: number;
};

const usable = (output: DCFOutput) =>
  !output.errors.length && output.projectedFinancials.length > 0 && Number.isFinite(output.impliedSharePrice);

// Each effect is a full revaluation against the same base. The residual is
// the joint effect of changing two or more drivers, independent of ordering.
export function attributionBridge(results: WorkspaceResults, side: "upside" | "downside", stress?: Stress) {
  const base = results.dcfAssumptions.base;
  const start = results.dcf.base;
  const target = results.dcfAssumptions[side];
  if (!usable(start) || !usable(results.dcf[side]) || !(base.dilutedShares > 0)) return null;
  const moves: [string, Partial<DCFAssumptions>][] = [
    ["Sales growth", { revenueGrowthRates: target.revenueGrowthRates }],
    [
      "Margins",
      {
        cogsPercent: target.cogsPercent,
        sgaPercent: target.sgaPercent,
        rndPercent: target.rndPercent,
        otherExpensesPercent: target.otherExpensesPercent,
        otherExpenses: target.otherExpenses,
      },
    ],
  ];
  if (stress) {
    const wacc = start.wacc.wacc + stress.wacc / 10000;
    const capexPercent = base.capexPercent.map((n) => n + stress.capex / 10000);
    const nwcPercent = base.nwcPercent.map((n) => n + stress.workingCapital / 10000);
    const terminalGrowthRate = base.terminalGrowthRate + stress.growth / 10000;
    const exitMultiple = base.exitMultiple + stress.exit;
    const method = effectiveTerminalMethod(base);
    if (
      !(wacc > 0) ||
      capexPercent.some((n) => n < 0) ||
      (method !== "exitMultiple" && terminalGrowthRate >= wacc) ||
      (method === "exitMultiple" && stress.growth !== 0) ||
      (method === "perpetuity" && stress.exit !== 0) ||
      (method !== "perpetuity" && !(exitMultiple > 0))
    )
      return null;
    // Preserve the saved operating bridge even when optional shocks are
    // present. Other claims, including a captive finance arm, stay fixed.
    if (stress.capex) moves.push(["Capex", { capexPercent }]);
    if (stress.workingCapital) moves.push(["Working capital", { nwcPercent }]);
    if (stress.wacc) moves.push(["WACC", { waccOverride: wacc }]);
    if (stress.growth || stress.exit) moves.push(["Terminal", { terminalGrowthRate, exitMultiple }]);
    if (stress.debt) moves.push(["Net debt", { netDebt: base.netDebt + stress.debt }]);
    if (stress.shares) moves.push(["Shares", { dilutedShares: base.dilutedShares * (1 + stress.shares / 100) }]);
  }
  const startPrice = screenModelPrice(start.impliedSharePrice);
  const effects = [];
  const full = { ...base };
  for (const [label, patch] of moves) {
    const isolated = { ...base, ...patch };
    if (!(isolated.dilutedShares > 0)) return null;
    const alone = calculateDCF(results.dcfHistoricals, isolated);
    if (!usable(alone)) return null;
    effects.push({ label, delta: screenModelPrice(alone.impliedSharePrice) - startPrice });
    Object.assign(full, patch);
  }
  const joint = calculateDCF(results.dcfHistoricals, full);
  if (!usable(joint)) return null;
  // Detect any future workspace case driver omitted by the decomposition.
  if (!stress && Math.abs(joint.impliedSharePrice - results.dcf[side].impliedSharePrice) > 1e-7) return null;
  const endPrice = screenModelPrice(joint.impliedSharePrice);
  const delta = endPrice - startPrice;
  effects.push({ label: "Interaction", delta: delta - effects.reduce((v, e) => v + e.delta, 0) });
  const first = joint.projectedFinancials[0]!;
  return {
    start: startPrice,
    end: endPrice,
    delta,
    effects,
    yearOne: { growth: first.revenueGrowthRate, margin: first.ebitdaMargin },
    warnings: joint.warnings,
  };
}

/** `holds: false` measures a withheld issuer's model unpublished, for offline checks; the API always publishes. */
export async function attribution(ticker: string, stress?: Stress, { holds = true }: { holds?: boolean } = {}) {
  const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }), { holds });
  if (!loaded.ok || loaded.kind !== "operating" || loaded.data.lens?.withheld || loaded.data.company.currency !== "USD") return null;
  const { company, defaults, quote, peerSeed } = loaded.data;
  const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
  const results = evaluate(financials, quote, defaults);
  const base = results.dcf.base;
  if (!usable(base) || !(results.dcfAssumptions.base.dilutedShares > 0)) return null;
  const first = base.projectedFinancials[0]!;
  const peer = peerFigures(financials, company.identity.name, "LTM", quote?.price ?? null);
  const comps = compsFor(peer, defaults, peerSeed ?? {}).result;
  const range = comps.implied.find((r) => r.kind === "evEbitda");
  const assumptions = results.dcfAssumptions.base;
  const shareEstimate = shareEstimateNote(peer.unitsIncome);
  return {
    ticker,
    stress: stress ?? null,
    downside: attributionBridge(results, "downside", stress),
    upside: attributionBridge(results, "upside", stress),
    peer:
      range && range.mid.perShare !== null
        ? {
            low: range.low,
            mid: range.mid,
            high: range.high,
            count: comps.statistics.evEbitda?.count,
          }
        : null,
    inputs: {
      growth: first.revenueGrowthRate,
      margin: first.ebitdaMargin,
      wacc: base.wacc.wacc,
      method: effectiveTerminalMethod(assumptions),
      terminalGrowth: assumptions.terminalGrowthRate,
      exit: assumptions.exitMultiple,
      shares: assumptions.dilutedShares,
      ...(shareEstimate ? { shareEstimate } : {}),
      debt: assumptions.netDebt,
    },
    warnings: [...results.dataWarnings, ...base.warnings],
  };
}
export type AttributionData = NonNullable<Awaited<ReturnType<typeof attribution>>>;
