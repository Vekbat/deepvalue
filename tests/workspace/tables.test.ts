import { beforeAll, describe, expect, it } from "vitest";
import type { SheetRow } from "@/components/ui/Sheet";
import { isConsolidatedCaptive } from "@/workspace/lens";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { projectionBaseRevenue } from "@/engines/dcf/engine";
import {
  defaultInputs,
  entryFigures,
  evaluate,
  type CostOfCapitalReference,
  type WorkspaceInputs,
  type WorkspaceResults,
} from "@/workspace/model";
import { setDisplayCurrency } from "@/workspace/format";
import { setOverride, setShared } from "@/workspace/store";
import { assumptionTable } from "@/workspace/tables/assumptions";
import {
  dcfProjectionRows,
  dcfSummaryRows,
  reverseRows,
  sensitivityRows,
  terminalRows,
  waccRows,
} from "@/workspace/tables/dcf";
import {
  dealRows,
  lboProjectionRows,
  lboSensitivityRows,
  lboSummaryRows,
  sourcesAndUsesRows,
  trancheRows,
} from "@/workspace/tables/lbo";
import { figureSource, periodLabel, statementTables } from "@/workspace/tables/statements";

const reference: CostOfCapitalReference = {
  riskFreeRate: 0.05,
  equityRiskPremium: 0.0423,
  industryBeta: 1,
  industryDebtToEquity: 0.3,
};

interface Loaded {
  company: CompanyFinancials;
  inputs: WorkspaceInputs;
  results: WorkspaceResults;
}

const loaded = new Map<string, Loaded>();

beforeAll(async () => {
  for (const ticker of DEMO_TICKERS) {
    const company = (await loadSnapshot(ticker)).financials;
    const financials = toHistoricalFinancials(company);
    const { inputs } = defaultInputs(financials, null, reference);
    loaded.set(ticker, { company, inputs, results: evaluate(financials, null, inputs) });
  }
});

const noEdit = (): void => undefined;
const cell = (rows: SheetRow[], key: string, column = 0) => rows.find((row) => row.key === key)?.cells?.[column] ?? null;

/** Every row has one cell per column, and every cell says where its figure comes from. */
function expectWellFormed(table: { columns: { key: string }[]; rows: SheetRow[] }, name: string): void {
  expect(table.columns.length, name).toBeGreaterThan(0);
  expect(new Set(table.columns.map((c) => c.key)).size, `${name} column keys`).toBe(table.columns.length);
  expect(new Set(table.rows.map((r) => r.key)).size, `${name} row keys`).toBe(table.rows.length);
  for (const row of table.rows) {
    if (!row.cells) continue;
    expect(row.cells, `${name} ${row.key}`).toHaveLength(table.columns.length);
    for (const figure of row.cells) {
      if (!figure) continue;
      if (figure.value === null) expect(figure.source.kind, `${name} ${row.key}`).toBe("missing");
      else expect(Number.isFinite(figure.value), `${name} ${row.key}`).toBe(true);
      if (figure.source.kind === "missing") expect(figure.source.reason.length).toBeGreaterThan(10);
      if (figure.source.kind === "model" || figure.source.kind === "derived") expect(figure.source.formula.length).toBeGreaterThan(5);
    }
  }
}

describe("period labels", () => {
  it("name fiscal years, quarters and the last twelve months", () => {
    expect(periodLabel({ date: "2025-12-31", period: "FY", fiscalYear: 2025 })).toBe("FY2025");
    expect(periodLabel({ date: "2026-06-30", period: "Q2", fiscalYear: 2026 })).toBe("Q2 FY26");
    expect(periodLabel({ date: "2026-09-30", period: "LTM", fiscalYear: 2026 })).toBe("LTM Sep 2026");
  });
});

