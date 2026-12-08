import { NextResponse } from "next/server";
import type { AiFailureKind } from "@/ai/client";
import { readReportStatements } from "@/ai/extractStatements";
import { MAX_FILE_BYTES } from "@/data/documents/read";
import { openReport } from "@/workspace/report";

/** Reading a long report can take a few minutes. */
export const maxDuration = 300;

const STATUS: Record<AiFailureKind, number> = {
  "not-configured": 503,
  refused: 422,
  truncated: 422,
  invalid: 400,
  auth: 502,
  "rate-limited": 429,
  unreachable: 502,
  error: 502,
};

/** Reads the financial statements out of an uploaded report and builds the workspace on them. The key stays on the server. */
export async function POST(request: Request) {
  let file: FormDataEntryValue | null;
  try {
    file = (await request.formData()).get("report");
  } catch {
    return NextResponse.json({ error: "Send the report as a file in a form field named \"report\"." }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Send the report as a file in a form field named \"report\"." }, { status: 400 });
  }
  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: `The file is ${(file.size / 1024 / 1024).toFixed(0)} MB; the limit is ${MAX_FILE_BYTES / 1024 / 1024} MB.` }, { status: 413 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const result = await readReportStatements(bytes, file.name || "report");
  if (!result.ok) return NextResponse.json({ error: result.message, kind: result.kind }, { status: STATUS[result.kind] });

  try {
    const opened = await openReport(result.value.checked, result.value.report, new Date().toISOString());
    return NextResponse.json({ ...opened, fromCache: result.value.fromCache });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The statements could not be assembled.", kind: "invalid" }, { status: 422 });
  }
}
