// Audit I4 (Dec 16, 2026): when an issuer files a 10-Q or 10-K in the same window as an event filing, the mapping step
// reads each event's review. Only a fixed list of dispositions was accepted, so a valid decision on record (a reviewer's
// guidance, share-record or pending row, among others) stopped the run with "<ticker> requires filing reconciliation"
// instead of mapping the report. Any decision this week's review holds now settles the event for mapping.

import { expect, it } from "vitest";
import { digest } from "@/data/contentDigest";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { mappingReviews } from "../../scripts/refresh/liveFilings";
import type { PendingFilings } from "../../scripts/refresh/pendingFilings";
import type { Disposition, ReviewedEvent } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import type { EventTarget, PeriodicTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";

const expected = new Set(directory.map(r => r.cik_str)).size;
const none = { count: 0, example: null };
const cik = String(directory.find(r => r.ticker === "STE")!.cik_str).padStart(10, "0");
const empty: PendingFilings = { schema: 1, asOf: "2026-12-11", issuers: [], releases: [] };
// A synthetic STERIS week: its 10-Q and an 8-K (Item 8.01) accepted in the same window.
const report: PeriodicTarget = { cik, accession: cik + "-26-000901", filed: "2026-12-15", accepted: "2026-12-15T21:00:00.000Z",
  form: "10-Q", period: "2026-09-30" };
const event = (n: number): EventTarget => ({ cik, accession: cik + "-26-" + String(900000 + n), filed: "2026-12-15",
  accepted: "2026-12-15T20:00:00.000Z", form: "8-K", period: "2026-12-15", classification: "other", items: ["8.01"] });
const week = (queue: EventTarget[]) => Activity.parse({
  schema: 2, previous: "2026-12-11", session: "2026-12-18", sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64),
  expected, checked: expected, interrupted: false, failures: [],
  changes: [{ symbol: "STE", deferred: none, queue, events: { count: queue.length, example: queue[0]?.accession ?? null },
    reports: [{ target: report, review: "not-requested" }], periodic: { count: 1, example: report.accession } }],
});
const decide = (target: EventTarget, disposition: Disposition): ReviewedEvent => ["STE", target.accession, disposition, digest(target),
  [["https://www.sec.gov/Archives/edgar/data/" + Number(cik) + "/" + target.accession.replaceAll("-", "") + "/primary.htm", "c".repeat(64)]]];

// Every disposition a reviewer can record that needs no transaction note of its own (withhold and filed-basis do).
const recorded: Disposition[] = ["no-impact", "guidance", "share-record", "pending", "commitment", "authorization", "declared",
  "governance", "historical", "product", "registration"];

it("maps a report beside an event whose recorded decision is any valid disposition (I4)", () => {
  recorded.forEach((disposition, n) => {
    const target = event(n);
    const events = reviewTransactions(week([target]), [], empty, [decide(target, disposition)]);
    // The decision stands: the issuer is neither pending nor withheld, and nothing holds the release.
    expect(events.reviews.find(r => r.accession === target.accession)?.disposition, disposition).toBe(disposition);
    expect(events.pending).toEqual([]);
    expect(events.site).toEqual([]);
    const [mapped] = mappingReviews("STE", [target], events);
    expect(mapped, disposition).toMatchObject({ accession: target.accession, items: "8.01", disposition: "no-impact" });
  });
});

it("still maps an event without a decision as withheld, never as cleared", () => {
  // An 8-K with Item 2.01 (a completed acquisition) withholds by rule: the report maps, the valuation stays held.
  const target = { ...event(9), classification: "transaction" as const, items: ["2.01", "9.01"] };
  const events = reviewTransactions(week([target]), [], empty, []);
  expect(events.pending.map(p => p.ticker)).toEqual(["STE"]);
  const [mapped] = mappingReviews("STE", [target], events);
  expect(mapped).toMatchObject({ disposition: "withheld", form: "8-K", filed: target.filed, accepted: target.accepted, cik });
});

it("does not read an event the week did not review", () => {
  const events = reviewTransactions(week([event(1)]), [], empty, [decide(event(1), "no-impact")]);
  expect(() => mappingReviews("STE", [event(2)], events)).toThrow(/has no review this week/);
});
