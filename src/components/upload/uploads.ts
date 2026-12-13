"use client";

// =============================================================================
// UPLOADED REPORTS, KEPT IN THE BROWSER
// A workspace built from a report lives in this browser's storage only: the
// server keeps nothing but a short-lived reading cache. Each is filed under an
// id of its own, so it never takes the place of a listed company's session.
// =============================================================================

import { AI_LABEL, reportWarning } from "@/ai/modelName";
import type { CheckedStatements } from "@/ai/statementExtraction";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";

const PREFIX = "deepvalue:upload:";
const INDEX = "deepvalue:uploads";
/** Workspaces kept at once; the oldest goes first when there is no more room. */
const KEEP = 6;

export interface UploadEntry {
  id: string;
  name: string;
  ticker: string;
  fileName: string;
  /** Fiscal years read, as "FY2021 to FY2025". */
  years: string;
  savedAt: string;
  /** True for the saved example, which was not uploaded in this browser. */
  example?: boolean;
}

export interface StoredUpload extends UploadEntry {
  workspace: WorkspaceData;
}

export const uploadSessionKey = (id: string): string => `upload-${id}`;

/** The id the saved example is kept under. */
export const EXAMPLE_ID = "example";

/** The fiscal years a reading covers, as "FY2021 to FY2025". */
export const yearsRead = (checked: CheckedStatements): string => {
  const years = checked.fiscalYears.map((entry) => entry.fiscalYear);
  if (years.length === 0) return "no full years";
  return years.length === 1 ? `FY${years[0]}` : `FY${years[0]} to FY${years.at(-1)}`;
};

/**
 * What the app would build the example's workspace from today: its reference
 * rates and starting assumptions. A kept copy that differs was built by an
 * earlier version of the app.
 */
export const exampleFingerprint = (workspace: WorkspaceData): string => JSON.stringify([workspace.referenceNotes, workspace.defaults, workspace.company.warnings]);

export function listUploads(raw: string = uploadsText()): UploadEntry[] {
  try {
    const entries = raw ? (JSON.parse(raw) as UploadEntry[]) : [];
    return Array.isArray(entries) ? entries.filter((entry) => typeof entry?.id === "string") : [];
  } catch {
    return [];
  }
}

/** The kept workspace as stored text, which stays the same object until it changes: a snapshot React can compare. */
export function uploadText(id: string): string {
  try {
    return window.localStorage.getItem(PREFIX + id) ?? "";
  } catch {
    return "";
  }
}

export function parseUpload(raw: string): StoredUpload | null {
  if (!raw) return null;
  try {
    const stored = JSON.parse(raw) as StoredUpload;
    const company = stored?.workspace?.company;
    if (!company) return null;
    // Migrate only app-generated metadata, preserving file names and the report's own words.
    if (company.report) company.report.model = AI_LABEL;
    for (const warning of company.warnings ?? []) {
      if (warning.code === "figures-left-out") {
        warning.message = reportWarning(warning.message);
      }
    }
    return stored;
  } catch {
    return null;
  }
}

export const readUpload = (id: string): StoredUpload | null => parseUpload(uploadText(id));

/** The list of kept workspaces as stored text. */
export function uploadsText(): string {
  try {
    return window.localStorage.getItem(INDEX) ?? "";
  } catch {
    return "";
  }
}

/** Calls back when another tab changes what is kept. */
export function onUploadsChange(callback: () => void): () => void {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

function writeIndex(entries: UploadEntry[]): void {
  window.localStorage.setItem(INDEX, JSON.stringify(entries));
}

/** Drops one kept workspace and the work saved on it. */
export function forgetUpload(id: string): void {
  try {
    window.localStorage.removeItem(PREFIX + id);
    window.localStorage.removeItem(`deepvalue:session:${uploadSessionKey(id).toUpperCase()}`);
    writeIndex(listUploads().filter((entry) => entry.id !== id));
  } catch {
    // Storage that cannot be written has nothing to forget.
  }
}

/**
 * Keeps a workspace, making room by dropping the oldest when the browser is
 * full. False when even an empty list leaves no room for it.
 */
export function saveUpload(upload: StoredUpload): boolean {
  const { workspace, ...entry } = upload;
  const raw = JSON.stringify({ ...entry, workspace });
  let entries = [entry, ...listUploads().filter((existing) => existing.id !== entry.id)];
  for (const dropped of entries.slice(KEEP)) forgetUpload(dropped.id);
  entries = entries.slice(0, KEEP);
  for (;;) {
    try {
      window.localStorage.setItem(PREFIX + entry.id, raw);
      writeIndex(entries);
      return true;
    } catch {
      const oldest = entries.length > 1 ? entries[entries.length - 1] : undefined;
      if (!oldest) return false;
      forgetUpload(oldest.id);
      entries = entries.slice(0, -1);
    }
  }
}

export function newUploadId(): string {
  const bytes = new Uint8Array(6);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