describe("statement tables", () => {
  it("show five years and the last twelve months, with a filing behind each reported figure", () => {
    const { company } = loaded.get("HCA")!;
    const tables = statementTables(company, "annual");
    expect(tables.columns.map((c) => c.label)).toEqual(["FY2021", "FY2022", "FY2023", "FY2024", "FY2025", "LTM Sep 2026"]);

    const revenue = cell(tables.income, "revenue", 4)!;
    expect(revenue.value).toBe(75_600);
    expect(revenue.source).toMatchObject({ kind: "reported", tag: "Revenues", form: "10-K", end: "2025-12-31" });
    expect(revenue.source.kind === "reported" && revenue.source.url).toMatch(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\/860730\/\d{18}\/$/);
  });

  it("show a missing line as empty with the reason, never as zero", () => {
    const { company } = loaded.get("HCA")!;
    const costOfRevenue = cell(statementTables(company, "annual").income, "costOfRevenue", 4)!;
    expect(costOfRevenue.value).toBeNull();
    expect(costOfRevenue.source).toMatchObject({ kind: "missing", reason: expect.stringContaining("Cost of revenue is not available") });
  });

  it("label a derived figure with its formula", () => {
    const { company } = loaded.get("HCA")!;
    const tables = statementTables(company, "annual");
    expect(cell(tables.income, "ebitda", 4)!.source).toEqual({ kind: "derived", formula: "Operating income + depreciation and amortization" });
    expect(cell(tables.income, "ebitdaMargin", 4)!.source).toEqual({ kind: "derived", formula: "EBITDA ÷ revenue" });
  });

  it("leave out minor lines that have no value in any period, and keep the ones that matter", () => {
    const { company } = loaded.get("HCA")!;
    const keys = statementTables(company, "annual").income.map((row) => row.key);
    expect(keys).not.toContain("researchAndDevelopmentExpenses");
    expect(keys).toContain("costOfRevenue");
  });

  it("show eight quarters without a twelve-month column", () => {
    const { company } = loaded.get("AAPL")!;
    const tables = statementTables(company, "quarterly");
    expect(tables.columns).toHaveLength(8);
    expect(tables.columns.every((c) => /^Q[1-4] FY\d\d$/.test(c.label))).toBe(true);
  });

  it("drop the twelve-month column when it is the same period as the last fiscal year", () => {
    const { company } = loaded.get("AAPL")!;
    expect(statementTables(company, "annual").columns.map((c) => c.label)).not.toContain(expect.stringContaining("LTM"));
    expect(statementTables(company, "annual").columns).toHaveLength(5);
  });

  it("show only the lines a kind passes: the others left out with any ratio on them and any band left empty, some renamed", () => {
    const { company } = loaded.get("HCA")!;
    const all = statementTables(company, "annual");
    const lines = {
      omit: { income: ["revenue", "costOfRevenue", "ebitda"], balance: ["accountsReceivable", "inventory", "otherCurrentAssets", "totalCurrentAssets"] },
      only: { cashFlow: ["netIncome", "operatingCashFlow", "dividendsPaid"] },
      labels: { income: { netIncome: "Net income (as the base statement reads it)" } },
    } as const;
    const kind = statementTables(company, "annual", [], lines);
    const keys = (rows: SheetRow[]): string[] => rows.map((row) => row.key);
    // Each line left out goes, and with it every margin on revenue or EBITDA; nothing else does.
    const income = ["revenue", "costOfRevenue", "ebitda", "grossMargin", "operatingMargin", "ebitdaMargin", "netMargin"];
    expect(keys(kind.income)).toEqual(keys(all.income).filter((key) => !income.includes(key)));
    expect(keys(kind.income)).toContain("operatingIncome");
    expect(kind.income.find((row) => row.key === "netIncome")!.label).toBe("Net income (as the base statement reads it)");
    expect(all.income.find((row) => row.key === "netIncome")!.label).toBe("Net income");
    expect(keys(kind.balance)).not.toContain("totalCurrentAssets");
    expect(keys(kind.balance)).toContain("section-Assets");
    // Only the lines named, and the bands with nothing left under them dropped.
    expect(keys(kind.cashFlow)).toEqual(["section-Operating", "netIncome", "operatingCashFlow", "section-Financing", "dividendsPaid"]);
    // The figures themselves are the operating company's, unchanged.
    expect(kind.income.find((row) => row.key === "netIncome")!.cells).toEqual(all.income.find((row) => row.key === "netIncome")!.cells);
    expect(kind.columns).toEqual(all.columns);
  });

  it("describe a figure with no value", () => {
    const { company } = loaded.get("HCA")!;
    expect(figureSource(company, null, "Not reported.")).toEqual({ kind: "missing", reason: "Not reported." });
  });

  it.each(DEMO_TICKERS)("%s: every statement table is well formed", (ticker) => {
    const { company } = loaded.get(ticker)!;
    for (const view of ["annual", "quarterly"] as const) {
      const tables = statementTables(company, view);
      for (const [name, rows] of Object.entries({ income: tables.income, balance: tables.balance, cashFlow: tables.cashFlow })) {
        expectWellFormed({ columns: tables.columns, rows }, `${ticker} ${view} ${name}`);
      }
    }
  });
});

