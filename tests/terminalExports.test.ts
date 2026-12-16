import { comparisonGroups, historicalRows } from "./helpers/comparisons";
import { enrich } from "@/terminal/facts";
import dis from "@/data/demo/DIS.json";
import { peerMedian } from "./export/peerInputs";
import { dec8, disneyBridge, historicalDcf, rollingDcf } from "./fixtures/dec2026";
import { Workbook, type Worksheet } from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { terminalRows } from "@/terminal/data";
import { modelSnapshot } from "./helpers/modelData";
import { coverageWorkbook } from "@/terminal/coverageExport";
import { cohort, dealWorkbook, defaultDealFilter, matchDeals } from "@/terminal/dealBook";
import { frozenWorkbook, type FrozenWorkbook } from "@/terminal/download";
import { initial, screenRows } from "@/terminal/filters";
import { outcomes } from "@/terminal/outcomes";

vi.mock("server-only", () => ({}));

const origin = "https://example.test";
const chemicals = matchDeals(PRECEDENT_LIBRARY.deals, defaultDealFilter);

async function reopen(file: FrozenWorkbook) {
  const source = await frozenWorkbook(file);
  const book = new Workbook();
  await book.xlsx.load(await source.xlsx.writeBuffer());
  for (const sheet of book.worksheets) {
    if (sheet.name !== "Sources")
      expect(sheet.autoFilter).toBe("A1:" + sheet.getColumn(sheet.columnCount).letter + sheet.rowCount);
    sheet.eachRow((row) => row.eachCell((cell) => expect(cell.formula).toBeUndefined()));
  }
  return book;
}

function field(sheet: Worksheet, row: number, heading: string) {
  const index = sheet.getRow(1).values;
  if (!Array.isArray(index) || index.indexOf(heading) < 1) throw new Error(heading);
  return sheet.getRow(row).getCell(index.indexOf(heading));
}

