import { describe, expect, it } from "vitest";
import { EventEntry, inspectFilingQueue, inspectSubmissions, PeriodicEntry } from "../../scripts/refresh/submissionWindow";

const cik = "0000123456";
const id = (n: number) => "0001193125-26-" + String(n).padStart(6, "0");
const previous = "2026-12-18";
const session = "2026-12-24"; // Thursday, 1 p.m. New York close before Christmas
const row = (n: number, form = "8-K", filed = session, accepted = filed + "T16:00:00Z") => ({
  accessionNumber: id(n), filingDate: filed, acceptanceDateTime: accepted,
  form, reportDate: "2026-09-30", items: "", primaryDocDescription: "",
});
const old = row(1, "10-Q", previous, previous + "T21:00:00Z");
const page = {
  name: "CIK0000123456-submissions-001.json", filingCount: 1200,
  filingFrom: "2000-01-01", filingTo: "2016-12-31",
};
function fixture(...rows: ReturnType<typeof row>[]) {
  const keys = Object.keys(old) as (keyof typeof old)[];
  const recent: Record<string, unknown[]> = Object.fromEntries(keys.map(key => [key, rows.map(r => r[key])]));
  return { cik, filings: { recent, files: [] as (typeof page)[] } };
}
function inspect(input: unknown) {
  return inspectSubmissions(input, cik, previous, session);
}
const empty = { periodic: [], events: [], deferred: [] };

