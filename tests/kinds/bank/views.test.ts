// The bank views' pure helpers (components/tabs/bank/tables.ts) on all 26 saved banks, and the bank workbook's live
// formulas (export/kinds/bank.ts) evaluated against the engine.

import { historicalQuote } from "../../helpers/specialist";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SheetCell, SheetRow } from "@/components/ui/Sheet";
import {
  assumptionRows,
  bankCompsView,
  bankLinesTable,
  buildUpTable,
  capitalRows,
  cet1HistoryTable,
  chargeOffTable,
  compsImpliedRows,
  dealRows,
  dealSource,
  excessSummaryRows,
  gridTable,
  impliedRows,
  keyFigureRows,
  memoRows,
  overviewNotices,
  ownRotce,
  payoutRows,
  peerTableRows,
  possessive,
  precedentImpliedRows,
  regressionGeometry,
  stressTable,
  TCE_DEFINITION,
  valueTitle,
  withArticle,
} from "@/components/tabs/bank/tables";
import { BANK_SHEET, buildBankWorkbook, ER_ROW, erCell } from "@/export/kinds/bank";
import { findSheet, shown, setValue } from "@/export/model";
import { evaluateWorkbook } from "@/export/formulas";
import { formatFigure } from "@/workspace/format";
import { bankSpec, type BankSettings } from "@/workspace/kinds/bank";
import { kindWarnings } from "@/workspace/kinds";
import { BANKS, bankCase, savedPeer } from "./viewsFixture";

const cases = BANKS.map(bankCase);
const PEER_ORDER = ["price", "priceToTangibleBook", "priceEarnings", "priceToBook", "dividendYield", "rotce"];
const jpm = cases.find((c) => c.ticker === "JPM")!;

/** Every figure a table would show, as the page writes it. */
function texts(rows: SheetRow[]): string[] {
  return rows.flatMap((row) => [row.label, ...(row.cells ?? []).filter((cell): cell is SheetCell => cell !== null).map((cell) => cell.text ?? cell.display ?? formatFigure(cell.value, cell.kind, cell.decimals))]);
}

/** A cell with no figure must say why; a cell with one must name where it came from. */
function checkSources(rows: SheetRow[]): void {
  for (const row of rows) {
    for (const cell of row.cells ?? []) {
      if (!cell) continue;
      if (cell.value === null && cell.text === undefined && cell.display === undefined) expect(cell.source.kind, `${row.label} has no figure but a ${cell.source.kind} source`).toBe("missing");
      if (cell.source.kind === "missing") expect(cell.source.reason.length, `${row.label}: a dash with no reason`).toBeGreaterThan(10);
      if (cell.source.kind === "reported") expect(cell.source.url).toMatch(/^https:\/\/www\.sec\.gov\//);
    }
  }
}

describe("every bank's tables", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: no NaN, Infinity, null or undefined reaches a cell, and every cell has its source", (_, c) => {
    const { results, snapshot, context, defaults } = c;
    const company = snapshot.financials;
    const view = bankCompsView(results, context.reference.peerFigures, [], []);
    const tables: SheetRow[][] = [
      keyFigureRows(results, company, snapshot.quote),
      bankLinesTable(company, "annual").rows,
      bankLinesTable(company, "quarterly").rows,
      peerTableRows(view, results, company.identity.name, snapshot.quote),
      compsImpliedRows(view, results),
      dealRows(context.deals),
      precedentImpliedRows(results, context.deals),
      assumptionRows(results.settings, defaults.settings, defaults.fieldNotes ?? {}, () => undefined),
      excessSummaryRows(results, snapshot.quote),
      buildUpTable(results).rows,
      gridTable(results).rows,
      impliedRows(results, snapshot.quote),
      capitalRows(results, company),
      cet1HistoryTable(results).rows,
      payoutRows(results),
      chargeOffTable(results).rows,
      stressTable(results).rows,
      memoRows(bankSpec.memoFacts(results, company, snapshot.quote)),
    ];
    for (const rows of tables) {
      const all = texts(rows).join(" | ");
      expect(all).not.toMatch(/\bNaN\b|\bInfinity\b|\bnull\b|\bundefined\b|\[object Object\]/);
      checkSources(rows);
    }
    expect(valueTitle(results, company.identity.name, snapshot.quote)).not.toMatch(/NaN|undefined|null/);
    expect(keyFigureRows(results, company, snapshot.quote).length).toBeGreaterThan(10);
  });
});

