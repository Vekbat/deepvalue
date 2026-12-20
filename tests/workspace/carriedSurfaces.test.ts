// Every surface of a carried issuer (owner policy, Dec 20 2026; scripts/refresh/carried.ts), from a fixture register and
// store: SYY carried forward from the Dec 11 release because the SEC directory lists it under a successor registrant.
// The Terminal row, the Inspector, the company page, the Memo tab, the workbook and the market status all show the values
// the Dec 11 release published, statements and close together, with the flag and the date, never as current. The
// fixture's Dec 11 close differs from the saved file's, so a surface showing this week's quote is caught. Every other
// member is unaffected.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { digest, sha } from "@/data/contentDigest";
import { resolveDataSources } from "@/data/sources";
import { CARRIED_LIST, CARRIED_LISTED, CarriedList, MarketStatus } from "@/data/marketStatus";
import {
  carriedIssuers, carryReasonText, holdNote, holdSummary, holdTitle, rowHold, type FilingHold, type FilingRegister,
} from "@/data/universe/filingHolds";
import type { CarriedStore } from "@/data/universe/carried";
import { buildWorkbook, SHEET } from "@/export/build";
import { findSheet, shown, type WorkbookModel } from "@/export/model";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { MemoTab } from "@/components/tabs/MemoTab";
import { HeldView } from "@/components/ui/HeldView";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { adjustedFinancials } from "@/workspace/adjustments";
import { toHistoricalFinancials } from "@/data/model";
import { loadCompany } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { Inspector } from "@/terminal/Inspector";
import { snapshot } from "@/terminal/data";
import { enrich } from "@/terminal/facts";
import type { ScreenRow } from "@/terminal/catalog";
import { modelRows } from "@/components/landing/screenData";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
// The fixture register: SYY carried since the Dec 18 run, from the Dec 11 release. Its held values and digests are set
// below, once the Dec 11 values are built; nothing reads the register before then.
const FIXTURE = vi.hoisted(() => {
  const register = { schema: 1, asOf: "2026-12-18", issuers: [] as unknown[], releases: [] } as unknown as FilingRegister;
  return { register, store: { schema: 1, asOf: "2026-12-18", issuers: {} } as CarriedStore };
});
vi.mock("@/data/universe/pending-filings.json", () => ({ default: FIXTURE.register }));
// The store is read from disk at request time (src/data/universe/carried.ts): the fixture's stands in for it.
vi.mock("@/data/universe/carried", async (original) => {
  const actual = await original<typeof import("@/data/universe/carried")>();
  return { ...actual, loadCarried: async () => FIXTURE.store,
    carriedRow: (hold: FilingHold | null | undefined, store?: CarriedStore) => actual.carriedRow(hold, store ?? FIXTURE.store),
    carriedCompany: (hold: FilingHold | null | undefined, from?: CarriedStore) => actual.carriedCompany(hold, from ?? FIXTURE.store),
    carriedRiskFree: (hold: FilingHold | null | undefined, from?: CarriedStore) => actual.carriedRiskFree(hold, from ?? FIXTURE.store),
    carriedIssuer: (ticker: string, register?: FilingRegister, store?: CarriedStore) => actual.carriedIssuer(ticker, register, store ?? FIXTURE.store) };
});

// The Dec 11 release's SYY: the saved company file and Terminal row with a fixture close, 3.21 below the saved one, dated
// Dec 11 (the saved file's own close is whichever release is committed).
const text = readFileSync("src/data/demo/SYY.json", "utf8");
const savedFile = JSON.parse(text);
const close = Math.round((savedFile.quote.price - 3.21) * 100) / 100;
const company = JSON.stringify({ ...savedFile, quote: { ...savedFile.quote, price: close, asOf: "2026-12-11" } });
const model = (await modelRows()).find((r) => r.ticker === "SYY")!;
const row = JSON.parse(JSON.stringify(enrich({ ...model, price: close, gap: model.value === null ? null : model.value / close - 1 },
  savedFile.financials, savedFile.financials.identity.cik)));
const reason = { kind: "identity" as const, symbol: "SYY", cik: "0000096021", listed: [{ cik: "0002134688", title: "Sysco Holdings Corp" }],
  filing: { form: "8-K12B", accession: "0001104659-26-137625", filed: "2026-12-16" } };
