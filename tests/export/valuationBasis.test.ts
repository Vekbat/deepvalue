import { decemberInputs, peerMedian } from "./peerInputs";
import { dec8, historicalDcf, rollingDcf } from "../fixtures/dec2026";
import { expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { buildWorkbook, DCF_ROW, SHEET } from "@/export/build";
import { findSheet, shown } from "@/export/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { headlineOn } from "@/workspace/headlineBand";
import { loadWorkspace } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { waccRows } from "@/workspace/tables/dcf";
import { compsImpliedTable, peerFiguresTable, peerTable } from "@/workspace/tables/relative";

vi.mock("server-only", () => ({}));
const saved = resolveDataSources({ DATA_MODE: "demo" });

const applePeers = ["MSFT", "GOOGL", "META", "AMZN", "NVDA"];
async function model(ticker: string, beforeSbc = false, asCash = true, historical = false) {
  const loaded = await loadWorkspace(ticker, saved);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const { data } = loaded;
  const { company, defaults } = data;
  const historicalAxon = historical && ticker === "AXON";
  const historicalApple = historical && ticker === "AAPL";
  const quote = historical ? { ...data.quote!, price: historicalAxon ? 397.42 : 354.05, asOf: dec8 } : data.quote;
  const basis = historicalAxon ? {
    riskFreeRate: 0.0501, equityRiskPremium: 0.0423, preTaxCostOfDebt: 0.101,
    beta: 0.9445426868905742, debtWeight: 0.077, equityWeight: 0.923, terminalGrowthRate: 0.025,
    stubFraction: 0.189, valuationDate: dec8,
  } : {};
  const inputs = {
    ...defaults,
    ...(historicalApple ? { peers: applePeers } : {}),
    ...(ticker === "AXON" ? { dcf: { ...defaults.dcf, ...basis, costOfEquityFloorSpread: 0 } }
      : { ebitdaBeforeStockComp: beforeSbc, investmentsAsCash: asCash }),
  };
  const financials = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const price = quote?.price ?? null;
  const results = evaluate(financials, quote, inputs);
  const subject = historicalApple ? decemberInputs.AAPL : peerFigures(financials, company.identity.name, "LTM", price);
  const comps = compsFor(subject, inputs, historicalApple ? decemberInputs : data.peerSeed ?? {});
  const precedents = precedentsFor(subject, inputs.deals, price, inputs.investmentsAsCash);
  const page = { ...data, quote, results, inputs, subject, comps, precedents };
  const book = buildWorkbook({ ...page, appName: "DeepValue", generatedOn: "2026-12-13", savedData: true });
  return { ...page, financials, book, price };
}

const appleCases = [[true, true], [true, false], [false, true], [false, false]];
it.each(appleCases.flatMap(([beforeSbc, asCash]) => [true, false].map(historical => ({ historical, beforeSbc, asCash }))))(
  "AAPL EBITDA add-back $beforeSbc and cash treatment $asCash (December inputs $historical)", async ({ historical, beforeSbc, asCash }) => {
    const { comps, inputs, price, book, financials, lens, results, subject, quote } = await model("AAPL", beforeSbc, asCash, historical);
    const ebitda = 171486 + (beforeSbc ? 13789 : 0);
    const claims = asCash ? -56824 : 23389;
    const shares = 14532.182;
    const implied = compsImpliedTable(comps.result, comps.subject);
    const mid = (key: string) => implied.rows.find((row) => row.key === "evEbitda-" + key)!.cells![1]!;
    const trace = mid("ev").source;
    if (trace.kind !== "model" || !trace.terms) throw new Error("Missing enterprise value calculation");
    expect(trace.terms.map((t) => t.op)).toEqual(beforeSbc ? [undefined, "+", "×"] : [undefined, "×"]);
    const operands = trace.terms.map((t) => Number(t.display.replace(/[,x]/g, "")));
    const multiple = operands.pop()!;
    if (historical && beforeSbc) expect(multiple).toBeCloseTo(12.9766484, 7);
    if (!historical) expect(multiple).toBeCloseTo(await peerMedian(applePeers, quote!.asOf, beforeSbc), 7);
    expect(operands).toEqual(beforeSbc ? [171486, 13789] : [171486]);
    // The displayed multiple is rounded to seven decimal places.
    const ev = operands.reduce((sum, value) => sum + value, 0) * multiple;
    expect(Math.abs(Number(mid("ev").value) - ev)).toBeLessThan(0.01);
    expect(mid("perShare").value).toBeCloseTo((ev - claims) / shares, 5);
    const figures = peerFiguresTable(comps, comps.subject).rows.at(-1)!.cells!;
    expect(figures[1]!.value).toBe(ebitda);
    expect(figures[4]!.value).toBe(claims);
    const own = peerTable(comps, inputs, comps.subject, price, () => {}).rows.at(-1)!.cells!;
    const trading = (price! * shares + claims) / ebitda;
    expect(own[4]!.value).toBeCloseTo(trading, 8);
    expect(headlineOn(lens, { financials, results, subject, price, comps, investmentsAsCash: asCash }).evToEbitda).toBeCloseTo(trading, 8);
    const cells = findSheet(book, SHEET.comps).cells;
    expect(shown(cells.get("C50"))).toBe(ebitda);
    expect(shown(cells.get("F50"))).toBe(claims);
    if (beforeSbc) {
      expect(shown(cells.get("H50"))).toBe(171486);
      expect(shown(cells.get("I50"))).toBe(13789);
      expect(cells.get("C50")!.formula).toContain("H50+I50");
    }
    const perShare = [...cells].filter(([, cell]) => cell.value === "Value per share")[1][0].slice(1);
    expect(shown(cells.get("C" + perShare))).toBeCloseTo((ev - claims) / shares, 5);
  },
);

it("labels an unavailable add-back and nets reserve investments only once", async () => {
  const { inputs, subject, peerSeed } = await model("AAPL", true, true);
  const fixture = { ...subject, stockCompensation: null, netDebtAndOtherClaims: 50e6,
    reserveInvestments: 20e6, longTermInvestments: 0 };
  for (const asCash of [true, false]) {
    const view = compsFor(fixture, { ...inputs, investmentsAsCash: asCash }, peerSeed ?? {});
    const row = peerFiguresTable(view, view.subject).rows.at(-1)!.cells!;
    expect(row[1]!.value).toBe(171486);
    expect(row[1]!.source).toMatchObject({ kind: "derived", formula: expect.stringContaining("unavailable") });
    expect(row[4]!.value).toBe(asCash ? 30 : 50);
    const trace = compsImpliedTable(view.result, view.subject).rows.find((r) => r.key === "evEbitda-ev")!.cells![1]!.source;
    expect(trace).toMatchObject({ kind: "model", formula: expect.stringContaining("unavailable") });
  }
});

it.each(["December 8", "current"])("AXON retains the debt floor at zero extra spread in the explanation, operating model and Excel (%s)", async (session) => {
  const frozen = session === "December 8";
  const { book, results, inputs, defaults, quote } = await model("AXON", false, true, frozen);
  const output = results.dcf.base;
  const { rows } = waccRows(inputs, defaults, output, "", () => {});
  const source = rows.find((row) => row.key === "costOfEquityFloorSpread")!.cells![0]!.source;
  expect(source.kind === "input" && source.basis).toContain("At zero spread, the pre-tax cost of debt still sets the floor.");
  const historical = historicalDcf("AXON");
  expect(historical.buildUp).toBeCloseTo(0.0501 + 0.9445426868905742 * 0.0423, 9);
  expect(historical.equityRate).toBeCloseTo(0.101, 10);
  expect(historical.wacc).toBeCloseTo(0.09983345, 7);
  expect(historical.value).toBeCloseTo(4.865618, 5);

  const expected = frozen ? historical : rollingDcf("AXON", quote!.asOf);
  expect(expected.buildUp).toBeLessThan(expected.equityRate);
  expect(output.wacc.costOfEquityFloored).toBe(true);
  expect(output.wacc.costOfEquityBuildUp).toBeCloseTo(expected.buildUp, 9);
  expect(output.wacc.costOfEquity).toBeCloseTo(expected.equityRate, 10);
  expect(output.wacc.wacc).toBeCloseTo(expected.wacc, 10);
  expect(output.impliedSharePrice).toBeCloseTo(expected.value, 9);
  const cells = findSheet(book, SHEET.dcf).cells;
  const at = (row: number) => shown(cells.get("C" + row));
  expect(at(DCF_ROW.floorSpread)).toBe(0);
  expect(at(DCF_ROW.stub)).toBe(expected.stub);
  expect(at(DCF_ROW.costOfEquity)).toBeCloseTo(expected.equityRate, 10);
  expect(at(DCF_ROW.wacc)).toBeCloseTo(expected.wacc, 10);
  expect(at(DCF_ROW.equityValue)).toBeCloseTo(expected.equity, 6);
  expect(at(DCF_ROW.dilutedShares)).toBe(expected.shares);
  expect(at(DCF_ROW.perShare)).toBeCloseTo(expected.value, 6);
  expect(cells.get("C" + DCF_ROW.costOfEquity)!.formula).toContain("MAX(");
  expect(cells.get("C" + DCF_ROW.perShare)!.formula).toContain(`C${DCF_ROW.equityValue}/C${DCF_ROW.dilutedShares}`);
  expect(at(DCF_ROW.wacc)).toBeCloseTo(output.wacc.wacc, 10);
  expect(at(DCF_ROW.perShare)).toBeCloseTo(output.impliedSharePrice, 6);
});
