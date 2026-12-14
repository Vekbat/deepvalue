// The parts views' pure helpers (components/tabs/parts/*.ts) on the five saved companies, and the parts workbook's
// live formulas (export/kinds/parts.ts) evaluated against the engine.

import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SheetCell, SheetRow } from "@/components/ui/Sheet";
import { excludedParts, methodShort, methodWords, negativePartWords, valueTitle } from "@/components/tabs/parts/cells";
import { holdingsSummaryRows, holdingsTable, lboAssumptionRows, lboSummaryRows, lboYearTable, phoneYearKeys } from "@/components/tabs/parts/lboTables";
import {
  crossCheckNotes,
  PEER_COLUMNS,
  peerOutlierNotes,
  segmentGapNotes,
  foldedPeers,
  peerTableFor,
  memoWords,
  notAPartsStatementWords,
  partsStatementLines,
  benchmarkTables,
  checkRows,
  crossCheckRows,
  glanceRows,
  marketRows,
  memoRows,
  peerTableRows,
  reconciliationTable,
  segmentTable,
} from "@/components/tabs/parts/tables";
import { bridgeRows, gridTable, impliedRows, PARTS_COLUMNS, partsColumnKeys, partsTableRows, phonePartsColumns, withColumns, withPart } from "@/components/tabs/parts/valueTables";
import { COVER_ROW } from "@/export/kinds/common";
import { buildPartsWorkbook, INVESTMENTS_BRIDGE_OFFSET, PART_COLUMN, partsLayout, PARTS_SHEET, type PartsWorkbookInput } from "@/export/kinds/parts";
import { evaluateWorkbook } from "@/export/formulas";
import { address, findSheet, setValue, shown } from "@/export/model";
import { formatFigure } from "@/workspace/format";
import { caveatsFor } from "@/workspace/caveats";
import { statementTables } from "@/workspace/tables/statements";
import { kindTabs, kindWarnings } from "@/workspace/kinds";
import { earningsView, ownerTaxRate, partsPlan, partsSpec, readBenchmark } from "@/workspace/kinds/parts";
import { PARTS_TICKERS, decemberCase, partsCase, revalue, type PartsCase } from "./viewsFixture";

vi.mock("server-only", () => ({}));

let cases: PartsCase[] = [];
const byTicker = (ticker: string): PartsCase => cases.find((c) => c.ticker === ticker)!;

const history = new Map<string, PartsCase>();
const december = (ticker: string) => history.get(ticker)!;

beforeAll(async () => {
  cases = await Promise.all(PARTS_TICKERS.map(partsCase));
  for (const c of cases) history.set(c.ticker, decemberCase(c));
});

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
      if (cell.source.kind === "model" || cell.source.kind === "derived") expect(cell.source.formula.length, `${row.label}: a formula with no words`).toBeGreaterThan(3);
    }
  }
}

const workbookInput = (c: PartsCase, results = c.results): PartsWorkbookInput => ({
  company: c.snapshot.financials,
  quote: c.snapshot.quote,
  results,
  peerFigures: c.data.context.reference.peerFigures,
  benchmarks: c.data.context.reference.benchmarks,
  notes: c.defaults.notes,
  savedData: true,
  tabs: kindTabs("parts", c.data.context),
  generatedOn: "2026-12-11",
});