const syy = {
  ticker: "SYY", held: { asOf: "2026-12-11", price: row.price, value: row.value, method: row.method, gap: row.gap }, events: [],
  carry: { since: "2026-12-18", reasons: [reason], from: { asOf: "2026-12-11", snapshot: sha(company), row: digest(row) }, observed: "2026-12-11" },
} as unknown as FilingHold;
FIXTURE.register.issuers.push(syy);
FIXTURE.store.issuers.SYY = { company, row, riskFree: JSON.parse(readFileSync("src/data/reference/yields.json", "utf8")).USD };

const NOTE = "Not updated this week: SEC now lists SYY under a different registrant (Sysco Holdings Corp, CIK 2134688) after an " +
  "8-K12B on Dec 16, 2026; the model waits for the successor's filings. Values are as of Dec 11, 2026.";
const source = resolveDataSources({ DATA_MODE: "demo" });
const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");
const texts = (book: WorkbookModel, sheet: string) => [...findSheet(book, sheet).cells.values()].map((c) => String(shown(c) ?? ""));
/** The value beside a label on a sheet: column B of the row whose column A shows it. */
function beside(book: WorkbookModel, sheet: string, label: string) {
  const cells = findSheet(book, sheet).cells;
  const at = [...cells.entries()].find(([address, cell]) => /^A\d+$/.test(address) && shown(cell) === label)?.[0];
  return at ? shown(cells.get("B" + at.slice(1))) : undefined;
}
const inspect = (r: ScreenRow) => renderToStaticMarkup(createElement(Inspector, {
  row: r, version: "test", filingsTrace: 0, field: "price", trace: 0, date: "2026-12-18", names: {}, cases: [], star: false,
  saveCase: vi.fn(), toggle: vi.fn(),
}));

