// Every surface of every withheld issuer, on a populated register (tests/fixtures/populated-register.json: ITW, APD
// and NWSA operating, JPM a bank, BRK-B a sum of the parts, PGR an insurer, O a REIT, with AAPL and PLD on the filed
// statements). Each held issuer's page, view by view, and its downloaded workbook, sheet by sheet, are compared with
// the same issuer unheld: no current value per share, range, implied price or comparison the unheld valuation shows
// may appear anywhere, as text, a value, a formula or a cached result. The filed statements and the share price may.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import { filingLink, heldValuation, type FilingRegister } from "@/data/universe/filingHolds";
import { buildWorkbook, SHEET } from "@/export/build";
import { buildBankWorkbook, BANK_SHEET } from "@/export/kinds/bank";
import { buildInsurerWorkbook, INSURER_SHEET } from "@/export/kinds/insurer";
import { buildPartsWorkbook, PARTS_SHEET } from "@/export/kinds/parts";
import { buildReitWorkbook, REIT_SHEET } from "@/export/kinds/reit";
import { bankExportInput, insurerExportInput, partsExportInput, reitExportInput } from "@/export/kinds/buttonInputs";
import { shown, type WorkbookModel } from "@/export/model";
import { Workspace } from "@/components/workspace/Workspace";
import { KindWorkspace } from "@/components/workspace/KindWorkspace";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { MemoTab } from "@/components/tabs/MemoTab";
import { PrecedentsTab } from "@/components/tabs/PrecedentsTab";
import { adjustedFinancials } from "@/workspace/adjustments";
import { toHistoricalFinancials } from "@/data/model";
import { loadCompany } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { companySources } from "@/export/market";
import { specFor } from "@/workspace/kinds";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { perShare } from "@/workspace/format";
import { Inspector } from "@/terminal/Inspector";
import { research, snapshot, terminalRows } from "@/terminal/data";
import { attribution } from "@/terminal/attributionEngine";
import { coverageWorkbook } from "@/terminal/coverageExport";
import { initial } from "@/terminal/filters";
import type { ScreenRow } from "@/terminal/catalog";
import { modelRows } from "@/components/landing/screenData";
import { filingLabel, holdNote } from "@/data/universe/filingHolds";
import populated from "../fixtures/populated-register.json";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("../fixtures/populated-register.json")).default }));

const REGISTER = populated as FilingRegister;
const source = resolveDataSources({ DATA_MODE: "demo" });
const VIEWS = ["overview", "financials", "comps", "precedents", "dcf", "lbo", "memo"] as const;
/** Every per-share figure a page shows, as the page formats it ("$1,234.56"). */
const FIGURE = /(?:US)?\$\s?\d{1,3}(?:,\d{3})*\.\d{2}/g;
const figures = (html: string) => new Set(html.match(FIGURE) ?? []);
const cents = (value: number) => Math.round(value * 100);
const PER_SHARE_FORMAT = /"[^"]*"#,##0\.00/;

type Book = { book: WorkbookModel; kept: string[] };
/** Each number a sheet holds: a constant or a formula's cached result. */
function numbers(book: WorkbookModel, only?: (name: string) => boolean) {
  const out: { sheet: string; at: string; value: number; perShare: boolean }[] = [];
  for (const sheet of book.sheets) {
    if (only && !only(sheet.name)) continue;
    for (const [at, cell] of sheet.cells) {
      const value = shown(cell);
      if (typeof value === "number" && Number.isFinite(value)) out.push({ sheet: sheet.name, at, value, perShare: PER_SHARE_FORMAT.test(cell.style?.numFmt ?? "") });
    }
  }
  return out;
}
const strings = (book: WorkbookModel) => book.sheets.flatMap((sheet) => [...sheet.cells.values()].map((cell) => shown(cell)).filter((v): v is string => typeof v === "string"));

/**
 * The current valuation as the unheld workbook exports it: every per-share figure on a sheet the held workbook leaves
 * out, and on the cover, less the share price, the 52-week range and anything the filed sheets also state.
 */
function valuationFigures(unheld: Book, allowed: number[]): Set<number> {
  const kept = new Set(unheld.kept);
  const filed = new Set(numbers(unheld.book, (name) => kept.has(name) && name !== "Cover").map((n) => cents(n.value)));
  const allow = new Set(allowed.map(cents));
  return new Set(numbers(unheld.book, (name) => !kept.has(name) || name === "Cover")
    .filter((n) => n.perShare && Math.abs(n.value) >= 1)
    .map((n) => cents(n.value))
    .filter((c) => !filed.has(c) && !allow.has(c)));
}