describe("the overview's notes on the filings", () => {
  it("leave out the checks on lines a bank's value does not use, and keep the rest", () => {
    const all = cases.flatMap((c) => c.snapshot.financials.warnings);
    const shown = cases.flatMap((c) => kindWarnings("bank", c.snapshot.financials.warnings).shown);
    expect(shown.some((w) => w.line === "totalCurrentAssets" || w.line === "costOfRevenue" || w.code === "operating-income-derived")).toBe(false);
    expect(shown.some((w) => w.code === "acquisition-since-year-end")).toBe(true);
    expect(shown.some((w) => w.code === "filing-supplement" && w.line === "sector:cet1Ratio")).toBe(true);
    expect(all.length - shown.length).toBeGreaterThan(100);
  });
});

describe("the overview says each warning once", () => {
  it("AXP: the no-like-for-like-peer warning appears once, with or without the saved review", () => {
    const axp = cases.find((c) => c.ticker === "AXP")!;
    const caveat = axp.results.headline.caveat!;
    expect(caveat).toContain("No like-for-like peer");
    const checks = bankSpec.outputChecks(axp.results, axp.snapshot.quote);
    const times = (review: string | null) => {
      const { banner, failed } = overviewNotices(axp.results, checks, review);
      return [banner, review, ...failed.map((check) => check.message)].filter((text) => text !== null && text.includes(caveat)).length;
    };
    const review = checks.find((check) => check.id === "likeForLikePeer")!.message;
    expect(times(review)).toBe(1);
    expect(times(null)).toBe(1);
    // With the review saved, it is that entry that stays.
    expect(overviewNotices(axp.results, checks, review)).toMatchObject({ banner: null, failed: [] });
  });
});

describe("the model's starting ROTCE, printed beside the company's own", () => {
  it("BNY: the start and BNY's own 26.1% in one row, on the overview and on the Excess return tab, with the reason", () => {
    const bny = cases.find((c) => c.ticker === "BNY")!;
    const start = bny.results.settings.startingReturn;
    const row = keyFigureRows(bny.results, bny.snapshot.financials, bny.snapshot.quote).find((r) => r.key === "startingAgainstOwn")!;
    expect(row.label).toBe("Starting ROTCE in the model; BNY's own");
    const cell = row.cells![0]!;
    expect(cell.display).toBe(`${(start * 100).toFixed(1)}%; 26.1%`);
    expect(cell.source.kind === "model" && cell.source.formula).toMatch(/^The model's start is on tangible equity held at the CET1 target, .+; BNY's own 26\.1% \(year to 2025-12-31\) adds back the deferred tax/);
    const setting = assumptionRows(bny.results.settings, bny.defaults.settings, bny.defaults.fieldNotes ?? {}, undefined, ownRotce(bny.results)).find((r) => r.key === "startingReturn")!;
    expect(setting.label).toBe("Starting ROTCE (BNY's own: 26.1%)");
    expect(setting.cells![0]!.value).toBe(start);
  });

  it.each(BANKS)("%s: the row is there exactly where the filings tag or state the deferred tax", (ticker) => {
    const c = cases.find((x) => x.ticker === ticker)!;
    const rows = keyFigureRows(c.results, c.snapshot.financials, c.snapshot.quote);
    const d = c.results.figures?.withDeferredTax ?? null;
    const own = d ? (d.stated?.rotce ?? d.rotce) : null;
    const row = rows.find((r) => r.key === "startingAgainstOwn");
    expect(Boolean(row)).toBe(own !== null);
    if (row && own !== null) expect(row.cells![0]!.display).toBe(`${(c.results.settings.startingReturn * 100).toFixed(1)}%; ${(own * 100).toFixed(1)}%`);
  });
});

