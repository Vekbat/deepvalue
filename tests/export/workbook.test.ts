import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials, type CompanyFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import type { MarketQuote } from "@/data/providers/types";
import { VALUATION_CASES, type ValuationCase } from "@/engines/shared/defaults";
import { ASSUMPTION_ROW, buildWorkbook, CASE_NAME, DCF_ROW, METHOD_NAME, SHEET, workbookFileName, type WorkbookInput } from "@/export/build";
import { evaluateWorkbook } from "@/export/formulas";
import { findSheet, shown, type WorkbookModel } from "@/export/model";
import { SAMPLE_DEALS } from "@/workspace/deals";
import { defaultInputs, evaluate, type CostOfCapitalReference, type WorkspaceInputs } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor, type PeerData } from "@/workspace/relative";
import { setDcfSetting, setOverride, setShared } from "@/workspace/store";

const reference: CostOfCapitalReference = { riskFreeRate: 0.0501, equityRiskPremium: 0.0423, industryBeta: 1.05, industryDebtToEquity: 0.25 };
const companies = new Map<string, CompanyFinancials>();
beforeAll(async () => {
  for (const ticker of DEMO_TICKERS) companies.set(ticker, (await loadSnapshot(ticker)).financials);
});

function inputFor(ticker: string, change: (inputs: WorkspaceInputs) => WorkspaceInputs = (inputs) => inputs, quote: MarketQuote | null = null): WorkbookInput {
  const company = companies.get(ticker)!;
  const financials = toHistoricalFinancials(company);
  const defaults = defaultInputs(financials, quote, reference);
  const inputs = change(defaults.inputs);
  const subject = peerFigures(financials, company.identity.name, "LTM");
  // Peers arrive priced, as they would from a market data source.
  const peerData: Record<string, PeerData> = Object.fromEntries(
    inputs.peers
      .filter((peer) => companies.has(peer))
      .map((peer) => [peer, { ...peerFigures(toHistoricalFinancials(companies.get(peer)!), peer, "LTM"), price: 100, priceSource: "test", priceAsOf: "2026-12-07" }]),
  );
  return {
    subject,
    comps: compsFor(subject, inputs, peerData),
    precedents: precedentsFor(subject, inputs.deals, quote?.price ?? null),
    appName: "DeepValue",
    company,
    quote,
    inputs,
    defaults: defaults.inputs,
    results: evaluate(financials, quote, inputs),
    notes: defaults.notes,
    fieldNotes: defaults.fieldNotes,
    referenceNotes: [{ label: "Risk-free rate", value: 0.0501, asOf: "2026-12-07", source: "US Treasury", url: "https://home.treasury.gov" }],
    generatedOn: "2026-12-08",
    savedData: true,
  };
}

const C = "C";
const dcfCell = (workbook: WorkbookModel, row: number, column = C): number => shown(findSheet(workbook, SHEET.dcf).cells.get(`${column}${row}`)) as number;

/** Picks a case on the Assumptions sheet, as a person would in Excel, and recalculates. */
function selectCase(workbook: WorkbookModel, valuationCase: ValuationCase): WorkbookModel {
  findSheet(workbook, SHEET.assumptions).cells.get(`${C}${ASSUMPTION_ROW.case}`)!.value = CASE_NAME[valuationCase];
  return evaluateWorkbook(workbook);
}

/** Within a hundredth of a cent a share, or a billionth of the figure: the formulas and the engine do the same arithmetic. */
const same = (actual: number, expected: number): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(Math.abs(expected) * 1e-9, 1e-6));
};

