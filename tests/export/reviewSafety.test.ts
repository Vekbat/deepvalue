import ExcelJS from "exceljs";
import { expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { buildWorkbook, SHEET } from "@/export/build";
import { writeWorkbook } from "@/export/excel";
import { evaluateWorkbook } from "@/export/formulas";
import { findSheet, shown, type SheetModel } from "@/export/model";
import { defaultInputs, evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";

vi.mock("server-only", () => ({}));

async function inputFor(ticker: string) {
  const { financials: company, quote } = await loadSnapshot(ticker);
  const historical = toHistoricalFinancials(company);
  const price = quote?.price ?? null;
  const { inputs, notes, fieldNotes } = defaultInputs(historical, quote, {
    riskFreeRate: 0.0501, equityRiskPremium: 0.0423, industryBeta: 1.05, industryDebtToEquity: 0.25,
  });
  const subject = peerFigures(historical, company.identity.name, "LTM", price);
  return {
    company, quote, inputs, defaults: inputs, notes, fieldNotes, subject,
    results: evaluate(historical, quote, inputs), comps: compsFor(subject, inputs, {}),
    precedents: precedentsFor(subject, [], price), appName: "DeepValue", generatedOn: "2026-12-13",
    savedData: true, referenceNotes: [],
  };
}

function row(sheet: SheetModel, label: string) {
  const ref = [...sheet.cells].find(([key, cell]) => /^A\d+$/.test(key) && cell.value === label)?.[0];
  if (!ref) throw new Error("Missing row " + label);
  return Number(ref.slice(1));
}

it("propagates unavailable DCF shares through the comparison, check, live cover and XLSX cache", async () => {
  const input = await inputFor("HCA");
  const book = buildWorkbook(input);
  const cells = findSheet(book, SHEET.dcf).cells;
  const cover = findSheet(book, SHEET.cover).cells;
  const equity = input.results.dcf.base.equityValue;
  const original = input.results.dcf.base.impliedSharePrice;
  for (const value of [null, 0, -1, "", "100", "bad", true]) {
    cells.get("C89")!.value = value;
    evaluateWorkbook(book);
    for (const ref of ["C90", "C92", "C96"]) expect(shown(cells.get(ref)), ref).toBe("N/M");
    expect(shown(cover.get("B12"))).toBe("N/M");
    expect(shown(cells.get("C88"))).toBeCloseTo(equity, 6);
    expect(shown(cells.get("C95"))).toBe(original);
  }
  const file = new ExcelJS.Workbook();
  await file.xlsx.load(await writeWorkbook(book));
  expect(file.getWorksheet("Cover")!.getCell("B12").result).toBe("N/M");
  expect(file.getWorksheet("DCF")!.getCell("C92").result).toBe("N/M");
  cells.get("C89")!.value = 200;
  evaluateWorkbook(book);
  expect(shown(cells.get("C90"))).toBeCloseTo(equity / 200, 8);
  expect(shown(cover.get("B12"))).toBeCloseTo(equity / 200, 8);
  expect(shown(cells.get("C92"))).toBeCloseTo(equity / 200 / input.quote!.price - 1, 8);
  expect(shown(cells.get("C96"))).toBeCloseTo(equity / 200 - original, 8);
  cells.get("C91")!.value = "bad";
  evaluateWorkbook(book);
  expect(shown(cells.get("C92"))).toBe("N/M");
});

it("ties HCA's six cash changes to the displayed activity rows and sources only FY2025 FX", async () => {
  const book = buildWorkbook(await inputFor("HCA"));
  const sheet = findSheet(book, SHEET.financials);
  const fx = row(sheet, "Exchange rate effects");
  const activities = row(sheet, "Operating + investing + financing");
  const remaining = row(sheet, "Unexplained difference");
  const net = row(sheet, "Net change in cash");
  expect(net).toBe(95);
  const differences = [-3, -20, 7, -1, 9, -4];
  for (const [i, col] of [..."BCDEFG"].entries()) {
    const at = (r: number) => shown(sheet.cells.get(col + r));
    const total = [82, 86, 93].reduce((sum, r) => sum + Number(at(r)), 0);
    expect(at(activities)).toBe(total);
    expect(Number(at(net)) - total).toBe(differences[i]);
    expect(at(fx)).toBe(col === "F" ? 9 : "—");
    expect(at(remaining)).toBe(col === "F" ? 0 : differences[i]);
  }
  const text = [...sheet.cells.values()].map(c => c.value).join("\n");
  expect(text).toContain("0001193125-26-044769");
  expect(text).toContain("https://www.sec.gov/Archives/edgar/data/860730/000119312526044769/hca-20251231.htm");
  const file = new ExcelJS.Workbook();
  await file.xlsx.load(await writeWorkbook(book));
  const read = file.getWorksheet("Financials")!;
  expect(read.getCell("F" + activities).result).toBe(-902);
  expect(read.getCell("F" + remaining).result).toBe(0);
  expect(read.getCell("G" + remaining).result).toBe(-4);
  sheet.cells.get("F95")!.value = -895;
  evaluateWorkbook(book);
  expect(shown(sheet.cells.get("F" + remaining))).toBe(-2);
  sheet.cells.get("F82")!.value = null;
  evaluateWorkbook(book);
  expect(shown(sheet.cells.get("F" + remaining))).toBe("N/M");
});

it.each(["ticker", "CIK", "currency", "accession", "period", "source date", "activity"])("does not attribute FX with a mismatched or missing %s", async (field) => {
  const input = await inputFor("HCA");
  const c = input.company;
  const cf = c.annual.cashFlowStatements.at(-1)!;
  const source = cf.netChangeInCash!.source;
  if (source.kind !== "reported") throw new Error("Expected FY2025 net change from the 10-K");
  if (field === "ticker") c.identity.ticker = "TEST";
  if (field === "CIK") c.identity.cik = "1234";
  if (field === "currency") c.currency = "GBP";
  if (field === "accession") c.filings[source.filing]!.accession = "different";
  if (field === "period") cf.date = "2025-12-30";
  if (field === "source date") source.end = "2024-12-31";
  if (field === "activity") cf.investingCashFlow = null;
  const sheet = findSheet(buildWorkbook(input), SHEET.financials);
  expect([...sheet.cells.values()].map(c => c.value).join("\n")).not.toContain("hca-20251231.htm");
  expect(shown(sheet.cells.get("F" + row(sheet, "Unexplained difference")))).toBe(field === "activity" ? "N/M" : 9);
});

it("identifies a missing cash line even when every period lacks it", async () => {
  const input = await inputFor("HCA");
  for (const cf of [...input.company.annual.cashFlowStatements, input.company.ltm.cashFlowStatement!]) cf.netChangeInCash = null;
  const sheet = findSheet(buildWorkbook(input), SHEET.financials);
  const text = [...sheet.cells.values()].map(c => c.value).join("\n");
  expect(text).toContain("Cash reconciliation unavailable");
  expect(text).not.toContain("hca-20251231.htm");
});

it("separates exchange effects from discontinued operations and keeps REIT amounts in millions", async () => {
  const bax = findSheet(buildWorkbook(await inputFor("BAX")), SHEET.financials);
  expect(shown(bax.cells.get("F" + row(bax, "Exchange rate effects")))).toBe(84);
  expect(shown(bax.cells.get("F" + row(bax, "Discontinued operations")))).toBe(-106 + 3305);
  expect(bax.cells.get("F" + row(bax, "Discontinued operations"))?.formula).toBe("SUM(-106,3305)");
  expect(shown(bax.cells.get("F" + row(bax, "Unexplained difference")))).toBe(0);
  const { loadMember, workbookOf } = await import("./kinds/members");
  const pld = findSheet(workbookOf(await loadMember("reit", "PLD")), SHEET.financials);
  expect(shown(pld.cells.get("F" + row(pld, "Exchange rate effects")))).toBe(12.688);
  expect(shown(pld.cells.get("F" + row(pld, "Unexplained difference")))).toBeCloseTo(0, 6);
});
