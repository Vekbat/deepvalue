import { z } from "zod";
import { periodic } from "../../src/data/providers/edgar/eligibility";
import { closeInstant, ZONE } from "../../src/data/reference/exchangeCalendar";
import { digest } from "../../src/data/contentDigest";
import { decemberReviews, reviewedEvents } from "./reviewedEvents";

const eastern = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE });
const date = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });
const issuer = z.string().regex(/^\d{10}$/).refine(value => Number(value) > 0);
const accessionId = z.string().regex(/^\d{10}-\d{2}-\d{6}$/);
const column = z.array(z.unknown());
const submissions = z.object({
  cik: issuer,
  filings: z.object({
    recent: z.object({
      accessionNumber: z.array(accessionId).min(1).max(100_000),
      filingDate: z.array(date),
      acceptanceDateTime: column,
      reportDate: column,
      form: column,
      cik: z.array(z.string()).optional(),
      items: column.optional(),
      primaryDocDescription: column.optional(),
    }).catchall(column),
    files: z.array(z.object({
      name: z.string().regex(/^CIK\d{10}-submissions-\d{3}\.json$/),
      filingFrom: date, filingTo: date, filingCount: z.int().positive().optional(),
    })).optional(),
  }),
});

const ownership = /^(3|4|5|144)(\/A)?$/;
const prospectus = /^(424B2|FWP)(\/A)?$/;
// No valuation input: 13F-HR lists a manager's holdings of other issuers, 11-K
// covers an employee plan's own accounts, and ARS copies an annual report the
// 10-K already filed. The EDGAR provider maps statements from periodic reports
// only, but Company Facts (factsAtClose) admits tagged facts from any accepted
// accession, so require explicit non-XBRL metadata. Proxies, DEF 14A included,
// stay queued for share-record review.
const nonStatement = /^(13F-HR|11-K|ARS)(\/A)?$/;
// Keep archived Dec 8-11 accessions queued. A replay of that window must still
// present every reviewed row, or transactionReview reports it missing.
const archived = new Set(reviewedEvents.map(([, accession]) => accession));
const untagged = (flag: unknown) => flag === 0 || flag === false;
const transaction = /merger|acquisition|spin[ -]?off|tender offer|exchange offer|proxy|vote|equity offering|common stock/i;
// Any corporate-action wording keeps a no-impact form queued for review.
const corporateAction = /divest|disposition|sale of|asset sale|substantially all|repurchas|buy[ -]?(?:back|out)|dividend|offering|issu(?:ance|ed)|notes?\b|debt|credit|financing|restructur|reorgani[sz]|split|redemption|convertible|liquidat|bankrupt|restat|change (?:in|of) control|definitive agreement|combination|joint venture|settlement/i;

// Unknown forms stay in the review queue. A 424B3 can be a merger prospectus,
// so suppress only clearly labeled pricing supplements within that family.
function routine(form: string, description: string) {
  if (ownership.test(form)) return true;
  if (transaction.test(description)) return false;
  return prospectus.test(form) || (form === "424B3" && /pricing supplement/i.test(description));
}

