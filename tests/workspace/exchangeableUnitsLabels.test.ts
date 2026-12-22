// =============================================================================
// An Up-C's diluted shares include units exchangeable for its shares, so its P / E reads a net income grossed up to
// include the units' share (peers.ts unitsIncomeBasis): TKO's 287m as filed is 684m, Carvana's 1,706m is 2,752m. That
// figure is not one a filing shows, so wherever it appears (the Comps figures, the implied P / E, the multiple's formula,
// the memo's facts, the workbook) its label or source says what it is and works it from the filed line, and its value
// and every multiple stay as they were. A company without such units keeps its words.
//
// Fixed inputs, so a weekly data release moves nothing checked here: the companies' Dec 11 saved statements and peer
// figures (tests/fixtures/dec11), written before this change: their netIncome and P / E (to its two decimals) are the
// values to keep.
// =============================================================================

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CompsTab } from "@/components/tabs/CompsTab";
import type { SheetCell, SheetRow } from "@/components/ui/Sheet";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import type { CompanySnapshot } from "@/data/providers/demo";
import { buildWorkbook, SHEET } from "@/export/build";
import { findSheet } from "@/export/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { assembleWorkspace } from "@/workspace/load";
import { memoFacts } from "@/workspace/memoFacts";
import { evaluate } from "@/workspace/model";
import { filedPeerFigures, marketValue, peerFigures, unitsIncomeValue } from "@/workspace/peers";
import { peerSources, UNITS_INCOME_LABEL, unitsIncomeWords } from "@/workspace/peerSources";
import { compsFor, precedentsFor, type PeerData } from "@/workspace/relative";
import { periodLabel } from "@/workspace/tables/statements";
import type { Term } from "@/workspace/terms";
import { operatingPeer } from "../../scripts/universe/peer-multiples";
import { dec11Snapshot } from "../fixtures/dec11";
import frozenMultiples from "../fixtures/dec11/peer-multiples.json";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/data/reference/peer-multiples.json", async () => {
  const { readFileSync } = await import("node:fs");
  return { default: JSON.parse(readFileSync(new URL("../fixtures/dec11/peer-multiples.json", import.meta.url), "utf8")) };
});
// Every table's rows as the page hands them over, by the table's id.
const SHEETS = vi.hoisted(() => new Map<string, SheetRow[]>());
vi.mock("@/components/ui/Sheet", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/ui/Sheet")>();
  return {
    ...original,
    Sheet: (props: { id: string; rows: SheetRow[] }) => {
      SHEETS.set(props.id, props.rows);
      return null;
    },
  };
});

type Ticker = "TKO" | "CVNA" | "DIS" | "LYV" | "NFLX" | "META";
const FROZEN = (frozenMultiples as unknown as { companies: Record<string, { netIncome: number; multiples: { priceEarnings: number | null } }> }).companies;

const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** A peer as the generator writes it for the first paint: figures, no sources (scripts/universe/peer-multiples.ts). */
function seeded(ticker: Ticker): PeerData {
  const { multiples: _multiples, ...peer } = operatingPeer(dec11Snapshot(ticker));
  void _multiples;
  return peer;
}
/** A peer as /api/peer serves it: figures and each figure's filing. */
function served(ticker: Ticker): PeerData {
  const { financials: company, quote } = dec11Snapshot(ticker);
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  const price = quote?.price ?? null;
  return {
    ...filedPeerFigures(toHistoricalFinancials(company), company.identity.name, income ? periodLabel(income) : "Latest", price),
    ticker, sources: peerSources(company, undefined, price), price, priceSource: quote?.source ?? null, priceAsOf: quote?.asOf ?? null,
  };
}

async function workspace(ticker: Ticker, peers: Record<string, PeerData>): Promise<WorkspaceData> {
  const { financials, quote } = dec11Snapshot(ticker);
  const data = await assembleWorkspace(financials, quote, { financials: "fixture", prices: "fixture", demoFinancials: true, demoPrices: true });
  return { ...data, defaults: { ...data.defaults, peers: Object.keys(peers) }, peerSeed: peers };
}

function comps(data: WorkspaceData) {
  SHEETS.clear();
  const props = { data, children: createElement(CompsTab) as ReactNode };
  const text = visible(renderToStaticMarkup(createElement(WorkspaceProvider, props)));
  return { text, sheets: new Map(SHEETS) };
}

