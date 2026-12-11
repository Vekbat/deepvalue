// Each kind's export button builds its workbook from the page's own data (buttonInputs): the page's notes, its field
// notes beside the inputs, its reference rates, and its deals reach the workbook. One check per kind on every saved
// member, through the same function the button calls; and a check that the buttons call it.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { buildBankWorkbook } from "@/export/kinds/bank";
import { bankExportInput, insurerExportInput, partsExportInput, reitExportInput } from "@/export/kinds/buttonInputs";
import { buildInsurerWorkbook } from "@/export/kinds/insurer";
import { buildPartsWorkbook } from "@/export/kinds/parts";
import { buildReitWorkbook } from "@/export/kinds/reit";
import { findSheet, shown, type WorkbookModel } from "@/export/model";
import { insurerDeals } from "@/components/tabs/insurer/tables";
import { partsDeals } from "@/components/tabs/parts/tables";
import { partsFamily } from "@/workspace/kinds/parts";
import type { SectorKind } from "@/data/sector";
import type { KindDeal } from "@/data/precedents/kinds";

vi.mock("server-only", () => ({}));
const { loadMember, membersOf, pageOf, GENERATED_ON } = await import("./members");
type Member = Awaited<ReturnType<typeof loadMember>>;

const KINDS: SectorKind[] = ["bank", "insurer", "reit", "parts"];
const ALL = KINDS.flatMap((kind) => membersOf(kind).map((ticker) => [kind, ticker] as const));
const members = new Map<string, Member>();
beforeAll(async () => {
  for (const [kind, ticker] of ALL) members.set(ticker, await loadMember(kind, ticker));
}, 120_000);

/** The workbook exactly as the kind's button builds it, from the page as it opens. */
function buttonWorkbook(m: Member): WorkbookModel {
  const page = pageOf(m);
  switch (m.kind) {
    case "bank":
      return buildBankWorkbook(bankExportInput(page as never, GENERATED_ON));
    case "insurer":
      return buildInsurerWorkbook(insurerExportInput(page as never, GENERATED_ON));
    case "reit":
      return buildReitWorkbook(reitExportInput(page as never, GENERATED_ON));
    case "parts":
      return buildPartsWorkbook(partsExportInput(page as never, GENERATED_ON));
  }
}

/** The deals the kind's Precedents tab lists, as the page filters them. */
const pageDeals = (kind: SectorKind, deals: KindDeal[], ticker: string): KindDeal[] =>
  kind === "bank" ? deals.filter((deal) => deal.kind === "bank") : kind === "insurer" ? insurerDeals(deals) : kind === "reit" ? deals.filter((deal) => deal.kind === "reit") : partsDeals(deals, partsFamily(ticker, null));

const text = (workbook: WorkbookModel, sheet?: string): string[] =>
  (sheet ? [findSheet(workbook, sheet)] : workbook.sheets).flatMap((s) => [...s.cells.values()].map((cell) => String(shown(cell) ?? "")));

describe("each kind's export button", () => {
  it.each(["bank/ExportButton.tsx", "insurer/ExportButton.tsx", "reit/ReitExportButton.tsx", "parts/ExportButton.tsx"])("%s builds its input with the shared function", (file) => {
    const source = readFileSync(fileURLToPath(new URL(`../../../src/components/tabs/${file}`, import.meta.url)), "utf8");
    expect(source).toMatch(/(bank|insurer|reit|parts)ExportInput\(page, /);
  });

  it.each(ALL)("%s %s: hands the workbook the page's notes, field notes, reference rates and deals", (kind, ticker) => {
    const m = members.get(ticker)!;
    const workbook = buttonWorkbook(m);
    const notes = text(workbook, "Notes");
    for (const note of m.data.defaults.notes) expect(notes, note).toContain(note);
    for (const line of m.data.referenceNotes) expect(notes.join("\n")).toContain(line.label);
    // At least one of the page's field notes is written beside the input it explains.
    const everywhere = new Set(text(workbook));
    const fieldNotes = Object.values(m.data.defaults.fieldNotes ?? {});
    expect(fieldNotes.length).toBeGreaterThan(0);
    expect(fieldNotes.some((note) => everywhere.has(note))).toBe(true);
    // The deals the page's Precedents tab lists, each by its target, or the page's empty state.
    const deals = pageDeals(kind, m.data.context.deals, ticker);
    const precedents = text(workbook, "Precedents");
    for (const deal of deals) expect(precedents, deal.target).toContain(deal.target);
    if (!deals.length) expect(precedents.join("\n")).toMatch(/No verified .* deal is saved yet|No deal/);
  });
});
