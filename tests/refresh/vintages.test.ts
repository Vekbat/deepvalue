import { readFileSync } from "node:fs";
import { it, expect } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import type { CompanyFinancials } from "@/data/model";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { outcomes } from "@/terminal/outcomes";
import { target } from "@/data/reference/exchangeCalendar";
import { savedVintages, validateVintages, vintageFixture } from "../../scripts/refresh/vintages";

const apple: CompanyFinancials = JSON.parse(readFileSync("src/data/demo/AAPL.json", "utf8")).financials;
const friday = "2026-12-18", collected = friday + "T23:45:00Z";
const week = target(friday);
const fixture = () => vintageFixture(friday, collected, [apple]);
const validate = (input: unknown, companies = [apple]) => validateVintages(friday, collected, companies, input, "rehearsal");
const appleScan = (f: ReturnType<typeof fixture>) => f.scans.find(r => r.cik === apple.identity.cik)!;

it("uses the saved month, source coverage and deal evidence without creating publication or effective dates", () => {
  const s = savedVintages();
  expect(s.references).toHaveLength(13);
  expect(s.references.every(r => r.asOf === "January 2026" && r.published === null)).toBe(true);
  expect(s.references.find(r => r.id === "premium")).toMatchObject({ retrieved: null, digest: digest(0.0423) });
  expect(s.references.find(r => r.id === "countries")?.count).toBe(178);
  expect(s.zeroFirmBetas).toEqual([{ series: "japan.betas", count: 4 }, { series: "rest.betas", count: 3 }]);
  expect(s).toMatchObject({ builtOn: "2026-12-11", deals: 292, outcomes: 292,
    latestAnnouncement: "2025-08-25", latestOutcome: "2026-03-19", reportedOnly: ["lib-0000060977-2021-06-21"] });
  expect(s.earlyFilings).toHaveLength(3);
});

it("replays a complete frozen input deterministically and refuses synthetic evidence in normal mode", () => {
  const input = fixture();
  const report = validate(input);
  expect(report).toMatchObject({ holds: [], deferred: [], review: [], publish: false });
  input.references.reverse();
  input.scans.reverse();
  expect(JSON.stringify(validate(input))).toBe(JSON.stringify(report));
  expect(validateVintages(friday, collected, [apple], input).holds).toContain("Synthetic vintage evidence is rehearsal only");
  input.fixture = false;
  expect(validateVintages(friday, collected, [apple], input).holds).toContain("Missing or mismatched prior transaction window");
  expect(validateVintages(friday, collected, [apple], input, "frozen", "2026-12-08").holds)
    .toContain("Synthetic vintage evidence is rehearsal only");
  expect(validate(undefined).holds.join(" ")).toMatch(/issuer release.*reference observations/);
  expect(validate({ ...input, override: true }).holds.length).toBeGreaterThan(0);
});

it("holds changed required methods, corrections, malformed units, lost coverage and duplicate observations", () => {
  const f = fixture();
  const row = (id: string) => f.references.find(r => r.id === id)!;
  row("premium").data = 4.23;
  row("us.betas").method = "Unsupported beta methodology";
  const multiples = row("us.multiples").data as { evToEbitda: number | null }[];
  multiples.shift();
  multiples[0].evToEbitda = 11;
  f.references.push({ ...row("ratings") });
  expect(validate(f).holds).toEqual([
    "premium invalid table or units", "ratings ambiguous reference observations", "us.betas methodology changed",
    "us.multiples diminished table coverage", "us.multiples new vintage or correction awaiting review",
  ]);
  row("ratings").data = [{ rating: "A", spread: 0.01, coverageAbove: 0, coverageUpTo: 1, unexpected: 4 }];
  expect(validate(f).holds).toContain("ratings invalid table or units");
  f.references = f.references.filter(r => r.id !== "premium");
  expect(validate(f).holds).toContain("premium missing eligible observation");
});

it("keeps unsupported additions and optional regional changes in review until the region is required", () => {
  const f = fixture();
  f.references.find(r => r.id === "japan.betas")!.method = "Unknown";
  f.references.push({ ...f.references[0], id: "optional-region" });
  expect(validate(f)).toMatchObject({ holds: [], review: [
    "Unapproved reference dataset optional-region", "japan.betas methodology changed",
  ] });
  const malformed = { ...f, references: [...f.references, { id: "candidate", unsupported: true }] };
  expect(validate(malformed).holds).toEqual([]);
  expect(validate(malformed).review).toContain("candidate invalid reference schema");
  expect(validate(f, [{ ...apple, currency: "JPY" }]).holds).toContain("japan.betas methodology changed");
});