/** The company's model, facts and workbook as the app builds them, its figures with their sources. */
async function built(ticker: Ticker, peers: Record<string, PeerData>, change?: (company: CompanyFinancials) => void) {
  const snapshot: CompanySnapshot = dec11Snapshot(ticker);
  change?.(snapshot.financials);
  const data = await assembleWorkspace(snapshot.financials, snapshot.quote, { financials: "fixture", prices: "fixture", demoFinancials: true, demoPrices: true });
  const { company, quote } = data;
  const inputs = { ...data.defaults, peers: Object.keys(peers) };
  const financials = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const income = company.ltm.incomeStatement ?? company.annual.incomeStatements.at(-1);
  const price = quote?.price ?? null;
  const subject = { ...peerFigures(financials, company.identity.name, income ? periodLabel(income) : "Latest", price), ticker,
    sources: peerSources(company, financials, price) };
  const results = evaluate(financials, quote, inputs);
  const view = compsFor(subject, inputs, peers);
  const precedents = precedentsFor(subject, inputs.deals, price, inputs.investmentsAsCash);
  const facts = memoFacts({ company, subject, quote, inputs, results, comps: view, precedents, notes: data.notes, lens: data.lens });
  const book = buildWorkbook({ ...data, inputs, results, subject, comps: view, precedents, appName: "DeepValue", generatedOn: "2026-12-22", savedData: true });
  return { subject, facts, book, price };
}

const row = (rows: SheetRow[] | undefined, key: string): SheetRow => {
  const found = rows?.find((entry) => entry.key === key);
  if (!found) throw new Error(`No row ${key}`);
  return found;
};
const cell = (rows: SheetRow[] | undefined, key: string, index: number): SheetCell => row(rows, key).cells![index]!;
const formula = (target: SheetCell): string => ("formula" in target.source ? target.source.formula : "");
const termsOf = (target: SheetCell): Term[] => ("terms" in target.source ? target.source.terms ?? [] : []);
const tape = (target: SheetCell) => termsOf(target).map((t) => `${t.op ?? ""}${t.label} ${t.display}`);
/** A product and quotient worked through, from the figures as printed. */
const worked = (terms: Term[]): number => terms.reduce((total, entry, i) => {
  const value = Number(entry.display.replace(/[$,]/g, ""));
  if (i === 0) return value;
  if (entry.op === "×") return total * value;
  if (entry.op === "÷") return total / value;
  throw new Error(`Not a product: ${entry.op}`);
}, 0);
const NET_INCOME = 3;
const PRICE_EARNINGS = 6;

