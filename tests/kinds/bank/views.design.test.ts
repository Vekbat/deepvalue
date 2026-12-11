// The bank views' design fixes (K11): what a phone and a non-specialist reader see, on all 26 saved banks.

import { describe, expect, it } from "vitest";
import { isMemoFigure, MEMO_FIGURE_LENGTH, memoRows, memoWords } from "@/components/tabs/bank/tables";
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