/** Checks a held workbook against the unheld one, and its page against the unheld page. */
function scan(name: string, held: { book: Book; pages: Record<string, string> }, unheld: { book: Book; pages: Record<string, string> },
  allowed: number[], headline: number) {
  const values = valuationFigures(unheld.book, allowed);
  // The comparison is meaningful: the current headline is among the figures the unheld workbook exports.
  expect(values.has(cents(headline)), name + " headline " + headline).toBe(true);

  // The workbook: only the cover, the filed sheets and the notes; no number on any sheet is a current valuation.
  expect(held.book.book.sheets.map((s) => s.name), name).toEqual(held.book.kept);
  const leaks = numbers(held.book.book).filter((n) => values.has(cents(n.value)));
  expect(leaks, name + " workbook").toEqual([]);
  const words = strings(held.book.book).filter((text) => [...values].some((c) => text.includes(perShare(c / 100))));
  expect(words, name + " workbook text").toEqual([]);
  // Every formula resolves on a sheet the workbook has, to a value, never an error.
  const sheets = new Set(held.book.book.sheets.map((s) => s.name));
  for (const sheet of held.book.book.sheets) for (const [at, cell] of sheet.cells) {
    if (!cell.formula) continue;
    for (const ref of cell.formula.matchAll(/'((?:[^']|'')+)'!/g)) expect(sheets.has(ref[1]!.replaceAll("''", "'")), `${name} ${sheet.name}!${at}`).toBe(true);
    expect(String(cell.result ?? ""), `${name} ${sheet.name}!${at}`).not.toMatch(/^#/);
  }
  // The filed sheets are the unheld workbook's, cell for cell: the hold changes nothing on them.
  for (const sheet of held.book.kept.filter((s) => s !== "Cover" && !/Notes/.test(s))) {
    const before = unheld.book.book.sheets.find((s) => s.name === sheet)!;
    const after = held.book.book.sheets.find((s) => s.name === sheet)!;
    expect([...after.cells.entries()], name + " " + sheet).toEqual([...before.cells.entries()]);
  }

  // The page: no per-share figure the unheld valuation views show appears on any held view, unless the unheld
  // Financials view shows it too (a filed figure such as earnings per share) or it is the price or its range.
  const filedFigures = figures(unheld.pages.financials!);
  const allowedFigures = new Set(allowed.map((v) => perShare(v)));
  const valuation = new Set(Object.entries(unheld.pages).filter(([view]) => view !== "financials").flatMap(([, html]) => [...figures(html)])
    .filter((f) => !filedFigures.has(f) && !allowedFigures.has(f)));
  for (const c of values) valuation.add(perShare(c / 100));
  expect(valuation.has(perShare(headline)), name + " page headline").toBe(true);
  if (process.env.SCAN_DEBUG) process.stderr.write(`${name}: ${values.size} workbook figures, ${valuation.size} page figures; held pages ${Object.values(held.pages).map((h) => h.length).join("/")}; unheld ${Object.values(unheld.pages).map((h) => h.length).join("/")}\n`);
  for (const [view, html] of Object.entries(held.pages)) {
    expect([...figures(html)].filter((f) => valuation.has(f)), name + " " + view).toEqual([]);
    expect(html, name + " " + view).not.toMatch(/diagnostic/i);
  }
}

async function operating(ticker: string) {
  const build = async (holds: boolean) => {
    const loaded = await loadCompany(ticker, source, { holds });
    if (!loaded.ok || loaded.kind !== "operating") throw new Error(ticker + " did not open as an operating company");
    const data = loaded.data as WorkspaceData;
    const { company, quote, defaults, peerSeed } = data;
    const price = quote?.price ?? null;
    const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
    const results = evaluate(financials, quote, defaults);
    const subject = { ...peerFigures(financials, company.identity.name, "LTM", price), ticker };
    const comps = compsFor(subject, defaults, peerSeed ?? {});
    const precedents = precedentsFor(subject, defaults.deals, price, defaults.investmentsAsCash);
    const book = buildWorkbook({
      ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue", generatedOn: "2026-12-11",
      savedData: true, marketSources: companySources(data.sources, company, quote, comps.peers),
    });
    // The Memo and Precedents tabs load on demand, so a static render of the page shows their placeholder: each is
    // rendered in its provider as well, where the page would show it (a held page shows no Precedents tab at all).
    const direct = (tab: () => unknown) => {
      const props = { data, children: createElement(tab as never) };
      return renderToStaticMarkup(createElement(WorkspaceProvider, props));
    };
    const pages = Object.fromEntries(VIEWS.map((view) => [view, renderToStaticMarkup(createElement(Workspace, { data, initialView: view })) +
      (view === "memo" ? direct(MemoTab) : view === "precedents" && !holds ? direct(PrecedentsTab) : "")]));
    return { data, results, book: { book, kept: holds ? [SHEET.cover, SHEET.assumptions, SHEET.financials, SHEET.notes] : [SHEET.assumptions, SHEET.financials] }, pages };
  };
  return { held: await build(true), unheld: await build(false) };
}

