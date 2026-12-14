// Discovery only. No part of a provider response is written into the reference
// tables, an announced deal, its outcome, or the model's LBO rate assumptions.
import { strict as assert } from "node:assert";
import { z } from "zod";
import { digest, sha } from "../../src/data/contentDigest";
import type { CompanyFinancials } from "../../src/data/model";
import { PRECEDENT_LIBRARY } from "../../src/data/precedents/library";
import { outcomes } from "../../src/terminal/outcomes";
import { EQUITY_RISK_PREMIUM as premium, regionForCurrency } from "../../src/data/reference";
import betas from "../../src/data/reference/damodaran-betas.json";
import countries from "../../src/data/reference/damodaran-country-risk.json";
import multiples from "../../src/data/reference/damodaran-ev-ebitda.json";
import ratings from "../../src/data/reference/damodaran-ratings.json";
import regional from "../../src/data/reference/damodaran-regional.json";
import { closeInstant, target, ZONE } from "../../src/data/reference/exchangeCalendar";

// These pin the last supported inputs independently of the next provider read.
// A reviewed change to those inputs requires a corresponding code review.
const referencePin = "eece2995a1df6f6f88b92a869050ac09f7c87f84b5ec6e7e3d51a68685b9c25c";
const libraryPin = "20d91e9ec2b7df29206b3e135f5bff41f33fd54ce5d72eb15c59277e3473b48f";
const time = z.iso.datetime({ offset: true });
const date = z.iso.date();
const cik = z.string().regex(/^\d{10}$/).refine(v => Number(v) > 0);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const label = z.string().min(1).max(180).refine(x => x.trim() === x && !/[\r\n]/.test(x));
const fraction = z.number().min(0).max(1);
const industry = { industry: label, firms: z.int().min(0).max(1e6) };
const betaRow = z.strictObject({
  ...industry, beta: z.number().min(-10).max(10), debtToEquity: z.number().min(0).max(100),
  effectiveTaxRate: fraction, unleveredBeta: z.number().min(-20).max(20),
  cashToFirmValue: z.number().min(0).max(2), unleveredBetaCashCorrected: z.number().min(-100).max(100),
});
const multipleRow = z.strictObject({ ...industry, evToEbitda: z.number().positive().max(1e4).nullable() });
const countryRow = z.strictObject({
  country: label, rating: label, defaultSpread: fraction, countryRiskPremium: fraction, equityRiskPremium: fraction,
});
const grade = z.strictObject({ coverageAbove: z.number(), coverageUpTo: z.number(), rating: label, spread: fraction });
const tables = {
  premium: z.number().positive().max(0.5),
  countries: z.array(countryRow).min(1).max(400),
  ratings: z.array(grade).min(1).max(100),
  betas: z.array(betaRow).min(1).max(500),
  multiples: z.array(multipleRow).min(1).max(500),
};
type Kind = keyof typeof tables;
type Saved = {
  id: string; kind: Kind; url: string; source: string; method: string; asOf: string; retrieved: string | null; data: unknown;
};
function savedTables(): Saved[] {
  const rows: Saved[] = [
    { id: "premium", kind: "premium", url: premium.url, source: premium.source, method: "implied US ERP, decimal",
      asOf: premium.asOf, retrieved: null, data: premium.value },
    { id: "countries", kind: "countries", url: countries.url, source: countries.source, method: "mature-market ERP plus country premium, decimal",
      asOf: countries.dataAsOf, retrieved: countries.retrieved, data: countries.countries },
    { id: "ratings", kind: "ratings", url: ratings.url, source: ratings.source, method: "large non-financial firms, EBIT / interest, decimal spread",
      asOf: ratings.dataAsOf, retrieved: ratings.retrieved, data: ratings.grades },
  ];
  for (const [region, pair] of Object.entries({ us: { betas, multiples }, ...regional.regions })) {
    for (const kind of ["betas", "multiples"] as const) {
      const table = pair[kind];
      rows.push({ id: region + "." + kind, kind, url: table.url, source: table.source,
        method: kind === "betas" ? "industry levered, unlevered and cash-corrected betas" : "industry EV / EBITDA, positive EBITDA firms",
        asOf: table.dataAsOf, retrieved: "retrieved" in table ? table.retrieved : regional.retrieved, data: table.industries });
    }
  }
  return rows;
}