// Forms recognised since the December review (plan P1): a listing certification, a class registration and a holder's
// proxy argument, each cleared by its standing rule (src/data/universe/filingRules.ts).
const LATER_FORMS = ["CERT", "8-A12B", "PX14A6G"];
const december = new Set(decemberReviews.map(([, accession]) => accession));
// The December archive (reviewedEvents.ts) binds each reviewed event by its digest, under the label the queue gave it
// on Dec 11. A form recognised since (EFFECT from Dec 14, the LATER_FORMS from P1) was labelled "OTHER" then, and its
// archived accessions keep that label wherever the archive's digest binds it, so a replay of the window matches the
// archive exactly (C.H. Robinson's EFFECT 9999999995-26-003790, BDX's CERT and 8-A12B, Cisco's PX14A6G).
const archivedDigests = new Map<string, Set<string>>();
for (const [, accession, , bound] of decemberReviews) archivedDigests.set(accession, (archivedDigests.get(accession) ?? new Set()).add(bound));
// Only recognized form identifiers may leave the parser. An unfamiliar form
// still needs a review by accession, even when the label cannot be shown.
const eventForms = new Set([
  "8-K", "8-K12B", "8-K12G3", "8-K15D5", "6-K", "20-F", "40-F", "NT 10-K", "NT 10-Q",
  "25", "25-NSE", "15-12B", "15-12G", "15-15D", "10-12B", "10-12G",
  "S-1", "S-3", "S-3ASR", "S-4", "S-8", "S-8 POS", "EFFECT", "F-1", "F-3", "F-4", "FWP", "425",
  "424B1", "424B2", "424B3", "424B4", "424B5", "424B7", "424B8",
  "SC TO-T", "SC TO-I", "SC TO-C", "SC 14D9", "SCHEDULE 13D", "SCHEDULE 13G",
  "PREM14A", "DEFM14A", "PRE 14A", "DEF 14A", "DEFA14A",
  ...LATER_FORMS,
]);
const baseForm = (form: string) => form.replace(/\/A$/, "");
const holderForm = /^SCHEDULE 13[DG](?:\/A)?$/;
/**
 * Which party a Schedule 13D or 13G is to the issuer whose submissions list it, from the SEC's own listing: the subject
 * company's entry carries the schedule's 005- file number and the filer's carries none. Unknown (undefined) when the
 * entry has neither, and for the December archive's accessions, whose reviewed digests predate the field.
 */
function holderRole(form: string, accession: string, fileNumber: unknown): "subject" | "filer" | undefined {
  if (!holderForm.test(form) || december.has(accession)) return undefined;
  return typeof fileNumber !== "string" ? undefined : /^005-\d{5,8}$/.test(fileNumber) ? "subject" : fileNumber === "" ? "filer" : undefined;
}
const currentReport = /^8-K(?:12B|12G3|15D5)?(?:\/A)?$/;
const dealForms = new Set(["S-4", "F-4", "425", "SC TO-T", "SC TO-I", "SC TO-C", "SC 14D9", "PREM14A", "DEFM14A"]);
const itemCode = z.string().regex(/^(?:1\.0[1-5]|2\.0[1-6]|3\.0[1-3]|4\.0[12]|5\.0[1-8]|6\.0[1-6]|[789]\.01)$/);

/**
 * A current report's items as listed: every code the list names that is an item, and whether the list was unreadable
 * (`unread`): empty, overlong, or naming anything else. An unreadable list never loses a code it does name, a tripwire
 * item above all ("2.01,9.01,UNKNOWN" keeps 2.01 and 9.01), and the filing withholds its issuer (filingRules.ts), so
 * a list the queue cannot read in full is never published on the filed statements as a filing no rule covers.
 */
function normalizedItems(form: string, raw: string): { items: string[]; unread: boolean } {
  if (!currentReport.test(form)) return { items: [], unread: false };
  const codes = new Set(raw.slice(0, 4096).trim().split(/\s*[,;]\s*|\s+/).filter(Boolean));
  const items = [...codes].filter(code => itemCode.safeParse(code).success).sort();
  return { items, unread: !codes.size || raw.length > 512 || items.length !== codes.size };
}

// A routing hint only. Keep all items when several categories apply.
function classify(form: string, items: string[]) {
  if (dealForms.has(baseForm(form)) || items.includes("2.01") || items.includes("5.01")) return "transaction";
  if (items.some(code => ["2.03", "2.04", "3.02", "3.03"].includes(code))) return "financing";
  if (items.includes("2.02")) return "results";
  return "other";
}