describe("assumptions table", () => {
  const build = (ticker: string, change?: (inputs: WorkspaceInputs) => WorkspaceInputs, scope: "shared" | "dcf" | "lbo" = "shared") => {
    const { inputs, results, company } = loaded.get(ticker)!;
    const lastFiscalYear = company.annual.incomeStatements.at(-1)!.fiscalYear;
    return assumptionTable({
      inputs: change ? change(inputs) : inputs,
      defaults: inputs,
      scope,
      baseRevenue: projectionBaseRevenue(results.dcfHistoricals),
      lastFiscalYear,
      edit: noEdit,
    });
  };

  it("labels the projected years after the last reported one", () => {
    expect(build("HCA").columns.map((c) => c.label)).toEqual(["FY2026E", "FY2027E", "FY2028E", "FY2029E", "FY2030E"]);
  });

  it("makes every driver editable in the base case, and says what its starting value was measured from", () => {
    const growth = cell(build("HCA").rows, "revenueGrowth")!;
    expect(growth.onEdit).toBeTypeOf("function");
    expect(growth.source).toMatchObject({ kind: "input", basis: expect.stringContaining("historical compound growth") });
  });

  it("says so when an assumption has been changed, and what it was", () => {
    const table = build("HCA", (inputs) => setShared(inputs, "capexPercent", 0, 0.09));
    const capex = cell(table.rows, "capexPercent")!;
    expect(capex.value).toBe(0.09);
    expect(capex.source).toMatchObject({ kind: "input", basis: expect.stringMatching(/^Your assumption\. The starting value was \d/) });
  });

  it("marks a model's own value as an override, on that model's table only", () => {
    const change = (inputs: WorkspaceInputs): WorkspaceInputs => setOverride(inputs, "dcf", "capexPercent", 0, 0.09);
    const dcf = build("HCA", change, "dcf");
    expect(dcf.overridden).toEqual(["capexPercent"]);
    expect(cell(dcf.rows, "capexPercent")!.source).toMatchObject({ kind: "input", overrides: "dcf" });
    expect(cell(dcf.rows, "daPercent")!.source).not.toHaveProperty("overrides");

    const lbo = build("HCA", change, "lbo");
    expect(lbo.overridden).toEqual([]);
    expect(cell(lbo.rows, "capexPercent")!.value).not.toBe(0.09);
  });

  it("shows a side case read-only, moved two points from the base", () => {
    const base = build("HCA");
    const upside = build("HCA", (inputs) => ({ ...inputs, activeCase: "upside" }));
    const growth = cell(upside.rows, "revenueGrowth")!;
    expect(growth.onEdit).toBeUndefined();
    expect(growth.value).toBeCloseTo(cell(base.rows, "revenueGrowth")!.value! + 0.02, 12);
    expect(cell(upside.rows, "ebitdaMargin")!.value).toBeCloseTo(cell(base.rows, "ebitdaMargin")!.value! + 0.02, 12);
    expect(growth.source).toMatchObject({ kind: "model", formula: expect.stringContaining("Switch to Base to edit") });
  });

  it.each(DEMO_TICKERS)("%s: is well formed for every scope", (ticker) => {
    for (const scope of ["shared", "dcf", "lbo"] as const) expectWellFormed(build(ticker, undefined, scope), `${ticker} ${scope}`);
  });
});