describe("the key figures", () => {
  it("show BNY's TCE and ROTCE with the deferred tax added back beside the model's, with its own stated figures", () => {
    const bny = cases.find((c) => c.ticker === "BNY")!;
    const rows = keyFigureRows(bny.results, bny.snapshot.financials, bny.snapshot.quote);
    const rotce = rows.find((row) => row.key === "rotceWithDeferredTax")!.cells![0]!;
    expect(rotce.value).toBeCloseTo(bny.results.figures!.withDeferredTax!.rotce!, 12);
    expect(rotce.value!).toBeLessThan(bny.results.figures!.rotce.returnOnBook!);
    expect(rotce.source.kind === "derived" && rotce.source.formula).toContain("BNY's own definition; the model uses the ROTCE above. BNY states 26.1% for the year to 2025-12-31");
    expect(rows.find((row) => row.key === "tceWithDeferredTax")!.cells![0]!.value).toBeCloseTo((bny.results.figures!.tangibleCommonEquity! + 1_889e6) / 1e6, 6);
    // A bank whose filings neither tag nor state the deferred tax shows neither row.
    expect(keyFigureRows(jpm.results, jpm.snapshot.financials, jpm.snapshot.quote).some((row) => row.key === "rotceWithDeferredTax")).toBe(false);
  });

  it("open JPM's tangible book per share on its formula and terms, and its CET1 against the requirement", () => {
    const rows = keyFigureRows(jpm.results, jpm.snapshot.financials, jpm.snapshot.quote);
    const tbv = rows.find((row) => row.key === "tbvps")!.cells![0]!;
    expect(tbv.value).toBeCloseTo(jpm.results.figures!.tangibleBookPerShare!, 6);
    expect(tbv.source.kind).toBe("derived");
    expect(tbv.source.kind === "derived" && tbv.source.terms?.length).toBe(2);
    const required = rows.find((row) => row.key === "required")!.cells![0]!;
    expect(required.source.kind).toBe("reported");
    expect(required.value).toBeCloseTo(0.115, 6);
  });

  it("names the method and the gap to the price in the title", () => {
    const quote = jpm.snapshot.quote!;
    const value = jpm.results.headline.perShare!;
    const gap = value / quote.price - 1;
    expect(valueTitle(jpm.results, "JPMorgan Chase", quote)).toBe(
      `JPMorgan Chase is valued at $${value.toFixed(2)} a share on excess return on tangible book, ${(100 * Math.abs(gap)).toFixed(0)}% ${gap >= 0 ? "above" : "below"} the $${quote.price.toFixed(2)} market price`,
    );
    const title = valueTitle(jpm.results, "JPMorgan Chase", historicalQuote(quote));
    expect(title).toMatch(/^JPMorgan Chase is valued at \$\d+\.\d\d a share on excess return on tangible book, \d+% (above|below) the \$311\.53 market price$/);
  });
});

describe("the words around the figures", () => {
  it("reads a figure's article aloud and a name's possessive", () => {
    expect(["84%", "8.1%", "11.5%", "18%", "110%", "22.2%", "1.8%"].map(withArticle)).toEqual(["an 84%", "an 8.1%", "an 11.5%", "an 18%", "a 110%", "a 22.2%", "a 1.8%"]);
    expect(possessive("Goldman Sachs")).toBe("Goldman Sachs'");
    expect(possessive("JPMorgan Chase")).toBe("JPMorgan Chase's");
  });
});

