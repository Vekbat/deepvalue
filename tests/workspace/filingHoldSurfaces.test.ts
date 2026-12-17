// Every surface of a withheld issuer and of an issuer with an earnings release on its filed statements, from one
// committed register (src/data/universe/pending-filings.json, replaced here by a fixture): the company page, the
// Terminal, the Memo tab and the workbook. A held issuer shows its last published value and the cited filing, never a
// current value; the workbook states the same words as the page. A noted release changes no value.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import {
  filingLink, heldValuation, holdExpiry, holdNote, holdReason, holdSummary, releaseNote, statementBasis,
  type FilingRegister,
} from "@/data/universe/filingHolds";
import { buildWorkbook, SHEET } from "@/export/build";
import { buildBankWorkbook } from "@/export/kinds/bank";
import { buildReitWorkbook } from "@/export/kinds/reit";
import { bankExportInput, reitExportInput } from "@/export/kinds/buttonInputs";
import { findSheet, shown, type WorkbookModel } from "@/export/model";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { MemoTab } from "@/components/tabs/MemoTab";
import { FiledReleaseNotice } from "@/components/ui/FiledReleaseNotice";
import { FilingHoldNotice } from "@/components/ui/FilingHoldNotice";
import { KindWorkspace } from "@/components/workspace/KindWorkspace";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { adjustedFinancials } from "@/workspace/adjustments";
import { toHistoricalFinancials } from "@/data/model";
import { loadCompany } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { savedMemoFor } from "@/workspace/savedMemos";
import { specFor } from "@/workspace/kinds";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { Inspector } from "@/terminal/Inspector";
import { snapshot } from "@/terminal/data";
import type { ScreenRow } from "@/terminal/catalog";
import { modelRows } from "@/components/landing/screenData";

vi.mock("server-only", () => ({}));
// The page's rail searches through the app router, which a static render has no instance of.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
// A fixture register: ITW (operating) and JPM (bank) withheld at their Dec 11 values; AAPL (operating) and PLD (REIT)
// with a plain earnings release on the filed statements. Every value and accession here is a fixture.
const REGISTER = vi.hoisted((): FilingRegister => {
  const event = (cik: string, n: string, items: string[]) => ({ cik, accession: cik + "-26-" + n, filed: "2026-12-15",
    form: "8-K", items, classification: "results" });
  return {
    schema: 1, asOf: "2026-12-18",
    issuers: [
      { ticker: "ITW", held: { asOf: "2026-12-11", price: 260.12, value: 275.5, method: "DCF", gap: 275.5 / 260.12 - 1 },
        events: [{ symbol: "ITW", event: event("0000049826", "900001", ["2.02", "7.01", "9.01"]) }] },
      { ticker: "JPM", held: { asOf: "2026-12-11", price: 301.4, value: 288.75, method: "Excess return", gap: 288.75 / 301.4 - 1 },
        events: [{ symbol: "JPM", event: event("0000019617", "900002", ["8.01"]) }] },
    ],
    releases: [
      { ticker: "ITW", symbol: "ITW", event: event("0000049826", "900005", ["8.01"]) },
      { ticker: "JPM", symbol: "JPM", event: event("0000019617", "900006", ["2.02"]) },
      { ticker: "AAPL", symbol: "AAPL", event: event("0000320193", "900003", ["2.02", "9.01"]) },
      { ticker: "PLD", symbol: "PLD", event: event("0001045609", "900004", ["2.02", "9.01"]) },
    ],
  };
});
vi.mock("@/data/universe/pending-filings.json", () => ({ default: REGISTER }));

const source = resolveDataSources({ DATA_MODE: "demo" });
const [itw, jpm] = REGISTER.issuers;
const [itwNote, jpmNote, aapl, pld] = REGISTER.releases;
const cell = (book: WorkbookModel, sheet: string, at: string) => shown(findSheet(book, sheet).cells.get(at));
const texts = (book: WorkbookModel, sheet: string) => [...findSheet(book, sheet).cells.values()].map((c) => String(shown(c) ?? ""));

