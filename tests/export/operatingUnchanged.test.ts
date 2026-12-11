// The operating workbook (export/build.ts) is the standard the kinds' workbooks are brought up to, and stage S6 must
// leave it as it is. Its whole model (every sheet, cell, value, formula, result, style, width, frozen pane and list) is
// hashed for each saved operating company and compared with the hash taken at the start of S6 (main 0951001). The
// file's bytes carry the time it was written, so the model, which decides everything else in them, is what is compared.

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

/** Taken on main at 0951001, before any S6 change. */
const AT_START: Record<string, string> = {
  AAPL: "1d2454a9c46173bb",
  AMZN: "f82b5de7845a8e42",
  CAT: "369b74eebd16e259", // re-taken for s6-ops round 4: a consolidated captive's DCF sheet takes Cat Financial out of the cash flows and adds it in the bridge (tests/workspace/captiveDcf.test.ts)
  COST: "6d3dd0c7eddcd2bf",
  CRM: "2a205c6c5b26a2cc", // re-taken after s6-ops changed its saved figures (restructuring write-downs, current debt), not the workbook code
  DIS: "13d23c21b3c4d0be",
  GOOGL: "b95dfd3f68fade9e",
  HCA: "63f637eef6d4e440",
  HD: "cad0f3e4d96c1f41",
  ITW: "4598bc8cdce666f9",
  JNJ: "bb139a493555ba5f",
  KO: "ddea148189bb9fa8",
  LMT: "5acf86f87d548397",
  MCD: "d2de96eb438a3f06", // re-taken after s6-ops changed its saved figures, not the workbook code
  META: "c6da77d49a6efac0",
  MSFT: "bdfc99e9687c1acf",
  NFLX: "7dff817e8f4b5c74",
  NKE: "4842894820f90ebe",
  NVDA: "76bff1aa0b456754",
  PEP: "fea5a6e4c1eb3594",
  PG: "a5bb595d1226a61c",
  SBUX: "7aa5c89b2b8fcba4",
  UNH: "eb919321da841230",
  UNP: "10e54b60a44c559a",
  WMT: "8f5e6c1a4133b296",
};

describe("the operating workbook is unchanged by the kinds' workbooks", () => {
  it.each(DEMO_TICKERS)("%s", async (ticker) => {
    const now = hash(canonical(await operatingWorkbook(ticker)));
    if (process.env.PRINT_HASHES) console.log(`  ${ticker}: "${now}",`);
    expect(now).toBe(AT_START[ticker]);
  });
});