// Keep the publisher's month precision. Never supply a fictional day of release.
function month(value: string) {
  const [name, year] = value.split(" ");
  const n = "January February March April May June July August September October November December".split(" ").indexOf(name) + 1;
  assert(n && /^\d{4}$/.test(year) && value === name + " " + year, "Invalid publisher period");
  return year + "-" + String(n).padStart(2, "0");
}
const eastern = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, dateStyle: "short" });
function validTable(kind: Kind, data: unknown) {
  const result = tables[kind].safeParse(data);
  if (!result.success) return false;
  const rows = result.data;
  if (typeof rows === "number") return true;
  const keys = rows.map(r => "industry" in r ? r.industry : "country" in r ? r.country : r.rating);
  if (new Set(keys).size !== keys.length) return false;
  if (kind === "ratings") {
    // Published upper endpoints are rounded down by up to 0.00001 turns.
    const grades = rows as z.infer<typeof tables.ratings>;
    return grades.every((g, i) => {
      const prior = grades[i - 1];
      return g.coverageAbove < g.coverageUpTo && (!prior || (g.spread <= prior.spread &&
        g.coverageAbove >= prior.coverageUpTo && g.coverageAbove - prior.coverageUpTo <= 0.000010001));
    });
  }
  if (kind === "countries") {
    // The implied mature-market premium should agree across rows to one basis point.
    const c = rows as z.infer<typeof tables.countries>;
    const base = c[0].equityRiskPremium - c[0].countryRiskPremium;
    return base > 0 && c.every(r => Math.abs(r.equityRiskPremium - r.countryRiskPremium - base) <= 0.000100001);
  }
  return rows.some(r => "industry" in r && r.industry === "Total Market (without financials)" && r.firms > 0 &&
    ("evToEbitda" in r ? r.evToEbitda != null : r.unleveredBeta > 0));
}

export function savedVintages() {
  assert.equal(digest([premium, betas, countries, multiples, ratings, regional]), referencePin, "Review changed reference inputs");
  assert.equal(digest([PRECEDENT_LIBRARY, outcomes]), libraryPin, "Review changed announcements, method or outcomes");
  const saved = savedTables();
  const references = saved.map(({ data, ...meta }) => {
    assert(validTable(meta.kind, data), meta.id + " invalid saved table");
    if (meta.retrieved) assert(month(meta.asOf) <= date.parse(meta.retrieved).slice(0, 7));
    return { ...meta, published: null, count: Array.isArray(data) ? data.length : 1, digest: digest(data) };
  });
  const { deals, builtOn } = PRECEDENT_LIBRARY;
  const reportedOnly: string[] = [], earlyFilings: string[] = [];
  for (const d of deals) {
    const event = outcomes[d.id];
    assert(d.id === "lib-" + cik.parse(d.cik) + "-" + date.parse(d.announced) &&
      event && date.parse(event.date) >= d.announced && event.date <= builtOn && date.parse(d.filedOn) <= builtOn);
    if (event.reported) reportedOnly.push(d.id);
    if (d.filedOn < d.announced) earlyFilings.push(d.id);
  }
  return { references, referencePin, libraryPin, builtOn, deals: deals.length, outcomes: Object.keys(outcomes).length,
    latestAnnouncement: deals.map(d => d.announced).sort().at(-1), latestOutcome: deals.map(d => outcomes[d.id]!.date).sort().at(-1),
    reportedOnly, earlyFilings,
    zeroFirmBetas: saved.filter(r => r.kind === "betas").map(r => ({
      series: r.id, count: (r.data as typeof betas.industries).filter(b => !b.firms).length,
    })).filter(r => r.count),
  };
}

