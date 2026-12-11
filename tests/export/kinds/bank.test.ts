// The bank workbook on every saved bank as its page opens: the excess return's formulas against the engine, the
// headline against the app's, and the sheets the operating workbook's standard asks for.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { BANK_SHEET, buildBankWorkbook, ER_ROW, erCell } from "@/export/kinds/bank";
import { evaluateWorkbook } from "@/export/formulas";
import { findSheet, setValue, shown, type WorkbookModel } from "@/export/model";
import { capitalAdded } from "@/engines/equity/bank";
import type { BankResults } from "@/workspace/kinds/bank";

vi.mock("server-only", () => ({}));
const { bankInput, loadMember, membersOf } = await import("./members");
type Member = Awaited<ReturnType<typeof loadMember>>;

const BANKS = membersOf("bank");
const members = new Map<string, Member>();
beforeAll(async () => {
  for (const ticker of BANKS) members.set(ticker, await loadMember("bank", ticker));
}, 60_000);

const value = (workbook: WorkbookModel, row: number): number => shown(findSheet(workbook, BANK_SHEET.value).cells.get(erCell(row))) as number;
/** Zero difference: the sheet and the engine do the same arithmetic, to a billionth of the figure. */
const same = (actual: number, expected: number): void => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(Math.abs(expected), 1) * 1e-9);

describe("every saved bank's excess-return sheet", () => {
  it("covers the 26 banks", () => expect(BANKS).toHaveLength(26));

  it.each(BANKS)("%s: gives the engine's equity value, value per share and dividend discount, with a check of zero", (ticker) => {
    const m = members.get(ticker)!;
    const er = (m.results as BankResults).excessReturn;
    if (!er.ok) throw new Error(`${ticker}: ${er.reason}`);
    const workbook = buildBankWorkbook(bankInput(m));
    same(value(workbook, ER_ROW.excessCapital) * 1e6, er.inputs.excessCapital);
    same(value(workbook, ER_ROW.equityValue) * 1e6, er.equityValue);
    same(value(workbook, ER_ROW.perShare), er.perShare!);
    same(value(workbook, ER_ROW.ddmPerShare), er.dividendDiscount.perShare!);
    same(value(workbook, ER_ROW.difference), 0);
  });

  it.each(BANKS)("%s: a target above today's CET1 ratio takes a shortfall off only as far as CET1 is below the requirement, as the engine's rule does", (ticker) => {
    const m = members.get(ticker)!;
    const results = m.results as BankResults;
    const position = results.capital.position;
    if (!position || !results.settings.addExcessCapital) return;
    const workbook = buildBankWorkbook(bankInput(m));
    const sheet = findSheet(workbook, BANK_SHEET.value);
    if (shown(sheet.cells.get(erCell(ER_ROW.addExcess))) !== 1) return;
    // Above today's ratio, with the requirement itself above it too and then below it.
    for (const required of [position.ratio + 0.01, position.ratio - 0.01]) {
      const target = position.ratio + 0.03;
      setValue(sheet, erCell(ER_ROW.target), target, { role: "input" });
      setValue(sheet, erCell(ER_ROW.required), required, { role: "reported" });
      evaluateWorkbook(workbook);
      const expected = capitalAdded(position.held - target * position.base, position.held, position.base, required);
      same(value(workbook, ER_ROW.excessCapital) * 1e6, expected);
      if (required > position.ratio) expect(expected).toBeLessThan(0);
    }
    // And a target the bank clears: the excess, all of it.
    setValue(sheet, erCell(ER_ROW.target), position.ratio - 0.02, { role: "input" });
    evaluateWorkbook(workbook);
    same(value(workbook, ER_ROW.excessCapital) * 1e6, 0.02 * position.base);
  });
});
