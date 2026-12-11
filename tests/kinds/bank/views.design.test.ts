// The bank views' design fixes (K11): what a phone and a non-specialist reader see, on all 26 saved banks.

import { describe, expect, it } from "vitest";
import { ACQUIRER_LENGTH, BANK_TERMS, plainMethod, plainRangeLabel, BANK_STATEMENT_LINES, buildUpTable, phoneBuildUpKeys, withColumns, DEAL_COLUMNS, dealRows, isMemoFigure, shortName, MEMO_FIGURE_LENGTH, memoRows, memoWords, NOT_A_BANK_STATEMENT_WORDS } from "@/components/tabs/bank/tables";
import { BANK_SHEET, buildBankWorkbook } from "@/export/kinds/bank";
import { findSheet } from "@/export/model";
import { statementTables } from "@/workspace/tables/statements";
import { bankSpec } from "@/workspace/kinds/bank";
import { BANKS, bankCase } from "./viewsFixture";

const cases = BANKS.map(bankCase);

describe("the memo's facts", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: figures in the table, sentences in words, each fact once, the headline still in the table", (_, c) => {
    const facts = bankSpec.memoFacts(c.results, c.snapshot.financials, c.snapshot.quote);
    const rows = memoRows(facts).filter((row) => row.cells);
    const words = memoWords(facts);
    expect(rows.length + words.length).toBe(facts.length);
    for (const row of rows) expect(row.cells![0]!.display!.length).toBeLessThanOrEqual(MEMO_FIGURE_LENGTH);
    // The view opens on bank-memo/Valuation-1/: the value per share stays a figure in the table.
    const headline = rows.find((row) => row.key === "Valuation-1");
    if (c.results.headline.perShare !== null) expect(headline?.label).toBe("Value per share");
    // A sentence keeps its source, so it opens where it came from like a figure, or says why there is none.
    for (const fact of words) if (fact.source.kind === "missing") expect(fact.source.reason.length).toBeGreaterThan(10);
    expect(words.map((w) => w.label)).toContain("Method");
  });

  it("tells a figure from a sentence", () => {
    expect(isMemoFigure({ group: "Valuation", label: "Value per share", value: "$241.57 ($203.96 to $292.88)" })).toBe(true);
    expect(isMemoFigure({ group: "Valuation", label: "Method", value: "Excess return on tangible book" })).toBe(false);
    expect(isMemoFigure({ group: "Capital", label: "CET1 ratio", value: "14.0% against a 12.5% target and a 11.5% requirement" })).toBe(false);
  });
});

describe("a bank's base statements", () => {
  it.each(cases.map((c) => [c.ticker, c] as const))("%s: no operating-company line, no empty band, and net income kept", (_, c) => {
    const built = statementTables(c.snapshot.financials, "annual", [], BANK_STATEMENT_LINES);
    for (const statement of ["income", "balance", "cashFlow"] as const) {
      const rows = built[statement];
      const omitted: readonly string[] = BANK_STATEMENT_LINES.omit[statement];
      for (const row of rows) if (row.cells) expect(omitted.includes(row.key), `${statement}: ${row.key}`).toBe(false);
      rows.forEach((row, i) => {
        if (!row.cells) expect(rows[i + 1]?.cells, `${statement}: the band ${row.label} is empty`).toBeDefined();
      });
    }
    const income = built.income.map((row) => row.key);
    expect(income).toContain("netIncome");
    expect(income).not.toContain("revenue");
    expect(income).not.toContain("interestExpense");
  });

  it("leaves the same lines out of the workbook's statements", () => {
    const jpm = cases.find((c) => c.ticker === "JPM")!;
    const workbook = buildBankWorkbook({
      company: jpm.snapshot.financials,
      quote: jpm.snapshot.quote,
      results: jpm.results,
      peers: { starting: jpm.context.reference.peerFigures, added: [], removed: [] },
      deals: jpm.context.deals,
      generatedOn: "2026-12-11",
    });
    const labels = [...findSheet(workbook, BANK_SHEET.financials).cells.values()].map((cell) => String(cell.value ?? ""));
    expect(labels).toContain("Net income");
    expect(labels).not.toContain("EBITDA");
    expect(labels).not.toContain("Free cash flow");
    expect(labels).not.toContain("Total current assets");
    expect(labels.some((label) => label.includes(`Left out: ${NOT_A_BANK_STATEMENT_WORDS}, as a bank does not carry them.`))).toBe(true);
  });
});

