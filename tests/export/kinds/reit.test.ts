// The REIT workbook on every saved REIT as its page opens: the headline, whatever it leads with (net asset value,
// EV/EBITDA, or a fallback), recalculated to the app's; the sheets named and ordered as the operating workbook's; the
// inputs sourced; and a peer's multiple typed over moving the value as the engine's quartiles would.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { enterpriseRange } from "@/engines/reit";
import { evaluateWorkbook } from "@/export/formulas";
import { COVER_ROW, HEADLINE_CHECK_OFFSET } from "@/export/kinds/common";
import { buildReitWorkbook, NAV_ROW, REIT_SHEET } from "@/export/kinds/reit";
import { findSheet, setValue, shown, type WorkbookModel } from "@/export/model";
import type { ReitResults } from "@/workspace/kinds/reit";

vi.mock("server-only", () => ({}));
const { loadMember, membersOf, reitInput } = await import("./members");
type Member = Awaited<ReturnType<typeof loadMember>>;

const REITS = membersOf("reit");
const members = new Map<string, Member>();
beforeAll(async () => {
  for (const ticker of REITS) members.set(ticker, await loadMember("reit", ticker));
}, 60_000);

const navValue = (workbook: WorkbookModel, row: number): unknown => shown(findSheet(workbook, REIT_SHEET.nav).cells.get(`B${row}`));
const same = (actual: number, expected: number): void => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(Math.abs(expected), 1) * 1e-9);

describe("every saved REIT's workbook", () => {
  it("covers the 28 REITs", () => expect(REITS).toHaveLength(28));

  it.each(REITS)("%s: recalculates the app's headline on the value sheet and the cover, to zero difference", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildReitWorkbook(reitInput(m));
    expect(m.headline.perShare).not.toBeNull();
    same(navValue(workbook, NAV_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live) as number, m.headline.perShare!);
    same(navValue(workbook, NAV_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.difference) as number, 0);
    same(shown(findSheet(workbook, REIT_SHEET.cover).cells.get(`B${COVER_ROW.live}`)) as number, m.headline.perShare!);
    const nav = (m.results as ReitResults).valuation.nav.perShare;
    if (nav !== null) same(navValue(workbook, NAV_ROW.navPerShare) as number, nav);
  });

  it.each(REITS)("%s: names and orders its sheets as the operating workbook does, and sources its inputs", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildReitWorkbook(reitInput(m));
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Cover", "Net asset value", "Cap rate", "Comps", "Precedents", "REIT lines", "Financials", "Notes"]);
    const nav = findSheet(workbook, REIT_SHEET.nav);
    expect(nav.cells.get(`H${NAV_ROW.capRate}`)?.value).toBe(m.data.defaults.fieldNotes!.capRate);
    const notes = [...findSheet(workbook, REIT_SHEET.notes).cells.values()].map((cell) => String(cell.value ?? "")).join("\n");
    expect(notes).toContain(`CIK ${m.snapshot.financials.identity.cik}`);
    expect(notes).toContain("Risk-free rate");
  });

  it("moves an EV/EBITDA headline when a peer's multiple is typed over, as the engine would", () => {
    const m = members.get("EQIX")!;
    const results = m.results as ReitResults;
    expect(results.settings.lead).toBe("evToEbitda");
    const workbook = buildReitWorkbook(reitInput(m));
    const comps = findSheet(workbook, REIT_SHEET.comps);
    const first = results.evToEbitdaPeers.peers[0]!;
    const cell = [...comps.cells.entries()].find(([address, c]) => address.startsWith("B") && c.value === first.figures.evToEbitda)!;
    setValue(comps, cell[0], first.figures.evToEbitda! * 1.5, { role: "model" });
    evaluateWorkbook(workbook);
    const values = results.evToEbitdaPeers.peers.map((peer) => (peer === first ? peer.figures.evToEbitda! * 1.5 : peer.figures.evToEbitda));
    const v = results.valuation;
    const expected = enterpriseRange(values, results.figures.ebitda, v.claimsAhead, v.claims!.sharesAndUnits)!.mid;
    same(navValue(workbook, NAV_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live) as number, expected);
  });
});
