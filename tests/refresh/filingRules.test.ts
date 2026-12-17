import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { digest } from "@/data/contentDigest";
import { filingLabel } from "@/data/universe/filingHolds";
import { filingRoute, noteKind } from "@/data/universe/filingRules";
import directory from "../../scripts/refresh/issuer-baseline.json";
import { decemberReviews } from "../../scripts/refresh/reviewedEvents";
import { Activity } from "../../scripts/refresh/secActivity";
import { EventEntry, inspectFilingQueue, type EventTarget } from "../../scripts/refresh/submissionWindow";
import { reviewTransactions } from "../../scripts/refresh/transactionReview";

type Row = { symbol: string; secForm?: string; event: EventTarget };
const { events } = JSON.parse(readFileSync("tests/refresh/fixtures/december-events-2026-12.json", "utf8")) as { events: Row[] };

// Plan P1 acceptance: replay the standing rules over the 138 filings December's reviewer decided by hand (Dec 8-11).
// Every filing a rule publishes, cleared or with a deal note, was decided by the reviewer as one of these, never
// withheld and never given a filed-statements note. "no-impact" is the reviewer's decision on one Item 5.04 blackout
// notice, which the meeting-item rule (unchanged from before P1) clears.
const EXPECTED = new Set(directory.map(r => r.cik_str)).size;
const publishable = new Set(["governance", "historical", "registration", "pending", "share-record", "reconciled", "no-impact"]);

it("binds each December decision to the exact filing it reviewed", () => {
  expect(events).toHaveLength(decemberReviews.length);
  const rows = new Map(events.map(row => [row.symbol + "/" + row.event.accession, row]));
  for (const [symbol, accession, , eventDigest] of decemberReviews) {
    const row = rows.get(symbol + "/" + accession);
    expect(row && digest(row.event), symbol + "/" + accession).toBe(eventDigest);
  }
});

it("publishes by rule only filings December's reviewer published without a note", () => {
  const rows = new Map(events.map(row => [row.symbol + "/" + row.event.accession, row]));
  const covered: Record<string, number> = {}, conflicts: string[] = [];
  for (const [symbol, accession, decision] of decemberReviews) {
    const row = rows.get(symbol + "/" + accession)!;
    // The archive bound a few forms recognised since (CERT, 8-A12B, PX14A6G, EFFECT, ARS) under the label OTHER.
    const event = { ...row.event, form: row.secForm ?? row.event.form };
    const route = filingRoute(event);
    const key = route.kind === "clear" ? route.disposition : route.kind === "note" ? "deal" : null;
    if (!key) continue;
    covered[key] = (covered[key] ?? 0) + 1;
    if (!publishable.has(decision)) conflicts.push(symbol + " " + event.form + " " + event.items.join(",") + " " + decision);
  }
  expect(conflicts).toEqual([]);
  // 34 cleared with no note (4 by the earlier meeting-item rule) and 7 Rule 425 deal communications, which the reviewer
  // decided "pending". The plan's 38 rows are the 30 newly cleared, the 7 deal notes and the one 8-K/A Item 5.02,
  // which here must still pass the amendment screen (below).
  expect(covered).toEqual({ governance: 29, historical: 2, registration: 3, deal: 7 });
  expect(Object.values(covered).reduce((a, b) => a + b) - 4 + 1).toBe(38);
  const amendment = decemberReviews.filter(([symbol, accession]) => {
    const { event } = rows.get(symbol + "/" + accession)!;
    return event.form === "8-K/A" && event.items.filter(item => item !== "9.01").join() === "5.02";
  });
  expect(amendment.map(([symbol, , decision]) => symbol + " " + decision)).toEqual(["CEG governance"]);
});

it("withholds every December filing the reviewer withheld, except an earnings release P2 publishes", () => {
  const rows = new Map(events.map(row => [row.symbol + "/" + row.event.accession, row]));
  const outcome = decemberReviews.filter(([, , decision]) => decision === "withhold").map(([symbol, accession]) => {
    const row = rows.get(symbol + "/" + accession)!;
    return symbol + " " + filingRoute({ ...row.event, form: row.secForm ?? row.event.form }).kind;
  });
  // STE (Item 2.01) and GDDY (Item 3.02) withhold by rule. BA's Schedule 13D reports its own stake: its document cannot
  // clear it. COST's release announced a special dividend, which a rule reading items alone cannot see (the accepted
  // plain-release risk, plan D5).
  expect(outcome.sort()).toEqual(["BA document", "COST release", "GDDY withhold", "STE withhold"]);
});

const filing = (form: string, items: string[] = [], classification = "other") => ({ form, items, classification });

