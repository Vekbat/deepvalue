import { describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { resolveDataSources } from "@/data/sources";
import { toHistoricalFinancials } from "@/data/model";
import { libraryDealsFor } from "@/data/precedents/library";
import { calculateLBOCore } from "@/engines/lbo";
import { includedInPrecedents } from "@/engines/precedents/engine";
import { buildWorkbook, SHEET } from "@/export/build";
import { writeWorkbook } from "@/export/excel";
import { findSheet, shown } from "@/export/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { dealsFromCsv, dealsToCsv } from "@/workspace/deals";
import { loadWorkspace } from "@/workspace/load";
import { defaultInputs, debtPricing, entryFigures, entryOptions, evaluate, lboInputsFor, transactionFor } from "@/workspace/model";
import { claimsAhead, peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { sponsorPriceRows } from "@/workspace/tables/lbo";

vi.mock("server-only", () => ({}));
const saved = resolveDataSources({ DATA_MODE: "demo" });

async function model(ticker: string) {
  const loaded = await loadWorkspace(ticker, saved);
  if (!loaded.ok) throw Error(loaded.failure.message);
  const { data } = loaded;
  const { defaults: inputs, company, quote } = data;
  const financials = adjustedFinancials(toHistoricalFinancials(company), inputs.ebitdaAdjustments);
  const results = evaluate(financials, quote, inputs);
  const subject = peerFigures(financials, company.identity.name, "LTM", quote?.price ?? null);
  const comps = compsFor(subject, inputs, data.peerSeed ?? {});
  const precedents = precedentsFor(subject, inputs.deals, quote?.price ?? null, inputs.investmentsAsCash);
  const workbook = () => buildWorkbook({
    ...data, inputs, results, subject, comps, precedents,
    appName: "DeepValue", generatedOn: "2026-12-12", savedData: true,
  });
  return { inputs, financials, results, workbook, quote, precedents, subject, company, reference: data.reference };
}

describe("financing and sponsor pricing", () => {
  it("reduces Newmont debt for projected cash needs through the hold", async () => {
    const { inputs, results, quote, company, reference, financials } = await model("NEM");
    if (!quote) throw Error("Missing NEM quote");
    // December 8 close and December 7 Treasury yield, demo/NEM.json and
    // reference/yields.json at e8c52acd. Replay through the original sizing path.
    const prior = defaultInputs(toHistoricalFinancials(company),
      { ...quote, asOf: "2026-12-08", price: 111.36 }, { ...reference, riskFreeRate: 0.0501 },
      { operating: { commodity: true } });
    expect(prior.inputs.deal.sizingNote).toContain("5.75× to 3.50×");
    // NEM 10-Q 0001164727-26-000043. At 5–6 turns, the B term loan and notes
    // carry 350 and 450 bp spreads over the modeled short rate, respectively.
    const shortRate = reference.riskFreeRate - 0.005;
    const start = [6, 5.75, 5.5, 5.25].find(turns => {
      const loan = Math.round(turns * 2 / 3 * 4) / 4;
      const interest = loan * (shortRate + 0.035) + (turns - loan) * (shortRate + 0.045);
      return interest * 2 <= 1 && interest * 1.5 <= 1 - 3024 / 17651;
    });
    expect(start).toBeDefined();
    const funded = inputs.deal.tranches.reduce((sum, tranche) => sum + tranche.multipleOfEbitda, 0);
    expect(inputs.deal.sizingNote).toContain(start!.toFixed(2) + "× to " + funded.toFixed(2) + "×");
    expect(funded).toBeLessThan(start!);
    // A further quarter turn must actually breach a test through exit.
    const next = funded + 0.25;
    const loan = Math.round(next * 2 / 3 * 4) / 4;
    const pricing = debtPricing(next);
    const tranches = inputs.deal.tranches.map(t => {
      if (t.type === "TLB") return { ...t, multipleOfEbitda: loan, spread: pricing.termLoanSpread };
      if (t.type === "seniorUnsecured") return { ...t, multipleOfEbitda: next - loan,
        fixedRate: Math.round((shortRate + pricing.notesSpread) * 10000) / 10000 };
      return t;
    });
    const tx = transactionFor({ ...inputs.deal, tranches }, financials, inputs.investmentsAsCash, entryOptions(inputs, quote.price).otherClaims);
    const { operating, exit } = lboInputsFor(inputs, "base");
    const larger = calculateLBOCore(financials, tx, operating, exit);
    expect(larger.cashFlowWaterfall.years.slice(0, exit.exitYear).some(y =>
      y.endingCashBalance + 1 < inputs.deal.minimumCash || y.liquidityShortfall > 1 ||
      y.ebitda < 2 * y.lessCashInterest || y.ebitda - y.lessCapex < 1.5 * y.lessCashInterest)).toBe(true);
    expect(results.transaction.sourcesAndUses.sources.reduce((sum, row) => sum + row.amount, 0))
      .toBeCloseTo(results.transaction.sourcesAndUses.totalUses, 2);
    const run = results.lbo.base;
    if (!run.ok) throw Error(run.error);
    for (const year of run.output.cashFlowWaterfall.years.slice(0, inputs.deal.exitYear)) {
      expect(year.endingCashBalance + 1).toBeGreaterThanOrEqual(inputs.deal.minimumCash);
      expect(year.liquidityShortfall).toBeLessThanOrEqual(1);
      expect(year.ebitda).toBeGreaterThanOrEqual(2 * year.lessCashInterest);
      expect(year.ebitda - year.lessCapex).toBeGreaterThanOrEqual(1.5 * year.lessCashInterest);
    }
  });
  it.each(["CF", "DVA", "HCA"])("%s funds assumed distributions before voluntary repayments", async ticker => {
    const { inputs, financials, results } = await model(ticker);
    const { operating, exit } = lboInputsFor(inputs, "base");
    const payout = operating.claimsPayout!;
    expect(payout).toBeGreaterThan(0);
    if (ticker === "CF") expect(payout).toBe(305e6);
    const base = results.lbo.base;
    if (!base.ok) throw Error(base.error);
    const out = base.output;
    const none = calculateLBOCore(financials, results.transaction, { ...operating, claimsPayout: 0 }, exit);
    for (const y of out.cashFlowWaterfall.years) {
      expect(y.lessClaimsPayout).toBe(payout);
      const cash = y.ebitda - y.lessCapex - y.lessChangeInNwc - y.lessCashInterest - y.lessCashTaxes - y.lessMandatoryAmortization - payout;
      expect(Math.abs(y.preSweepCashFlow - cash)).toBeLessThan(0.01); // absolute USD
    }
    expect(out.returns.sponsorExitEquity).toBeLessThan(none.returns.sponsorExitEquity);
    expect(out.returns.grossIrr).toBeLessThan(none.returns.grossIrr!);
    const flows = out.returns.cashFlows;
    expect(flows.slice(1, -1).every(v => v === 0)).toBe(true);
    const irr = (flows.at(-1)! / -flows[0]!) ** (1 / exit.exitYear) - 1;
    expect(Math.abs(irr - out.returns.grossIrr!)).toBeLessThan(0.00005); // half a basis point
  });

  it.each(["APA", "APTV", "SMCI", "LULU"])("%s reprices the smaller debt package and keeps a positive sponsor check", async ticker => {
    const { inputs, results, quote, financials } = await model(ticker);
    const tx = results.transaction;
    const debt = tx.debtTranches.reduce((sum, t) => sum + t.initialBalance, 0);
    expect(tx.equityContribution).toBeGreaterThanOrEqual(0.1 * debt);
    expect(tx.sourcesAndUses.sources.reduce((sum, s) => sum + s.amount, 0)).toBeCloseTo(tx.sourcesAndUses.totalUses, 2);
    const terms = inputs.deal.tranches;
    const pricing = debtPricing(terms.reduce((sum, t) => sum + t.multipleOfEbitda, 0));
    expect(terms.find(t => t.type === "TLB")!.spread).toBe(pricing.termLoanSpread);
    // Preserve edits. Refuse an impossible package instead of rewriting the analyst's debt.
    const tranches = terms.map(t => t.type === "TLB" ? { ...t, multipleOfEbitda: 100 } : t);
    const bad = evaluate(financials, quote, { ...inputs, deal: { ...inputs.deal, tranches } });
    expect(bad.lbo.base).toMatchObject({ ok: false, error: expect.stringContaining("no positive sponsor") });
  });

  it("keeps a solved 20% price separate from an unreachable 25% price on screen and in Excel", async () => {
    const { inputs, financials, results, workbook } = await model("AWK");
    const price = results.sponsorPrice.base;
    expect(price.atDemandingReturn).toBeNull();
    expect(price.demandingReason).toContain("25%");
    expect(price.atMinimumReturn).toBeGreaterThan(0);
    const e = entryFigures(financials, entryOptions(inputs, inputs.deal.sharePrice));
    const ev = price.atMinimumReturn! * e.dilutedShares + e.netDebt + e.otherClaims;
    const tx = transactionFor({ ...inputs.deal, entryMode: "multiple", entryMultiple: ev / e.ltmEbitda }, financials, inputs.investmentsAsCash, e.otherClaims);
    const { operating, exit } = lboInputsFor(inputs, "base");
    const flows = calculateLBOCore(financials, tx, operating, exit).returns.cashFlows;
    const npv = (rate: number) => flows.reduce((sum, amount, i) => sum + amount / (1 + rate) ** i, 0);
    // The price search stops within 0.05% of enterprise value. Allow 10 bp on the resulting equity return.
    expect(npv(0.199)).toBeGreaterThan(0);
    expect(npv(0.201)).toBeLessThan(0);
    expect(sponsorPriceRows(results).find(r => r.key === "payAtDemanding")!.cells![1]!.source).toMatchObject({ kind: "missing", reason: price.demandingReason });
    const book = workbook();
    const lbo = findSheet(book, SHEET.lbo);
    expect(shown(lbo.cells.get("C18"))).toBeCloseTo(price.atMinimumReturn!, 8);
    expect(shown(lbo.cells.get("C19"))).toBe("—");
    expect(shown(findSheet(book, SHEET.cover).cells.get("C7"))).toBe("—");
    expect([...lbo.cells.values()].some(c => c.value === price.demandingReason)).toBe(true);
  });
});

describe("completed transaction evidence", () => {
  it("retains Rogers as a reviewable APD announcement but excludes it from every applied statistic and the workbook", async () => {
    const { inputs, precedents, subject, workbook, quote } = await model("APD");
    expect(precedents.deals).toHaveLength(7);
    expect(precedents.deals.filter(includedInPrecedents)).toHaveLength(6);
    const rogers = precedents.deals.find(d => d.id === "lib-0000084748-2021-11-02")!;
    expect(rogers.outcome).toMatchObject({ status: "Terminated", date: "2022-11-01", source: expect.stringContaining("rog-20221101.htm") });
    expect(precedents.statistics.evEbitda?.count).toBe(5);
    expect(precedents.statistics.premium?.count).toBe(3);
    const closedMedian = 14.989717223650386;
    const expected = ((subject.ebitda! + subject.stockCompensation!) * closedMedian - claimsAhead(subject, inputs.investmentsAsCash)!) / subject.dilutedShares!;
    expect(precedents.implied.find(m => m.method === "evEbitda")?.mid).toBeCloseTo(expected, 8);
    expect(precedents.implied.find(m => m.method === "premium")?.mid).toBeCloseTo(quote!.price * 1.251, 8);
    expect(precedents.notes.join(" ")).toContain("15.15× (n=6) and offer premium 29.05% (n=4)");
    const book = workbook();
    const file = new ExcelJS.Workbook();
    await file.xlsx.load(await writeWorkbook(book));
    const sheet = file.getWorksheet(SHEET.precedents)!;
    const values: unknown[] = [];
    sheet.eachRow(row => row.eachCell(cell => values.push(cell.value)));
    expect(values).toEqual(expect.arrayContaining(["Terminated", "2022-11-01", rogers.outcome!.source, "EV / EBITDA · 5 observations", "Offer premium · 3 observations"]));
    expect(values.some(v => typeof v === "number" && Math.abs(v - expected) < 1e-8)).toBe(true);
    expect(values).not.toContain(15.145444852819685);
  });

  it("re-resolves saved outcomes and ignores CSV status overrides or repeated library IDs", async () => {
    const { subject } = await model("APD");
    const library = libraryDealsFor("2810").deals;
    const rogers = library.find(d => d.outcome?.status === "Terminated")!;
    const csv = dealsToCsv([...library, rogers]).replaceAll("Terminated", "Completed");
    const imported = dealsFromCsv(csv, i => "import-" + i);
    expect(imported.rejected).toHaveLength(1);
    expect(imported.deals.filter(includedInPrecedents)).toHaveLength(6);
    const unknown = { ...rogers, id: "lib-missing", outcome: undefined };
    const pasted = precedentsFor(subject, [{ ...rogers, id: "read-1234", outcome: undefined }], 310.55);
    expect(pasted.deals[0]!.outcome?.status).toBe("Terminated");
    expect(pasted.statistics.evEbitda).toBeNull();
    const legacy = [...library.map(d => ({ ...d, outcome: undefined })), unknown];
    expect(precedentsFor(subject, legacy, 310.55).statistics.premium?.median).toBeCloseTo(0.251, 9);
    const external = dealsFromCsv("target,enterprise_value_musd,status\nABC,200,Pending\nDEF,300,Completed\n", i => "outside-" + i);
    expect(external.deals.filter(includedInPrecedents)).toHaveLength(0);
  });
});
