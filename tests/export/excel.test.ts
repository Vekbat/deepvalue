import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { buildWorkbook, DCF_ROW, SHEET } from "@/export/build";
import { writeWorkbook } from "@/export/excel";
import { defaultInputs, evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";

describe("the .xlsx file", () => {
  it("reads back with its sheets, formulas, stored results, lists and number formats", async () => {
    const company = (await loadSnapshot("HCA")).financials;
    const financials = toHistoricalFinancials(company);
    const reference = { riskFreeRate: 0.0501, equityRiskPremium: 0.0423, industryBeta: 1.05, industryDebtToEquity: 0.25 };
    const defaults = defaultInputs(financials, null, reference);
    const results = evaluate(financials, null, defaults.inputs);
    const model = buildWorkbook({
      appName: "Valuation Toolkit",
      company,
      quote: null,
      inputs: defaults.inputs,
      defaults: defaults.inputs,
      results,
      subject: peerFigures(financials, company.identity.name, "LTM"),
      comps: compsFor(peerFigures(financials, company.identity.name, "LTM"), defaults.inputs, {}),
      precedents: precedentsFor(peerFigures(financials, company.identity.name, "LTM"), [], null),
      notes: defaults.notes,
      fieldNotes: defaults.fieldNotes,
      referenceNotes: [],
      generatedOn: "2026-12-08",
      savedData: true,
    });

    const bytes = await writeWorkbook(model);
    const read = new ExcelJS.Workbook();
    await read.xlsx.load(bytes);

    expect(read.worksheets.map((sheet) => sheet.name)).toEqual(["Cover", "Assumptions", "DCF", "LBO", "Comps", "Precedents", "Financials", "Notes"]);
    expect(read.creator).toBe("Valuation Toolkit");

    const dcf = read.getWorksheet(SHEET.dcf)!;
    const perShare = dcf.getCell(`C${DCF_ROW.perShare}`);
    expect(perShare.formula).toContain("IF(");
    expect(perShare.result as number).toBeCloseTo(results.dcf.base.impliedSharePrice, 6);
    expect(perShare.numFmt).toContain("$");

    const beta = dcf.getCell(`C${DCF_ROW.beta}`);
    expect(beta.value).toBe(defaults.inputs.dcf.beta);
    expect(beta.font?.color?.argb).toBe("FF1442BE");

    const caseCell = read.getWorksheet(SHEET.assumptions)!.getCell("C4");
    expect(caseCell.value).toBe("Base");
    expect(caseCell.dataValidation?.type).toBe("list");
    expect(caseCell.dataValidation?.formulae).toEqual(['"Downside,Base,Upside"']);

    // The link from the cover to the live DCF survives the round trip.
    const cover = read.getWorksheet(SHEET.cover)!;
    const links: string[] = [];
    cover.eachRow((row) => row.eachCell((cell) => { if (cell.formula) links.push(cell.formula); }));
    expect(links).toContain(`'DCF'!C${DCF_ROW.perShare}`);
  });
});