describe("the bank lines table", () => {
  it("ends on the last twelve months when they are later than the last fiscal year, and carries each line's filing", () => {
    const { columns, rows } = bankLinesTable(jpm.snapshot.financials, "annual");
    expect(columns.at(-1)!.label).toMatch(/^LTM /);
    const nii = rows.find((row) => row.key === "netInterestIncome")!;
    expect(nii.cells!.every((cell) => cell && (cell.source.kind === "reported" || cell.source.kind === "derived"))).toBe(true);
    expect(rows.some((row) => row.key === "efficiency" && row.style === "ratio")).toBe(true);
  });
});

describe("comps on the peers in use", () => {
  it("adds a peer to the line and the quartiles, and takes one out", () => {
    const starting = jpm.context.reference.peerFigures;
    const base = bankCompsView(jpm.results, starting, [], []);
    const extra = savedPeer("PNC")!; // not among JPM's reviewed peers
    const added = bankCompsView(jpm.results, starting, [extra], []);
    expect(added.peers.length).toBe(base.peers.length + 1);
    expect(added.peers.at(-1)!.added).toBe(true);
    expect(added.line!.fit.points.length).toBe(base.line!.fit.points.length + 1);
    const removed = bankCompsView(jpm.results, starting, [extra], ["BAC"]);
    expect(removed.peers.map((p) => p.ticker)).not.toContain("BAC");
    // The company is never its own peer, and a peer is never counted twice.
    expect(bankCompsView(jpm.results, starting, [savedPeer("JPM")!, savedPeer("BAC")!], []).peers.length).toBe(base.peers.length);
  });

  it("labels Interactive Brokers as Class A only and keeps it out of the line, the P/TBV quartiles and the P/TBV median", () => {
    const starting = jpm.context.reference.peerFigures;
    const base = bankCompsView(jpm.results, starting, [], []);
    const added = bankCompsView(jpm.results, starting, [savedPeer("IBKR")!], []);
    expect(added.peers.length).toBe(base.peers.length + 1);
    expect(added.line!.fit.points.length).toBe(base.line!.fit.points.length);
    expect(added.ranges.priceToTangibleBook!.statistics.count).toBe(base.ranges.priceToTangibleBook!.statistics.count);
    expect(added.ranges.priceEarnings!.statistics.count).toBe(base.ranges.priceEarnings!.statistics.count + 1);
    const rows = peerTableRows(added, jpm.results, "JPMorgan Chase", null);
    expect(rows.find((row) => row.key === "IBKR")!.label).toContain("Class A only, P/TBV and ROTCE not comparable");
    const median = rows.find((row) => row.key === "median")!.cells![1]!;
    expect(median.value).toBeCloseTo(base.ranges.priceToTangibleBook!.statistics.median, 9);
    expect(median.source.kind === "model" && median.source.formula).toContain("without IBKR (Class A only: not comparable)");
  });

  it("always shows the company's own P/TBV and P/E and the gap to the peers' median, in the comps and the key figures", () => {
    for (const c of cases.filter((x) => ["JPM", "AXP", "HOOD", "IBKR"].includes(x.ticker))) {
      const view = bankCompsView(c.results, c.context.reference.peerFigures, [], []);
      const rows = peerTableRows(view, c.results, c.snapshot.financials.identity.name, c.snapshot.quote);
      const gap = rows.find((row) => row.key === "gap")!;
      const median = rows.find((row) => row.key === "median")!;
      const pe = PEER_ORDER.indexOf("priceEarnings");
      expect(gap.cells![pe]!.value).toBeCloseTo(view.own.priceEarnings! / median.cells![pe]!.value! - 1, 9);
      const key = keyFigureRows(c.results, c.snapshot.financials, c.snapshot.quote);
      expect(key.find((row) => row.key === "own-priceEarnings")!.cells![0]!.value).toBeCloseTo(c.results.comps.own.priceEarnings!, 9);
      expect(key.find((row) => row.key === "gap-priceEarnings")!.cells![0]!.value).not.toBeNull();
      const ptbvGap = key.find((row) => row.key === "gap-priceToTangibleBook")!.cells![0]!;
      if (c.ticker === "IBKR") expect(ptbvGap.source.kind === "missing" && ptbvGap.source.reason).toContain("Class A only: not comparable");
      else expect(ptbvGap.value).not.toBeNull();
    }
  });

  it("matches the spec's own comps on the starting peers", () => {
    const view = bankCompsView(jpm.results, jpm.context.reference.peerFigures, [], []);
    expect(view.line?.fitted).toBeCloseTo(jpm.results.comps.ptbvOnRotce!.fitted, 9);
    expect(view.ranges.priceEarnings?.mid).toBeCloseTo(jpm.results.comps.priceEarnings!.mid, 9);
  });

  it("draws the line across the peers and marks the company", () => {
    const geometry = regressionGeometry(bankCompsView(jpm.results, jpm.context.reference.peerFigures, [], []));
    expect(geometry.line).not.toBeNull();
    expect(geometry.own?.x).toBeCloseTo(jpm.results.figures!.rotce.returnOnBook!, 9);
    expect(geometry.xRange[0]).toBeLessThan(Math.min(...geometry.points.map((p) => p.x)));
  });
});