it.each([
  ["8-K", ["5.02"], "clear"], ["8-K", ["5.02", "9.01"], "clear"], ["8-K/A", ["5.02", "9.01"], "document"],
  ["8-K", ["5.07"], "clear"], ["8-K/A", ["5.07", "9.01"], "clear"],
  ["DEF 14A", [], "clear"], ["DEFA14A", [], "clear"], ["PRE 14A", [], "clear"], ["PX14A6G", [], "clear"],
  ["DEF 14A/A", [], "review"], ["SCHEDULE 13G", [], "clear"], ["SCHEDULE 13G/A", [], "clear"],
  ["SCHEDULE 13D", [], "document"], ["SCHEDULE 13D/A", [], "document"],
  ["S-8", [], "clear"], ["S-3ASR", [], "clear"], ["EFFECT", [], "clear"], ["CERT", [], "clear"], ["8-A12B", [], "clear"],
  ["S-8 POS", [], "review"], ["25-NSE", [], "document"], ["25", [], "document"],
  ["425", [], "note"], ["S-4", [], "note"], ["S-4/A", [], "note"], ["DEFM14A", [], "note"], ["PREM14A", [], "note"],
  ["SC TO-C", [], "note"], ["SC 14D9", [], "note"], ["SC 14D9/A", [], "note"],
  ["SC TO-I", [], "withhold"], ["SC TO-I/A", [], "withhold"], ["15-12B", [], "withhold"], ["15-12G", [], "withhold"],
  ["15-15D", [], "withhold"], ["OTHER", [], "withhold"], ["OTHER/A", [], "withhold"],
  ["8-K", ["7.01", "9.01"], "review"], ["8-K", ["8.01"], "review"], ["8-K", ["1.01", "2.03", "9.01"], "review"],
])("routes %s %j by rule to %s", (form, items, kind) => {
  expect(filingRoute(filing(form, items)).kind).toBe(kind);
});

it.each(["1.03", "2.01", "3.02", "3.03", "4.02", "5.01"])("withholds any filing listing tripwire Item %s", item => {
  for (const [form, items] of [["8-K", [item]], ["8-K", ["5.02", item, "9.01"]], ["8-K/A", [item]], ["8-K", ["2.02", item]]] as const) {
    const route = filingRoute(filing(form, [...items], items.includes("2.02") ? "results" : "other"));
    expect(route, form + " " + items.join()).toMatchObject({ kind: "withhold", rule: expect.stringMatching("^Item " + item + ", ") });
    expect(noteKind(filing(form, [...items]))).toBeNull();
  }
});

it("gives a deal communication, a plain earnings release and a filing no rule covers each its own note", () => {
  expect(noteKind(filing("425"))).toBe("deal");
  expect(noteKind(filing("8-K", ["2.02", "9.01"], "results"))).toBe("release");
  // An amended release, a release with other items and an unclassified 2.02 take the generic note (D6).
  for (const event of [filing("8-K/A", ["2.02", "9.01"], "results"), filing("8-K", ["2.02", "8.01"], "results"),
    filing("8-K", ["2.02"]), filing("DEF 14A/A"), filing("424B5")])
    expect(noteKind(event), JSON.stringify(event)).toBe("filing");
  // A filing a rule clears or withholds, or one only its document can clear, takes no note.
  for (const event of [filing("DEF 14A"), filing("SC TO-I"), filing("8-K", ["2.02", "3.02"], "financing"), filing("OTHER"),
    filing("8-K/A", ["5.02"]), filing("8-K/A", ["5.02", "7.01", "9.01"]), filing("SCHEDULE 13D"), filing("25-NSE")]) expect(noteKind(event), JSON.stringify(event)).toBeNull();
});

it("routes an original 8-K with Item 2.02 and at most 7.01 and 9.01 as an earnings release (P2, D5)", () => {
  for (const items of [["2.02"], ["2.02", "9.01"], ["2.02", "7.01"], ["2.02", "7.01", "9.01"]])
    expect(filingRoute(filing("8-K", items, "results")), items.join()).toEqual({ kind: "release" });
  // Another item, an amendment, or a 7.01 furnishing without results is not a release.
  const others: [string, string[]][] = [["8-K", ["2.02", "8.01"]], ["8-K", ["2.02", "5.02", "9.01"]], ["8-K/A", ["2.02", "9.01"]],
    ["8-K", ["7.01", "9.01"]], ["8-K", ["2.02", "2.05", "9.01"]]];
  for (const [form, items] of others)
    expect(filingRoute(filing(form, items, items.includes("2.02") ? "results" : "other")).kind, form + " " + items.join()).toBe("review");
});

