import ExcelJS from "exceljs";
import { expect, it, vi } from "vitest";
import { writeWorkbook } from "@/export/excel";
import { evaluateWorkbook } from "@/export/formulas";
import { ER_ROW as BANK } from "@/export/kinds/bank";
import { COVER_ROW, HEADLINE_CHECK_OFFSET } from "@/export/kinds/common";
import { ER_ROW as INSURER } from "@/export/kinds/insurer";
import { findSheet, setValue, shown } from "@/export/model";

vi.mock("server-only", () => ({}));
const { loadMember, workbookOf } = await import("./members");

it.each([
  { kind: "bank", ticker: "JPM", rows: BANK },
  { kind: "insurer", ticker: "MET", rows: INSURER },
] as const)("$ticker enforces the app's spread on entry and on paste, through the cover", async ({ kind, ticker, rows }) => {
  const member = await loadMember(kind, ticker);
  const book = workbookOf(member);
  const value = findSheet(book, "Excess return");
  const cover = findSheet(book, "Cover");
  const get = (row: number) => shown(value.cells.get("B" + row));
  const file = new ExcelJS.Workbook();
  await file.xlsx.load(await writeWorkbook(book));
  const sheet = file.getWorksheet(value.name)!;
  for (const row of [rows.costOfEquity, rows.terminalGrowth]) {
    const validation = sheet.getCell("B" + row).dataValidation;
    expect(validation).toMatchObject({ type: "custom", showErrorMessage: true, errorStyle: "stop" });
    expect(validation.formulae[0]).toContain("0.005");
  }
  expect(sheet.getCell("B" + rows.perShare).result).toBeCloseTo(member.headline.perShare!, 8);

  // Replacing the cells skips Excel validation, like pasting.
  for (const [k, g] of [[0.02, 0.025], [0.025, 0.025], [0.02999, 0.025], [0.1, 0.061],
    [0.26, 0.025], [0.15, -0.021], [null, 0.025], ["bad", 0.025], [0.1, "bad"]] as const) {
    setValue(value, "B" + rows.costOfEquity, k);
    setValue(value, "B" + rows.terminalGrowth, g);
    evaluateWorkbook(book);
    for (const row of [rows.multipleOfBook, rows.terminalExcess, rows.pvTerminal, rows.equityValue, rows.perShare,
      rows.ddmEquity, rows.ddmPerShare, rows.againstPrice, rows.difference,
      rows.headlineCheck + HEADLINE_CHECK_OFFSET.live, rows.headlineCheck + HEADLINE_CHECK_OFFSET.difference]) {
      expect(get(row), "B" + row).toBe("N/M");
    }
    const firstRisk = rows.headlineCheck + HEADLINE_CHECK_OFFSET.difference + 8;
    for (let row = firstRisk; row < firstRisk + 3; row++) expect(shown(value.cells.get("C" + row))).toBe("N/M");
    for (const row of [COVER_ROW.live, COVER_ROW.againstPrice]) expect(shown(cover.cells.get("B" + row))).toBe("N/M");
  }
  // Base spread is valid, but the lower stress exactly equals growth.
  setValue(value, "B" + rows.costOfEquity, 0.025);
  setValue(value, "B" + rows.terminalGrowth, 0.015);
  evaluateWorkbook(book);
  const lower = rows.headlineCheck + HEADLINE_CHECK_OFFSET.difference + 9;
  expect(shown(value.cells.get("C" + lower))).toBe("N/M");
  expect(shown(value.cells.get("C" + (lower + 1)))).toBeTypeOf("number");
  for (const [k, g] of [[0.03, 0.025], [0.25, -0.02], [0.10, 0.06]] as const) {
    setValue(value, "B" + rows.costOfEquity, k);
    setValue(value, "B" + rows.terminalGrowth, g);
    evaluateWorkbook(book);
    const multiple = ((get(rows.terminalReturn) as number) - g) / (k - g);
    expect(get(rows.multipleOfBook)).toBeCloseTo(multiple, 10);
    expect(get(rows.perShare)).toBeCloseTo(get(rows.ddmPerShare) as number, 8);
    expect(shown(cover.cells.get("B" + COVER_ROW.live))).toEqual(get(rows.perShare));
  }
});
