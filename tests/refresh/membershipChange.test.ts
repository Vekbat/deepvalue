import { beforeAll, describe, expect, it } from "vitest";
import { INDEX_NOTE } from "@/data/universe/directory";
import { type IndexChange, indexNote } from "@/data/universe/indexChange";
import { priorListings } from "../../scripts/refresh/filings";
import { listedMembers } from "../../scripts/refresh/liveInputs";
import { pendingChanges, RECORDED, type RecordedChange, UNREVIEWED_LIMIT, verifyMembership } from "../../scripts/refresh/membership";
import { type Manifest, readManifest } from "../../scripts/universe/manifest";

type Row = Parameters<typeof listedMembers>[2][number];
const session = "2026-12-24", table = "Wikipedia, List of S&P 500 companies (constituents table, revision 1)";
let saved: Manifest, rows: Row[], change: RecordedChange;
/** The public table as it would read if the index were exactly the saved list. */
function tableOf(m: Manifest): Row[] {
  return m.entries.flatMap(e => [e.ticker, ...(e.otherClasses ?? [])].map(ticker => ({ ticker, name: e.name, cik: e.cik,
    gicsSector: e.gicsSector, gicsSubIndustry: e.group, addedToIndex: e.addedToIndex }) as Row));
}
const joins = (l: { ticker: string; cik: string; name: string }): Row => ({ ...rows[0], ...l, addedToIndex: "2026-12-21" });
const apply = (list: Row[], c: Pick<RecordedChange, "added" | "removed">) =>
  [...list.filter(r => !c.removed.some(l => l.ticker === r.ticker)), ...c.added.map(joins)];

// A made-up change between two real members and two made-up companies, so the cases outlast the companies in the record.
beforeAll(async () => {
  saved = await readManifest();
  delete saved.indexChange;
  saved.asOf = "2026-12-18";
  saved.description = "Members of the S&P 500 index as listed on 2026-12-18";
  saved.source = "Saved source";
  rows = tableOf(saved);
  const [a, b] = saved.entries.filter(e => !e.otherClasses?.length);
  change = { announced: "2026-12-04", effective: "2026-12-21", source: "https://press.spglobal.com/example", reviewed: "2026-12-24",
    added: [{ ticker: "ZZX", cik: "0009999991", name: "Example One" }, { ticker: "ZZY", cik: "0009999992", name: "Example Two" }],
    removed: [a, b].map(({ ticker, cik, name }) => ({ ticker, cik, name })) };
});
const read = (list: Row[], changes: readonly RecordedChange[] = [change], main = saved) => {
  const members = listedMembers(session, main, list, table, changes);
  verifyMembership(JSON.parse(JSON.stringify(members)), main, session, changes);
  return members;
};

describe("the index list", () => {
  it("is dated at the close while it is still the index", () => {
    const members = read(rows, []);
    expect(members).toMatchObject({ asOf: session, description: "Members of the S&P 500 index as listed on 2026-12-24", source: table + ", checked against the SEC ticker list" });
    expect(members.indexChange).toBeUndefined();
    expect(indexNote(members)).toBeNull();
  });

  it("keeps the last reviewed companies, date and source through a recorded change, and says what changed", () => {
    const members = read(apply(rows, change));
    expect(members.entries.map(e => e.ticker)).toEqual(saved.entries.map(e => e.ticker));
    expect(members).toMatchObject({ asOf: "2026-12-18", description: saved.description, source: "Saved source" });
    expect(members.indexChange).toMatchObject({ checked: session, unreviewed: { added: [], removed: [], reclassified: [] } });
    const [a, b] = change.removed;
    expect(indexNote(members)).toBe("The S&P 500 changed on Dec 21, 2026: Example One (ZZX) and Example Two (ZZY) joined, and " +
      `${a.name} (${a.ticker}) and ${b.name} (${b.ticker}) left. This site still covers the companies in the index on Dec 18, 2026.`);
  });

  it("stays behind the next week, and catches up only once coverage does", () => {
    const behind = read(apply(rows, change));
    const later = listedMembers("2026-12-31", behind, apply(rows, change), table, [change]);
    expect(later).toMatchObject({ asOf: "2026-12-18", indexChange: { checked: "2026-12-31" } });
    verifyMembership(later, behind, "2026-12-31", [change]);
    const partly = pendingChanges(session, priorListings(saved).filter(l => l.ticker !== change.removed[0].ticker), [change]);
    expect(partly[0].removed.map(l => l.ticker)).toEqual([change.removed[1].ticker]);
  });

  it("does not apply a change before it takes effect, whether or not the table shows it", () => {
    const next = { ...change, effective: "2026-12-28" };
    for (const list of [rows, apply(rows, next)]) {
      const members = listedMembers(session, saved, list, table, [next]);
      expect(members.asOf).toBe(session);
      expect(members.indexChange).toBeUndefined();
    }
  });

  it("flags a few unrecorded changes as unreviewed without stopping", () => {
    const [a, b] = change.removed;
    const only = read(apply(rows, { added: [change.added[0]], removed: [a] }), []);
    expect(only).toMatchObject({ asOf: "2026-12-18", indexChange: { reviewed: [], unreviewed: { added: [{ ticker: "ZZX" }], removed: [{ ticker: a.ticker }] } } });
    expect(indexNote(only)).toBe(`A public list of the index read at the Dec 24, 2026 close shows Example One (ZZX) added, and ${a.name} (${a.ticker}) missing. ` +
      "We have not reviewed that yet. This site still covers the companies in the index on Dec 18, 2026.");
    const both = read(apply(rows, change), [{ ...change, added: [change.added[0]], removed: [b] }]);
    expect(both.indexChange!.unreviewed).toMatchObject({ added: [{ ticker: "ZZY" }], removed: [{ ticker: a.ticker }] });
    expect(indexNote(both)).toContain("also shows Example Two (ZZY) added");
  });

  it("records a changed classification without saying the index changed", () => {
    const members = read(rows.map((r, i) => i ? r : { ...r, gicsSubIndustry: "Something Else" }), []);
    expect(members).toMatchObject({ asOf: session, indexChange: { unreviewed: { reclassified: [rows[0].ticker] } } });
    expect(members.entries[0].group).toBe(saved.entries[0].group);
    expect(indexNote(members)).toBeNull();
  });
});

