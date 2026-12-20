import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { z } from "zod";
import { closeInstant } from "../../src/data/reference/exchangeCalendar";
import baseline from "./issuer-baseline.json";
import { EventEntry, inspectFilingQueue, PeriodicEntry } from "./submissionWindow";
import { FactReview, periodicFacts } from "./periodicFacts";
import { Transient } from "./sources";
import { IssuerDataError } from "../../src/data/providers/types";

// One submission page per issuer, even for multiple listed share classes.
// The directory check has already validated the symbol-to-CIK relationships.
const issuers = new Map<string, string[]>();
for (const row of baseline) {
  const cik = String(row.cik_str).padStart(10, "0");
  issuers.set(cik, [...(issuers.get(cik) ?? []), row.ticker]);
}
const symbol = z.string().refine(t => baseline.some(b => b.ticker === t));
const identifiers = z.strictObject({
  count: z.int().min(0).max(100_000), example: z.string().regex(/^\d{10}-\d{2}-\d{6}$/).nullable(),
}).refine(x => (x.count === 0) === (x.example === null));
const factResult = z.union([FactReview, z.enum(["not-requested","interrupted","invalid"])]);
const periodicFiling = z.strictObject({ target: PeriodicEntry, review: factResult }).refine(({target, review}) =>
  typeof review === "string" || Object.entries(target).every(([k,v]) => review[k as keyof typeof target] === v));
const changedIssuer = z.strictObject({
  symbol, periodic: identifiers, events: identifiers, deferred: identifiers,
  reports: z.array(periodicFiling).max(2_000), queue: z.array(EventEntry).max(2_000),
}).refine(r => {
  const rows = [...r.reports.map(x => x.target), ...r.queue];
  const ids = rows.map(x => x.accession);
  return rows.length + r.deferred.count > 0 && new Set(ids).size === rows.length &&
    (!r.deferred.example || !ids.includes(r.deferred.example)) &&
    r.periodic.count === r.reports.length && (r.reports[0]?.target.accession ?? null) === r.periodic.example &&
    r.events.count === r.queue.length && (r.queue[0]?.accession ?? null) === r.events.example &&
    rows.every(x => issuers.get(x.cik)?.[0] === r.symbol);
});
export const Activity = z.strictObject({
  schema: z.literal(2), previous: z.iso.date(), session: z.iso.date(), sampled: z.iso.datetime(),
  expected: z.literal(issuers.size), checked: z.int().min(0).max(issuers.size),
  interrupted: z.boolean(), failures: z.array(symbol).max(issuers.size),
  // Issuers whose SEC identity the directory did not confirm: carried forward, their submissions not read (carried.ts).
  carried: z.array(symbol).max(issuers.size).optional(),
  // Issuers main's release left unread for their identity, read again this run from the release through which they were
  // last read (`previous`, before the window's): every filing since then is this run's (resumedWindows).
  resumed: z.array(z.strictObject({ symbol, previous: z.iso.date() })).max(issuers.size).optional(),
  changes: z.array(changedIssuer).max(issuers.size), digest: z.string().regex(/^[0-9a-f]{64}$/),
}).refine(r => {
  const symbols = [...r.failures, ...(r.carried ?? []), ...r.changes.map(row => row.symbol)];
  const complete = r.checked + r.failures.length + (r.carried?.length ?? 0);
  if (r.previous >= r.session) return false;
  const resumed = new Map((r.resumed ?? []).map(x => [x.symbol, x.previous]));
  if (resumed.size !== (r.resumed ?? []).length || [...resumed].some(([s, start]) => start >= r.previous || r.carried?.includes(s)))
    return false;
  let to;
  try { to = closeInstant(r.session); }
  catch { return false; }
  if (Date.parse(r.sampled) < Date.parse(to)) return false;
  for (const row of r.changes) {
    const start = resumed.get(row.symbol) ?? r.previous;
    let from;
    try { from = closeInstant(start); }
    catch { return false; }
    for (const filing of [...row.reports.map(x => x.target), ...row.queue]) {
      if (filing.filed > r.session || filing.accepted > to ||
          (filing.filed <= start && filing.accepted <= from)) return false;
    }
  }
  return r.changes.length <= r.checked && new Set(symbols).size === symbols.length &&
    (r.interrupted ? complete < r.expected : complete === r.expected);
});
export type Activity = z.infer<typeof Activity>;

