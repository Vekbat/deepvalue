// Fingerprint the 25 demo workbooks, including styles, field order and formulas. Refresh only
// after independently verifying the affected calculations in workbook.test and savedOperating.test.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { buildWorkbook } from "@/export/build";
import type { WorkbookModel } from "@/export/model";
import { defaultInputs, evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { SAMPLE_DEALS } from "@/workspace/deals";

const reference = { riskFreeRate: 0.0501, equityRiskPremium: 0.0423, industryBeta: 1.05, industryDebtToEquity: 0.25 };

async function operatingWorkbook(ticker: string): Promise<WorkbookModel> {
  const company = (await loadSnapshot(ticker)).financials;
  const financials = toHistoricalFinancials(company);
  const quote = null;
  const defaults = defaultInputs(financials, quote, reference);
  const inputs = { ...defaults.inputs, deals: SAMPLE_DEALS };
  const subject = peerFigures(financials, company.identity.name, "LTM");
  return buildWorkbook({
    appName: "DeepValue",
    company,
    quote,
    inputs,
    defaults: defaults.inputs,
    results: evaluate(financials, quote, inputs),
    subject,
    comps: compsFor(subject, inputs, {}),
    precedents: precedentsFor(subject, inputs.deals, null),
    notes: defaults.notes,
    fieldNotes: defaults.fieldNotes,
    referenceNotes: [{ label: "Risk-free rate", value: 0.0501, asOf: "2026-12-07", source: "US Treasury", url: "https://home.treasury.gov" }],
    generatedOn: "2026-12-08",
    savedData: true,
  });
}

/** Every property of the model, cells in address order, as one string. */
function canonical(workbook: WorkbookModel): string {
  return JSON.stringify({
    title: workbook.title,
    sheets: workbook.sheets.map((sheet) => ({
      name: sheet.name,
      widths: sheet.widths,
      frozen: sheet.frozen ?? null,
      lists: sheet.lists ?? null,
      cells: [...sheet.cells.entries()].sort(([a], [b]) => a.localeCompare(b)),
    })),
  });
}

const hash = (text: string): string => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** Updated for the equity cost floor, sponsor cash flows and comparables cover. */
const EXPECTED: Record<string, string> = {
  AAPL: "cb201c68143a85f0",
  AMZN: "1d92c804326d06cb",
  CAT: "9a01315ba1efde64",
  COST: "0897a791ea738b0d",
  CRM: "47924e5155de8f69",
  DIS: "92e87f8742a901c5",
  GOOGL: "d07e31dc2b8fcce7",
  HCA: "ab70903fc49ab35e",
  HD: "82db90da9408597b",
  ITW: "877701b6c21561bd",
  JNJ: "6d5819cdc73d294d",
  KO: "37cd95e159ae1c52",
  LMT: "ec419f08fc0cc865",
  MCD: "1dda45cf5b2cb76e",
  META: "9189fd930dea073e",
  MSFT: "8f41340753dca05c",
  NFLX: "b8f5eb49d2ebc374",
  NKE: "dc706fb4555d1ae1",
  NVDA: "c89b239e592da92d",
  PEP: "cf16b2a524c62054",
  PG: "94ee485202cde1e9",
  SBUX: "f69741022d5ec4ea",
  UNH: "d5444d7adb2f3ef6",
  UNP: "5b14133ca082ca55",
  WMT: "c060ccf1dc7e5cd6",
};

describe("the operating workbook matches the reviewed layout and formulas", () => {
  it.each(DEMO_TICKERS)("%s", async (ticker) => {
    const now = hash(canonical(await operatingWorkbook(ticker)));
    if (process.env.PRINT_HASHES) console.log(`  ${ticker}: "${now}",`);
    expect(now).toBe(EXPECTED[ticker]);
  });
});
