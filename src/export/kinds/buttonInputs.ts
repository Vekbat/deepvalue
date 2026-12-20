// =============================================================================
// WHAT EACH KIND'S EXPORT BUTTON HANDS ITS WORKBOOK
// The page's own data, as the kind's provider holds it (KindWorkspaceValue):
// the company, the price, the results on the settings in use, the context with
// the reader's peer edits applied, the starting assumptions' notes and field
// notes, the reference rates, the deals, and whether the statements are saved.
// One function a kind, called by the button and by the tests, so the workbook's
// sources and deal tables carry the page's own words and deals. Pure.
// =============================================================================

import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { kindTabs } from "@/workspace/kinds";
import type { BankResults } from "@/workspace/kinds/bank";
import type { InsurerResults } from "@/workspace/kinds/insurer";
import type { PartsResults } from "@/workspace/kinds/parts";
import type { ReitResults } from "@/workspace/kinds/reit";
import type { KindContext } from "@/workspace/kinds/types";
import { companySources, type CompanySources } from "../market";
import { carriedFrom } from "@/data/universe/filingHolds";
import type { ReferenceLine } from "../build";
import type { BankWorkbookInput } from "./bank";
import type { InsurerWorkbookInput } from "./insurer";
import type { PartsWorkbookInput } from "./parts";
import type { ReitWorkbookInput } from "./reit";

/** The page's data a workbook is built from: the fields of the kind's workspace value the buttons read. */
export interface KindPage<Results> {
  kind: string;
  company: CompanyFinancials;
  quote: MarketQuote | null;
  results: Results;
  /** The context the page values the company on: the starting peers with the reader's edits applied. */
  context: KindContext;
  notes: string[];
  defaults: { fieldNotes?: Record<string, string> };
  referenceNotes: ReferenceLine[];
  sources: CompanySources;
  /** Held for an unresolved SEC filing (src/data/universe/pending-filings.json). */
  filingHold?: import("@/data/universe/filingHolds").FilingHold;
  /** Earnings releases on the filed statements, not yet reflected (the same register). */
  filedReleases?: import("@/data/universe/filingHolds").FiledRelease[];
}

/** The page's own words and reference rates, which every kind's workbook writes beside its inputs and in its notes. */
const pageSources = (page: KindPage<unknown>) => ({
  notes: page.notes,
  fieldNotes: page.defaults.fieldNotes,
  referenceNotes: page.referenceNotes,
  savedData: page.sources.demoFinancials,
  marketSources: companySources(page.sources, page.company, page.quote, Object.values(page.context.reference.peerFigures), carriedFrom(page.filingHold)?.asOf),
  ...(page.filingHold ? { filingHold: page.filingHold } : {}),
  ...(page.filedReleases ? { filedReleases: page.filedReleases } : {}),
});

export const bankExportInput = (page: KindPage<BankResults>, generatedOn: string): BankWorkbookInput => ({
  company: page.company,
  quote: page.quote,
  results: page.results,
  peers: { starting: page.context.reference.peerFigures, added: [], removed: [] },
  deals: page.context.deals,
  generatedOn,
  ...pageSources(page),
});

export const insurerExportInput = (page: KindPage<InsurerResults>, generatedOn: string): InsurerWorkbookInput => ({
  company: page.company,
  quote: page.quote,
  results: page.results,
  peerFigures: page.context.reference.peerFigures,
  deals: page.context.deals,
  generatedOn,
  ...pageSources(page),
});

export const reitExportInput = (page: KindPage<ReitResults>, generatedOn: string): ReitWorkbookInput => ({
  company: page.company,
  quote: page.quote,
  results: page.results,
  peerFigures: page.context.reference.peerFigures,
  deals: page.context.deals,
  generatedOn,
  ...pageSources(page),
});

export const partsExportInput = (page: KindPage<PartsResults>, generatedOn: string): PartsWorkbookInput => ({
  company: page.company,
  quote: page.quote,
  results: page.results,
  peerFigures: page.context.reference.peerFigures,
  benchmarks: page.context.reference.benchmarks,
  tabs: kindTabs("parts", page.context),
  deals: page.context.deals,
  generatedOn,
  ...pageSources(page),
});
