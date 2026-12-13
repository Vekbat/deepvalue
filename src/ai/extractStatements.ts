// =============================================================================
// READING A REPORT'S STATEMENTS, SERVER-SIDE
// Turns an uploaded report into text, sends the pages that hold the financial
// statements to Claude, checks every figure that comes back against the text,
// and remembers the answer so the same report is not paid for twice.
// =============================================================================

import "server-only";
import type { Allowance } from "./allowance";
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

/** Charged just before the paid call, after the cache and the file's own checks: see extractDeal. */
type BeforeAsking = () => Allowance;
const free: BeforeAsking = () => ({ ok: true });

export async function readReportStatements(bytes: Uint8Array, fileName: string, beforeAsking: BeforeAsking = free, signal?: AbortSignal): Promise<AiResult<ReportReading>> {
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
  // The parts the reader left unread count in the file's total, so the review never says all of it was read.
  return readStatements(text, fileName, sha256, key, text.parts.length + (text.omitted ?? 0), beforeAsking, signal);
}

/**
 * Reads the statements from a report whose text the browser has already read:
 * a file too large for the host to accept. It sends only the parts the app
 * would read, so the answer is checked against those. Remembered under the
 * text, not under a hash the browser states.
 */
export async function readReportTextStatements(text: ReportText, fileName: string, totalParts: number, beforeAsking: BeforeAsking = free, signal?: AbortSignal): Promise<AiResult<ReportReading>> {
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
  return readStatements(text, fileName, sha256, key, Math.max(totalParts, text.parts.length), beforeAsking, signal);
}

async function readStatements(text: ReportText, fileName: string, sha256: string, key: string, totalParts: number, beforeAsking: BeforeAsking, signal?: AbortSignal): Promise<AiResult<ReportReading>> {
  const parts = selectParts(text);
  // Nothing the app would read (one part longer than the whole reading budget, or no part that looks like a
  // statement): said plainly, and Claude is not asked about no text.
  if (parts.length === 0) {
    return {
      ok: false,
      kind: "invalid",
      message:
        "No part of this file looks like a financial statement the app can read: a single page or sheet longer than the app reads at once, or no statement tables. Upload the annual report as a PDF, or its financial statements.",
    };
  }
  // A visitor who stopped waiting starts no paid call, and is not charged for one.
  if (signal?.aborted) return { ok: false, kind: "error", message: "The request was stopped before it reached the AI service." };
  const allowed = beforeAsking();
  if (!allowed.ok) return { ok: false, kind: "rate-limited", message: allowed.message };
  const answer = await askStructured({
    system: STATEMENT_SYSTEM,
    user: statementUserMessage(text, parts),
    schema: StatementExtractionSchema,
    effort: "medium",
    maxTokens: 64_000,
    signal,
  });
  if (!answer.ok) return answer;

  const checked = checkStatementExtraction(answer.value, text);
  if (checked.rows.length === 0) {
    return {
      ok: false,
      kind: "invalid",
      message: checked.notes.trim()
        ? `No financial statements were read from this file. AI note: ${checked.notes.trim()}`
        : "No financial statements were read from this file. Upload the company's annual report or its annual financial statements.",
    };
  }

  const report: UploadedReport = { fileName, format: text.format, parts: totalParts, partsRead: parts.length, sha256, model: answer.model };
  cache.set(key, { checked, report });
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return { ...answer, value: { checked, report, fromCache: false } };
}