describe("Frozen Terminal workbooks", () => {
  it("exports the visible cohort, both benchmarks and the reasons each observation was omitted", async () => {
    for (const status of ["Announced", "Completed"] as const) {
      const book = await reopen(dealWorkbook(chemicals, status, defaultDealFilter));
      const rows = book.getWorksheet("Transactions")!;
      const samples = book.getWorksheet("Cohorts")!;
      const exclusions = book.getWorksheet("Exclusions")!;
      const closed = status === "Completed";
      const selected = chemicals.filter((d) => !closed || d.target !== "Rogers Corp");
      expect(rows.rowCount - 1).toBe(closed ? 6 : 7);
      expect(samples.getCell("A2").text).toBe(status);
      expect(exclusions.rowCount - 1).toBe(closed ? 5 : 4);

      for (const [i, deal] of selected.entries()) {
        const cell = (heading: string) => field(rows, i + 2, heading);
        expect(cell("Target").value).toBe(deal.target);
        expect(cell("Premium (fraction)").value).toBe(deal.premium);
        expect(cell("EV / EBITDA").value).toBe(deal.ebitda == null ? null : deal.enterpriseValue / deal.ebitda);
        expect(cell("Status").value).toBe(outcomes[deal.id]!.status);
        expect(cell("Event date").value).toBe(outcomes[deal.id]!.date);
        expect(cell("Terms URL").hyperlink).toBe(deal.pressRelease);
        expect(cell("Terms filed").value).toBe(deal.filedOn);
        expect(cell("Outcome URL").hyperlink).toBe(outcomes[deal.id]!.source);
      }

      for (const i of [2, 3]) {
        const cell = (heading: string) => field(samples, i, heading).value;
        const completed = cell("Status filter") === "Completed";
        expect(cell("Transactions")).toBe(completed ? 6 : 7);
        expect(cell("Outside status")).toBe(completed ? 1 : 0);
        expect(cell("Usable premiums")).toBe(completed ? 3 : 4);
        expect(cell("Excluded premiums")).toBe(3);
        expect(cell("Usable multiples")).toBe(completed ? 5 : 6);
        expect(cell("Excluded multiples")).toBe(1);
        expect(cell("Premium (fraction)")).toBe(completed ? 0.251 : (0.251 + 0.33) / 2);
        expect(field(samples, i, "Premium (fraction)").numFmt).toBe("0.00%");
        expect((cell("EV / EBITDA") as number).toFixed(2)).toBe(completed ? "14.99" : "15.15");
      }
      if (closed) {
        expect(exclusions.getCell("A2").value).toBe("Rogers Corp");
        expect(field(exclusions, 2, "Outside status").value).toBe("Yes");
        expect(field(exclusions, 2, "Premium (fraction)").value).toBe(0.33);
        expect(field(exclusions, 2, "Outcome URL").hyperlink).toBe(outcomes[chemicals[1].id]!.source);
      }
      expect(book.getWorksheet("Sources")!.getCell("A3").text).toContain(PRECEDENT_LIBRARY.builtOn);
    }
  });

  it("keeps zero premiums, unavailable values, report-only dates and insufficient samples distinct", async () => {
    const atLimit = { ...chemicals[0], enterpriseValue: 350, ebitda: 10, premium: 0 };
    const above = { ...chemicals[1], enterpriseValue: 350.1, ebitda: 10, premium: null };
    const examples = [atLimit, above];
    const sample = cohort(examples, "Announced");
    expect(sample.premium).toEqual({ median: null, usable: 1, excluded: 1 });
    expect(sample.multiple).toEqual({ median: null, usable: 1, excluded: 1 });
    const book = await reopen(dealWorkbook(examples, "Announced", defaultDealFilter));
    const rows = book.getWorksheet("Transactions")!;
    expect(field(rows, 2, "Premium (fraction)").value).toBe(0);
    expect(field(rows, 2, "EV / EBITDA").value).toBe(35);
    expect(field(rows, 3, "Premium (fraction)").value).toBeNull();
    expect(field(rows, 3, "EV / EBITDA").value).toBeNull();
    expect(field(rows, 3, "EV / EBITDA exclusion").text).toMatch(/above 35x/);
    expect(field(book.getWorksheet("Cohorts")!, 2, "Premium (fraction)").value).toBeNull();
    const register = PRECEDENT_LIBRARY.deals.filter((d) => d.target === "Lydall");
    const report = await reopen(
      dealWorkbook(register, "Completed", { ...defaultDealFilter, industry: "", search: "Lydall" }),
    );
    expect(field(report.getWorksheet("Transactions")!, 2, "Event date").value).toBeNull();
    expect(field(report.getWorksheet("Transactions")!, 2, "Completed by (report)").value).toBe("2021-10-08");
  });

  it("preserves the December 8 Disney export down to the dispersion denominator", async () => {
    const data = await modelSnapshot();
    const dis = data.rows.find((r) => r.ticker === "DIS")!;
    const value = historicalDcf("DIS").value;
    const row = enrich({
      ...dis, price: 133.07, value, gap: value / 133.07 - 1,
      valuation: { ...dis.valuation!, dcf: value, evEbitda: 172.5673122488289 },
    }, null, dis.cik);
    const file = coverageWorkbook({
      data: { ...data, date: dec8, rows: [row] }, rows: [row], columns: [], filter: initial, sort: "ticker", desc: false,
    }, origin);
    const sheet = (await reopen(file)).getWorksheet("Coverage")!;
    expect(field(sheet, 2, "Close date").value).toBe("2026-12-08");
    expect(field(sheet, 2, "Price (USD/share)").value).toBe(133.07);
    expect(field(sheet, 2, "Peer EV / EBITDA USD/share").value).toBeCloseTo(172.57, 2);
    expect(disneyBridge(133.07).shares).toBeCloseTo(1734.0397378880289, 10);
    expect(disneyBridge(133.07).claims).toBeCloseTo(31528 + 20023.548413368302, 9);
    expect(disneyBridge(100).shares).toBeCloseTo(1708.029668 + 24, 10);
    expect(disneyBridge(200).claims).toBe(31528 + 7105 * 3);
    expect(field(sheet, 2, "Base DCF USD/share").value).toBeCloseTo(107.7, 2);
    expect(field(sheet, 2, "Dispersion (%)").value).toBeCloseTo(
      ((172.5673122488289 - 107.70067698796822) / 133.07) * 100, 9,
    );
  }, 30000);

  it("keeps base per-share estimates, trading multiples, precision, reviews, periods and withheld blanks", async () => {
    const data = await modelSnapshot();
    const names = ["DIS", "APD", "JPM", "PLD", "IFF", "KKR", "MRNA", "TSLA"];
    const rows = terminalRows(names.map((ticker) => data.rows.find((r) => r.ticker === ticker)!));
    const file = coverageWorkbook(
      {
        data,
        rows,
        columns: ["priceEarnings", "priceToFfo", "ebitda", "growth"],
        filter: initial,
        sort: "ticker",
        desc: false,
      },
      origin,
    );
    const book = await reopen(file);
    const table = book.getWorksheet("Coverage")!;
    expect(book.worksheets.map((w) => w.name)).toEqual(["Coverage", "Sources"]);
    expect(table.rowCount).toBe(9);
    expect(table.getCell("E1").text).toBe("P / E (x)");
    expect(table.getCell("F1").text).toBe("P / FFO (x)");
    for (const [i, r] of rows.entries()) {
      const cell = (key: string) => field(table, i + 2, key);
      expect(cell("Ticker").text).toBe(r.ticker);
      expect(cell("Review").text).toBe(r.state);
      expect(cell("Method").value).toBe(r.method);
      expect(cell("Price (USD/share)").value).toBe(r.price);
      expect(cell("Value (USD/share)").value).toBe(r.value);
      expect(cell("Base DCF USD/share").value).toBe(r.valuation?.dcf ?? null);
      expect(cell("Peer EV / EBITDA USD/share").value).toBe(r.valuation?.evEbitda ?? null);
      expect(cell("EV / EBITDA (x)").value).toBe(r.evEbitda);
      expect(cell("Revenue growth (%)").value).toBe(r.growth == null ? null : 100 * r.growth);
      expect(cell("Close date").value).toBe(data.date);
      expect(cell("Latest filing date").value).toBe(r.latestFiled);
      expect(cell("LTM end").value).toBe(r.periodEnd);
      expect(cell("Fiscal year end").value).toBe(r.fiscalEnd);
      expect(cell("FFO period end").value).toBe(r.ffoPeriodEnd ?? null);
      expect(cell("Snapshot").text).toBe(data.key);
      expect(cell("Valuation link").hyperlink).toBe(origin + "/company/" + r.ticker);
      expect(cell("Latest SEC filing").hyperlink).toContain(r.accession!.replaceAll("-", ""));
    }
    expect(field(table, 2, "Price (USD/share)").value).toBe(dis.quote.price);
    expect(data.date).toBe(dis.quote.asOf);
    const expected = rollingDcf("DIS", dis.quote.asOf);
    expect(field(table, 2, "Base DCF USD/share").value).toBeCloseTo(expected.value, 9);
    const { shares, claims } = disneyBridge(dis.quote.price);
    const median = await peerMedian(["CMCSA", "NFLX", "FOXA", "LYV", "TKO"], dis.quote.asOf);
    const peer = (median * 22102 - claims) / shares;
    expect(field(table, 2, "Peer EV / EBITDA USD/share").value).toBeCloseTo(peer, 9);
    expect(field(table, 2, "Dispersion (%)").value).toBeCloseTo(
      (Math.abs(peer - expected.value) / dis.quote.price) * 100,
      9,
    );
    expect(field(table, 3, "Review summary").text).toMatch(/spending and recurring costs/);
    expect(field(table, 3, "EBITDA ($m)").value).toBeCloseTo(4697.1, 6);
    expect(field(table, 4, "Method").text).toBe("Excess return");
    expect(field(table, 5, "Method").text).toBe("NAV");
    expect(field(table, 5, "FFO period end").text).toBe("2025-12-31");
    expect(field(table, 5, "FFO annual filing").hyperlink).toContain("000119312526051453");
    expect(field(table, 4, "FFO annual filing").value).toBeNull();
    expect(field(table, 6, "Review summary").text).toMatch(/withheld/i);
    expect(field(table, 6, "Value vs price (%)").value).toBeNull();
    expect(field(table, 6, "Dispersion (%)").value).toBeNull();
  }, 30000);

  it("preserves the pre-comparison denominator and visible order without exporting private state", async () => {
    const data = await modelSnapshot();
    const filter = { ...initial, position: "split" as const };
    const screen = screenRows(data.rows, filter, {}, "marketCap", true);
    const input = {
      data,
      rows: screen.visible,
      columns: ["marketCap" as const],
      filter,
      sort: "marketCap" as const,
      desc: true,
      screen,
    };
    const file = coverageWorkbook(input, origin);
    expect(file.records.slice(1).map((r) => r[0])).toEqual(screen.visible.map((r) => r.ticker));
    const expected = comparisonGroups(data.rows);
    expect(file.notes.join(" ")).toContain(
      `${expected.opposite.length} crossings of ${expected.eligible} eligible · ${expected.review} crossings under review`,
    );
    const historical = screenRows(historicalRows, filter, {}, "marketCap", true);
    const old = coverageWorkbook({
      ...input, data: { ...data, date: dec8, rows: historicalRows }, rows: historical.visible, screen: historical,
    }, origin);
    expect(old.notes.join(" ")).toContain("131 crossings of 386 eligible · 31 crossings under review");
    const capFilter = { ...initial, rules: [{ field: "marketCap" as const, op: ">" as const, limit: 10000 }] };
    const capScreen = screenRows(data.rows, capFilter, {}, "marketCap", true);
    const cap = coverageWorkbook(
      { ...input, filter: capFilter, screen: capScreen, rows: capScreen.visible },
      origin,
    );
    expect(cap.notes).toContain("Market value ($m) > 10000");
    expect(cap.notes.join(" ")).not.toMatch(/billions > 10000/);
    expect(capScreen.visible.every((r) => r.marketCap! > 10e9)).toBe(true);
    const sector = { ...initial, scope: "Sector models" };
    const models = screenRows(data.rows, sector, {}, "marketCap", true);
    const specialist = coverageWorkbook(
      { ...input, filter: sector, rows: models.visible, screen: models },
      origin,
    );
    expect(specialist.notes.join(" ")).toContain("Scope · Sector models");
    const local = {
      ...filter,
      scope: "List · Industrial shortlist",
      notes: ["private marker"],
      positions: ["private marker"],
    };
    const custom = screenRows(data.rows, local, { [local.scope]: ["APD", "DIS", "JPM", "IFF"] }, "ticker", false);
    const output = coverageWorkbook(
      { ...input, filter: local, rows: custom.visible, screen: custom, sort: "ticker", desc: false },
      origin,
    );
    expect(output.records.slice(1).map((r) => r[0])).toEqual(["APD", "DIS"]);
    expect(output.notes.join(" ")).toContain("2 crossings of 2 eligible");
    expect(JSON.stringify(output)).not.toMatch(/Industrial shortlist|private marker|JPM|IFF/);
  }, 30000);
});