describe("every parts company's tables", () => {
  it.each(PARTS_TICKERS)("%s: no NaN, Infinity or undefined reaches a cell, and every cell has its source", (ticker) => {
    const c = byTicker(ticker);
    const { results, snapshot, defaults, data } = c;
    const company = snapshot.financials;
    const quote = snapshot.quote;
    const fieldNotes = defaults.fieldNotes ?? {};
    const tables: SheetRow[][] = [
      segmentTable(company, "annual").rows,
      segmentTable(company, "quarterly").rows,
      reconciliationTable(company).rows,
      glanceRows(results),
      marketRows(results, quote),
      ...benchmarkTables(results, data.context.reference.benchmarks).map((table) => table.rows),
      peerTableRows(results, data.context.reference.peerFigures, company.identity.name, quote),
      crossCheckRows(results),
      partsTableRows(results, defaults.settings, fieldNotes, undefined).rows,
      bridgeRows(results, quote),
      gridTable(results).rows,
      impliedRows(results, quote),
      lboAssumptionRows(results, defaults.settings.feeLbo, fieldNotes, undefined).rows,
      lboSummaryRows(results, quote),
      lboYearTable(results).rows,
      holdingsSummaryRows(results),
      holdingsTable(company).rows,
      memoRows(partsSpec.memoFacts(results, company, quote)),
      checkRows(partsSpec.outputChecks(results, quote)),
    ];
    for (const rows of tables) {
      for (const text of texts(rows)) expect(text).not.toMatch(/\bNaN\b|\bInfinity\b|\bundefined\b|\bnull\b|\[object Object\]/);
      checkSources(rows);
    }
    expect(segmentTable(company, "annual").rows.length).toBeGreaterThan(5);
    expect(valueTitle(results, company.identity.name, quote)).toMatch(/a share/);
  });

  it("show a part with no filed figure as not valued, never as zero (KKR's Global Atlantic, ticked back into the sum)", () => {
    const kkr = byTicker("KKR");
    const settings = structuredClone(kkr.defaults.settings);
    settings.parts = settings.parts.map((part) => (part.id === "insurance" ? { ...part, included: true } : part));
    const results = revalue(kkr, settings);
    const unvalued = results.valuation.parts.filter((part) => part.included && part.value === null);
    expect(unvalued.map((part) => part.id)).toContain("insurance");
    const table = partsTableRows(results, settings, {}, undefined).rows;
    const glance = glanceRows(results);
    for (const part of unvalued) {
      for (const rows of [table, glance]) {
        const row = rows.find((r) => r.key === part.id)!;
        const value = row.cells!.find((cell) => cell?.display === "Not valued");
        expect(value, `${part.label}`).toBeDefined();
        expect(value!.value).toBeNull();
        expect(value!.source.kind).toBe("missing");
        expect(row.cells!.filter((cell) => cell && cell.value === 0)).toEqual([]);
      }
    }
  });

  it("withhold KKR’s valuation pending reconciliation of Global Atlantic and its investment bridge", () => {
    const kkr = byTicker("KKR");
    const insurer = kkr.results.valuation.parts.find((part) => part.id === "insurance")!;
    expect(insurer.included).toBe(false);
    expect(kkr.results.headline.method).toContain("excluding Global Atlantic");
    expect(kkr.results.headline.method).not.toMatch(/floor/i);
    expect(valueTitle(kkr.results, "KKR", kkr.snapshot.quote)).toContain("excluding Global Atlantic");
    const note = kkr.results.notes.find((n) => n.startsWith("The subtotal excludes Global Atlantic"))!;
    // The latest book value stated: the 10-Q's at 2026-09-30, quoted, not the 10-K's 33,050.5m.
    expect(note).toContain(`KKR's book value, which includes its net investment in Global Atlantic, is 35,512.1m at 2026-09-30 (its 10-Q, 0001404912-26-000034, MD&A, non-GAAP: "KKR Book Value(1) $35,512,081", in thousands)`);
    expect(note).not.toContain("33,050.5");
    expect(note).toMatch(/operating earnings \(its segment.s measure\) are [\d,.]+m/);
    expect(note).toContain("Global Atlantic book of $11,984.661m");
    expect(note).toContain("000140491226000030/q326earningsrelease_vf.htm");
    expect(kkr.results.headline).toMatchObject({ perShare: null, short: "Partial sum", low: null, high: null });
    expect(kkr.results.priceImplied).toBeNull();
    expect(partsSpec.footballRows(kkr.results, kkr.data.context, kkr.snapshot.quote).some((r) => r.id === "sumOfParts" || r.method === "lbo")).toBe(false);
    for (const rows of [partsTableRows(kkr.results, kkr.defaults.settings, {}, undefined).rows, glanceRows(kkr.results)]) {
      const cell = rows.find((r) => r.key === "insurance")!.cells!.find((c) => c?.text === "Unresolved" || c?.display === "Unresolved");
      expect(cell).toBeDefined();
    }
    expect(kkr.data.context.ticker).toBe("KKR");
  });

  it("state Berkshire's left-out industrial (HON, and why) and show the lower quartile's value beside the median", () => {
    const brk = december("BRK-B");
    const pm = brk.results.peerMultiples.find((p) => p.reading.group.id === "industrials")!;
    expect(pm.reading.values.map((v) => v.ticker)).toEqual(["MMM", "DOV", "ITW", "IR", "FTV", "DD"]);
    expect(pm.reading.leftOut).toEqual([{ ticker: "HON", why: expect.stringMatching(/^HON is left out: .*Aerospace spin-off/) }]);
    // No pro forma median is supportable while Honeywell mixes periods.
    expect(pm.reading.withExcluded).toBeNull();
    expect(pm.reading.lowerQuartile).toBeCloseTo(15.305, 9);
    expect(pm.atLowerQuartile!.multiple).toBeCloseTo(15.305, 9);
    expect(pm.atLowerQuartile!.inUse).toBeCloseTo(brk.results.headline.perShare!, 9);
    // The value is linear in the multiple: the drop is the turns off times the part's EBITDA a share.
    const part = brk.results.valuation.parts.find((p) => p.id === pm.partId)!;
    const shares = brk.results.valuation.bridge.shares!;
    expect(pm.atLowerQuartile!.perShare!).toBeCloseTo(pm.atLowerQuartile!.inUse! - ((pm.used! - 15.305) * part.metric!.value) / shares, 6);
    expect(brk.results.partNotes[pm.partId]).toMatch(/EV\/EBITDA 17\.19x: the median EV\/EBITDA of 6 diversified industrials, 17\.19x, HON left out; see Comps\. Beside it, not used: their lower quartile, 15\.3\dx/);
    expect(brk.results.notes.some((n) => /^At the diversified industrials' lower quartile, 15\.3\dx, Manufacturing would give \$\d+\.\d\d a share, against \$\d+\.\d\d on the multiple in use/.test(n))).toBe(true);
    const table = benchmarkTables(brk.results, brk.data.context.reference.benchmarks).find((t) => t.id === "parts-comps-benchmark-industrials")!;
    expect(table.rows.map((r) => r.key)).toEqual(expect.arrayContaining(["HON", "lowerQuartile", "perShareAtLowerQuartile", "perShareInUse"]));
    expect(table.rows.find((r) => r.key === "HON")!.cells![0]!.display).toBe("Left out");
    expect(table.description).toMatch(/HON is left out: .*At their lower quartile, 15\.3\dx, the value would be \$\d+\.\d\d a share/);
  });

  it("say the reader took a part out only where it starts in the sum (Berkshire's underwriting part starts out)", () => {
    const brk = byTicker("BRK-B");
    expect(brk.results.valuation.parts.find((p) => p.id === "underwriting")!.included).toBe(false);
    expect(excludedParts(brk.results, brk.defaults.settings)).toEqual([]);
    const settings = withPart(brk.defaults.settings, "bnsf", (p) => ({ ...p, included: false }));
    expect(excludedParts(revalue(brk, settings), brk.defaults.settings).map((p) => p.id)).toEqual(["bnsf"]);
  });

  it("excludes a stale FERG period even with an otherwise valid multiple", () => {
    const context = december("BRK-B").data.context;
    const benchmarks = context.reference.benchmarks!;
    expect(benchmarks.FERG!.figures.evEbitda).toBeGreaterThan(0);
    const stale = { ...benchmarks.FERG!, exclusion: "Financials stop at 2025-07-31." };
    const retail = readBenchmark("retailDistribution", {
      ...context,
      reference: { ...context.reference, benchmarks: { ...benchmarks, FERG: stale } },
    });
    expect(retail.leftOut).toContainEqual({ ticker: "FERG", why: expect.stringMatching(/2025-07-31/) });
    expect(retail.median).toBeCloseTo((12.56 + 12.72) / 2, 10);
  });

  it("name each part's method", () => {
    const words = cases.flatMap((c) => c.results.valuation.parts.map(methodWords));
    expect(words.every((w) => w.length > 3)).toBe(true);
    expect(words).toContain("Market less tax on the gain");
  });

  it("show the fee multiple's peers with the company left out, and the traditional managers' figure beside it, not used, where three others are saved", () => {
    const bx = december("BX");
    // The other managers' implied multiples as the loader hands them over once saved, none flagged (made up here; the saved ones are checked below).
    const figures = { BX: 21.6, KKR: 14.5, APO: 15.8, ARES: 16.2 };
    const benchmarks = { ...bx.data.context.reference.benchmarks };
    for (const [t, x] of Object.entries(figures)) benchmarks[t] = { ticker: t, figures: { impliedFeeMultiple: x }, priceAsOf: "2026-12-08", from: { impliedFeeMultiple: { file: "kind-peer-figures.json", priceAsOf: "2026-12-08" } } };
    const peerFigures = Object.fromEntries(Object.entries(bx.data.context.reference.peerFigures).map(([t, p]) => [t, { ...p, figures: { ...p.figures, ownedInsurerAtNothing: null } }]));
    const context = { ...bx.data.context, reference: { ...bx.data.context.reference, benchmarks, peerFigures } };
    const results = partsSpec.evaluate(bx.snapshot.financials, bx.snapshot.quote, partsSpec.defaults(bx.snapshot.financials, bx.snapshot.quote, context).settings, context);
    const tables = benchmarkTables(results, benchmarks);
    const alt = tables.find((t) => t.id === "parts-comps-benchmark-altManagers")!;
    expect(alt.rows.find((row) => row.key === "BX")!.cells![0]!.display).toBe("Left out");
    expect(alt.rows.find((row) => row.key === "KKR")!.label).toBe("KKR: an upper bound");
    expect(alt.rows.find((row) => row.key === "median")!.cells![0]!.value).toBeCloseTo(15.8, 9);
    const reference = tables.find((t) => t.id === "parts-comps-benchmark-traditionalManagers-reference")!;
    expect(reference.title).toMatch(/^For reference, 17\.18x: 1\.5 times the median EV\/EBITDA of 4 traditional asset managers \(this version's default\), not used$/);
    expect(reference.rows.find((row) => row.key === "used")).toBeUndefined();
  });

  it("with fewer than three others saved, lead on the traditional managers' 17.18x and show the others' implied multiples beside it as a range, each labelled", () => {
    for (const ticker of ["BX", "APO", "ARES"]) {
      const c = december(ticker);
      const tables = benchmarkTables(c.results, c.data.context.reference.benchmarks);
      const used = tables.find((t) => t.id === "parts-comps-benchmark-traditionalManagers")!;
      expect(used.title, ticker).toMatch(/on 17\.18x: 1\.5 times the median EV\/EBITDA of 4 traditional asset managers$/);
      const range = tables.find((t) => t.id === "parts-comps-benchmark-altManagers-reference")!;
      expect(range.title, ticker).toMatch(/^Beside it, not used: other alternative managers' price-implied FRE multiples, \d+\.\d\dx( \([A-Z]+'s [^)]+\))? to \d+\.\d\dx( \([A-Z]+'s [^)]+\))?, a spread of \d+%, fewer than 3$/);
      expect(range.rows.map((row) => row.key), ticker).toEqual(expect.arrayContaining(["low", "high", "spread"]));
      expect(range.rows.find((row) => row.key === "median"), ticker).toBeUndefined();
      expect(range.rows.find((row) => row.key === ticker)!.cells![0]!.display).toBe("Left out");
      expect(range.rows.find((row) => row.key === "KKR")!.cells![0]!.display).toBe("Left out");
    }
    const bx = benchmarkTables(december("BX").results, december("BX").data.context.reference.benchmarks).find((t) => t.id === "parts-comps-benchmark-altManagers-reference")!;
    expect(bx.rows.find((row) => row.key === "APO")!.label).toBe("APO: includes Athene's premium or discount over 1.40x");
    expect(bx.rows.find((row) => row.key === "ARES")!.label).toBe("ARES");
    const ares = benchmarkTables(december("ARES").results, december("ARES").data.context.reference.benchmarks).find((t) => t.id === "parts-comps-benchmark-altManagers-reference")!;
    expect(ares.rows.find((row) => row.key === "BX")!.label).toBe("BX: includes its recurring carry");
    // KKR still reads the other three, and its own implied multiple is withheld.
    const kkr = december("KKR");
    expect(benchmarkTables(kkr.results, kkr.data.context.reference.benchmarks).some((t) => t.id === "parts-comps-benchmark-altManagers")).toBe(true);
    expect(kkr.results.priceImplied).toBeNull();
    expect(impliedRows(kkr.results, kkr.snapshot.quote)).toEqual([]);
    // Apollo's Athene is on the life insurers' median (1.40x), so its own implied multiple carries only a premium over that.
    expect(december("APO").results.priceImplied!.caveat).toMatch(/^includes Athene's premium over 1\.40x:/);
    expect(december("BX").results.priceImplied!.caveat).toMatch(/^includes its recurring carry/);
    expect(december("ARES").results.priceImplied!.caveat).toBeNull();
  });

  it("name every manager's cross-check P / FRE, with one numbered note, the same words on every page, on whose prices carry insurers (design fix 6)", () => {
    const note =
      "APO's price pays for Athene and KKR's for Global Atlantic, as well as their fee businesses: each P / FRE is a whole-company price over fee-related earnings, so the range checks the whole company, not the fee business alone. KKR's Global Atlantic is excluded from KKR's subtotal while APO's Athene is valued at the life insurers' median P/B ex-AOCI, 1.40x, so the two are not like for like.";
    for (const ticker of ["BX", "KKR", "APO", "ARES"]) {
      const c = december(ticker).results.crossCheck;
      expect(c.label, ticker).toBe("P / FRE");
      expect(c.insurers, ticker).toBe(note);
      expect(c.note, ticker).not.toMatch(/Athene|Global Atlantic/);
      const rows = crossCheckRows(december(ticker).results);
      expect(rows[0], ticker).toMatchObject({ label: "P / FRE of the other managers", marks: ["1"] });
      expect(crossCheckNotes(december(ticker).results), ticker).toEqual([{ mark: "1", text: note }]);
    }
    expect(december("BRK-B").results.crossCheck.insurers).toBeNull();
    expect(crossCheckNotes(december("BRK-B").results)).toEqual([]);
  });

  it("put each benchmark peer's figure beside its price date", () => {
    const bx = byTicker("BX");
    const tables = benchmarkTables(bx.results, bx.data.context.reference.benchmarks);
    const alt = tables.find((t) => t.id === "parts-comps-benchmark-altManagers-reference")!;
    for (const ticker of ["APO", "ARES"]) expect(alt.rows.find((row) => row.key === ticker)?.cells?.[1]?.text, ticker).toMatch(/\d{4}/);
    // KKR is left out of the others' figures while Global Atlantic is excluded, and its row says why.
    const kkr = alt.rows.find((row) => row.key === "KKR")?.cells?.[0];
    expect(kkr?.display).toBe("Left out");
    expect(JSON.stringify(kkr?.source)).toMatch(/KKR is left out until its owned insurer is valued/);
    const used = tables.find((t) => t.id === "parts-comps-benchmark-traditionalManagers")!;
    expect(used.rows.find((row) => row.key === "used")?.cells?.[0]?.value).toBeCloseTo(bx.results.valuation.parts[0]!.multiple!.value, 6);
    expect(used.rows.find((row) => row.key === "BLK")?.cells?.[1]?.text).toMatch(/\d{4}/);
  });
});

describe("what the price implies", () => {
  it.each(PARTS_TICKERS)("%s: re-valued on the implied setting, the parts add to the share price", (ticker) => {
    const c = byTicker(ticker);
    const implied = c.results.priceImplied;
    if (!implied) return;
    const ids = new Set(implied.parts.map((part) => part.id));
    let settings = c.results.settings;
    for (const part of c.results.valuation.parts.filter((p) => ids.has(p.id))) {
      const multiple = implied.what === "feeMultiple" ? (implied.inUse !== null ? implied.implied : part.multiple!.value + implied.implied) : part.multiple!.value * implied.implied;
      settings = withPart(settings, part.id, (p) => ({ ...p, multiple }));
    }
    expect(revalue(c, settings).valuation.bridge.perShare).toBeCloseTo(c.results.price!, 6);
  });
});

describe("the parts table on a phone and at 1440 (design fixes 1 and 2)", () => {
  it("shows a phone each part's multiple, value and value per share, the rest a tap on the value", () => {
    for (const c of cases) {
      const table = withColumns({ columns: PARTS_COLUMNS, rows: partsTableRows(c.results, c.defaults.settings, {}, undefined).rows }, partsColumnKeys(c.results, true));
      expect(phonePartsColumns(table.columns).map((col) => col.label), c.ticker).toEqual(["Multiple", "Value", "Per share"]);
      for (const row of table.rows) expect(row.cells?.length, `${c.ticker} ${row.key}`).toBe(3);
      // The value's own source carries the metric, the setting and the claims, so nothing is lost on a phone.
      const part = c.results.valuation.parts.find((p) => p.included && p.value !== null && p.metric)!;
      const value = table.rows.find((r) => r.key === part.id)!.cells![1]!;
      expect(JSON.stringify(value.source), c.ticker).toContain(part.metricLabel);
    }
  });

  it("drops the claims column at 1440 where no part carries claims, and the gross value where one does, so the table fits its column", () => {
    for (const ticker of ["BX", "KKR", "APO", "ARES"]) expect(partsColumnKeys(byTicker(ticker).results, false), ticker).toEqual(["method", "metric", "setting", "gross", "value", "share", "perShare"]);
    expect(partsColumnKeys(byTicker("BRK-B").results, false)).toEqual(["method", "metric", "setting", "claims", "value", "share", "perShare"]);
    // The method short in the column, in full in its source; Berkshire's first part named for what it computes.
    const brk = byTicker("BRK-B");
    const listed = brk.results.valuation.parts.find((p) => p.id === "listedEquities")!;
    expect(methodShort(listed)).toBe("Market less tax");
    expect(methodWords(listed)).toBe("Market less tax on the gain");
    expect(brk.results.valuation.parts[0]!.label).toBe("Insurance investments less float");
    for (const c of cases) for (const part of c.results.valuation.parts) expect(methodShort(part).length, `${c.ticker} ${part.id}`).toBeLessThanOrEqual(17);
  });
});

describe("the base statements (design fix 3)", () => {
  it("leave out the lines a parts company does not carry, on the tab and in the workbook, and say so", () => {
    for (const c of cases) {
      const company = c.snapshot.financials;
      const tables = statementTables(company, "annual", caveatsFor(company, []), partsStatementLines(c.results.family));
      const keys = [...tables.income, ...tables.balance, ...tables.cashFlow].map((row) => row.key);
      for (const gone of ["costOfRevenue", "operatingIncome", "ebitda", "ebitdaMargin", "totalCurrentAssets", "totalCurrentLiabilities", "totalDebt", "netDebt", "freeCashFlow"]) {
        expect(keys, `${c.ticker} ${gone}`).not.toContain(gone);
      }
      expect(keys.includes("stockBasedCompensation"), c.ticker).toBe(c.results.family === "altManager");
      expect(tables.income.find((row) => row.key === "revenue")?.label, c.ticker).toBe("Total revenues, as consolidated");
      expect(keys, c.ticker).toContain("netIncome");
      const sheet = findSheet(buildPartsWorkbook(workbookInput(c)), PARTS_SHEET.financials);
      const words = [...sheet.cells.values()].map((cell) => String(cell.value ?? ""));
      expect(words.some((w) => w.startsWith("Total revenues, as consolidated")), c.ticker).toBe(true);
      expect(words.some((w) => /^(Operating income|EBITDA|Total current assets|Net debt|Free cash flow)\b/.test(w)), c.ticker).toBe(false);
      expect(words.some((w) => w.includes(`Left out: ${notAPartsStatementWords(c.results.family)}.`)), c.ticker).toBe(true);
    }
  });
});

describe("the checks on lines no part reads (design fix 4)", () => {
  it("are left out of the overview and the workbook's notes, and the restatement warning stays", () => {
    for (const c of cases) {
      const company = c.snapshot.financials;
      const split = kindWarnings("parts", company.warnings);
      expect(split.shown.some((w) => /^(Cost of revenue|Current assets|Current liabilities|Total debt|Diluted share count|Stock-based compensation) is not available/.test(w.message)), c.ticker).toBe(false);
      expect(split.shown.some((w) => w.line === "operatingIncome"), c.ticker).toBe(false);
      expect(split.leftOut.length, c.ticker).toBeGreaterThan(0);
      const sheet = findSheet(buildPartsWorkbook(workbookInput(c)), PARTS_SHEET.notes);
      const words = [...sheet.cells.values()].map((cell) => String(cell.value ?? ""));
      expect(words.some((w) => w.startsWith("Cost of revenue is not available")), c.ticker).toBe(false);
    }
    const bx = kindWarnings("parts", byTicker("BX").snapshot.financials.warnings);
    expect(bx.shown.some((w) => w.line === "revenue" && /fourth quarter/.test(w.message))).toBe(true);
  });
});

describe("the reader's prose (design fix 5)", () => {
  it("never names the runbook: the defaults are this version's", () => {
    for (const c of cases) {
      const prose = JSON.stringify([c.results.notes, c.results.partNotes, c.defaults.notes, c.defaults.fieldNotes, c.results.valuation.parts.map((p) => p.haircut?.basis ?? ""), benchmarkTables(c.results, c.data.context.reference.benchmarks)]);
      expect(prose, c.ticker).not.toMatch(/runbook/i);
      const sheets = buildPartsWorkbook(workbookInput(c)).sheets.flatMap((sheet) => [...sheet.cells.values()].map((cell) => String(cell.value ?? "")));
      expect(sheets.filter((w) => /runbook/i.test(w)), c.ticker).toEqual([]);
    }
    expect(JSON.stringify(benchmarkTables(byTicker("BRK-B").results, byTicker("BRK-B").data.context.reference.benchmarks))).toContain("the two largest US railroads that stay listed");
  });
});

describe("Berkshire's negative insurance part (design fix 8)", () => {
  it("is named for what it computes, explained in one line, and in parentheses and derived in the memo", () => {
    const brk = byTicker("BRK-B");
    const part = brk.results.valuation.parts[0]!;
    expect(part.label).toBe("Insurance investments less float");
    expect(part.value!).toBeLessThan(0);
    expect(negativePartWords(brk.results)).toBe(
      "Insurance investments less float is negative, in parentheses, because the insurance float it owes is larger than the investments valued in it: it also funds listed equities and cash and Treasuries, which are counted in their own parts.",
    );
    for (const ticker of ["BX", "KKR", "APO", "ARES"]) expect(negativePartWords(byTicker(ticker).results), ticker).toBeNull();
    const fact = partsSpec.memoFacts(brk.results, brk.snapshot.financials, brk.data.quote).find((f) => f.label === part.label)!;
    expect(fact.value).toBe("($140,768 million)");
    const facts = partsSpec.memoFacts(brk.results, brk.snapshot.financials, brk.data.quote);
    expect(facts.find((f) => f.label === `${part.label}: how it is valued`)!.value).toMatch(/^\(12%\) of the sum: /);
    const bnsf = facts.find((f) => f.label === "BNSF: how it is valued")!;
    expect(bnsf.value).toMatch(/less \$23,\d{3} million BNSF debt\.$/);
    expect(fact.value).not.toContain("−");
    expect(fact.source?.kind).toBe("model");
  });
});

describe("the memo (design fix 9)", () => {
  it("keeps figures in the table, 30 characters or fewer, and gives sentences in words; no reference row reads n/a", () => {
    for (const c of cases) {
      const facts = partsSpec.memoFacts(c.results, c.snapshot.financials, c.data.quote);
      const figures = memoRows(facts).flatMap((row) => (row.cells ?? []).map((cell) => cell!.display ?? ""));
      expect(figures.length, c.ticker).toBeGreaterThan(5);
      for (const figure of figures) expect(figure.length, `${c.ticker} ${figure}`).toBeLessThanOrEqual(30);
      expect(figures.join(" "), c.ticker).not.toMatch(/…|None:/);
      const words = memoWords(facts);
      expect(words.length, c.ticker).toBeGreaterThan(0);
      expect(facts.filter((f) => f.value === "n/a" || /^n\/a/.test(f.value)), c.ticker).toEqual([]);
      for (const f of facts.filter((x) => /for reference$/.test(x.label))) expect(f.source?.kind, `${c.ticker} ${f.label}`).toBe("model");
    }
    const brk = december("BRK-B");
    const mclane = memoRows(partsSpec.memoFacts(brk.results, brk.snapshot.financials, brk.data.quote)).find((row) => row.label === "McLane")!;
    expect(mclane.cells![0]!.display).toBe("$10,863 million");
    const bx = byTicker("BX");
    const reference = partsSpec.memoFacts(bx.results, bx.snapshot.financials, bx.data.quote).find((f) => /for reference$/.test(f.label));
    if (reference) expect(reference.value).not.toBe("n/a");
  });
});

describe("Berkshire's peer tables (design fix 11)", () => {
  it("drop P / FRE for a holding company, here and in the workbook, and fold a group of more than 10 to its first 8", () => {
    const brk = byTicker("BRK-B");
    const peers = peerTableFor("conglomerate", peerTableRows(brk.results, brk.data.context.reference.peerFigures, "Berkshire Hathaway", brk.data.quote));
    expect(peers.columns.map((c) => c.label)).toEqual(["Price", "P / E", "P / B", "Yield", "ROE"]);
    for (const row of peers.rows) if (row.cells) expect(row.cells.length).toBe(5);
    expect(peerTableFor("altManager", []).columns.map((c) => c.label)).toContain("P / FRE");
    const sheet = findSheet(buildPartsWorkbook(workbookInput(brk)), PARTS_SHEET.comps);
    expect([...sheet.cells.values()].some((cell) => cell.value === "P / FRE")).toBe(false);
    const utilities = benchmarkTables(brk.results, brk.data.context.reference.benchmarks).find((t) => t.id === "parts-comps-benchmark-utilities")!;
    const folded = foldedPeers(utilities.rows);
    expect(folded.hidden).toBe(17);
    expect(folded.rows.filter((r) => r.logo)).toHaveLength(8);
    expect(folded.rows.some((r) => r.key === "median")).toBe(true);
    const railroads = benchmarkTables(brk.results, brk.data.context.reference.benchmarks).find((t) => t.id === "parts-comps-benchmark-rail")!;
    expect(foldedPeers(railroads.rows).hidden).toBe(0);
  });
});

describe("the parts' notes (design fix 12)", () => {
  it("give a multiple's median, count and what is left out, and send the reader to Comps for the peers", () => {
    const brk = december("BRK-B");
    expect(brk.defaults.fieldNotes!["part:bhe"]).toMatch(/EV\/EBITDA 12\.79x: the median EV\/EBITDA of 25 regulated utilities, 12\.79x; see Comps\.$/);
    for (const c of cases) {
      for (const [key, note] of Object.entries(c.defaults.fieldNotes ?? {})) {
        if (!key.startsWith("part:")) continue;
        expect(note, `${c.ticker} ${key}`).not.toMatch(/saved figures at prices of/);
        expect(note.length, `${c.ticker} ${key}`).toBeLessThanOrEqual(900);
      }
    }
  });
});

describe("the segment gaps (design fix 14)", () => {
  it("note Berkshire's FY2021 with no segment earnings tagged and Blackstone's FY2021 without Multi-Asset Investing, on the tab and in the workbook", () => {
    expect(segmentGapNotes(byTicker("BRK-B").snapshot.financials)).toEqual([
      "FY2021: no segment's earnings are tagged in the filings for that year, though their revenue is, so the earnings and their sum are dashes.",
    ]);
    expect(segmentGapNotes(byTicker("BX").snapshot.financials)).toEqual([
      "FY2021: Multi-Asset Investing has no tagged figure for that year, so the 3 segments tagged add to $397 million less than the total the segment note gives.",
    ]);
    for (const ticker of ["KKR", "APO"]) expect(segmentGapNotes(byTicker(ticker).snapshot.financials), ticker).toEqual([]);
    // Ares tags only its Other segment for FY2021 and FY2022: the note says so, with the gap.
    expect(segmentGapNotes(byTicker("ARES").snapshot.financials)).toEqual([
      "FY2021: Credit Group, Real Assets Group, Secondaries Group and Private Equity Group have no tagged figure for that year, so the one segment tagged adds to $1,032 million less than the total the segment note gives.",
      "FY2022: Credit Group, Real Assets Group, Secondaries Group and Private Equity Group have no tagged figure for that year, so the one segment tagged adds to $1,444 million less than the total the segment note gives.",
    ]);
    const sheet = findSheet(buildPartsWorkbook(workbookInput(byTicker("BX"))), PARTS_SHEET.segments);
    expect([...sheet.cells.values()].some((cell) => String(cell.value ?? "").includes("Multi-Asset Investing has no tagged figure"))).toBe(true);
  });
});

describe("the managers' peer table (design fix 15)", () => {
  it("counts each column's median by the peers with that figure and notes a multiple above 50x or a negative return", () => {
    const bx = byTicker("BX");
    const rows = peerTableRows(bx.results, bx.data.context.reference.peerFigures, "Blackstone", bx.data.quote);
    const median = rows.find((r) => r.key === "median")!;
    expect(median.label).toBe("Peers' median");
    const count = rows.find((r) => r.key === "count")!;
    const pe = PEER_COLUMNS.findIndex((c) => c.key === "priceEarnings");
    const pes = bx.results.crossCheck.peers.filter((p) => Number.isFinite(p.figures.priceEarnings ?? NaN)).length;
    expect(count.cells![pe]!.value).toBe(pes);
    expect(JSON.stringify(median.cells![pe]!.source)).toContain(`The median of the ${pes} peers`);
    for (const c of cases.filter((x) => x.results.family === "altManager")) {
      const notes = peerOutlierNotes(c.results);
      for (const note of notes) expect(note.text, c.ticker).toMatch(/^[A-Z-]+'s (P \/ FRE|P \/ E|P \/ B|ROE), -?[\d.]+(x|%), (is above 50x|is negative): read the median with it in mind/);
      const marked = peerTableRows(c.results, c.data.context.reference.peerFigures, c.ticker, c.data.quote).flatMap((r) => r.marks ?? []);
      expect(marked.sort(), c.ticker).toEqual(notes.map((n) => n.mark).sort());
    }
    expect(peerOutlierNotes(bx.results).length).toBeGreaterThan(0);
  });
});

describe("the fee business LBO's years (design fix 17)", () => {
  it("show a phone years 1, 3 and 5, and name the ratio 'Debt to earnings'", () => {
    for (const ticker of ["BX", "KKR", "APO", "ARES"]) {
      const c = byTicker(ticker);
      expect(phoneYearKeys(c.results), ticker).toEqual(["y1", "y3", "y5"]);
      const table = withColumns(lboYearTable(c.results), phoneYearKeys(c.results));
      expect(table.columns.map((col) => col.label), ticker).toEqual(["Year 1", "Year 3", "Year 5"]);
      expect(lboYearTable(c.results).rows.find((r) => r.key === "leverage")!.label, ticker).toBe("Debt to earnings");
    }
    expect(phoneYearKeys(byTicker("BRK-B").results)).toEqual([]);
  });
});

describe("BX's implied fee multiple wherever it shows (banker item a)", () => {
  it("is labelled as including its recurring carry in the readings, the range ends, the implied row and the peer rows", () => {
    const kkr = december("KKR");
    const facts = JSON.stringify(kkr.results);
    expect(facts).toMatch(/BX 21\.\d\dx \(includes its recurring carry\)/);
    for (const ticker of ["APO", "ARES"]) {
      const c = december(ticker);
      const tables = benchmarkTables(c.results, c.data.context.reference.benchmarks);
      const range = tables.find((t) => t.rows.some((r) => r.key === "high"))!;
      expect(range.title, ticker).toMatch(/21\.\d\dx \(BX's includes its recurring carry\)/);
      expect(range.rows.find((r) => r.key === "high")!.label, ticker).toBe("Highest (BX: includes its recurring carry)");
    }
    const bx = december("BX");
    const implied = impliedRows(bx.results, bx.data.quote);
    expect(implied.find((r) => r.key === "implied")!.label).toBe("Fee-related earnings multiple the price implies (includes its recurring carry)");
  });
});

describe("KKR's carry pool (banker item c)", () => {
  it("says the pool taken off is the 10-Q's stated figure and may include compensation on realized carry, unsized", () => {
    const kkr = byTicker("KKR");
    expect(kkr.results.partNotes.performanceFees).toContain(
      "The carry pool taken off is the $6,977.2 million payable the 10-Q states at Sep 30, 2026; it may include compensation on carry already realized but not yet paid, which the filing does not size, so the net here may be understated by that amount.",
    );
    for (const ticker of ["BX", "APO", "ARES"]) expect(byTicker(ticker).results.partNotes.performanceFees ?? "", ticker).not.toContain("carry pool taken off");
  });
});

describe("Berkshire's stated float (banker item b)", () => {
  it("is labelled as stated, approximately, in the holdings by year", () => {
    const row = holdingsTable(byTicker("BRK-B").snapshot.financials).rows.find((r) => r.key === "insuranceFloat")!;
    expect(row.label).toBe("Insurance float, as stated (approximately)");
  });
});

describe("the saved implied fee multiples and the earnings view (parts round 4b)", () => {
  it("save each manager's implied FRE multiple as its page computes it, Apollo's with Athene at the life insurers' median", () => {
    for (const ticker of ["BX", "KKR", "APO", "ARES"]) {
      const c = december(ticker);
      const saved = c.data.context.reference.peerFigures[ticker] ?? null;
      if (ticker === "KKR") {
        expect(c.results.priceImplied).toBeNull();
        expect(c.data.context.reference.benchmarks?.KKR?.figures.ownedInsurerAtNothing).toBe(1);
        continue;
      }
      const live = c.results.priceImplied!.implied;
      // The file the other managers read, and the figure the spec saves from the same benchmarks, both match the page.
      const figures = partsSpec.peerFigures(c.snapshot.financials, c.snapshot.quote!.price, c.data.context.reference.benchmarks);
      expect(figures.impliedFeeMultiple, ticker).toBeCloseTo(live!, 9);
      if (saved) expect(saved.figures.impliedFeeMultiple, ticker).toBeCloseTo(live!, 9);
    }
    const apo = december("APO");
    expect(apo.results.priceImplied!.implied).toBeCloseTo(14.11, 2);
    const withBenchmarks = partsSpec.peerFigures(apo.snapshot.financials, apo.snapshot.quote!.price, apo.data.context.reference.benchmarks);
    expect(withBenchmarks.ownedInsurerMultiple).toBeCloseTo(1.4, 2);
    // Without the life insurers' figures, the fallback: Athene at book, and the higher implied multiple it gave (16.55x).
    const without = partsSpec.peerFigures(apo.snapshot.financials, apo.snapshot.quote!.price);
    expect(without.ownedInsurerMultiple).toBe(1);
    expect(without.impliedFeeMultiple).toBeCloseTo(16.55, 2);
    // A manager without a valued insurer saves none.
    expect(partsSpec.peerFigures(december("BX").snapshot.financials, 100).ownedInsurerMultiple).toBeNull();
  });

  it("set KKR's FRE multiple at the median of BX, APO and ARES, each labelled with what it carries", () => {
    const kkr = december("KKR");
    const fee = kkr.results.valuation.parts.find((p) => p.id === "assetManagementFre")!;
    expect(fee.multiple!.value).toBeCloseTo(16.18, 2);
    expect(kkr.defaults.fieldNotes!["part:assetManagementFre"]).toContain("FRE multiple 16.18x: the median price-implied FRE multiple of 3 other alternative managers, 16.18x");
    const facts = JSON.stringify(kkr.results);
    expect(facts).toContain("APO 14.11x (includes Athene's premium or discount over 1.40x)");
    expect(facts).toMatch(/BX 21\.96x \(includes its recurring carry\)/);
    const table = benchmarkTables(kkr.results, kkr.data.context.reference.benchmarks).find((t) => t.id === "parts-comps-benchmark-altManagers")!;
    const row = table.rows.find((r) => r.key === "APO")!;
    expect(row.label).toBe("APO: includes Athene's premium or discount over 1.40x");
    expect(JSON.stringify(row.cells)).toContain(
      "It includes Athene's premium or discount over 1.40x: the figure was saved with Athene valued at the life insurers' median P/B ex-AOCI, 1.40x, so what the price pays for Athene above or below that is in it.",
    );
  });

  it("put Apollo's spread related earnings after tax at its own tagged effective rate, else the 21% statutory rate, labelled", () => {
    const apo = december("APO");
    const plan = partsPlan(apo.snapshot.financials, "altManager");
    const athene = plan.parts.find((p) => p.role === "ownedInsurer")!;
    const tax = ownerTaxRate(apo.snapshot.financials)!;
    // Fiscal 2025, both lines tagged in the 10-K (0001858681-26-000013): 1,276m ÷ 6,677m.
    expect(tax.rate.value).toBeCloseTo(1276 / 6677, 9);
    expect(tax.rate.source).toMatchObject({ kind: "derived" });
    expect((tax.rate.source as { formula: string }).formula).toBe(
      "Fiscal 2025's income tax expense 1,276m (IncomeTaxExpenseBenefit) ÷ income before tax 6,677m (IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest), both tagged in the 10-K 0001858681-26-000013",
    );
    const view = apo.results.earningsView!;
    expect(view.value!).toBeCloseTo(athene.earnings!.value * (1 - 1276 / 6677) * 11.89, -8);
    expect(view.value! / 1e6).toBeCloseTo(31_798.6, 0);
    // It stays a cross-check: the part is valued on its book, and the sum does not move with the view.
    expect(apo.results.valuation.parts.find((p) => p.id === athene.id)!.value).toBeCloseTo(athene.metric!.value * 1.4020773, -6);
    // Where the effective rate is not tagged, the 21% US federal statutory rate, labelled as such.
    const fallback = earningsView({ ...athene, earningsTax: null }, apo.data.context, "APO");
    expect(fallback.note).toContain("are before tax; at 21%, the US federal statutory rate (its effective rate is not tagged), 2,611m after tax");
    expect(fallback.value!).toBeCloseTo(athene.earnings!.value * 0.79 * (view.value! / (athene.earnings!.value * (1 - 1276 / 6677))), -3);
    // A rate the filings do not give as tagged lines (a derived figure) is not used.
    const company = structuredClone(apo.snapshot.financials);
    company.annual.incomeStatements.at(-1)!.incomeTaxExpense = { value: 1, source: { kind: "derived", formula: "made up" } } as never;
    expect(ownerTaxRate(company)).toBeNull();
    // KKR's Global Atlantic has no comparable book, so no earnings view and no rate is read for it.
    expect(december("KKR").results.earningsView?.value ?? null).toBeNull();
  });
});

describe("the parts workbook", () => {
  it.each(PARTS_TICKERS)("%s: the live formulas give the engine's value, and each part's", (ticker) => {
    const c = byTicker(ticker);
    const workbook = buildPartsWorkbook(workbookInput(c));
    const sheet = findSheet(workbook, PARTS_SHEET.value);
    const layout = partsLayout(c.results);
    const cell = (column: number, row: number) => shown(sheet.cells.get(address(column, row)));
    const b = c.results.valuation.bridge;
    expect(cell(PART_COLUMN.inSum, layout.sumRow) as number).toBeCloseTo(b.sumOfParts / 1e6, 6);
    expect(cell(PART_COLUMN.inSum, layout.equityRow) as number).toBeCloseTo(b.equityValue / 1e6, 6);
    expect(cell(PART_COLUMN.inSum, layout.perShareRow) as number).toBeCloseTo(b.perShare!, 6);
    expect(cell(PART_COLUMN.inSum, layout.differenceRow) as number).toBeCloseTo(0, 9);
    for (const part of c.results.valuation.parts) {
      const value = cell(PART_COLUMN.value, layout.partRows[part.id]!);
      if (part.value === null) expect(value).toBe("Not valued");
      else expect(value as number, part.label).toBeCloseTo(part.value / 1e6, 6);
    }
    if (layout.impliedRow) expect(cell(PART_COLUMN.inSum, layout.impliedRow) as number).toBeCloseTo(c.results.priceImplied!.implied, 9);
    expect(workbook.sheets.map((s) => s.name)).toContain(c.results.feeLbo ? "Fee business LBO" : "Holdings and float");
  });

  it("put KKR under review with the figures named, not closed: the bridge is a failing check, and the value is unchanged; the others pass it", () => {
    const kkr = december("KKR");
    const checks = partsSpec.outputChecks!(kkr.results, kkr.snapshot.quote);
    const bridge = checks.find((c) => c.id === "investmentsBridge")!;
    expect(checks[0]!.id).toBe("investmentsBridge");
    expect(bridge.ok).toBe(false);
    expect(bridge.message).toBe(
      "The 14,310.7m of investments valued do not bridge to the 10-Q's 8,902.3m Investments - Asset Management Segment at 2026-09-30: 5,066.7m inside Impact of Consolidation and Other " +
        "is not split by the filing (Strategic Holdings' investments against KKR's interests in its consolidated funds and CLOs); corporate cash 5,735.9m is 692.1m above the MD&A's 5,043.7m, " +
        "not split either. The 5,066.7m is inside the investments valued, at book ($5.52 a share).",
    );
    // 93.32 since parts round 4b: KKR's FRE multiple is the median of BX 21.96x, APO 14.11x (re-saved with Athene at 1.40x) and ARES 16.18x.
    expect(kkr.results.valuation.bridge.perShare).toBeCloseTo(93.32, 2);
    expect(kkr.results.headline.perShare).toBeNull();
    expect(kkr.results.headline.method).toContain("excluding Global Atlantic");
    for (const ticker of ["BX", "APO", "ARES", "BRK-B"]) {
      const c = december(ticker);
      expect(partsSpec.outputChecks!(c.results, c.snapshot.quote).some((x) => x.id === "investmentsBridge"), ticker).toBe(false);
    }
  });

  it("take KKR's unsplit 5,066.7m out when the investments' multiple is set to the one the page gives, by the value a share it names", () => {
    const kkr = byTicker("KKR");
    const take = kkr.results.investmentsBridge!.takeOut!;
    expect(take.amount).toBeCloseTo(5_066_747_000, 0);
    expect(take.multiple).toBeCloseTo((14_310_742_000 - 5_066_747_000) / 14_310_742_000, 3);
    const changed = revalue(kkr, withPart(kkr.results.settings, "investments", (p) => ({ ...p, multiple: take.multiple })));
    expect(changed.valuation.bridge.perShare!).toBeCloseTo(kkr.results.valuation.bridge.perShare! - take.perShare, 6);
    expect(take.perShare).toBeCloseTo(5.52, 2);
  });

  it("bridge KKR's investments to the 10-Q's segment figure in live formulas that give the app's lines, and only KKR's", () => {
    for (const c of cases) {
      const sheet = findSheet(buildPartsWorkbook(workbookInput(c)), PARTS_SHEET.value);
      const titles = [...sheet.cells.entries()].filter(([, cell]) => String(shown(cell)).startsWith("Investments, bridged to the filing's segment figure"));
      expect(titles.length, c.ticker).toBe(c.ticker === "KKR" ? 1 : 0);
    }
    const kkr = byTicker("KKR");
    const bridge = kkr.results.investmentsBridge!;
    const sheet = findSheet(buildPartsWorkbook(workbookInput(kkr)), PARTS_SHEET.value);
    const [titleAddress] = [...sheet.cells.entries()].find(([, cell]) => String(shown(cell)).startsWith("Investments, bridged to the filing's segment figure"))!;
    const top = Number(/\d+$/.exec(titleAddress)![0]);
    const value = (offset: number) => shown(sheet.cells.get(address(PART_COLUMN.inSum, top + offset)));
    const line = (id: string) => bridge.lines.find((l) => l.id === id)!.value / 1e6;
    const o = INVESTMENTS_BRIDGE_OFFSET;
    for (const [offset, id] of [[o.own, "own"], [o.valued, "valued"], [o.unsplit, "unsplit"], [o.segment, "segment"]] as const) expect(value(offset) as number, id).toBeCloseTo(line(id), 6);
    expect(value(o.segment) as number).toBeCloseTo(value(o.stated) as number, 6);
    expect(value(o.stated) as number).toBeCloseTo(8_902.312, 6);
    expect(value(o.unsplit) as number).toBeCloseTo(-5_066.747, 6);
    // The investments part's metric is the bridge's valued line: nothing counted twice or left out between them.
    expect(value(o.partMetric) as number).toBeCloseTo(0, 6);
    expect(value(o.ties)).toBe("No");
  });

  it("move with a blue cell as the engine moves with the setting", () => {
    for (const ticker of ["BX", "BRK-B"]) {
      const c = byTicker(ticker);
      const part = c.results.valuation.parts.find((p) => p.method === "multiple" && p.included && p.value !== null)!;
      const changed = revalue(c, withPart(c.results.settings, part.id, (p) => ({ ...p, multiple: part.multiple!.value + 1 })));
      const workbook = buildPartsWorkbook(workbookInput(c));
      const sheet = findSheet(workbook, PARTS_SHEET.value);
      const layout = partsLayout(c.results);
      setValue(sheet, address(PART_COLUMN.multiple, layout.partRows[part.id]!), part.multiple!.value + 1, { role: "input" });
      const again = evaluateWorkbook(workbook);
      const moved = shown(findSheet(again, PARTS_SHEET.value).cells.get(address(PART_COLUMN.inSum, layout.perShareRow))) as number;
      expect(moved).toBeCloseTo(changed.valuation.bridge.perShare!, 6);
      expect(moved).toBeGreaterThan(c.results.valuation.bridge.perShare!);
    }
  });

  it("take a part out of the sum when its counted cell is set to zero", () => {
    const c = byTicker("BRK-B");
    const part = c.results.valuation.parts.find((p) => p.id === "listedEquities")!;
    const changed = revalue(c, withPart(c.results.settings, part.id, (p) => ({ ...p, included: false })));
    const workbook = buildPartsWorkbook(workbookInput(c));
    const sheet = findSheet(workbook, PARTS_SHEET.value);
    const layout = partsLayout(c.results);
    setValue(sheet, address(PART_COLUMN.counted, layout.partRows[part.id]!), 0, { role: "input" });
    const again = evaluateWorkbook(workbook);
    expect(shown(findSheet(again, PARTS_SHEET.value).cells.get(address(PART_COLUMN.inSum, layout.perShareRow))) as number).toBeCloseTo(changed.valuation.bridge.perShare!, 6);
    expect(changed.headline.perShare).toBeNull();
    expect(shown(findSheet(again, PARTS_SHEET.cover).cells.get(`B${COVER_ROW.live}`))).toBe("—");
    expect(shown(findSheet(again, PARTS_SHEET.cover).cells.get(`B${COVER_ROW.againstPrice}`))).toBe("—");
  });
});