// Review of bd9f9a51: an 8-K listing "2.01,9.01,UNKNOWN" lost every item, so its Item 2.01 tripwire was not seen and
// the generic note (D6) published it on the filed statements. A list the queue cannot read in full keeps every code
// it does name and withholds the issuer.
const page = (form: string, items: string) => ({ cik: "0000002969", filings: { files: [], recent: {
  accessionNumber: ["0000002969-26-000777"], filingDate: ["2026-12-15"], acceptanceDateTime: ["2026-12-15T20:00:00.000Z"],
  form: [form], reportDate: ["2026-12-15"], items: [items], primaryDocDescription: [""], isXBRL: [0], isInlineXBRL: [0],
} } });
const queued = (form: string, items: string) =>
  inspectFilingQueue(page(form, items), "0000002969", "2026-12-11", "2026-12-18").events;

it.each([
  // [form, raw item list, items kept, rule]
  ["8-K", "2.01,9.01,UNKNOWN", ["2.01", "9.01"], "Item 2.01, completed acquisition or disposition"],
  ["8-K", "UNKNOWN, 2.01", ["2.01"], "Item 2.01, completed acquisition or disposition"],
  ["8-K/A", "4.02;Item", ["4.02"], "Item 4.02, non-reliance on filed statements"],
  ["8-K", "8.01,9.01,10.01", ["8.01", "9.01"], "item list unreadable"],
  ["8-K", "2.02 9.01 x", ["2.02", "9.01"], "item list unreadable"],
  ["8-K", "Item 2.02", ["2.02"], "item list unreadable"],
  ["8-K", "", [], "item list unreadable"],
  ["8-K", "  ", [], "item list unreadable"],
  ["8-K", "8.01," + "9.01,".repeat(120), ["8.01", "9.01"], "item list unreadable"],
  ["8-K12B", "garbage", [], "item list unreadable"],
])("withholds %s with item list %j, keeping %j", (form, raw, items, rule) => {
  const [event] = queued(form, raw);
  expect([event.items, event.unreadItems]).toEqual([items, true]);
  expect(filingRoute(event)).toEqual({ kind: "withhold", rule });
  expect(noteKind(event)).toBeNull();
  // The weekly review withholds the issuer, never a generic note (D6), and names the rule.
  const review = reviewTransactions(Activity.parse({ schema: 2, previous: "2026-12-11", session: "2026-12-18",
    sampled: "2026-12-18T23:00:00.000Z", digest: "a".repeat(64), expected: EXPECTED, checked: EXPECTED, interrupted: false,
    failures: [], changes: [{ symbol: "APD", deferred: { count: 0, example: null }, reports: [], queue: [event],
      periodic: { count: 0, example: null }, events: { count: 1, example: event.accession } }] }), [], undefined, []);
  expect([review.filedBasis, review.site, review.pending.map(p => p.ticker)]).toEqual([[], [], ["APD"]]);
  expect(review.holds[0]).toContain("withholds APD by rule (" + rule + ")");
  expect(filingLabel(event)).toContain("(item list unreadable)");
});

it("reads a well-formed item list exactly as before and marks nothing unread", () => {
  for (const [raw, items] of [["2.02,9.01", ["2.02", "9.01"]], ["9.01, 2.02", ["2.02", "9.01"]], ["8.01 9.01", ["8.01", "9.01"]],
    ["5.02;5.02", ["5.02"]]] as const) {
    const [event] = queued("8-K", raw);
    expect([event.items, "unreadItems" in event], raw).toEqual([items, false]);
  }
  // A form that lists no items never carries the mark.
  for (const form of ["DEF 14A", "425", "SCHEDULE 13G"]) expect("unreadItems" in queued(form, "")[0], form).toBe(false);
  // Only a current report may carry it.
  const [event] = queued("8-K", "2.01,UNKNOWN");
  expect(EventEntry.safeParse({ ...event, form: "425", items: [], classification: "transaction" }).success).toBe(false);
});

// Review of bd9f9a51: one Schedule 13G cleared both parties it lists under, State Street's (0000093751-26-000724) for
// Skyworks and State Street, BlackRock's 13G/A (0002012383-26-003848) for Skyworks and BlackRock. Decision: a 13G is
// passive, no valuation input for its filer either (an asset manager reporting a holding it manages), so both clear,
// each for its own stated reason. The SEC's listing names the party: the subject's entry carries the schedule's 005-
// file number, the filer's none (rows below as listed on each issuer's submissions page, Dec 16 2026 capture).
const listed = (cik: string, accession: string, form: string, filed: string, accepted: string, fileNumber?: string) => ({
  cik, filings: { files: [], recent: { accessionNumber: [accession], filingDate: [filed], acceptanceDateTime: [accepted],
    form: [form], reportDate: [""], items: [""], primaryDocDescription: [""], isXBRL: [0], isInlineXBRL: [0],
    ...(fileNumber === undefined ? {} : { fileNumber: [fileNumber], act: [fileNumber ? "34" : ""] }) } } });
