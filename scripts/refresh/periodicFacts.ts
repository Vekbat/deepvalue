import { createHash } from "node:crypto";
import { z } from "zod";
import { closeInstant } from "../../src/data/reference/exchangeCalendar";
import { PeriodicEntry, type PeriodicTarget } from "./submissionWindow";
import { IssuerDataError } from "../../src/data/providers/types";

export type { PeriodicTarget };
const date = z.iso.date();
// Match the submission queue's UTC millisecond precision. Never truncate
// a sub-millisecond fraction that could shift a late filing into the close.
const timestamp = z.iso.datetime({ offset: true }).max(40)
  .refine(t => Number.isFinite(Date.parse(t)) && !/\.\d{3}\d*[1-9]/.test(t))
  .transform(t => new Date(t).toISOString());
const names = ["Assets", "LiabilitiesAndStockholdersEquity"] as const;
const maxRows = 100_000;

export const FactReview = PeriodicEntry.safeExtend({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  evidence: z.int().min(0).max(maxRows),
  tags: z.array(z.enum(names)).max(names.length),
  balance: z.enum(["tied", "failed", "missing", "exception"]),
}).refine(({ evidence, tags, balance }) =>
  evidence >= tags.length && (evidence === 0) === (tags.length === 0) &&
  (tags.length === names.length) === (balance === "tied" || balance === "failed") &&
  (tags.length < 2 || tags[0] !== tags[1])
);
export type FactReview = z.infer<typeof FactReview>;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Diagnostic only. Compare two reported USD totals at one instant, never a
 * reconstruction from other filings, even for a partial amendment. Only a malformed section of the issuer's own Company
 * Facts throws IssuerDataError (its report is not read, and the issuer is contained); a page that is not Company Facts,
 * or is another issuer's, and an invalid target throw a plain Error, which stops the stage. */
export function periodicFacts(bytes: Uint8Array, target: PeriodicTarget, session: string): FactReview {
  const time = timestamp.safeParse(target?.accepted);
  const filing = PeriodicEntry.safeParse({ ...target, accepted: time.data });
  if (!filing.success || !date.safeParse(session).success ||
      filing.data.filed > session || filing.data.accepted > closeInstant(session))
    throw Error("Invalid periodic filing target or cutoff");
  if (bytes.byteLength > 32 * 1024 * 1024) throw Error("SEC Company Facts size limit");
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw Error("Invalid SEC Company Facts encoding or JSON");
  }
  if (!record(body) || body.cik !== Number(target.cik) || !record(body.facts))
    throw Error("Invalid SEC Company Facts or issuer");
  const gaap = body.facts["us-gaap"];
  if (gaap !== undefined && !record(gaap)) throw new IssuerDataError("Invalid SEC Company Facts taxonomy");

  let scanned = 0, evidence = 0, exception = false;
  const totals = new Map<typeof names[number], number>();
  for (const name of names) {
    const entry = gaap?.[name];
    if (entry === undefined) continue;
    if (!record(entry) || !record(entry.units) || Object.keys(entry.units).length > 32)
      throw new IssuerDataError("Invalid SEC Company Facts units");
    let value: number | undefined, count = 0, invalid = false;
    for (const [unit, rows] of Object.entries(entry.units)) {
      if (!Array.isArray(rows) || (scanned += rows.length) > maxRows) throw new IssuerDataError("Invalid SEC Company Facts rows");
      for (const row of rows) {
        if (!record(row) || row.accn !== target.accession) continue;
        if (row.form !== target.form || row.filed !== target.filed ||
            typeof row.end !== "string" || !date.safeParse(row.end).success || row.end > target.period) {
          invalid = true;
          continue;
        }
        if (row.end !== target.period) continue; // Comparative in this filing.
        if (unit !== "USD" || row.start !== undefined || typeof row.val !== "number" ||
            !Number.isSafeInteger(row.val) || row.val < 0 || (value !== undefined && row.val !== value)) {
          invalid = true;
          continue;
        }
        value = row.val;
        count++;
      }
    }
    if (invalid) exception = true;
    else if (value !== undefined) {
      totals.set(name, value);
      evidence += count;
    }
  }
  // No rounding tolerance: both inputs are directly reported whole dollars.
  const balance = exception ? "exception" : totals.size < 2 ? "missing" :
    totals.get("Assets") === totals.get("LiabilitiesAndStockholdersEquity") ? "tied" : "failed";
  return FactReview.parse({ ...filing.data, digest: createHash("sha256").update(bytes).digest("hex"),
    evidence, tags: [...totals.keys()], balance });
}