describe("the bank deals", () => {
  it("lists every deal newest first with its P/E basis, each multiple opening its merger filing with the adviser's words", () => {
    const rows = dealRows(jpm.context.deals);
    expect(rows.length).toBe(jpm.context.deals.length);
    const dates = jpm.context.deals.map((d) => d.announced).sort().reverse();
    expect(rows.map((row) => jpm.context.deals.find((d) => d.id === row.key)!.announced)).toEqual(dates);
    const deal = jpm.context.deals.find((d) => d.multiples.priceToTangibleBook !== undefined && d.quotes.some((q) => q.metric === "priceToTangibleBook"))!;
    const source = dealSource(deal, "priceToTangibleBook");
    expect(source.kind === "reported" && source.url).toBe(deal.filing.url);
    expect(source.kind === "reported" && source.note).toContain(deal.quotes.find((q) => q.metric === "priceToTangibleBook")!.words);
  });

  it("never offers an equity-value quote as a multiple's source", () => {
    const deal = jpm.context.deals.find((d) => d.quotes.some((q) => q.metric === "equityValue"))!;
    const source = dealSource(deal, "equityValue");
    const words = deal.quotes.find((q) => q.metric === "equityValue")!.words;
    expect(source.kind === "reported" && source.note).not.toContain(words);
  });
});

describe("the excess return tables", () => {
  it("edits a setting through the store's change, keeping the hold within the fade", () => {
    let settings: BankSettings = jpm.results.settings;
    const edit = (change: (s: BankSettings) => BankSettings) => {
      settings = change(settings);
    };
    const rows = assumptionRows(settings, jpm.defaults.settings, jpm.defaults.fieldNotes ?? {}, edit);
    rows.find((row) => row.key === "fadeEndYear")!.cells![0]!.onEdit!(3);
    expect(settings.fadeEndYear).toBe(3);
    expect(settings.holdYears).toBe(3);
    rows.find((row) => row.key === "costOfEquity")!.cells![0]!.onEdit!(0.11);
    expect(settings.costOfEquity).toBe(0.11);
  });

  it("sums the build-up to the value per share, and marks the grid's centre as the value in use", () => {
    const er = jpm.results.excessReturn;
    if (!er.ok) throw new Error("JPM must value");
    const summary = excessSummaryRows(jpm.results, jpm.snapshot.quote);
    expect(summary.find((row) => row.key === "perShare")!.cells![0]!.value).toBeCloseTo(er.perShare!, 9);
    const build = buildUpTable(jpm.results);
    expect(build.columns.length).toBe(er.years.length + 1);
    const grid = gridTable(jpm.results);
    const centre = grid.rows.flatMap((row) => row.cells ?? []).find((cell) => cell?.base);
    // The grid's terminal returns are rounded to a ten-thousandth of a point: its centre is the value to the cent.
    expect(centre?.value).toBeCloseTo(er.perShare!, 2);
  });

  it("says in one sentence that tangible common equity adds back no deferred tax on intangibles", () => {
    expect(TCE_DEFINITION).toMatch(/^[^.]+\.$/);
    expect(TCE_DEFINITION).toMatch(/without adding back the deferred tax liability/);
    const book = excessSummaryRows(jpm.results, jpm.snapshot.quote).find((row) => row.key === "book")!.cells![0]!;
    expect(book.source?.kind === "model" ? book.source.formula : "").toContain(TCE_DEFINITION);
    const capital = readFileSync(new URL("../../../src/components/tabs/bank/Capital.tsx", import.meta.url), "utf8");
    expect(capital).toMatch(/\{TCE_DEFINITION\}/);
  });
});

