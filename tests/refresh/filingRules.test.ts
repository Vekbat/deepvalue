import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { digest } from "@/data/contentDigest";
import { filingRoute, noteKind } from "@/data/universe/filingRules";
import { decemberReviews } from "../../scripts/refresh/reviewedEvents";
import type { EventTarget } from "../../scripts/refresh/submissionWindow";

type Row = { symbol: string; secForm?: string; event: EventTarget };
const { events } = JSON.parse(readFileSync("tests/refresh/fixtures/december-events-2026-12.json", "utf8")) as { events: Row[] };

// Plan P1 acceptance: replay the standing rules over the 138 filings December's reviewer decided by hand (Dec 8-11).
// Every filing a rule publishes, cleared or with a deal note, was decided by the reviewer as one of these, never
// withheld and never given a filed-statements note. "no-impact" is the reviewer's decision on one Item 5.04 blackout
// notice, which the meeting-item rule (unchanged from before P1) clears.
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
    filing("8-K", ["2.02"]), filing("8-K/A", ["5.02"]), filing("DEF 14A/A"), filing("424B5")])
    expect(noteKind(event), JSON.stringify(event)).toBe("filing");
  // A filing a rule clears or withholds, or one only its document can clear, takes no note.
  for (const event of [filing("DEF 14A"), filing("SC TO-I"), filing("8-K", ["2.02", "3.02"], "financing"), filing("OTHER"),
    filing("SCHEDULE 13D"), filing("25-NSE")]) expect(noteKind(event), JSON.stringify(event)).toBeNull();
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
