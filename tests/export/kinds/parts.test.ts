// The parts workbook on every saved sum-of-the-parts company as its page opens: the headline recalculated to the
// app's, the sheets named and ordered as the operating workbook's (the fourth named as the app's fourth tab), and the
// sources.

import { managerValues, median } from "../../helpers/specialist";
import { publishedPeers } from "../../helpers/publishedPeers";
import insurers from "@/data/reference/kind-peer-figures.json";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { COVER_ROW } from "@/export/kinds/common";
import { buildPartsWorkbook, PART_COLUMN, partsLayout, PARTS_SHEET } from "@/export/kinds/parts";
import { address, findSheet, shown } from "@/export/model";
import { kindTabs } from "@/workspace/kinds";
import type { PartsResults } from "@/workspace/kinds/parts";

vi.mock("server-only", () => ({}));
const { decemberMember, loadMember, membersOf, partsInput } = await import("./members");
type Member = Awaited<ReturnType<typeof loadMember>>;

const PARTS = membersOf("parts");
const members = new Map<string, Member>();
beforeAll(async () => {
  for (const ticker of PARTS) members.set(ticker, await loadMember("parts", ticker));
}, 60_000);

const same = (actual: number, expected: number): void => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(Math.abs(expected), 1) * 1e-9);

describe("every saved sum-of-the-parts company's workbook", () => {
  it("covers the five", () => expect(PARTS).toEqual(["APO", "ARES", "BRK-B", "BX", "KKR"]));

  it.each(PARTS)("%s: recalculates the app's headline on the value sheet and the cover, to zero difference", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildPartsWorkbook(partsInput(m));
    const layout = partsLayout(m.results as PartsResults);
    const sheet = findSheet(workbook, PARTS_SHEET.value);
    if (ticker === "KKR") {
      expect(m.headline.perShare).toBeNull();
      const cover = findSheet(workbook, PARTS_SHEET.cover);
      expect(shown(cover.cells.get(`B${COVER_ROW.live}`))).toBe("—");
      expect(shown(cover.cells.get(`B${COVER_ROW.againstPrice}`))).toBe("—");
      expect(sheet.cells.get(address(PART_COLUMN.inSum, layout.againstRow))?.formula).toBeUndefined();
      const life = publishedPeers(insurers);
      const prices = { BX: life.BX.price, APO: life.APO.price, ARES: life.ARES.price };
      const book = median([life.AFL, life.GL, life.MET, life.PFG, life.PRU].map(p => p.figures.priceToBookExAoci));
      // A carried APO keeps its prior benchmark. A current APO uses the five published peers.
      const athene = life.APO === insurers.companies.APO ? book : life.APO.figures.ownedInsurerMultiple;
      const expected = managerValues(prices, athene).kkrPartial;
      same((m.results as PartsResults).valuation.bridge.perShare!, expected);
      same(shown(sheet.cells.get(address(PART_COLUMN.inSum, layout.perShareRow))) as number, expected);
      same(shown(sheet.cells.get(address(PART_COLUMN.inSum, layout.differenceRow))) as number, 0);
      return;
    }
    expect(m.headline.perShare).not.toBeNull();
    same(shown(sheet.cells.get(address(PART_COLUMN.inSum, layout.perShareRow))) as number, m.headline.perShare!);
    same(shown(sheet.cells.get(address(PART_COLUMN.inSum, layout.differenceRow))) as number, 0);
    same(shown(findSheet(workbook, PARTS_SHEET.cover).cells.get(`B${COVER_ROW.live}`)) as number, m.headline.perShare!);
  });

  it("replays the Dec 8 KKR subtotal without publishing a headline", () => {
    const m = decemberMember(members.get("KKR")!);
    const workbook = buildPartsWorkbook(partsInput(m));
    const layout = partsLayout(m.results as PartsResults);
    const sheet = findSheet(workbook, PARTS_SHEET.value);
    same(shown(sheet.cells.get(address(PART_COLUMN.inSum, layout.perShareRow))) as number, 85_636.251 / 917.688263);
    same(shown(sheet.cells.get(address(PART_COLUMN.inSum, layout.differenceRow))) as number, 0);
    expect(shown(findSheet(workbook, PARTS_SHEET.cover).cells.get(`B${COVER_ROW.live}`))).toBe("—");
  });

  it.each(PARTS)("%s: names and orders its sheets as the operating workbook does, and names its sources", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildPartsWorkbook(partsInput(m));
    const fourth = kindTabs("parts", m.data.context).fourth;
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Cover", "Sum of the parts", fourth, "Comps", "Precedents", "Segments", "Financials", "Notes"]);
    const notes = [...findSheet(workbook, PARTS_SHEET.notes).cells.values()].map((cell) => String(cell.value ?? "")).join("\n");
    expect(notes).toContain(`CIK ${m.snapshot.financials.identity.cik}`);
    expect(notes).toContain("Risk-free rate");
    const precedents = findSheet(workbook, PARTS_SHEET.precedents);
    // An alternative manager lists the saved manager deals; a conglomerate has none and keeps the honest empty sheet.
    if (ticker === "BRK-B") expect(String(precedents.cells.get("A4")?.value)).toMatch(/^No verified conglomerate deal is saved yet/);
    else expect([...precedents.cells.values()].map((cell) => String(cell.value ?? "")).join("\n")).toContain("Financial Engines");
  });
});