describe("the capital tables", () => {
  it("label the stress as beside the value, and mark the peak year", () => {
    const stress = stressTable(jpm.results);
    expect(stress.columns.map((c) => c.label)).toEqual(["1x peak", "2x peak", "3x peak"]);
    const charge = chargeOffTable(jpm.results);
    expect(charge.columns.filter((c) => c.base).length).toBe(1);
    expect(jpm.results.stress.changesValue).toBe(false);
  });
});

describe("the bank workbook", () => {
  it.each(cases.filter((c) => c.results.excessReturn.ok).map((c) => [c.ticker, c] as const))("%s: the excess-return formulas give the engine's value per share and its dividend discount", (_, c) => {
    const er = c.results.excessReturn;
    if (!er.ok) return;
    const workbook = buildBankWorkbook({
      company: c.snapshot.financials,
      quote: c.snapshot.quote,
      results: c.results,
      peers: { starting: c.context.reference.peerFigures, added: [], removed: [] },
      deals: c.context.deals,
      generatedOn: "2026-12-11",
    });
    const sheet = findSheet(workbook, BANK_SHEET.value);
    const equity = shown(sheet.cells.get(erCell(ER_ROW.equityValue))) as number;
    expect(equity).toBeCloseTo(er.equityValue / 1e6, 4);
    if (er.perShare !== null) {
      expect(shown(sheet.cells.get(erCell(ER_ROW.perShare))) as number).toBeCloseTo(er.perShare, 6);
      expect(shown(sheet.cells.get(erCell(ER_ROW.ddmPerShare))) as number).toBeCloseTo(er.dividendDiscount.perShare!, 6);
      expect(shown(sheet.cells.get(erCell(ER_ROW.difference))) as number).toBeCloseTo(0, 6);
    }
    expect(workbook.sheets.map((s) => s.name)).toEqual(Object.values(BANK_SHEET));
  });

  it("moves the value when a blue cell is changed, as the engine does", () => {
    const workbook = buildBankWorkbook({
      company: jpm.snapshot.financials,
      quote: jpm.snapshot.quote,
      results: jpm.results,
      peers: { starting: jpm.context.reference.peerFigures, added: [], removed: [] },
      deals: jpm.context.deals,
      generatedOn: "2026-12-11",
    });
    const sheet = findSheet(workbook, BANK_SHEET.value);
    setValue(sheet, erCell(ER_ROW.costOfEquity), 0.12, { role: "input" });
    setValue(sheet, erCell(ER_ROW.holdYears), 3, { role: "input" });
    evaluateWorkbook(workbook);
    const settings = { ...jpm.results.settings, costOfEquity: 0.12, holdYears: 3 };
    const expected = bankSpec.evaluate(jpm.snapshot.financials, jpm.snapshot.quote, settings, jpm.context).excessReturn;
    if (!expected.ok) throw new Error("must value");
    expect(shown(sheet.cells.get(erCell(ER_ROW.perShare))) as number).toBeCloseTo(expected.perShare!, 6);
  });
});