/**
 * Whether the window accounts for every pinned issuer: each one's submissions read, or its issuer carried because the
 * directory did not confirm its identity (`carried`), with no failure and no interruption.
 */
export const windowComplete = (a: Pick<Activity, "interrupted" | "failures" | "checked" | "expected" | "carried">): boolean =>
  !a.interrupted && !a.failures.length && a.checked + (a.carried?.length ?? 0) === a.expected;

export function activityCounts(report: Activity) {
  const count = (kind: "periodic"|"events"|"deferred") =>
    report.changes.reduce((acc, row) => acc + row[kind].count, 0);
  return { periodic: count("periodic"), events: count("events"), deferred: count("deferred") };
}

export function reviewCounts(report: Activity) {
  const counts = { tied: 0, missing: 0, failed: 0, exception: 0, invalid: 0, interrupted: 0, "not-requested": 0 };
  const events = { transaction: 0, results: 0, financing: 0, other: 0 };
  const accessions = new Set<string>();
  const transactions = new Set<string>();
  for (const change of report.changes) {
    for (const e of change.queue) {
      events[e.classification]++;
      accessions.add(e.accession);
      if (e.classification === "transaction") transactions.add(e.accession);
    }
    for (const {review} of change.reports) counts[typeof review === "string" ? review : review.balance]++;
  }
  return { counts, events, distinctFilings: accessions.size, transactionFilings: transactions.size };
}

// The last mapped period, not source.latestFiledPeriod: the latter comes
// from Submissions and may already include an unmapped report (ROST Q3).
function savedPeriods() {
  const read = (path: string) => JSON.parse(readFileSync("src/data/" + path + ".json", "utf8"));
  const periods = new Map<string, string>();
  type Saved = { identity: { cik: string }; ltm: { incomeStatement: { date: string } } };
  const add = (company: Saved) =>
    periods.set(company.identity.cik, company.ltm.incomeStatement.date);
  for (const { ticker } of read("universe/manifest").entries) add(read("demo/" + ticker).financials);
  Object.values<Saved>(read("reference/outside-filings")).forEach(add);
  return periods;
}

/**
 * The periodic reports the published register's issuers are contained for because the mapping did not read them (plan
 * P4, containment.ts): by accession. Each stays behind its issuer's saved statements until a later report is read.
 */
type Register = { issuers: { checks?: { kind: string; report?: { cik: string; accession: string } }[] }[] };
/** A periodic report's identity: its issuer and accession, since co-registrants file one accession under each CIK. */
export const reportKey = (report: { cik: string; accession: string }): string => report.cik + "/" + report.accession;
export function unreadReports(register: Register =
  JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8")) as Register): ReadonlySet<string> {
  return new Set(register.issuers.flatMap(i => i.checks ?? []).flatMap(c => c.kind === "report" && c.report ? [reportKey(c.report)] : []));
}

/** A register's carries, as far as the SEC window reads them (pendingFilings.ts Carry). */
type Carrying = { issuers: { carry?: { observed?: string; reasons: { kind: string; symbol?: string }[] } }[] };
/**
 * The pinned CIKs main's release left unread for an identity carry whose identity this run confirms again (not in
 * `skip`): each with the release through which its submissions were last read (the carry's `observed`), in the window's
 * own order. The run reads each from there, so a filing made while it was unread is reviewed now: an 8-K is queued, and a
 * 10-Q or 10-K is this run's report, read or containing that issuer alone, never a gap that holds the release.
 */
export function resumedWindows(register: Carrying = JSON.parse(readFileSync("src/data/universe/pending-filings.json", "utf8")) as Carrying,
  skip: ReadonlySet<string> = new Set()): { cik: string; symbol: string; previous: string }[] {
  const from = new Map<string, string>();
  for (const { carry } of register.issuers) {
    if (!carry?.observed) continue;
    for (const reason of carry.reasons) if (reason.kind === "identity") {
      // Resolve the symbol only against the reviewed baseline, never the directory's suggested CIK.
      const pin = baseline.find(row => row.ticker === reason.symbol);
      if (!pin) throw Error("Missing reviewed identity for " + reason.symbol);
      const cik = String(pin.cik_str).padStart(10, "0");
      if (!skip.has(cik)) from.set(cik, carry.observed);
    }
  }
  return [...issuers].flatMap(([cik, symbols]) => from.has(cik) ? [{ cik, symbol: symbols[0], previous: from.get(cik)! }] : []);
}

