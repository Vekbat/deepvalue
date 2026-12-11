// The insurer views' design fixes (K11): what a phone and a non-specialist reader see, on all 18 saved insurers.

import { describe, expect, it } from "vitest";
import { amount, INSURER_TERMS, plainMethod, plainRangeLabel } from "@/components/tabs/insurer/cells";
import { ACQUIRER_LENGTH, compsImpliedRows, DEAL_COLUMNS, INSURER_STATEMENT_LINES, shortName, isMemoFigure, keyFigureRows, MEMO_FIGURE_LENGTH, memoRows, memoWords, NOT_AN_INSURER_STATEMENT_LINE } from "@/components/tabs/insurer/tables";
import { capitalRuleTable } from "@/components/tabs/insurer/underwritingTables";
import { buildUpTable, gridTable, phoneBuildUpKeys, withColumns } from "@/components/tabs/insurer/valueTables";
import { buildInsurerWorkbook, INSURER_SHEET } from "@/export/kinds/insurer";
import { findSheet } from "@/export/model";
import { insurerSpec } from "@/workspace/kinds/insurer";
import { statementTables } from "@/workspace/tables/statements";
import { INSURERS, insurerCase } from "./viewsFixture";

const cases = INSURERS.map(insurerCase);
const workbookOf = (c: (typeof cases)[number]) =>
  buildInsurerWorkbook({
    company: c.snapshot.financials,
    quote: c.snapshot.quote,
    results: c.results,
    peerFigures: c.context.reference.peerFigures,
    notes: c.defaults.notes,
    savedData: true,
    generatedOn: "2026-12-11",
  });
const cellTexts = (c: (typeof cases)[number], sheet: string): string[] => [...findSheet(workbookOf(c), sheet).cells.values()].map((cell) => String(cell.value ?? ""));

describe("the memo's facts", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: figures in the table, sentences in words, each fact once, the headline still in the table", (_, c) => {
    const facts = insurerSpec.memoFacts(c.results, c.snapshot.financials, c.snapshot.quote);
    const rows = memoRows(facts).filter((row) => row.cells);
    const words = memoWords(facts);
    expect(rows.length + words.length).toBe(facts.length);
    for (const row of rows) expect(row.cells![0]!.display!.length).toBeLessThanOrEqual(MEMO_FIGURE_LENGTH);
    // The view opens on insurer-memo/Valuation-1/: the value per share stays a figure in the table.
    if (c.results.headline.perShare !== null) expect(rows.find((row) => row.key === "Valuation-1")?.label).toBe("Value per share");
    expect(words.map((w) => w.label)).toContain("Method");
  });

  it("tells a figure from a sentence", () => {
    expect(isMemoFigure({ group: "Valuation", label: "Value per share", value: "$115.28 ($93.47 to $146.47)" })).toBe(true);
    expect(isMemoFigure({ group: "Valuation", label: "Method", value: "Excess return on book value" })).toBe(false);
    expect(isMemoFigure({ group: "Returns", label: "ROE", value: "33.2% LTM; fiscal years 2021 18.7%, 2022 4.2%" })).toBe(false);
  });

  it("keeps every fact, sentences included, in the workbook", () => {
    const pgr = cases.find((c) => c.ticker === "PGR")!;
    const texts = cellTexts(pgr, INSURER_SHEET.notes);
    for (const fact of insurerSpec.memoFacts(pgr.results, pgr.snapshot.financials, pgr.snapshot.quote)) expect(texts).toContain(fact.value);
  });
});

describe("an insurer's base statements", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: no operating-company line, no empty band, net income and total revenues kept", (_, c) => {
    const built = statementTables(c.snapshot.financials, "annual", [], INSURER_STATEMENT_LINES);
    for (const statement of ["income", "balance", "cashFlow"] as const) {
      const rows = built[statement];
      for (const row of rows) if (row.cells) expect(NOT_AN_INSURER_STATEMENT_LINE[statement].includes(row.key), `${statement}: ${row.key}`).toBe(false);
      rows.forEach((row, i) => {
        if (!row.cells) expect(rows[i + 1]?.cells, `${statement}: the band ${row.label} is empty`).toBeDefined();
      });
    }
    const income = built.income;
    expect(income.map((row) => row.key)).toContain("netIncome");
    expect(income.find((row) => row.key === "revenue")?.label).toMatch(/^Total revenues/);
  });

  it("leaves the same lines out of the workbook's statements", () => {
    const labels = cellTexts(cases.find((c) => c.ticker === "PGR")!, INSURER_SHEET.financials);
    expect(labels).toContain("Net income");
    for (const gone of ["EBITDA", "Free cash flow", "Total current assets", "Net debt", "Cost of revenue"]) expect(labels).not.toContain(gone);
  });
});

