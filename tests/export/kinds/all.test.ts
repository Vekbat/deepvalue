// Every saved member of every kind (77): its workbook builds and recalculates without an error, every formula reads
// sheets that exist, every figure carries a number format and every blue cell is a number, the headline on the cover
// recalculates to the app's, and the file reads back from .xlsx with the same sheets, formulas and results.

import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { COVER_ROW } from "@/export/kinds/common";
import { writeWorkbook } from "@/export/excel";
import { shown, type WorkbookModel } from "@/export/model";
import type { SectorKind } from "@/data/sector";

vi.mock("server-only", () => ({}));
const { loadMember, membersOf, workbookOf } = await import("./members");
type Member = Awaited<ReturnType<typeof loadMember>>;

const KINDS: SectorKind[] = ["bank", "insurer", "reit", "parts"];
const ALL = KINDS.flatMap((kind) => membersOf(kind).map((ticker) => [kind, ticker] as const));
const members = new Map<string, Member>();
const workbooks = new Map<string, WorkbookModel>();
beforeAll(async () => {
  for (const [kind, ticker] of ALL) {
    const m = await loadMember(kind, ticker);
    members.set(ticker, m);
    workbooks.set(ticker, workbookOf(m));
  }
}, 120_000);

const FIGURE_ROLES = new Set(["input", "reported", "derived", "model", "estimated", "market"]);
const EXCEL_FUNCTIONS = new Set(["IF", "AND", "OR", "MAX", "MIN", "ABS", "SUM", "IRR", "COUNT", "MEDIAN", "QUARTILE"]);

describe("every saved member's workbook", () => {
  it("covers the 77 members of the four kinds", () => expect(ALL).toHaveLength(77));

  it.each(ALL)("%s %s: recalculates without an error, reading only sheets that exist, with Excel's own functions", (_kind, ticker) => {
    const workbook = workbooks.get(ticker)!;
    const names = new Set(workbook.sheets.map((sheet) => sheet.name));
    for (const sheet of workbook.sheets) {
      for (const [at, cell] of sheet.cells) {
        const value = shown(cell);
        expect(typeof value === "string" && /^#(REF|VALUE|DIV\/0|NAME|N\/A|NUM)/.test(value), `${sheet.name}!${at}`).toBe(false);
        if (typeof value === "number") expect(Number.isFinite(value), `${sheet.name}!${at}`).toBe(true);
        if (!cell.formula) continue;
        for (const [, name] of cell.formula.matchAll(/'([^']+)'!/g)) expect(names.has(name!), `${sheet.name}!${at} reads ${name}`).toBe(true);
        for (const [, fn] of cell.formula.matchAll(/([A-Z][A-Z.]*)\(/g)) expect(EXCEL_FUNCTIONS.has(fn!), `${sheet.name}!${at} calls ${fn}`).toBe(true);
      }
    }
  });

  it.each(ALL)("%s %s: formats every figure as a number and keeps every blue cell a number", (_kind, ticker) => {
    const workbook = workbooks.get(ticker)!;
    let inputs = 0;
    for (const sheet of workbook.sheets) {
      for (const [at, cell] of sheet.cells) {
        const role = cell.style?.role;
        if (typeof shown(cell) === "number" && role && FIGURE_ROLES.has(role)) expect(cell.style?.numFmt, `${sheet.name}!${at}`).toBeTruthy();
        if (role === "input" && !cell.formula && cell.value !== null) {
          expect(typeof cell.value, `${sheet.name}!${at}`).toBe("number");
          inputs += 1;
        }
      }
    }
    expect(inputs).toBeGreaterThan(0);
  });

  it.each(ALL)("%s %s: opens on a cover whose recalculated headline is the app's", (_kind, ticker) => {
    const m = members.get(ticker)!;
    const cover = workbooks.get(ticker)!.sheets[0]!;
    expect(cover.name).toBe("Cover");
    if (ticker === "KKR") {
      expect(m.headline.perShare).toBeNull();
      expect(shown(cover.cells.get(`B${COVER_ROW.live}`))).toBe("—");
      expect(shown(cover.cells.get(`B${COVER_ROW.againstPrice}`))).toBe("—");
      return;
    }
    const live = shown(cover.cells.get(`B${COVER_ROW.live}`)) as number;
    expect(Math.abs(live - m.headline.perShare!)).toBeLessThanOrEqual(Math.abs(m.headline.perShare!) * 1e-9);
  });

  it.each(ALL)("%s %s: reads back from .xlsx with the same sheets, formulas and results", async (_kind, ticker) => {
    const workbook = workbooks.get(ticker)!;
    const read = new ExcelJS.Workbook();
    await read.xlsx.load(await writeWorkbook(workbook));
    expect(read.worksheets.map((sheet) => sheet.name)).toEqual(workbook.sheets.map((sheet) => sheet.name));
    for (const sheet of workbook.sheets) {
      const back = read.getWorksheet(sheet.name)!;
      for (const [at, cell] of sheet.cells) {
        if (!cell.formula) continue;
        const got = back.getCell(at);
        expect(got.formula, `${sheet.name}!${at}`).toBe(cell.formula);
        const result = shown(cell);
        if (typeof result === "number") expect(got.result as number, `${sheet.name}!${at}`).toBeCloseTo(result, 9);
      }
    }
  });
});