describe("DCF tables", () => {
  it("agree with the engine's output", () => {
    const { results } = loaded.get("HCA")!;
    const summary = dcfSummaryRows(results, null);
    expect(summary.columns.map((c) => c.label)).toEqual(["Downside", "Base", "Upside"]);
    expect(cell(summary.rows, "perShare", 1)!.value).toBe(results.dcf.base.impliedSharePrice);
    expect(cell(summary.rows, "enterpriseValue", 0)!.value).toBe(results.dcf.downside.enterpriseValue);
    expect(summary.rows.map((row) => row.key)).not.toContain("vsMarket");
  });

  it("compare with the market only when there is a price", () => {
    const { results } = loaded.get("HCA")!;
    const withPrice = dcfSummaryRows(results, 400);
    expect(cell(withPrice.rows, "vsMarket", 1)!.value).toBeCloseTo(results.dcf.base.impliedSharePrice / 400 - 1, 12);
  });

  it("show the stock-based compensation add-back only when it is switched on", () => {
    const { results } = loaded.get("AAPL")!;
    const off = dcfProjectionRows(results.dcf.base, results.dcfAssumptions.base);
    const on = dcfProjectionRows(results.dcf.base, { ...results.dcfAssumptions.base, addBackSBC: true });
    expect(off.rows.map((row) => row.key)).not.toContain("sbcBack");
    expect(on.rows.map((row) => row.key)).toContain("sbcBack");
  });

  it("mark the row of the sensitivity grid that is the WACC in use", () => {
    const { results } = loaded.get("HCA")!;
    const grid = sensitivityRows(results.dcf.base.sensitivityWACCvsTerminalGrowth, "percent", "Value per share.");
    expect(grid.rows).toHaveLength(9);
    expect(grid.columns).toHaveLength(9);
    expect(grid.rows.map((row) => row.style)).toEqual([undefined, undefined, undefined, undefined, "total", undefined, undefined, undefined, undefined]);
    expect(grid.rows[4]!.cells![4]!.value).toBeCloseTo(results.dcf.base.impliedSharePrice, 6);
  });

  it("mark the one cell of the sensitivity grid that is the value at the assumptions in use", () => {
    const { results } = loaded.get("HCA")!;
    const grid = sensitivityRows(results.dcf.base.sensitivityWACCvsTerminalGrowth, "percent", "Value per share.");
    expect(grid.columns.map((column) => column.base ?? false)).toEqual([false, false, false, false, true, false, false, false, false]);
    const marked = grid.rows.flatMap((row, r) => row.cells!.flatMap((cell, c) => (cell?.base ? [`${r}/${c}`] : [])));
    expect(marked).toEqual(["4/4"]);
  });

  it("offer the blend weight only when the methods are blended", () => {
    const { inputs, results } = loaded.get("HCA")!;
    const blended = terminalRows({ ...inputs, dcf: { ...inputs.dcf, terminalValueMethod: "blended" } }, inputs, results.dcf.base, noEdit);
    const single = terminalRows({ ...inputs, dcf: { ...inputs.dcf, terminalValueMethod: "perpetuity" } }, inputs, results.dcf.base, noEdit);
    expect(blended.rows.map((row) => row.key)).toContain("blendWeight");
    expect(single.rows.map((row) => row.key)).not.toContain("blendWeight");
  });

  it("say why the reverse DCF is empty when there is no price", () => {
    const { results } = loaded.get("HCA")!;
    const row = reverseRows(results.dcf.base, 0.025, null).rows.find((entry) => entry.key === "impliedGrowth")!;
    expect(row.cells![0]!.source.kind).toBe("model");
    expect(row.cells![1]!.source.kind).toBe("missing");
  });

  it.each(DEMO_TICKERS)("%s: every DCF table is well formed", (ticker) => {
    const { inputs, results } = loaded.get(ticker)!;
    const output = results.dcf.base;
    expectWellFormed(dcfSummaryRows(results, null), `${ticker} summary`);
    expectWellFormed(dcfProjectionRows(output, results.dcfAssumptions.base), `${ticker} projection`);
    expectWellFormed(waccRows(inputs, inputs, output, "Test", noEdit), `${ticker} wacc`);
    expectWellFormed(terminalRows(inputs, inputs, output, noEdit), `${ticker} terminal`);
    expectWellFormed(sensitivityRows(output.sensitivityWACCvsTerminalGrowth, "percent", "Value per share."), `${ticker} growth grid`);
    expectWellFormed(sensitivityRows(output.sensitivityWACCvsExitMultiple, "multiple", "Value per share."), `${ticker} multiple grid`);
    expectWellFormed(reverseRows(output, inputs.dcf.terminalGrowthRate, null), `${ticker} reverse`);
  });

  it("names the bond the risk-free rate starts from, in the company's currency", () => {
    const { inputs, results } = loaded.get("KO")!;
    const basis = () => {
      const row = waccRows(inputs, inputs, results.dcf.base, "Test", noEdit).rows.find((entry) => entry.key === "riskFreeRate");
      const source = row?.cells?.[0]?.source;
      return source && "basis" in source ? source.basis : "";
    };
    try {
      expect(basis()).toContain("US Treasury");
      setDisplayCurrency("GBP");
      expect(basis()).toContain("UK gilt");
    } finally {
      setDisplayCurrency("USD");
    }
  });
});

