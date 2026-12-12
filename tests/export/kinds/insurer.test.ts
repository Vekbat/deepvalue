// The insurer workbook on every saved insurer as its page opens: the excess return's formulas against the engine, the
// headline (P/E for AIZ and AMP) against the app's, the sheets in the operating workbook's order, and the sources.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { statistics } from "@/engines/shared/statistics";
import { evaluateWorkbook } from "@/export/formulas";
import { COVER_ROW, HEADLINE_CHECK_OFFSET } from "@/export/kinds/common";
import { buildInsurerWorkbook, ER_ROW, erCell, INSURER_SHEET } from "@/export/kinds/insurer";
import { findSheet, setValue, shown, type WorkbookModel } from "@/export/model";
import type { InsurerResults } from "@/workspace/kinds/insurer";

vi.mock("server-only", () => ({}));
const { insurerInput, loadMember, membersOf } = await import("./members");
type Member = Awaited<ReturnType<typeof loadMember>>;

const INSURERS = membersOf("insurer");
const members = new Map<string, Member>();
beforeAll(async () => {
  for (const ticker of INSURERS) members.set(ticker, await loadMember("insurer", ticker));
}, 60_000);

const value = (workbook: WorkbookModel, row: number): number => shown(findSheet(workbook, INSURER_SHEET.value).cells.get(erCell(row))) as number;
const same = (actual: number, expected: number): void => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(Math.abs(expected), 1) * 1e-9);

describe("every saved insurer's workbook", () => {
  it("covers the 18 insurers, two of them led by P/E", () => {
    expect(INSURERS).toHaveLength(18);
    expect(INSURERS.filter((t) => (members.get(t)!.results as InsurerResults).settings.headline === "priceEarnings").sort()).toEqual(["AIZ", "AMP"]);
  });

  it.each(INSURERS)("%s: gives the engine's excess return, with a check of zero", (ticker) => {
    const m = members.get(ticker)!;
    const er = (m.results as InsurerResults).excessReturn;
    if (!er.ok) throw new Error(`${ticker}: ${er.reason}`);
    const workbook = buildInsurerWorkbook(insurerInput(m));
    same(value(workbook, ER_ROW.excessCapital) * 1e6, er.inputs.excessCapital);
    same(value(workbook, ER_ROW.perShare), er.perShare!);
    const risk = (m.results as InsurerResults).rateRisk;
    const sheet = findSheet(workbook, INSURER_SHEET.value);
    const first = ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.difference + 8;
    [risk.raw, risk.lower, risk.higher].forEach((stress, i) => {
      same(shown(sheet.cells.get(`B${first + i}`)) as number, stress.rate);
      same(shown(sheet.cells.get(`C${first + i}`)) as number, stress.perShare!);
    });
    same(value(workbook, ER_ROW.difference), 0);
  });

  it.each(INSURERS)("%s: recalculates the app's headline on the value sheet and the cover, to zero difference", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildInsurerWorkbook(insurerInput(m));
    expect(m.headline.perShare).not.toBeNull();
    same(value(workbook, ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live), m.headline.perShare!);
    same(value(workbook, ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.difference), 0);
    same(shown(findSheet(workbook, INSURER_SHEET.cover).cells.get(`B${COVER_ROW.live}`)) as number, m.headline.perShare!);
  });

  it.each(INSURERS)("%s: orders its sheets as the operating workbook does, sources every input and names its sources", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildInsurerWorkbook(insurerInput(m));
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Cover", "Excess return", "Underwriting", "Comps", "Precedents", "Insurer lines", "Financials", "Notes"]);
    const sheet = findSheet(workbook, INSURER_SHEET.value);
    for (let row: number = ER_ROW.equity; row <= ER_ROW.terminalGrowth; row += 1) {
      if (row === ER_ROW.fadeEndYear) continue;
      expect(String(sheet.cells.get(`C${row}`)?.value ?? ""), `${ticker} row ${row}`).toMatch(/\w{3,}/);
    }
    const notes = [...findSheet(workbook, INSURER_SHEET.notes).cells.values()].map((cell) => String(cell.value ?? "")).join("\n");
    expect(notes).toContain(`CIK ${m.snapshot.financials.identity.cik}`);
    expect(notes).toContain("Risk-free rate");
  });

  it("moves AMP's P/E headline when a peer's P/E is typed over, as the quartiles would", () => {
    const m = members.get("AMP")!;
    const results = m.results as InsurerResults;
    const workbook = buildInsurerWorkbook(insurerInput(m));
    const comps = findSheet(workbook, INSURER_SHEET.comps);
    const first = results.comps.peers.find((peer) => (peer.figures.priceEarnings ?? 0) > 0)!;
    const cell = [...comps.cells.entries()].filter(([address, c]) => address.startsWith("B") && c.value === first.figures.priceEarnings).pop()!;
    setValue(comps, cell[0], first.figures.priceEarnings! * 2, { role: "model" });
    evaluateWorkbook(workbook);
    const pes = results.comps.peers.map((peer) => (peer === first ? peer.figures.priceEarnings! * 2 : peer.figures.priceEarnings)).filter((x): x is number => typeof x === "number" && x > 0);
    same(value(workbook, ER_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live), statistics(pes)!.median * results.figures!.earningsPerShare!);
  });
});
