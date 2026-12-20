import { describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "@/data/providers/demo";
import { resolveDataSources } from "@/data/sources";
import { toHistoricalFinancials } from "@/data/model";
import { SAVED_TICKERS } from "@/data/universe";
import { filingHold } from "@/data/universe/filingHolds";
import { buildSnapshot } from "@/terminal/data";
import { adjustedFinancials } from "@/workspace/adjustments";
import { loadCompany } from "@/workspace/load";
import { entryFigures, entryOptions, evaluate } from "@/workspace/model";
import { reconcile } from "../../scripts/refresh/reconcile";
import { dilution, models } from "../../scripts/refresh/reconcileOperating";
import { Audit, statements } from "../../scripts/refresh/reconcileStatements";

vi.mock("server-only", () => ({}));

describe("Refresh financial reconciliation", () => {
  it("reconciles every saved company and catches bad rows across kinds in a single run", async () => {
    const screen = await buildSnapshot();
    const good = await reconcile(screen);
    expect(good.issues).toEqual([]);
    expect(good.ok).toBe(true);
    expect(good.counts.companies).toBe(SAVED_TICKERS.length);
    expect(good.counts.dcf).toBe(good.counts.operating * 3);
    expect(good.companies.map(c => c.ticker)).toEqual(SAVED_TICKERS);
    for (const limit of good.limitations) {
      expect(limit.evidence).toMatch(/^[a-f0-9]{64}$/);
      expect(limit.owner && limit.period && limit.recheck && limit.fields?.length).toBeTruthy();
    }
    const bad = structuredClone(screen);
    const row = (t: string) => bad.rows.find(r => r.ticker === t)!;
    row("APD").price! += .01;
    row("GM").enterprise = -1;
    row("HCA").marketCap! /= 1e6;
    row("NVDA").valuation!.dcf! += .01;
    row("LVS").evEbitda! *= 2;
    row("JPM").priceEarnings! *= .5;
    row("HIG").value! += .10;
    row("HST").priceToFfo! -= .01;
    row("APO").value! -= .01;
    bad.rows = bad.rows.filter(r => r.ticker !== "MSFT");
    const failed = await reconcile(bad);
    expect(failed.ok).toBe(false);
    // A withheld issuer's published row must be exactly its masked model row, so any change to it fails that gate
    // first (src/data/universe/pending-filings.json may hold any of these in a given week; the Dec 18 register held APD,
    // LVS and NVDA). The audit then reads the issuer's own model row, so a changed price fails only that gate. A missing
    // row fails the company gate, held or not.
    const gate = (ticker: string, name: string) =>
      ticker + "/" + (name !== "company" && filingHold(ticker) ? "filing hold" : name);
    const price = (ticker: string) => ticker + "/" + (filingHold(ticker) ? "filing hold" : "company");
    expect(failed.issues.map(i => i.ticker + "/" + i.gate)).toEqual(expect.arrayContaining([
      price("APD"),gate("GM","enterprise"),gate("HCA","marketCap"),gate("NVDA","dcf"),gate("LVS","evEbitda"),
      gate("JPM","earnings.multiple"),gate("HIG","headline"),gate("HST","ffo.multiple"),gate("APO","headline"),
      gate("MSFT","company"),
    ]));
  }, 120_000);

  it("binds a historical cash limitation to the exact filing, period and every input even if the residual is unchanged", async () => {
    // Agilent FY25, statement of cash flows. This fixture stays independent
    // of current quotes, later annual filings and filing array offsets.
    const c = (await loadSnapshot("A")).financials;
    const period = "2025-10-31";
    c.filings.push({ accession:"0001090872-25-000087",form:"10-K",filed:"2025-12-22" });
    const line = (tag:string,value:number) => ({ value, source:{kind:"reported" as const,taxonomy:"us-gaap",
      tag,filing:c.filings.length-1,start:"2024-11-01",end:period} });
    c.annual.incomeStatements.at(-1)!.date = period;
    const cash = c.annual.cashFlowStatements.at(-1)!;
    Object.assign(cash,{ date:period,
      operatingCashFlow:line("NetCashProvidedByUsedInOperatingActivities",1559e6),
      investingCashFlow:line("NetCashProvidedByUsedInInvestingActivities",-394e6),
      financingCashFlow:line("NetCashProvidedByUsedInFinancingActivities",-715e6),
      netChangeInCash:line("CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsPeriodIncreaseDecreaseIncludingExchangeRateEffect",459e6),
    });
    function inspect() {
      const audit = new Audit("A",period);
      statements(audit,c);
      return audit;
    }
    expect(inspect().limitations).toContainEqual(expect.objectContaining({gate:"cash",actual:9e6,period}));
    cash.operatingCashFlow!.value += 10;
    cash.investingCashFlow!.value -= 10;
    expect(inspect().issues).toContainEqual(expect.objectContaining({gate:"cash",actual:9e6}));
    cash.operatingCashFlow!.value -= 10;
    cash.investingCashFlow!.value += 10;
    c.filings.at(-1)!.accession = "0001090872-25-000088";
    expect(inspect().issues).toContainEqual(expect.objectContaining({gate:"cash"}));
    cash.date = "2025-11-01";
    expect(inspect().issues).toContainEqual(expect.objectContaining({gate:"cash"}));
  });

  it("does not exempt new failures for an issuer with a known history limitation", async () => {
    const c = (await loadSnapshot("CAH")).financials;
    c.currency = "EUR";
    c.annual.balanceSheets.at(-1)!.totalAssets!.value += 1000;
    c.annual.cashFlowStatements.at(-1)!.operatingCashFlow!.source =
      { kind:"reported",taxonomy:"us-gaap",tag:"",filing:0,end:"2025-01-01" };
    const a = new Audit("CAH",c.ltm.incomeStatement!.date);
    statements(a,c);
    expect(a.issues.map(x => x.gate)).toEqual(expect.arrayContaining(["currency","traceable","annual.balance","cash"]));
  });

  it("rejects mismatched sources and uses, diluted shares and discounted enterprise value", async () => {
    const d = await loadCompany("APD",resolveDataSources({DATA_MODE:"demo"}));
    if (!d.ok || d.kind !== "operating") throw Error("Missing APD");
    const {company,quote,defaults} = d.data;
    const f = adjustedFinancials(toHistoricalFinancials(company),defaults.ebitdaAdjustments);
    const results = evaluate(f,quote,defaults);
    results.transaction.sourcesAndUses.sources[0].amount += 100;
    results.dcfAssumptions.upside.dilutedShares *= 1000;
    results.dcf.base.enterpriseValue -= .001;
    const a = new Audit("APD",company.ltm.incomeStatement!.date);
    const {ltmEbitda:ebitda,cash,otherClaims:other} = entryFigures(f,entryOptions(defaults,quote!.price));
    models(a,results,f.ltm.incomeStatement!.revenue!,dilution(company,quote!.price).shares,{defaults,ebitda,cash,other});
    expect(a.issues.map(x => x.gate)).toEqual(expect.arrayContaining(["base.lbo.funding","upside.dcf.shares","base.dcf.evUSD"]));
  });
});
