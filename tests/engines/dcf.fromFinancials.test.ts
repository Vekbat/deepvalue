import { describe, expect, it } from "vitest";
import { calculateDCF, generateDefaultAssumptions } from "@/engines/dcf";
import { toDcfHistoricals } from "@/engines/dcf/fromFinancials";
import {
  calculateLBO,
  generateDefaultExit,
  generateDefaultOperating,
  generateDefaultTransaction,
} from "@/engines/lbo";
import {
  balanceSheet,
  cashFlowStatement,
  emptyStatementSet,
  incomeStatement,
  type BalanceSheet,
  type HistoricalFinancials,
} from "@/engines/shared/financials";
import { hospitalOperatorHistoricals } from "../fixtures/lbo";

const M = 1_000_000;

const fy = (fiscalYear: number) =>
  ({ date: `${fiscalYear}-12-31`, period: "FY", fiscalYear }) as const;

/** A two-year company with every line the adapter reads, in dollars. */
const company: HistoricalFinancials = {
  symbol: "TEST",
  currency: "USD",
  annual: {
    incomeStatements: [
      incomeStatement({
        ...fy(2024),
        revenue: 1000 * M,
        costOfRevenue: 600 * M,
        grossProfit: 400 * M,
        sellingGeneralAndAdministrativeExpenses: 150 * M,
        researchAndDevelopmentExpenses: 50 * M,
        operatingIncome: 200 * M,
        ebitda: 240 * M,
        incomeBeforeTax: 180 * M,
        incomeTaxExpense: 45 * M,
        netIncome: 135 * M,
        weightedAverageSharesOutDiluted: 50 * M,
      }),
      incomeStatement({
        ...fy(2025),
        revenue: 1200 * M,
        costOfRevenue: 700 * M,
        grossProfit: 500 * M,
        sellingGeneralAndAdministrativeExpenses: 170 * M,
        researchAndDevelopmentExpenses: 60 * M,
        operatingIncome: 270 * M,
        // EBITDA left out: the adapter derives it from operating income plus D&A.
        incomeBeforeTax: 250 * M,
        incomeTaxExpense: 60 * M,
        netIncome: 190 * M,
        weightedAverageSharesOutDiluted: 48 * M,
      }),
    ],
    balanceSheets: [
      balanceSheet({
        ...fy(2024),
        accountsReceivable: 120 * M,
        inventory: 80 * M,
        otherCurrentAssets: 10 * M,
        accountsPayable: 90 * M,
        deferredRevenue: 20 * M,
        otherCurrentLiabilities: 30 * M,
      }),
      balanceSheet({
        ...fy(2025),
        cashAndCashEquivalents: 100 * M,
        accountsReceivable: 150 * M,
        inventory: 90 * M,
        otherCurrentAssets: 12 * M,
        accountsPayable: 100 * M,
        deferredRevenue: 25 * M,
        otherCurrentLiabilities: 32 * M,
        totalDebt: 400 * M,
        netDebt: 300 * M,
        minorityInterest: 15 * M,
        preferredStock: 5 * M,
      }),
    ],
    cashFlowStatements: [
      cashFlowStatement({
        ...fy(2024),
        depreciationAndAmortization: 40 * M,
        stockBasedCompensation: 12 * M,
        capitalExpenditure: -55 * M,
      }),
      cashFlowStatement({
        ...fy(2025),
        depreciationAndAmortization: 46 * M,
        stockBasedCompensation: 15 * M,
        capitalExpenditure: -62 * M,
      }),
    ],
  },
  quarterly: emptyStatementSet(),
  ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
};

const market = { price: 40, marketCap: 1_920 * M, enterpriseValue: 2_220 * M };