describe("the DCF sheet's formulas say what the engine says", () => {
  it.each(DEMO_TICKERS)("%s: every case, every line of the valuation", (ticker) => {
    const input = inputFor(ticker);
    const workbook = buildWorkbook(input);
    const years = input.inputs.shared.projectionYears;

    for (const valuationCase of VALUATION_CASES) {
      selectCase(workbook, valuationCase);
      const engine = input.results.dcf[valuationCase];
      same(dcfCell(workbook, DCF_ROW.wacc), engine.wacc.wacc);
      same(dcfCell(workbook, DCF_ROW.sumOfPresentValues), engine.sumPVUFCFs);
      same(dcfCell(workbook, DCF_ROW.terminalValue), engine.terminalValue.blendedTV);
      same(dcfCell(workbook, DCF_ROW.presentValueOfTerminal), engine.pvTerminalValue);
      same(dcfCell(workbook, DCF_ROW.enterpriseValue), engine.enterpriseValue);
      same(dcfCell(workbook, DCF_ROW.equityValue), engine.equityValue);
      same(dcfCell(workbook, DCF_ROW.perShare), engine.impliedSharePrice);

      engine.projectedFinancials.forEach((year, i) => {
        const column = String.fromCharCode(68 + i);
        same(dcfCell(workbook, DCF_ROW.revenue, column), year.revenue);
        same(dcfCell(workbook, DCF_ROW.ebitda, column), year.ebitda);
        same(dcfCell(workbook, DCF_ROW.ebit, column), year.ebit);
        same(dcfCell(workbook, DCF_ROW.nopat, column), year.nopat);
        same(dcfCell(workbook, DCF_ROW.cashFlow, column), year.ufcf);
        same(dcfCell(workbook, DCF_ROW.presentValue, column), year.pvUFCF);
      });
      expect(engine.projectedFinancials).toHaveLength(years);
    }
  });

  it("opens with a check of zero against the app, for the case it was exported in", () => {
    for (const valuationCase of VALUATION_CASES) {
      const workbook = buildWorkbook(inputFor("HCA", (inputs) => ({ ...inputs, activeCase: valuationCase })));
      expect(Math.abs(dcfCell(workbook, DCF_ROW.difference))).toBeLessThan(1e-6);
      expect(shown(findSheet(workbook, SHEET.dcf).cells.get(`${C}${DCF_ROW.header}`))).toBe(CASE_NAME[valuationCase]);
    }
  });

  const variants: [string, (inputs: WorkspaceInputs) => WorkspaceInputs][] = [
    ["end-of-year discounting", (i) => setDcfSetting(i, "useMidYearConvention", false)],
    ["stock-based compensation added back", (i) => setDcfSetting(i, "addBackSBC", true)],
    ["the perpetuity method alone", (i) => setDcfSetting(i, "terminalValueMethod", "perpetuity")],
    ["the exit multiple alone", (i) => setDcfSetting(i, "terminalValueMethod", "exitMultiple")],
    ["a blend weighted 80% to perpetuity", (i) => setDcfSetting(i, "blendWeight", 0.8)],
    ["a WACC set directly", (i) => setDcfSetting(i, "waccOverride", 0.095)],
    ["terminal growth above WACC, where only the exit multiple can stand", (i) => setDcfSetting(setDcfSetting(i, "waccOverride", 0.04), "terminalGrowthRate", 0.05)],
    ["no debt in the capital structure", (i) => setDcfSetting(setDcfSetting(i, "debtWeight", 0), "equityWeight", 1)],
    ["weights that do not add to 100%", (i) => setDcfSetting(setDcfSetting(i, "debtWeight", 0.3), "equityWeight", 0.9)],
    ["a ten-year horizon", (i) => ({ ...i, shared: { ...i.shared, projectionYears: 10 } })],
    ["a shared assumption changed", (i) => setShared(i, "capexPercent", 2, 0.11)],
    ["the DCF's own growth for one year", (i) => setOverride(i, "dcf", "revenueGrowth", 0, 0.12)],
    ["the DCF's own tax rate", (i) => setOverride(i, "dcf", "taxRate", 0, 0.3)],
    ["the DCF's own cost line set to exactly zero", (i) => setOverride(i, "dcf", "sgaPercent", 1, 0)],
    ["an LBO-only override, which must not touch the DCF", (i) => setOverride(i, "lbo", "revenueGrowth", 0, 0.4)],
  ];

  it.each(variants)("with %s", (_, change) => {
    for (const ticker of ["HCA", "AAPL", "COST"]) {
      const input = inputFor(ticker, change);
      const workbook = buildWorkbook(input);
      for (const valuationCase of VALUATION_CASES) {
        selectCase(workbook, valuationCase);
        same(dcfCell(workbook, DCF_ROW.perShare), input.results.dcf[valuationCase].impliedSharePrice);
        same(dcfCell(workbook, DCF_ROW.enterpriseValue), input.results.dcf[valuationCase].enterpriseValue);
      }
    }
  });

  it("moves when a blue cell is changed, as the app would", () => {
    const input = inputFor("KO");
    const workbook = buildWorkbook(input);
    const before = dcfCell(workbook, DCF_ROW.perShare);
    findSheet(workbook, SHEET.dcf).cells.get(`${C}${DCF_ROW.beta}`)!.value = input.inputs.dcf.beta + 0.4;
    evaluateWorkbook(workbook);
    const expected = evaluate(toHistoricalFinancials(input.company), null, setDcfSetting(input.inputs, "beta", input.inputs.dcf.beta + 0.4));
    same(dcfCell(workbook, DCF_ROW.perShare), expected.dcf.base.impliedSharePrice);
    expect(dcfCell(workbook, DCF_ROW.perShare)).toBeLessThan(before);
  });

  it("compares with the share price when there is one", () => {
    const quote: MarketQuote = { ticker: "KO", price: 60, marketCap: null, yearHigh: null, yearLow: null, asOf: "2026-12-07", source: "test" };
    const workbook = buildWorkbook(inputFor("KO", (i) => i, quote));
    const perShare = dcfCell(workbook, DCF_ROW.perShare);
    same(dcfCell(workbook, DCF_ROW.againstPrice), perShare / 60 - 1);
    expect(shown(findSheet(buildWorkbook(inputFor("KO")), SHEET.dcf).cells.get(`${C}${DCF_ROW.againstPrice}`))).toBe("");
  });
});