const holderEvent = (cik: string, accession: string, form: string, filed: string, accepted: string, fileNumber?: string) =>
  inspectFilingQueue(listed(cik, accession, form, filed, accepted, fileNumber), cik, "2026-10-23", "2026-11-13").events[0];

it("clears a Schedule 13G for its subject and its filer, each for its own reason", () => {
  const stt = ["0000093751-26-000724", "SCHEDULE 13G", "2026-11-10", "2026-11-10T14:16:30.000Z"] as const;
  const blk = ["0002012383-26-003848", "SCHEDULE 13G/A", "2026-10-27", "2026-10-27T21:25:35.000Z"] as const;
  const cases = [
    ["SWKS", holderEvent("0000004127", ...stt, "005-34048"), "subject", "historical"],
    ["STT", holderEvent("0000093751", ...stt, ""), "filer", "no-impact"],
    ["SWKS", holderEvent("0000004127", ...blk, "005-34048"), "subject", "historical"],
    ["BLK", holderEvent("0002012383", ...blk, ""), "filer", "no-impact"],
  ] as const;
  for (const [symbol, event, holder, disposition] of cases) {
    expect(event.holder, symbol + " " + event.accession).toBe(holder);
    expect(filingRoute(event)).toEqual({ kind: "clear", disposition, reason: holder === "filer"
      ? "Schedule 13G filer: a passive stake the issuer reports in another company"
      : "Schedule 13G subject: a passive holder's stake in the issuer" });
    expect(noteKind(event)).toBeNull();
  }
  // The weekly review clears all four: no hold, no note, each row with its own disposition.
  const review = reviewTransactions(Activity.parse({ schema: 2, previous: "2026-10-23", session: "2026-11-13",
    sampled: "2026-11-13T23:00:00.000Z", digest: "a".repeat(64), expected: EXPECTED, checked: EXPECTED, interrupted: false,
    failures: [], changes: ["SWKS", "STT", "BLK"].map(symbol => {
      const queue = cases.filter(c => c[0] === symbol).map(c => c[1]);
      return { symbol, deferred: { count: 0, example: null }, reports: [], queue, periodic: { count: 0, example: null },
        events: { count: queue.length, example: queue[0].accession } };
    }) }), [], undefined, []);
  expect([review.pending, review.filedBasis, review.site]).toEqual([[], [], []]);
  expect(review.reviews.map(r => [r.symbol, r.accession, r.disposition])).toEqual([
    ["BLK", blk[0], "no-impact"], ["STT", stt[0], "no-impact"], ["SWKS", stt[0], "historical"], ["SWKS", blk[0], "historical"],
  ]);
  // A listing that names neither party (no file number column) still clears: either party's 13G is passive.
  const unlisted = holderEvent("0000004127", ...stt);
  expect([unlisted.holder, filingRoute(unlisted)]).toEqual([undefined,
    { kind: "clear", disposition: "historical", reason: "Schedule 13G: a passive holder's report, party not listed" }]);
  // A December archive accession keeps the event its reviewed digest binds: no party field (BLK and AMP, Dec 2026).
  for (const { symbol, event } of events.filter(row => row.event.form === "SCHEDULE 13G/A")) {
    const page = listed(event.cik, event.accession, event.form, event.filed, event.accepted, symbol === "BLK" ? "" : "005-12345");
    const [replayed] = inspectFilingQueue(page, event.cik, "2026-12-08", "2026-12-11").events;
    expect(replayed, symbol).toEqual(event);
  }
  // Only a holder schedule carries the field.
  expect(EventEntry.safeParse({ ...holderEvent("0000004127", ...stt, "005-34048"), form: "SCHEDULE 13G/A" }).success).toBe(true);
  expect(EventEntry.safeParse({ ...holderEvent("0000004127", ...stt, "005-34048"), form: "425", classification: "transaction" }).success).toBe(false);
});

it("keeps a Schedule 13D on its document whichever party lists it", () => {
  // The rule is unchanged: the issuer as the subject may clear on the structured document, the issuer as the filer
  // withholds (eventEvidence.ts), and without the document both withhold.
  for (const fileNumber of ["005-34048", ""]) {
    const event = holderEvent("0000004127", "0001193125-26-491270", "SCHEDULE 13D", "2026-11-10", "2026-11-10T14:16:30.000Z", fileNumber);
    expect([event.holder, filingRoute(event)]).toEqual([fileNumber ? "subject" : "filer", { kind: "document", fallback: "withhold" }]);
  }
});