describe("what still stops the release", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => joins({ ticker: "ZQ" + String.fromCharCode(65 + i), cik: "00099990" + String(10 + i), name: "Example " + i }));
  it.each<[string, () => Row[], () => RecordedChange[], RegExp]>([
    ["a table that is too short", () => rows.slice(0, 400), () => [], /Expected about 503/],
    ["an empty table", () => [], () => [], /Expected about 503/],
    ["a repeated ticker", () => [...rows.slice(1), rows[1]], () => [], /repeats a ticker/],
    ["a member under another CIK", () => rows.map((r, i) => i ? r : { ...r, cik: "0009999999" }), () => [], /CIK differs/],
    ["a mass mismatch", () => [...rows.slice(UNREVIEWED_LIMIT + 1), ...many(UNREVIEWED_LIMIT + 1)], () => [], /Too many unreviewed/],
    ["a recorded joiner the table lacks", () => apply(rows, { ...change, added: [change.added[0]] }), () => [change], /ZZY recorded as joining/],
    ["a recorded leaver the table still lists", () => apply(rows, { ...change, removed: [change.removed[0]] }), () => [change], /recorded as leaving/],
    ["a recorded joiner under another CIK", () => apply(rows, change).map(r => r.ticker === "ZZX" ? { ...r, cik: "0009999998" } : r), () => [change], /ZZX recorded as joining/],
    ["a record that names another issuer", () => rows, () => [{ ...change, removed: [{ ...change.removed[0], cik: "0009999997" }] }], /names another issuer/],
  ])("%s", (_name, list, changes, message) => {
    expect(() => listedMembers(session, saved, list(), table, changes())).toThrow(message);
  });
});

it("has the verifier refuse a list that hides, invents or outdates an index change", () => {
  const good = listedMembers(session, saved, apply(rows, change), table, [change]);
  const refuse = (edit: (m: Manifest & { indexChange: IndexChange }) => void, message: RegExp) => {
    const bad = structuredClone(good) as Manifest & { indexChange: IndexChange };
    edit(bad);
    expect(() => verifyMembership(bad, saved, session, [change])).toThrow(message);
  };
  refuse(m => { delete (m as Manifest).indexChange; }, /Index changes differ/);
  refuse(m => { m.asOf = session; }, /claims a date after the index changed/);
  refuse(m => { m.description = "Members of the S&P 500 index as listed on 2026-12-24"; }, /claims a date/);
  refuse(m => { m.indexChange.checked = "2026-12-18"; }, /another close/);
  refuse(m => { m.indexChange.reviewed[0].added.pop(); }, /Index changes differ/);
  refuse(m => { m.entries.pop(); }, /covered companies differ/);
  refuse(m => { m.entries[0].cik = "0009999999"; }, /covered companies differ/);
  expect(() => verifyMembership(good, saved, session, [])).toThrow(/Index changes differ/);
  expect(() => verifyMembership({ ...saved, asOf: session }, saved, session, [change])).toThrow(/Index changes differ/);
});

it("records the December 21 change as S&P announced it", () => {
  const row = RECORDED.find(c => c.effective === "2026-12-21")!;
  expect(row).toMatchObject({ announced: "2026-12-04", added: [{ ticker: "LNG" }, { ticker: "ROIV" }], removed: [{ ticker: "ARE" }, { ticker: "MOS" }] });
});

it("shows the note for the saved list on the first page, in the Terminal and beside the market dates", async () => {
  const { readFileSync } = await import("node:fs");
  const text = (path: string) => readFileSync(path, "utf8");
  expect(INDEX_NOTE).toBe(indexNote(JSON.parse(text("src/data/universe/companies.json"))));
  expect(text("src/app/page.tsx")).toContain("indexNote={INDEX_NOTE}");
  expect(text("next.config.ts")).toContain("NEXT_PUBLIC_INDEX_NOTE");
  for (const path of ["src/components/ui/MarketDate.tsx", "src/terminal/MonitorTools.tsx"]) expect(text(path)).toContain("{builtIndexNote()}");
});
