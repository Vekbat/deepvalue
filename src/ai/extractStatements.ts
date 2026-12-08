// =============================================================================
// READING A REPORT'S STATEMENTS, SERVER-SIDE
// Turns an uploaded report into text, sends the pages that hold the financial
// statements to Claude, checks every figure that comes back against the text,
// and remembers the answer so the same report is not paid for twice.
// =============================================================================

import "server-only";
import { createHash } from "node:crypto";
import { readReport, UnreadableReportError } from "@/data/documents/read";
import type { ReportText } from "@/data/documents/text";
import type { UploadedReport } from "@/data/model";
import { askStructured, modelInUse, type AiResult } from "./client";
import {
  checkStatementExtraction,
  selectParts,
  STATEMENT_SYSTEM,
  StatementExtractionSchema,
  statementUserMessage,
  type CheckedStatements,
} from "./statementExtraction";

export interface ReportReading {
  checked: CheckedStatements;
  report: UploadedReport;
  /** True when this report was read earlier and the answer is being returned again. */
  fromCache: boolean;
}

const CACHE_LIMIT = 10;
const cache = new Map<string, { checked: CheckedStatements; report: UploadedReport }>();

export async function readReportStatements(bytes: Uint8Array, fileName: string): Promise<AiResult<ReportReading>> {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const key = `${modelInUse()}\n${sha256}`;
  const remembered = cache.get(key);
  if (remembered) {
    return {
      ok: true,
      value: { ...remembered, report: { ...remembered.report, fileName }, fromCache: true },
      model: remembered.report.model,
      usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 },
    };
  }

  let text;
  try {
    text = await readReport(bytes, fileName);
  } catch (error) {
    if (error instanceof UnreadableReportError) return { ok: false, kind: "invalid", message: error.message };
    throw error;
  }
  return readStatements(text, fileName, sha256, key, text.parts.length);
}

/**
 * Reads the statements from a report whose text the browser has already read:
 * a file too large for the host to accept. It sends only the parts the app
 * would read, so the answer is checked against those. Remembered under the
 * text, not under a hash the browser states.
 */
export async function readReportTextStatements(text: ReportText, fileName: string, totalParts: number): Promise<AiResult<ReportReading>> {
  const sha256 = createHash("sha256").update(JSON.stringify(text)).digest("hex");
  const key = `${modelInUse()}\ntext:${sha256}`;
  const remembered = cache.get(key);
  if (remembered) {
    return {
      ok: true,
      value: { ...remembered, report: { ...remembered.report, fileName }, fromCache: true },
      model: remembered.report.model,
      usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 },
    };
  }
  return readStatements(text, fileName, sha256, key, Math.max(totalParts, text.parts.length));
}

async function readStatements(text: ReportText, fileName: string, sha256: string, key: string, totalParts: number): Promise<AiResult<ReportReading>> {
  const parts = selectParts(text);
  const answer = await askStructured({
    system: STATEMENT_SYSTEM,
    user: statementUserMessage(text, parts),
    schema: StatementExtractionSchema,
    effort: "medium",
    maxTokens: 64_000,
  });
  if (!answer.ok) return answer;

  const checked = checkStatementExtraction(answer.value, text);
  if (checked.rows.length === 0) {
    return {
      ok: false,
      kind: "invalid",
      message: checked.notes.trim()
        ? `No financial statements were read from this file. Claude's note: ${checked.notes.trim()}`
        : "No financial statements were read from this file. Upload the company's annual report or its annual financial statements.",
    };
  }

  const report: UploadedReport = { fileName, format: text.format, parts: totalParts, partsRead: parts.length, sha256, model: answer.model };
  cache.set(key, { checked, report });
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return { ...answer, value: { checked, report, fromCache: false } };
}
