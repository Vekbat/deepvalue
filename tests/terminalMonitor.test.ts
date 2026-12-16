import { comparisonGroups, historicalRows } from "./helpers/comparisons";
import { describe, expect, it, vi } from "vitest";
import { snapshot } from "@/terminal/data";
import { modelSnapshot } from "./helpers/modelData";
import { initial, normalizeFilter, position, requestFilter, screenReason, screenRows } from "@/terminal/filters";
import {
  checkpointChanges,
  fresh,
  publicView,
  readPreferences,
  readVisit,
  restore,
  screenQuery,
} from "@/terminal/preferences";
import { companyMatches, replaceCompany, selectedSymbols, toggleCompany } from "@/terminal/selection";
import type { ScreenRow } from "@/terminal/catalog";
vi.mock("server-only", () => ({}));

describe("Monitor and comparison", () => {
  it("retains the December 8 denominator, order and review exclusions", () => {
    const rows = historicalRows;
    const universe = screenRows(rows, fresh.filter, {}, fresh.sort, fresh.desc);
    expect(universe).toMatchObject({ eligible: 386, total: 500, flagged: 31 });
    expect(universe.groups.below).toHaveLength(158);
    expect(universe.visible).toHaveLength(131);
    expect(universe.groups.above).toHaveLength(97);
    expect(universe.visible[0].ticker).toBe("NVDA");
    const chemicals = screenRows(rows, { ...fresh.filter, scope: "Chemicals" }, {}, "ticker", false);
    expect(chemicals.eligible).toBe(11);
    expect(chemicals.visible).toHaveLength(2);
    const hidden = screenRows(rows, { ...fresh.filter, hideReview: true }, {}, "ticker", false);
    expect(hidden.visible).toHaveLength(100);
  });

  it("computes the denominator within the same coverage, text and rules", async () => {
    // The saved models, whatever the published release withholds (tests/helpers/modelData.ts).
    const { rows } = await modelSnapshot();
    const expected = comparisonGroups(rows);
    const universe = screenRows(rows, fresh.filter, {}, fresh.sort, fresh.desc);
    const symbols = (items: ScreenRow[]) => items.map(r => r.ticker).sort();
    expect(universe).toMatchObject({ eligible: expected.eligible, total: rows.length, flagged: expected.review });
    for (const side of ["above", "below", "equal"] as const)
      expect(symbols(universe.groups[side])).toEqual(symbols(expected[side]));
    const ordered = expected.opposite.toSorted((a, b) => b.marketCap! - a.marketCap! || a.ticker.localeCompare(b.ticker));
    expect(universe.visible.map(r => r.ticker)).toEqual(ordered.map(r => r.ticker));
    const chemicals = screenRows(rows, { ...fresh.filter, scope: "Chemicals" }, {}, "ticker", false);
    const tickers = ["APD", "DD", "ECL", "IFF", "LIN", "PPG", "SHW", "ALB", "LYB", "DOW", "CTVA", "CF", "MOS"];
    const set = comparisonGroups(rows.filter(r => tickers.includes(r.ticker)));
    expect(chemicals.eligible).toBe(set.eligible);
    expect(symbols(chemicals.visible)).toEqual(symbols(set.opposite));
    const hidden = screenRows(rows, { ...fresh.filter, hideReview: true }, {}, "ticker", false);
    expect(symbols(hidden.visible)).toEqual(symbols(expected.opposite.filter(r => r.state !== "review")));
    const subset = rows.filter(
      (r) =>
        r.state !== "review" &&
        (r.price ?? 0) > 0 &&
        (r.valuation?.dcf ?? 0) > 0 &&
        (r.valuation?.evEbitda ?? 0) > 0,
    );
    expect(hidden.eligible).toBe(subset.length);
    const list = { "List · Coverage": ["APD", "DIS", "JPM", "IFF"] };
    const f = { ...fresh.filter, scope: "List · Coverage" };
    expect(screenRows(rows, f, list, "ticker", false)).toMatchObject({ eligible: 2, total: 4 });
    expect(screenRows(rows, { ...f, text: "Disney" }, list, "ticker", false)).toMatchObject({
      eligible: 1,
      total: 1,
    });
    expect(screenRows(rows, { ...initial, scope: "Sector models" }, {}, "ticker", false).eligible).toBe(0);
    expect(
      screenRows(rows, { ...initial, scope: "Review queue" }, {}, "ticker", false).visible.every(
        (r) => r.state === "review",
      ),
    ).toBe(true);
    expect(companyMatches(rows, "Disney")[0].ticker).toBe("DIS");
    expect(companyMatches(rows, "APD")[0].ticker).toBe("APD");
    expect(requestFilter("Show valuation disagreements")).toEqual(fresh.filter);
  }, 30000);
  it("handles equality, missing, zero, unusable and close positive estimates explicitly", () => {
    const row = (dcf: number | null, evEbitda: number | null, price: number | null = 100) =>
      ({ price, valuation: { dcf, evEbitda } }) as ScreenRow;
    for (const r of [
      row(0, 1),
      row(-1, 101),
      row(null, 5),
      row(100, null),
      row(100, 101, 0),
      row(100, NaN),
      row(100, 101, null),
    ]) {
      expect(position(r)).toBeNull();
      expect(screenReason(r, fresh.filter)).toMatch(/positive/);
    }
    expect(position(row(100, 103))).toBe("equal");
    expect(position(row(99, 100))).toBe("equal");
    expect(position(row(99.999, 100.001))).toBe("split");
    expect(position(row(100.001, 99.999))).toBe("split");
    expect(screenReason(row(100, 100), fresh.filter)).toBe("At close");
  });
  it("does not let the highlight or a fifth check replace any of four checked rows", () => {
    const checked = ["ALB", "CF", "DD", "DOW"];
    expect(selectedSymbols(checked, "APD")).toEqual(checked);
    expect(selectedSymbols([], "APD")).toEqual(["APD"]);
    expect(selectedSymbols([])).toEqual([]);
    expect(toggleCompany(checked, "LIN")).toBeNull();
    expect(toggleCompany(checked, "DD")).toEqual(["ALB", "CF", "DOW"]);
    expect(replaceCompany(checked, "CF", "LIN")).toEqual(["ALB", "LIN", "DD", "DOW"]);
    expect(replaceCompany(checked, "CF", "DD")).toEqual(checked);
    expect(checked).toEqual(["ALB", "CF", "DD", "DOW"]);
  });
  it("restores legacy choices and keeps private work out of shared links in both directions", () => {
    const local = {
      ...fresh,
      selected: "APD",
      filter: { ...initial, scope: "Chemicals" },
      width: 350,
      compact: undefined,
      stars: ["DIS"],
      notes: [{ ticker: "DIS", body: "Private note", version: "old" }],
      lists: [{ name: "Confidential", tickers: ["DIS"] }],
      screens: [{ name: "Legacy", filter: { ...initial, scope: "Method gaps" }, columns: ["price"] }],
    };
    const raw = JSON.stringify(local);
    const state = restore(raw, new URLSearchParams());
    expect(state).toMatchObject({ selected: "APD", width: 350, filter: { scope: "Chemicals" }, compact: false });
    expect(normalizeFilter(state.screens[0].filter)).toEqual(fresh.filter);
    const params = screenQuery({ ...state, filter: fresh.filter }, "NVDA")!;
    expect(Object.keys(JSON.parse(params.get("screen")!)).sort()).toEqual([
      "columns",
      "desc",
      "filter",
      "selected",
      "sort",
    ]);
    expect(params.toString()).not.toMatch(/Private|Confidential|DIS/);
    const { previousView } = readPreferences(raw, params);
    expect(previousView).toEqual({
      filter: state.filter,
      columns: state.columns,
      selected: "APD",
      sort: state.sort,
      desc: state.desc,
      width: 350,
      compact: false,
    });
    expect(readPreferences(null, params).previousView).toBeNull();
    expect(readPreferences(raw, new URLSearchParams()).previousView).toBeNull();
    const shared = restore(raw, params);
    expect(shared).toMatchObject({
      selected: "NVDA",
      filter: fresh.filter,
      stars: ["DIS"],
      notes: local.notes,
      lists: local.lists,
    });
    for (const scope of ["Starred", "List · Confidential", "unknown"]) {
      const filter = { ...initial, scope };
      expect(screenQuery({ ...state, filter }, "APD")).toBeNull();
      const result = readPreferences(
        raw,
        new URLSearchParams({ screen: JSON.stringify({ filter, stars: [], notes: [] }) }),
      );
      expect(result.invalidLink).toBe(true);
      expect(result.state).toEqual(state);
    }
    expect(readPreferences("{", params).corrupt).toBe(true);
    expect(readPreferences(raw, new URLSearchParams({ screen: "invalid" })).invalidLink).toBe(true);
  });
  it("restores only validated comparison order, viewport and public screen data from this snapshot", () => {
    const companies = ["DIS", "ALB", "CF", "DD", "DOW"].map((ticker) => ({ ticker }));
    const preview = publicView(fresh, "DIS")!;
    const visit = {
      version: "v1",
      ticker: "DIS",
      checked: ["CF", "ALB", "DD", "DOW"],
      evidence: { ticker: "DIS", field: "marketCap" },
      full: false,
      left: 52,
      top: 880,
      preview,
    };
    const read = (v: unknown) => readVisit(v, "v1", companies);
    expect(read({ ...visit, notes: ["private"], preview: { ...preview, stars: ["CF"] } })).toEqual(visit);
    expect(read({ ...visit, ticker: null, evidence: undefined })).toMatchObject({
      ticker: null,
      checked: visit.checked,
    });
    const peer = { ticker: "DIS", field: "peerTest", omitted: "LYV" };
    expect(read({ ...visit, evidence: peer })?.evidence).toEqual(peer);
    for (const change of [
      { version: "v2" },
      { ticker: "INVALID" },
      { checked: ["INVALID"] },
      { checked: ["CF", "CF"] },
      { checked: companies.map((c) => c.ticker) },
      { left: -5 },
      { top: Infinity },
      { evidence: { ticker: "DIS", field: "invalid" } },
      { evidence: { ticker: "INVALID", field: "price" } },
      { evidence: { ticker: "DIS", field: "peerTest" } },
      { evidence: { ...peer, field: "dcf" } },
      { evidence: { ...peer, omitted: "<script>" } },
      { preview: { ...preview, filter: { ...fresh.filter, scope: "List · Private" } } },
    ])
      expect(read({ ...visit, ...change })).toBeNull();
    expect(read(null)).toBeNull();
  });
  it("recovers an orphaned active list without silently changing a saved screen", () => {
    const filter = { ...initial, scope: "List · Missing", text: "DIS" };
    const lost = restore(
      JSON.stringify({ ...fresh, filter, screens: [{ name: "Waiting for list", filter, columns: ["price"] }] }),
      new URLSearchParams(),
    );
    expect(lost.filter).toEqual({ ...filter, scope: "All companies" });
    expect(lost.screens[0].filter).toEqual(filter);
  });
  it("keeps precise typed change values including missing, zero and coverage changes", () => {
    const row = {
      ticker: "TEST",
      price: 0,
      value: 1.001,
      method: "DCF",
      state: "open",
      accession: "A",
    } as ScreenRow;
    const frozen = {
      key: "old",
      date: null,
      rows: [
        { ...row, price: null, value: 1.002 },
        { ...row, ticker: "LEFT" },
      ],
    };
    expect(checkpointChanges([row, { ...row, ticker: "NEW" }], frozen)).toEqual([
      { ticker: "TEST", field: "price", before: null, after: 0 },
      { ticker: "TEST", field: "value", before: 1.002, after: 1.001 },
      { ticker: "NEW", field: "new", before: null, after: null },
      { ticker: "LEFT", field: "left", before: null, after: null },
    ]);
  });
});
