// =============================================================================
// SAVED EXAMPLES
// Real AI outputs from an earlier run, for a copy of the app without a key.
// These files can ship to browsers. Keep public attribution and the capture date.
// =============================================================================

import type { CheckedExtraction } from "../dealExtraction";
import type { Memo, MemoCheck } from "../memo";
import type { CheckedStatements } from "../statementExtraction";
import type { UploadedReport } from "@/data/model";
import examples from "./examples.json";
import reportExample from "./report.json";

export interface SavedExtraction {
  /** The text that was read: an invented announcement, written for this example. */
  text: string;
  checked: CheckedExtraction;
  model: string;
  savedOn: string;
}

export interface SavedMemo {
  memo: Memo;
  check: MemoCheck;
  model: string;
  savedOn: string;
}

const saved = examples as unknown as { extraction: SavedExtraction | null; memos: Record<string, SavedMemo> };

export const savedExtraction = (): SavedExtraction | null => saved.extraction;
export const savedMemo = (ticker: string): SavedMemo | null => saved.memos[ticker.toUpperCase()] ?? null;

export interface SavedReport {
  checked: CheckedStatements;
  report: UploadedReport;
  /** Where the report can be read: the company's own copy of it. */
  url: string;
  savedOn: string;
}

/** A real reading of a public annual report, or null until one has been captured. */
export const savedReport = (): SavedReport | null => (reportExample as unknown as { reading: SavedReport | null }).reading;
