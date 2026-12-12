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

  it("show KKR's Global Atlantic excluded, with the reason, on the overview and the sum of the parts", async () => {
    const { data } = await partsCase("KKR");
    for (const view of ["overview", "dcf"] as const) {
      const text = page(data, view);
      expect(text, view).toContain("excluding Global Atlantic");
      expect(text, view).toMatch(/Insurance .Global Atlantic.[^$]{0,80}Unresolved/);
      expect(text, view).not.toMatch(/\bfloor of\b|is a floor/i);
    }
    expect(page(data, "dcf")).toContain("Global Atlantic book of $11,984.661m");
    expect(page(data, "dcf")).not.toContain("Value against the price");
  });

  it("show KKR's investments bridge on the sum of the parts, with what the filing leaves unsplit, how to take it out and that KKR is under review, and no bridge for the others", async () => {
    const { data } = await partsCase("KKR");
    const text = page(data, "dcf");
    expect(text).toContain("The $14,311 million of investments do not bridge to the filing s $8,902 million: $5,067 million is not split by the filing");
    expect(text).toMatch(/Less the rest of Impact of Consolidation and Other, not split by the filing \(5,067\) Not known: the filing does not split it Investments - Asset Management Segment \(MD A\) 8,902/);
    expect(text).toMatch(/do not bridge to the filing s 8,902\.3m Investments - Asset Management Segment at 2026-09-30: 5,066\.7m/);
    expect(text).toContain(
      "The 5,066.7m is inside the 14,310.7m of investments valued, at book: to take it out, set the balance-sheet investments multiple to 0.65x (9,244.0m ÷ 14,310.7m), which lowers the value by $5.52 a share. Until the filing names every line, the company is under review.",
    );
    expect(text).not.toMatch(/not shipped|stays pending/);
    expect(text).not.toMatch(/Fee-related earnings multiple the price implies \(an upper bound\)/);
    for (const ticker of ["BX", "APO", "ARES", "BRK-B"]) expect(page((await partsCase(ticker)).data, "dcf"), ticker).not.toContain("Investments - Asset Management Segment");
  });

  it("keep each manager's cross-check titles to one claim, the insurers in one note (design fix 6)", async () => {
    const { data } = await partsCase("APO");
    // The page's text drops apostrophes.
    expect(page(data, "dcf")).toMatch(/Cross-check: the other managers P\/FRE puts Apollo[^.]* at \$[\d.]+ to \$[\d.]+ a share, against \$[\d.]+ for its parts/);
    expect(page(data, "comps")).toMatch(/The other managers P\/FRE of [\d.]+x to [\d.]+x puts Apollo/);
    expect(page(data, "dcf")).toContain("APO s price pays for Athene and KKR s for Global Atlantic, as well as their fee businesses");
    const bx = await partsCase("BX");
    expect(page(bx.data, "overview")).toContain("APO s price pays for Athene and KKR s for Global Atlantic, as well as their fee businesses");
    for (const view of ["overview", "dcf", "comps"] as const) expect(page(bx.data, view), view).not.toMatch(/P\/FRE \(|P \/ FRE \(/);
  });

  it("define each term once in plain words in the Overview and Comps leads (design fix 7)", async () => {
    for (const ticker of ["BX", "KKR", "APO", "ARES", "BRK-B"]) {
      const { data } = await partsCase(ticker);
      for (const view of ["overview", "comps"] as const) {
        const text = page(data, view);
        expect(text, `${ticker} ${view}`).toContain("EV/EBITDA is a business s value, debt included");
        if (ticker === "BRK-B") {
          expect(text, view).toContain("The float is the premiums the insurers hold before they pay claims");
          expect(text, view).not.toContain("Fee-related earnings (FRE) are");
        } else {
          expect(text, `${ticker} ${view}`).toContain("Fee-related earnings (FRE) are the profit a manager makes");
          expect(text, `${ticker} ${view}`).toContain("price to fee-related earnings (P / FRE) is");
          expect(text, `${ticker} ${view}`).toContain("Carried interest is the manager s share of its funds gains");
          expect(text, `${ticker} ${view}`).toContain("the performance-fee haircut is");
          expect(text.includes("Exchangeable units are units of the operating partnership"), `${ticker} ${view}`).toBe(ticker === "BX" || ticker === "ARES");
          expect(text.includes("AOCI (accumulated other comprehensive income) is"), `${ticker} ${view}`).toBe(ticker === "KKR" || ticker === "APO");
        }
      }
    }
  });

  it("write title amounts in the tables' unit, as KO's titles do (design fix 10)", async () => {
    for (const ticker of ["BX", "BRK-B"]) {
      const { data } = await partsCase(ticker);
      expect(page(data, "overview"), ticker).toMatch(/parts add to \$\d{1,3}(,\d{3})+ million;/);
      expect(page(data, "dcf"), ticker).toMatch(/From \$\d{1,3}(,\d{3})+ million of parts to \$\d{1,3}(,\d{3})+ million of equity/);
      expect(page(data, "financials"), ticker).toMatch(/Total assets of \$\d{1,3}(,\d{3})+ million, consolidated/);
      for (const view of ["overview", "dcf", "financials", "lbo", "memo"] as const) expect(page(data, view), `${ticker} ${view}`).not.toMatch(/\$[\d.,]+ ?(billion|bn)\b(?! at)/);
    }
  });

  it("say once on Berkshire's Comps that no company is like it, with no P / FRE column and its utilities folded (design fix 11)", async () => {
    const { data } = await partsCase("BRK-B");
    const text = page(data, "comps");
    expect(text.match(/No company is like Berkshire/g)?.length).toBe(1);
    expect(text).toMatch(/Berkshire Hathaway s price to book is 1\.\d\dx; there is no peer range to set against it/);
    expect(text).not.toContain("P / FRE");
    expect(text).toContain("Show all 25");
    const bx = await partsCase("BX");
    expect(page(bx.data, "comps")).toContain("P / FRE");
  });

  it("title Berkshire's grid and cross-check in plain sentences (design fix 13)", async () => {
    const brk = page((await partsCase("BRK-B")).data, "dcf");
    expect(brk).toMatch(/Each 0\.1 step in the scale on the operating multiples moves the value \$\d+\.\d\d a share; each 5-point step in the tax rate on the listed gain, \$\d+\.\d\d/);
    expect(brk).toContain("The headline range is the inner square, scaled 0.9 to 1.1 times.");
    expect(brk).toMatch(/Berkshire Hathaway s price to book is 1\.\d\dx, against \$527\.98 for its parts/);
    expect(brk).not.toMatch(/Cross-check: No company|× 0\.9/);
    const bx = page((await partsCase("BX")).data, "dcf");
    expect(bx).toMatch(/Each 1\.00x step in the FRE multiple moves the value \$\d+\.\d\d a share; each 10-point step in the performance fee haircut, \$\d+\.\d\d/);
  });

  it("link the Precedents notice's sum of the parts to its tab, and say what each family's headline rests on (design fix 18)", async () => {
    // A conglomerate has no deal and keeps the notice; an alternative manager lists the saved manager deal.
    const brk = renderToStaticMarkup(createElement(Provider, { data: (await partsCase("BRK-B")).data }, createElement(partsViews.precedents)));
    expect(brk).toMatch(/<a href="\?view=dcf"[^>]*>sum of the parts<\/a>/);
    expect(page((await partsCase("BRK-B")).data, "precedents")).toContain("they rest on the sum of the parts alone.");
    expect(page((await partsCase("BRK-B")).data, "precedents")).toContain("No deal fits a conglomerate of this kind");
    for (const ticker of ["BX", "KKR", "APO", "ARES"]) {
      const text = page((await partsCase(ticker)).data, "precedents");
      expect(text, ticker).toContain("1 asset manager deal, read from its target s merger filing");
      expect(text, ticker).toContain("Financial Engines");
      expect(text, ticker).toContain("the sum of the parts does not use them");
      expect(text, ticker).not.toContain("No verified");
    }
  });

  it("value Athene on the life insurers' median and say so on every APO view, with no text left from the fallback (parts round 4)", async () => {
    const { data } = await partsCase("APO");
    const all = VIEWS.map((view) => page(data, view)).join(" ");
    for (const stale of [/no premium/i, /fewer than 3 life insurers/i, /premium over book/i, /premium for Athene over/i, /this branch/i, /fresh review/i, /until they are saved/i]) expect(all).not.toMatch(stale);
    const value = page(data, "dcf");
    expect(value).toContain("P/B ex-AOCI 1.40x: the median of 5 life insurers (PRU 1.11x, PFG 1.40x, MET 1.40x, GL 1.45x, AFL 2.30x; see Comps), not an estimate of Athene s own multiple.");
    expect(value).toContain("Each 0.1x moves the value $3.08 a share (0.1 × the 18,171m book ÷ 590.7m shares).");
    // Spread related earnings are before tax: after tax at Apollo's own effective rate for fiscal 2025 (1,276m ÷ 6,677m, both tagged), then at the P/E.
    expect(value).toContain(
      "Earnings view (a cross-check, not added): the segment s earnings, 3,305m, are before tax; at 19.1%, its own effective rate for fiscal 2025 (income tax 1,276m ÷ pre-tax income 6,677m, both tagged in its 10-K), 2,673.4m after tax, × 11.89x (the median P/E of 5 life insurers, 11.89x) = 31,798.6m.",
    );
    expect(value).toContain("Fee-related earnings multiple the price implies (includes Athene s premium over 1.40x)");
    expect(value).toContain("KKR s Global Atlantic is excluded from KKR s subtotal while APO s Athene is valued at the life insurers median P/B ex-AOCI, 1.40x, so the two are not like for like.");
    const comps = page(data, "comps");
    expect(comps).toContain("The life insurers median, not an estimate of Athene s own multiple: they range from 1.11x (PRU) to 2.30x (AFL), and each 0.1x moves the value $3.08 a share.");
    expect(comps).toContain("Each 0.1x of the multiple, a share");
    for (const view of ["overview", "comps"] as const) {
      expect(page(data, view), view).toMatch(
        /Spread related earnings \(SRE\), Athene s measure, are in Apollo s 10-K\s+a component of Segment Income that is used to assess the performance of the Retirement Services segment, excluding certain market volatility/,
      );
    }
    expect(page(data, "memo")).toMatch(/Retirement Services \(Athene\): earnings view after tax, a cross-check \(not added\) \$31,799 million/);
    // Only Apollo's page carries Apollo's definition of its measure.
    const kkr = (await partsCase("KKR")).data;
    expect(page(kkr, "overview")).not.toContain("Spread related earnings");
    // KKR reads APO's implied multiple as re-saved with Athene at 1.40x (round 4b), and says so; nothing says book.
    expect(VIEWS.map((view) => page(kkr, view)).join(" ")).not.toMatch(/premium over book/i);
    expect(page(kkr, "comps")).toContain("APO: includes Athene s premium or discount over 1.40x");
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
