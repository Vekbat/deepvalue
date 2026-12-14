import { createHash } from "node:crypto";
import { z } from "zod";
import { closeInstant } from "../../src/data/reference/exchangeCalendar";
import baseline from "./issuer-baseline.json";
import { inspectSubmissions } from "./submissionWindow";
import { Transient } from "./sources";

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
const changedIssuer = z.strictObject({ symbol, periodic: identifiers, events: identifiers, deferred: identifiers })
  .refine(r => r.periodic.count + r.events.count + r.deferred.count > 0);
export const Activity = z.strictObject({
  schema: z.literal(1), previous: z.iso.date(), session: z.iso.date(), sampled: z.iso.datetime(),
  expected: z.literal(issuers.size), checked: z.int().min(0).max(issuers.size),
  interrupted: z.boolean(), failures: z.array(symbol).max(issuers.size),
  changes: z.array(changedIssuer).max(issuers.size), digest: z.string().regex(/^[0-9a-f]{64}$/),
}).refine(r => {
  const symbols = [...r.failures, ...r.changes.map(row => row.symbol)];
  const complete = r.checked + r.failures.length;
  return r.previous <= r.session && r.changes.length <= r.checked && new Set(symbols).size === symbols.length &&
    (r.interrupted ? complete < r.expected : complete === r.expected);
});
export type Activity = z.infer<typeof Activity>;

export function activityCounts(report: Activity) {
  const count = (kind: "periodic"|"events"|"deferred") =>
    report.changes.reduce((acc, row) => acc + row[kind].count, 0);
  return { periodic: count("periodic"), events: count("events"), deferred: count("deferred") };
}

export async function inspectActivity(previous: string, session: string, load: (cik: string) => Promise<Uint8Array>): Promise<Activity> {
  if (closeInstant(previous) >= closeInstant(session) || Date.parse(closeInstant(session)) > Date.now())
    throw Error("SEC observation window has not closed");
  const deadline = Date.now() + 30 * 60_000;
  const results = createHash("sha256").update(previous).update(session);
  const failures: string[] = [];
  const changes: Activity["changes"] = [];
  const summarize = (ids: string[]) => ({ count: ids.length, example: ids[0] ?? null });
  let checked = 0, interrupted = false;
  for (const [cik, symbols] of issuers) {
    if (Date.now() >= deadline) { interrupted = true; break; }
    try {
      const bytes = await load(cik);
      const body = JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
      const window = inspectSubmissions(body,cik,previous,session);
      const periodic = summarize(window.periodic), events = summarize(window.events), deferred = summarize(window.deferred);
      if (periodic.count || events.count || deferred.count)
        changes.push(changedIssuer.parse({symbol:symbols[0],periodic,events,deferred}));
      results.update(cik).update(createHash("sha256").update(bytes).digest());
      checked++;
    } catch (reason) {
      // A publisher rate limit or outage applies to the entire source.
      if (reason instanceof Transient) { interrupted = true; break; }
      failures.push(symbols[0]);
    }
  }
  return Activity.parse({schema:1,previous,session,sampled:new Date().toISOString(),expected:issuers.size,checked,
    interrupted,failures,changes,digest:results.digest("hex")});
}