describe("amounts in titles", () => {
  it("are in the tables' unit, as KO's titles give them", () => {
    expect(amount(85_503_000_000)).toBe("$85,503 million");
    expect(amount(-677_000_000)).toBe("−$677 million");
    expect(amount(null)).toBe("an unknown sum");
  });
});

describe("the excess return on a phone", () => {
  it.each(cases.filter((c) => c.results.excessReturn.ok).map((c) => [c.ticker, c] as const))("%s: the build-up keeps year 1, the end of the hold and of the fade, and the terminal value", (_, c) => {
    const full = buildUpTable(c.results);
    const keys = phoneBuildUpKeys(c.results);
    expect(keys).toHaveLength(4);
    expect(keys.at(-1)).toBe("terminal");
    const phone = withColumns(full, keys);
    expect(phone.columns.map((column) => column.key)).toEqual(keys);
    for (const [i, row] of phone.rows.entries()) {
      const whole = full.rows[i]!;
      if (whole.cells) expect(row.cells).toEqual(keys.map((key) => whole.cells![full.columns.findIndex((column) => column.key === key)] ?? null));
    }
  });

  it("heads the grid's columns with the return alone, keeping the same values", () => {
    const met = cases.find((c) => c.ticker === "MET")!;
    const wide = gridTable(met.results);
    const narrow = gridTable(met.results, true);
    expect(narrow.rows).toEqual(wide.rows);
    for (const column of narrow.columns) expect(column.label).toMatch(/^\d+\.\d%$/);
  });
});

describe("plain words on the overview", () => {
  it("spells out each multiple and names every chart bar without a banker's shorthand", () => {
    expect(plainMethod("P/E against peers")).toBe("price to earnings (P/E) against peers");
    expect(plainMethod("excess return on book value")).toBe("excess return on book value");
    for (const c of cases) {
      for (const range of insurerSpec.footballRows(c.results, c.context, c.snapshot.quote)) expect(plainRangeLabel(range), `${c.ticker} ${range.id}`).not.toMatch(/\bROE\b|P ?\/ ?B\b|P ?\/ ?E\b|ex-AOCI/);
    }
    for (const term of ["ROE is", "P/B is", "AOCI (accumulated", "combined ratio is"]) expect(INSURER_TERMS).toContain(term);
  });

  it("leaves Ameriprise's premiums growth out of its key figures, and keeps it for the rest", () => {
    for (const c of cases) {
      const keys = keyFigureRows(c.results, c.snapshot.financials, c.snapshot.quote).map((row) => row.key);
      expect(keys.includes("premiumsGrowth"), c.ticker).toBe(c.ticker !== "AMP");
      expect(keys).toContain("investmentYield");
    }
  });
});

describe("the comps' implied table", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: each dividend yield sits in the middle column, rows read 'Quartiles', no statistical shorthand", (_, c) => {
    const rows = compsImpliedRows(c.results);
    for (const key of ["yield", "ownYield"]) {
      const row = rows.find((r) => r.key === key);
      if (!row) continue;
      expect(row.cells![0]).toBeNull();
      expect(row.cells![2]).toBeNull();
    }
    for (const row of rows) if (row.key.endsWith("-multiple")) expect(row.label).toBe("Quartiles");
    const notes = rows.flatMap((row) => (row.cells ?? []).map((cell) => (cell && cell.source.kind === "model" ? cell.source.formula : "")));
    for (const note of notes) expect(note).not.toMatch(/least-squares|R²/);
  });
});

describe("the capital history", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: no reversed cell, the median's years marked by their column and their note", (_, c) => {
    const table = capitalRuleTable(c.results);
    for (const row of table.rows) for (const cell of row.cells ?? []) expect(cell?.base ?? false).toBe(false);
    const ratio = table.rows.find((row) => row.key === "ratio");
    table.columns.forEach((column, i) => {
      const cell = ratio?.cells?.[i];
      if (cell?.source.kind === "derived") expect(cell.source.formula).toContain(column.base ? "One of the years" : "Left out");
    });
  });
});

describe("the deal table", () => {
  it("puts the multiples last, so a phone opened at the right edge shows P/B, P/B ex-AOCI and P/E first, and cuts long acquirers at a word", () => {
    expect(DEAL_COLUMNS.slice(-3).map((column) => column.key)).toEqual(["priceEarnings", "priceToBookExAoci", "priceToBook"]);
    expect(shortName("Arthur J. Gallagher & Co. Holdings", ACQUIRER_LENGTH)).toBe("Arthur J. Gallagher…");
    expect(shortName("Chubb Limited", ACQUIRER_LENGTH)).toBe("Chubb Limited");
  });
});
