import { describe, expect, it } from "vitest";
import { loadSnapshot } from "@/data/providers/demo";
import { toHistoricalFinancials } from "@/data/model";
import { projectionBaseRevenue } from "@/engines/dcf/engine";
import { defaultInputs, evaluate } from "@/workspace/model";
import { createWorkspaceStore, setShared } from "@/workspace/store";
import { assumptionTable } from "@/workspace/tables/assumptions";
import { editableText, parseFigure, parseFigureEdit } from "@/workspace/format";

describe("editing a formatted figure", () => {
  it("does not round the underlying forecast into an override on Enter or blur", () => {
    const exact = 0.04987321;
    const original = editableText(exact, "percent");
    expect(original).toBe("5.0");
    expect(parseFigureEdit(original, original, "percent", exact)).toBe("unchanged");
    expect(parseFigureEdit("5.5", original, "percent", exact)).toBe(0.055);
    expect(parseFigureEdit("5,5", original, "percent", exact)).toBe("invalid");
    expect(parseFigureEdit("5%", original, "percent", 0.05)).toBe("unchanged");
    expect(parseFigureEdit("", "", "millions", null)).toBe("unchanged");
  });

  it("keeps both decimals in dollar price editors", () => {
    expect(editableText(41.23, "usdPerShare")).toBe("41.23");
  });

  it("rejects ambiguous percentages and unrelated unit marks", () => {
    for (const text of ["5,5", "(5", "5)", "abc2", "$5", "CHF 5", "5x", "1 2", "5%%", "5%0", "(-5)", "5,000"]) {
      expect(parseFigure(text, "percent"), text).toBeNull();
    }
    for (const text of ["abc2", "12,34", "1,23,456", "1 2", "2%", "3x", "1$0", "1,000.2,3", "USD $2"]) {
      expect(parseFigure(text, "millions"), text).toBeNull();
    }
    expect(parseFigure("£5", "usdPerShare")).toBeNull();
    expect(parseFigure("5%", "multiple")).toBeNull();
  });

  it("accepts signed decimals and correctly grouped currency amounts", () => {
    expect(parseFigure("−5.5 %", "percent")).toBe(-0.055);
    expect(parseFigure("+.5%", "percent")).toBe(0.005);
    expect(parseFigure("(5.5%)", "percent")).toBe(-0.055);
    expect(parseFigure("2.3×", "multiple")).toBe(2.3);
    expect(parseFigure("(CHF 1,234.56)", "perShare")).toBe(-1234.56);
    expect(parseFigure("CN¥1,250", "millions")).toBe(1250);
    expect(parseFigure("HK$42.16", "perShare")).toBe(42.16);
    expect(parseFigure("USD 42.16", "usdPerShare")).toBe(42.16);
    expect(parseFigure("1,234,567", "shares")).toBe(1234567);
  });
});

it("keeps AAPL linked to shared forecasts until an intentional DCF row override", async () => {
  const company = (await loadSnapshot("AAPL")).financials;
  const financials = toHistoricalFinancials(company);
  const { inputs } = defaultInputs(financials, null, {
    riskFreeRate: 0.05, equityRiskPremium: 0.0423, industryBeta: 1, industryDebtToEquity: 0.3,
  });
  const store = createWorkspaceStore(inputs);
  const results = () => evaluate(financials, null, store.getState().inputs);
  const initial = results();
  const options = {
    defaults: inputs,
    scope: "dcf" as const,
    baseRevenue: projectionBaseRevenue(initial.dcfHistoricals),
    lastFiscalYear: company.annual.incomeStatements.at(-1)!.fiscalYear,
    edit: store.getState().edit,
  };
  const growth = (year: number) => assumptionTable({ ...options, inputs: store.getState().inputs })
    .rows.find((row) => row.key === "revenueGrowth")!.cells![year]!;
  const enter = (text: string) => {
    const cell = growth(0);
    const original = editableText(cell.value!, cell.kind, cell.decimals);
    const parsed = parseFigureEdit(text, original, cell.kind, cell.value);
    if (typeof parsed === "number") cell.onEdit!(parsed);
  };

  const exact = growth(0).value!;
  const text = editableText(exact, "percent");
  expect(parseFigure(text, "percent")).not.toBe(exact);
  expect(growth(0).source).toMatchObject({ basis: expect.stringContaining("all forecast years") });
  enter(text);
  enter("5,5");
  expect(store.getState().past).toHaveLength(0);
  expect(store.getState().inputs.overrides.dcf).toEqual({});
  expect(results().dcf.base.impliedSharePrice).toBe(initial.dcf.base.impliedSharePrice);
  store.getState().edit((current) => setShared(current, "revenueGrowth", 1, 0.15));
  expect(growth(1).value).toBe(0.15);

  enter("5.5%");
  expect(store.getState().past).toHaveLength(2);
  expect(growth(0).value).toBe(0.055);
  expect(growth(1).source).toMatchObject({ overrides: "dcf" });
  expect(store.getState().inputs.shared.revenueGrowth[0]).toBe(exact);
  expect(store.getState().inputs.overrides.lbo).toEqual({});
  store.getState().undo();
  expect(growth(0).value).toBe(exact);
  expect(growth(1).value).toBe(0.15);
  expect(store.getState().inputs.overrides.dcf).toEqual({});
});