describe("toDcfHistoricals", () => {
  const { historicals, warnings } = toDcfHistoricals(company, market);

  it("lays each line out by fiscal year, oldest first, in millions", () => {
    expect(historicals.years).toEqual([2024, 2025]);
    expect(historicals.revenue).toEqual([1000, 1200]);
    expect(historicals.cogs).toEqual([600, 700]);
    expect(historicals.grossProfit).toEqual([400, 500]);
    expect(historicals.sga).toEqual([150, 170]);
    expect(historicals.rnd).toEqual([50, 60]);
    expect(historicals.ebit).toEqual([200, 270]);
    expect(historicals.netIncome).toEqual([135, 190]);
    expect(historicals.taxExpense).toEqual([45, 60]);
    expect(historicals.ebt).toEqual([180, 250]);
  });

  it("takes D&A and SBC from the cash flow statement and capex as a positive outflow", () => {
    expect(historicals.da).toEqual([40, 46]);
    expect(historicals.sbc).toEqual([12, 15]);
    expect(historicals.capex).toEqual([55, 62]);
  });

  it("uses reported EBITDA when present and operating income plus D&A otherwise", () => {
    expect(historicals.ebitda).toEqual([240, 270 + 46]);
  });

  it("computes operating working capital, excluding cash and debt", () => {
    // 2024: 120 + 80 + 10 − 90 − 20 − 30 = 70;  2025: 150 + 90 + 12 − 100 − 25 − 32 = 95
    expect(historicals.workingCapital).toEqual([70, 95]);
    expect(historicals.deltaOperatingWorkingCapital).toEqual([0, 25]);
  });

  it("reads the equity bridge from the latest balance sheet", () => {
    expect(historicals.netDebt).toBe(300);
    expect(historicals.minorityInterest).toBe(15);
    expect(historicals.preferredEquity).toBe(5);
    expect(historicals.dilutedShares).toBe(48);
  });

  it("counts redeemable preferred and other temporary equity with preferred stock", () => {
    const sheets = company.annual.balanceSheets;
    const withTemporary: HistoricalFinancials = {
      ...company,
      annual: { ...company.annual, balanceSheets: [...sheets.slice(0, -1), { ...sheets.at(-1)!, temporaryEquity: 20 * M }] },
    };
    // 5 of preferred stock + 20 of redeemable preferred
    expect(toDcfHistoricals(withTemporary, market).historicals.preferredEquity).toBe(25);
  });

  it("carries market data through", () => {
    expect(historicals.currentPrice).toBe(40);
    expect(historicals.currentEV).toBe(2220);
  });

  it("falls back to the last fiscal year for LTM figures when no LTM statements exist", () => {
    expect(historicals.ltmRevenue).toBe(1200);
    expect(historicals.ltmEbitda).toBe(270 + 46);
    expect(historicals.ltmFcff).toBeUndefined();
    expect(warnings.some((w) => w.includes("LTM free cash flow to the firm is unavailable"))).toBe(true);
  });

  it("raises no warning about any line that was reported", () => {
    expect(warnings.filter((w) => w.includes("treated as zero"))).toEqual([]);
  });
});

describe("toDcfHistoricals with gaps in the data", () => {
  it("names a missing line and the years it is missing for, rather than hiding the zero", () => {
    const gappy: HistoricalFinancials = {
      ...company,
      annual: {
        ...company.annual,
        incomeStatements: company.annual.incomeStatements.map((s) => ({
          ...s,
          researchAndDevelopmentExpenses: null,
        })),
        // Only the latest year's cash flow statement is available.
        cashFlowStatements: company.annual.cashFlowStatements.slice(1),
      },
    };
    const { historicals, warnings } = toDcfHistoricals(gappy, market);

    expect(historicals.rnd).toEqual([0, 0]);
    expect(historicals.da).toEqual([0, 46]);
    expect(historicals.capex).toEqual([0, 62]);
    expect(warnings).toContain("R&D is not reported for FY2024, FY2025; treated as zero.");
    expect(warnings).toContain("Depreciation and amortization is not reported for FY2024; treated as zero.");
    expect(warnings).toContain("Capital expenditure is not reported for FY2024; treated as zero.");
  });

  it("matches statements by fiscal year, not by position", () => {
    const reordered: HistoricalFinancials = {
      ...company,
      annual: {
        ...company.annual,
        balanceSheets: [...company.annual.balanceSheets].reverse(),
      },
    };
    expect(toDcfHistoricals(reordered, market).historicals.workingCapital).toEqual([70, 95]);
  });

  it("derives net debt from total debt and cash when net debt is not given", () => {
    const sheets = company.annual.balanceSheets;
    const withoutNetDebt: BalanceSheet = { ...sheets[1]!, netDebt: null };
    const result = toDcfHistoricals(
      { ...company, annual: { ...company.annual, balanceSheets: [sheets[0]!, withoutNetDebt] } },
      market,
    );
    expect(result.historicals.netDebt).toBe(300);
  });

  it("estimates the share count from market capitalisation when none is reported, and says so", () => {
    const noShares: HistoricalFinancials = {
      ...company,
      annual: {
        ...company.annual,
        incomeStatements: company.annual.incomeStatements.map((s) => ({
          ...s,
          weightedAverageSharesOutDiluted: null,
        })),
      },
    };
    const { historicals, warnings } = toDcfHistoricals(noShares, market);
    expect(historicals.dilutedShares).toBe(48); // 1,920m ÷ 40
    expect(warnings.some((w) => w.includes("estimated from market capitalisation"))).toBe(true);
  });

  it("omits enterprise value when the price source has none", () => {
    const { historicals } = toDcfHistoricals(company, { price: 40 });
    expect(historicals.currentEV).toBeUndefined();
  });
});

