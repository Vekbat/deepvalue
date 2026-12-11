// Every saved member of a kind as its page opens on it, loaded as the server loads it (assembleKindWorkspace: the
// saved risk-free rate, the peers' levered beta, the starting peers' saved figures, the kind's deals), evaluated on the
// spec's defaults, with the workbook built from exactly what the page's export button hands its builder. The loader is
// server-only: a test file that imports this mocks "server-only" first.

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "@/data/providers/demo";
import type { SectorKind } from "@/data/sector";
import { buildBankWorkbook, type BankWorkbookInput } from "@/export/kinds/bank";
import { buildInsurerWorkbook, type InsurerWorkbookInput } from "@/export/kinds/insurer";
import { buildPartsWorkbook, type PartsWorkbookInput } from "@/export/kinds/parts";
import { buildReitWorkbook, type ReitWorkbookInput } from "@/export/kinds/reit";
import type { WorkbookModel } from "@/export/model";
import { kindTabs, specFor } from "@/workspace/kinds";
import type { BankResults } from "@/workspace/kinds/bank";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import type { InsurerResults } from "@/workspace/kinds/insurer";
import { assembleKindWorkspace } from "@/workspace/kinds/load";
import type { PartsResults } from "@/workspace/kinds/parts";
import type { ReitResults } from "@/workspace/kinds/reit";
import type { KindHeadline } from "@/workspace/kinds/types";

const DEMO = fileURLToPath(new URL("../../../src/data/demo/", import.meta.url));
const SOURCES = { financials: "Saved SEC filings", prices: "Saved prices", demoFinancials: true, demoPrices: true };
export const GENERATED_ON = "2026-12-11";

/** The saved members of a kind, by the kind their snapshot was saved as. */
export function membersOf(kind: SectorKind): string[] {
  return readdirSync(DEMO)
    .filter((file) => file.endsWith(".json"))
    .filter((file) => {
      const snapshot = JSON.parse(readFileSync(`${DEMO}${file}`, "utf8")) as Partial<CompanySnapshot>;
      return snapshot.financials?.kind === kind;
    })
    .map((file) => file.replace(/\.json$/, ""))
    .sort();
}

export interface Member {
  ticker: string;
  kind: SectorKind;
  snapshot: CompanySnapshot;
  data: KindWorkspaceData;
  results: unknown;
  headline: KindHeadline;
}

export async function loadMember(kind: SectorKind, ticker: string): Promise<Member> {
  const snapshot = JSON.parse(readFileSync(`${DEMO}${ticker}.json`, "utf8")) as CompanySnapshot;
  const data = await assembleKindWorkspace(kind, snapshot.financials, snapshot.quote, SOURCES);
  const spec = specFor(kind);
  const results = spec.evaluate(snapshot.financials, snapshot.quote, data.defaults.settings, data.context);
  return { ticker, kind, snapshot, data, results, headline: spec.headline(results) };
}

/** What each kind's export button passes its builder, with the page's notes, field notes and reference rates. */
export function bankInput(m: Member, results = m.results as BankResults): BankWorkbookInput {
  return {
    company: m.snapshot.financials,
    quote: m.snapshot.quote,
    results,
    peers: { starting: m.data.context.reference.peerFigures, added: [], removed: [] },
    deals: m.data.context.deals,
    generatedOn: GENERATED_ON,
    notes: m.data.defaults.notes,
    fieldNotes: m.data.defaults.fieldNotes,
    referenceNotes: m.data.referenceNotes,
    savedData: true,
  };
}

export function insurerInput(m: Member, results = m.results as InsurerResults): InsurerWorkbookInput {
  return {
    company: m.snapshot.financials,
    quote: m.snapshot.quote,
    results,
    peerFigures: m.data.context.reference.peerFigures,
    notes: m.data.defaults.notes,
    fieldNotes: m.data.defaults.fieldNotes,
    referenceNotes: m.data.referenceNotes,
    savedData: true,
    generatedOn: GENERATED_ON,
    deals: m.data.context.deals,
  };
}

export function reitInput(m: Member, results = m.results as ReitResults): ReitWorkbookInput {
  return {
    company: m.snapshot.financials,
    quote: m.snapshot.quote,
    results,
    notes: m.data.defaults.notes,
    fieldNotes: m.data.defaults.fieldNotes,
    referenceNotes: m.data.referenceNotes,
    generatedOn: GENERATED_ON,
    savedData: true,
    peerFigures: m.data.context.reference.peerFigures,
    deals: m.data.context.deals,
  };
}

export function partsInput(m: Member, results = m.results as PartsResults): PartsWorkbookInput {
  return {
    company: m.snapshot.financials,
    quote: m.snapshot.quote,
    results,
    peerFigures: m.data.context.reference.peerFigures,
    benchmarks: m.data.context.reference.benchmarks,
    notes: m.data.defaults.notes,
    fieldNotes: m.data.defaults.fieldNotes,
    referenceNotes: m.data.referenceNotes,
    savedData: true,
    tabs: kindTabs("parts", m.data.context),
    generatedOn: GENERATED_ON,
    deals: m.data.context.deals,
  };
}

export function workbookOf(m: Member): WorkbookModel {
  switch (m.kind) {
    case "bank":
      return buildBankWorkbook(bankInput(m));
    case "insurer":
      return buildInsurerWorkbook(insurerInput(m));
    case "reit":
      return buildReitWorkbook(reitInput(m));
    case "parts":
      return buildPartsWorkbook(partsInput(m));
  }
}
