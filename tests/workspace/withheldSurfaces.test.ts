import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { memoText } from "@/ai/memoText";
import { companyKind } from "@/data/kinds";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { UNIVERSE, hasSnapshot } from "@/data/universe";
import { buildWorkbook, SHEET } from "@/export/build";
import { findSheet, shown } from "@/export/model";
import { CompsTab } from "@/components/tabs/CompsTab";
import { LboTab } from "@/components/tabs/LboTab";
import { MemoTab } from "@/components/tabs/MemoTab";
import { PrecedentsTab } from "@/components/tabs/PrecedentsTab";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { adjustedFinancials } from "@/workspace/adjustments";
import { modelBrief } from "@/workspace/brief";
import { headlineOn } from "@/workspace/headlineBand";
import { loadWorkspace } from "@/workspace/load";
import { memoFacts } from "@/workspace/memoFacts";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { DIAGNOSTIC_COMPS, DIAGNOSTIC_LBO, DIAGNOSTIC_PRECEDENTS, LBO_WITHHELD_NOTE } from "@/workspace/valuationNotice";

vi.mock("server-only", () => ({}));
const source = resolveDataSources({ DATA_MODE: "demo" });
const operating = UNIVERSE.entries.filter((entry) => hasSnapshot(entry) && companyKind(entry) === "operating");

/** Everything one company's surfaces are built from, as the app and the export build it. */
async function workspace(ticker: string) {
  const loaded = await loadWorkspace(ticker, source);
  if (!loaded.ok) throw new Error(ticker + ": " + loaded.failure.message);
  const { data } = loaded;
  const { company, quote, defaults, lens, peerSeed } = data;
  const price = quote?.price ?? null;
  const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
  const results = evaluate(financials, quote, defaults);
  const subject = { ...peerFigures(financials, company.identity.name, "LTM", price), ticker };
  const comps = compsFor(subject, defaults, peerSeed ?? {});
  const precedents = precedentsFor(subject, defaults.deals, price, defaults.investmentsAsCash);
  const { headline } = headlineOn(lens, { financials, results, comps, subject, price, investmentsAsCash: defaults.investmentsAsCash });
  // The rule, restated independently of valuationNotice: a filing-basis hold, or a company under review that leads on
  // its peers while their selected median gives no value.
  const withheld = !!lens?.withheld || (!!lens?.review && headline.lead === "comps" && headline.value === null);
  return { data, company, quote, defaults, lens, results, subject, comps, precedents, headline, withheld };
}

function render(data: WorkspaceData, tab: () => React.ReactNode) {
  const props = { data, children: createElement(tab) };
  return renderToStaticMarkup(createElement(WorkspaceProvider, props));
}

const labels = (book: ReturnType<typeof buildWorkbook>, name: string) =>
  [...findSheet(book, name).cells.values()].map((cell) => String(cell.value ?? ""));

