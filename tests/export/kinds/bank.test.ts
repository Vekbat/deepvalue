// The bank workbook on every saved bank as its page opens: the excess return's formulas against the engine, the
// headline against the app's, and the sheets the operating workbook's standard asks for.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { BANK_SHEET, buildBankWorkbook, ER_ROW, erCell } from "@/export/kinds/bank";
import { evaluateWorkbook } from "@/export/formulas";
import { findSheet, setValue, shown, type WorkbookModel } from "@/export/model";
import { capitalAdded } from "@/engines/equity/bank";
import { statistics } from "@/engines/shared/statistics";
import { COVER_ROW, HEADLINE_CHECK_OFFSET } from "@/export/kinds/common";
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
    const risk = (m.results as BankResults).rateRisk;
    const sheet = findSheet(workbook, BANK_SHEET.value);
    const first = ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.difference + 8;
    [risk.raw, risk.lower, risk.higher].forEach((stress, i) => {
      same(shown(sheet.cells.get(`B${first + i}`)) as number, stress.rate);
      same(shown(sheet.cells.get(`C${first + i}`)) as number, stress.perShare!);
    });
    same(value(workbook, ER_ROW.ddmPerShare), er.dividendDiscount.perShare!);
    same(value(workbook, ER_ROW.difference), 0);
  });

  it.each(BANKS)("%s: recalculates the app's headline, whatever it leads with, to zero difference", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildBankWorkbook(bankInput(m));
    const live = value(workbook, ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live);
    expect(m.headline.perShare).not.toBeNull();
    same(live, m.headline.perShare!);
    same(value(workbook, ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.difference), 0);
  });

  it("moves a P/E headline when a peer's multiple is typed over, as the engine's quartiles would", () => {
    const m = members.get("GS")!;
    const results = m.results as BankResults;
    expect(results.settings.headline).toBe("priceEarnings");
    const workbook = buildBankWorkbook(bankInput(m));
    const comps = findSheet(workbook, BANK_SHEET.comps);
    // The first peer's P/E, doubled: the live block's P/E is its second column, C.
    const first = results.comps.peers[0]!;
    const cell = [...comps.cells.entries()].find(([address, c]) => c.value === first.figures.priceEarnings && address.startsWith("C"))!;
    setValue(comps, cell[0], first.figures.priceEarnings! * 2, { role: "model" });
    evaluateWorkbook(workbook);
    const peers = results.comps.peers.map((peer, i) => (i === 0 ? peer.figures.priceEarnings! * 2 : peer.figures.priceEarnings)).filter((x): x is number => typeof x === "number" && x > 0);
    const expected = statistics(peers)!.median * results.figures!.earningsPerShare!;
    same(value(workbook, ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live), expected);
  });

  it.each(BANKS)("%s: opens on a cover whose recalculated headline is the app's, and ends with notes that name every source", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildBankWorkbook(bankInput(m));
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Cover", "Excess return", "Capital", "Comps", "Precedents", "Bank lines", "Financials", "Notes"]);
    const cover = findSheet(workbook, BANK_SHEET.cover);
    same(shown(cover.cells.get(`B${COVER_ROW.live}`)) as number, m.headline.perShare!);
    same(shown(cover.cells.get(`C${COVER_ROW.asExported}`)) as number, m.headline.perShare!);
    const notes = [...findSheet(workbook, BANK_SHEET.notes).cells.values()].map((cell) => String(cell.value ?? "")).join("\n");
    expect(notes).toContain(`CIK ${m.snapshot.financials.identity.cik}`);
    expect(notes).toContain("Risk-free rate");
    expect(notes).toContain("Educational tool. Not investment advice.");
  });

  it.each(BANKS)("%s: says beside every blue cell and every figure the value reads where it comes from, in the page's words", (ticker) => {
    const m = members.get(ticker)!;
    const sheet = findSheet(buildBankWorkbook(bankInput(m)), BANK_SHEET.value);
    for (let row: number = ER_ROW.tce; row <= ER_ROW.terminalGrowth; row += 1) {
      if (row === ER_ROW.fadeEndYear) continue;
      const cell = sheet.cells.get(`B${row}`);
      if (cell?.style?.role === "input" || cell?.style?.role === "reported" || cell?.style?.role === "derived") {
        expect(String(sheet.cells.get(`C${row}`)?.value ?? ""), `${ticker} row ${row}`).toMatch(/\w{3,}/);
      }
    }
    expect(sheet.cells.get(`C${ER_ROW.costOfEquity}`)?.value).toBe(m.data.defaults.fieldNotes!.costOfEquity);
  });

  it("falls back to the excess return when fewer than three peers have the lead multiple, as the app does", () => {
    const m = members.get("SCHW")!;
    const results = m.results as BankResults;
    const workbook = buildBankWorkbook(bankInput(m));
    const comps = findSheet(workbook, BANK_SHEET.comps);
    const pe = results.comps.peers.map((peer) => peer.figures.priceEarnings);
    const cells = [...comps.cells.entries()].filter(([address, c]) => address.startsWith("C") && typeof c.value === "number" && pe.includes(c.value));
    expect(cells.length).toBeGreaterThanOrEqual(3);
    for (const [address] of cells.slice(0, cells.length - 2)) setValue(comps, address, "—", { role: "missing" });
    evaluateWorkbook(workbook);
    same(value(workbook, ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live), value(workbook, ER_ROW.perShare));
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
