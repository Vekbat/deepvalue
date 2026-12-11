// The seven insurer views rendered on the server, inside the kind provider, for each of the 18 saved insurers: each
// renders without throwing, and no NaN, Infinity, "undefined" or "[object Object]" reaches the page.

import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { insurerViews } from "@/components/tabs/insurer";
import type { DataWarning } from "@/data/model";
import { kindWarnings } from "@/workspace/kinds";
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
      expect(text, `${ticker} ${view}`).not.toMatch(/\bNaN\b|\bInfinity\b(?! Property)|\bundefined\b|\[object Object\]|not built yet/);
    }
    expect(errors.mock.calls.map((call) => String(call[0]).slice(0, 200))).toEqual([]);
    errors.mockRestore();
  });

  it("show the combined ratio Hartford's 10-K states for each segment on the underwriting, the overview and the memo", async () => {
    const { snapshot } = insurerCase("HIG");
    const data = await assembleKindWorkspace("insurer", snapshot.financials, snapshot.quote, SOURCES);
    const page = (view: (typeof VIEWS)[number]): string =>
      textOf(renderToStaticMarkup(createElement(Provider, { data }, createElement(insurerViews[view] as ComponentType<{ onOpen?: (view: string) => void }>, { onOpen: () => undefined })))).replace(/\s+/g, " ");
    const underwriting = page("lbo");
    expect(underwriting).toContain("10-K states 88.3% for Business Insurance and 91.9% for Personal Insurance for 2025");
    expect(underwriting).toContain("Combined ratio 88.3 89.9 89.6");
    expect(page("overview")).toContain("The 10-K states a combined ratio of 88.3% for Business Insurance (ours 8.8 points higher) and 91.9% for Personal Insurance (ours 5.2 points higher) for 2025");
    expect(page("overview")).toContain("at a 95.9% whole-company combined ratio (derived)");
    expect(page("memo")).toContain("Combined ratio the 10-K states, Personal Insurance");
  });
});

describe("the overview leaves out an operating company's checks (K10 round 1, decision 9)", () => {
  it("shows none of AMP's checks on current assets and liabilities, cost of revenue or operating income, and says how many it left out", async () => {
    const { snapshot } = insurerCase("AMP");
    const data = await assembleKindWorkspace("insurer", snapshot.financials, snapshot.quote, SOURCES);
    const overview = textOf(renderToStaticMarkup(createElement(Provider, { data }, createElement(insurerViews.overview as ComponentType<{ onOpen?: (view: string) => void }>, { onOpen: () => undefined })))).replace(
      /\s+/g,
      " ",
    );
    for (const words of ["Cost of revenue is not available", "Current assets is not available", "Current liabilities is not available", "Operating income is not reported"]) expect(overview).not.toContain(words);
    // The four amber warnings and the note that no debt is reported.
    expect(overview).toContain("5 checks on statement lines an insurer’s value does not use");
    // The lead's terms fold behind a line that names them on a phone; the line under the figures says what P/E rests on.
    expect(overview).toContain("What this shows, and what ROE, P/B, AOCI and the combined ratio are");
    expect(overview).toContain("The P/E range rests on 7 peers: 3 insurers (PFG, PRU, MET) and 4 companies of another kind (TROW and BEN from the operating companies saved multiples, RJF and SCHW from the banks saved figures)");
    const warning = (line?: string): DataWarning => ({ code: "line-missing", severity: "warning", message: "", ...(line ? { line } : {}) });
    const split = kindWarnings("insurer", [warning("totalCurrentAssets"), warning("revenue"), warning()]);
    expect(split.leftOut.map((w) => w.line)).toEqual(["totalCurrentAssets"]);
    expect(split.shown.map((w) => w.line)).toEqual(["revenue", undefined]);
  });
});

describe("the insurer deals on the page", () => {
  const render = async (ticker: string, view: (typeof VIEWS)[number]): Promise<string> => {
    const { snapshot } = insurerCase(ticker);
    const data = await assembleKindWorkspace("insurer", snapshot.financials, snapshot.quote, SOURCES);
    const html = renderToStaticMarkup(createElement(Provider, { data }, createElement(insurerViews[view] as ComponentType<{ onOpen?: (view: string) => void }>, { onOpen: () => undefined })));
    return textOf(html).replace(/\s+/g, " ");
  };

  it("lead with the P/B of the insurer's own line's deals, their count, line and span from the deals used; never with P/E", async () => {
    const pgr = await render("PGR", "precedents");
    expect(pgr).toMatch(/7 property and casualty deals, 2015 to 2026, paid a median 1\.79x book, which puts/);
    expect(pgr).toContain("7 property and casualty deals, each read from its target s merger filing");
    expect(pgr).toContain("Eight such property and casualty deals sit lower than the kept ones median: XL 1.51x");
    expect(pgr).not.toContain("Phoenix");
    const met = await render("MET", "precedents");
    expect(met).toMatch(/3 life insurer deals, 2015, paid a median 1\.56x book excluding AOCI, which puts/);
    expect(met).not.toMatch(/2015 to 2026|Bowhead|Navigators/);
    expect(met).toContain("A distressed sale: the filing reports");
    expect(met).toContain("Newer life deals are left out");
    for (const page of [pgr, met]) {
      expect(page).toContain("Earnings on");
      expect(page).toContain("so the P/E range is indicative, drawn hatched, and never leads");
    }
    const amp = await render("AMP", "precedents");
    expect(amp).toContain("3 life insurer deals are shown for reference only: Ameriprise Financial earns on fees, and no deal range is drawn on its chart");
    expect(amp).not.toMatch(/paid a median [0-9.]+x earnings/);
  });

  it("draw the line's deal P/B as a bar with its count and span, the deal P/E hatched as indicative, and no deals on Ameriprise's chart", async () => {
    const met = await render("MET", "overview");
    expect(met).toMatch(/Deals price to book excluding AOCI Lower to upper quartile of 3 life insurer deals, 2015 \$/);
    expect(met).toMatch(/Deals price to earnings \(indicative\) Indicative: 2 life insurer deals, 2015, mostly on forward operating or adjusted earnings/);
    expect(met).toContain("A hatched bar is indicative, and its basis says why.");
    const pgr = await render("PGR", "overview");
    expect(pgr).toMatch(/Deals price to book Lower to upper quartile of 7 property and casualty deals, 2015 to 2026 \$/);
    const amp = await render("AMP", "overview");
    expect(amp).not.toMatch(/Deals price to|insurer deals|property and casualty deals \$/);
  });

  it("draws indicative bars hatched", async () => {
    const { snapshot } = insurerCase("MET");
    const data = await assembleKindWorkspace("insurer", snapshot.financials, snapshot.quote, SOURCES);
    const html = renderToStaticMarkup(createElement(Provider, { data }, createElement(insurerViews.overview as ComponentType<{ onOpen?: (view: string) => void }>, { onOpen: () => undefined })));
    expect((html.match(/bar-sample/g) ?? []).length).toBe(1);
  });
});