describe("TKO's net income on its own Comps tab", () => {
  it("is marked, noted and sourced as including the exchangeable units' share, worked from the 287m filed", async () => {
    const { text, sheets } = comps(await workspace("TKO", { DIS: served("DIS"), LYV: served("LYV"), NFLX: served("NFLX") }));
    const figures = sheets.get("comps-figures");
    expect(row(figures, "figures-subject").marks).toEqual(["a"]);
    const income = cell(figures, "figures-subject", NET_INCOME);
    expect(income.value).toBeCloseTo(FROZEN.TKO!.netIncome / 1e6, 6);
    expect(income.source.kind).toBe("derived");
    expect(formula(income)).toMatch(/^Net income including the exchangeable units' share, used for the P \/ E: /);
    expect(formula(income)).toContain("Net income as filed, 287.2m (Fiscal year to 2025-12-31 plus year-to-date to 2026-09-30 less year-to-date to 2025-09-30 (NetIncomeLoss)), × 176.54m diluted shares ÷ 74.15m shares other than the 102.39m units.");
    expect(tape(income)).toEqual([
      "Net income as filed, millions 287.2",
      "×Diluted shares, units included, millions 176.54",
      "÷Shares other than the units, millions 74.15",
    ]);
    // Worked from the figures as printed, the sum gives the figure shown: 287.2 × 176.54 ÷ 74.15 = 683.8, shown as 684.
    expect(Math.round(worked(termsOf(income)))).toBe(Math.round(income.value!));
    expect(text).toContain("TKO: net income including the exchangeable units' share, used for the P / E: 287.2m as filed × 176.54m diluted shares ÷ 74.15m shares other than the units.");
    // The peers, with no units, keep their words and no mark.
    expect(row(figures, "figures-DIS").marks).toBeUndefined();
    expect(formula(cell(figures, "figures-DIS", NET_INCOME))).not.toContain("exchangeable");

    const pe = cell(sheets.get("comps-peers"), "subject", PRICE_EARNINGS);
    expect(formula(pe)).toBe("Equity market value ÷ last-twelve-months net income including the exchangeable units' share, as the diluted shares include the units.");
    expect(pe.value).toBeCloseTo(FROZEN.TKO!.multiples.priceEarnings!, 2);
    expect(formula(cell(sheets.get("comps-peers"), "DIS", PRICE_EARNINGS))).toBe("Equity market value ÷ last-twelve-months net income.");

    const implied = cell(sheets.get("comps-implied"), "priceEarnings-equity", 1);
    expect(termsOf(implied)[0]).toMatchObject({ label: "Net income incl. exchangeable units' share, $ millions", display: "684", form: "derived" });
    expect(formula(implied)).toBe("The company's net income including the exchangeable units' share (287.2m as filed × 176.54m diluted shares ÷ 74.15m shares other than the units) × the peer multiple.");
  });

  it("keeps the P / E the filing's earnings on the shares other than the units give", async () => {
    const { subject, price } = await built("TKO", { DIS: served("DIS") });
    const units = subject.unitsIncome!;
    expect(units).toMatchObject({ filed: 287243000 });
    expect(units.epsDiluted).toBeUndefined();
    expect(unitsIncomeValue(units)).toBe(subject.netIncome);
    expect(subject.netIncome).toBeCloseTo(FROZEN.TKO!.netIncome, 3);
    // price × all diluted shares ÷ grossed-up income = price ÷ (filed income ÷ the shares other than the units).
    const pe = marketValue(subject, price)! / subject.netIncome!;
    expect(pe).toBeCloseTo(price! / (units.filed / (units.shares - units.units)), 9);
    expect(pe).toBeCloseTo(FROZEN.TKO!.multiples.priceEarnings!, 2);
  });

  it("is labelled so in the memo's facts, with the sum as its source", async () => {
    const { facts } = await built("TKO", { DIS: served("DIS") });
    expect(facts.find((fact) => fact.label === "Net income, LTM Sep 2026")).toBeUndefined();
    const fact = facts.find((entry) => entry.label === `${UNITS_INCOME_LABEL}, LTM Sep 2026`)!;
    expect(fact.value).toBe("$684 million");
    expect(fact.source).toMatchObject({ kind: "derived" });
    expect("formula" in fact.source! ? fact.source.formula : "").toContain("Net income as filed, 287.2m");
  });

  it("is marked in the workbook's Comps sheet, with its note after the sheet's other notes and its figure unchanged", async () => {
    const { book } = await built("TKO", { DIS: served("DIS"), LYV: served("LYV"), NFLX: served("NFLX") });
    const sheet = findSheet(book, SHEET.comps);
    const at = [...sheet.cells.entries()].find(([, entry]) => entry.value === "TKO Group Holdings (TKO) [a]")?.[0];
    expect(at).toMatch(/^A\d+$/);
    // The net income column, E, keeps the figure the P / E is worked from.
    expect(sheet.cells.get(`E${at!.slice(1)}`)?.value).toBeCloseTo(FROZEN.TKO!.netIncome / 1e6, 6);
    const notes = [...sheet.cells.entries()].filter(([, entry]) => entry.style?.role === "note").map(([ref, entry]) => [ref, String(entry.value)]);
    const last = notes.at(-1)!;
    expect(last[1]).toBe("[a] TKO: net income including the exchangeable units' share, used for the P / E: 287.2m as filed × 176.54m diluted shares ÷ 74.15m shares other than the units.");
    // Nothing is written below the note, and no formula refers to its row.
    const lastRow = Number(last[0].slice(1));
    expect([...sheet.cells.keys()].every((ref) => Number(ref.replace(/^[A-Z]+/, "")) <= lastRow)).toBe(true);
    const own = new RegExp(`(?<![!\\w])\\$?[A-Z]{1,2}\\$?${lastRow}(?!\\d)`);
    const other = new RegExp(`${SHEET.comps}'?!\\$?[A-Z]{1,2}\\$?${lastRow}(?!\\d)`);
    const referring = book.sheets.flatMap((each) => [...each.cells.entries()].filter(([, entry]) =>
      entry.formula && (each === sheet ? own.test(entry.formula) : other.test(entry.formula))).map(([ref, entry]) => `${each.name}!${ref} ${entry.formula}`));
    expect(referring).toEqual([]);
  });
});

describe("Carvana's net income", () => {
  it("is labelled and sourced the same way, worked from the 1,706m filed", async () => {
    const { subject, facts } = await built("CVNA", { TKO: served("TKO") });
    expect(subject.netIncome).toBeCloseTo(FROZEN.CVNA!.netIncome, 3);
    expect(unitsIncomeWords(subject.unitsIncome!)).toBe("1,706.0m as filed × 1,193.70m diluted shares ÷ 739.91m shares other than the units");
    const fact = facts.find((entry) => entry.label === `${UNITS_INCOME_LABEL}, LTM Sep 2026`)!;
    expect(fact.value).toBe("$2,752 million");
    const { sheets } = comps(await workspace("CVNA", { TKO: served("TKO") }));
    const figures = sheets.get("comps-figures");
    // Its peer TKO is noted first; Carvana, at the foot as the company itself, second.
    expect(row(figures, "figures-TKO").marks).toEqual(["a"]);
    expect(row(figures, "figures-subject").marks).toEqual(["b"]);
    expect(tape(cell(figures, "figures-subject", NET_INCOME))).toEqual([
      "Net income as filed, millions 1,706.0",
      "×Diluted shares, units included, millions 1,193.70",
      "÷Shares other than the units, millions 739.91",
    ]);
    expect(Math.round(worked(termsOf(cell(figures, "figures-subject", NET_INCOME))))).toBe(2752);
    expect(cell(sheets.get("comps-peers"), "subject", PRICE_EARNINGS).value).toBeCloseTo(FROZEN.CVNA!.multiples.priceEarnings!, 2);
  });
});

describe("TKO as Disney's peer", () => {
  it.each([
    ["as the first page seeds it, without sources", seeded],
    ["as the peer route serves it, with its filings", served],
  ] as const)("is marked and noted %s", async (_how, peer) => {
    const { text, sheets } = comps(await workspace("DIS", { TKO: peer("TKO"), LYV: peer("LYV") }));
    const figures = sheets.get("comps-figures");
    expect(row(figures, "figures-TKO").marks).toEqual(["a"]);
    const income = cell(figures, "figures-TKO", NET_INCOME);
    expect(income.value).toBeCloseTo(FROZEN.TKO!.netIncome / 1e6, 6);
    expect(formula(income)).toMatch(/^Net income including the exchangeable units' share, used for the P \/ E: /);
    expect(tape(income)[0]).toBe("Net income as filed, millions 287.2");
    expect(Math.round(worked(termsOf(income)))).toBe(Math.round(income.value!));
    expect(text).toContain("TKO: net income including the exchangeable units' share, used for the P / E: 287.2m as filed × 176.54m diluted shares ÷ 74.15m shares other than the units.");
    expect(cell(sheets.get("comps-peers"), "TKO", PRICE_EARNINGS).value).toBeCloseTo(FROZEN.TKO!.multiples.priceEarnings!, 2);
    expect(formula(cell(sheets.get("comps-peers"), "TKO", PRICE_EARNINGS))).toContain("including the exchangeable units' share");
    // Disney itself and Live Nation have no units: no mark, their own words.
    expect(row(figures, "figures-subject").marks).toBeUndefined();
    expect(row(figures, "figures-LYV").marks).toBeUndefined();
    expect(formula(cell(sheets.get("comps-peers"), "subject", PRICE_EARNINGS))).toBe("Equity market value ÷ last-twelve-months net income.");
  });
});

describe("a company and peers without exchangeable units", () => {
  it("keep their exact words, with no mark and no note", async () => {
    const { text, sheets } = comps(await workspace("DIS", { NFLX: served("NFLX"), LYV: served("LYV"), META: served("META") }));
    const figures = sheets.get("comps-figures");
    expect(figures?.some((entry) => entry.marks)).toBe(false);
    expect(text).not.toContain("exchangeable");
    const implied = cell(sheets.get("comps-implied"), "priceEarnings-equity", 1);
    expect(termsOf(implied)[0]).toMatchObject({ label: "Net income, $ millions", form: "reported" });
    expect(formula(implied)).toBe("The company's net income × the peer multiple.");

    const { facts, book, subject } = await built("DIS", { NFLX: served("NFLX"), LYV: served("LYV"), META: served("META") });
    expect(subject.unitsIncome).toBeUndefined();
    const fact = facts.find((entry) => entry.label === "Net income, LTM Oct 2026")!;
    expect(fact.value).toMatch(/^\$[\d,]+ million$/);
    expect(JSON.stringify(fact.source)).not.toContain("exchangeable");
    expect([...findSheet(book, SHEET.comps).cells.values()].map((entry) => String(entry.value ?? "")).join(" ")).not.toMatch(/exchangeable|\[a\]/);
  });
});

it("says the filing's diluted EPS when the latest period is a fiscal year", async () => {
  // Without its quarters the latest period is FY2025, whose filed diluted EPS counts the units: income = EPS × shares.
  const { subject, facts } = await built("TKO", { DIS: served("DIS") }, (company) => {
    company.ltm.incomeStatement = null;
  });
  const units = subject.unitsIncome!;
  expect(units.epsDiluted).toBe(2.26);
  expect(subject.netIncome).toBeCloseTo(2.26 * units.shares, 3);
  expect(unitsIncomeWords(units)).toBe("the filing's diluted EPS of $2.26, which counts the units, × 194.01m diluted shares");
  const fact = facts.find((entry) => entry.label.startsWith(UNITS_INCOME_LABEL))!;
  const terms = "terms" in fact.source! ? fact.source.terms! : [];
  expect(Math.round(worked(terms))).toBe(Math.round(subject.netIncome! / 1e6));
  expect(terms.map((t) => `${t.op ?? ""}${t.label} ${t.display}`)).toEqual([
    "Diluted EPS as filed $2.26",
    "×Diluted shares, units included, millions 194.01",
  ]);
});
