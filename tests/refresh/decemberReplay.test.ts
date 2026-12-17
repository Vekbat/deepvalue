// End-to-end replay of the reviewed December window (Dec 8-11, 2026) from the SEC's own listings: every archived filing
// is listed as the SEC lists it (its raw form, items and dates), read by the queue (inspectFilingQueue) and reviewed
// against the archive (reviewTransactions with reviewedEvents). The archive binds each event by its digest, so a label
// the queue gives differently from Dec 11 is a "review no longer matches" site hold.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { digest } from "@/data/contentDigest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { decemberReviews, reviewedEvents } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import { inspectFilingQueue, type EventTarget, type PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";

type Row = { symbol: string; secForm?: string; event: EventTarget };
const { events } = JSON.parse(readFileSync("tests/refresh/fixtures/december-events-2026-12.json", "utf8")) as { events: Row[] };
const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };

// The three periodic reports December's reconciled releases pair with (transactionReview.ts), as the SEC lists them.
const reports: Record<string, Row[]> = {
  "0000726958": [{ symbol: "CASY", event: { cik: "0000726958", accession: "0000726958-26-000094", filed: "2026-12-08",
    accepted: "2026-12-08T21:31:19.000Z", form: "10-Q", period: "2026-10-31", classification: "other", items: [] } }],
  "0000936395": [{ symbol: "CIEN", event: { cik: "0000936395", accession: "0001628280-26-078523", filed: "2026-12-11",
    accepted: "2026-12-11T13:52:22.000Z", form: "10-K", period: "2026-10-31", classification: "other", items: [] } }],
  "0001397187": [{ symbol: "LULU", event: { cik: "0001397187", accession: "0001397187-26-000150", filed: "2026-12-08",
    accepted: "2026-12-08T21:10:31.000Z", form: "10-Q", period: "2026-11-01", classification: "other", items: [] } }],
};

/** Each issuer's submissions page for the window, its archived filings listed as the SEC lists them. */
function page(cik: string, rows: Row[]) {
  const listed = [...new Map(rows.map(row => [row.event.accession, row])).values()];
  const column = <T,>(f: (row: Row) => T) => listed.map(f);
  return { cik, filings: { files: [], recent: {
    accessionNumber: column(r => r.event.accession), filingDate: column(r => r.event.filed),
    acceptanceDateTime: column(r => r.event.accepted), reportDate: column(r => r.event.period),
    form: column(r => r.secForm ?? r.event.form), items: column(r => r.event.items.join(",")),
    primaryDocDescription: column(() => ""),
  } } };
}

function replay() {
  const byCik = Map.groupBy(events, row => row.event.cik);
  const queues = new Map<string, EventTarget[]>();
  const periodic = new Map<string, PeriodicTarget[]>();
  for (const [cik, rows] of byCik) {
    const read = inspectFilingQueue(page(cik, [...rows, ...reports[cik] ?? []]), cik, "2026-12-08", "2026-12-11");
    for (const row of rows) {
      const event = read.events.find(e => e.accession === row.event.accession);
      if (event) queues.set(row.symbol, [...queues.get(row.symbol) ?? [], event]);
    }
    if (read.periodic.length) periodic.set(rows[0].symbol, read.periodic);
  }
  const activity = Activity.parse({ schema: 2, previous: "2026-12-08", session: "2026-12-11", sampled: "2026-12-11T23:00:00.000Z",
    digest: "a".repeat(64), expected, checked: expected, interrupted: false, failures: [],
    changes: [...queues].sort(([a], [b]) => a.localeCompare(b)).map(([symbol, queue]) => {
      const filed = periodic.get(symbol) ?? [];
      return { symbol, deferred: none, reports: filed.map(target => ({ target, review: "not-requested" })),
        queue: queue.sort((a, b) => a.accession.localeCompare(b.accession)),
        periodic: { count: filed.length, example: filed[0]?.accession ?? null },
        events: { count: queue.length, example: queue[0].accession } };
    }) });
  return { queues, periodic, review: reviewTransactions(activity, [], undefined, reviewedEvents) };
}

it("replays the December window from the SEC's listings with every archived decision standing", () => {
  const { queues, periodic, review } = replay();
  // Every archived filing is queued, under the exact event its reviewed digest binds.
  expect([...queues.values()].flat()).toHaveLength(decemberReviews.length);
  const bound = new Map(decemberReviews.map(([symbol, accession, , d]) => [symbol + "/" + accession, d]));
  for (const [symbol, queue] of queues) for (const event of queue)
    expect(digest(event), symbol + "/" + event.accession).toBe(bound.get(symbol + "/" + event.accession));
  // December's three reconciled releases pair with their own periodic reports in the window.
  expect([...periodic.keys()].sort()).toEqual(["CASY", "CIEN", "LULU"]);
  // Regression (review of bd9f9a51): C.H. Robinson's EFFECT, archived as OTHER, was read as EFFECT, so its decision no
  // longer matched and the whole release held.
  expect(queues.get("CHRW")!.find(e => e.accession === "9999999995-26-003790")!.form).toBe("OTHER");
  expect(review.site).toEqual([]);
  expect(review.reviews.every(row => row.disposition !== "unresolved"), JSON.stringify(review.holds)).toBe(true);
  expect(review.reviews).toHaveLength(decemberReviews.length);
});

it("keeps the archived label only for the archive's own accessions", () => {
  // The same EFFECT under another accession is read as EFFECT and cleared by its rule (registration).
  const chrw = events.find(row => row.event.accession === "9999999995-26-003790")!;
  const fresh = { ...chrw, event: { ...chrw.event, accession: "9999999995-26-003799" } };
  const [event] = inspectFilingQueue(page(chrw.event.cik, [fresh]), chrw.event.cik, "2026-12-08", "2026-12-11").events;
  expect(event.form).toBe("EFFECT");
  // A form the archive bound under its own name keeps it (an 8-K, BDX's 25-NSE): only a digest match re-labels.
  for (const row of events.filter(r => !r.secForm).slice(0, 20)) {
    const [read] = inspectFilingQueue(page(row.event.cik, [row]), row.event.cik, "2026-12-08", "2026-12-11").events;
    expect(read, row.symbol + "/" + row.event.accession).toEqual(row.event);
  }
});
