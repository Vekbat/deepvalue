// The bank views' design fixes (K11): what a phone and a non-specialist reader see, on all 26 saved banks.

import { describe, expect, it } from "vitest";
import { bankStatementRows, isMemoFigure, MEMO_FIGURE_LENGTH, memoRows, memoWords, NOT_A_BANK_STATEMENT_LINE } from "@/components/tabs/bank/tables";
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
    const built = statementTables(c.snapshot.financials, "annual");
    for (const statement of ["income", "balance", "cashFlow"] as const) {
      const rows = bankStatementRows(built[statement], statement);
      for (const row of rows) if (row.cells) expect(NOT_A_BANK_STATEMENT_LINE[statement].has(row.key), `${statement}: ${row.key}`).toBe(false);
      rows.forEach((row, i) => {
        if (!row.cells) expect(rows[i + 1]?.cells, `${statement}: the band ${row.label} is empty`).toBeDefined();
      });
    }
    const income = bankStatementRows(built.income, "income").map((row) => row.key);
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
  });
});