describe("toDcfHistoricals with LTM and quarterly statements", () => {
  const quarter = (
    period: "Q1" | "Q2" | "Q3" | "Q4",
    fiscalYear: number,
    receivables: number,
  ): BalanceSheet =>
    balanceSheet({ date: `${fiscalYear}-01-01`, period, fiscalYear, accountsReceivable: receivables * M });

  const withLtm: HistoricalFinancials = {
    ...company,
    quarterly: {
      ...emptyStatementSet(),
      // An extra, older quarter sits at the front; only the last five are used.
      balanceSheets: [
        quarter("Q4", 2024, 999),
        quarter("Q1", 2025, 100),
        quarter("Q2", 2025, 110),
        quarter("Q3", 2025, 120),
        quarter("Q4", 2025, 130),
        quarter("Q1", 2026, 140),
      ],
    },
    ltm: {
      incomeStatement: incomeStatement({
        date: "2026-03-31",
        period: "LTM",
        fiscalYear: 2026,
        revenue: 1300 * M,
        operatingIncome: 300 * M,
        incomeBeforeTax: 280 * M,
        incomeTaxExpense: 70 * M,
      }),
      balanceSheet: null,
      cashFlowStatement: cashFlowStatement({
        date: "2026-03-31",
        period: "LTM",
        fiscalYear: 2026,
        depreciationAndAmortization: 50 * M,
        capitalExpenditure: -65 * M,
      }),
    },
  };

  const { historicals, warnings } = toDcfHistoricals(withLtm, market);

  it("uses the LTM statements for the projection base", () => {
    expect(historicals.ltmRevenue).toBe(1300);
    expect(historicals.ltmEbitda).toBe(350);
  });

  it("computes LTM free cash flow to the firm over exactly four quarters", () => {
    // NOPAT 300 × (1 − 70/280) = 225;  + D&A 50 − capex 65 − ΔNWC (140 − 100 = 40) = 170
    expect(historicals.ltmFcff).toBeCloseTo(170, 9);
    expect(warnings.some((w) => w.includes("LTM free cash flow"))).toBe(false);
  });

  it("flags a working-capital change measured over fewer than four quarters", () => {
    const short: HistoricalFinancials = {
      ...withLtm,
      quarterly: {
        ...withLtm.quarterly,
        balanceSheets: withLtm.quarterly.balanceSheets.slice(-3),
      },
    };
    const result = toDcfHistoricals(short, market);
    // ΔNWC over the three quarters available: 140 − 120 = 20
    expect(result.historicals.ltmFcff).toBeCloseTo(190, 9);
    expect(result.warnings.some((w) => w.includes("Fewer than five quarterly balance sheets"))).toBe(true);
  });
});

describe("one set of financials feeds both models", () => {
  it("values the same company by DCF and by LBO without errors", () => {
    const financials = hospitalOperatorHistoricals;

    const { historicals } = toDcfHistoricals(financials, { price: 430 });
    const dcf = calculateDCF(historicals, generateDefaultAssumptions(historicals).base);
    expect(dcf.errors).toEqual([]);
    expect(dcf.projectedFinancials).toHaveLength(5);
    expect(Number.isFinite(dcf.impliedSharePrice)).toBe(true);

    const transaction = generateDefaultTransaction(financials, "public");
    const lbo = calculateLBO(
      financials,
      transaction,
      generateDefaultOperating(financials),
      generateDefaultExit(transaction.entry.entryEbitdaMultiple ?? 10),
    );
    expect(lbo.returns.grossIrr).not.toBeNull();

    // Both start from the same LTM revenue: dollars for the LBO, millions for the DCF.
    const ltmRevenue = financials.ltm.incomeStatement!.revenue!;
    expect(historicals.ltmRevenue).toBe(ltmRevenue / M);
    const lboYear1 = lbo.projectedFinancials.years[0]!;
    const growth = generateDefaultOperating(financials).revenueGrowth[0]!;
    expect(lboYear1.revenue).toBeCloseTo(ltmRevenue * (1 + growth), 0);
  });
});