describe("the rest of the workbook", () => {
  it("has the six sheets, cover first", () => {
    const workbook = buildWorkbook(inputFor("HCA"));
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Cover", "Assumptions", "DCF", "LBO", "Comps", "Precedents", "Financials", "Notes"]);
  });

  it("carries the comparables and the precedents as the app shows them", () => {
    const input = inputFor("AAPL", (inputs) => ({ ...inputs, deals: SAMPLE_DEALS }));
    const workbook = buildWorkbook(input);
    const text = (name: string): string[] => [...findSheet(workbook, name).cells.values()].map((cell) => String(cell.value ?? ""));
    const numbers = (name: string): number[] => [...findSheet(workbook, name).cells.values()].map((cell) => cell.value).filter((value): value is number => typeof value === "number");

    const evEbitda = input.comps.result.implied.find((range) => range.kind === "evEbitda")!;
    expect(numbers(SHEET.comps)).toContain(evEbitda.mid.perShare);
    expect(text(SHEET.comps)).toContain("MSFT (MSFT)");

    const deals = input.precedents.implied.find((range) => range.method === "evEbitda")!;
    expect(numbers(SHEET.precedents)).toContain(deals.mid);
    // Sample deals are named as samples at the head of their sheet.
    expect(text(SHEET.precedents).some((value) => value.startsWith("SAMPLE DEALS"))).toBe(true);
  });

  it("says so on the sheet when a method has nothing to show", () => {
    const workbook = buildWorkbook(inputFor("DIS", (inputs) => ({ ...inputs, peers: [] })));
    const text = (name: string): string => [...findSheet(workbook, name).cells.values()].map((cell) => String(cell.value ?? "")).join("\n");
    expect(text(SHEET.comps)).toContain("No peers were chosen");
    expect(text(SHEET.precedents)).toContain("No deals were entered");
  });

  it("recomputes the buyout's returns from its cash flows, and agrees with the app", () => {
    for (const ticker of ["HCA", "MSFT", "UNP"]) {
      const input = inputFor(ticker);
      const lbo = findSheet(buildWorkbook(input), SHEET.lbo);
      const base = input.results.lbo.base;
      if (!base.ok) throw new Error(base.error);
      const formulas = [...lbo.cells.values()].filter((cell) => cell.formula !== undefined);
      const irr = formulas.find((cell) => cell.formula!.startsWith("IRR("))!;
      const moic = formulas.find((cell) => cell.formula!.includes("SUM("))!;
      expect(shown(irr) as number).toBeCloseTo(base.output.returns.grossIrr!, 4);
      expect(shown(moic) as number).toBeCloseTo(base.output.returns.grossMoic!, 9);
    }
  });

  it("seeds a deeply negative buyout IRR from editable cash flows without using the cached return", () => {
    const book = buildWorkbook(inputFor("HCA"));
    const { cells } = findSheet(book, SHEET.lbo);
    const row = Number([...cells].find(([, cell]) => cell.value === "Sponsor cash flows")![0].slice(1));
    const irr = cells.get("B" + (row + 1))!;
    expect(irr.formula).toContain(`IRR(B${row}:G${row},IF(AND(`);
    // Five years, no distributions. A 50% annual decline leaves 1/32 of invested equity.
    for (const [i, amount] of [-320, 0, 0, 0, 0, 10].entries()) cells.get("BCDEFG"[i] + row)!.value = amount;
    evaluateWorkbook(book);
    expect(Math.abs((shown(irr) as number) + 0.5)).toBeLessThan(0.00005);
    // An intermediate distribution must still count. At -50%, 5 / 0.5^4 + 7.5 / 0.5^5 = 320.
    cells.get("F" + row)!.value = 5;
    cells.get("G" + row)!.value = 7.5;
    evaluateWorkbook(book);
    expect(Math.abs((shown(irr) as number) + 0.5)).toBeLessThan(0.00005);
  });

  it("carries the statements with each figure marked by where it came from", () => {
    const sheet = findSheet(buildWorkbook(inputFor("HCA")), SHEET.financials);
    const roles = new Set([...sheet.cells.values()].map((cell) => cell.style?.role));
    for (const role of ["reported", "derived", "estimated", "missing"]) expect(roles).toContain(role);
    // HCA's estimated operating income is footnoted on the sheet.
    const text = [...sheet.cells.values()].map((cell) => String(cell.value ?? ""));
    expect(text.some((value) => value.startsWith("Operating income [") )).toBe(true);
    expect(text.some((value) => value.startsWith("[") && value.includes("Operating income is not reported"))).toBe(true);
  });

  it("offers the case and the terminal value method as lists", () => {
    const workbook = buildWorkbook(inputFor("HCA"));
    expect(findSheet(workbook, SHEET.assumptions).lists).toEqual([{ address: `C${ASSUMPTION_ROW.case}`, options: ["Downside", "Base", "Upside"] }]);
    expect(findSheet(workbook, SHEET.dcf).lists).toEqual([{ address: `C${DCF_ROW.method}`, options: Object.values(METHOD_NAME) }]);
  });

  it("retains the uploaded report source without exporting the extraction model", () => {
    const input = inputFor("HCA");
    const report = { fileName: "Accounts.pdf", format: "PDF", parts: 1, partsRead: 1, sha256: "a".repeat(64), model: "private-reader-v3" };
    const book = buildWorkbook({ ...input, company: { ...input.company, report } });
    const text = book.sheets.flatMap(sheet => [...sheet.cells.values()].map(cell => cell.value)).join("\n");
    expect(text).toContain("Read by AI from the uploaded report Accounts.pdf");
    expect(text).not.toContain(report.model);
    expect(text).toContain("Not investment advice.");
  });

  it("states the disclaimer and the sources", () => {
    const workbook = buildWorkbook(inputFor("HCA"));
    const all = (name: string): string => [...findSheet(workbook, name).cells.values()].map((cell) => String(cell.value ?? "")).join("\n");
    expect(all(SHEET.cover)).toContain("Educational tool. Not investment advice.");
    expect(all(SHEET.notes)).toContain("SEC EDGAR");
    expect(all(SHEET.notes)).toContain("None available.");
  });

  it("leaves every formula with a result, on every saved company", () => {
    for (const ticker of DEMO_TICKERS) {
      const workbook = buildWorkbook(inputFor(ticker));
      for (const sheet of workbook.sheets) {
        for (const [cell, model] of sheet.cells) {
          if (model.formula !== undefined) expect(model.result, `${ticker} ${sheet.name}!${cell}`).not.toBeUndefined();
        }
      }
    }
  });

  it("names the file after the ticker and the date", () => {
    expect(workbookFileName(inputFor("HCA"))).toBe("HCA-valuation-2026-12-08.xlsx");
  });
});

describe("a company that reports in another currency", () => {
  it("labels the workbook's amounts and per-share formats in that currency", () => {
    const usd = inputFor("HCA");
    const workbook = buildWorkbook({ ...usd, company: { ...usd.company, currency: "GBP" } });
    const dcf = findSheet(workbook, SHEET.dcf);
    const texts = [...dcf.cells.values()].map((cell) => (typeof cell.value === "string" ? cell.value : ""));
    expect(texts.some((text) => text.startsWith("£ in millions"))).toBe(true);
    expect(texts.some((text) => text.includes("$ in millions"))).toBe(false);
    const formats = [...dcf.cells.values()].map((cell) => cell.style?.numFmt ?? "");
    expect(formats.some((format) => format.includes('"£"'))).toBe(true);
    expect(formats.some((format) => format.includes('"$"'))).toBe(false);
    // The next export of a dollar company is in dollars again.
    const again = findSheet(buildWorkbook(usd), SHEET.dcf);
    expect([...again.cells.values()].some((cell) => typeof cell.value === "string" && cell.value.startsWith("$ in millions"))).toBe(true);
  });
});