const KIND_BOOK = {
  bank: [buildBankWorkbook, bankExportInput, [BANK_SHEET.lines, BANK_SHEET.financials], BANK_SHEET.notes],
  insurer: [buildInsurerWorkbook, insurerExportInput, [INSURER_SHEET.lines, INSURER_SHEET.financials], INSURER_SHEET.notes],
  parts: [buildPartsWorkbook, partsExportInput, [PARTS_SHEET.segments, PARTS_SHEET.financials], PARTS_SHEET.notes],
  reit: [buildReitWorkbook, reitExportInput, [REIT_SHEET.lines, REIT_SHEET.financials], REIT_SHEET.notes],
} as const;

async function kind(ticker: string) {
  const build = async (holds: boolean) => {
    const loaded = await loadCompany(ticker, source, { holds });
    if (!loaded.ok || loaded.kind === "operating") throw new Error(ticker + " did not open as a specialist");
    const data = loaded.data as KindWorkspaceData;
    const spec = specFor(data.kind);
    const results = spec.evaluate(data.company, data.quote, data.defaults.settings, data.context);
    const page = { kind: data.kind, company: data.company, quote: data.quote, results, context: data.context, notes: data.defaults.notes,
      defaults: data.defaults, referenceNotes: data.referenceNotes, sources: data.sources, filingHold: data.filingHold, filedReleases: data.filedReleases };
    const [workbook, input, filed, notes] = KIND_BOOK[data.kind as keyof typeof KIND_BOOK];
    const book = (workbook as unknown as (input: unknown) => WorkbookModel)((input as unknown as (page: unknown, on: string) => unknown)(page, "2026-12-11"));
    const pages = Object.fromEntries(VIEWS.map((view) => [view, renderToStaticMarkup(createElement(KindWorkspace, { data, initialView: view }))]));
    return { data, results, head: spec.headline(results), book: { book, kept: holds ? ["Cover", ...filed, notes] : [...filed] }, pages };
  };
  return { held: await build(true), unheld: await build(false) };
}

const allowedPrices = (quote: { price: number; yearLow?: number | null; yearHigh?: number | null } | null, held: { price: number | null; value: number | null } | null) =>
  [quote?.price, quote?.yearLow, quote?.yearHigh, held?.price, held?.value].filter((v): v is number => typeof v === "number");

describe("a populated register withholds every current valuation", () => {
  for (const ticker of ["ITW", "APD", "NWSA"]) {
    it(ticker + ": every view and every workbook sheet (operating)", { timeout: 180_000 }, async () => {
      const { held, unheld } = await operating(ticker);
      const hold = REGISTER.issuers.find((i) => i.ticker === ticker)!;
      expect(held.data.lens?.filingHold).toEqual(hold);
      expect(unheld.data.lens?.filingHold).toBeUndefined();
      for (const view of ["comps", "precedents", "dcf", "lbo"]) expect(held.pages[view], view).toContain(`data-held-view="${view}"`);
      for (const view of VIEWS) {
        expect(held.pages[view], view).toContain(escapeHtml(heldValuation(hold.held)));
        for (const { event } of hold.events) expect(held.pages[view], view).toContain('href="' + filingLink(event) + '"');
      }
      expect(held.pages.memo).toContain("Current model brief");
      expect(held.pages.memo).not.toContain("Write with AI");
      // The universe's review line names this week's headline: not on a held page.
      expect(held.data.lens?.review ?? null).toBeNull();
      scan(ticker, held, unheld, allowedPrices(held.data.quote, hold.held), unheld.results.dcf.base.impliedSharePrice);
    });
  }

  for (const ticker of ["JPM", "BRK-B", "PGR", "O"]) {
    it(ticker + ": every view and every workbook sheet (specialist)", { timeout: 180_000 }, async () => {
      const { held, unheld } = await kind(ticker);
      const hold = REGISTER.issuers.find((i) => i.ticker === ticker)!;
      expect(held.data.filingHold).toEqual(hold);
      expect(unheld.data.filingHold).toBeUndefined();
      for (const view of ["overview", "comps", "precedents", "dcf", "lbo"]) expect(held.pages[view], view).toContain(`data-held-view="${view}"`);
      expect(held.pages.memo).not.toContain("Full model evidence");
      expect(held.data.coverage?.review ?? null).toBeNull();
      expect(unheld.head.perShare).not.toBeNull();
      scan(ticker, held, unheld, allowedPrices(held.data.quote, hold.held), unheld.head.perShare!);
    });
  }
});

