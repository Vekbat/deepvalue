// The seven insurer views rendered on the server, inside the kind provider, for each of the 18 saved insurers: each
// renders without throwing, and no NaN, Infinity, "undefined" or "[object Object]" reaches the page.

import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { insurerViews } from "@/components/tabs/insurer";
import { KindProvider } from "@/components/workspace/KindProvider";
import { assembleKindWorkspace } from "@/workspace/kinds/load";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { INSURERS, insurerCase } from "./viewsFixture";

// The kind loader is server-only; the test is the server.
vi.mock("server-only", () => ({}));

const Provider = KindProvider as ComponentType<{ data: KindWorkspaceData; children?: ReactNode }>;
const VIEWS = ["overview", "financials", "comps", "precedents", "dcf", "lbo", "memo"] as const;
const SOURCES = { financials: "Saved SEC filings", prices: "Saved prices", demoFinancials: true, demoPrices: true };

/** The page's text, without tags or attributes. */
const textOf = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");

describe("the insurer views render", () => {
  it.each(INSURERS)("%s: all seven views", async (ticker) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { snapshot } = insurerCase(ticker);
    const data = await assembleKindWorkspace("insurer", snapshot.financials, snapshot.quote, SOURCES);
    for (const view of VIEWS) {
      const View = insurerViews[view] as ComponentType<{ onOpen?: (view: string) => void }>;
      const html = renderToStaticMarkup(createElement(Provider, { data }, createElement(View, { onOpen: () => undefined })));
      const text = textOf(html);
      expect(text.length, `${ticker} ${view} is near empty`).toBeGreaterThan(400);
      expect(text, `${ticker} ${view}`).not.toMatch(/\bNaN\b|\bInfinity\b|\bundefined\b|\[object Object\]|not built yet/);
    }
    expect(errors.mock.calls.map((call) => String(call[0]).slice(0, 200))).toEqual([]);
    errors.mockRestore();
  });
});
