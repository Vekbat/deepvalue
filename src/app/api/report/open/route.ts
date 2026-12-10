import { NextResponse } from "next/server";
import { readJson } from "../../bodyLimit";
import { z } from "zod";
import { LINES, SCALES, type CheckedStatements } from "@/ai/statementExtraction";
import type { UploadedReport } from "@/data/model";
import { openReport } from "@/workspace/report";

// The body is checked whole, every field and every row: a statement or line name that is not one of the app's own
// would otherwise be used as a property name on the server (a "__proto__" there writes onto every object).
const LINE_NAMES = new Set(LINES.map((spec) => `${spec.statement}.${spec.line}`));
const text = (max: number) => z.string().max(max);
const RowSchema = z
  .object({
    key: text(80),
    statement: z.enum(["income", "balance", "cashFlow"]),
    line: text(80),
    printedLabel: text(400),
    quote: text(4_000),
    scale: z.enum(SCALES),
    part: z.number().int().min(0).max(100_000).nullable(),
    location: text(200).nullable(),
    values: z
      .array(
        z.object({
          fiscalYear: z.number().int().min(1900).max(2200),
          value: z.number().finite().gt(-1e16).lt(1e16),
          status: z.enum(["verified", "quote-not-found", "number-not-in-quote", "year-unknown", "duplicate", "wrong-column"]),
        }).strict(),
      )
      .max(20),
  })
  .strict()
  .refine((row) => LINE_NAMES.has(`${row.statement}.${row.line}`), { message: "unknown line" });
const CheckedSchema = z
  .object({
    companyName: text(300).nullable(),
    ticker: text(20).nullable(),
    exchange: text(100).nullable(),
    currency: text(10).nullable(),
    business: text(2_000),
    sic: text(10).nullable(),
    fiscalYears: z
      .array(z.object({ fiscalYear: z.number().int().min(1900).max(2200), start: text(40).nullable(), end: text(40) }).strict())
      .min(1)
      .max(20),
    rows: z.array(RowSchema).max(400),
    notes: text(10_000),
    figures: z.number().int().min(0).max(100_000),
    verified: z.number().int().min(0).max(100_000),
  })
  .strict();
const ReportSchema = z
  .object({
    fileName: text(300),
    format: text(40),
    parts: z.number().int().min(0).max(100_000),
    partsRead: z.number().int().min(0).max(100_000),
    sha256: z.string().regex(/^[0-9a-f]{64}$/i),
    model: text(100),
  })
  .strict();
const OpenSchema = z
  .object({
    checked: CheckedSchema,
    report: ReportSchema,
    readAt: text(40).refine((value) => !Number.isNaN(Date.parse(value))),
    shares: z.number().finite().gt(0).lt(1e13).nullable(),
  })
  .strict();

interface OpenRequest {
  checked: CheckedStatements;
  report: UploadedReport;
  readAt: string;
  /** A diluted share count in whole shares, or null for the report's own. */
  shares: number | null;
}

function valid(body: unknown): body is OpenRequest {
  return OpenSchema.safeParse(body).success;
}

/**
 * Builds the workspace again on a reading the browser already has, with the
 * analyst's share count. No model is called: this is the app's own arithmetic.
 */
export async function POST(request: Request) {
  // A saved report's checked statements and passages: well under 4 MB.
  const read = await readJson(request, 4 * 1024 * 1024);
  if (read instanceof NextResponse) return read;
  if (!read) return NextResponse.json({ error: "Send the reading as JSON." }, { status: 400 });
  const body = read.body;
  if (!valid(body)) return NextResponse.json({ error: "The reading or the share count is not in the expected form." }, { status: 400 });
  try {
    const opened = await openReport(body.checked, body.report, body.readAt, body.shares);
    return NextResponse.json(opened);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "The statements could not be assembled." }, { status: 422 });
  }
}
