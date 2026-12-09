// =============================================================================
// A COMPANY'S SESSION, KEPT IN THE BROWSER
// The inputs for one company, and the work a view owns (a written memo, a
// pasted announcement and its reading), saved in the browser so a reload or a
// visit to another company does not lose them. Nothing leaves the browser.
// =============================================================================

import type { WorkspaceInputs } from "./model";

// 2: the DCF settings gained the valuation date, stub and normalised final year.
// 5: the DCF settings gained the share of D&A that is amortization of intangibles.
const VERSION = 5;
const PREFIX = "deepvalue:session:";

/** The work views own that is worth keeping; working flags and errors are not. */
export const KEPT_KEYS = ["memo/written", "reader/text", "reader/answer", "reader/added"] as const;

export interface SavedSession {
  version: typeof VERSION;
  /** When it was last saved, ISO. */
  savedAt: string;
  /** The date of the data the inputs were made on; a session on older data is not restored. */
  dataAsOf: string;
  inputs: WorkspaceInputs;
  kept: Record<string, unknown>;
}

const keyFor = (ticker: string): string => `${PREFIX}${ticker.toUpperCase()}`;

/** A saved session for this company on this data, or null. A session that does not fit today's inputs is ignored. */
export function readSession(ticker: string, dataAsOf: string, defaults: WorkspaceInputs): SavedSession | null {
  try {
    const raw = window.localStorage.getItem(keyFor(ticker));
    if (!raw) return null;
    const saved = JSON.parse(raw) as Partial<SavedSession>;
    if (saved.version !== VERSION || saved.dataAsOf !== dataAsOf || !saved.inputs || typeof saved.savedAt !== "string") return null;
    // Every part of today's inputs must be there, so a session from an older shape never half-restores.
    const inputs = saved.inputs as unknown as Record<string, unknown>;
    if (!Object.keys(defaults).every((key) => key in inputs)) return null;
    return { version: VERSION, savedAt: saved.savedAt, dataAsOf, inputs: saved.inputs, kept: saved.kept ?? {} };
  } catch {
    return null;
  }
}

/** Saves the session, or removes it when there is nothing of the analyst's in it. */
export function writeSession(ticker: string, dataAsOf: string, inputs: WorkspaceInputs, defaults: WorkspaceInputs, kept: Record<string, unknown>): void {
  try {
    const keptWork = Object.fromEntries(KEPT_KEYS.filter((key) => kept[key] !== undefined && kept[key] !== null && kept[key] !== "" && kept[key] !== false).map((key) => [key, kept[key]]));
    const changed = JSON.stringify(inputs) !== JSON.stringify(defaults);
    if (!changed && Object.keys(keptWork).length === 0) {
      window.localStorage.removeItem(keyFor(ticker));
      return;
    }
    const session: SavedSession = { version: VERSION, savedAt: new Date().toISOString(), dataAsOf, inputs, kept: keptWork };
    window.localStorage.setItem(keyFor(ticker), JSON.stringify(session));
  } catch {
    // Storage full or blocked (private browsing): the session lasts for this page only.
  }
}

export function clearSession(ticker: string): void {
  try {
    window.localStorage.removeItem(keyFor(ticker));
  } catch {
    // Nothing to clear.
  }
}
