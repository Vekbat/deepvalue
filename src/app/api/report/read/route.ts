import { NextResponse } from "next/server";
import { takeAllowance, visitorOf } from "@/ai/allowance";
import { aiConfigured, type AiFailureKind } from "@/ai/client";
import { z } from "zod";
import { readReportStatements, readReportTextStatements, type ReportReading } from "@/ai/extractStatements";
import { READ_BUDGET_CHARACTERS } from "@/ai/statementExtraction";
import { MAX_FILE_BYTES } from "@/data/documents/read";
import { openReport } from "@/workspace/report";
import { readBody } from "../../bodyLimit";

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

/** Text the browser read from a file too large for the host, already cut down to the parts the app reads. */
const ReadTextSchema = z.object({
  fileName: z.string().min(1).max(200),
  format: z.enum(["PDF", "Web page", "CSV"]),
  totalParts: z.number().int().min(1).max(20_000),
  parts: z
    .array(z.object({ number: z.number().int().min(1).max(20_000), location: z.string().min(1).max(200), text: z.string().max(READ_BUDGET_CHARACTERS) }))
    .min(1)
    .max(5_000)
    .refine((parts) => parts.reduce((total, part) => total + part.text.length, 0) <= READ_BUDGET_CHARACTERS * 1.05, "The text is longer than the app reads."),
});

async function respond(result: Awaited<ReturnType<typeof readReportStatements>>): Promise<Response> {
  if (!result.ok) return NextResponse.json({ error: result.message, kind: result.kind }, { status: STATUS[result.kind] });
  const reading: ReportReading = result.value;
  try {
    const opened = await openReport(reading.checked, reading.report, new Date().toISOString());
    return NextResponse.json({ ...opened, fromCache: reading.fromCache });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The statements could not be assembled.", kind: "invalid" }, { status: 422 });
  }
}

/** Reads the financial statements out of an uploaded report and builds the workspace on them. The key stays on the server. */
export async function POST(request: Request) {
  // A body larger than the file limit, or of no stated length, is refused before it is read into memory.
  const raw = await readBody(request, MAX_FILE_BYTES + 1024 * 1024);
  if (raw instanceof NextResponse) return raw;
  const charge = () => (aiConfigured() ? takeAllowance("report", visitorOf(request)) : { ok: true as const });
  if (request.headers.get("content-type")?.includes("application/json")) {
    let body: unknown;
    try {
      body = JSON.parse(new TextDecoder("utf-8").decode(raw));
    } catch {
      return NextResponse.json({ error: "Send the report's text as JSON." }, { status: 400 });
    }
    const parsed = ReadTextSchema.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error: "The report's text is not in the form expected.", kind: "invalid" }, { status: 400 });
    const { fileName, format, totalParts, parts } = parsed.data;
    return respond(await readReportTextStatements({ format, parts }, fileName, totalParts, charge, request.signal));
  }

  let file: FormDataEntryValue | null;
  try {
    // The form is parsed from the bytes already read and counted, not from the request a second time.
    const form = await new Response(raw as BodyInit, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    file = form.get("report");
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
  return respond(await readReportStatements(bytes, file.name || "report", charge, request.signal));
}
