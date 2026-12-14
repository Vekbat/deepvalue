import { describe, expect, it } from "vitest";
import type { CompanyFinancials } from "@/data/model";
import type { CompanyFactsJson } from "@/data/mapping/build";
import { retainCashEvidence } from "@/data/mapping/cashEvidence";
import { applyReviewedCover } from "@/data/mapping/coverShares";
import { cashBridge } from "@/terminal/cashBridge";

const accn = "0001571996-26-000008", filed = "2026-03-16";
const start = "2025-02-01", end = "2026-01-30";
const net = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect";
const exchange = "EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents";
const line = (tag: string, millions: number) => ({ value: millions * 1e6,
  source: { kind: "reported", filing: 0, start, end, tag, taxonomy: "us-gaap" } });
function annual(disposal = true) {
  const cf = { date: end, period: "FY", fiscalYear: 2026,
    operatingCashFlow: line("NetCashProvidedByUsedInOperatingActivities", 11185),
    investingCashFlow: line("NetCashProvidedByUsedInInvestingActivities", -2055),
    financingCashFlow: line("NetCashProvidedByUsedInFinancingActivities", -1464), netChangeInCash: null };
  const c = { identity: { ticker: "DELL", cik: "0001571996" }, currency: "USD",
    filings: [{ accession: accn, form: "10-K", filed }], warnings: [], annual: { cashFlowStatements: [cf] } } as unknown as CompanyFinancials;
  const fact = (val: number) => ({ units: { USD: [{ val, accn, filed, start, end, form: "10-K" }] } });
  const total = net + (disposal ? "DisposalGroupIncludingDiscontinuedOperations" : "");
  const fx = exchange + (disposal ? "IncludingDisposalGroupAndDiscontinuedOperations" : "");
  const facts: CompanyFactsJson = { facts: { "us-gaap": { [total]: fact(7887e6), [fx]: fact(221e6) } } };
  return { c, facts, fx, total };
}

describe("annual currency effects from the same 10-K", () => {
  it("reconciles Dell's inclusive cash total and keeps the reported FX separate", () => {
    const { c, facts, total } = annual();
    expect(cashBridge(c)).toBeNull();
    retainCashEvidence(c, facts);
    expect(c.annual.cashFlowStatements[0].netChangeInCash?.source).toMatchObject({ tag: total, filing: 0 });
    expect(cashBridge(c)).toMatchObject({ total: 7666, net: 7887, residual: 0, ref: { exchange: 221, accession: accn } });
    c.annual.cashFlowStatements[0].investingCashFlow!.value += 3e6;
    expect(cashBridge(c)?.residual).toBe(-3);
  });

  it("preserves the sign of an explicitly reported currency loss", () => {
    const { c, facts, fx, total } = annual(false);
    facts.facts["us-gaap"][fx].units!.USD[0].val = -4.3e6;
    facts.facts["us-gaap"][total].units!.USD[0].val = 7661.7e6;
    retainCashEvidence(c, facts);
    expect(cashBridge(c)?.ref?.exchange).toBe(-4.3);
    expect(cashBridge(c)?.residual).toBeCloseTo(0, 8);
  });

  it.each(["missing","wrong tag","period","filing","different basis","duplicate","wrong currency"])("rejects %s", reason => {
    const { c, facts, fx } = annual();
    const rows = facts.facts["us-gaap"][fx].units!.USD;
    if (reason === "missing") rows.pop();
    if (reason === "wrong tag") facts.facts["us-gaap"] = { [exchange]: { units: { USD: rows } } };
    if (reason === "period") rows[0].start = "2025-02-02";
    if (reason === "filing") rows[0].accn = "0001571996-26-000009";
    if (reason === "different basis") c.annual.cashFlowStatements[0].operatingCashFlow!.source = { kind: "derived", formula: "Mixed activities" };
    if (reason === "duplicate") rows.push(rows[0]);
    if (reason === "wrong currency") c.currency = "CAD";
    retainCashEvidence(c, facts);
    expect(cashBridge(c)).toBeNull();
  });

  it("uses the precise Dec 1 share cover only after acceptance and preserves period-end shares", () => {
    const b = { date: "2026-10-30", sharesOutstanding: { value: 631e6, source: { kind: "reported",
      filing: 0, tag: "CommonStockSharesOutstanding", end: "2026-10-30" } } };
    const company = { identity: { ticker: "DELL", cik: "0001571996" }, currency: "USD",
      filings: [{ accession: "0001571996-26-000054", form: "10-Q", filed: "2026-12-08" }],
      ltm: { balanceSheet: b } } as unknown as CompanyFinancials;
    applyReviewedCover(company, "2026-12-08");
    expect(company.ltm.balanceSheet).toBe(b);
    applyReviewedCover(company, "2026-12-11");
    expect(company.ltm.balanceSheet!.sharesOutstanding).toMatchObject({ value: 623532152, source: { end: "2026-12-01" } });
    expect(b.sharesOutstanding.value).toBe(631e6);
  });
});
