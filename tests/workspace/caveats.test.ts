import { beforeAll, describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { annotate, caveatsFor, estimateCaveat, type Caveat } from "@/workspace/caveats";
import { statementTables } from "@/workspace/tables/statements";

const caveat = (id: string, lines: string[], message = id): Caveat => ({ id, lines, message });
const rows = (...keys: string[]): { key: string; marks?: string[] }[] => keys.map((key) => ({ key }));

describe("marking rows with their notes", () => {
  it("letters the notes in the order their rows appear", () => {
    const { tables, notes } = annotate(
      [rows("revenue", "ebitda", "netDebt")],
      [caveat("debt", ["netDebt"]), caveat("estimate", ["ebitda"])],
    );
    expect(tables[0]).toEqual([{ key: "revenue" }, { key: "ebitda", marks: ["a"] }, { key: "netDebt", marks: ["b"] }]);
    expect(notes).toEqual([
      { mark: "a", text: "estimate" },
      { mark: "b", text: "debt" },
    ]);
  });

  it("gives one note one letter however many rows carry it", () => {
    const { tables, notes } = annotate([rows("operatingIncome", "ebitda")], [caveat("estimate", ["operatingIncome", "ebitda"])]);
    expect(tables[0]!.map((row) => row.marks)).toEqual([["a"], ["a"]]);
    expect(notes).toHaveLength(1);
  });

  it("gives a row every mark that applies to it", () => {
    const { tables } = annotate([rows("ebitda")], [caveat("one", ["ebitda"]), caveat("two", ["ebitda"])]);
    expect(tables[0]![0]!.marks).toEqual(["a", "b"]);
  });

  it("runs one sequence of letters across the tables of an exhibit", () => {
    const { tables, notes } = annotate([rows("revenue"), rows("netDebt")], [caveat("r", ["revenue"]), caveat("d", ["netDebt"])]);
    expect(tables[0]![0]!.marks).toEqual(["a"]);
    expect(tables[1]![0]!.marks).toEqual(["b"]);
    expect(notes.map((note) => note.mark)).toEqual(["a", "b"]);
  });

  it("reads a row under another name when told what it stands for", () => {
    const { tables } = annotate([rows("entryMultiple")], [caveat("estimate", ["ebitda"])], { entryMultiple: "ebitda" });
    expect(tables[0]![0]!.marks).toEqual(["a"]);
  });

  it("prints no note that no row carries, and leaves clean tables alone", () => {
    const table = rows("revenue");
    const { tables, notes } = annotate([table], [caveat("debt", ["netDebt"])]);
    expect(notes).toEqual([]);
    expect(tables[0]![0]).toBe(table[0]);
  });
});

describe("caveats on saved companies", () => {
  let hca: CompanyFinancials;
  let apple: CompanyFinancials;
  beforeAll(async () => {
    hca = (await loadSnapshot("HCA")).financials;
    apple = (await loadSnapshot("AAPL")).financials;
  });

  it("HCA: estimated operating income follows into EBITDA and the margin built on it", () => {
    const caveats = caveatsFor(hca, []);
    const estimate = caveats.find((c) => c.id === "operating-income-derived:operatingIncome")!;
    expect(estimate.lines).toEqual(expect.arrayContaining(["operatingIncome", "ebitda", "ebitdaMargin", "ltmEbitda"]));
    expect(estimateCaveat(caveats, "ebitda")).toContain("estimated");
    expect(estimateCaveat(caveats, "revenue")).toBeNull();
  });

  it("HCA: unreported cost of revenue is explained where the assumption shows zero", () => {
    const missing = caveatsFor(hca, []).find((c) => c.id === "line-missing:costOfRevenue")!;
    expect(missing.lines).toContain("cogsPercent");
    expect(missing.message).toContain("other operating costs");
  });

  it("HCA: the statements mark estimated figures as estimated, not as reported or merely derived", () => {
    const caveats = caveatsFor(hca, []);
    const { income } = statementTables(hca, "annual", caveats);
    const kinds = (key: string) => income.find((row) => row.key === key)!.cells!.map((cell) => cell!.source.kind);
    expect(new Set(kinds("operatingIncome"))).toEqual(new Set(["estimated"]));
    expect(new Set(kinds("ebitda"))).toEqual(new Set(["estimated"]));
    expect(kinds("revenue")).not.toContain("estimated");
  });

  it("Apple: nothing is estimated, so EBITDA is derived and no row is marked", () => {
    const caveats = caveatsFor(apple, []);
    const { income } = statementTables(apple, "annual", caveats);
    const ebitda = income.find((row) => row.key === "ebitda")!.cells!.map((cell) => cell!.source.kind);
    expect(new Set(ebitda)).toEqual(new Set(["derived"]));
    expect(annotate([income], caveats).notes).toEqual([]);
  });

  it("ties a note about a starting assumption to that assumption's row", () => {
    const caveats = caveatsFor(apple, [{ field: "taxRate", message: "21% is assumed." }, { field: "margins", message: "Placeholders." }]);
    expect(caveats.find((c) => c.id === "assumption:taxRate")!.lines).toEqual(["taxRate"]);
    expect(caveats.find((c) => c.id === "assumption:margins")!.lines).toContain("ebitdaMargin");
  });
});
