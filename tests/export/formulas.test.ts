import { describe, expect, it } from "vitest";
import { statistics } from "@/engines/shared/statistics";
import { evaluateWorkbook } from "@/export/formulas";
import { createSheet, setFormula, setValue, shown, type CellValue, type WorkbookModel } from "@/export/model";

/** Evaluates one formula on a sheet holding the given constants. */
function evaluate(formula: string, constants: Record<string, CellValue> = {}, other: Record<string, CellValue> = {}): CellValue {
  const main = createSheet("Main", []);
  const second = createSheet("Other sheet", []);
  for (const [cell, value] of Object.entries(constants)) setValue(main, cell, value);
  for (const [cell, value] of Object.entries(other)) setValue(second, cell, value);
  setFormula(main, "Z99", formula);
  const workbook: WorkbookModel = { title: "test", sheets: [main, second] };
  return shown(evaluateWorkbook(workbook).sheets[0]!.cells.get("Z99"));
}

describe("arithmetic", () => {
  it("follows the usual order of operations", () => {
    expect(evaluate("1+2*3")).toBe(7);
    expect(evaluate("(1+2)*3")).toBe(9);
    expect(evaluate("2^3^2")).toBe(512);
    expect(evaluate("10-4-3")).toBe(3);
    expect(evaluate("100/4/5")).toBe(5);
    expect(evaluate("-A1+5", { A1: 2 })).toBe(3);
    expect(evaluate("1/(1+0.1)^2")).toBeCloseTo(0.8264462809917354, 15);
  });

  it("reads cells on this sheet and on others, with or without dollar signs", () => {
    expect(evaluate("A1+$B$2+C$3", { A1: 1, B2: 2, C3: 3 })).toBe(6);
    expect(evaluate("'Other sheet'!B2*2", {}, { B2: 21 })).toBe(42);
  });

  it("counts an empty cell as zero in arithmetic", () => {
    expect(evaluate("A1+5")).toBe(5);
  });

  it("refuses to divide by zero rather than return a wrong number", () => {
    expect(() => evaluate("1/A1")).toThrow(/Division by zero/);
  });
});

describe("comparisons, as Excel makes them", () => {
  it("treats an empty cell as equal to empty text and to zero", () => {
    expect(evaluate('A1=""')).toBe(true);
    expect(evaluate("A1=0")).toBe(true);
  });

  it("never treats a number as equal to text, so a zero typed into a cell is not an empty cell", () => {
    expect(evaluate('A1=""', { A1: 0 })).toBe(false);
    expect(evaluate('A1<>""', { A1: 0 })).toBe(true);
    expect(evaluate('A1=""', { A1: "" })).toBe(true);
  });

  it("compares text without regard to case", () => {
    expect(evaluate('A1="base"', { A1: "Base" })).toBe(true);
    expect(evaluate('A1<>"Upside"', { A1: "Base" })).toBe(true);
  });

  it("orders numbers", () => {
    expect(evaluate("A1>=B1", { A1: 2, B1: 2 })).toBe(true);
    expect(evaluate("A1>B1", { A1: 2, B1: 2 })).toBe(false);
    expect(evaluate("A1<B1", { A1: 1, B1: 2 })).toBe(true);
  });
});

