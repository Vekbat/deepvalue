import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { resolveDataSources } from "@/data/sources";
import { loadCompany } from "@/workspace/load";
import { adjustedFinancials } from "@/workspace/adjustments";
import { evaluate } from "@/workspace/model";
import { liveReview } from "@/workspace/review";
import { headlineLens } from "@/workspace/lens";
import { advisoryOnly } from "@/data/universe/checks";
import { basisIssue, affiliateReview } from "@/data/universe/eligibility";
import { betaAtClose, REGRESSION_BETAS } from "@/data/reference/betas";
import { SAVED_MULTIPLES_PRICE_DATE } from "@/data/reference/peerMultiples";
import { lastSession } from "@/data/reference/exchangeCalendar";
import { discountStress } from "@/engines/dcf/engine";
import { projectSpend } from "@/engines/shared/investment";
import { snapshot } from "@/terminal/data";
import { attribution } from "@/terminal/attributionEngine";

vi.mock("server-only", () => ({}));
async function model(ticker: string) {
  const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }));
  if (!loaded.ok || loaded.kind !== "operating") throw Error(ticker);
  const { company, quote, defaults } = loaded.data;
  const f = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
  return { ...loaded.data, f, results: evaluate(f, quote, defaults) };
}

describe("dated inputs and valuation method independence", () => {
  it("retains a lead through quote warnings, including AMZN on either side of the old threshold", async () => {
    expect(advisoryOnly([{ code: "dcfToPrice" }, { code: "evToEbitda" }])).toBe(true);
    expect(advisoryOnly([{ code: "terminalShare" }, { code: "dcfToPrice" }])).toBe(false);
    const { lens, f, results, quote, fieldNotes, company } = await model("AMZN");
    const lead = (price: number) => {
      const edited = liveReview(lens!, true, f, results, { ...quote!, price }, fieldNotes, company.warnings);
      return headlineLens(edited, { ltmEbitda: 185019e6, terminalShare: results.dcf.base.terminalValue.tvAsPctOfEV }).lead;
    };
    expect([257, 258].map(lead)).toEqual(["comps", "comps"]);
    const end = results.dcf.base.impliedSharePrice / 0.33;
    expect(lead(end - 1)).toBe(lead(end + 1));
    // APD has a wide gap alone. Its DCF remains primary even with the price warning.
    const apd = await model("APD");
    expect(apd.lens?.reviewKeepsLead).toBe(true);
    expect(headlineLens(apd.lens, { ltmEbitda: 4697.1e6, terminalShare: apd.results.dcf.base.terminalValue.tvAsPctOfEV }).lead).toBe("dcf");
  });

  it("rejects a partial week, strips incomplete months and rejects an undated close", () => {
    // Original AAPL bars from reference/betas.json at 682cdeea3, before session evidence.
    const beta = {
      raw: 0.963, unlevered: 0.951, observations: 103, end: "2026-11-30",
      monthly: { raw: 1.085, unlevered: 1.071, observations: 58, end: "2026-11" },
      debtToEquity: 0.016, taxRate: 0.189,
    };
    expect(betaAtClose(beta, "2026-12-08")).toBe(beta);
    expect(betaAtClose(beta, null)).toBeNull();
    expect(betaAtClose({ ...beta, end: "2026-12-07" }, "2026-12-08")).toBeNull();
    expect(betaAtClose({ ...beta, monthly: { ...beta.monthly!, end: "2026-12" } }, "2026-12-08")?.monthly).toBeUndefined();
  });

  it("uses only completed weekly and monthly bars at the saved market close", () => {
    const close = SAVED_MULTIPLES_PRICE_DATE!;
    expect(REGRESSION_BETAS.betas.AAPL).toBeDefined();
    for (const [ticker, b] of Object.entries(REGRESSION_BETAS.betas)) {
      expect(betaAtClose(b, close), ticker).toBe(b);
      // Independent of the reader: Friday or the previous open session,
      // and the final exchange day before the next month.
      const monday = new Date(b.end);
      expect(monday.getUTCDay(), ticker).toBe(1);
      const friday = new Date(+monday + 4 * 86400000).toISOString().slice(0, 10);
      const complete = (end: string, session?: string) => {
        if (session === undefined) expect(end < close, ticker).toBe(true);
        else {
          expect(session, ticker).toBe(end);
          expect(end <= close, ticker).toBe(true);
        }
      };
      complete(lastSession(friday), b.sessionEnd);
      if (b.monthly) {
        const [year, month] = b.monthly.end.split("-").map(Number);
        complete(lastSession(new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)), b.monthly.sessionEnd);
      }
    }
  });

  it("protects every affected ticker on the screen, in the peer pool and in attribution", async () => {
    const s = await snapshot();
    for (const ticker of ["APTV", "FDX", "HON", "IFF", "SPGI"]) {
      const r = s.rows.find(row => row.ticker === ticker)!;
      expect(r).toMatchObject({ value: null, gap: null, evEbitda: null, evSales: null, ebitda: null, leverage: null });
      expect(r.valuation).toMatchObject({ dcf: null, evEbitda: null, priceEarnings: null });
      expect(await attribution(ticker)).toBeNull();
    }
    expect((await model("APD")).defaults.peers).not.toContain("IFF");
    expect(s.rows.find(row => row.ticker === "KKR")).toMatchObject({ value: null, gap: null });
  }, 30000);

  it("uses NVIDIA's public release, reconciles its cash, and keeps the strategic mark out of net debt", async () => {
    const { company, defaults, f, quote } = await model("NVDA");
    expect(basisIssue(company, quote!.asOf)).toBeUndefined();
    if (!company.filings.some(ref => ref.accession === "0001045810-26-000101")) {
      expect(f.nonMarketableSecuritiesAccession).toBe("0001045810-26-000088");
      expect(basisIssue(company, "2026-12-08")).toBeUndefined();
    } else {
      expect(f.nonMarketableSecuritiesAccession).toBe("0001045810-26-000101");
      expect(basisIssue(company, "2026-12-08")).toMatch(/after/);
      const opening = 116492 - 11486 - 49122 - 26075 + 999;
      const closing = 221994 - 29089 - 24423 - 44219 - 54361;
      expect(f.ltm.cashFlowStatement!.changeInWorkingCapital).toBe((opening - closing) * 1e6);
      expect(f.quarterly.cashFlowStatements.slice(-4).reduce((sum, q) => sum + q.changeInWorkingCapital!, 0)).toBe((opening - closing) * 1e6);
    }
    expect(basisIssue(company, "2026-11-16")).toMatch(/after/);
    expect(basisIssue(company, "2027-07-01")).toMatch(/two quarters/);
    const s = f.ltm.balanceSheet!, c = f.ltm.cashFlowStatement!;
    expect(company.source.latestFiledPeriod).toBe("2026-10-25");
    expect(f.ltm.incomeStatement!.revenue).toBe((215938 + 293681 - 147811) * 1e6);
    expect(s.totalAssets).toBe(s.totalLiabilities! + s.totalStockholdersEquity!);
    expect(c.netChangeInCash).toBe(c.operatingCashFlow! + c.investingCashFlow! + c.financingCashFlow!);
    expect(defaults.dcf.netDebt).toBe(32371 - 29089 - 24423 - 44219);
    expect(defaults.dcf.strategicInvestments).toBe(65528);
    expect(defaults.dcf.otherAdjustments).toBe(0);
    const adm = await model("ADM");
    expect(affiliateReview(adm.company)).toContain("$6,004m");
    expect(affiliateReview(company)).toBeUndefined();
  });

  it("bridges APD's investment definition, coverage, discount rate stress and claims independently", async () => {
    const { defaults, results } = await model("APD");
    const a = results.dcfAssumptions.base, d = results.dcf.base;
    expect(a.taxRate[0]).toBe(0.18);
    expect(d.projectedFinancials[0]!.capex).toBeCloseTo(3250 - 126.8 + 1024.9, 6);
    expect(projectSpend(10000, [0,0,0], [0.1,0.1,0.1], 2, 3000)[0]).toBeCloseTo(3898.1 / 10000, 9);
    expect(defaults.dcf.creditRating?.rating).toBe("A2/A");
    expect(a.netDebt + a.minorityInterest + a.preferredEquity - a.otherAdjustments).toBeCloseTo(13841.9, 6);
    const k = d.wacc.wacc + .01, g = a.terminalGrowthRate - .005;
    const end = d.projectedFinancials.at(-1)!;
    const pv = d.projectedFinancials.reduce((v, y, i) => v + y.ufcf * (i === 0 ? 1 - a.stubFraction! : 1) / (1 + k) ** y.discountPeriod, 0);
    const next = (end.nopat + end.da * a.terminalAmortizationShare!) * (1 + g)
      - end.revenue * g * (a.terminalFixedAssetPercent! + a.nwcPercent.at(-1)!);
    const ev = pv + next / (k - g) / (1 + k) ** end.discountPeriod;
    expect(discountStress(d, a, .01, -.005)).toBeCloseTo((ev - 13841.9) / 222.693409, 7);
    expect(discountStress(d, a, -.001, .20)).toBeNull();
  });
});