const fields = { cik: issuer, accession: accessionId, filed: date, accepted: z.iso.datetime({ precision: 3 }) };
function ended({ period, filed, accepted }: { period: string; filed: string; accepted: string }) {
  const time = Date.parse(accepted);
  return !!period && period <= filed && Number.isFinite(time) && period <= eastern.format(time);
}
export const PeriodicEntry = z.strictObject({
  ...fields, form: z.string().regex(periodic), period: date,
}).refine(ended);
export const EventEntry = z.strictObject({
  ...fields, form: z.string().refine(form => baseForm(form) === "OTHER" || eventForms.has(baseForm(form))),
  period: z.union([date, z.literal("")]),
  classification: z.enum(["transaction", "results", "financing", "other"]),
  items: z.array(itemCode).max(64).refine(items => items.every((code, i) => !i || code > items[i - 1])),
  /** Set only on a current report whose item list could not be read in full (normalizedItems): it withholds. */
  unreadItems: z.literal(true).optional(),
  /** A Schedule 13D or 13G's party to this issuer, from the SEC's listing (holderRole). */
  holder: z.enum(["subject", "filer"]).optional(),
}).refine(row => (!/^(20|40)-F(\/A)?$/.test(row.form) || ended(row)) &&
  (!row.items.length || currentReport.test(row.form)) && (!row.unreadItems || currentReport.test(row.form)) &&
  (!row.holder || holderForm.test(row.form)) &&
  row.classification === classify(row.form, row.items));
export type PeriodicTarget = z.infer<typeof PeriodicEntry>;
export type EventTarget = z.infer<typeof EventEntry>;
type FilingQueue = { catchUp?: PeriodicTarget[]; periodic: PeriodicTarget[]; events: EventTarget[]; deferred: string[] };

/** Read-only triage of a single SEC submissions page. No disposition, evidence of
 * retrieval time or authority to publish is inferred from an issuer's activity. */
