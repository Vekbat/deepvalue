// =============================================================================
// A COMPANY'S SESSION, KEPT IN THE BROWSER
// The inputs for one company, and the work a view owns (a written memo, a
// pasted announcement and its reading), saved in the browser so a reload or a
// visit to another company does not lose them. Nothing leaves the browser.
// =============================================================================

import { announcementSource, reportWarning } from "@/ai/modelName";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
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
  /** Older records predate the extra issuer, period and currency check. */
  identity?: string;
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

export function sessionIdentity(company: CompanyFinancials): string {
  return JSON.stringify([company.identity.cik, company.source.latestFiledPeriod, company.currency]);
}

/** A route refresh can replace the data while the ticker stays the same. */
export function workspaceSessionKey(data: { company: CompanyFinancials; quote: MarketQuote | null; sources: { demoFinancials: boolean; marketID?: string } }, sessionKey?: string) {
  const { company, quote, sources } = data;
  return JSON.stringify([sessionKey ?? company.identity.ticker, sessionIdentity(company), sessionBasis(company, sources.demoFinancials), sources.marketID, quote?.asOf, quote?.price]);
}

export interface PreviousCase {
  savedAt?: string;
  inputs: unknown;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * One atomic write per company. Keep incompatible records alongside the active
 * one so resetting it can't erase them, and forgetting an upload removes all
 * its private work. A rollback can reopen the matching case. Keep the existing
 * root shape for browsers with just one case.
 */
export function openCases<T extends object>(key: string, restore: (row: Record<string, unknown>) => T | null) {
  let raw: string | null = null;
  const previous: Record<string, unknown>[] = [];
  let current: T | null = null;
  let blocked = false;
  try {
    raw = window.localStorage.getItem(key);
    const parsed: unknown = raw && JSON.parse(raw);
    if (isRecord(parsed)) {
      const { previousCases, ...latest } = parsed;
      for (const row of [latest, ...(Array.isArray(previousCases) ? previousCases : [])]) {
        if (!isRecord(row)) continue;
        const restored: T | null = current ? null : restore(row);
        if (restored) current = restored;
        else previous.push(row);
      }
    }
  } catch (error) {
    // Malformed JSON can be replaced. Never overwrite a record we couldn't read.
    blocked = !(error instanceof SyntaxError);
  }

  function save(next: object | null): boolean {
    try {
      // An older tab must not replace work committed since it opened.
      if (blocked || window.localStorage.getItem(key) !== raw) return false;
      const [latest, ...rest] = next ? [next, ...previous] : previous;
      const updated = latest ? JSON.stringify(rest.length ? { ...latest, previousCases: rest } : latest) : null;
      if (updated === raw) return true;
      if (updated === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, updated);
      raw = updated;
      return true;
    } catch {
      return false;
    }
  }

  return { current, previous, save, blocked };
}

function restoreSession(saved: Partial<SavedSession>, dataAsOf: string, defaults: WorkspaceInputs, identity?: string): SavedSession | null {
  try {
    if (saved.version !== VERSION || saved.dataAsOf !== dataAsOf || !saved.inputs || typeof saved.savedAt !== "string" || !Number.isFinite(Date.parse(saved.savedAt))) return null;
    if (identity && saved.identity && saved.identity !== identity) return null;
    const inputs = saved.inputs;
    if (!Object.keys(defaults).every((key) => Object.hasOwn(inputs, key))
      || inputs.dcf.periodEnd !== defaults.dcf.periodEnd
      || inputs.dcf.financeArm?.ticker !== defaults.dcf.financeArm?.ticker) return null;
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

/** Use one handle for the life of a tab, including edits and resets. */
export function openSession(ticker: string, dataAsOf: string, defaults: WorkspaceInputs, identity?: string) {
  const cases = openCases(PREFIX + ticker.toUpperCase(), row => restoreSession(row, dataAsOf, defaults, identity));
  const previous: PreviousCase[] = cases.previous.flatMap(({ inputs, savedAt }) =>
    isRecord(inputs) ? [{ inputs, savedAt: typeof savedAt === "string" ? savedAt : undefined }] : []);
  function save(inputs: WorkspaceInputs, kept: Record<string, unknown>): boolean {
    const keptWork = Object.fromEntries(KEPT_KEYS.filter((key) => kept[key] !== undefined && kept[key] !== null && kept[key] !== "" && kept[key] !== false).map((key) => [key, kept[key]]));
    if (JSON.stringify(inputs) === JSON.stringify(defaults) && !Object.keys(keptWork).length) return cases.save(null);
    const session: SavedSession = { version: VERSION, savedAt: new Date().toISOString(), dataAsOf, identity, inputs, defaults, kept: keptWork };
    return cases.save(session);
  }
  return { current: cases.current, previous, save, blocked: cases.blocked };
}

export function readSession(ticker: string, dataAsOf: string, defaults: WorkspaceInputs): SavedSession | null {
  return openSession(ticker, dataAsOf, defaults).current;
}

export function writeSession(ticker: string, dataAsOf: string, inputs: WorkspaceInputs, defaults: WorkspaceInputs, kept: Record<string, unknown>): boolean {
  return openSession(ticker, dataAsOf, defaults).save(inputs, kept);
}
