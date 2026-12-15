import ExcelJS from "exceljs";
import { loadSnapshot } from "@/data/providers/demo";
import { savedMultiples } from "@/data/reference/peerMultiples";
import { decemberInputs, peerMedian } from "./peerInputs";
import { writeWorkbook } from "@/export/excel";
import { describe, expect, it, vi } from "vitest";
import { companyKind } from "@/data/kinds";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { UNIVERSE, hasSnapshot } from "@/data/universe";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { buildWorkbook, DCF_ROW, SHEET } from "@/export/build";
import { findSheet, shown } from "@/export/model";
import { evaluateWorkbook } from "@/export/formulas";
import { adjustedFinancials } from "@/workspace/adjustments";
import { headlineOn } from "@/workspace/headlineBand";
import { loadWorkspace } from "@/workspace/load";
import { entryFigures, evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";

vi.mock("server-only", () => ({}));
const roundTrip = new Set(["BA", "GDDY", "STE", "COST", "HCA", "RTX", "APD", "AAPL", "MSFT", "AMZN", "NVDA", "GOOGL", "LIN", "PPG", "Q", "DD", "IFF", "MRNA"]);
const saved = resolveDataSources({ DATA_MODE: "demo" });
const operating = UNIVERSE.entries.filter((entry) => hasSnapshot(entry) && companyKind(entry) === "operating");

describe("operating exports with the actual saved company, prices, peer set and adjustments", () => {
  const cases = [...operating.map(({ ticker }) => ({ ticker, session: "current" })), { ticker: "AMZN", session: "Dec 8 peer inputs" }];
  it.each(cases)("$ticker ($session) reconciles every active case", async ({ ticker, session }) => {
    const loaded = await loadWorkspace(ticker, saved);
    if (!loaded.ok) throw new Error(loaded.failure.message);
    const { data } = loaded;
    const { company, lens } = data;
    const historical = session === "Dec 8 peer inputs";
    const quote = historical ? { ...data.quote!, price: 259.43, asOf: "2026-12-08" } : data.quote;
    const defaults = historical ? {
      ...data.defaults, peers: ["MSFT", "GOOGL", "META", "WMT", "COST"],
      dcf: { ...data.defaults.dcf, dilutedShares: decemberInputs.AMZN.dilutedShares! / 1e6, strategicInvestments: 247228 },
    } : data.defaults;
    const price = quote?.price ?? null;
    const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
    const results = evaluate(financials, quote, defaults);
    const subject = historical ? decemberInputs.AMZN : peerFigures(financials, company.identity.name, "LTM", price);
    const comps = compsFor(subject, defaults, historical ? decemberInputs : data.peerSeed ?? {});
    const precedents = precedentsFor(subject, defaults.deals, price, defaults.investmentsAsCash);
    const { headline } = headlineOn(lens, { financials, results, comps, subject, price, investmentsAsCash: defaults.investmentsAsCash });
    const deal = defaults.deal;
    if (deal.entryMode === "premium" && results.transaction.entry.entryEbitdaMultiple !== null) {
      expect(deal.entryMultiple).toBeCloseTo(results.transaction.entry.entryEbitdaMultiple, 8);
      expect(deal.exitMultiple).toBeLessThanOrEqual(deal.entryMultiple);
    }
    const { ltmEbitda, ltmCapex } = entryFigures(financials);
    const interest = deal.tranches.reduce((sum, tranche) =>
      sum + tranche.multipleOfEbitda * (tranche.fixedRate ?? (deal.baseRateForecast[0]! + (tranche.spread ?? 0))), 0);
    if (interest > 0) {
      expect(1 / interest).toBeGreaterThanOrEqual(2 - 1e-10);
      expect((1 - ltmCapex / ltmEbitda) / interest).toBeGreaterThanOrEqual(1.5 - 1e-10);
    }

    // The same funded opening tranches must also be supportable in
    // every base year through exit after interest, investment and payouts.
    if (results.lbo.base.ok && results.transaction.debtTranches.some(t => t.initialBalance > 0)) {
      const out = results.lbo.base.output;
      expect(out.diagnostics.circularity.converged).toBe(true);
      for (const year of out.cashFlowWaterfall.years.slice(0, deal.exitYear)) {
        expect(year.liquidityShortfall).toBeLessThanOrEqual(1);
        expect(year.endingCashBalance + 1).toBeGreaterThanOrEqual(deal.minimumCash);
        if (year.lessCashInterest > 1) {
          expect(year.ebitda / year.lessCashInterest).toBeGreaterThanOrEqual(2 - 1e-10);
          expect((year.ebitda - year.lessCapex) / year.lessCashInterest).toBeGreaterThanOrEqual(1.5 - 1e-10);
        }
      }
    }
    for (const activeCase of VALUATION_CASES) {
      const book = buildWorkbook({
        ...data, quote, defaults, inputs: { ...defaults, activeCase }, results, subject, comps, precedents,
        appName: "DeepValue", generatedOn: "2026-12-11", savedData: true,
      });
      const dcf = findSheet(book, SHEET.dcf);
      const cover = findSheet(book, SHEET.cover);
      const dcfValue = results.dcf[activeCase].impliedSharePrice;
      expect(shown(dcf.cells.get(`C${DCF_ROW.wacc}`))).toBeCloseTo(results.dcf[activeCase].wacc.wacc, 10);
      expect(shown(dcf.cells.get(`C${DCF_ROW.perShare}`)), activeCase).toBeCloseTo(dcfValue, 5);
      const expected = headline.lead === "dcf" ? dcfValue : headline.value;
      const value = shown(cover.cells.get("B12"));
      const withheld = !!lens?.withheld || (!!lens?.review && headline.lead === "comps" && headline.value === null);
      if (withheld) {
        expect(shown(cover.cells.get("A3"))).toContain(lens?.withheld ?? lens?.review);
        expect(shown(cover.cells.get("A3"))).toMatch(/SEC \d{10}-\d{2}-\d{6}/);
        expect(shown(dcf.cells.get("A3"))).toBe("Valuation withheld · diagnostic cash flows only");
        for (const ref of ["B12", ...[5,6,7,8].flatMap(row => ["B","C","D"].map(col => col + row))]) {
          expect(cover.cells.get(ref), ref).toMatchObject({value:"Withheld"});
          expect(cover.cells.get(ref)?.formula).toBeUndefined();
        }
        expect(cover.cells.get("B13")?.value).toBe(quote?.price);
      } else if (expected === null) expect(value).toBe("N/M");
      else expect(value, activeCase).toBeCloseTo(expected, 5);

      if (activeCase === "base" && roundTrip.has(ticker)) {
        const file = new ExcelJS.Workbook();
        await file.xlsx.load(await writeWorkbook(book));
        const actualCover = file.getWorksheet("Cover")!;
        const diagnostic = file.getWorksheet("DCF")!.getCell("C90");
        expect(diagnostic.formula).toBeTruthy();
        expect(diagnostic.result).toBeCloseTo(dcfValue, 5);
        if (withheld) {
          expect(actualCover.getCell("A3").value).toBe(shown(cover.cells.get("A3")));
          expect(actualCover.getCell("D3").master.address).toBe("A3");
          expect(actualCover.getRow(3).height).toBeGreaterThan(24);
          expect(actualCover.getCell("B12").value).toBe("Withheld");
        } else if (ticker === "HCA") {
          expect(actualCover.getCell("B12").result).toBe(diagnostic.result);
          expect(actualCover.getCell("C5").value).toBe(dcfValue);
        }
        for (const name of [SHEET.comps, SHEET.cover, SHEET.dcf]) {
          const actual = file.getWorksheet(name)!;
          for (const [ref, cell] of findSheet(book, name).cells) {
            if (!cell.formula) continue;
            const read = actual.getCell(ref);
            expect(read.formula, name + ref).toBe(cell.formula);
            if (typeof cell.result === "number") expect(read.result, name + ref).toBeCloseTo(cell.result, 7);
            else if (cell.result) expect(read.result, name + ref).toBe(cell.result);
          }
        }
      }
      if (activeCase === "base") {
        // Match each available range to the engine independently of which
        // valuation the company leads with, including negative equity values.
        const cells = findSheet(book, SHEET.comps).cells;
        const rows = [...cells].filter(([, c]) => c.value === "Value per share");
        // A withheld company's peers stay on the sheet, but nothing applies them to it (withheldSurfaces.test.ts).
        expect(rows).toHaveLength(withheld ? 0 : comps.result.implied.length);
        (withheld ? [] : comps.result.implied).forEach(({ low, mid, high }, i) => {
          const row = rows[i][0].slice(1);
          [low, mid, high].forEach(({ perShare }, j) => {
            const result = shown(cells.get("BCD"[j] + row));
            if (perShare === null) expect(result).toBe("N/M");
            else expect(result).toBeCloseTo(perShare, 6);
          });
        });
      }
      if (!historical && ticker === "AMZN" && activeCase === "base") {
        const amzn = savedMultiples(ticker)!;
        const peers = ["MSFT", "GOOGL", "META", "WMT"];
        if (!savedMultiples("COST")?.exclusion) peers.push("COST");
        expect(defaults.peers).toEqual(peers);
        const googl = (await loadSnapshot("GOOGL")).quote!;
        const cells = findSheet(book, SHEET.comps).cells;
        expect(cells.get("B30")!.value).toBe(googl.price);
        expect(quote!.price).toBe(amzn.price);
        expect(amzn.priceAsOf).toBe(quote!.asOf);
        const implied = (multiple: number) => (multiple * amzn.ebitda! - amzn.netDebtAndOtherClaims!) / amzn.dilutedShares!;
        const original = implied(await peerMedian(peers, quote!.asOf));
        // Both peer tables shrink when a company is withheld. Locate the
        // reconciliation after those tables, independent of their lengths.
        const median = [...cells].find(([,cell]) => cell.value === "Per share at the median")!;
        const line = Number(median[0].slice(1)) + 2;
        expect(cells.get("A" + line)!.value).toBe("EV / EBITDA");
        expect(shown(cells.get("C" + line))).toBeCloseTo(original, 6);
        cells.get("B30")!.value = googl.price * 1.01;
        evaluateWorkbook(book);
        const edited = implied(await peerMedian(peers, quote!.asOf, false, "GOOGL"));
        expect(shown(cells.get("D" + line))).toBeCloseTo(edited - original, 8);
        expect(shown(cover.cells.get("B12"))).toBeCloseTo(headline.lead === "dcf" ? dcfValue : edited, 5);
      }
      if (historical && activeCase === "base") {
        const sheet = findSheet(book, SHEET.comps);
        const cell = sheet.cells.get("B30")!;
        expect(cell.value).toBe(284.55);
        const get = (ref: string) => shown(sheet.cells.get(ref));
        expect(get("F30")).toBeCloseTo(3304859.9 / 184971, 9);
        // September matched share/award counts, plus a noncash private
        // investment bridge. Keep the peer edit independent of our engine.
        const shares = 10811 + 223.3 - 22300 / 259.43;
        const privateMark = 143700 + 146200 - 0.21 * (140300 + 62900);
        const claims = 65711 - privateMark;
        const implied = (multiple: number) => (multiple * 185019 - claims) / shares;
        const original = implied(3304859.9 / 184971);
        expect(get("B3")).toBeCloseTo(original, 6);
        const privateCell = dcf.cells.get(`C${DCF_ROW.strategicInvestments}`)!;
        expect(privateCell.value).toBe(privateMark);
        privateCell.value = 0;
        evaluateWorkbook(book);
        expect(shown(dcf.cells.get(`C${DCF_ROW.perShare}`))).toBeCloseTo(dcfValue - privateMark / shares, 5);
        privateCell.value = privateMark;
        evaluateWorkbook(book);
        expect(get("D57")).toBeCloseTo(0, 8);
        cell.value = 284.55 * 1.01;
        evaluateWorkbook(book);
        const median = (3304859.9 + 0.01 * 284.55 * 12578) / 184971;
        expect(shown(sheet.cells.get("F30"))).toBeCloseTo(median, 8);
        expect(get("B3")).toBeCloseTo(implied(median), 5);
        expect(shown(cover.cells.get("B12"))).toBeCloseTo(headline.lead === "dcf" ? dcfValue : implied(median), 5);
        expect(get("D57")).toBeCloseTo(implied(median) - original, 8);

        // Claims are required for EV methods, but never deducted for P/E.
        sheet.cells.get("F45")!.value = null;
        evaluateWorkbook(book);
        expect(get("F30")).toBe("N/M");
        expect(get("H30")).toBeCloseTo(287.3955 * 12578 / 235694, 9);
        expect(get("F52")).toBe(4);
        expect(get("F35")).toBeCloseTo(16.091822594 + 0.75 * (16.922529773 - 16.091822594), 7);
        sheet.cells.get("F45")!.value = 0;
        sheet.cells.get("G45")!.value = 12580;
        evaluateWorkbook(book);
        expect(get("F30")).toBeCloseTo(287.3955 * 12580 / 184971, 8);

        // Lose three observations through different missing/invalid drivers.
        cell.value = null;
        sheet.cells.get("C44")!.value = 0;
        sheet.cells.get("G46")!.value = -1;
        evaluateWorkbook(book);
        expect(get("F52")).toBe(2);
        expect(get("B3")).toBe("N/M");
        if (headline.lead === "dcf") expect(shown(cover.cells.get("B12"))).toBeCloseTo(dcfValue, 5);
        else expect(shown(cover.cells.get("B12"))).toBe("N/M");
        expect(shown(dcf.cells.get(`C${DCF_ROW.perShare}`))).toBeCloseTo(dcfValue, 5);
      }
      const lbo = results.lbo[activeCase];
      if (!lbo.ok) continue;
      expect(lbo.output.entryValuation.entryEnterpriseValue / 1e6).toBeCloseTo(results.transaction.entry.entryEnterpriseValue! / 1e6, 5);
      const cells = findSheet(book, SHEET.lbo).cells;
      const check = (label: string) => {
        const key = [...cells].find(([, cell]) => cell.value === label)?.[0];
        if (!key) throw new Error(label);
        return shown(cells.get("B" + key.slice(1)));
      };
      const { grossMoic, grossIrr } = lbo.output.returns;
      const irr = check("Internal rate of return, from the cash flows");
      const multiple = check("Multiple of money, from the cash flows");
      if (grossIrr === null) expect(irr).toBe("N/M");
      else expect(irr).toBeCloseTo(grossIrr, 5);
      if (grossMoic === null) expect(multiple).toBe("N/M");
      else expect(multiple).toBeCloseTo(grossMoic, 7);
    }
  });
});
