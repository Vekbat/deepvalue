import { NextResponse } from "next/server";
import type { CheckedStatements } from "@/ai/statementExtraction";
import type { UploadedReport } from "@/data/model";
import { openReport } from "@/workspace/report";

interface OpenRequest {
  checked: CheckedStatements;
  report: UploadedReport;
  readAt: string;
  /** A diluted share count in whole shares, or null for the report's own. */
  shares: number | null;
}

function valid(body: unknown): body is OpenRequest {
  const value = body as Partial<OpenRequest> | null;
  return (
    !!value &&
    Array.isArray(value.checked?.rows) &&
    Array.isArray(value.checked?.fiscalYears) &&
    typeof value.report?.fileName === "string" &&
    typeof value.readAt === "string" &&
    !Number.isNaN(Date.parse(value.readAt)) &&
    (value.shares === null || (typeof value.shares === "number" && Number.isFinite(value.shares) && value.shares > 0 && value.shares < 1e13))
  );
}

/**
 * Builds the workspace again on a reading the browser already has, with the
 * analyst's share count. No model is called: this is the app's own arithmetic.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send the reading as JSON." }, { status: 400 });
  }
  if (!valid(body)) return NextResponse.json({ error: "The reading or the share count is not in the expected form." }, { status: 400 });
  try {
    const opened = await openReport(body.checked, body.report, body.readAt, body.shares);
    return NextResponse.json(opened);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The statements could not be assembled." }, { status: 422 });
  }
}