describe("the Terminal on a populated register", () => {
  const inspect = (row: ScreenRow) => renderToStaticMarkup(createElement(Inspector, {
    row, version: "test", filingsTrace: 0, field: "price", trace: 0, date: "2026-12-11", names: {}, cases: [], star: false,
    saveCase: vi.fn(), toggle: vi.fn(),
  }));

  it("publishes each held row with no current value, linking every filing, and exports each filing in full", { timeout: 180_000 }, async () => {
    const data = await snapshot();
    const models = new Map((await modelRows()).map((row) => [row.ticker, row]));
    const held = REGISTER.issuers.map((hold) => ({ hold, row: data.rows.find((r) => r.ticker === hold.ticker)! }));
    for (const { hold, row } of held) {
      expect(row, hold.ticker).toMatchObject({ state: "review", value: null, method: null, gap: null, note: holdNote(hold) });
      if (row.valuation) expect(row.valuation, hold.ticker).toMatchObject({ dcf: null, evEbitda: null, priceEarnings: null });
      expect(row.dispersion ?? null, hold.ticker).toBeNull();
      const html = inspect(row);
      // Each filing is a link a keyboard reaches, opening the SEC index page in a new tab.
      for (const { event } of hold.events) {
        expect(html, hold.ticker).toContain(`<a href="${filingLink(event)}" rel="noopener noreferrer" target="_blank">`);
        expect(html, hold.ticker).toContain(escapeHtml(filingLabel(event)));
      }
      const model = models.get(hold.ticker)!;
      expect(model.value, hold.ticker).not.toBeNull();
      expect(html, hold.ticker).not.toContain(perShare(model.value!));
    }

    // The coverage export: a column citing every filing a held row waits on, and one for each release on the filed
    // statements; neither the value nor the gap of a held row is exported.
    const tickers = [...REGISTER.issuers.map((i) => i.ticker), "AAPL", "MSFT"];
    const rows = terminalRows(tickers.map((ticker) => data.rows.find((r) => r.ticker === ticker)!));
    const file = coverageWorkbook({ data, rows, columns: [], filter: initial, sort: "ticker", desc: false }, "https://example.test");
    const [header, ...records] = file.records as unknown[][];
    const column = (name: string) => header!.indexOf(name);
    expect(column("Withheld pending SEC review")).toBeGreaterThan(-1);
    for (const [i, ticker] of tickers.entries()) {
      const record = records[i]!;
      const hold = REGISTER.issuers.find((h) => h.ticker === ticker);
      const release = REGISTER.releases.find((r) => r.ticker === ticker);
      expect(record[column("Withheld pending SEC review")] ?? null, ticker).toBe(hold ? hold.events.map(({ event }) => filingLabel(event) + " " + filingLink(event)).join("; ") : null);
      expect(record[column("SEC filing noted on filed statements")] ?? null, ticker).toBe(release ? filingLabel(release.event) + " " + filingLink(release.event) : null);
      if (hold) {
        const model = models.get(ticker)!;
        const values = [model.value, model.valuation?.dcf, model.valuation?.evEbitda].filter((v): v is number => typeof v === "number");
        expect(record.filter((cell) => typeof cell === "number" && values.some((v) => Math.abs(v - cell) < 0.005)), ticker).toEqual([]);
      }
    }
  });

  it("publishes no peer test or attribution for a held issuer, and still measures its model offline", { timeout: 60_000 }, async () => {
    for (const ticker of ["APD", "ITW"]) {
      expect((await research(ticker))?.peers, ticker).toBeNull();
      expect(await attribution(ticker), ticker).toBeNull();
      expect((await research(ticker, { holds: false }))?.peers?.sets.length, ticker).toBeGreaterThan(0);
      const model = await attribution(ticker, undefined, { holds: false });
      expect(model?.downside, ticker).toBeTruthy();
      expect(model?.upside, ticker).toBeTruthy();
    }
  });
});

function escapeHtml(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");
}