export function inspectFilingQueue(input: unknown, cik: string, previousSession: string, session: string, mappedThrough?: string): FilingQueue {
  if (mappedThrough !== undefined) date.parse(mappedThrough);
  const start = Date.parse(closeInstant(previousSession));
  const end = Date.parse(closeInstant(session));
  if (start >= end) throw Error("Invalid SEC filing window");
  const parsed = submissions.safeParse(input);
  if (!parsed.success || parsed.data.cik !== cik) throw Error("Invalid SEC submissions or issuer");
  const { recent, files } = parsed.data.filings;
  const ids = recent.accessionNumber;
  if (Object.values(recent).some(values => values.length !== ids.length) ||
      recent.cik?.some(id => id !== cik) || new Set(ids).size !== ids.length) {
    throw Error("Inconsistent SEC filing columns or duplicate accession");
  }

  const changes: FilingQueue = { periodic: [], events: [], deferred: [] };
  let covered = false;
  let earliest = recent.filingDate[0];
  for (const [i, accession] of ids.entries()) {
    const filed = recent.filingDate[i];
    if (filed < earliest) earliest = filed;
    const time = recent.acceptanceDateTime[i];
    // Legacy rows may lack an acceptance time. A filing date *on* the prior
    // session cannot establish which side of that close a filing belongs to.
    if (filed < previousSession && (time === "" || time === null)) {
      covered = true;
      continue;
    }
    // Date.parse truncates sub-millisecond timestamps, potentially moving a late filing into the close.
    if (typeof time !== "string" || !timestamp.safeParse(time).success || /\.\d{3}\d*[1-9]/.test(time)) {
      throw Error("Invalid SEC acceptance time");
    }
    const accepted = Date.parse(time);
    if (!Number.isFinite(accepted)) throw Error("Invalid SEC acceptance time");
    if (accepted <= start && filed <= previousSession) {
      covered = true;
      // Keep old originals separate. They can require a catch-up even when
      // the previous close already knew about the filing via Submissions.
      const form = recent.form[i], period = recent.reportDate[i];
      if (mappedThrough && (form === "10-Q" || form === "10-K") &&
          typeof period === "string" && period > mappedThrough) {
        (changes.catchUp ??= []).push(PeriodicEntry.parse({
          cik, accession, filed, form, period, accepted: new Date(accepted).toISOString(),
        }));
      }
      continue;
    }

    const form = recent.form[i];
    const period = recent.reportDate[i];
    const description = recent.primaryDocDescription ? recent.primaryDocDescription[i] : "";
    const rawItems = recent.items ? recent.items[i] : "";
    if (typeof form !== "string" || !/^[A-Z0-9][A-Z0-9 ./()-]{0,63}$/.test(form) || form !== form.trim() ||
        typeof description !== "string" || typeof rawItems !== "string") {
      throw Error("Invalid SEC filing metadata");
    }
    if (typeof period !== "string" || (period && !date.safeParse(period).success)) throw Error("Invalid SEC report period");
    if (routine(form, description)) continue;
    // Both XBRL flags must be present and negative: missing metadata keeps the filing queued.
    if (nonStatement.test(form) && !archived.has(accession) && !transaction.test(description) &&
        !corporateAction.test(description) && untagged(recent.isXBRL?.[i]) && untagged(recent.isInlineXBRL?.[i])) continue;
    const entry = { cik, accession, filed, period, accepted: new Date(accepted).toISOString() };
    const deferred = accepted > end || filed > session;
    // Validate deferred records too. Proxies can have future meeting dates,
    // but fiscal periods must have ended by filing and acceptance.
    if (periodic.test(form)) {
      const target = PeriodicEntry.safeParse({ ...entry, form });
      if (!target.success) throw Error("Invalid SEC report period");
      if (!deferred) changes.periodic.push(target.data);
    } else {
      // An unfamiliar form keeps whether it amends something: "OTHER/A" withholds its issuer as an amendment, so every
      // surface says so ("SEC filing amendment"), like any event amendment.
      const other = form.endsWith("/A") ? "OTHER/A" : "OTHER";
      const labelled = (label: string) => {
        const { items, unread } = normalizedItems(label, rawItems);
        const holder = holderRole(label, accession, recent.fileNumber?.[i]);
        return EventEntry.safeParse({ ...entry, form: label, items, ...(unread ? { unreadItems: true } : {}),
          ...(holder ? { holder } : {}), classification: classify(label, items) });
      };
      let target = labelled(eventForms.has(baseForm(form)) ? form : other);
      const bound = archivedDigests.get(accession);
      if (bound && target.success && target.data.form !== other && !bound.has(digest(target.data))) {
        const archived = labelled(other);
        if (archived.success && bound.has(digest(archived.data))) target = archived;
      }
      if (!target.success) throw Error("Invalid SEC event metadata");
      if (!deferred) changes.events.push(target.data);
    }
    if (deferred) changes.deferred.push(accession);
  }

  // No paging here. An omitted page ending even on the prior session could
  // contain an after-close event. Only an explicit [] certifies no older pages.
  if (!covered && files?.length !== 0) throw Error("Incomplete SEC filing history");
  const pages = new Set<string>();
  for (const file of (files ?? []).sort((a, b) => b.filingTo.localeCompare(a.filingTo))) {
    if (pages.has(file.name) || !file.name.startsWith("CIK" + cik + "-") ||
        file.filingFrom > file.filingTo || file.filingTo >= previousSession || file.filingTo > earliest) {
      throw Error("Inconsistent SEC filing history");
    }
    pages.add(file.name);
    earliest = file.filingFrom;
  }
  const byAccession = (a: PeriodicTarget, b: PeriodicTarget) => a.accession.localeCompare(b.accession);
  return { ...changes, periodic: changes.periodic.sort(byAccession), events: changes.events.sort(byAccession), deferred: changes.deferred.sort() };
}

export function inspectSubmissions(input: unknown, cik: string, previousSession: string, session: string) {
  const { periodic, events, deferred } = inspectFilingQueue(input, cik, previousSession, session);
  return { periodic: periodic.map(r => r.accession), events: events.map(r => r.accession), deferred };
}
