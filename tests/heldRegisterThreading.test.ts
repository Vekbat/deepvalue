// Surfaces that read a hold take the register the caller's rows were published with, never the saved one behind its
// back. The saved register is mocked as tests/fixtures/registers/eleven.json (APD held under accession …900101); the
// caller's is air-products-disney.json (APD under …900302, and DIS, which the saved register does not hold).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Workbook } from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { filingHold, holdSummary, publishedRow, rowHold, type FilingRegister } from "@/data/universe/filingHolds";
import { resolveDataSources } from "@/data/sources";
import { Inspector } from "@/terminal/Inspector";
import type { ScreenRow } from "@/terminal/catalog";
import { coverageWorkbook } from "@/terminal/coverageExport";
import { frozenWorkbook } from "@/terminal/download";
import { initial } from "@/terminal/filters";
import { reviewSummary } from "@/terminal/reviewSummary";
import { loadCompany } from "@/workspace/load";
import { PendingFilings } from "../scripts/refresh/pendingFilings";
import airProductsDisney from "./fixtures/registers/air-products-disney.json";
import { modelSnapshot } from "./helpers/modelData";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("./fixtures/registers/eleven.json")).default }));

const caller = PendingFilings.parse(airProductsDisney) as FilingRegister;
const SAVED_APD = "0000002969-26-900101", CALLER_APD = "0000002969-26-900302", CALLER_DIS = "0001744489-26-900303";

const inspect = (row: ScreenRow, register?: FilingRegister) => renderToStaticMarkup(createElement(Inspector, {
  row, version: "test", filingsTrace: 0, field: "price", trace: 0, date: "2026-12-11", names: {}, cases: [], star: false,
  saveCase: vi.fn(), toggle: vi.fn(), register,
}));
async function exported(rows: ScreenRow[], register?: FilingRegister) {
  const data = await modelSnapshot();
  const file = coverageWorkbook({ data: { ...data, rows }, rows, columns: [], filter: initial, sort: "ticker", desc: false, register },
    "https://example.test");
  const book = new Workbook();
  await book.xlsx.load(await (await frozenWorkbook(file)).xlsx.writeBuffer());
  const cells: string[] = [];
  book.getWorksheet("Coverage")!.eachRow((row) => row.eachCell((cell) => cells.push(String(cell.value ?? ""))));
  return cells.join("\n");
}

describe("a caller's own register", () => {
  it("cites the caller's hold, not the saved one, in the inspector, review summary and coverage export", async () => {
    const models = (await modelSnapshot()).rows;
    const model = (ticker: string) => models.find((row) => row.ticker === ticker)!;
    expect(filingHold("APD")!.events[0].event.accession).toBe(SAVED_APD);
    const apd = publishedRow(model("APD"), filingHold("APD", caller));
    const dis = publishedRow(model("DIS"), filingHold("DIS", caller));
    expect(filingHold("DIS")).toBeUndefined();

    // Regression: the inspector and export looked the hold up in the saved register, so APD cited …900101 and DIS,
    // which the saved register does not hold, printed its note with bare SEC addresses.
    for (const [row, accession] of [[apd, CALLER_APD], [dis, CALLER_DIS]] as const) {
      const html = inspect(row, caller);
      expect(html).toContain('class="dv-held-filings"');
      expect(html).toContain(accession);
      expect(html).not.toContain(SAVED_APD);
      expect(html.replace(/\s[\w:-]+="[^"]*"/g, "")).not.toMatch(/https?:\/\//);
      expect(reviewSummary(row, caller)).toBe(holdSummary(filingHold(row.ticker, caller)!));
    }
    const sheet = await exported([apd, dis], caller);
    expect(sheet).toContain(CALLER_APD);
    expect(sheet).toContain(CALLER_DIS);
    expect(sheet).not.toContain(SAVED_APD);
  }, 120_000);

  it("gives an unmasked row no hold and no citation from any register", async () => {
    const apd = (await modelSnapshot()).rows.find((row) => row.ticker === "APD")!;
    expect(rowHold(apd)).toBeUndefined();
    expect(rowHold(apd, caller)).toBeUndefined();
    expect(reviewSummary(apd)).not.toMatch(/Held at|pending review of/);
    // Regression: the export cited the saved register's APD filing on the model's own row.
    const sheet = await exported([apd]);
    expect(sheet).not.toContain(SAVED_APD);
    expect(inspect(apd)).not.toContain(SAVED_APD);
  }, 120_000);

  it("loads a company under the caller's register", async () => {
    const saved = resolveDataSources({ DATA_MODE: "demo" });
    const dis = await loadCompany("DIS", saved, { register: caller });
    expect(dis.ok && dis.kind === "operating" && dis.data.lens?.withheld).toBeTruthy();
    const own = await loadCompany("DIS", saved);
    expect(own.ok && own.kind === "operating" && !own.data.lens?.withheld).toBeTruthy();
  }, 120_000);
});