describe("withheld valuations, found from the saved data", async () => {
  const all = await Promise.all(operating.map(({ ticker }) => workspace(ticker)));
  const withheld = all.filter((w) => w.withheld);

  it("finds withheld companies of both kinds: a filing-basis hold and a review without a peer value", () => {
    expect(withheld.some((w) => w.lens?.withheld)).toBe(true);
    expect(withheld.some((w) => !w.lens?.withheld && w.lens?.review)).toBe(true);
  });

  it.each(withheld.map((w) => [w.company.identity.ticker, w] as const))("%s shows no value per share on Comps, LBO, Precedents, Memo or their sheets", (ticker, w) => {
    const { data, company, quote, defaults, results, subject, comps, precedents, lens } = w;
    // Each notice cites the filing behind it.
    const html = { comps: render(data, CompsTab), lbo: render(data, LboTab), precedents: render(data, PrecedentsTab), memo: render(data, MemoTab) };
    const facts = memoFacts({ company, subject, quote, inputs: defaults, results, comps, precedents, notes: data.notes, lens });
    const notice = facts.find((fact) => fact.label === "Caveat")?.value ?? "";
    const accession = notice.match(/\b\d{10}-\d{2}-\d{6}\b/)?.[0];
    expect(accession, ticker).toBeTruthy();

    expect(html.comps).toContain(DIAGNOSTIC_COMPS);
    expect(html.comps).toContain(accession);
    expect(html.comps).not.toMatch(/comps-implied|Value implied by the peers|which puts .* a share/);
    expect(html.lbo).toContain(DIAGNOSTIC_LBO);
    expect(html.lbo).toContain(accession);
    expect(html.lbo).not.toMatch(/payAt(Minimum|Demanding)|What a sponsor could pay/);
    // The offer price per share is an assumption, and the notice says so.
    expect(html.lbo).toContain(LBO_WITHHELD_NOTE);
    if (html.lbo.includes("Offer price per share")) expect(LBO_WITHHELD_NOTE).toMatch(/share price plus the premium entered/);
    expect(html.precedents).not.toMatch(/precedents-implied|Value implied by the deals|puts .* a share/);
    if (defaults.deals.length > 0) {
      expect(html.precedents).toContain(DIAGNOSTIC_PRECEDENTS);
      expect(html.precedents).toContain(accession);
    }
    expect(html.memo).toContain(accession);
    expect(html.memo).not.toMatch(/DCF value per share|Value per share on|could pay for a|base case DCF gives/);

    // The memo evidence states no value per share by any method; the share price is the only per-share figure.
    const perShare = facts.filter((fact) => fact.source && /\$/.test(fact.value) && !/ million$/.test(fact.value) && !/^Share price/.test(fact.label));
    expect(perShare.map((fact) => fact.label), ticker).toEqual([]);
    const memo = modelBrief({ company, subject, quote, inputs: defaults, results, comps, precedents, notes: data.notes, lens });
    expect(memo.headline).toMatch(/^Resolve the (reporting basis|review) before valuing/);
    expect(memoText(memo)).not.toMatch(/\$\s?\d/);

    const book = buildWorkbook({ ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue", generatedOn: "2026-12-11", savedData: true });
    const compsSheet = findSheet(book, SHEET.comps);
    expect(compsSheet.cells.get("A3")?.value).toBe(DIAGNOSTIC_COMPS);
    expect(String(compsSheet.cells.get("A4")?.value)).toContain(accession);
    expect(labels(book, SHEET.comps).filter((text) => /Value per share|Per share at the median|Headline per share|Value implied/.test(text))).toEqual([]);
    const lboSheet = findSheet(book, SHEET.lbo);
    expect(lboSheet.cells.get("A3")?.value).toBe(DIAGNOSTIC_LBO);
    expect(String(lboSheet.cells.get("A4")?.value)).toContain(LBO_WITHHELD_NOTE);
    expect(labels(book, SHEET.lbo).filter((text) => /could pay/.test(text))).toEqual([]);
    const dealsSheet = findSheet(book, SHEET.precedents);
    expect(dealsSheet.cells.get("A3")?.value).toBe(DIAGNOSTIC_PRECEDENTS);
    expect(labels(book, SHEET.precedents).filter((text) => /Value implied|Value per share/.test(text))).toEqual([]);
    expect(labels(book, SHEET.cover).filter((text) => /Value implied by the deals|implied values recalculate/.test(text))).toEqual([]);

    // The company's own row in the peer table still reads its share price from the Cover.
    if (comps.peers.length > 0 && quote) {
      const link = [...compsSheet.cells.values()].find((cell) => /Cover'?!\$?B1[34]/.test(cell.formula ?? ""));
      expect(shown(link)).toBeCloseTo(quote.price, 8);
    }
  });

  it.each(["HCA", "RTX"])("%s keeps every method's value per share", async (ticker) => {
    const w = all.find((entry) => entry.company.identity.ticker === ticker)!;
    expect(w.withheld).toBe(false);
    const { data, company, quote, defaults, results, subject, comps, precedents, lens } = w;
    const html = { comps: render(data, CompsTab), lbo: render(data, LboTab), memo: render(data, MemoTab) };
    expect(html.comps).toContain("comps-implied");
    expect(html.comps).not.toContain(DIAGNOSTIC_COMPS);
    expect(html.lbo).not.toContain(DIAGNOSTIC_LBO);
    if (results.sponsorPrice[defaults.activeCase].reason === null) expect(html.lbo).toContain("What a sponsor could pay");
    const facts = memoFacts({ company, subject, quote, inputs: defaults, results, comps, precedents, notes: data.notes, lens });
    expect(facts.some((fact) => fact.label === "DCF value per share, base case")).toBe(true);
    const book = buildWorkbook({ ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue", generatedOn: "2026-12-11", savedData: true });
    expect(labels(book, SHEET.comps).filter((text) => text === "Value per share")).toHaveLength(comps.result.implied.length);
    expect(findSheet(book, SHEET.comps).cells.get("A3")?.value).not.toBe(DIAGNOSTIC_COMPS);
    const link = [...findSheet(book, SHEET.comps).cells.values()].find((cell) => /Cover'?!\$?B1[34]/.test(cell.formula ?? ""));
    expect(shown(link)).toBeCloseTo(quote!.price, 8);
  });
});
