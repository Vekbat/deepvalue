// An issuer withheld for an amended event filing (owner decision D1, Dec 17 2026): the register keeps the amendment's
// own form, and the company page, Memo tab, Terminal row and inspector, and workbook all name it as an amendment: an
// 8-K/A as "8-K/A", an unfamiliar form's amendment (OTHER/A) as "SEC filing amendment". A periodic report's amendment
// never reaches a page: it holds the whole release.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import { filingLabel, filingLink, holdNote, holdReason, holdSummary } from "@/data/universe/filingHolds";
import { buildWorkbook, SHEET } from "@/export/build";
import { findSheet, shown } from "@/export/model";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { MemoTab } from "@/components/tabs/MemoTab";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { adjustedFinancials } from "@/workspace/adjustments";
import { toHistoricalFinancials } from "@/data/model";
import { loadCompany } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { savedMemoFor } from "@/workspace/savedMemos";
import { Inspector } from "@/terminal/Inspector";
import { snapshot } from "@/terminal/data";
import type { ScreenRow } from "@/terminal/catalog";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
// A fixture register: WM withheld for an amended officer notice (8-K/A items 5.02, 9.01), ITW for an amendment of a
// form the queue has no rule for (OTHER/A, as PNW's Form D/A was queued on Dec 15). Every value and accession here is
// a fixture.
const REGISTER = vi.hoisted((): PendingFilings => ({
  schema: 1, asOf: "2026-12-18",
  issuers: [
    { ticker: "ITW", held: { asOf: "2026-12-11", price: 260.12, value: 275.5, method: "DCF", gap: 275.5 / 260.12 - 1 },
      events: [{ symbol: "ITW", event: { cik: "0000049826", accession: "0000049826-26-900021", filed: "2026-12-15",
        accepted: "2026-12-15T20:00:00.000Z", period: "", form: "OTHER/A", items: [], classification: "other" } }] },
    { ticker: "WM", held: { asOf: "2026-12-11", price: 230.4, value: 180.25, method: "DCF", gap: 180.25 / 230.4 - 1 },
      events: [{ symbol: "WM", event: { cik: "0000823768", accession: "0000823768-26-900022", filed: "2026-12-14",
        accepted: "2026-12-14T21:30:00.000Z", period: "2026-12-10", form: "8-K/A", items: ["5.02", "9.01"],
        classification: "other" } }] },
  ],
  releases: [],
}));
vi.mock("@/data/universe/pending-filings.json", () => ({ default: REGISTER }));

const source = resolveDataSources({ DATA_MODE: "demo" });
const [itw, wm] = REGISTER.issuers;
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");

async function page(ticker: string) {
  const loaded = await loadCompany(ticker, source);
  if (!loaded.ok || loaded.kind !== "operating") throw new Error(ticker + " did not open as an operating company");
  const data = loaded.data as WorkspaceData;
  data.savedMemo = await savedMemoFor(ticker).catch(() => undefined);
  const { company, quote, defaults, peerSeed } = data;
  const price = quote?.price ?? null;
  const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
  const results = evaluate(financials, quote, defaults);
  const subject = { ...peerFigures(financials, company.identity.name, "LTM", price), ticker };
  const comps = compsFor(subject, defaults, peerSeed ?? {});
  const precedents = precedentsFor(subject, defaults.deals, price, defaults.investmentsAsCash);
  const book = buildWorkbook({ ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue", generatedOn: "2026-12-18", savedData: true });
  const render = (tab: "overview" | "memo") => {
    const props = { data, children: tab === "overview" ? createElement(OverviewTab, { onOpen: () => {} }) : createElement(MemoTab) };
    return renderToStaticMarkup(createElement(WorkspaceProvider, props));
  };
  return { data, book, render };
}
const inspect = (row: ScreenRow) => renderToStaticMarkup(createElement(Inspector, {
  row, version: "test", filingsTrace: 0, field: "price", trace: 0, date: "2026-12-11", names: {}, cases: [], star: false,
  saveCase: vi.fn(), toggle: vi.fn(),
}));

describe("an issuer withheld for an amended event filing", () => {
  it("is a valid register entry under its own form, as the stage writes it", () => {
    expect(PendingFilings.parse(REGISTER)).toEqual(REGISTER);
    expect(filingLabel(wm.events[0].event)).toBe("8-K/A items 5.02, 9.01 filed Dec 14, 2026 (SEC 0000823768-26-900022)");
    expect(filingLabel(itw.events[0].event)).toBe("SEC filing amendment filed Dec 15, 2026 (SEC 0000049826-26-900021)");
    expect(holdSummary(wm)).toBe("Held at the Dec 11, 2026 published $180.25 (DCF) pending review of an SEC 8-K/A filing.");
    expect(holdSummary(itw)).toBe("Held at the Dec 11, 2026 published $275.50 (DCF) pending review of an SEC filing amendment.");
  });

  for (const [ticker, hold] of [["WM", wm], ["ITW", itw]] as const) {
    const label = filingLabel(hold.events[0].event);
    const link = filingLink(hold.events[0].event);

    it(`names ${ticker}'s amendment on the company page, the Memo tab and the workbook`, async () => {
      const { data, book, render } = await page(ticker);
      expect(data.lens?.filingHold).toEqual(hold);
      expect(data.lens?.withheld).toBe(holdReason(hold));
      const overview = render("overview");
      expect(overview).toContain('data-filing-hold="' + ticker + '"');
      expect(overview).toContain('href="' + link + '"');
      expect(overview).toContain(">" + escape(label) + "</a>");
      expect(render("memo")).toContain(hold.events[0].event.accession);
      const cover = String(shown(findSheet(book, SHEET.cover).cells.get("A3")));
      expect(cover).toBe("Valuation withheld. " + holdReason(hold));
      expect(cover).toContain(label);
    });

    it(`publishes ${ticker}'s Terminal row with no current value, citing the amendment`, { timeout: 120_000 }, async () => {
      const row = (await snapshot()).rows.find((entry) => entry.ticker === ticker)!;
      expect(row).toMatchObject({ state: "review", value: null, method: null, gap: null, note: holdNote(hold) });
      expect(row.note).toContain("Awaiting review: " + label + " " + link + ".");
      const html = inspect(row);
      expect(html).toContain(escape(holdSummary(hold)));
      expect(html).toContain('href="' + link + '"');
    });
  }
});