describe("LBO tables", () => {
  it("agree with the engine's output, in millions", () => {
    const { results } = loaded.get("HCA")!;
    const base = results.lbo.base;
    if (!base.ok) throw new Error(base.error);
    const summary = lboSummaryRows(results);
    expect(cell(summary.rows, "irr", 1)!.value).toBe(base.output.returns.grossIrr);
    expect(cell(summary.rows, "equity", 1)!.value).toBeCloseTo(base.output.returns.sponsorEquityInvested / 1e6, 6);
  });

  it("show sources equal to uses", () => {
    const { results } = loaded.get("HCA")!;
    const table = sourcesAndUsesRows(results.transaction);
    expect(cell(table.rows, "totalSources")!.value).toBeCloseTo(cell(table.rows, "totalUses")!.value!, 6);
    expect(cell(table.rows, "totalUses", 1)!.value).toBe(1);
    // An undrawn revolver is not listed as a source.
    expect(table.rows.map((row) => row.label)).not.toContain("Revolver");
    expect(table.rows.map((row) => row.label)).toContain("Term loan B");
  });

  it("price the entry off a multiple when there is no share price", () => {
    const { inputs, results, company } = loaded.get("HCA")!;
    const entry = entryFigures(toHistoricalFinancials(company));
    const table = dealRows(inputs, inputs, entry, results.transaction, noEdit);
    expect(table.rows.map((row) => row.key)).toContain("entryMultiple");
    expect(table.rows.map((row) => row.key)).not.toContain("premiumPct");
    // The buyout keeps 2% of last twelve months' revenue in cash, as lenders ask.
    expect(cell(table.rows, "minimumCash")!.value).toBeCloseTo((entry.ltmRevenue * 0.02) / 1e6, 1);
  });

  it("price it off a premium when there is one", () => {
    const { inputs, results, company } = loaded.get("HCA")!;
    const entry = entryFigures(toHistoricalFinancials(company));
    const priced: WorkspaceInputs = { ...inputs, deal: { ...inputs.deal, entryMode: "premium", sharePrice: 400 } };
    const table = dealRows(priced, inputs, entry, results.transaction, noEdit);
    expect(cell(table.rows, "offerPrice")!.value).toBeCloseTo(520, 9);
    expect(table.rows.map((row) => row.key)).not.toContain("entryMultiple");
  });

  it("show only the terms that apply to each tranche", () => {
    const { inputs, results } = loaded.get("HCA")!;
    const table = trancheRows(inputs, inputs, results.transaction, noEdit);
    expect(table.columns.map((c) => c.label)).toEqual(["Revolver", "Term loan B", "Senior notes"]);
    const coupon = table.rows.find((row) => row.key === "fixedRate")!.cells!;
    // The notes' coupon is the base rate plus a spread for the deal's leverage.
    const notes = inputs.deal.tranches[2]!;
    expect(coupon.map((entry) => entry?.value ?? null)).toEqual([null, null, notes.fixedRate]);
    expect(notes.fixedRate).toBeGreaterThan(inputs.deal.baseRateForecast[0]!);
    const facility = table.rows.find((row) => row.key === "commitmentMultiple")!.cells!;
    expect(facility.map((entry) => entry?.value ?? null)).toEqual([0.5, null, null]);
  });

  it("lay returns out as a grid with the assumption in use on the heavier row", () => {
    const { results } = loaded.get("HCA")!;
    const base = results.lbo.base;
    if (!base.ok) throw new Error(base.error);
    const grid = lboSensitivityRows(
      base.output.sensitivity.exitMultipleByYear,
      (c) => c.exitMultiple,
      (c) => c.exitYear,
      (value) => `Exit at ${value}`,
      (value) => `Year ${value}`,
      "IRR.",
    );
    expect(grid.columns.map((c) => c.label)).toEqual(["Year 3", "Year 4", "Year 5", "Year 6", "Year 7"]);
    expect(grid.rows).toHaveLength(5);
    expect(grid.rows[2]!.style).toBe("total");
    expect(grid.rows[2]!.cells![2]!.value).toBeCloseTo(base.output.returns.grossIrr!, 9);

    // Told which exit year is in use, the grid marks that column and the one cell where it meets the row in use.
    const marked = lboSensitivityRows(
      base.output.sensitivity.exitMultipleByYear,
      (c) => c.exitMultiple,
      (c) => c.exitYear,
      (value) => `Exit at ${value}`,
      (value) => `Year ${value}`,
      "IRR.",
      base.output.exitAnalysis.exitYear,
    );
    expect(marked.columns.map((column) => column.base ?? false)).toEqual([false, false, true, false, false]);
    expect(marked.rows.flatMap((row, r) => row.cells!.flatMap((cell, c) => (cell?.base ? [`${r}/${c}`] : [])))).toEqual(["2/2"]);
    expect(grid.columns.some((column) => column.base)).toBe(false);
  });

  it.each(DEMO_TICKERS)("%s: every LBO table is well formed", (ticker) => {
    const { inputs, results, company } = loaded.get(ticker)!;
    const base = results.lbo.base;
    // A captive finance company's buyout is not modelled; its LBO tab says why instead of showing tables.
    if (!base.ok && isConsolidatedCaptive(ticker)) return;
    if (!base.ok) throw new Error(base.error);
    const entry = entryFigures(toHistoricalFinancials(company));
    expectWellFormed(lboSummaryRows(results), `${ticker} summary`);
    expectWellFormed(dealRows(inputs, inputs, entry, results.transaction, noEdit), `${ticker} deal`);
    expectWellFormed(sourcesAndUsesRows(results.transaction), `${ticker} sources and uses`);
    expectWellFormed(lboProjectionRows(base.output, inputs, 2025, noEdit), `${ticker} projection`);
  });
});