async function operating(ticker: string) {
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
  const book = buildWorkbook({ ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue", generatedOn: "2026-12-11", savedData: true });
  const render = (tab: "overview" | "memo") => {
    const props = { data, children: tab === "overview" ? createElement(OverviewTab, { onOpen: () => {} }) : createElement(MemoTab) };
    return renderToStaticMarkup(createElement(WorkspaceProvider, props));
  };
  return { data, book, render };
}

async function kind(ticker: string) {
  const loaded = await loadCompany(ticker, source);
  if (!loaded.ok || loaded.kind === "operating") throw new Error(ticker + " did not open as a specialist");
  const data = loaded.data as KindWorkspaceData;
  data.savedMemo = await savedMemoFor(ticker).catch(() => undefined);
  const spec = specFor(data.kind);
  const results = spec.evaluate(data.company, data.quote, data.defaults.settings, data.context);
  const page = { kind: data.kind, company: data.company, quote: data.quote, results, context: data.context, notes: data.defaults.notes,
    defaults: data.defaults, referenceNotes: data.referenceNotes, sources: data.sources, filingHold: data.filingHold, filedReleases: data.filedReleases };
  const render = (view: string) => renderToStaticMarkup(createElement(KindWorkspace, { data, initialView: view }));
  return { data, page, results, render };
}

const terminal = async (ticker: string) => (await snapshot()).rows.find((row) => row.ticker === ticker)!;
const inspect = (row: ScreenRow) => renderToStaticMarkup(createElement(Inspector, {
  row, version: "test", filingsTrace: 0, field: "price", trace: 0, date: "2026-12-11", names: {}, cases: [], star: false,
  saveCase: vi.fn(), toggle: vi.fn(),
}));
// The page escapes "&" and quotes; compare against what the markup shows.
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");

it("prioritizes a hold over a separate noted filing across the page, Inspector and Cover", async () => {
  const op = await operating("ITW");
  const bank = await kind("JPM");
  expect(op.data.lens?.filedReleases).toBeUndefined();
  expect(bank.data.filedReleases).toBeUndefined();
  const bankBook = buildBankWorkbook(bankExportInput({ ...bank.page, filedReleases: [jpmNote] } as never, "2026-12-11"));
  for (const [hold, note, page, book] of [
    [itw, itwNote, op.render("overview"), op.book],
    [jpm, jpmNote, bank.render("overview"), bankBook],
  ] as const) {
    const inspector = inspect(await terminal(hold.ticker));
    expect(inspector).toContain("ending on or after the filing.");
    for (const text of [page, inspector, texts(book, "Cover").join(" ")]) {
      expect(text).toContain(hold.events[0].event.accession);
      expect(text).not.toContain(note.event.accession);
      expect(text).not.toContain("Values use the filed statements");
    }
  }
}, 120_000);

describe("a withheld operating issuer (ITW)", async () => {
  const { data, book, render } = await operating("ITW");
  const accession = itw.events[0].event.accession;

  it("withholds the valuation with the cited reason on the company page and the Memo tab", () => {
    expect(data.lens?.filingHold).toEqual(itw);
    expect(data.lens?.withheld).toBe(holdReason(itw));
    const overview = render("overview");
    expect(overview).toContain('data-filing-hold="ITW"');
    expect(overview).toContain("withhold the valuation for this filing");
    expect(overview).toContain("Valuation held at last published values");
    expect(overview).toContain(escape(heldValuation(itw.held)));
    expect(overview).toContain('href="' + filingLink(itw.events[0].event) + '"');
    // No diagnostic valuation is offered: the action opens the filed statements.
    expect(overview).toContain("Open the filed statements");
    expect(overview).not.toMatch(/diagnostic/i);
    const memo = render("memo");
    expect(memo).toContain(accession);
    expect(memo).toContain("Current model brief");
    expect(memo).not.toMatch(/DCF value per share|Value per share on|base case DCF gives/);
    // The brief names the filing hold, not a reporting discrepancy, and keeps the opening the release gate admits.
    expect(memo).toContain("Illinois Tool Works&#x27;s valuation is withheld pending SEC review");
    expect(memo).toContain("The model cannot support a base case while a recent SEC filing awaits review.");
    expect(memo).not.toMatch(/reporting basis|reporting currency/i);
  });

  it("shows the held values and the same note in the workbook, and no current value", () => {
    // Reconciled with the page: the Cover's notice is the lens's reason, word for word.
    expect(cell(book, SHEET.cover, "A3")).toBe("Valuation withheld. " + data.lens!.withheld);
    expect(String(cell(book, SHEET.cover, "A3"))).toContain(heldValuation(itw.held));
    expect(String(cell(book, SHEET.cover, "A3"))).toContain(accession);
    expect(["B5", "C5", "D5"].map((at) => cell(book, SHEET.cover, at))).toEqual(["Withheld", "Withheld", "Withheld"]);
    expect(cell(book, SHEET.cover, "B12")).toBe("Withheld");
    expect(cell(book, SHEET.cover, "B13")).toBe(data.quote!.price);
  });

  it("publishes a Terminal row with no current value, citing the held value and the filing", { timeout: 120_000 }, async () => {
    const row = await terminal("ITW");
    expect(row).toMatchObject({ state: "review", value: null, method: null, gap: null, note: holdNote(itw) });
    const html = inspect(row);
    expect(html).toContain(escape(holdSummary(itw)));
    expect(html).toContain(accession);
    // Every SEC address is a link, in the summary and in the expanded evidence alike, never bare text. Regression:
    // the evidence printed the hold note, its index addresses included, as plain text.
    expect(html.replace(/\s[\w:-]+="[^"]*"/g, "")).not.toMatch(/https?:\/\//);
    expect(html.split('href="' + filingLink(itw.events[0].event) + '"')).toHaveLength(3);
    // The held value is shown as last published; this week's model value is not shown at all.
    const model = (await modelRows()).find((entry) => entry.ticker === "ITW")!;
    expect(model.value).not.toBeNull();
    expect(html).not.toContain("$" + model.value!.toFixed(2));
  });
});

describe("a withheld specialist (JPM)", async () => {
  const { data, page, render } = await kind("JPM");
  const accession = jpm.events[0].event.accession;

  it("states the hold on every view and keeps no reviewed memo", () => {
    expect(data.filingHold).toEqual(jpm);
    const overview = render("overview");
    expect(overview).toContain('data-filing-hold="JPM"');
    expect(overview).toContain('data-held-view="overview"');
    expect(overview).toContain("Valuation withheld pending SEC review");
    expect(overview).toContain(escape(heldValuation(jpm.held)));
    const memo = render("memo");
    expect(memo).toContain('data-filing-hold="JPM"');
    expect(memo).toContain("Current model brief");
    expect(memo).toContain("The valuation is withheld pending SEC review of a recent filing.");
    expect(memo).not.toMatch(/trade (above|below|at) the central estimate|inside the modeled range/);
  });

  it("withholds the workbook's value per share and cites the held value and the filing", () => {
    const book = buildBankWorkbook(bankExportInput(page as never, "2026-12-11"));
    expect(cell(book, "Cover", "A3")).toBe("Valuation withheld. " + holdReason(jpm));
    expect(String(cell(book, "Cover", "A3"))).toContain(accession);
    expect(["B5", "C5", "D5", "B8"].map((at) => cell(book, "Cover", at))).toEqual(["Withheld", "Withheld", "Withheld", "Withheld"]);
    expect(cell(book, "Cover", "B10")).toBe("—");
    expect(String(cell(book, "Cover", "A12"))).toContain(heldValuation(jpm.held));
  });

  it("publishes a Terminal row with no current value", { timeout: 120_000 }, async () => {
    expect(await terminal("JPM")).toMatchObject({ state: "review", value: null, method: null, gap: null, note: holdNote(jpm) });
  });
});

describe("an earnings release on the filed statements", async () => {
  const apple = await operating("AAPL");
  const reit = await kind("PLD");

  it("notes the release on the company page, distinct from a hold, and changes no value", () => {
    expect(apple.data.lens?.filedReleases).toEqual([aapl]);
    expect(apple.data.lens?.filingHold).toBeUndefined();
    const basis = statementBasis(apple.data.company);
    const note = releaseNote(aapl, basis);
    expect(note).toContain("is not read into the model. Values use the filed statements for the period ended");
    expect(note).toContain(basis.accession!);
    const html = renderToStaticMarkup(createElement(FiledReleaseNotice, { releases: [aapl], basis }));
    expect(html).toContain(escape(note));
    expect(html).toContain('aria-label="Earnings release on filed statements"');
    expect(renderToStaticMarkup(createElement(FiledReleaseNotice, { releases: [itwNote], basis })))
      .toContain('aria-label="SEC filing on filed statements"');
    expect(html).toContain('href="' + filingLink(aapl.event) + '"');
    expect(html).not.toContain("Valuation withheld");
    // The hold's notice is a warning; the release's is a note.
    expect(html).toContain('aria-label="Note"');
    expect(renderToStaticMarkup(createElement(FilingHoldNotice, { hold: itw, id: "x" }))).toContain('aria-label="Warning"');
    expect(apple.render("overview")).not.toContain("data-filing-hold");
  });

  it("shows the note on every view of a specialist's page", () => {
    expect(reit.data.filedReleases).toEqual([pld]);
    const note = escape(releaseNote(pld, statementBasis(reit.data.company)));
    for (const view of ["overview", "memo"]) {
      const html = reit.render(view);
      expect(html, view).toContain(note);
      expect(html, view).not.toContain("data-filing-hold");
    }
  });

  it("cites the release on the workbook cover beside this week's values", () => {
    const note = releaseNote(aapl, statementBasis(apple.data.company)) + " " + filingLink(aapl.event);
    expect(texts(apple.book, SHEET.cover)).toContain(note);
    expect(typeof cell(apple.book, SHEET.cover, "B5")).toBe("number");
    const book = buildReitWorkbook(reitExportInput(reit.page as never, "2026-12-11"));
    expect(texts(book, "Cover")).toContain(releaseNote(pld, statementBasis(reit.data.company)) + " " + filingLink(pld.event));
    expect(cell(book, "Cover", "C5")).not.toBe("Withheld");
  });

  it("notes the release in the Terminal without withholding the row", { timeout: 120_000 }, async () => {
    const row = await terminal("AAPL");
    const model = (await modelRows()).find((entry) => entry.ticker === "AAPL")!;
    expect(row.note ?? "").not.toMatch(/^Valuation withheld/);
    expect([row.state, row.value, row.method]).toEqual([model.state, model.value, model.method]);
    const html = inspect(row);
    expect(html).toContain('data-filed-release="AAPL"');
    expect(html).toContain(escape(releaseNote(aapl, { form: null, accession: row.accession, filed: row.latestFiled, period: row.periodEnd })));
  });
});

describe("the hold notice's end rule (Gemini G6)", () => {
  const itw = REGISTER.issuers[0];
  const report = { cik: "0000049826", accession: "0000049826-26-900009", form: "10-Q", filed: "2026-12-15",
    accepted: "2026-12-15T21:00:00.000Z", period: "2026-10-31" };
  const notice = (hold: typeof itw) => renderToStaticMarkup(createElement(FilingHoldNotice, { hold, id: "x" }));

  it("states, for a report-only hold, the period a later report must cover before a value publishes again", () => {
    const hold = { ...itw, events: [], checks: [{ kind: "report" as const, subject: "tie", report, since: "2026-12-18" }] };
    expect(holdExpiry(hold)).toBe("No new valuation is published until a 10-Q or 10-K for a period ending on or after Oct 31, 2026 " +
      "is read into the statements.");
    const html = notice(hold);
    expect(html).toContain(escape(holdExpiry(hold)));
    expect(html).not.toContain("a later weekly run&#x27;s checks pass");
    expect(html).not.toContain("awaiting SEC review");
  });

  it("states every rule a hold waits on, each once: the filing, the next run's checks and the report's period", () => {
    const check = { kind: "check" as const, subject: "specialist:book", since: "2026-12-18" };
    for (const hold of [
      itw,
      { ...itw, events: [], checks: [check] },
      { ...itw, checks: [check, { kind: "report" as const, subject: "tie", report, since: "2026-12-18" }] },
    ]) {
      const html = notice(hold);
      expect(html).toContain(escape(holdExpiry(hold)));
      expect(html.split("No new valuation is published until").length - 1).toBe(1);
      expect(html.includes("for a period ending on or after Oct 31, 2026")).toBe(!!hold.checks?.some((c) => c.kind === "report"));
      expect(html.includes("checks pass for it")).toBe(!!hold.checks?.some((c) => c.kind !== "report"));
      expect(html.includes("covers a period ending on or after the filing")).toBe(hold.events.length > 0);
    }
  });
});
