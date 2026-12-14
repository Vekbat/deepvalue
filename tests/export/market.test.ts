import { Workbook } from "exceljs";
import { afterEach, expect, it, vi } from "vitest";
import { builtManifest } from "@/data/marketStatus";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { resolveDataSources } from "@/data/sources";
import { buildWorkbook, DCF_ROW } from "@/export/build";
import { writeWorkbook } from "@/export/excel";
import { companySources, coverageManifest, terminalSources } from "@/export/market";
import type { WorkbookModel } from "@/export/model";
import { coverageWorkbook } from "@/terminal/coverageExport";
import { snapshot } from "@/terminal/data";
import { dealWorkbook, defaultDealFilter } from "@/terminal/dealBook";
import { frozenWorkbook } from "@/terminal/download";
import { initial } from "@/terminal/filters";
import { adjustedFinancials } from "@/workspace/adjustments";
import { loadWorkspace } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { loadMember, workbookOf } from "./kinds/members";

vi.mock("server-only", () => ({}));
afterEach(() => vi.unstubAllEnvs());

const demo = resolveDataSources({ DATA_MODE: "demo" });
const id = "a".repeat(64);
const key = "1".repeat(16);
const sources = { demoFinancials: true, demoPrices: true, marketID: id };
const manifest = {
  schema: 1, id, key, date: "2026-12-08", treasury: "2026-12-07", betaWeek: "2026-11-30",
  membership: "2026-12-09", companies: 1, outsidePeers: 0, reviewed: 0, local: 1, pointInTime: false,
};
function install(fields: Partial<typeof manifest> = {}) {
  vi.stubEnv("NEXT_PUBLIC_MARKET_MANIFEST", JSON.stringify({ ...manifest, ...fields }));
}

async function reopen(model: WorkbookModel) {
  const book = new Workbook();
  await book.xlsx.load(await writeWorkbook(model));
  const rows = JSON.stringify(book.getWorksheet("Notes")!.getSheetValues());
  expect(rows).toContain(id);
  expect(rows).toContain(key);
  expect(rows).toContain(builtManifest()!.date);
  return book;
}

it("freezes the same saved close and source dates in the monitor and the issued file", async () => {
  const data = await snapshot();
  install({
    date: data.date!, key: data.key, treasury: data.treasury, betaWeek: data.beta,
    membership: data.membership, companies: data.rows.length, local: data.rows.length,
  });
  const page = { data, rows: data.rows.slice(0, 1), columns: [], filter: initial, sort: "ticker" as const, desc: false };
  const file = coverageWorkbook(page, "https://example.test");
  const deals = dealWorkbook([], "Announced", defaultDealFilter);
  // A correction between the click and ExcelJS loading must not retag the file.
  install({ key: "2".repeat(16), id: "b".repeat(64), date: data.date! });
  const book = new Workbook();
  await book.xlsx.load(await (await frozenWorkbook(file)).xlsx.writeBuffer());
  const notes = JSON.stringify(book.getWorksheet("Sources")!.getSheetValues());
  for (const value of [id, data.key, data.date, data.treasury, data.beta, data.membership]) expect(notes).toContain(value);
  expect(deals.notes.join(" ")).toContain(id);
  expect(coverageManifest(data)).toMatch(/unavailable/);
  expect(terminalSources(data).join(" ")).toContain(data.key);
  expect(terminalSources(data).join(" ")).not.toContain("2".repeat(16));
  expect(terminalSources(null)).toEqual([]);
}, 30000);

it("does not relabel manual prices, stale tabs, changed source dates or live inputs as a saved release", async () => {
  const { financials, quote } = await loadSnapshot("HCA");
  const saved = { ...quote!, asOf: manifest.date };
  install();
  expect(companySources(sources, financials, saved, [])).toContainEqual(["Market manifest", id]);
  expect(terminalSources(manifest).join(" ")).toContain(id);
  expect(coverageManifest({ ...manifest, beta: "2026-11-23" })).toMatch(/unavailable/);
  expect(companySources(sources, financials, null, [])).toEqual([]);
  expect(companySources(sources, financials, { ...saved, manual: true }, [])).toEqual([]);
  expect(companySources({ ...sources, demoPrices: false }, financials, saved, [])).toEqual([]);
  expect(companySources({ ...sources, demoFinancials: false }, financials, saved, [])).toEqual([]);
  expect(companySources(sources, financials, saved, [{ price: 100, priceAsOf: "2026-12-04" }]).flat().join(" ")).toMatch(/Could not match/);
  install({ id: "b".repeat(64) });
  expect(companySources(sources, financials, saved, []).flat().join(" ")).toMatch(/Could not match/);
  install({ date: "2026-12-11", key: "2".repeat(16), id: "c".repeat(64) });
  expect(companySources({ ...sources, marketID: "c".repeat(64) }, financials, saved, []).flat().join(" ")).toMatch(/Could not match/);
  expect(terminalSources(manifest).join(" ")).not.toContain("2026-12-11");
  expect(terminalSources(builtManifest()!).join(" ")).toContain("c".repeat(64));
  install({ key: "bad" });
  expect(builtManifest).toThrow();
});

it("keeps the HCA quote, cached DCF and export date distinct from the manifest and any user edits", async () => {
  install({ date: (await loadSnapshot("HCA")).quote!.asOf });
  const loaded = await loadWorkspace("HCA", demo);
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const { data } = loaded;
  const { company, quote, defaults } = data;
  expect(data.sources.marketID).toBe(id);
  const inputs = { ...defaults, activeCase: "upside" as const };
  const financials = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const results = evaluate(financials, quote, inputs);
  const subject = peerFigures(financials, company.identity.name, "LTM", quote!.price);
  const comps = compsFor(subject, inputs, data.peerSeed ?? {});
  const book = await reopen(buildWorkbook({
    ...data, appName: "DeepValue", inputs, results, subject, comps, generatedOn: "2027-01-01", savedData: true,
    precedents: precedentsFor(subject, inputs.deals, quote!.price, inputs.investmentsAsCash),
    marketSources: companySources(data.sources, company, quote, comps.peers),
  }));
  expect(book.getWorksheet("Cover")!.getCell("A2").text).toContain("2027-01-01");
  const dcf = book.getWorksheet("DCF")!;
  const result = dcf.getCell("C" + DCF_ROW.perShare);
  expect(result.formula).toBeTruthy();
  expect(result.result).toBeCloseTo(results.dcf.upside.impliedSharePrice, 6);
  expect(dcf.getCell("C" + DCF_ROW.sharePrice).value).toBe(quote!.price);
});

it.each([
  ["bank", "JPM"], ["insurer", "HIG"], ["reit", "HST"], ["parts", "APO"],
] as const)("round-trips the saved %s quote and cached headline for %s", async (kind, ticker) => {
  const member = await loadMember(kind, ticker);
  const quote = member.snapshot.quote!;
  install({ date: quote.asOf });
  const book = await reopen(workbookOf({
    ...member, data: { ...member.data, sources: { ...member.data.sources, ...sources } },
  }));
  const cover = book.getWorksheet("Cover")!;
  expect(cover.getCell("B9").value).toBe(quote.price);
  expect(cover.getCell("B8").result).toBeCloseTo(member.headline.perShare!, 6);
});
