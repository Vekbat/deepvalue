import { describe, expect, it } from "vitest";
import { balanceSheet, cashFlowStatement, incomeStatement, type HistoricalFinancials } from "@/engines/shared/financials";
import { libraryDealsFor, libraryDealsIn, PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { industryFamilyForSic, industryGroupForSic, sectorForSic } from "@/data/precedents/sectors";
import {
  EQUITY_RISK_PREMIUM,
  equityRiskPremiumFor,
  industryBetaForSic,
  industryEvToEbitda,
  industryTables,
  regionForCurrency,
} from "@/data/reference";
import { adjustedFinancials, adjustmentTotal, defaultEbitdaAdjustments, NO_ADJUSTMENTS } from "@/workspace/adjustments";
import { shareCount } from "@/workspace/capital";
import { debtCapacity, LEVERAGE_CAP } from "@/workspace/model";

const M = 1e6;
const header = { date: "2025-12-31", period: "FY" as const, fiscalYear: 2025 };
const ltmHeader = { date: "2026-09-30", period: "LTM" as const, fiscalYear: 2026 };

function company(lines: {
  income?: Parameters<typeof incomeStatement>[0] extends infer T ? Partial<T> : never;
  balance?: Parameters<typeof balanceSheet>[0] extends infer T ? Partial<T> : never;
}): HistoricalFinancials {
  const income = incomeStatement({ ...ltmHeader, revenue: 1000 * M, ebitda: 200 * M, operatingIncome: 150 * M, depreciationAndAmortization: 50 * M, interestExpense: 20 * M, weightedAverageSharesOutDiluted: 100 * M, ...lines.income });
  const sheet = balanceSheet({ ...ltmHeader, sharesOutstanding: 98 * M, ...lines.balance });
  return {
    symbol: "TEST",
    currency: "USD",
    annual: {
      incomeStatements: [incomeStatement({ ...header, revenue: 950 * M, ebitda: 190 * M, operatingIncome: 140 * M, restructuringCharges: 10 * M })],
      balanceSheets: [balanceSheet({ ...header })],
      cashFlowStatements: [cashFlowStatement({ ...header })],
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: { incomeStatement: income, balanceSheet: sheet, cashFlowStatement: cashFlowStatement({ ...ltmHeader, depreciationAndAmortization: 50 * M }) },
  };
}

describe("share count", () => {
  it("adds share awards and in-the-money options by the treasury method", () => {
    const count = shareCount(company({ balance: { unvestedShareAwards: 2 * M, optionsOutstanding: 4 * M, optionsExercisePrice: 30 } }), 60);
    expect(count.method).toBe("treasury");
    // 98 outstanding + 2 awards + 4 × (1 − 30/60) = 102.
    expect(count.shares).toBeCloseTo(102 * M, -2);
    expect(count.optionShares).toBeCloseTo(2 * M, -2);
  });

  it("leaves out options that are under water, and all options without a price", () => {
    const financials = company({ balance: { optionsOutstanding: 4 * M, optionsExercisePrice: 80 } });
    expect(shareCount(financials, 60).shares).toBe(98 * M);
    expect(shareCount(financials, null).shares).toBe(98 * M);
  });

  it("falls back to the weighted diluted count when the stated count does not match it", () => {
    const count = shareCount(company({ balance: { sharesOutstanding: 30 * M } }), 60);
    expect(count.method).toBe("weighted");
    expect(count.shares).toBe(100 * M);
  });
});

describe("EBITDA adjustments", () => {
  it("starts from the one-off items the company filed for the last twelve months", () => {
    const financials = company({ income: { restructuringCharges: 12 * M, impairmentCharges: 8 * M, gainOnDisposal: 5 * M } });
    const adjustments = defaultEbitdaAdjustments(financials);
    expect(adjustments).toMatchObject({ apply: true, restructuring: 12, impairment: 8, disposalGains: 5, leaseCosts: 0 });
    expect(adjustmentTotal(adjustments)).toBe(15);
    const adjusted = adjustedFinancials(financials, adjustments);
    expect(adjusted.ltm.incomeStatement!.ebitda).toBe(215 * M);
    expect(adjusted.ltm.incomeStatement!.operatingIncome).toBe(165 * M);
    // Each year uses its own filed one-offs.
    expect(adjusted.annual.incomeStatements[0]!.ebitda).toBe(200 * M);
  });

  it("takes a fiscal year's own impairment out though the last twelve months have no one-offs (Take-Two, Viatris)", () => {
    const financials = company({});
    financials.annual.incomeStatements[0] = { ...financials.annual.incomeStatements[0]!, restructuringCharges: null, impairmentCharges: 300 * M, ebitda: -110 * M };
    const adjustments = defaultEbitdaAdjustments(financials);
    expect(adjustmentTotal(adjustments)).toBe(0);
    const adjusted = adjustedFinancials(financials, adjustments);
    expect(adjusted.annual.incomeStatements[0]!.ebitda).toBe(190 * M);
    expect(adjusted.ltm.incomeStatement!.ebitda).toBe(200 * M);
  });

  it("returns the very same statements when nothing is adjusted", () => {
    const financials = company({});
    expect(adjustedFinancials(financials, NO_ADJUSTMENTS)).toBe(financials);
    expect(adjustedFinancials(financials, { ...defaultEbitdaAdjustments(financials), apply: false })).toBe(financials);
    const nothingFiled = company({});
    nothingFiled.annual.incomeStatements[0] = { ...nothingFiled.annual.incomeStatements[0]!, restructuringCharges: null };
    expect(adjustedFinancials(nothingFiled, defaultEbitdaAdjustments(nothingFiled))).toBe(nothingFiled);
  });

  it("puts IFRS 16 rent back into EBITDA, moving it out of depreciation and interest", () => {
    const financials = company({ income: { rightOfUseDepreciation: 30 * M, leaseInterest: 10 * M } });
    const adjustments = defaultEbitdaAdjustments(financials);
    expect(adjustments.leaseCosts).toBe(40);
    const income = adjustedFinancials(financials, adjustments).ltm.incomeStatement!;
    expect(income.ebitda).toBe(160 * M);
    expect(income.operatingIncome).toBe(140 * M);
    expect(income.depreciationAndAmortization).toBe(20 * M);
    expect(income.interestExpense).toBe(10 * M);
  });
});

describe("debt sizing", () => {
  it("chooses the highest feasible rounded package across a spread breakpoint", () => {
    const sized = debtCapacity({ ltmEbitda: 22102, ltmCapex: 8698 }, 0.0451);
    expect(sized).toMatchObject({ termLoan: 3.25, notes: 1.75 });
    expect(13404 / (22102 * (3.25 * 0.0751 + 1.75 * 0.0801))).toBeGreaterThan(1.5);
    expect(13404 / (22102 * (3.5 * 0.0801 + 1.75 * 0.0901))).toBeLessThan(1.5);
  });

  it("lends nothing against EBITDA that is not positive", () => {
    expect(debtCapacity({ ltmEbitda: 0, ltmCapex: 10 }, 0.04)).toMatchObject({ termLoan: 0, notes: 0 });
  });

  it("never lends past the leverage cap, and splits two thirds term loan, one third notes", () => {
    const sized = debtCapacity({ ltmEbitda: 100, ltmCapex: 0 }, 0.0);
    expect(sized.termLoan + sized.notes).toBeLessThanOrEqual(LEVERAGE_CAP);
    expect(sized.termLoan).toBeCloseTo(((sized.termLoan + sized.notes) * 2) / 3, 0);
  });

  it("lends less to a company whose capital spending eats its EBITDA", () => {
    const light = debtCapacity({ ltmEbitda: 100, ltmCapex: 10 }, 0.045);
    const heavy = debtCapacity({ ltmEbitda: 100, ltmCapex: 70 }, 0.045);
    expect(heavy.termLoan + heavy.notes).toBeLessThan(light.termLoan + light.notes);
    expect(heavy.note).toContain("capital spending");
  });
});

describe("regional reference data", () => {
  it("picks Damodaran's tables by reporting currency", () => {
    expect(regionForCurrency("USD")).toBe("us");
    expect(regionForCurrency("GBP")).toBe("europe");
    expect(regionForCurrency("EUR")).toBe("europe");
    expect(regionForCurrency("JPY")).toBe("japan");
    expect(regionForCurrency("CAD")).toBe("rest");
    expect(regionForCurrency("INR")).toBe("global");
    for (const region of ["europe", "japan", "rest", "global"] as const) {
      const tables = industryTables(region);
      expect(tables.betas.industries.length, region).toBeGreaterThan(90);
      expect(tables.betas.source).toContain("Damodaran");
      expect(tables.betas.url).toMatch(/^https:\/\/pages\.stern\.nyu\.edu\//);
    }
  });

  it("takes a European company's beta and multiple from the European table", () => {
    const us = industryBetaForSic("5411");
    const europe = industryBetaForSic("5411", "europe");
    expect(europe.beta.industry).toBe(us.beta.industry);
    expect(europe.beta.firms).not.toBe(us.beta.firms);
    expect(industryEvToEbitda(europe.beta.industry, "europe").value).toBeGreaterThan(0);
  });

  it("adds the country risk premium to the mature-market premium outside the US", () => {
    expect(equityRiskPremiumFor("USD").value).toBe(EQUITY_RISK_PREMIUM.value);
    const uk = equityRiskPremiumFor("GBP");
    expect(uk.country?.country).toBe("United Kingdom");
    expect(uk.value).toBeCloseTo(EQUITY_RISK_PREMIUM.value + uk.country!.countryRiskPremium, 6);
    expect(equityRiskPremiumFor("EUR").country?.country).toBe("Germany");
    expect(equityRiskPremiumFor("JPY").value).toBeGreaterThan(EQUITY_RISK_PREMIUM.value);
  });
});

describe("precedents library", () => {
  it("holds real deals, each with its SEC press release and consistent figures", () => {
    expect(PRECEDENT_LIBRARY.deals.length).toBeGreaterThanOrEqual(30);
    for (const deal of PRECEDENT_LIBRARY.deals) {
      expect(deal.pressRelease, deal.target).toMatch(/^https:\/\/www\.sec\.gov\/Archives\/edgar\/data\//);
      expect(deal.enterpriseValue, deal.target).toBeCloseTo(deal.equityValue + deal.netDebtAndOtherClaims, -1);
      expect(deal.equityValue, deal.target).toBeCloseTo(deal.offerPrice * deal.dilutedShares, -1);
      expect(deal.revenue, deal.target).toBeGreaterThan(0);
      expect(deal.announced, deal.target).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("offers the deals in the company's sector and leaves the company itself out", () => {
    const software = libraryDealsFor("7372");
    expect(software.sector).toBe("Software and technology");
    expect(software.group).toBe("Software");
    expect(software.deals.length).toBeGreaterThan(5);
    const one = PRECEDENT_LIBRARY.deals.find((deal) => deal.sector === "Software and technology")!;
    expect(libraryDealsFor("7372", one.cik).deals.some((deal) => deal.id === one.id)).toBe(false);
    expect(libraryDealsIn("all").length).toBe(PRECEDENT_LIBRARY.deals.length);
    expect(software.deals.every((deal) => !deal.sample && deal.source?.includes("sec.gov"))).toBe(true);
  });

  it("offers a hospital operator healthcare services deals, not device makers or drug companies", () => {
    const hospitals = libraryDealsFor("8062");
    // Hospital deals when there are enough of them, else healthcare services more widely.
    expect(["Hospitals", "Healthcare services"]).toContain(hospitals.group);
    expect(hospitals.narrowed).toBe(true);
    const byId = new Map(PRECEDENT_LIBRARY.deals.map((deal) => [deal.id, deal]));
    expect(hospitals.deals.every((deal) => industryFamilyForSic(byId.get(deal.id)!.sic) === "Healthcare services")).toBe(true);
    expect(industryGroupForSic("3841")).toBe("Medical devices");
    expect(industryGroupForSic("2834")).toBe("Pharmaceuticals and biotech");
    expect(industryGroupForSic("2080")).toBe("Food and beverage");
  });

  it("sorts industry codes into broad sectors", () => {
    expect(sectorForSic("2834")).toBe("Healthcare");
    expect(sectorForSic("8062")).toBe("Healthcare");
    expect(sectorForSic("2080")).toBe("Consumer");
    expect(sectorForSic("3631")).toBe("Consumer");
    expect(sectorForSic("3312")).toBe("Materials and energy");
    expect(sectorForSic("4955")).toBe("Industrials and transport");
    expect(sectorForSic("4813")).toBe("Media and telecom");
    expect(sectorForSic(null)).toBe("Other");
  });
});