const seriesId = z.string().regex(/^[a-z][a-z.-]{0,50}$/);
const reference = z.strictObject({
  id: seriesId, url: z.url({ protocol: /^https$/ }).max(500), source: label, method: label,
  asOf: label, published: time.nullable(), retrieved: time, evidence: hash, data: z.unknown(),
});
const common = {
  url: z.url({ protocol: /^https$/ }).max(1000), targetCik: cik, announcement: date.nullable(),
  excerpt: z.string().trim().min(10).max(8000), evidence: hash,
};
const document = z.discriminatedUnion("source", [
  z.strictObject({ ...common, source: z.literal("filing"), accession: z.string().regex(/^\d{10}-\d{2}-\d{6}$/),
    form: label, items: z.string().max(512), filed: date, accepted: time }),
  z.strictObject({ ...common, source: z.literal("release"), published: time }),
]);
const scan = z.strictObject({
  cik, through: time, retrieved: time, filingIndex: hash, releaseIndex: hash, documents: z.array(document).max(200),
});
const batch = z.strictObject({
  schema: z.literal(1), fixture: z.boolean(), previousSession: date,
  references: z.array(z.unknown()).max(100), scans: z.array(scan).max(3000),
});
type Batch = Omit<z.infer<typeof batch>, "references"> & { references: z.infer<typeof reference>[] };
type Company = Pick<CompanyFinancials, "identity" | "currency" | "filings">;
function scope(companies: readonly Company[]) {
  const active = new Set<string>();
  const regions = new Set(["us"]);
  for (const company of companies) {
    active.add(cik.parse(company.identity.cik));
    for (const filing of company.filings) if (filing.cik) active.add(cik.parse(filing.cik));
    regions.add(regionForCurrency(company.currency));
  }
  const required = new Set(["premium", "ratings", ...[...regions].flatMap(r => [r + ".betas", r + ".multiples"])]);
  if (companies.some(c => c.currency !== "USD")) required.add("countries");
  const all = [...new Set([...active, ...PRECEDENT_LIBRARY.deals.map(d => d.cik)])].sort();
  return { active, required, all };
}

// Deliberately synthetic. A current scan cannot be inferred from a historical
// filing list. No publication time is imputed for the stored monthly tables.
export function vintageFixture(friday: string, collected: string, companies: readonly Company[]): Batch {
  const { close, cutoff } = target(friday);
  return { schema: 1, fixture: true, previousSession: "2026-12-08",
    references: savedTables().map(r => ({ id: r.id, url: r.url, source: r.source, method: r.method, asOf: r.asOf,
      data: structuredClone(r.data), published: null, retrieved: cutoff, evidence: digest(["fixture", r]) })),
    scans: scope(companies).all.map(cik => ({ cik, through: close, retrieved: collected,
      filingIndex: digest(["fixture", cik, close, "SEC"]), releaseIndex: digest(["fixture", cik, close, "IR"]), documents: [] })),
  };
}

const currentReport = /^(?:8-K(?:12B|12G3|15D5)?|6-K|S-4|SC TO[^/]*|DEFM14A|PREM14A|25(?:-NSE)?)(?:\/A)?$/;
const signals = /\b(?:merg(?:er|ed|ing)|acqui(?:sition|red?|ring)|takeover|buyout|tender offer|change (?:of|in) control|definitive agreement|divestiture|spin[- ]?off)\b/i;
// Keywords can nominate an excerpt for a human reader. They never prove
// completion, termination, the effective date or the price paid.
function candidate(doc: z.infer<typeof document>) {
  const text = doc.excerpt;
  const terminal = /\b(?:terminat(?:e[ds]?|ion)|abandon(?:ed|ment))\b/i.test(text);
  const closed = /\b(?:completed|closed|consummated|became effective)\b/i.test(text);
  if (terminal && closed) return "ambiguous outcome";
  if (terminal) return "possible termination";
  if (closed) return "possible completion";
  if (signals.test(text)) return "possible announcement or amendment";
  return "unclassified material event";
}