describe("the deal table", () => {
  it("cuts every long acquirer at a word with an ellipsis on the page, and keeps the full name in its source and the workbook", () => {
    expect(shortName("Canadian Imperial Bank of Commerce", ACQUIRER_LENGTH)).toBe("Canadian Imperial…");
    expect(shortName("Provident Financial Services", ACQUIRER_LENGTH)).toBe("Provident Financial…");
    expect(shortName("Huntington Bancshares", ACQUIRER_LENGTH)).toBe("Huntington Bancshares");
    expect(shortName("M&T Bank", ACQUIRER_LENGTH)).toBe("M&T Bank");
    const deals = cases[0]!.context.deals;
    const column = DEAL_COLUMNS.findIndex((c) => c.key === "acquirer");
    const page = dealRows(deals, ACQUIRER_LENGTH);
    const whole = dealRows(deals);
    page.forEach((row, i) => {
      const deal = deals.find((d) => d.id === row.key)!;
      const shown = row.cells![column]!.text!;
      expect(shown.length).toBeLessThanOrEqual(ACQUIRER_LENGTH);
      expect(shown === deal.acquirer || shown.endsWith("…")).toBe(true);
      expect(row.cells![column]!.source.kind === "entry" && row.cells![column]!.source.note).toContain(deal.acquirer);
      expect(whole[i]!.cells![column]!.text).toBe(deal.acquirer);
    });
  });

  it("puts the multiples last, so a phone opened at the right edge shows P/TBV and P/E first", () => {
    expect(DEAL_COLUMNS.slice(-2).map((c) => c.key)).toEqual(["priceEarnings", "priceToTangibleBook"]);
    const deals = cases[0]!.context.deals;
    const row = dealRows(deals).find((r) => deals.find((d) => d.id === r.key)!.multiples.priceToTangibleBook !== undefined)!;
    const deal = deals.find((d) => d.id === row.key)!;
    expect(row.cells!.at(-1)!.value).toBe(deal.multiples.priceToTangibleBook);
  });
});

describe("the excess return build-up on a phone", () => {
  it("shows year 1, the end of the hold, the end of the fade and the terminal value, each row's cells with their columns", () => {
    const jpm = cases.find((c) => c.ticker === "JPM")!;
    const full = buildUpTable(jpm.results);
    const keys = phoneBuildUpKeys(jpm.results);
    expect(keys).toEqual(["y1", "y5", "y10", "terminal"]);
    const phone = withColumns(full, keys);
    expect(phone.columns.map((c) => c.key)).toEqual(keys);
    for (const [i, row] of phone.rows.entries()) {
      const whole = full.rows[i]!;
      expect(row.cells).toEqual(keys.map((key) => whole.cells![full.columns.findIndex((c) => c.key === key)] ?? null));
    }
  });
});

describe("plain words on the overview", () => {
  it("spells out each multiple and names every chart bar without a banker's shorthand", () => {
    expect(plainMethod("P/E against peers")).toBe("price to earnings (P/E) against peers");
    expect(plainMethod("P/TBV against peers")).toBe("price to tangible book (P/TBV) against peers");
    expect(plainMethod("excess return on tangible book")).toBe("excess return on tangible book");
    for (const c of cases) {
      for (const range of bankSpec.footballRows(c.results, c.context, c.snapshot.quote)) expect(plainRangeLabel(range)).not.toMatch(/ROTCE|P ?\/ ?TBV|P ?\/ ?E\b|CET1/);
    }
    for (const term of ["ROTCE", "P/TBV", "CET1"]) expect(BANK_TERMS).toContain(`${term} is`);
  });
});