describe("read-only SEC submission window", () => {
  it("separates stale originals at the prior close from fresh, amended and deferred reports", () => {
    const input = fixture(old, row(2, "10-Q/A", previous), row(3, "10-K", session, session + "T18:00:00.001Z"));
    const result = inspectFilingQueue(input, cik, previous, session, "2026-06-30");
    expect(result).toEqual({ ...empty, deferred: [id(3)], catchUp: [
      { cik, accession: id(1), filed: previous, form: "10-Q", period: old.reportDate, accepted: previous + "T21:00:00.000Z" },
    ] });
    expect(inspectFilingQueue(input, cik, previous, session, old.reportDate)).toEqual({ ...empty, deferred: [id(3)] });
  });

  it("queues validated amendment details, normalizes acceptance to UTC and defers after close", () => {
    const input = fixture(
      row(6, "10-KT/A"),
      { ...row(5, "8-K/A"), items: " 9.01, 2.01;2.01,2.03", primaryDocDescription: "private description" },
      row(4, "8-K", session, session + "T13:00:00.001-05:00"),
      { ...row(3, "8-K", session, session + "T13:00:00-05:00"), items: "2.02,9.01" },
      row(2, "10-Q/A", previous, previous + "T16:00:00.001-05:00"), old);
    const before = structuredClone(input);
    const base = { cik, period: "2026-09-30", filed: session, accepted: session + "T16:00:00.000Z" };
    expect(inspectFilingQueue(input, cik, previous, session)).toEqual({
      periodic: [
        { ...base, accession: id(2), form: "10-Q/A", filed: previous, accepted: previous + "T21:00:00.001Z" },
        { ...base, accession: id(6), form: "10-KT/A" },
      ],
      events: [
        { ...base, accession: id(3), form: "8-K", accepted: session + "T18:00:00.000Z",
          classification: "results", items: ["2.02", "9.01"] },
        { ...base, accession: id(5), form: "8-K/A", classification: "transaction", items: ["2.01", "2.03", "9.01"] },
      ],
      deferred: [id(4)],
    });
    expect(input).toEqual(before);
    expect(inspect(input)).toEqual({ periodic: [id(2), id(6)], events: [id(3), id(5)], deferred: [id(4)] });
  });

  it("retains ambiguous filings for review without echoing descriptions, unknown labels or unsafe item text", () => {
    const input = fixture(
      { ...row(1, "S-4/A"), reportDate: "" },
      { ...row(2, "8-K12B"), items: "2.03 9.01" },
      { ...row(3, "PRIVATE LABEL"), primaryDocDescription: "private text", items: "2.01" },
      { ...row(4), items: "2.01,private text" }, { ...row(5), items: "9.99" },
      { ...row(6, "8-K/A"), items: "5" }, { ...row(7, "6-K"), items: "2.02" });
    const { events } = inspectFilingQueue(input, cik, previous, session);
    // A current report's unreadable item list keeps every code it names, a tripwire above all, and is marked unread so
    // its issuer withholds (review of bd9f9a51: "2.01,private text" lost Item 2.01). Unknown text is never echoed.
    expect(events.map(e => [e.form, e.classification, e.items, e.unreadItems ?? false])).toEqual([
      ["S-4/A", "transaction", [], false], ["8-K12B", "financing", ["2.03", "9.01"], false],
      ["OTHER", "other", [], false], ["8-K", "transaction", ["2.01"], true], ["8-K", "other", [], true],
      ["8-K/A", "other", [], true], ["6-K", "other", [], false],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/private/i);
    const missing = fixture(row(1, "8-K"));
    delete missing.filings.recent.items;
    expect(inspectFilingQueue(missing, cik, previous, session).events).toMatchObject([
      { form: "8-K", accession: id(1), classification: "other", items: [], unreadItems: true },
    ]);
    missing.filings.recent.items = [null];
    expect(() => inspectFilingQueue(missing, cik, previous, session)).toThrow();
  });

  it("rejects invalid, duplicate or tampered records at the queue and schema boundaries", () => {
    const input = fixture(row(1, "10-Q"), { ...row(2), items: "2.01" });
    const { periodic: [report], events: [event] } = inspectFilingQueue(input, cik, previous, session);
    for (const invalid of [{ cik: "0000000000" }, { accession: "invalid" }, { filed: "2026-02-30" },
      { accepted: session + "T11:00:00.000-05:00" }, { description: "private" }]) {
      expect(PeriodicEntry.safeParse({ ...report, ...invalid }).success).toBe(false);
      expect(EventEntry.safeParse({ ...event, ...invalid }).success).toBe(false);
    }
    for (const invalid of [{ period: "" }, { period: "2027-01-01" }, { form: "8-K" }]) {
      expect(PeriodicEntry.safeParse({ ...report, ...invalid }).success).toBe(false);
    }
    for (const invalid of [{ form: "10-Q" }, { form: "PRIVATE" }, { form: "20-F", period: "" },
      { classification: "approved" }, { classification: "results" }, { items: ["2.01", "2.01"] },
      { items: ["9.01", "2.01"] }, { items: ["2.01", "unsafe"] }]) {
      expect(EventEntry.safeParse({ ...event, ...invalid }).success).toBe(false);
    }
    expect(() => inspectFilingQueue(fixture(row(1), row(1, "10-K")), cik, previous, session)).toThrow();
  });

  it("uses both the filed date and precise acceptance instant at the previous and scheduled closes", () => {
    const input = fixture(old,
      row(2, "10-Q/A", previous, previous + "T16:00:00.001-05:00"),
      row(3, "8-K", session, session + "T13:00:00-05:00"),
      row(4, "10-K", session, session + "T18:00:00.001Z"),
      row(5, "6-K", "2026-12-28", session + "T17:00:00Z"),
      row(6, "10-Q", "2026-12-21", previous + "T20:59:59Z"),
      row(7, "8-K/A", "2026-12-28"));
    expect(inspect(input)).toEqual({
      periodic: [id(2), id(6)], events: [id(3)], deferred: [id(4), id(5), id(7)],
    });
    expect(inspectSubmissions(input, cik, session, "2026-12-31")).toEqual({
      periodic: [id(4)], events: [id(5), id(7)], deferred: [],
    });
  });

  it("accounts for daylight saving changes and rejects closed, equal or reversed sessions", () => {
    const input = fixture(row(1, "8-K", "2026-03-06", "2026-03-06T21:00:00Z"),
      row(2, "8-K", "2026-03-13", "2026-03-13T20:00:01Z"));
    expect(inspectSubmissions(input, cik, "2026-03-06", "2026-03-13")).toEqual({ ...empty, deferred: [id(2)] });
    for (const end of ["2026-12-25", previous, "2026-12-17"]) {
      expect(() => inspectSubmissions(input, cik, previous, end)).toThrow();
    }
  });

  it("keeps exact accessions for periodic reports and amendments, and leaves material events unreviewed", () => {
    const reports = ["10-Q", "10-K", "10-QT", "10-KT"].flatMap(f => [f, f + "/A"]);
    const events = ["8-K", "8-K/A", "8-K12B", "6-K", "6-K/A", "NT 10-Q", "NT 10-K", "25-NSE", "15-12G",
      "20-F", "40-F/A", "S-4/A", "F-4", "425", "SC TO-T", "SC 14D9", "PREM14A", "DEFM14A", "DEF 14A",
      "DEFA14A", "SCHEDULE 13D", "10-12B", "424B3", "424B5", "UNFAMILIAR"];
    const rows = [...reports, ...events].map((form, i) => row(i + 1, form));
    const input = fixture(...rows.reverse());
    const original = structuredClone(input);
    expect(inspect({ ...input, reviewedEvents: events, name: "never echo issuer metadata" })).toEqual({
      periodic: reports.map((_, i) => id(i + 1)), events: events.map((_, i) => id(reports.length + i + 1)), deferred: [],
    });
    expect(input).toEqual(original);
  });

  it("skips routine notices and pricing supplements while preserving potential transactions", () => {
    const routine = ["3", "4/A", "5", "144", "144/A", "FWP", "424B2"].map((f, i) => row(i + 1, f));
    expect(inspect(fixture(...routine,
      row(8,"S-8"), { ...row(9, "424B3"), primaryDocDescription: "PRELIMINARY PRICING SUPPLEMENT" },
      { ...row(10, "FWP"), primaryDocDescription: "Spin-off" },
      { ...row(11, "424B2"), primaryDocDescription: "Merger proxy" },
      { ...row(12, "DEF 14A"), reportDate: "2027-01-31" },
      row(13, "4", "2026-12-28")))).toEqual({ ...empty, events: [id(8), id(10), id(11), id(12)] });
  });

  it.each(["13F-HR", "11-K", "ARS"])("skips only untagged %s filings with no transaction signal", form => {
    const input = fixture(row(1, form), row(2, form + "/A"), row(3, form), row(4, form),
      { ...row(5, form), primaryDocDescription: "Merger proxy" }, row(6, "DEF 14A"), row(7, form + " OTHER"));
    input.filings.recent.isXBRL = [0, false, 1, 0, 0, 0, 0];
    input.filings.recent.isInlineXBRL = [0, false, 0, true, 0, 0, 0];
    const { events } = inspectFilingQueue(input, cik, previous, session);
    expect(events.map(e => e.accession)).toEqual([3, 4, 5, 6, 7].map(id));
    expect(events[3]).toMatchObject({ form: "DEF 14A", classification: "other" });
    expect(inspect(fixture(row(8, form))).events).toEqual([id(8)]);
  });

  it.each(["13F-HR", "11-K", "ARS", "ARS/A"])("keeps %s queued on corporate-action wording or incomplete XBRL metadata", form => {
    const wording = ["Sale of substantially all assets", "Share repurchase program", "Special dividend",
      "Debt offering", "Divestiture of segment", "Restated financial statements"];
    const input = fixture(...wording.map((text, i) => ({ ...row(i + 1, form), primaryDocDescription: text })), row(7, form));
    input.filings.recent.isXBRL = wording.map(() => 0).concat(0);
    input.filings.recent.isInlineXBRL = wording.map(() => 0).concat(0);
    expect(inspectFilingQueue(input, cik, previous, session).events.map(e => e.accession)).toEqual(wording.map((_, i) => id(i + 1)));
    // A missing inline-XBRL column is not evidence that the filing is untagged.
    const partial = fixture(row(1, form));
    partial.filings.recent.isXBRL = [0];
    expect(inspectFilingQueue(partial, cik, previous, session).events.map(e => e.accession)).toEqual([id(1)]);
  });

  it("preserves the exact reviewed set for a replay of the December archive", () => {
    const accessionNumber = "0000909832-26-000178";
    const input = fixture({ ...row(1, "ARS", "2026-12-09"), accessionNumber });
    input.filings.recent.isXBRL = [0];
    expect(inspectSubmissions(input, cik, "2026-12-08", "2026-12-11").events).toEqual([accessionNumber]);
  });

  it("checks every column and rejects cross-issuer, malformed, empty and duplicate records", () => {
    for (const input of [null, {}, fixture(), fixture(old, old), { ...fixture(old), cik: "123456" },
      { ...fixture(old), cik: Number(cik) }, { ...fixture(old), cik: "0000009999" },
      fixture({ ...old, accessionNumber: id(1) + " unsafe" })]) {
      expect(() => inspect(input)).toThrow();
    }
    for (const extra of [{ items: [] }, { core_type: ["XBRL", "XBRL"] }, { cik: ["0000009999"] },
      { filingDate: ["2026-02-30"] }, { acceptanceDateTime: null }]) {
      const input = fixture(old);
      Object.assign(input.filings.recent, extra);
      expect(() => inspect(input)).toThrow();
    }
  });

  it("requires relevant filing timestamps and fiscal periods, including for deferred changes", () => {
    for (const time of ["", "2026-12-24T13:00:00", "2026-12-24T18:00:00.0001Z", "2026-02-30T21:00:00Z"]) {
      expect(() => inspect(fixture({ ...old, acceptanceDateTime: time }))).toThrow();
    }
    for (const form of ["10-K", "10-QT/A", "20-F", "40-F/A"]) {
      for (const reportDate of ["", "2026-02-30", "2027-02-01"]) {
        expect(() => inspect(fixture({ ...row(2, form, "2026-12-28"), reportDate }))).toThrow();
      }
    }
    const beforePeriodEnd = row(2, "10-K", "2026-12-28", "2026-12-25T01:00:00Z");
    expect(() => inspect(fixture({ ...beforePeriodEnd, reportDate: "2026-12-25" }))).toThrow();
    expect(() => inspect(fixture(row(1, "")))).toThrow();
    expect(() => inspect(fixture(row(1, "10-Q ")))).toThrow();
  });

  it("allows historical gaps only outside the window and requires proof of prior coverage", () => {
    const legacy = { ...row(2, "10-Q", "2017-01-02"), acceptanceDateTime: "", reportDate: "" };
    const input = fixture(legacy, row(3));
    input.filings.files.push(page);
    expect(inspect(input)).toEqual({ ...empty, events: [id(3)] });
    expect(inspect(fixture(legacy))).toEqual(empty);
    expect(() => inspect(fixture({ ...legacy, filingDate: previous }))).toThrow();
    const truncated = fixture(row(3));
    expect(() => inspect({ cik, filings: { recent: truncated.filings.recent } })).toThrow();
    truncated.filings.files.push(page);
    expect(() => inspect(truncated)).toThrow();
    for (const files of [[page, page], [page, { ...page, name: "CIK0000123456-submissions-002.json" }],
      [{ ...page, filingTo: previous }],
      [{ ...page, filingTo: "1999-01-01" }], [{ ...page, name: "CIK0000000123-submissions-001.json" }]]) {
      expect(() => inspect({ cik, filings: { recent: input.filings.recent, files } })).toThrow();
    }
  });
});
