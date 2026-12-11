// The DCF of a consolidated captive finance company (Deere, GM, Caterpillar) values the industrial business alone: the
// finance arm's EBITDA and D&A come out of each projected year at their share of the last twelve months' revenue, net
// debt is the industrial business's own debt less its own cash, and the arm is added in the bridge at its price to
// book. Every figure is the lens's (src/data/reference/lens-figures.json, kinds/operating.ts), the same the sum of the
// parts takes; no other company's DCF changes, and the exported sheet says what the app says.

import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { buildWorkbook, CASE_NAME, ASSUMPTION_ROW, DCF_ROW, SHEET } from "@/export/build";
import { evaluateWorkbook } from "@/export/formulas";
import { findSheet, shown } from "@/export/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { armContribution, captiveContextFrom, captiveFiguresFor, captiveParts } from "@/workspace/kinds/operating";
import { evaluate, netDebtAsValued, type WorkspaceInputs } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { dcfSummaryRows } from "@/workspace/tables/dcf";

vi.mock("server-only", () => ({}));
const { assembleWorkspace } = await import("@/workspace/load");

const snapshotOf = (ticker: string) =>
  JSON.parse(readFileSync(new URL(`../../src/data/demo/${ticker}.json`, import.meta.url), "utf8")) as { financials: CompanyFinancials; quote: MarketQuote | null };

async function workspace(ticker: string) {
  const snapshot = snapshotOf(ticker);
  const data = await assembleWorkspace(snapshot.financials, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true });
  const financials = adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments);
  return { snapshot, data, financials, inputs: data.defaults, results: evaluate(financials, snapshot.quote, data.defaults) };
}

/** The same inputs with the arm left in: the consolidated DCF the industrial one is taken from. */
const consolidated = (inputs: WorkspaceInputs): WorkspaceInputs => ({ ...inputs, dcf: { ...inputs.dcf, financeArm: undefined } });

const M = 1_000_000;

describe.each(["GM", "DE", "CAT"])("%s's DCF values the industrial business, and the arm beside it", (ticker) => {
  it("takes the arm's EBITDA and D&A out of every projected year, at their share of the last twelve months' revenue", async () => {
    const { financials, snapshot, inputs, results } = await workspace(ticker);
    const figures = captiveFiguresFor(ticker)!;
    const arm = results.financeArm!;
    const { ebitda, da } = armContribution(figures);
    expect(arm.ebitda).toBeCloseTo(ebitda / M, 6);
    expect(arm.da).toBeCloseTo(da / M, 6);
    const before = evaluate(financials, snapshot.quote, consolidated(inputs));
    expect(before.financeArm).toBeNull();
    for (const c of VALUATION_CASES) {
      results.dcf[c].projectedFinancials.forEach((year, i) => {
        const whole = before.dcf[c].projectedFinancials[i]!;
        expect(year.revenue).toBeCloseTo(whole.revenue, 6);
        expect(whole.ebitda - year.ebitda).toBeCloseTo(arm.ebitdaShare * year.revenue, 4);
        expect(whole.da - year.da).toBeCloseTo(arm.daShare * year.revenue, 4);
      });
    }
    // DE's arm puts its interest into EBITDA as well: Deere's operating income adds interest expense back.
    if (ticker === "DE") expect(figures.contribution.map((c) => c.label)).toContain("Interest expense");
  });

  it("nets the industrial business's own debt and cash, and adds the arm at the sum of the parts' price to book", async () => {
    const { snapshot, financials, inputs, results } = await workspace(ticker);
    const figures = captiveFiguresFor(ticker)!;
    const price = snapshot.quote?.price ?? null;
    const parts = captiveParts(captiveContextFrom(snapshot.financials, financials, price, inputs.dcf, results.dcf.base.wacc, inputs.ebitdaAdjustments), figures)!;
    const debt = parts.input.bridge.corporateDebt!.value;
    const cash = parts.input.bridge.corporateCash!.value;
    expect(inputs.dcf.netDebt).toBeCloseTo((debt - cash) / M, 6);
    expect(inputs.dcf.netDebtBasis).toMatch(/^Starting value: the industrial business's own debt less its own cash/);
    expect(inputs.dcf.financeArm).toEqual({ ticker, bookMultiple: null });
    const armPart = parts.input.parts.find((p) => p.id === "arm")!;
    expect(results.financeArm!.multiple).toBe(armPart.multiple!.value);
    expect(results.financeArm!.value).toBeCloseTo((armPart.metric.figure!.value * armPart.multiple!.value) / M, 6);
    // Equity value: enterprise value less the bridge's claims, plus the arm.
    const base = results.dcf.base;
    const a = results.dcfAssumptions.base;
    expect(base.equityValue).toBeCloseTo(base.enterpriseValue - a.netDebt - a.minorityInterest - a.preferredEquity + inputs.dcf.equityInvestments - inputs.dcf.pensionDeficit + results.financeArm!.value, 4);
    expect(netDebtAsValued(financials, { investmentsAsCash: inputs.investmentsAsCash, dcf: inputs.dcf }).terms).toBeDefined();
  });

  it("shows the arm as a line of the DCF's bridge, with its source", async () => {
    const { snapshot, inputs, results } = await workspace(ticker);
    const { rows } = dcfSummaryRows(results, snapshot.quote?.price ?? null, inputs);
    const row = rows.find((r) => r.key === "financeArm")!;
    expect(row.label).toBe(`Plus: ${captiveFiguresFor(ticker)!.arm.short}, at ${results.financeArm!.multiple.toFixed(2)}x book`);
    const cell = row.cells![0]!;
    expect(cell.value).toBeCloseTo(results.financeArm!.value, 6);
    expect(cell.source).toMatchObject({ kind: "model" });
    expect((cell.source as { formula: string }).formula).toContain("book equity");
    expect((cell.source as { formula: string }).formula).toContain("taken out of each projected year");
  });

  it("exports a sheet whose formulas give the app's value in every case", async () => {
    const { snapshot, financials, inputs, results } = await workspace(ticker);
    const subject = peerFigures(financials, snapshot.financials.identity.name, "LTM");
    const workbook = buildWorkbook({
      appName: "DeepValue",
      company: snapshot.financials,
      quote: snapshot.quote,
      inputs,
      defaults: inputs,
      results,
      subject,
      comps: compsFor(subject, inputs, {}),
      precedents: precedentsFor(subject, inputs.deals, null),
      notes: [],
      fieldNotes: [],
      referenceNotes: [],
      generatedOn: "2026-12-08",
      savedData: true,
    });
    for (const c of VALUATION_CASES) {
      findSheet(workbook, SHEET.assumptions).cells.get(`C${ASSUMPTION_ROW.case}`)!.value = CASE_NAME[c];
      evaluateWorkbook(workbook);
      const perShare = shown(findSheet(workbook, SHEET.dcf).cells.get(`C${DCF_ROW.perShare}`)) as number;
      expect(perShare).toBeCloseTo(results.dcf[c].impliedSharePrice, 6);
    }
  });
});

describe("no other company's DCF has a finance arm", () => {
  it.each(["F", "PCAR", "TXT", "HON", "AAPL"])("%s", async (ticker) => {
    const { inputs, results } = await workspace(ticker);
    expect(inputs.dcf.financeArm).toBeUndefined();
    expect(results.financeArm).toBeNull();
  });
});
