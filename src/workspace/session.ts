// =============================================================================
// A COMPANY'S SESSION, KEPT IN THE BROWSER
// The inputs for one company, and the work a view owns (a written memo, a
// pasted announcement and its reading), saved in the browser so a reload or a
// visit to another company does not lose them. Nothing leaves the browser.
// =============================================================================

import { announcementSource, reportWarning } from "@/ai/modelName";
import type { CompanyFinancials } from "@/data/model";
import type { WorkspaceInputs } from "./model";

// 2: the DCF settings gained the valuation date, stub and normalised final year.
// 5: the DCF settings gained the share of D&A that is amortization of intangibles.
const VERSION = 5;
const PREFIX = "deepvalue:session:";

/** Live EDGAR fetches get a fresh clock time even if every filing is unchanged. */
export function sessionBasis(company: Pick<CompanyFinancials, "source" | "filings" | "identity">, demo: boolean): string {
  const { source, filings, identity } = company;
  if (demo || source.provider !== "sec-edgar" || !filings.length) return source.retrievedAt;
  return JSON.stringify([identity.cik, source.latestFiledPeriod, filings.map((f) => f.accession).sort()]);
}

/** The work views own that is worth keeping; working flags and errors are not. */
export const KEPT_KEYS = ["memo/written", "reader/text", "reader/answer", "reader/added"] as const;

export interface SavedSession {
  version: typeof VERSION;
  /** When it was last saved, ISO. */
  savedAt: string;
  /** The date of the data the inputs were made on; a session on older data is not restored. */
  dataAsOf: string;
  inputs: WorkspaceInputs;
  /** Absent on older version-5 records. */
  defaults?: WorkspaceInputs;
  kept: Record<string, unknown>;
}

// Reapply edits to current quote-derived defaults. Lists (deals, tranches,
// selected peers) are intentional sets, so replace them as a unit.
export function onCurrentDefaults<T>(edited: T, previous: T, current: T): T {
  if (JSON.stringify(edited) === JSON.stringify(previous)) return current;
  if (!edited || !previous || !current || typeof edited !== "object" || Array.isArray(edited)
    || typeof previous !== "object" || typeof current !== "object") return edited;
  const result = { ...edited };
  for (const key of Object.keys(current) as (keyof T)[]) {
    result[key] = onCurrentDefaults(edited[key], previous[key], current[key]);
  }
  return result;
}

const keyFor = (ticker: string): string => `${PREFIX}${ticker.toUpperCase()}`;

/** A saved session for this company on this data, or null. A session that does not fit today's inputs is ignored. */
export function readSession(ticker: string, dataAsOf: string, defaults: WorkspaceInputs): SavedSession | null {
  try {
    const raw = window.localStorage.getItem(keyFor(ticker));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<SavedSession>;
    if (saved.version !== VERSION || saved.dataAsOf !== dataAsOf || !saved.inputs || typeof saved.savedAt !== "string" || !Number.isFinite(Date.parse(saved.savedAt))) return null;
    // Every part of today's inputs must be there, so a session from an older shape never half-restores.
    const inputs = saved.inputs as unknown as Record<string, unknown>;
    if (!Object.keys(defaults).every((key) => key in inputs)) return null;
    // Older sessions carried model IDs in the reader, memo, and extracted deal attribution.
    for (const key of ["reader/answer", "memo/written"]) {
      const entry = saved.kept?.[key];
      if (entry && typeof entry === "object" && "model" in entry) delete entry.model;
    }
    const written = saved.kept?.["memo/written"];
    if (written && typeof written === "object" && "facts" in written && Array.isArray(written.facts)) {
      for (const fact of written.facts) {
        if (fact?.label === "Data note" && typeof fact.value === "string") fact.value = reportWarning(fact.value);
      }
    }
    for (const deal of saved.inputs.deals) {
      if (deal.source) deal.source = announcementSource(deal.source);
    }
    return { version: VERSION, savedAt: saved.savedAt, dataAsOf, inputs: saved.defaults ? onCurrentDefaults(saved.inputs, saved.defaults, defaults) : saved.inputs, kept: saved.kept ?? {} };
  } catch {
    return null;
  }
}

/** Saves the session, or removes it when there is nothing of the analyst's in it. */
export function writeSession(ticker: string, dataAsOf: string, inputs: WorkspaceInputs, defaults: WorkspaceInputs, kept: Record<string, unknown>): boolean {
  try {
    const keptWork = Object.fromEntries(KEPT_KEYS.filter((key) => kept[key] !== undefined && kept[key] !== null && kept[key] !== "" && kept[key] !== false).map((key) => [key, kept[key]]));
    const changed = JSON.stringify(inputs) !== JSON.stringify(defaults);
    if (!changed && Object.keys(keptWork).length === 0) {
      window.localStorage.removeItem(keyFor(ticker));
      return true;
    }
    const session: SavedSession = { version: VERSION, savedAt: new Date().toISOString(), dataAsOf, inputs, defaults, kept: keptWork };
    window.localStorage.setItem(keyFor(ticker), JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}
