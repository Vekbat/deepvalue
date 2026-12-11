// The seven parts views rendered on the server, inside the kind provider, for each of the five companies: each renders
// without throwing, no NaN, Infinity, "undefined" or "[object Object]" reaches the page, and a part the filings give
// no figure for reads as not valued, never as zero.

import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { partsViews } from "@/components/tabs/parts";
import { KindProvider } from "@/components/workspace/KindProvider";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { PARTS_TICKERS, partsCase } from "./viewsFixture";

// The kind loader is server-only; the test is the server.
vi.mock("server-only", () => ({}));

const Provider = KindProvider as ComponentType<{ data: KindWorkspaceData; children?: ReactNode }>;
const VIEWS = ["overview", "financials", "comps", "precedents", "dcf", "lbo", "memo"] as const;

/** The page's text, without tags or attributes. */
const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ");

const page = (data: KindWorkspaceData, view: (typeof VIEWS)[number]): string =>
  textOf(renderToStaticMarkup(createElement(Provider, { data }, createElement(partsViews[view] as ComponentType<{ onOpen?: (view: string) => void }>, { onOpen: () => undefined }))));

describe("the parts views render", () => {
  it.each(PARTS_TICKERS)("%s: all seven views", async (ticker) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { data } = await partsCase(ticker);
    for (const view of VIEWS) {
      const text = page(data, view);
      expect(text.length, `${ticker} ${view} is near empty`).toBeGreaterThan(400);
      expect(text, `${ticker} ${view}`).not.toMatch(/\bNaN\b|\bInfinity\b|\bundefined\b|\[object Object\]|not built yet/);
    }
    expect(errors.mock.calls.map((call) => String(call[0]).slice(0, 200))).toEqual([]);
    errors.mockRestore();
  });

  it("show KKR's Global Atlantic valued at nothing, with the reason, on the overview and the sum of the parts", async () => {
    const { data } = await partsCase("KKR");
    for (const view of ["overview", "dcf"] as const) {
      const text = page(data, view);
      expect(text, view).toContain("excluding Global Atlantic (valued at nothing)");
      expect(text, view).toMatch(/Insurance .Global Atlantic.[^$]{0,80}Valued at nothing/);
      expect(text, view).not.toMatch(/\bfloor of\b|is a floor/i);
    }
    expect(page(data, "dcf")).toContain("The sum is not a floor");
  });

  it("keep the words of each manager's cross-check label in its titles (APO: P/FRE (price includes Athene, KKR's Global Atlantic); BX: whose peers' prices include insurers)", async () => {
    const { data } = await partsCase("APO");
    // The page's text drops apostrophes.
    expect(page(data, "dcf")).toContain("P/FRE (price includes Athene, KKR s Global Atlantic) puts Apollo");
    expect(page(data, "comps")).toContain("P/FRE (price includes Athene, KKR s Global Atlantic), which puts");
    const bx = await partsCase("BX");
    expect(page(bx.data, "dcf")).toContain("P/FRE (KKR s price includes Global Atlantic, APO s Athene) puts Blackstone");
  });

  it("give Berkshire its holdings and float on the fourth tab, and the managers a fee business LBO", async () => {
    const brk = await partsCase("BRK-B");
    const holdings = page(brk.data, "lbo");
    expect(holdings).toContain("listed equities");
    expect(holdings).toContain("float");
    expect(holdings).not.toContain("Fee business year by year");
    // The tab is named for what it holds (kindTabs), so no notice explains a manager's name on it.
    expect(holdings).not.toMatch(/tab.s name is the managers/);
    expect(holdings).toContain("What the holdings and float are");
    expect(page(brk.data, "overview")).toContain("Open the holdings and float");
    const bx = await partsCase("BX");
    const lbo = page(bx.data, "lbo");
    expect(lbo).toContain("Entry multiple the target return allows");
    expect(lbo).toContain("Year 5");
    expect(lbo).toContain("What a fee business LBO is");
    expect(page(bx.data, "overview")).toContain("Open the fee business LBO");
  });
});
