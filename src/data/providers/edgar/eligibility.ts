import { z } from "zod";
import type { CompanyFactsJson, RawFact } from "../../mapping/build";
import type { CompanyFinancials, FilingRef } from "../../model";
import { IssuerDataError } from "../types";
import { closeInstant } from "../../reference/exchangeCalendar";
import type { SubmissionsJson } from "./provider";

export const periodic = /^10-(K|Q|KT|QT)(\/A)?$/;
const currentReport = /^(8-K(?:12B|12G3|15D5)?|6-K)(\/A)?$/;
const accession = z.string().regex(/^\d{10}-\d{2}-\d{6}$/);
const date = z.iso.date();
const instant = z.iso.datetime({ offset: true });
const columns = z.object({
  accessionNumber: z.array(accession).min(1).max(100_000),
  acceptanceDateTime: z.array(instant),
  filingDate: z.array(date),
  form: z.array(z.string().trim().min(1).max(64)),
  reportDate: z.array(z.union([date, z.literal("")])),
  items: z.array(z.string().max(512)).optional(),
  isXBRL: z.array(z.union([z.boolean(), z.literal(0), z.literal(1)])).optional(),
  primaryDocDescription: z.array(z.string().max(1024)).optional(),
  cik: z.array(z.string().regex(/^\d{10}$/)).optional(),
}).refine(row => Object.values(row).every(values => values.length === row.form.length));

export interface FilingWindow {
  session: string;
  previousSession: string;
  /** Explicitly reviewed events, tied to the exact accession and items. No blanket ticker exemptions. */
  reviewedEvents?: readonly ({ accession: string; items: string; evidence: string } & (
    { disposition: "no-impact" | "reconciled" } |
    // Enough evidence to map the periodic statements, never clearance to publish a valuation.
    { disposition: "withheld"; cik: string; form: string; filed: string; accepted: string; period: string }
  ))[];
}
export interface AcceptedFiling extends FilingRef {
  accepted: string;
  period: string;
  items: string;
}

/** Refresh inputs from earlier sessions may be date-only. A same-day reference needs explicit
 * proof of acceptance by the scheduled close even when the snapshot was already normalized. */
type CutoffReference = FilingRef & { accepted?: string };
export function assertFilingBasis(financials: Pick<CompanyFinancials, "identity"> & { filings: readonly CutoffReference[] }, session: string) {
  const close = Date.parse(closeInstant(session));
  const references = financials.filings;
  if (!references?.length) throw Error("Missing filing evidence");
  for (const filing of references) {
    if (!accession.safeParse(filing.accession).success || !date.safeParse(filing.filed).success || filing.filed > session ||
        (filing.filed === session && !filing.accepted) ||
        (filing.accepted !== undefined && (!instant.safeParse(filing.accepted).success || Date.parse(filing.accepted) > close))) {
      throw Error(financials.identity.ticker + ": invalid or unverified filing cutoff");
    }
  }
}

/** An 8-K's item codes as a set, however SEC or a reviewer wrote them: "9.01, 2.02" and "2.02,9.01" are the same. */
export const itemSet = (items: string): string => [...new Set(items.split(/[\s,;]+/).filter(Boolean))].sort().join(",");

export function filingsAtClose(input: SubmissionsJson, window: FilingWindow) {
  const end = closeInstant(window.session);
  const start = closeInstant(window.previousSession);
  if (start > end) throw Error("Reversed filing window");
  const parsed = columns.safeParse(input.filings?.recent);
  if (!parsed.success) throw Error("Missing or invalid SEC accessions, acceptance times or parallel filing columns");
  const recent = parsed.data;
  const all = recent.accessionNumber.map((accession, index) => ({
    accession, form: recent.form[index], filed: recent.filingDate[index], period: recent.reportDate[index],
    accepted: new Date(recent.acceptanceDateTime[index]).toISOString(), items: recent.items?.[index] ?? "", index,
  })).sort((a, b) => b.accepted.localeCompare(a.accepted) || b.accession.localeCompare(a.accession));
  if (new Set(all.map(row => row.accession)).size !== all.length) throw Error("Duplicate SEC accession");
  const accepted = new Map<string, AcceptedFiling>();
  const deferred: AcceptedFiling[] = [];
  const changes: AcceptedFiling[] = [];
  const indices: number[] = [];
  for (const { index, ...filing } of all) {
    const { form, accepted: time, filed, period, accession, items } = filing;
    if (time > end || filed > window.session) {
      deferred.push(filing);
      continue;
    }
    if (periodic.test(form) && (!period || period > filed)) throw Error("Invalid filing period for " + accession);
    if (time > start || filed > window.previousSession) {
      if (periodic.test(form)) changes.push(filing);
      if (currentReport.test(form) || /^(25|15-|NT 10-)/.test(form)) {
        const reviews = window.reviewedEvents?.filter(r => r.accession === accession) ?? [];
        const review = reviews[0];
        const held = review?.disposition === "withheld" && review.form === form && review.filed === filed &&
          review.period === period && review.accepted === time &&
          review.cik === String((input as {cik?: string}).cik).padStart(10, "0");
        if (reviews.length !== 1 || itemSet(review.items) !== itemSet(items) || !/^[a-f0-9]{64}$/.test(review.evidence)
          || !(held || ["no-impact", "reconciled"].includes(review.disposition))) {
          throw Error("Unreviewed SEC event " + form + " " + accession);
        }
        changes.push(filing);
      }
    }
    accepted.set(accession, filing);
    indices.push(index);
  }
  // Only selected rows may reach instance/supplement readers, including 8-K acquisition checks.
  const selected = Object.fromEntries(Object.entries(recent).map(([key, values]) => [key, indices.map(i => values[i])]));
  const submissions: SubmissionsJson = { ...input, filings: { recent: selected } };
  return { submissions, accepted, deferred, changes };
}