type Reader = (cik: string) => Promise<Uint8Array>;
/**
 * `skip`: the pinned CIKs whose SEC identity the directory did not confirm this run (secProbe.ts). Their submissions are
 * not read, since they may no longer be the issuer's, and their issuers are carried forward (carried.ts), counted in
 * `carried` so that the window still accounts for every pinned issuer.
 */
export async function inspectActivity(previous: string, session: string, load: Reader, loadFacts?: Reader,
  mapped: ReadonlyMap<string, string> = savedPeriods(), unread: ReadonlySet<string> = unreadReports(),
  skip: ReadonlySet<string> = new Set(), resume: readonly { cik: string; previous: string }[] = resumedWindows(undefined, skip)): Promise<Activity> {
  if (closeInstant(previous) >= closeInstant(session) || Date.parse(closeInstant(session)) > Date.now())
    throw Error("SEC observation window has not closed");
  const deadline = Date.now() + 30 * 60_000;
  const results = createHash("sha256").update(previous).update(session);
  const failures: string[] = [];
  const carried: string[] = [];
  const resumed: { symbol: string; previous: string }[] = [];
  const starts = new Map(resume.map(r => [r.cik, r.previous]));
  const changes: Activity["changes"] = [];
  const summarize = (ids: string[]) => ({ count: ids.length, example: ids[0] ?? null });
  let checked = 0, interrupted = false;
  for (const [cik, symbols] of issuers) {
    if (skip.has(cik)) { carried.push(symbols[0]); results.update("carried:" + cik); continue; }
    if (Date.now() >= deadline) { interrupted = true; break; }
    try {
      const bytes = await load(cik);
      const body = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
      const through = mapped.get(cik);
      // An issuer read again after its identity carry: from the release through which it was last read.
      const start = starts.get(cik) ?? previous;
      const window = inspectFilingQueue(body,cik,start,session,through);
      if (start !== previous) { resumed.push({ symbol: symbols[0], previous: start }); results.update("resumed:" + cik + ":" + start); }
      // A pre-window report cannot be certified as fresh activity. Hold the
      // issuer until its missing period has been mapped and reconciled, unless
      // the published register already contains the issuer for that report.
      if (!through || window.catchUp?.some(report => !unread.has(reportKey(report)))) {
        failures.push(symbols[0]);
        continue;
      }
      const periodic = summarize(window.periodic.map(x => x.accession)), events = summarize(window.events.map(x => x.accession));
      const deferred = summarize(window.deferred);
      if (periodic.count || events.count || deferred.count)
        changes.push(changedIssuer.parse({symbol:symbols[0], periodic, events, deferred, queue:window.events,
          reports:window.periodic.map(target => ({target, review:loadFacts ? "interrupted" : "not-requested"}))}));
      results.update(cik).update(createHash("sha256").update(bytes).digest());
      checked++;
    } catch (reason) {
      // A publisher rate limit or outage applies to the entire source.
      if (reason instanceof Transient) { interrupted = true; break; }
      failures.push(symbols[0]);
    }
  }
  // Finish discovery first. One Company Facts response serves the original
  // filing and all amendments. Never substitute the latest accession.
  if (loadFacts && !interrupted) for (const { reports } of changes) {
    if (!reports.length) continue;
    if (Date.now() >= deadline) break;
    // Only a condition of the issuer's own facts is a review result: "invalid", and its issuer is contained (plan P4).
    // Anything else, an outage, a page that is not this issuer's Company Facts or an error in this code, leaves this and
    // every later review interrupted, which stops the stage to be retried (review of 7290d3c3: an HTML page served with
    // a 200 read as ROST's invalid facts, and contained ROST).
    try {
      const bytes = await loadFacts(reports[0].target.cik);
      const reviews = reports.map(item => {
        try { return periodicFacts(bytes, item.target, session); }
        catch (error) { if (error instanceof IssuerDataError) return "invalid" as const; throw error; }
      });
      reports.forEach((item, i) => { item.review = reviews[i]; });
    } catch {
      break;
    }
  }
  return Activity.parse({schema:2,previous,session,sampled:new Date().toISOString(),expected:issuers.size,checked,
    interrupted,failures,...(carried.length ? {carried} : {}),...(resumed.length ? {resumed} : {}),changes,digest:results.digest("hex")});
}
