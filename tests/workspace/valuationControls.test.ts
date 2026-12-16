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
import { reconcileReviewedFilings } from "@/data/mapping/reviewedFilings";
import { shareCount } from "@/workspace/capital";
import { peerFigures } from "@/workspace/peers";
import { SAVED_MULTIPLES_PRICE_DATE, savedMultiples } from "@/data/reference/peerMultiples";
import { lastSession } from "@/data/reference/exchangeCalendar";
import { discountStress } from "@/engines/dcf/engine";
import { projectSpend } from "@/engines/shared/investment";
import { snapshot } from "@/terminal/data";
import { attribution } from "@/terminal/attributionEngine";

vi.mock("server-only", () => ({}));
// The saved model, whatever the published release withholds (src/data/universe/pending-filings.json).
async function model(ticker: string) {
  const loaded = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }), { holds: false });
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
      expect(await attribution(ticker, undefined, { holds: false })).toBeNull();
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

describe("December 11 filing and valuation controls", () => {
  it("keeps recent transaction-held peers in measured risk pools while excluding structural separations", async () => {
    for (const [ticker, peer] of [["RTX","BA"],["GE","BA"],["COO","STE"],["AKAM","GDDY"],["WMT","COST"],["TGT","COST"]]) {
      const {defaults,reference} = await model(ticker);
      expect(reference.peerBeta?.peers.map(p=>p.ticker)).toContain(peer);
      expect(reference.peerDebtWeight?.peers.map(p=>p.ticker)).toContain(peer);
      if (savedMultiples(peer)?.exclusion) expect(defaults.peers).not.toContain(peer);
    }
    for (const [ticker, peer] of [["GE","HON"],["F","APTV"],["UPS","FDX"],["APD","IFF"],["ICE","SPGI"]]) {
      const {defaults,reference} = await model(ticker);
      expect(savedMultiples(peer)?.separatedBasis).toBe(true);
      expect(reference.peerBeta?.peers.map(p=>p.ticker)).not.toContain(peer);
      expect(reference.peerDebtWeight?.peers.map(p=>p.ticker)).not.toContain(peer);
      expect(defaults.peers).not.toContain(peer);
    }
    if (SAVED_MULTIPLES_PRICE_DATE === "2026-12-11") {
      expect((await model("RTX")).results.dcf.base.impliedSharePrice).toBeCloseTo(114.445584377, 7);
      expect((await model("GE")).results.dcf.base.impliedSharePrice).toBeCloseTo(187.436547675, 7);
      expect((await model("WMT")).reference.peerBeta?.median).toBe(.52);
      expect((await model("TGT")).reference.peerBeta?.median).toBe(.448);
    }
  });

  it("withholds Costco's pre-dividend cash bridge and restores Reddit's verified funded debt", async () => {
    const s = await snapshot();
    if (s.date !== "2026-12-11") return;
    const cost = await model("COST");
    const why = basisIssue(cost.company, s.date);
    expect(why).toMatch(/November 24, 2026.*13\.314bn.*0000909832-26-000181/);
    expect(savedMultiples("COST")?.exclusion).toBe(why);
    expect(s.rows.find(r => r.ticker === "COST")).toMatchObject({value:null, method:null, enterprise:null, evEbitda:null});
    const {company,defaults,results} = await model("RDDT");
    expect(defaults.dcf.netDebt).toBe(-3033.432);
    expect(results.dataWarnings.join(" ")).not.toMatch(/net debt/i);
    const r = s.rows.find(r => r.ticker === "RDDT")!;
    const ev = r.marketCap! - 1357583000 - 1675849000;
    expect(r.enterprise).toBeCloseTo(ev, 4);
    expect(r.evEbitda).toBeCloseTo(ev/924921000, 10);
    expect(r.evSales).toBeCloseTo(ev/3088880000, 10);
    expect(r.leverage).toBeCloseTo(-1357583000/924921000, 10); // balance sheet net debt excludes securities
    const missing = structuredClone(company);
    const b = missing.ltm.balanceSheet!;
    b.totalDebt = b.netDebt = null;
    reconcileReviewedFilings(missing);
    expect(b.totalDebt).toMatchObject({value:0,source:{kind:"derived"}});
    b.totalDebt = b.netDebt = null;
    b.totalLiabilities!.value++;
    reconcileReviewedFilings(missing);
    expect(peerFigures(toHistoricalFinancials(missing),"Reddit","LTM",r.price).netDebtAndOtherClaims).toBeNull();
  }, 30000);

  it("uses Ciena's RSUs once, net of unrecognized compensation, preserving the post-buyback cover count", async () => {
    const {f,quote,company} = await model("CIEN");
    if (f.ltm.balanceSheet?.date !== "2026-10-31") return;
    const count = shareCount(f, quote!.price);
    const source = structuredClone(company);
    const b = source.ltm.balanceSheet!;
    b.unvestedShareAwards = b.unrecognizedAwardCost = null;
    reconcileReviewedFilings(source);
    expect(b.unvestedShareAwards).toMatchObject({value:4044000,source:{kind:"reported"}});
    expect(b.unrecognizedAwardCost).toMatchObject({value:358900000,source:{kind:"reported"}});
    expect(count.outstanding).toBe(141751120);
    expect(count.shares).toBeCloseTo(141751120 + Math.max(0,4044000-358900000/quote!.price),5);
    expect(shareCount(f,null).shares).toBe(146095000);
  });

  it("uses the same combined Copart payable line and excludes current HTM and AFS bills from working capital", async () => {
    const {company,defaults} = await model("CPRT");
    if (company.ltm.balanceSheet?.date !== "2026-10-31") return;
    const fy = company.annual.balanceSheets.at(-1)!;
    const q = company.ltm.balanceSheet;
    expect(fy.accountsPayable?.value).toBe(634675000);
    expect(q.accountsPayable?.value).toBe(1055546000);
    for (const b of [fy,q]) expect(b.accountsPayable?.source).toMatchObject({tag:"AccountsPayableAndAccruedLiabilitiesCurrent"});
    expect(fy.shortTermInvestments?.value).toBe(2581901000);
    expect(q.shortTermInvestments?.value).toBe(773694000);
    expect(q.otherCurrentAssets?.value).toBe(423291000);
    const expected = ((4418184-1514111-1908047-628567)/4236823 +
      (5754628-2780531-2008539-683281+59)/4646958 + (5568194-1907901-2581901-703741+61)/4666209)/3;
    expect(defaults.shared.nwcPercent[0]).toBeCloseTo(expected,12);
  });

  it("ties Ross Q3 to the accepted XBRL and reconciles all three cash sections", async () => {
    const {company,quote} = await model("ROST");
    if (quote?.asOf !== "2026-12-11") return;
    expect(quote.price).toBe(190.33);
    expect(company.filings).toContainEqual({accession:"0000745732-26-000050",form:"10-Q",filed:"2026-12-07",accepted:"2026-12-07T21:43:33.000Z"});
    expect(company.quarterly.incomeStatements.at(-1)).toMatchObject({date:"2026-10-31",
      revenue:{value:6255954000},operatingIncome:{value:766787000}});
    const sheet = company.ltm.balanceSheet!;
    expect(sheet.cashAndCashEquivalents?.value).toBe(4179980000);
    expect(sheet.totalAssets?.value).toBe(sheet.totalLiabilities!.value+sheet.totalStockholdersEquity!.value);
    const cf = company.quarterly.cashFlowStatements.at(-1)!;
    expect(cf.netChangeInCash?.value).toBe(-107509000);
    expect(cf.netChangeInCash?.value).toBe(cf.operatingCashFlow!.value+cf.investingCashFlow!.value+cf.financingCashFlow!.value);
  });
});