describe("SYY carried from the Dec 11 release", async () => {
  const loaded = await loadCompany("SYY", source);
  if (!loaded.ok || loaded.kind !== "operating") throw new Error("SYY did not open as an operating company");
  const data = loaded.data as WorkspaceData;

  it("flags the Terminal row and the Inspector with the reason and the date, at the Dec 11 values", { timeout: 120_000 }, async () => {
    const rows = (await snapshot()).rows;
    const shownRow = rows.find((r) => r.ticker === "SYY")!;
    expect(holdNote(syy)).toBe(NOTE);
    expect(shownRow).toEqual({ ...row, state: "review", note: NOTE, carriedAsOf: "2026-12-11" });
    expect(rowHold(shownRow)).toBe(syy);
    // Every other member is this week's, unflagged.
    expect(rows.filter((r) => (r as { carriedAsOf?: string }).carriedAsOf).map((r) => r.ticker)).toEqual(["SYY"]);
    const html = inspect(shownRow);
    expect(html).toContain(escape(holdSummary(syy)));
    expect(html).toContain("Values are as of Dec 11, 2026.");
    expect(html).toContain(escape(carryReasonText(reason)));
    expect(html).toContain("Close Dec 11, 2026");
    expect(html).not.toContain("Saved close");
  });

  it("dates the escalated operating brief headline by the full duration", () => {
    const hold = { ...syy, carry: { ...syy.carry!, since: "2026-11-20" } };
    const props = { data: { ...data, lens: { ...data.lens!, filingHold: hold } }, children: createElement(MemoTab) };
    const page = renderToStaticMarkup(createElement(WorkspaceProvider, props));
    expect(page.replace(/<[^>]+>/g, "")).toContain("Sysco is not updated for 5 weeks: values as of Dec 11, 2026");
  });

  it("opens the company page on the Dec 11 statements and close, flagged, with no rebuilt valuation", () => {
    expect(data.quote?.price).toBe(close);
    expect(data.quote?.asOf).toBe("2026-12-11");
    expect(data.company).toEqual(savedFile.financials);
    expect(data.lens?.filingHold).toBe(syy);
    expect(data.lens?.withheld).toBeTruthy();
    expect(data.notes[0]).toMatch(/^Not updated this week: SEC now lists SYY under a different registrant/);
    const page = (tab: "overview" | "memo") => {
      const props = { data, children: tab === "overview" ? createElement(OverviewTab, { onOpen: () => {} }) : createElement(MemoTab) };
      return renderToStaticMarkup(createElement(WorkspaceProvider, props));
    };
    const overview = page("overview");
    expect(overview).toContain('data-carried="SYY"');
    expect(overview).toContain('data-carried-as-of="2026-12-11"');
    expect(overview).toContain(escape(holdTitle(syy)));
    expect(holdTitle(syy)).toBe("Not updated this week: values as of Dec 11, 2026");
    expect(overview).toContain(escape(carryReasonText(reason)));
    expect(overview).not.toContain("Valuation held at last published values");
    const view = renderToStaticMarkup(createElement(HeldView, { name: "Sysco", label: "DCF", view: "dcf", hold: syy, onOpen: () => {} }));
    expect(view).toContain("DCF: as published Dec 11, 2026, not rebuilt");
    expect(view).toContain('data-carried-view="dcf"');
    const memo = page("memo");
    expect(memo).toContain("Sysco is not updated this week: values as of Dec 11, 2026");
    expect(memo).toContain(escape("No custom memo is written while the company is not updated (" + holdTitle(syy) + ")."));
    expect(memo).not.toMatch(/DCF value per share|Value per share on|base case DCF gives/);
  });

  it("states the flag on the workbook's cover and notes, at the Dec 11 close", () => {
    const { company: financialsData, quote, defaults, peerSeed } = data;
    const financials = adjustedFinancials(toHistoricalFinancials(financialsData), defaults.ebitdaAdjustments);
    const results = evaluate(financials, quote, defaults);
    const subject = { ...peerFigures(financials, financialsData.identity.name, "LTM", quote?.price ?? null), ticker: "SYY" };
    const comps = compsFor(subject, defaults, peerSeed ?? {});
    const precedents = precedentsFor(subject, defaults.deals, quote?.price ?? null, defaults.investmentsAsCash);
    const book = buildWorkbook({ ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue",
      generatedOn: "2026-12-18", savedData: true });
    expect(shown(findSheet(book, SHEET.cover).cells.get("A3"))).toBe(NOTE);
    expect(["B5", "C5", "D5"].map((at) => shown(findSheet(book, SHEET.cover).cells.get(at)))).toEqual(["Not rebuilt", "Not rebuilt", "Not rebuilt"]);
    expect(beside(book, SHEET.cover, "Share price, Dec 11, 2026 close")).toBe(close);
    const notes = texts(book, SHEET.notes);
    expect(notes).toContain(holdTitle(syy));
    expect(notes).toContain("Not updated: " + carryReasonText(reason));
    expect(notes.some((t) => t.startsWith("Values are as of Dec 11, 2026. "))).toBe(true);
    expect(notes.join(" ")).not.toContain("Valuation withheld pending");
  });

  it("reports the carried issuer in the market status", () => {
    const all = carriedIssuers();
    expect(all).toEqual([{ ticker: "SYY", asOf: "2026-12-11", since: "2026-12-18", flag: "Not updated this week", reasons: [carryReasonText(reason)] }]);
    const carried = all.map(({ ticker, asOf, since }) => ({ ticker, asOf, since }));
    // The status API's shape (src/app/api/market-status/route.ts): every carried issuer counted, the first CARRIED_LISTED
    // named, and /api/carried listing every one with its reasons.
    const status = { schema: 1, id: "a".repeat(64), key: "1".repeat(16), date: "2026-12-18", treasury: "2026-12-17", betaWeek: "2026-12-14",
      membership: "2026-12-09", companies: 1, outsidePeers: 0, reviewed: 0, local: 1, pointInTime: false, expected: "2026-12-18",
      status: "current", revision: null };
    const list = CARRIED_LIST;
    expect(MarketStatus.parse({ ...status, carried: { count: carried.length, issuers: carried, list } }).carried).toEqual({ count: 1, issuers: carried, list });
    expect(MarketStatus.safeParse({ ...status, carried: { count: 2, issuers: carried, list } }).success).toBe(false);
    const many = Array.from({ length: CARRIED_LISTED }, () => carried[0]);
    expect(MarketStatus.safeParse({ ...status, carried: { count: 30, issuers: many, list } }).success).toBe(true);
    expect(MarketStatus.safeParse({ ...status, carried: { count: 30, issuers: [...many, carried[0]], list } }).success).toBe(false);
    expect(MarketStatus.safeParse({ ...status, carried: { count: 1, issuers: carried } }).success).toBe(false);
    // The full list gives every carried issuer with its reasons: a count it does not match is rejected.
    expect(CarriedList.parse({ asOf: "2026-12-18", count: 1, issuers: all }).issuers).toEqual(all);
    expect(CarriedList.safeParse({ asOf: "2026-12-18", count: 2, issuers: all }).success).toBe(false);
    expect(CarriedList.safeParse({ asOf: "2026-12-18", count: 1, issuers: [{ ...all[0], reasons: [] }] }).success).toBe(false);
  });
});