export function validateVintages(friday: string, collected: string, companies: readonly Company[],
  input: unknown, mode: "rehearsal" | "frozen" = "frozen", priorSession?: string) {
  const week = target(friday);
  const end = Date.parse(time.parse(collected)), close = Date.parse(week.close), cutoff = Date.parse(week.cutoff);
  const saved = savedVintages();
  const { required, active, all } = scope(companies);
  const holds: string[] = [], review: string[] = [], deferred: string[] = [];
  const evidence: Record<string, string> = {};
  const publicationUnconfirmed: string[] = [];
  function report() {
    return { holds: holds.sort(), review: review.sort(), deferred: deferred.sort(), publicationUnconfirmed: publicationUnconfirmed.sort(), saved,
      evidence: Object.fromEntries(Object.entries(evidence).sort(([a], [b]) => a.localeCompare(b))),
      publish: false as const };
  }
  if (saved.builtOn > week.session || saved.references.some(r => r.retrieved && r.retrieved > week.friday))
    holds.push("Saved reference or deal record is newer than the requested snapshot");
  if (!active.size) holds.push("Missing issuer scope");
  if (end < cutoff) holds.push("Incomplete Friday collection window");
  const parsed = batch.safeParse(input);
  if (!parsed.success) {
    holds.push("Missing or invalid reference observations: " + saved.references.map(r => r.id).join(", "),
      "Missing or invalid filing and issuer release coverage for " + all.length + " issuers");
    return report();
  }
  const { fixture, previousSession, references, scans } = parsed.data;
  const synthetic = fixture || scans.some(s => s.filingIndex === digest(["fixture", s.cik, week.close, "SEC"]) ||
    s.releaseIndex === digest(["fixture", s.cik, week.close, "IR"]));
  if (synthetic && mode !== "rehearsal") holds.push("Synthetic vintage evidence is rehearsal only");
  if (previousSession >= week.session || previousSession !== (priorSession ?? (mode === "rehearsal" ? "2026-12-08" : null)))
    holds.push("Missing or mismatched prior transaction window");
  const previousClose = Date.parse(closeInstant(previousSession));
  const known = new Map(saved.references.map(r => [r.id, r]));
  const observed = new Set<string>();
  // Validate rows independently. An identifiable, unsupported proposal cannot
  // invalidate a complete set of required controls.
  for (const raw of references) {
    const row = reference.safeParse(raw);
    if (!row.success) {
      const key = z.object({ id: seriesId }).safeParse(raw);
      const id = key.success ? key.data.id : null;
      (!id || required.has(id) ? holds : review).push((id ?? "Unknown") + " invalid reference schema");
      continue;
    }
    const r = row.data;
    const baseline = known.get(r.id);
    if (!baseline) {
      review.push("Unapproved reference dataset " + r.id);
      continue;
    }
    const issues = required.has(r.id) ? holds : review;
    const published = Date.parse(r.published ?? r.retrieved), retrieved = Date.parse(r.retrieved);
    let asOf: string;
    try { asOf = month(r.asOf); } catch { issues.push(r.id + " invalid vintage"); continue; }
    if (r.source !== baseline.source || r.url !== baseline.url || published > retrieved || retrieved > end ||
        asOf > eastern.format(published).slice(0, 7)) {
      issues.push(r.id + " invalid publisher or chronology");
      continue;
    }
    if (published > cutoff || asOf > week.session.slice(0, 7)) {
      deferred.push(r.id + " after reference cutoff");
      continue;
    }
    if (observed.has(r.id)) {
      issues.push(r.id + " ambiguous reference observations");
      continue;
    }
    observed.add(r.id);
    if (!r.published) publicationUnconfirmed.push(r.id);
    if (retrieved < close || asOf < month(baseline.asOf)) issues.push(r.id + " stale reference check");
    if (r.method !== baseline.method) issues.push(r.id + " methodology changed");
    if (!validTable(baseline.kind, r.data)) {
      issues.push(r.id + " invalid table or units");
      continue;
    }
    evidence[r.id] = digest(r);
    if (Array.isArray(r.data) && r.data.length < baseline.count) issues.push(r.id + " diminished table coverage");
    if (asOf !== month(baseline.asOf) || digest(r.data) !== baseline.digest)
      issues.push(r.id + " new vintage or correction awaiting review");
  }
  for (const id of known.keys()) {
    if (!observed.has(id)) (required.has(id) ? holds : review).push(id + " missing eligible observation");
  }
  const missing = new Set(all);
  const filings = new Map<string, Extract<z.infer<typeof document>, { source: "filing" }>>();
  const seen = new Set<string>();
  for (const scan of scans) {
    if (!missing.delete(scan.cik)) holds.push(scan.cik + " duplicate or unexpected issuer scan");
    const retrieved = Date.parse(scan.retrieved);
    if (Date.parse(scan.through) !== close || retrieved < close || retrieved > end)
      holds.push(scan.cik + " stale or invalid scan window");
    evidence[scan.cik] = digest({ ...scan, documents: [...scan.documents].sort((a, b) => a.url.localeCompare(b.url)) });
    for (const doc of scan.documents) {
      const filing = doc.source === "filing";
      const at = Date.parse(filing ? doc.accepted : doc.published);
      const key = scan.cik + "/" + (filing ? doc.accession : sha(doc.url));
      const source = new URL(doc.url);
      const validUrl = filing ? source.href.startsWith("https://www.sec.gov/Archives/edgar/data/" +
        Number(scan.cik) + "/" + doc.accession.replaceAll("-", "") + "/") : source.hostname !== "www.sec.gov";
      if (!validUrl || source.username || source.password || sha(doc.excerpt) !== doc.evidence ||
          at > retrieved || seen.has(key)) {
        holds.push(key + " inconsistent or duplicate document evidence");
        continue;
      }
      seen.add(key);
      if (at > close || (filing && doc.filed > week.session)) {
        deferred.push(key + " after market close");
        continue;
      }
      if (filing) filings.set(key, doc);
      if (at <= previousClose && (!filing || doc.filed <= previousSession)) continue;
      // The scan contains nominated candidates, not every issuer document.
      // An unknown candidate must not disappear just because wording changed.
      const id = doc.announcement && "lib-" + doc.targetCik + "-" + doc.announcement;
      const deal = id && PRECEDENT_LIBRARY.deals.find(d => d.id === id);
      const words = doc.excerpt.toLowerCase();
      const match = deal && deal.announced <= eastern.format(at) && words.includes(deal.target.toLowerCase()) &&
        words.includes(deal.acquirer.toLowerCase());
      const reason = doc.announcement && !match ? "unmatched announcement" : candidate(doc);
      const issues = active.has(scan.cik) || active.has(doc.targetCik) ? holds : review;
      issues.push(key + " " + reason + (match ? " for " + id : ""));
    }
  }
  for (const id of missing) (active.has(id) ? holds : review).push(id + " missing SEC and issuer release scan");
  for (const company of companies) {
    for (const ref of company.filings) {
      if (!currentReport.test(ref.form)) continue;
      const accepted = "accepted" in ref ? Date.parse(time.parse(ref.accepted)) : null;
      if (ref.filed <= previousSession && (accepted === null || accepted <= previousClose)) continue;
      const key = (ref.cik ?? company.identity.cik) + "/" + ref.accession;
      const doc = filings.get(key);
      if (!doc || doc.form !== ref.form || doc.filed !== ref.filed ||
          (accepted !== null && accepted !== Date.parse(doc.accepted))) {
        holds.push(key + " missing or conflicting current report");
      }
    }
  }
  return report();
}
