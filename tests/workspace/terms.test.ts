import { describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { EQUITY_RISK_PREMIUM, RISK_FREE_RATE_SNAPSHOT, industryBetaForSic } from "@/data/reference";
import { defaultInputs, evaluate } from "@/workspace/model";
import { dcfSummaryRows } from "@/workspace/tables/dcf";
import type { Term } from "@/workspace/terms";

/** A displayed figure back to a number: "$1,234.50" → 1234.5, "(12.0%)" → -12, "6.1x" → 6.1. */
const numberOf = (display: string): number => {
  const negative = /^\(.*\)$/.test(display) || display.startsWith("−") || display.startsWith("-");
  const value = Number(display.replace(/[^\d.]/g, ""));
  return negative ? -value : value;
};

/** Runs a tape top to bottom, as the panel reads it. */
function run(terms: Term[]): number {
  return terms.reduce((total, entry, i) => {
    const value = numberOf(entry.display);
    if (i === 0) return value;
    switch (entry.op) {
      case "+":
        return total + value;
      case "−":
        return total - value;
      case "×":
        return total * value;
      case "÷":
        return total / value;
      default:
        return total;
    }
  }, 0);
}

describe("the arithmetic shown behind a figure", () => {
  it.each(DEMO_TICKERS)("%s: each DCF summary tape adds up to its figure, within the rounding of what is shown", async (ticker) => {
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
    const { rows } = dcfSummaryRows(results, snapshot.quote?.price ?? null);
    let checked = 0;
    for (const row of rows) {
      for (const cell of row.cells ?? []) {
        if (!cell || cell.value === null || (cell.source.kind !== "model" && cell.source.kind !== "derived") || !cell.source.terms) continue;
        const expected = cell.value;
        // Each term is shown rounded, so the tape is checked to a small relative tolerance.
        expect(Math.abs(run(cell.source.terms) - expected), `${ticker} ${row.key}`).toBeLessThanOrEqual(Math.max(Math.abs(expected) * 0.005, 0.02));
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(9);
  });
});
