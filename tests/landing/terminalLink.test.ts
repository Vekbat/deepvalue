import { describe, expect, it } from "vitest";
import type { ScreenRow } from "@/terminal/catalog";
import { findRows } from "@/terminal/filters";
import { terminalHref } from "@/terminal/marketLink";
import { fresh, restore } from "@/terminal/preferences";

describe("Markets to Terminal", () => {
  const rows = ["A", "AMZN", "MSFT", "AXP", "BRK-B"].map((ticker) => ({ ticker })) as ScreenRow[];
  const personal = {
    ...fresh, stars: ["APD"], columns: ["marketCap", "gap"], sort: "marketCap", desc: true,
    filter: { ...fresh.filter, hideReview: true, text: "chemicals" },
  };

  it.each([["MSFT"], ["BRK-B", "A", "AXP", "MSFT"]].map((symbols) => ({ symbols })))(
    "selects the first ticker and only includes exact matches for $symbols",
    ({ symbols }) => {
      const url = new URL(terminalHref(symbols), "https://example.test");
      expect(url.pathname).toBe("/terminal");
      const state = restore(JSON.stringify(personal), url.searchParams);
      expect(state.selected).toBe(symbols[0]);
      expect(state.filter.symbols).toEqual(symbols);
      expect(state.filter.hideReview).toBe(false);
      expect(findRows(rows, state.filter, {}).map((r) => r.ticker).sort()).toEqual([...symbols].sort());
      expect(state.stars).toEqual(["APD"]);
      expect(state.columns).toEqual(personal.columns);
      expect(state.sort).toBe(personal.sort);
      expect(state.desc).toBe(true);
    },
  );

  it("rejects malformed or oversized member lists without replacing the previous screen", () => {
    for (const symbols of [["../bad"], [], rows.map((row) => row.ticker)]) {
      const url = new URL(terminalHref(symbols), "https://example.test");
      expect(restore(JSON.stringify(personal), url.searchParams)).toEqual(personal);
    }
  });
});
