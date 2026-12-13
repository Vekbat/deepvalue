// =============================================================================
// OPENING A COMPANY FROM AN UPLOADED REPORT
// Server-side: builds the workspace on statements read from a report. The
// result goes to the browser, which keeps it; nothing about the report is
// stored on the server beyond the reading cache.
// =============================================================================

import "server-only";
import { AI_LABEL } from "@/ai/modelName";
import type { CheckedStatements } from "@/ai/statementExtraction";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { companyFromReport, tickerFor } from "@/data/documents/build";
import type { UploadedReport } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { assembleWorkspace } from "./load";

/** What the upload page receives: the reading, figure by figure, and the workspace built on it. */
export interface OpenedReport {
  checked: CheckedStatements;
  report: UploadedReport;
  workspace: WorkspaceData;
}

export async function openReport(
  checked: CheckedStatements,
  sourceReport: UploadedReport,
  readAt: string,
  /** A diluted share count the analyst entered, in whole shares, in place of the report's. */
  shares: number | null = null,
): Promise<OpenedReport> {
  // Older readings can contain a private model ID. Sanitize both copies returned to the browser.
  const report = { ...sourceReport, model: AI_LABEL };
  const company = companyFromReport({ checked, report, ticker: tickerFor(checked), readAt, shares });
  // There is no market price for a company read from a report: the analyst types one in.
  const sources = resolveDataSources();
  const workspace = await assembleWorkspace(company, null, {
    financials: "Uploaded report",
    prices: "Entered by hand",
    // Whether reference rates are fetched live follows the rest of the app.
    demoFinancials: sources.demoFinancials,
    demoPrices: true,
  });
  return { checked, report, workspace };
}