describe("functions", () => {
  it("IF takes one branch and never evaluates the other", () => {
    expect(evaluate("IF(A1>0,10/A1,0)", { A1: 0 })).toBe(0);
    expect(evaluate("IF(A1>0,10/A1,0)", { A1: 5 })).toBe(2);
    expect(evaluate('IF(A1="x",1,IF(A1="y",2,3))', { A1: "y" })).toBe(2);
    expect(evaluate('IF(A1>1,5,"")', { A1: 0 })).toBe("");
  });

  it("AND, OR, MAX, MIN, ABS and SUM", () => {
    expect(evaluate("AND(A1>0,B1>0)", { A1: 1, B1: 0 })).toBe(false);
    expect(evaluate("OR(A1>0,B1>0)", { A1: 1, B1: 0 })).toBe(true);
    expect(evaluate("MAX(A1,B1,3)", { A1: 1, B1: 7 })).toBe(7);
    expect(evaluate("MIN(0.02,ABS(A1)*0.15)", { A1: -0.1 })).toBeCloseTo(0.015, 15);
    expect(evaluate("SUM(A1:C1)", { A1: 1, B1: 2, C1: 3 })).toBe(6);
    expect(evaluate("SUM(A1:B2)", { A1: 1, B1: 2, A2: 3, B2: 4 })).toBe(10);
  });

  it("SUM and MAX skip empty and text cells in a range", () => {
    expect(evaluate("SUM(A1:D1)", { A1: 1, B1: "n/a", D1: 3 })).toBe(4);
    expect(evaluate("MAX(A1:D1)", { A1: -5, B1: "n/a" })).toBe(-5);
  });

  it("IRR finds the rate that returns the cash flows to zero", () => {
    // 100 out, 121 back in two years: 10% a year.
    expect(evaluate("IRR(A1:C1)", { A1: -100, B1: 0, C1: 121 })).toBeCloseTo(0.1, 4);
  });

  it("COUNT, MEDIAN and QUARTILE read only the numbers in a range, with quartiles as QUARTILE.INC and the engines give them", () => {
    // A peer left out of a median is written as empty text; Excel's COUNT, MEDIAN and QUARTILE skip it, as here.
    const peers = { A1: 12.4, B1: "", C1: 9.1, D1: 15.8, E1: 11 };
    expect(evaluate("COUNT(A1:E1)", peers)).toBe(4);
    const stats = statistics([12.4, 9.1, 15.8, 11])!;
    expect(evaluate("MEDIAN(A1:E1)", peers)).toBe(stats.median);
    expect(evaluate("QUARTILE(A1:E1,1)", peers)).toBe(stats.lowerQuartile);
    expect(evaluate("QUARTILE(A1:E1,3)", peers)).toBe(stats.upperQuartile);
    expect(evaluate("QUARTILE(A1:E1,0)", peers)).toBe(9.1);
    expect(evaluate("MEDIAN(3,1,2)")).toBe(2);
    expect(() => evaluate("MEDIAN(A1:B1)", { A1: "" })).toThrow(/MEDIAN has no numbers/);
    expect(() => evaluate("QUARTILE(A1:B1,5)", { A1: 1, B1: 2 })).toThrow(/quartile from 0 to 4/);
  });

  it("names a function it does not know, rather than guessing", () => {
    expect(() => evaluate("VLOOKUP(A1,B1:C9,2)")).toThrow(/VLOOKUP is not one the exporter writes/);
  });
});

describe("a workbook", () => {
  it("evaluates cells in whatever order they depend on each other", () => {
    const sheet = createSheet("S", []);
    setFormula(sheet, "A1", "B1*2");
    setFormula(sheet, "B1", "C1+1");
    setValue(sheet, "C1", 4);
    evaluateWorkbook({ title: "t", sheets: [sheet] });
    expect(shown(sheet.cells.get("A1"))).toBe(10);
  });

  it("reports a circular reference by cell", () => {
    const sheet = createSheet("S", []);
    setFormula(sheet, "A1", "B1");
    setFormula(sheet, "B1", "A1");
    expect(() => evaluateWorkbook({ title: "t", sheets: [sheet] })).toThrow(/Circular reference/);
  });

  it("re-evaluates after an input changes", () => {
    const sheet = createSheet("S", []);
    setValue(sheet, "A1", 2);
    setFormula(sheet, "B1", "A1*10");
    const workbook = { title: "t", sheets: [sheet] };
    evaluateWorkbook(workbook);
    sheet.cells.get("A1")!.value = 3;
    evaluateWorkbook(workbook);
    expect(shown(sheet.cells.get("B1"))).toBe(30);
  });

  it("names the cell when a formula cannot be read", () => {
    const sheet = createSheet("S", []);
    setFormula(sheet, "B7", "1 + ");
    expect(() => evaluateWorkbook({ title: "t", sheets: [sheet] })).toThrow(/S!B7/);
  });
});