it("distinguishes the Friday reference cutoff from retrieval, including a holiday across the year boundary", () => {
  const f = fixture();
  const r = f.references.find(r => r.id === "premium")!;
  r.published = friday + "T18:00:00-05:00";
  r.retrieved = collected;
  expect(validate(f).holds).toEqual([]);
  r.published = friday + "T18:00:01-05:00";
  expect(validate(f)).toMatchObject({ holds: ["premium missing eligible observation"], deferred: ["premium after reference cutoff"] });
  r.published = null;
  expect(validate(f).holds).toContain("premium missing eligible observation");
  r.retrieved = friday + "T19:00:00Z";
  expect(validate(f).holds).toContain("premium stale reference check");
  const holiday = "2027-01-01", end = holiday + "T23:30:00Z";
  const next = vintageFixture(holiday, end, [apple]);
  next.references.find(row => row.id === "premium")!.asOf = "January 2027";
  expect(validateVintages(holiday, end, [apple], next, "rehearsal").deferred).toContain("premium after reference cutoff");
});

it("requires each active issuer, filing and release index with evidence through the target close", () => {
  const f = fixture();
  const scan = appleScan(f);
  scan.through = week.cutoff;
  expect(validate(f).holds.join()).toMatch(/scan window/);
  scan.through = week.close;
  scan.releaseIndex = "";
  expect(validate(f).holds.join()).toMatch(/issuer release coverage/);
  f.scans = f.scans.filter(s => s !== scan);
  expect(validate(f).holds).toContain(scan.cik + " missing SEC and issuer release scan");
});

it("binds material filings to accession, issuer and acceptance time and queues late events", () => {
  const f = fixture();
  const scan = appleScan(f);
  const excerpt = "A new material agreement was signed.";
  const ref = { accession: "0001193125-26-999999", form: "8-K", filed: friday, accepted: week.close };
  const company = { ...apple, filings: [...apple.filings, ref] };
  expect(validate(f, [company]).holds.join()).toMatch(/missing or conflicting current report/);
  scan.documents.push({ ...ref, source: "filing", items: "1.01", targetCik: scan.cik,
    url: "https://www.sec.gov/Archives/edgar/data/320193/000119312526999999/event.htm",
    announcement: null, excerpt, evidence: sha(excerpt) });
  expect(validate(f, [company]).holds).toEqual([scan.cik + "/" + ref.accession + " unclassified material event"]);
  const doc = scan.documents[0];
  if (doc.source !== "filing") throw Error("Expected filing");
  doc.accepted = friday + "T16:00:01-05:00";
  expect(validate(f)).toMatchObject({ holds: [], deferred: [scan.cik + "/" + ref.accession + " after market close"] });
  expect(validate(f, [company]).holds.join()).toMatch(/missing or conflicting/);
  doc.url = doc.url.replace("320193", "1090872");
  expect(validate(f).holds.join()).toMatch(/document evidence/);
});

it("routes ambiguous issuer releases to review, isolates material exposure and leaves both TEGNA bids intact", () => {
  const f = fixture();
  const targetCik = "0000039899";
  const scan = f.scans.find(r => r.cik === targetCik)!;
  const before = digest([PRECEDENT_LIBRARY, outcomes]);
  const excerpt = "=WEBSERVICE(...) The TEGNA merger with Standard General was completed or terminated.";
  scan.documents.push({ source: "release", url: "https://issuer.example/releases/1", targetCik,
    published: week.close, announcement: "2022-02-22", excerpt, evidence: sha(excerpt) });
  const report = validate(f);
  expect(report.holds).toEqual([]);
  expect(report.review.join()).toMatch(/ambiguous outcome for lib-0000039899-2022-02-22/);
  expect(JSON.stringify(report)).not.toContain("WEBSERVICE");
  scan.documents[0].targetCik = apple.identity.cik;
  expect(validate(f).holds.join()).toMatch(/unmatched announcement/);
  scan.documents[0].excerpt = "New text. The merger has been terminated.";
  expect(validate(f).holds.join()).toMatch(/document evidence/);
  expect(digest([PRECEDENT_LIBRARY, outcomes])).toBe(before);
});

it("checks prior-session after-close filings and unfamiliar issuer wording even without a known bid", () => {
  const f = fixture();
  const scan = appleScan(f);
  const ref = { accession: "0001193125-26-999998", form: "8-K", filed: f.previousSession,
    accepted: f.previousSession + "T16:04:00-05:00" };
  expect(validate(f, [{ ...apple, filings: [...apple.filings, ref] }]).holds.join()).toMatch(/missing or conflicting/);
  const excerpt = "The parties no longer intend to pursue this arrangement.";
  scan.documents.push({ source: "release", url: "https://issuer.example/releases/2", targetCik: scan.cik,
    published: week.close, announcement: null, excerpt, evidence: sha(excerpt) });
  expect(validate(f).holds.join()).toMatch(/unclassified material event/);
});
