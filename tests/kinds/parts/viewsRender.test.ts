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

  it("show KKR's Global Atlantic and carry as not valued, with the reason, on the overview and the sum of the parts", async () => {
    const { data, results } = await partsCase("KKR");
    const unvalued = results.valuation.parts.filter((part) => part.included && part.value === null);
    expect(unvalued.map((part) => part.id).sort()).toEqual(["insurance", "performanceFees"]);
    for (const view of ["overview", "dcf"] as const) {
      const text = page(data, view);
      for (const part of unvalued) expect(text, `${view}: ${part.label}`).toMatch(new RegExp(`${part.label.replace(/[()]/g, ".")}[^$]{0,80}Not valued`));
      expect(text).toContain("never counted as zero");
    }
  });

  it("give Berkshire its holdings and float on the fourth tab, and the managers a fee business LBO", async () => {
    const brk = await partsCase("BRK-B");
    const holdings = page(brk.data, "lbo");
    expect(holdings).toContain("listed equities");
    expect(holdings).toContain("float");
    expect(holdings).not.toContain("Fee business year by year");
    const bx = await partsCase("BX");
    const lbo = page(bx.data, "lbo");
    expect(lbo).toContain("Entry multiple the target return allows");
    expect(lbo).toContain("Year 5");
  });
});