/** Company Facts includes later restatements of prior fiscal periods. Join by accession before indexing,
 * keeping the latest eligible amendment for each exact tag, unit and context, plus untouched original lines.
 */
export function factsAtClose(input: CompanyFactsJson, selection: ReturnType<typeof filingsAtClose>): CompanyFactsJson {
  if (!input?.facts || !input.facts["us-gaap"]) throw Error("Missing SEC Company Facts");
  const facts: CompanyFactsJson["facts"] = {};
  const { accepted, changes } = selection;
  const represented = new Set<string>();
  const oldest = [...accepted.values()].at(-1)?.filed;
  const excluded = new Set(selection.deferred.map(row => row.accession));
  for (const [taxonomy, concepts] of Object.entries(input.facts)) {
    if (!/^[a-zA-Z][a-zA-Z0-9.-]*$/.test(taxonomy)) throw Error("Invalid SEC taxonomy");
    const tags: CompanyFactsJson["facts"][string] = Object.create(null);
    for (const [tag, entry] of Object.entries(concepts)) {
      const units: Record<string, RawFact[]> = Object.create(null);
      for (const [unit, rows] of Object.entries(entry.units ?? {})) {
        const contexts = new Map<string, RawFact>();
        for (const row of rows) {
          const filing = accepted.get(row.accn);
          if (!filing) {
            // Historical pages beyond the collected coverage cannot contribute. An unknown recent
            // periodic accession indicates mismatched collection times and must be reconciled.
            if (!excluded.has(row.accn) && periodic.test(row.form ?? "") && (!oldest || row.filed >= oldest)) {
              throw Error("Unmatched periodic SEC accession");
            }
            continue;
          }
          // Some Company Facts records omit /A. Only Submissions can establish
          // the amendment, with the identical accession, base form and filing date.
          const amended = periodic.test(filing.form) && filing.form === row.form + "/A";
          if (filing.filed !== row.filed || (filing.form !== row.form && !amended) || !Number.isFinite(row.val) ||
              !date.safeParse(row.end).success || (row.start !== undefined && (!date.safeParse(row.start).success || row.start > row.end))) {
            throw new IssuerDataError("Invalid SEC fact for " + filing.accession);
          }
          // A current report (8-K, 6-K) is an announcement, not filed statements. Its
          // tagged figures never reach the model, even after an automatic filed-basis
          // route has accepted the event: a later periodic report missing a tag must
          // leave that input unavailable rather than fall back to release figures.
          if (currentReport.test(filing.form)) continue;
          if (taxonomy === "us-gaap" && row.end === filing.period) represented.add(row.accn);
          // Comparative facts from different reports remain available to the existing restatement checks.
          const context = [filing.form.replace(/\/A$/, ""), filing.period, row.start ?? "", row.end].join("|");
          const previous = contexts.get(context);
          const prior = previous && accepted.get(previous.accn);
          if (prior?.accepted === filing.accepted && previous?.val !== row.val) throw new IssuerDataError("Conflicting simultaneous SEC facts");
          if (!prior || prior.accepted < filing.accepted) contexts.set(context, amended ? { ...row, form: filing.form } : row);
        }
        if (contexts.size) units[unit] = [...contexts.values()].sort((a, b) =>
          accepted.get(b.accn)!.accepted.localeCompare(accepted.get(a.accn)!.accepted) ||
          a.accn.localeCompare(b.accn) || a.end.localeCompare(b.end) || (a.start ?? "").localeCompare(b.start ?? ""));
      }
      if (Object.keys(units).length) tags[tag] = { units };
    }
    if (Object.keys(tags).length) facts[taxonomy] = tags;
  }
  for (const change of changes) {
    if (periodic.test(change.form) && !represented.has(change.accession)) throw new IssuerDataError("Pending SEC facts for " + change.accession);
  }
  return { entityName: input.entityName, facts };
}
