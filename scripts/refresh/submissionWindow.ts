import { z } from "zod";
import { periodic } from "../../src/data/providers/edgar/eligibility";
import { closeInstant, ZONE } from "../../src/data/reference/exchangeCalendar";

const eastern = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE });
const date = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });
const column = z.array(z.unknown());
const submissions = z.object({
  cik: z.string().regex(/^\d{10}$/),
  filings: z.object({
    recent: z.object({
      accessionNumber: z.array(z.string().regex(/^\d{10}-\d{2}-\d{6}$/)).min(1).max(100_000),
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
const prospectus = /^(424B2|FWP|S-8)(\/A)?$/;
const transaction = /merger|acquisition|spin[ -]?off|tender offer|exchange offer|proxy|vote|equity offering|common stock/i;

// Unknown forms stay in the review queue. A 424B3 can be a merger prospectus,
// so suppress only clearly labeled pricing supplements within that family.
function routine(form: string, description: string) {
  if (ownership.test(form)) return true;
  if (transaction.test(description)) return false;
  return prospectus.test(form) || (form === "424B3" && /pricing supplement/i.test(description));
}

type Changes = { periodic: string[]; events: string[]; deferred: string[] };

/** Read-only triage of a single SEC submissions page. No disposition, evidence of
 * retrieval time or authority to publish is inferred from an issuer's activity. */
export function inspectSubmissions(input: unknown, cik: string, previousSession: string, session: string): Changes {
  const start = Date.parse(closeInstant(previousSession));
  const end = Date.parse(closeInstant(session));
  if (start >= end) throw Error("Invalid SEC filing window");
  const parsed = submissions.safeParse(input);
  if (!parsed.success || parsed.data.cik !== cik || !Number(cik)) throw Error("Invalid SEC submissions or issuer");
  const { recent, files } = parsed.data.filings;
  const ids = recent.accessionNumber;
  if (Object.values(recent).some(values => values.length !== ids.length) ||
      recent.cik?.some(id => id !== cik) || new Set(ids).size !== ids.length) {
    throw Error("Inconsistent SEC filing columns or duplicate accession");
  }

  const changes: Changes = { periodic: [], events: [], deferred: [] };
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
      continue;
    }

    const form = recent.form[i];
    const period = recent.reportDate[i];
    const description = recent.primaryDocDescription ? recent.primaryDocDescription[i] : "";
    if (typeof form !== "string" || !/^[A-Z0-9][A-Z0-9 ./()-]{0,63}$/.test(form) || form !== form.trim() ||
        typeof description !== "string" || (recent.items && typeof recent.items[i] !== "string")) {
      throw Error("Invalid SEC filing metadata");
    }
    const domestic = periodic.test(form);
    const fiscal = domestic || /^(20|40)-F(\/A)?$/.test(form);
    // Proxies can report a future meeting date. A fiscal period must have ended.
    if (typeof period !== "string" || (period && !date.safeParse(period).success) ||
        (fiscal && (!period || period > filed || period > eastern.format(accepted)))) {
      throw Error("Invalid SEC report period");
    }
    if (routine(form, description)) continue;
    if (accepted > end || filed > session) changes.deferred.push(accession);
    else if (domestic) changes.periodic.push(accession);
    else changes.events.push(accession);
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
  return { periodic: changes.periodic.sort(), events: changes.events.sort(), deferred: changes.deferred.sort() };
}
