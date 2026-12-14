// Every saved member of a kind as its page opens on it, loaded as the server loads it (assembleKindWorkspace: the
// saved risk-free rate, the peers' levered beta, the starting peers' saved figures, the kind's deals), evaluated on the
// spec's defaults, with the workbook built from exactly what the page's export button hands its builder (buttonInputs). The loader is
// server-only: a test file that imports this mocks "server-only" first.

import { historicalContext, historicalQuote } from "../../helpers/specialist";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { CompanySnapshot } from "@/data/providers/demo";
import type { SectorKind } from "@/data/sector";
import { buildBankWorkbook, type BankWorkbookInput } from "@/export/kinds/bank";
import { buildInsurerWorkbook, type InsurerWorkbookInput } from "@/export/kinds/insurer";
import { buildPartsWorkbook, type PartsWorkbookInput } from "@/export/kinds/parts";
import { buildReitWorkbook, type ReitWorkbookInput } from "@/export/kinds/reit";
import type { WorkbookModel } from "@/export/model";
import { bankExportInput, insurerExportInput, partsExportInput, reitExportInput, type KindPage } from "@/export/kinds/buttonInputs";
import { specFor } from "@/workspace/kinds";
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

/** The page as the kind's provider holds it when it opens on the member, with no edits: what the export button reads. */
export function pageOf<Results>(m: Member, results = m.results as Results): KindPage<Results> {
  return {
    kind: m.kind,
    company: m.snapshot.financials,
    quote: m.snapshot.quote,
    results,
    context: m.data.context,
    notes: m.data.defaults.notes,
    defaults: m.data.defaults,
    referenceNotes: m.data.referenceNotes,
    sources: m.data.sources,
  };
}

/** What each kind's export button passes its builder: the same functions the buttons call, on the page as it opens. */
export const bankInput = (m: Member, results?: BankResults): BankWorkbookInput => bankExportInput(pageOf(m, results), GENERATED_ON);
export const insurerInput = (m: Member, results?: InsurerResults): InsurerWorkbookInput => insurerExportInput(pageOf(m, results), GENERATED_ON);
export const reitInput = (m: Member, results?: ReitResults): ReitWorkbookInput => reitExportInput(pageOf(m, results), GENERATED_ON);
export const partsInput = (m: Member, results?: PartsResults): PartsWorkbookInput => partsExportInput(pageOf(m, results), GENERATED_ON);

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

/** Replay dated workbook checks through the same spec and export button as the current data. */
export function decemberMember(m: Member): Member {
  const spec = specFor(m.kind);
  const snapshot = { ...m.snapshot, quote: historicalQuote(m.snapshot.quote!) };
  const context = historicalContext(m.data.context);
  const defaults = spec.defaults(snapshot.financials, snapshot.quote, context);
  const results = spec.evaluate(snapshot.financials, snapshot.quote, defaults.settings, context);
  const data = { ...m.data, context, defaults, quote: snapshot.quote };
  return { ...m, snapshot, data, results, headline: spec.headline(results) };
}
