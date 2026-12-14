// Lock down the workbook contract separately from the values of mutable market
// assumptions. Check every DCF formula address and re-derive each cash waterfall
// from the actual exported cells, including the optional payout and funding rows.
import { describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { buildWorkbook, SHEET } from "@/export/build";
import { columnLetter, findSheet, shown, type SheetModel } from "@/export/model";
import { defaultInputs, evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { SAMPLE_DEALS } from "@/workspace/deals";

const reference = { riskFreeRate: 0.0501, equityRiskPremium: 0.0423, industryBeta: 1.05, industryDebtToEquity: 0.25 };

async function operatingWorkbook(ticker: string) {
  const company = (await loadSnapshot(ticker)).financials;
  const financials = toHistoricalFinancials(company);
  const quote = null;
  const defaults = defaultInputs(financials, quote, reference);
  const inputs = { ...defaults.inputs, deals: SAMPLE_DEALS };
  const subject = peerFigures(financials, company.identity.name, "LTM");
  const results = evaluate(financials, quote, inputs);
  const book = buildWorkbook({
    appName: "DeepValue",
    company,
    quote,
    inputs,
    defaults: defaults.inputs,
    results,
    subject,
    comps: compsFor(subject, inputs, {}),
    precedents: precedentsFor(subject, inputs.deals, null),
    notes: defaults.notes,
    fieldNotes: defaults.fieldNotes,
    referenceNotes: [{ label: "Risk-free rate", value: 0.0501, asOf: "2026-12-07", source: "US Treasury", url: "https://home.treasury.gov" }],
    generatedOn: "2026-12-08",
    savedData: true,
  });
  return { book, inputs, results, company };
}

const dcfOneTime = [4, 7, 8, 9, 10, 15, 17, 51, 53, 57, 70, 71, 72, 73, 74, 75, 78, 79, 80, 88, 90, 92, 96];
const dcfAnnual = [6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 19, 20, 21, 22, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43];
const expectedDcf = [...dcfOneTime.map(row => "C" + row), ...[..."DEFGH"].flatMap(col => dcfAnnual.map(row => col + row))].sort();
const formulaRefs = (s: SheetModel) => [...s.cells].filter(([, cell]) => cell.formula).map(([ref]) => ref).sort();
function rowOf(sheet: SheetModel, label: string) {
  const ref = [...sheet.cells].find(([key, cell]) => /^A\d+$/.test(key) && cell.value === label)?.[0];
  if (!ref) throw new Error(sheet.name + " is missing " + label);
  return Number(ref.slice(1));
}

describe("reviewed operating workbook layout, styles, live formulas and cash flows", () => {
  it.each(DEMO_TICKERS)("%s", async (ticker) => {
    const { book, results, inputs, company } = await operatingWorkbook(ticker);
    const lbo = results.lbo.base;
    expect(book.sheets.map(s => s.name)).toEqual(["Cover", "Assumptions", "DCF", "LBO", "Comps", "Precedents", "Financials", "Notes"]);
    const forecastWidths = [46, 4, 14, 12, 12, 12, 12, 12];
    const periods = new Set(company.annual.incomeStatements.map(s => s.date));
    if (company.ltm.incomeStatement) periods.add(company.ltm.incomeStatement.date);
    const widths = [
      [52, 16, 16, 16], forecastWidths, forecastWidths, [46, ...Array(lbo.ok ? 6 : 4).fill(13)],
      [46, 13, 13, 15, 13, 13, 13, 13], [48, 16, 28, 16, 16, 14, 16, 16, 14, 18, 20, 48, 48],
      [46, ...Array(periods.size).fill(13)], [34, 16, 16, 70],
    ];
    for (const [index, sheet] of book.sheets.entries()) {
      expect(sheet.widths, sheet.name).toEqual(widths[index]);
      expect(sheet.cells.get("A1")?.style?.role).toBe("title");
      expect(sheet.cells.get("A2")?.style?.role).toBe("subtitle");
      expect(sheet.frozen).toEqual(index === 0 || index === 7 ? undefined : { rows: index === 2 ? 4 : 0, columns: 1 });
      for (const address of formulaRefs(sheet)) {
        const cell = sheet.cells.get(address)!;
        expect(cell.result, sheet.name + address).toBeDefined();
        const role = sheet.name !== SHEET.dcf ? "model" : address === "C4" ? "header" : /^C([789]|10)$/.test(address) ? "note" : "model";
        expect(cell.style?.role).toBe(role);
        if (typeof cell.result === "number") {
          expect(Number.isFinite(cell.result)).toBe(true);
          expect(cell.style?.numFmt).toBeTruthy();
        }
      }
    }
    const cover = findSheet(book, SHEET.cover);
    const assumptions = findSheet(book, SHEET.assumptions);
    const dcf = findSheet(book, SHEET.dcf);
    expect(assumptions.lists).toEqual([{ address: "C4", options: ["Downside", "Base", "Upside"] }]);
    expect(assumptions.cells.get("C4")?.style?.role).toBe("input");
    expect(assumptions.cells.get("D12")?.style).toMatchObject({ role: "input", numFmt: "0.0%;(0.0%)" });
    expect(formulaRefs(assumptions)).toEqual(["C5"]);
    const linkedDcf = "B" + rowOf(cover, "DCF value per share, recalculated");
    expect(["B12", "B13"]).toContain(linkedDcf);
    if (linkedDcf === "B13") expect(shown(cover.cells.get("B12"))).toBe("N/M");
    expect(formulaRefs(cover)).toEqual(["B11", linkedDcf]);
    expect(cover.cells.get("B11")?.formula).toBe("'Assumptions'!C4");
    expect(cover.cells.get(linkedDcf)?.formula).toBe("'DCF'!C90");
    expect(dcf.lists).toEqual([{ address: "C68", options: ["Perpetuity", "Exit multiple", "Blend"] }]);
    expect(formulaRefs(dcf)).toEqual(expectedDcf);
    expect(dcf.cells.get("C90")?.style).toEqual({ role: "model", bold: true, ruleAbove: true, numFmt: '"$"#,##0.00;("$"#,##0.00)' });
    expect(dcf.cells.get("C96")?.formula).toBe('IF(COUNT(C90,C95)=2,C90-C95,"N/M")');
    expect(shown(dcf.cells.get("C96"))).toBeCloseTo(0, 6);
    const sheet = findSheet(book, SHEET.lbo);
    expect([6, 8, 14, 15, 16, 18, 19].map(r => shown(sheet.cells.get("A" + r)))).toEqual([
      "Enterprise value at entry", "Sponsor equity invested", "Sponsor proceeds at exit", "Multiple of money",
      "Internal rate of return", "For a 20% yearly return", "For a 25% yearly return",
    ]);
    if (!lbo.ok) {
      expect(ticker).toBe("CAT");
      expect(formulaRefs(sheet)).toEqual([]);
      return;
    }
    const row = (label: string) => rowOf(sheet, label);
    const value = (label: string, column = "B") => {
      const v = shown(sheet.cells.get(column + row(label)));
      if (typeof v !== "number") throw Error("Missing number for " + label);
      return v;
    };
    expect(sheet.cells.get("C16")?.style).toMatchObject({ role: "model", bold: true, ruleAbove: true, numFmt: "0.0%;(0.0%)" });
    expect(value("Total sources")).toBeCloseTo(value("Total uses"), 6);
    expect(value("Sponsor equity")).toBeGreaterThan(0);
    const payout = Math.max(inputs.dcf.minorityProfit ?? 0, 0);
    let cash = (results.transaction.entry.targetCashBalance ?? 0) / 1e6;
    const hasCures = lbo.output.cashFlowWaterfall.years.some(year => year.liquidityShortfall > 1);
    for (const col of "BCDEF") {
      // $1 tolerance for formulas reported in $ millions.
      if (payout) expect(value("Less: minority distributions", col)).toBeCloseTo(payout, 6);
      const preSweep = value("EBITDA", col) - payout - ["Less: cash interest", "Less: cash taxes", "Less: capital expenditure",
        "Less: increase in working capital", "Less: required debt repayment"].reduce((total, label) => total + value(label, col), 0);
      expect(value("Cash flow before early repayment", col)).toBeCloseTo(preSweep, 6);
      cash += preSweep - value("Other debt repaid early", col) + value("Revolver drawn / (repaid)", col) + (hasCures ? value("Funding shortfall", col) : 0);
      expect(value("Cash at year end", col)).toBeCloseTo(cash, 6);
      expect(value("Net debt", col)).toBeCloseTo(value("Total debt", col) - cash, 6);
    }
    const flowsRow = row("Sponsor cash flows");
    expect(formulaRefs(sheet)).toEqual(["B" + (flowsRow + 1), "B" + (flowsRow + 2)].sort());
    const f = flowsRow;
    expect(sheet.cells.get("B" + (f + 1))?.formula).toBe(
      `IRR(B${f}:G${f},IF(AND(B${f}<0,G${f}>0,C${f}>=0,D${f}>=0,E${f}>=0,F${f}>=0),(G${f}/(-B${f}))^(1/5)-1,0.1))`,
    );
    const flows = Array.from({ length: 6 }, (_, i) => value("Sponsor cash flows", columnLetter(2 + i)));
    const invested = flows.reduce((s, f) => s + Math.max(-f, 0), 0);
    const moic = flows.reduce((s, f) => s + Math.max(f, 0), 0) / invested;
    expect(value("Multiple of money, from the cash flows")).toBeCloseTo(moic, 8);
    const irr = value("Internal rate of return, from the cash flows");
    // Solver tolerance for IRR is 0.5 bp. Reprice independently from annual cash flows.
    const npv = (r: number) => flows.reduce((s, f, i) => s + f / (1 + r) ** i, 0);
    expect(npv(irr - 0.00005)).toBeGreaterThanOrEqual(0);
    expect(npv(irr + 0.00005)).toBeLessThanOrEqual(0);
  });
});
