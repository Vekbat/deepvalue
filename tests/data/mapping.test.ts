import { describe, expect, it } from "vitest";
import {
  buildCompanyFinancials,
  checkStatements,
  derived,
  tieMinorityShare,
  UnsupportedCompanyError,
  type CompanyFactsJson,
  type RawFact,
} from "@/data/mapping/build";
import { toHistoricalFinancials, type CompanyIdentity, type SourcedValue } from "@/data/model";

/**
 * A made-up company with a calendar fiscal year, built fact by fact in the
 * shape the SEC serves, so each mapping rule can be checked against numbers
 * worked out by hand.
 */

const identity: CompanyIdentity = {
  ticker: "TEST",
  cik: "0000000001",
  name: "Test Company",
  sic: "3571",
  sicDescription: "Electronic Computers",
  exchange: "NYSE",
  fiscalYearEnd: "1231",
};

type Facts = Record<string, RawFact[]>;

/** Filing that reports a period: the 10-K for a full year, the 10-Q for anything shorter. */
function filingFor(start: string | undefined, end: string): Pick<RawFact, "accn" | "form" | "filed" | "fy" | "fp"> {
  const year = Number(end.slice(0, 4));
  const month = end.slice(5, 7);
  const fullYear = start !== undefined ? start.endsWith("-01-01") && month === "12" : month === "12";
  if (fullYear) {
    return { accn: `0000000001-${String(year + 1).slice(2)}-000001`, form: "10-K", filed: `${year + 1}-02-15`, fy: year, fp: "FY" };
  }
  const quarter = { "03": 1, "06": 2, "09": 3 }[month] ?? 4;
  return {
    accn: `0000000001-${String(year).slice(2)}-00001${quarter}`,
    form: "10-Q",
    filed: `${year}-${String(quarter * 3 + 2).padStart(2, "0")}-01`,
    fy: year,
    fp: `Q${quarter}`,
  };
}

const period = (start: string, end: string, val: number): RawFact => ({ start, end, val, ...filingFor(start, end) });
const at = (end: string, val: number): RawFact => ({ end, val, ...filingFor(undefined, end) });

/** Full year, the three year-to-date periods and the three discrete quarters for a line. */
function yearOf(year: number, quarters: [number, number, number, number]): RawFact[] {
  const [q1, q2, q3, q4] = quarters;
  return [
    period(`${year}-01-01`, `${year}-03-31`, q1),
    period(`${year}-04-01`, `${year}-06-30`, q2),
    period(`${year}-01-01`, `${year}-06-30`, q1 + q2),
    period(`${year}-07-01`, `${year}-09-30`, q3),
    period(`${year}-01-01`, `${year}-09-30`, q1 + q2 + q3),
    period(`${year}-01-01`, `${year}-12-31`, q1 + q2 + q3 + q4),
  ];
}

/** The first three quarters of a year still in progress. */
const partialYear = (year: number, quarters: [number, number, number]): RawFact[] =>
  yearOf(year, [...quarters, 0]).slice(0, 5);

/** A cash flow line: 10-Qs report it year-to-date only, never as a discrete quarter. */
const yearToDateOnly = (rows: RawFact[]): RawFact[] =>
  rows.filter((row) => row.start!.endsWith("-01-01"));

function baseFacts(): Facts {
  return {
    Revenues: [...yearOf(2024, [200, 220, 240, 260]), ...yearOf(2025, [250, 270, 290, 310]), ...partialYear(2026, [300, 320, 340])],
    CostOfRevenue: [...yearOf(2024, [120, 130, 140, 150]), ...yearOf(2025, [150, 160, 170, 180]), ...partialYear(2026, [180, 190, 200])],
    OperatingIncomeLoss: [...yearOf(2024, [30, 34, 38, 42]), ...yearOf(2025, [40, 44, 48, 52]), ...partialYear(2026, [50, 54, 58])],
    IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest: [
      ...yearOf(2025, [36, 40, 44, 48]),
    ],
    InterestExpense: [...yearOf(2025, [4, 4, 4, 4])],
    IncomeTaxExpenseBenefit: [...yearOf(2024, [6, 7, 8, 9]), ...yearOf(2025, [9, 10, 11, 12]), ...partialYear(2026, [11, 12, 13])],
    NetIncomeLoss: [...yearOf(2024, [20, 23, 26, 29]), ...yearOf(2025, [27, 30, 33, 36]), ...partialYear(2026, [34, 37, 40])],
    DepreciationDepletionAndAmortization: yearToDateOnly([
      ...yearOf(2024, [8, 8, 8, 8]),
      ...yearOf(2025, [10, 10, 10, 10]),
      ...partialYear(2026, [12, 12, 12]),
    ]),
    NetCashProvidedByUsedInOperatingActivities: yearToDateOnly([
      ...yearOf(2024, [25, 30, 35, 40]),
      ...yearOf(2025, [35, 40, 45, 50]),
      ...partialYear(2026, [45, 50, 55]),
    ]),
    PaymentsToAcquirePropertyPlantAndEquipment: yearToDateOnly([
      ...yearOf(2025, [10, 12, 14, 16]),
      ...partialYear(2026, [15, 17, 19]),
    ]),
    NetCashProvidedByUsedInInvestingActivities: yearToDateOnly(yearOf(2025, [-10, -12, -14, -16])),
    NetCashProvidedByUsedInFinancingActivities: yearToDateOnly(yearOf(2025, [-20, -20, -20, -20])),
    CashAndCashEquivalentsPeriodIncreaseDecrease: yearToDateOnly(yearOf(2025, [5, 8, 11, 14])),
    Assets: [at("2024-12-31", 1000), at("2025-12-31", 1100), at("2026-09-30", 1180)],
    LiabilitiesAndStockholdersEquity: [at("2024-12-31", 1000), at("2025-12-31", 1100), at("2026-09-30", 1180)],
    AssetsCurrent: [at("2024-12-31", 400), at("2025-09-30", 440), at("2025-12-31", 450), at("2026-09-30", 500)],
    LiabilitiesCurrent: [at("2024-12-31", 250), at("2025-09-30", 270), at("2025-12-31", 280), at("2026-09-30", 300)],
    CashAndCashEquivalentsAtCarryingValue: [at("2024-12-31", 100), at("2025-09-30", 115), at("2025-12-31", 120), at("2026-09-30", 150)],
    AccountsReceivableNetCurrent: [at("2025-12-31", 130)],
    InventoryNet: [at("2025-12-31", 90)],
    AccountsPayableCurrent: [at("2025-12-31", 110)],
    LongTermDebtCurrent: [at("2024-12-31", 20), at("2025-09-30", 30), at("2025-12-31", 30), at("2026-09-30", 30)],
    CommercialPaper: [at("2025-12-31", 10)],
    LongTermDebtNoncurrent: [at("2025-12-31", 300)],
    StockholdersEquity: [at("2025-12-31", 500)],
    Liabilities: [at("2025-12-31", 600)],
  };
}

function build(facts: Facts, extra: Record<string, Record<string, RawFact[]>> = {}, coverShares: RawFact[] = []) {
  const gaap: CompanyFactsJson["facts"][string] = {};
  for (const [tag, rows] of Object.entries(facts)) gaap[tag] = { units: { USD: rows } };
  for (const [tag, units] of Object.entries(extra)) gaap[tag] = { units };
  const dei = { EntityCommonStockSharesOutstanding: { units: { shares: coverShares } } };
  return buildCompanyFinancials({ identity, facts: { facts: { "us-gaap": gaap, dei } }, retrievedAt: "2026-12-07T00:00:00.000Z" });
}

/** Shares outstanding as a filing's cover page states them, a few weeks after the period it reports. */
const cover = (end: string, val: number, filedAs: string): RawFact => ({ end, val, ...filingFor(undefined, filedAs) });

const value = (sourced: SourcedValue | null): number | null => sourced?.value ?? null;

describe("fiscal calendar", () => {
  const company = build(baseFacts());

  it("finds the fiscal years, oldest first, labelled as the filing labels them", () => {
    expect(company.annual.incomeStatements.map((s) => s.fiscalYear)).toEqual([2024, 2025]);
    expect(company.annual.incomeStatements.map((s) => s.date)).toEqual(["2024-12-31", "2025-12-31"]);
  });

  it("lists quarters in order, including the fourth quarter and the year in progress", () => {
    const labels = company.quarterly.incomeStatements.map((s) => `${s.period} ${s.fiscalYear}`);
    expect(labels.slice(-7)).toEqual(["Q1 2025", "Q2 2025", "Q3 2025", "Q4 2025", "Q1 2026", "Q2 2026", "Q3 2026"]);
  });

  it("matches a period whose start is a few days off, as in a 52/53-week year", () => {
    const facts = baseFacts();
    facts.Revenues = facts.Revenues!.map((row) =>
      row.start === "2025-01-01" && row.end === "2025-12-31" ? { ...row, start: "2024-12-29" } : row,
    );
    expect(value(build(facts).annual.incomeStatements[1]!.revenue)).toBe(1120);
  });
});

describe("reading reported values", () => {
  const company = build(baseFacts());
  const fy2025 = company.annual.incomeStatements[1]!;

  it("reads a full-year value and records the tag, period and filing it came from", () => {
    expect(fy2025.revenue).toEqual({
      value: 1120,
      source: { kind: "reported", taxonomy: "us-gaap", tag: "Revenues", filing: expect.any(Number), start: "2025-01-01", end: "2025-12-31" },
    });
    const source = fy2025.revenue!.source;
    const filing = source.kind === "reported" ? company.filings[source.filing] : undefined;
    expect(filing).toEqual({ accession: "0000000001-26-000001", form: "10-K", filed: "2026-02-15" });
  });

  it("falls back to the next tag when the first has no value for the period", () => {
    const facts = baseFacts();
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = facts.Revenues!.filter((row) => row.end.startsWith("2025"));
    facts.Revenues = facts.Revenues!.filter((row) => !row.end.startsWith("2025"));
    const rebuilt = build(facts);
    const revenue = rebuilt.annual.incomeStatements[1]!.revenue!;
    expect(revenue.value).toBe(1120);
    expect(revenue.source).toMatchObject({ tag: "RevenueFromContractWithCustomerExcludingAssessedTax" });
    expect(rebuilt.annual.incomeStatements[0]!.revenue!.source).toMatchObject({ tag: "Revenues" });
  });

  it("uses the most recently filed figure when a period was restated", () => {
    const facts = baseFacts();
    facts.Revenues!.push({
      start: "2024-01-01", end: "2024-12-31", val: 925, accn: "0000000001-26-000001", form: "10-K", filed: "2026-02-15", fy: 2025, fp: "FY",
    });
    const restated = build(facts).annual.incomeStatements[0]!.revenue!;
    expect(restated.value).toBe(925);
  });

  it("never reads a figure from a proxy statement, though it was filed later", () => {
    // Proxies tag net income in their pay-versus-performance table, sometimes in whole millions without scaling.
    const facts = baseFacts();
    const tenK = facts.Revenues!.find((row) => row.start === "2025-01-01" && row.end === "2025-12-31")!;
    facts.Revenues!.push({ ...tenK, val: 1, accn: "0000000001-26-000099", form: "DEF 14A", filed: "2026-04-10", fp: null, fy: null });
    facts.Revenues!.push({ ...tenK, val: 2, accn: "0000000001-26-000098", form: "PRE 14A", filed: "2026-04-01", fp: null, fy: null });
    const revenue = build(facts).annual.incomeStatements[1]!.revenue!;
    expect(revenue.value).toBe(1120);
  });

  it("shows payments as negative cash flows", () => {
    expect(value(company.annual.cashFlowStatements[1]!.capitalExpenditure)).toBe(-52);
  });

  it("takes the larger of two tags where one may hold only part of the amount", () => {
    const facts = baseFacts();
    facts.ResearchAndDevelopmentExpense = [period("2025-01-01", "2025-12-31", 2)];
    facts.ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost = [period("2025-01-01", "2025-12-31", 90)];
    expect(value(build(facts).annual.incomeStatements[1]!.researchAndDevelopmentExpenses)).toBe(90);
  });

  it("shows interest expense as a positive cost even when tagged negative", () => {
    const facts = baseFacts();
    facts.InterestExpense = [period("2025-01-01", "2025-12-31", -16)];
    const interest = build(facts).annual.incomeStatements[1]!.interestExpense!;
    expect(interest.value).toBe(16);
    expect(interest.source).toMatchObject({ note: expect.stringContaining("negative") });
  });
});

describe("quarters", () => {
  const company = build(baseFacts());
  const quarter = (label: string) => {
    const i = company.quarterly.incomeStatements.findIndex((s) => `${s.period} ${s.fiscalYear}` === label);
    return {
      income: company.quarterly.incomeStatements[i]!,
      cashFlow: company.quarterly.cashFlowStatements[i]!,
      balance: company.quarterly.balanceSheets[i]!,
    };
  };

  it("uses the reported quarter when there is one", () => {
    expect(quarter("Q2 2025").income.revenue).toMatchObject({ value: 270, source: { kind: "reported", start: "2025-04-01" } });
  });

  it("derives the fourth quarter as the full year less nine months, and says so", () => {
    const q4 = quarter("Q4 2025").income.revenue!;
    expect(q4.value).toBe(310);
    expect(q4.source).toEqual({
      kind: "derived",
      formula: "Fiscal year to 2025-12-31 less year-to-date to 2025-09-30 (Revenues)",
    });
  });

  it("derives cash flow quarters by differencing year-to-date figures", () => {
    expect(value(quarter("Q1 2025").cashFlow.operatingCashFlow)).toBe(35);
    expect(value(quarter("Q2 2025").cashFlow.operatingCashFlow)).toBe(40);
    expect(value(quarter("Q3 2025").cashFlow.operatingCashFlow)).toBe(45);
    expect(value(quarter("Q4 2025").cashFlow.operatingCashFlow)).toBe(50);
    expect(quarter("Q2 2025").cashFlow.operatingCashFlow!.source.kind).toBe("derived");
  });

  it("makes the four quarters add up to the year", () => {
    const quarters = ["Q1 2025", "Q2 2025", "Q3 2025", "Q4 2025"].map((label) => quarter(label));
    const sum = (pick: (q: ReturnType<typeof quarter>) => SourcedValue | null) =>
      quarters.reduce((acc, q) => acc + value(pick(q))!, 0);
    expect(sum((q) => q.income.revenue)).toBe(1120);
    expect(sum((q) => q.income.netIncome)).toBe(126);
    expect(sum((q) => q.cashFlow.operatingCashFlow)).toBe(170);
    expect(sum((q) => q.cashFlow.capitalExpenditure)).toBe(-52);
  });

  it("uses the year-end balance sheet for the fourth quarter", () => {
    expect(value(quarter("Q4 2025").balance.totalAssets)).toBe(1100);
  });

  it("leaves a quarter empty when it cannot be worked out", () => {
    // Interest expense is reported for 2025 only, so 2024 has nothing to derive it from.
    expect(quarter("Q4 2025").income.interestExpense!.value).toBe(4);
    const q4of2024 = company.quarterly.incomeStatements.find((s) => s.period === "Q4" && s.fiscalYear === 2024)!;
    expect(q4of2024.interestExpense).toBeNull();
    // Pre-tax income is not reported for 2024 either, but it can be rebuilt from net income and tax.
    expect(q4of2024.incomeBeforeTax).toMatchObject({ value: 38, source: { kind: "derived" } });
  });
});

describe("last twelve months", () => {
  const company = build(baseFacts());

  it("is the last full year plus this year to date less the same months a year before", () => {
    const ltm = company.ltm.incomeStatement!;
    expect(ltm.period).toBe("LTM");
    expect(ltm.date).toBe("2026-09-30");
    // 1,120 + (300 + 320 + 340) − (250 + 270 + 290) = 1,270
    expect(ltm.revenue!.value).toBe(1270);
    expect(ltm.revenue!.source).toEqual({
      kind: "derived",
      formula: "Fiscal year to 2025-12-31 plus year-to-date to 2026-09-30 less year-to-date to 2025-09-30 (Revenues)",
    });
  });

  it("equals the sum of the last four quarters", () => {
    const lastFour = company.quarterly.incomeStatements.slice(-4);
    expect(lastFour.reduce((acc, s) => acc + s.revenue!.value, 0)).toBe(1270);
    const lastFourCash = company.quarterly.cashFlowStatements.slice(-4);
    expect(lastFourCash.reduce((acc, s) => acc + s.operatingCashFlow!.value, 0)).toBe(
      company.ltm.cashFlowStatement!.operatingCashFlow!.value,
    );
  });

  it("takes the balance sheet at the latest quarter end", () => {
    expect(company.ltm.balanceSheet!.date).toBe("2026-09-30");
    expect(value(company.ltm.balanceSheet!.totalAssets)).toBe(1180);
  });

  it("is the fiscal year itself when no later quarter has been filed", () => {
    const facts = baseFacts();
    for (const tag of Object.keys(facts)) facts[tag] = facts[tag]!.filter((row) => !row.end.startsWith("2026"));
    const company = build(facts);
    expect(company.ltm.incomeStatement).toMatchObject({ period: "LTM", date: "2025-12-31", fiscalYear: 2025 });
    expect(company.ltm.incomeStatement!.revenue!.value).toBe(1120);
  });
});

describe("derived lines", () => {
  const company = build(baseFacts());
  const income = company.annual.incomeStatements[1]!;
  const balance = company.annual.balanceSheets[1]!;
  const cashFlow = company.annual.cashFlowStatements[1]!;

  it("computes gross profit and EBITDA and labels them as derived", () => {
    expect(income.grossProfit).toEqual({ value: 460, source: { kind: "derived", formula: "Revenue − cost of revenue" } });
    expect(income.ebitda).toEqual({
      value: 224,
      source: { kind: "derived", formula: "Operating income + depreciation and amortization" },
    });
  });

  it("builds debt from its parts and nets cash against it", () => {
    expect(value(balance.shortTermDebt)).toBe(40); // 10 commercial paper + 30 current portion
    expect(value(balance.longTermDebt)).toBe(300);
    expect(value(balance.totalDebt)).toBe(340);
    expect(value(balance.netDebt)).toBe(220);
  });

  it("fills the 'other' lines so the parts add up to each total", () => {
    // 450 − 120 cash − 130 receivables − 90 inventory = 110
    expect(value(balance.otherCurrentAssets)).toBe(110);
    // 280 − 110 payables − 40 short-term debt = 130
    expect(value(balance.otherCurrentLiabilities)).toBe(130);
    expect(value(balance.totalNonCurrentAssets)).toBe(650);
    expect(value(balance.totalNonCurrentLiabilities)).toBe(320);
  });

  it("measures the change in working capital from the balance sheets when no total is reported", () => {
    // Operating working capital: 2024 (400 − 100) − (250 − 20) = 70; 2025 (450 − 120) − (280 − 40) = 90.
    // It grew by 20, which used cash.
    expect(cashFlow.changeInWorkingCapital).toMatchObject({ value: -20, source: { kind: "derived" } });
  });

  it("computes free cash flow", () => {
    expect(value(cashFlow.freeCashFlow)).toBe(170 - 52);
  });

  it("derives total liabilities when the company does not report the line", () => {
    const facts = baseFacts();
    delete facts.Liabilities;
    expect(value(build(facts).annual.balanceSheets[1]!.totalLiabilities)).toBe(600);
  });
});

describe("operating income when the company does not report it", () => {
  it("uses gross profit less SG&A and R&D, and warns", () => {
    const facts = baseFacts();
    delete facts.OperatingIncomeLoss;
    facts.SellingGeneralAndAdministrativeExpense = [period("2025-01-01", "2025-12-31", 200)];
    facts.ResearchAndDevelopmentExpense = [period("2025-01-01", "2025-12-31", 60)];
    const company = build(facts);
    expect(company.annual.incomeStatements[1]!.operatingIncome).toMatchObject({ value: 200, source: { kind: "derived" } });
    expect(company.warnings).toContainEqual(
      expect.objectContaining({ code: "operating-income-derived", severity: "warning", line: "operatingIncome", period: "FY2025" }),
    );
  });

  it("gives way to pre-tax income plus interest when the cost lines leave costs out (ConocoPhillips)", () => {
    // Gross profit 460 less SG&A 100 and R&D 10 is 350, against 184 from pre-tax income plus interest: the cost lines
    // leave out costs shown on their own lines (an oil producer's production costs and depreciation), so EBITDA
    // would add depreciation to a figure it was never taken from.
    const facts = baseFacts();
    delete facts.OperatingIncomeLoss;
    facts.SellingGeneralAndAdministrativeExpense = [period("2025-01-01", "2025-12-31", 100)];
    facts.ResearchAndDevelopmentExpense = [period("2025-01-01", "2025-12-31", 10)];
    const company = build(facts);
    const income = company.annual.incomeStatements[1]!;
    expect(income.operatingIncome).toMatchObject({ value: 184, source: { kind: "derived" } });
    expect(income.operatingIncome!.source.kind === "derived" && income.operatingIncome!.source.formula).toContain("more than 15% apart");
    expect(value(income.ebitda)).toBe(184 + value(income.depreciationAndAmortization)!);
    const warning = company.warnings.find((w) => w.code === "operating-income-derived")!;
    expect(warning).toMatchObject({ severity: "warning", line: "operatingIncome", period: "FY2025" });
    expect(warning.message).toContain("more than 15% from pre-tax income plus net interest");
    // The pre-tax route is the check itself: no inconsistency is reported against it.
    expect(company.warnings.some((w) => w.code === "operating-income-inconsistent")).toBe(false);
  });

  it("keeps the cost lines when pre-tax income is far off only through other non-operating income (Johnson & Johnson)", () => {
    // Gross profit 460 less SG&A 260 and R&D 10 is 190; pre-tax income plus interest is 184 + 200 of other income
    // = 384 here, half as much again, but 184 without it. The cost lines stand, and the check says why they differ.
    const facts = baseFacts();
    delete facts.OperatingIncomeLoss;
    facts.SellingGeneralAndAdministrativeExpense = [period("2025-01-01", "2025-12-31", 260)];
    facts.ResearchAndDevelopmentExpense = [period("2025-01-01", "2025-12-31", 10)];
    facts.OtherNonoperatingIncomeExpense = [period("2025-01-01", "2025-12-31", 200)];
    facts.IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest = [period("2025-01-01", "2025-12-31", 168 + 200)];
    const company = build(facts);
    expect(company.annual.incomeStatements[1]!.operatingIncome).toMatchObject({ value: 190, source: { kind: "derived", formula: "Gross profit − SG&A − R&D" } });
    expect(company.warnings.find((w) => w.code === "operating-income-inconsistent")!.message).toContain("other non-operating income");
  });

  it("takes the annual report's figure for a year a quarterly report also tags (Comfort Systems)", () => {
    // The 2026 first-quarter 10-Q gave the first quarter of 2025 (250) the dates of the whole of 2025, filed after
    // the 10-K: the year is still the 10-K's 1,120.
    const facts = baseFacts();
    facts.Revenues = [...facts.Revenues!, { ...period("2026-01-01", "2026-03-31", 0), start: "2025-01-01", end: "2025-12-31", val: 250 }];
    const company = build(facts);
    expect(company.annual.incomeStatements[1]!.revenue).toMatchObject({ value: 1120, source: { kind: "reported" } });
  });

  it("falls back to pre-tax income plus interest, and says what that includes", () => {
    const facts = baseFacts();
    delete facts.OperatingIncomeLoss;
    const company = build(facts);
    // 168 pre-tax + 16 interest
    expect(value(company.annual.incomeStatements[1]!.operatingIncome)).toBe(184);
    expect(company.warnings.find((w) => w.code === "operating-income-derived")!.message).toContain("non-operating items");
  });
});

describe("warnings", () => {
  it("names every required line that is missing from the latest year", () => {
    const facts = baseFacts();
    delete facts.CostOfRevenue;
    const missing = build(facts)
      .warnings.filter((w) => w.code === "line-missing")
      .map((w) => w.line);
    expect(missing).toContain("costOfRevenue");
    expect(missing).toContain("stockBasedCompensation");
    expect(missing).toContain("weightedAverageSharesOutDiluted");
    expect(missing).not.toContain("revenue");
  });

  it("flags a balance sheet that does not balance", () => {
    const facts = baseFacts();
    facts.LiabilitiesAndStockholdersEquity = [at("2024-12-31", 1000), at("2025-12-31", 1150)];
    expect(build(facts).warnings).toContainEqual(
      expect.objectContaining({ code: "balance-sheet-does-not-balance", period: "FY2025" }),
    );
  });

  it("flags a cash flow statement whose sections do not sum to the change in cash", () => {
    const facts = baseFacts();
    facts.CashAndCashEquivalentsPeriodIncreaseDecrease = [period("2025-01-01", "2025-12-31", 60)];
    expect(build(facts).warnings).toContainEqual(
      expect.objectContaining({ code: "cash-flow-does-not-sum", period: "FY2025" }),
    );
  });

  it("raises neither check when the statements tie", () => {
    const codes = build(baseFacts()).warnings.map((w) => w.code);
    expect(codes).not.toContain("balance-sheet-does-not-balance");
    // 170 operating − 52 investing − 80 financing = 38, the reported change in cash.
    expect(codes).not.toContain("cash-flow-does-not-sum");
  });

  it("warns when total debt rests on short-term debt alone", () => {
    const facts = baseFacts();
    delete facts.LongTermDebtNoncurrent;
    expect(build(facts).warnings).toContainEqual(expect.objectContaining({ code: "long-term-debt-missing" }));
  });
});

describe("a business sold or spun off after the annual report", () => {
  const later = { accn: "0000000001-26-000013", form: "10-Q", filed: "2026-11-01", fy: 2026, fp: "Q3" };
  const codes = (facts: Facts): string[] => build(facts).warnings.map((w) => w.code);

  it("is flagged when the next 10-Q restates one quarter and not the year-to-date figure", () => {
    const facts = baseFacts();
    facts.Revenues!.push({ start: "2025-07-01", end: "2025-09-30", val: 145, ...later });
    const warning = build(facts).warnings.find((w) => w.code === "mixed-reporting-basis");
    expect(warning).toMatchObject({ severity: "warning", line: "revenue", period: "FY2025" });
    // Nine months is still reported as 810; the quarters now add up to 250 + 270 + 145.
    expect(warning!.message).toContain("reported as 810");
    expect(warning!.message).toContain("add up to 665");
  });

  it("is flagged when the quarters agree with each other but no longer with the year", () => {
    // The 10-Q restates the third quarter and the nine months together, at the
    // new, smaller size. The 10-K's full year is left as it was.
    const facts = baseFacts();
    facts.Revenues!.push(
      { start: "2025-07-01", end: "2025-09-30", val: 145, ...later },
      { start: "2025-01-01", end: "2025-09-30", val: 665, ...later },
    );
    const company = build(facts);
    const quarters = company.quarterly.incomeStatements.filter((s) => s.fiscalYear === 2025);
    // 250 + 270 + 145 + (1,120 − 665) = 1,120: the sum ties, but the fourth quarter is wrong.
    expect(quarters.reduce((acc, q) => acc + q.revenue!.value, 0)).toBe(1120);
    expect(quarters.at(-1)!.revenue!.value).toBe(455);
    expect(company.warnings.map((w) => w.code)).not.toContain("quarters-do-not-sum");

    const warning = company.warnings.find((w) => w.code === "mixed-reporting-basis");
    // Implied fourth quarter: 455 of 1,120 = 40.6%, against 260 of 920 = 28.3% the year before.
    expect(warning!.message).toContain("40.6% of the year, against 28.3% the year before");
  });

  it("is not raised by a small revision", () => {
    const facts = baseFacts();
    facts.Revenues!.push({ start: "2025-07-01", end: "2025-09-30", val: 291, ...later });
    expect(codes(facts)).not.toContain("mixed-reporting-basis");
  });

  it("is not raised by ordinary seasonality", () => {
    // Fourth quarter 27.7% of 2025 against 28.3% of 2024.
    expect(codes(baseFacts())).not.toContain("mixed-reporting-basis");
  });
});

describe("a business sold or spun off during the year in progress (the IB VP's sixth review, item 1)", () => {
  // The 10-Q for the third quarter of 2026 restates 2025 without the business: nine months of 810 become 540.
  const q3Filing = { accn: "0000000001-26-000013", form: "10-Q", filed: "2026-11-01", fy: 2026, fp: "Q3" };
  const spunOff = (): Facts => {
    const facts = baseFacts();
    facts.Revenues!.push(
      { start: "2025-01-01", end: "2025-09-30", val: 540, ...q3Filing },
      { start: "2025-07-01", end: "2025-09-30", val: 190, ...q3Filing },
    );
    return facts;
  };

  it("is marked when the latest 10-Q restates last year and the fiscal year it builds on is not", () => {
    const warning = build(spunOff()).warnings.find((w) => w.code === "ltm-restated-basis");
    expect(warning).toMatchObject({ severity: "warning", line: "revenue", period: "LTM" });
    expect(warning!.message).toContain("a business sold or spun off since FY2025");
    expect(warning!.message).toContain("nine months to 2025-09-30");
  });

  it("names the business where the registry knows it (Honeywell's Aerospace Technologies)", () => {
    const facts = spunOff();
    const gaap: CompanyFactsJson["facts"][string] = {};
    for (const [tag, rows] of Object.entries(facts)) gaap[tag] = { units: { USD: rows } };
    const honeywell = buildCompanyFinancials({ identity: { ...identity, ticker: "HON" }, facts: { facts: { "us-gaap": gaap } }, retrievedAt: "2026-12-07T00:00:00.000Z" });
    const warning = honeywell.warnings.find((w) => w.code === "ltm-restated-basis")!;
    expect(warning.message).toMatch(/^The last twelve months include Aerospace Technologies, spun off on June 29, 2026 \(Honeywell Aerospace\)/);
  });

  it("is marked from discontinued operations newly reported for last year's span, when no earlier filing gave it", () => {
    const facts = baseFacts();
    // The latest 10-Q repeats last year's nine months unchanged, and newly reports 30 of discontinued operations in them.
    facts.Revenues!.push({ start: "2025-01-01", end: "2025-09-30", val: 810, ...q3Filing });
    facts.IncomeLossFromDiscontinuedOperationsNetOfTax = [{ start: "2025-01-01", end: "2025-09-30", val: 30, ...q3Filing }];
    const warning = build(facts).warnings.find((w) => w.code === "ltm-restated-basis");
    expect(warning!.message).toContain("discontinued operations of");
    expect(warning!.message).toContain("where FY2025 reports none");
  });

  it("is not marked when the 10-K restated its own prior year the same way (a business separated before it)", () => {
    const facts = spunOff();
    // The 2025 10-K gave 2024 as 690 (of 920 first filed): the same two thirds the 10-Q now keeps of 2025.
    facts.Revenues!.push({ start: "2024-01-01", end: "2024-12-31", val: 613, accn: "0000000001-26-000001", form: "10-K", filed: "2026-02-15", fy: 2025, fp: "FY" });
    expect(build(facts).warnings.map((w) => w.code)).not.toContain("ltm-restated-basis");
  });

  it("is not marked on ordinary figures", () => {
    expect(build(baseFacts()).warnings.map((w) => w.code)).not.toContain("ltm-restated-basis");
  });

  it("puts a first quarter on the basis of the later 10-Q that restated the half year (Aptiv, Becton Dickinson)", () => {
    const facts = baseFacts();
    // The second-quarter 10-Q gives the half year and the quarter without the business sold in the quarter.
    const q2Filing = { accn: "0000000001-26-000012", form: "10-Q", filed: "2026-08-01", fy: 2026, fp: "Q2" };
    facts.Revenues = facts.Revenues!.filter((row) => !(row.end === "2026-06-30" || row.end === "2026-09-30"));
    facts.Revenues.push(
      { start: "2026-01-01", end: "2026-06-30", val: 410, ...q2Filing },
      { start: "2026-04-01", end: "2026-06-30", val: 210, ...q2Filing },
      period("2026-07-01", "2026-09-30", 220),
      period("2026-01-01", "2026-09-30", 630),
    );
    const q1 = build(facts).quarterly.incomeStatements.find((q) => q.date === "2026-03-31")!;
    expect(q1.revenue!.value).toBe(200);
    expect(q1.revenue!.source).toMatchObject({ kind: "derived", formula: expect.stringContaining("Six months to 2026-06-30 less the second quarter") });
    // Without the restatement the first quarter stands as filed.
    expect(build(baseFacts()).quarterly.incomeStatements.find((q) => q.date === "2026-03-31")!.revenue!.value).toBe(300);
  });
});

describe("years before the latest 10-K's restatement (the IB VP's sixth review, item 5)", () => {
  it("marks the first year the latest 10-K restated for a business sold, when earlier years stay as first filed (DuPont)", () => {
    const facts = baseFacts();
    facts.Revenues!.push(...yearOf(2023, [180, 190, 200, 210]));
    // The 2025 10-K gives 2024 as 600, first filed as 920: the business sold is out of it, and 2023 stays at 780.
    facts.Revenues!.push({ start: "2024-01-01", end: "2024-12-31", val: 600, accn: "0000000001-26-000001", form: "10-K", filed: "2026-02-15", fy: 2025, fp: "FY" });
    const warning = build(facts).warnings.find((w) => w.code === "history-restated");
    expect(warning).toMatchObject({ severity: "info", period: "FY2024" });
    expect(warning!.message).toMatch(/^FY2023 is as first filed: the FY2025 10-K restates FY2024 revenue/);
    expect(warning!.message).toContain("for a business sold or spun off");
  });

  it("is not raised when the latest 10-K gives the earlier years as first filed", () => {
    const facts = baseFacts();
    facts.Revenues!.push(...yearOf(2023, [180, 190, 200, 210]));
    expect(build(facts).warnings.map((w) => w.code)).not.toContain("history-restated");
  });
});

describe("last twelve months read across a change of tag (Cummins) and against the right total (NetApp)", () => {
  it("adds the 10-Qs' year-to-date figures under a new tag to the 10-K's year under the old, when both give last year's span alike", () => {
    const facts = baseFacts();
    const moved = facts.Revenues!.filter((row) => row.form === "10-Q");
    facts.Revenues = facts.Revenues!.filter((row) => row.form !== "10-Q" || row.end < "2026-01-01");
    // The 2026 10-Qs tag contract revenue, for 2026 and for 2025's comparatives.
    const q3Filing = { accn: "0000000001-26-000013", form: "10-Q", filed: "2026-11-01", fy: 2026, fp: "Q3" };
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = [
      ...moved.filter((row) => row.end >= "2026-01-01"),
      { start: "2025-01-01", end: "2025-09-30", val: 810, ...q3Filing },
    ];
    const company = build(facts);
    const ltm = company.ltm.incomeStatement!;
    expect(ltm.date).toBe("2026-09-30");
    // 1,120 + 960 − 810.
    expect(ltm.revenue!.value).toBe(1270);
    expect(company.warnings.map((w) => w.code)).not.toContain("ltm-unavailable");
  });

  it("does not add across tags that give last year's span differently", () => {
    const facts = baseFacts();
    facts.Revenues = facts.Revenues!.filter((row) => row.form !== "10-Q" || row.end < "2026-01-01");
    const q3Filing = { accn: "0000000001-26-000013", form: "10-Q", filed: "2026-11-01", fy: 2026, fp: "Q3" };
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = [
      ...partialYear(2026, [300, 320, 340]),
      { start: "2025-01-01", end: "2025-09-30", val: 700, ...q3Filing },
    ];
    expect(build(facts).warnings.map((w) => w.code)).toContain("ltm-unavailable");
  });

  it("tests the total against its cost of revenue even when that cost is under half of revenue", () => {
    const facts = baseFacts();
    // Contract revenue is the total; Revenues a part of it (80%). Cost of revenue is 30% of the total.
    const scale = (rows: RawFact[], factor: number): RawFact[] => rows.map((row) => ({ ...row, val: Math.round(row.val * factor) }));
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = facts.Revenues!;
    facts.Revenues = scale(facts.Revenues!, 0.8);
    facts.CostOfRevenue = scale(facts.RevenueFromContractWithCustomerExcludingAssessedTax, 0.3);
    facts.GrossProfit = facts.RevenueFromContractWithCustomerExcludingAssessedTax.map((row, i) => ({ ...row, val: row.val - facts.CostOfRevenue![i]!.val }));
    const company = build(facts);
    expect(company.annual.incomeStatements[1]!.revenue!.value).toBe(1120);
    // 1,120 + 960 − 810, the total; not the part's 1,016.
    expect(company.ltm.incomeStatement!.revenue!.value).toBe(1270);
  });
});

describe("quarters reported directly that do not add up to the year", () => {
  it("are flagged", () => {
    const facts = baseFacts();
    // A discrete fourth quarter is reported, and it disagrees with the full year.
    facts.Revenues!.push(period("2025-10-01", "2025-12-31", 400));
    const codes = build(facts).warnings.map((w) => w.code);
    expect(codes).toContain("quarters-do-not-sum");
    expect(codes).toContain("ltm-mixes-bases");
  });

  it("are not flagged when they do add up", () => {
    const codes = build(baseFacts()).warnings.map((w) => w.code);
    expect(codes).not.toContain("quarters-do-not-sum");
    expect(codes).not.toContain("ltm-mixes-bases");
  });
});

describe("companies that cannot be loaded", () => {
  it("rejects a company with no US GAAP data", () => {
    expect(() =>
      buildCompanyFinancials({ identity, facts: { facts: { "ifrs-full": {} } }, retrievedAt: "2026-12-07T00:00:00.000Z" }),
    ).toThrow(UnsupportedCompanyError);
  });

  it("rejects a company with no annual reports", () => {
    const facts = baseFacts();
    for (const tag of Object.keys(facts)) facts[tag] = facts[tag]!.filter((row) => row.form !== "10-K");
    expect(() => build(facts)).toThrow(/No annual reports/);
  });
});

describe("the engine-facing view", () => {
  it("carries the same numbers without their sources", () => {
    const company = build(baseFacts());
    const plain = toHistoricalFinancials(company);
    expect(plain.symbol).toBe("TEST");
    expect(plain.annual.incomeStatements[1]).toMatchObject({ date: "2025-12-31", period: "FY", fiscalYear: 2025, revenue: 1120, grossProfit: 460, costOfRevenue: 660 });
    expect(plain.annual.incomeStatements[1]!.researchAndDevelopmentExpenses).toBeNull();
    expect(plain.ltm.incomeStatement!.revenue).toBe(1270);
    expect(plain.quarterly.balanceSheets.at(-1)!.totalAssets).toBe(1180);
  });
});

describe("statement checks on the layouts annual reports use", () => {
  const printed = (value: number): SourcedValue => ({
    value,
    source: { kind: "document", location: "p. 1", label: "printed", quote: String(value) },
  });
  const lines = (values: Record<string, number>) =>
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, printed(value)]));
  const codes = (balance: Record<string, number>, cashFlow: Record<string, number>) =>
    checkStatements(lines(balance), lines(cashFlow), "FY2025").map((w) => w.code);

  it("balances a sheet that prints total liabilities and total equity but not their sum", () => {
    // John Lewis plc, 25 January 2025, £m.
    const balance = { totalAssets: 6684, totalLiabilities: 4650, totalStockholdersEquity: 2034 };
    expect(codes(balance, {})).not.toContain("balance-check-not-possible");
    expect(codes(balance, {})).not.toContain("balance-sheet-does-not-balance");
    expect(codes({ ...balance, totalLiabilities: 4000 }, {})).toContain("balance-sheet-does-not-balance");
  });

  it("says plainly when a year has no balance sheet at all", () => {
    const warning = checkStatements({}, {}, "FY2022").find((w) => w.code === "balance-check-not-possible");
    expect(warning?.message).toMatch(/no balance sheet for this year/);
  });

  it("accepts a change in cash printed before the currency effect", () => {
    // Unilever 2024, €m: 9,519 − 625 − 6,941 = 1,953, then −48 of currency effects on the way to closing cash.
    const cashFlow = { operatingCashFlow: 9519, investingCashFlow: -625, financingCashFlow: -6941, netChangeInCash: 1953, _fxEffectOnCash: -48 };
    expect(codes({}, cashFlow)).not.toContain("cash-flow-does-not-sum");
    expect(codes({}, { ...cashFlow, netChangeInCash: 1500 })).toContain("cash-flow-does-not-sum");
  });
});

// ── Share counts ────────────────────────────────────────────────────────────

/** Periods with a share count and EPS: the two years and every discrete quarter. */
const SHARE_PERIODS: [string, string][] = [
  ["2024-01-01", "2024-12-31"],
  ["2025-01-01", "2025-12-31"],
  ...[2024, 2025, 2026].flatMap((y): [string, string][] => [
    [`${y}-01-01`, `${y}-03-31`],
    [`${y}-04-01`, `${y}-06-30`],
    [`${y}-07-01`, `${y}-09-30`],
  ]),
];
const daysAfter = (date: string, days: number): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The test company with net income in dollars (126 million for 2025), 10 million shares
 * in every period, EPS of net income ÷ 10 million to the cent, and a cover page stating
 * 10 million shares 25 days after each period. `diluted` and `adjust` break one thing.
 */
function shareCompany(
  diluted: (start: string, end: string) => number = () => 10e6,
  adjust: (facts: Facts, extra: Record<string, Record<string, RawFact[]>>) => void = () => undefined,
) {
  const facts = baseFacts();
  facts.NetIncomeLoss = facts.NetIncomeLoss!.map((row) => ({ ...row, val: row.val * 1e6 }));
  const income = (start: string, end: string) => facts.NetIncomeLoss!.find((r) => r.start === start && r.end === end)!.val;
  const eps = SHARE_PERIODS.map(([start, end]) => period(start, end, Math.round((income(start, end) / 10e6) * 100) / 100));
  const extra: Record<string, Record<string, RawFact[]>> = {
    EarningsPerShareDiluted: { "USD/shares": eps },
    EarningsPerShareBasic: { "USD/shares": eps },
    WeightedAverageNumberOfDilutedSharesOutstanding: { shares: SHARE_PERIODS.map(([start, end]) => period(start, end, diluted(start, end))) },
    WeightedAverageNumberOfSharesOutstandingBasic: { shares: SHARE_PERIODS.map(([start, end]) => period(start, end, diluted(start, end))) },
  };
  adjust(facts, extra);
  return build(facts, extra, SHARE_PERIODS.map(([, end]) => cover(daysAfter(end, 25), 10e6, end)));
}
const shareCodes = (company: ReturnType<typeof build>) =>
  company.warnings
    .filter((w) => ["share-count-rescaled", "share-count-inconsistent", "eps-numerator-differs", "net-income-scale-mismatch"].includes(w.code))
    .map((w) => `${w.code}${w.period ? ` ${w.period}` : ""}`);
const quarterIncome = (company: ReturnType<typeof build>, label: string) =>
  company.quarterly.incomeStatements.find((s) => `${s.period} ${s.fiscalYear}` === label)!;

describe("share counts", () => {
  it("raises nothing when the counts agree with net income ÷ EPS", () => {
    expect(shareCodes(shareCompany())).toEqual([]);
  });

  it("divides down a count tagged 1,000 times too large, for that period only, when the cover page agrees", () => {
    // Q1 2026: net income 34m ÷ EPS 3.40 = 10m shares; the filing tags 10bn; the cover page says 10m.
    const company = shareCompany((start) => (start === "2026-01-01" ? 10e9 : 10e6));
    const q1 = quarterIncome(company, "Q1 2026").weightedAverageSharesOutDiluted!;
    expect(q1.value).toBe(10e6);
    expect(q1.source).toMatchObject({ kind: "reported", note: expect.stringContaining("1,000 times too large") });
    expect(value(quarterIncome(company, "Q1 2026").weightedAverageSharesOut)).toBe(10e6);
    expect(value(quarterIncome(company, "Q2 2026").weightedAverageSharesOutDiluted)).toBe(10e6);
    expect(shareCodes(company)).toEqual(["share-count-rescaled"]);
    expect(company.warnings.find((w) => w.code === "share-count-rescaled")!.message).toContain("Q1 2026");
  });

  it("leaves a correct count alone when net income is the figure tagged without its scale", () => {
    // FY2025 net income tagged 126 (unscaled millions): 126 ÷ 12.60 = 10 shares, a millionth of the
    // count. The cover page's 10m agrees with the count, so net income is the wrong figure.
    const company = shareCompany(undefined, (facts) => {
      facts.NetIncomeLoss = facts.NetIncomeLoss!.map((row) => (row.start === "2025-01-01" && row.end === "2025-12-31" ? { ...row, val: 126 } : row));
    });
    expect(value(company.annual.incomeStatements[1]!.weightedAverageSharesOutDiluted)).toBe(10e6);
    expect(company.warnings).toContainEqual(expect.objectContaining({ code: "net-income-scale-mismatch", message: expect.stringContaining("FY2025") }));
    expect(shareCodes(company)).not.toContain("share-count-inconsistent");
  });

  it("restates counts stated in millions, as McDonald's does, when the cover page agrees", () => {
    const company = shareCompany(() => 10);
    const fy = company.annual.incomeStatements[1]!.weightedAverageSharesOutDiluted!;
    expect(fy.value).toBe(10e6);
    expect(fy.source).toMatchObject({ note: expect.stringContaining("stated in millions") });
  });

  it("does not multiply up a correct count when net income is tagged too large", () => {
    // FY2025 net income tagged 126bn: 126bn ÷ 12.60 = 10bn, a thousand times the 10m count. The cover page
    // says 10m, so the count is right and is left as it is.
    const company = shareCompany(undefined, (facts) => {
      facts.NetIncomeLoss = facts.NetIncomeLoss!.map((row) => (row.start === "2025-01-01" && row.end === "2025-12-31" ? { ...row, val: 126e9 } : row));
    });
    expect(value(company.annual.incomeStatements[1]!.weightedAverageSharesOutDiluted)).toBe(10e6);
    expect(company.warnings.map((w) => w.code)).not.toContain("share-count-rescaled");
  });

  it("fails the share check for a count that agrees with neither net income ÷ EPS nor the cover page", () => {
    const company = shareCompany((start, end) => (start === "2025-01-01" && end === "2025-12-31" ? 37e6 : 10e6));
    expect(shareCodes(company)).toEqual(["share-count-inconsistent FY2025"]);
  });

  it("accepts EPS computed on income after preferred dividends, as the company tags it", () => {
    // Net income 126m, preferred dividends 26m: EPS 100m ÷ 10m = 10.00, so net income ÷ EPS = 12.6m (0.79x).
    const company = shareCompany(undefined, (facts, extra) => {
      extra.EarningsPerShareDiluted!["USD/shares"] = extra.EarningsPerShareDiluted!["USD/shares"]!.map((row) =>
        row.start === "2025-01-01" && row.end === "2025-12-31" ? { ...row, val: 10 } : row,
      );
      facts.NetIncomeLossAvailableToCommonStockholdersDiluted = [period("2025-01-01", "2025-12-31", 100e6)];
    });
    expect(shareCodes(company)).toEqual([]);
  });

  it("notes an EPS numerator it cannot see when the count agrees with the cover page", () => {
    // Same EPS of 10.00, but the numerator is not tagged: basic EPS agrees no better, and the cover page says 10m.
    const company = shareCompany(undefined, (_facts, extra) => {
      for (const tag of ["EarningsPerShareDiluted", "EarningsPerShareBasic"]) {
        extra[tag]!["USD/shares"] = extra[tag]!["USD/shares"]!.map((row) =>
          row.start === "2025-01-01" && row.end === "2025-12-31" ? { ...row, val: 10 } : row,
        );
      }
    });
    expect(shareCodes(company)).toEqual(["eps-numerator-differs FY2025"]);
  });
});

describe("cash flow net income", () => {
  it("is profit including noncontrolling interests, rebuilt from its parts when that total is not tagged", () => {
    const facts = baseFacts();
    facts.NetIncomeLossAttributableToNoncontrollingInterest = [period("2025-01-01", "2025-12-31", 6)];
    const netIncome = build(facts).annual.cashFlowStatements[1]!.netIncome!;
    // 126 to shareholders + 6 to minority holders
    expect(netIncome).toEqual({ value: 132, source: { kind: "derived", formula: "Net income attributable to shareholders + noncontrolling interests" } });
  });

  it("is the reported total when there is one", () => {
    const facts = baseFacts();
    facts.ProfitLoss = [period("2025-01-01", "2025-12-31", 133)];
    facts.NetIncomeLossAttributableToNoncontrollingInterest = [period("2025-01-01", "2025-12-31", 6)];
    expect(build(facts).annual.cashFlowStatements[1]!.netIncome).toMatchObject({ value: 133, source: { kind: "reported", tag: "ProfitLoss" } });
  });
});

describe("share counts the filing does not tag as a diluted count", () => {
  const fy = (rows: Record<string, number>) =>
    Object.fromEntries(
      Object.entries(rows).map(([tag, val]) => [tag, { [tag.startsWith("EarningsPerShare") ? "USD/shares" : "shares"]: [period("2025-01-01", "2025-12-31", val)] }]),
    );
  const diluted = (extra: Record<string, number>, facts = baseFacts()) =>
    build(facts, fy(extra)).annual.incomeStatements[1]!.weightedAverageSharesOutDiluted;

  it("reads one count tagged as both basic and diluted", () => {
    expect(diluted({ WeightedAverageNumberOfShareOutstandingBasicAndDiluted: 10 })).toMatchObject({
      value: 10,
      source: { kind: "reported", tag: "WeightedAverageNumberOfShareOutstandingBasicAndDiluted" },
    });
  });

  it("uses the basic count when diluted EPS equals basic EPS", () => {
    // 126 net income, 10 shares: 12.60 a share, basic and diluted alike.
    expect(diluted({ WeightedAverageNumberOfSharesOutstandingBasic: 10, EarningsPerShareBasic: 12.6, EarningsPerShareDiluted: 12.6 })).toEqual({
      value: 10,
      source: { kind: "derived", formula: "Basic weighted average shares: the filing states no separate diluted count" },
    });
  });

  it("uses the basic count in a loss year, when dilution cannot apply", () => {
    const facts = baseFacts();
    facts.NetIncomeLoss = facts.NetIncomeLoss!.map((row) => ({ ...row, val: -row.val }));
    expect(value(diluted({ WeightedAverageNumberOfSharesOutstandingBasic: 10, EarningsPerShareBasic: -12.6, EarningsPerShareDiluted: -12.5 }, facts))).toBe(10);
  });

  it("otherwise divides net income by diluted EPS", () => {
    // Profitable, with diluted EPS 12.50 below basic 12.60, so the basic count is not used: 126 ÷ 12.50 = 10.08, or 10 whole shares.
    expect(diluted({ WeightedAverageNumberOfSharesOutstandingBasic: 10, EarningsPerShareBasic: 12.6, EarningsPerShareDiluted: 12.5 })).toEqual({
      value: 10,
      source: { kind: "derived", formula: "Net income to common shareholders ÷ diluted EPS: the filing tags no share count" },
    });
  });

  it("divides the EPS numerator the company tags, when it tags one", () => {
    const facts = baseFacts();
    facts.NetIncomeLossAvailableToCommonStockholdersDiluted = [period("2025-01-01", "2025-12-31", 100)];
    // 100 to common ÷ 4.00 = 25, not 126 ÷ 4.00 = 31.5.
    expect(value(diluted({ EarningsPerShareDiluted: 4 }, facts))).toBe(25);
  });

  it("does not divide by EPS under ten cents, where rounding to the cent is too coarse", () => {
    expect(diluted({ EarningsPerShareDiluted: 0.05 })).toBeNull();
  });
});

describe("utility revenue", () => {
  it("reads regulated and unregulated operating revenue as the total when no other revenue tag is used", () => {
    const facts = baseFacts();
    facts.RegulatedAndUnregulatedOperatingRevenue = facts.Revenues!;
    delete facts.Revenues;
    const company = build(facts);
    expect(company.annual.incomeStatements[1]!.revenue).toMatchObject({ value: 1120, source: { tag: "RegulatedAndUnregulatedOperatingRevenue" } });
    expect(value(company.ltm.incomeStatement!.revenue)).toBe(1270);
  });

  it("prefers total operating revenues to contract revenue, which leaves out revenue not from contracts (Duke)", () => {
    const facts = baseFacts();
    facts.RevenueFromContractWithCustomerIncludingAssessedTax = facts.Revenues!.map((row) => ({ ...row, val: row.val - 10 }));
    facts.RegulatedAndUnregulatedOperatingRevenue = facts.Revenues!;
    delete facts.Revenues;
    expect(value(build(facts).annual.incomeStatements[1]!.revenue)).toBe(1120);
  });
});

describe("revenue when a company tags a part of it and the total with different tags", () => {
  const scaled = (rows: RawFact[], factor: number): RawFact[] => rows.map((row) => ({ ...row, val: Math.round(row.val * factor) }));

  it("takes the larger when the first is below the cost of revenue, as General Mills' Revenues of 2.1bn against 19bn", () => {
    const facts = baseFacts();
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = facts.Revenues!;
    facts.Revenues = scaled(facts.Revenues!, 0.11);
    const company = build(facts);
    expect(company.annual.incomeStatements[1]!.revenue).toMatchObject({ value: 1120, source: { tag: "RevenueFromContractWithCustomerExcludingAssessedTax" } });
    expect(value(company.ltm.incomeStatement!.revenue)).toBe(1270);
    expect(value(company.quarterly.incomeStatements.at(-1)!.revenue)).toBe(340);
  });

  it("takes the tag that cost of revenue plus gross profit add up to, though the first is most of it (NetApp)", () => {
    const facts = baseFacts();
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = facts.Revenues!;
    facts.Revenues = scaled(facts.Revenues!, 0.9);
    facts.GrossProfit = facts.Revenues.map((row, i) => ({ ...row, val: facts.RevenueFromContractWithCustomerExcludingAssessedTax![i]!.val - facts.CostOfRevenue![i]!.val }));
    expect(build(facts).annual.incomeStatements[1]!.revenue).toMatchObject({ value: 1120, source: { tag: "RevenueFromContractWithCustomerExcludingAssessedTax" } });
  });

  it("keeps the total that operating income and total costs add up to when contract revenue is larger (EQT's hedging losses)", () => {
    const facts = baseFacts();
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = scaled(facts.Revenues!, 1.6);
    facts.CostsAndExpenses = facts.Revenues!.map((row, i) => ({ ...row, val: row.val - facts.OperatingIncomeLoss![i]!.val }));
    expect(build(facts).annual.incomeStatements[1]!.revenue).toMatchObject({ value: 1120, source: { tag: "Revenues" } });
  });

  it("keeps the first when nothing shows it is a part and it is not far below the other", () => {
    const facts = baseFacts();
    facts.RevenueFromContractWithCustomerExcludingAssessedTax = scaled(facts.Revenues!, 1.2);
    expect(build(facts).annual.incomeStatements[1]!.revenue).toMatchObject({ value: 1120, source: { tag: "Revenues" } });
  });

  it("reads revenue including excise taxes only when nothing else is tagged (Philip Morris)", () => {
    const facts = baseFacts();
    facts.RevenueFromContractWithCustomerIncludingAssessedTax = scaled(facts.Revenues!, 2.6);
    expect(value(build(facts).annual.incomeStatements[1]!.revenue)).toBe(1120);
    delete facts.Revenues;
    expect(value(build(facts).annual.incomeStatements[1]!.revenue)).toBe(Math.round(1120 * 2.6));
  });
});

describe("capital expenditure under other tags", () => {
  const capexRows = (facts: Facts) => facts.PaymentsToAcquirePropertyPlantAndEquipment!;

  it("reads a utility's plant additions net of disposals (Dominion) and an oil producer's drilling spend (Diamondback)", () => {
    for (const tag of ["PaymentsForProceedsFromProductiveAssets", "PaymentsToExploreAndDevelopOilAndGasProperties"]) {
      const facts = baseFacts();
      facts[tag] = capexRows(facts);
      delete facts.PaymentsToAcquirePropertyPlantAndEquipment;
      const company = build(facts);
      expect(company.annual.cashFlowStatements.at(-1)!.capitalExpenditure).toMatchObject({ value: -52, source: { tag } });
      expect(value(company.ltm.cashFlowStatement!.capitalExpenditure)).toBe(-(52 + 51 - 36));
    }
  });

  it("does not read the last twelve months from a tag that is a small part of the year's figure (Dow's 10-Qs)", () => {
    const facts = baseFacts();
    // The 10-Qs of the year in progress drop the main tag; a tag for a small part of the spending carries on.
    facts.PaymentsToAcquirePropertyPlantAndEquipment = capexRows(facts).filter((row) => !row.end.startsWith("2026"));
    facts.PaymentsToExploreAndDevelopOilAndGasProperties = yearToDateOnly([...yearOf(2025, [1, 1, 1, 1]), ...partialYear(2026, [1, 1, 1])]);
    const company = build(facts);
    expect(company.annual.cashFlowStatements.at(-1)!.capitalExpenditure).toMatchObject({ value: -52, source: { tag: "PaymentsToAcquirePropertyPlantAndEquipment" } });
    expect(company.ltm.cashFlowStatement!.capitalExpenditure).toBeNull();
  });
});

describe("one-off items and debt the cost of capital is read from", () => {
  it("does not count the gain on selling a discontinued business as a gain inside EBITDA (Martin Marietta)", () => {
    const facts = baseFacts();
    facts.GainLossOnDispositionOfAssets = [...yearOf(2025, [1, 1, 1, 1]), ...partialYear(2026, [200, 1, 1])];
    facts.DiscontinuedOperationGainLossFromDisposalOfDiscontinuedOperationBeforeIncomeTax = [period("2025-01-01", "2025-12-31", 0), period("2025-01-01", "2025-09-30", 0), period("2026-01-01", "2026-09-30", 199)];
    const company = build(facts);
    // Gains on disposals in the last twelve months: 4 + 202 − 3 = 203, of which 199 came from the discontinued business.
    expect(company.ltm.incomeStatement!.gainOnDisposal).toMatchObject({ value: 4, source: { kind: "derived" } });
    expect(value(company.annual.incomeStatements[1]!.gainOnDisposal)).toBe(4);
  });

  it("counts an impairment the quarterly filings report though the annual report had none (Charter's franchise write-down)", () => {
    const facts = baseFacts();
    facts.ImpairmentOfIntangibleAssetsIndefinitelivedExcludingGoodwill = [period("2025-01-01", "2025-09-30", 0), period("2026-01-01", "2026-09-30", 60)];
    const company = build(facts);
    expect(company.ltm.incomeStatement!.impairmentCharges).toMatchObject({ value: 60, source: { kind: "derived" } });
    expect(company.annual.incomeStatements[1]!.impairmentCharges).toBeNull();
  });

  it("reads long-term debt a utility leaves untagged in its capitalization from the rest of its balance sheet (Consolidated Edison)", () => {
    const facts = baseFacts();
    delete facts.LongTermDebtNoncurrent;
    facts.LiabilitiesAndStockholdersEquity = [at("2025-12-31", 1100)];
    facts.LiabilitiesOtherThanLongtermDebtNoncurrent = [at("2025-12-31", 20)];
    delete facts.Liabilities;
    const sheet = build(facts).annual.balanceSheets.at(-1)!;
    // 1,100 − equity 500 − current liabilities 280 − other non-current 20 = 300.
    expect(sheet.longTermDebt).toMatchObject({ value: 300, source: { kind: "derived" } });
    expect(value(sheet.totalDebt)).toBe(340);
  });

  it("carries the year-end debt forward when the latest 10-Q tags only short-term debt (Oracle, T-Mobile)", () => {
    const company = build(baseFacts());
    const sheet = company.ltm.balanceSheet!;
    // The year end had 30 + 10 short-term and 300 long-term; the 10-Q tags only the 30 current portion.
    expect(value(sheet.totalDebt)).toBe(340);
    expect(value(sheet.longTermDebt)).toBe(310);
    expect(value(sheet.netDebt)).toBe(340 - 150);
    expect(company.warnings.some((warning) => warning.code === "debt-carried-forward" && warning.period === "LTM")).toBe(true);
  });
});

describe("a quarter whose start is unknown", () => {
  // The second-quarter 10-Q is missing from the SEC's data, so the third quarter's start is not known.
  const withoutQ2 = (): Facts => {
    const facts = baseFacts();
    for (const tag of Object.keys(facts)) facts[tag] = facts[tag]!.filter((row) => row.end !== "2026-06-30");
    return facts;
  };

  it("takes the three-month figure ending on the quarter end", () => {
    const company = build(withoutQ2());
    const q3 = company.quarterly.incomeStatements.find((s) => s.period === "Q3" && s.fiscalYear === 2026)!;
    expect(q3.revenue).toMatchObject({ value: 340, source: { kind: "reported", start: "2026-07-01" } });
  });

  it("gives last twelve months the latest quarter's share count", () => {
    const shares = { WeightedAverageNumberOfDilutedSharesOutstanding: { shares: [period("2026-07-01", "2026-09-30", 10)] } };
    expect(value(build(withoutQ2(), shares).ltm.incomeStatement!.weightedAverageSharesOutDiluted)).toBe(10);
  });

  it("falls back to the year-to-date average count when no three-month count is tagged", () => {
    const shares = { WeightedAverageNumberOfDilutedSharesOutstanding: { shares: [period("2026-01-01", "2026-09-30", 11)] } };
    expect(build(baseFacts(), shares).ltm.incomeStatement!.weightedAverageSharesOutDiluted).toMatchObject({
      value: 11,
      source: { kind: "reported", start: "2026-01-01", end: "2026-09-30" },
    });
  });
});

describe("a full-year figure tagged with the fourth quarter's period", () => {
  const tenK = { accn: "0000000001-26-000001", form: "10-K", filed: "2026-02-15", fy: 2025, fp: "FY" };

  it("is read as the year when the 10-K tags no full-year figure", () => {
    // L3Harris 2025: the 10-K's total revenue carries the dates of the fourth quarter only.
    const facts = baseFacts();
    facts.Revenues = facts.Revenues!.filter((row) => !(row.start === "2025-01-01" && row.end === "2025-12-31"));
    facts.Revenues.push({ start: "2025-10-01", end: "2025-12-31", val: 1120, ...tenK });
    const company = build(facts);
    // 1,120 is 1.38 times the nine months' 810: a year, not a quarter.
    expect(company.annual.incomeStatements[1]!.revenue).toMatchObject({
      value: 1120,
      source: { start: "2025-01-01", note: expect.stringContaining("fourth-quarter period") },
    });
    expect(value(quarterIncome(company, "Q4 2025").revenue)).toBe(310);
  });

  it("is not taken as the quarter when it repeats the 10-K's full-year figure", () => {
    const facts = baseFacts();
    facts.Revenues!.push({ start: "2025-10-01", end: "2025-12-31", val: 1120, ...tenK });
    expect(quarterIncome(build(facts), "Q4 2025").revenue).toMatchObject({ value: 310, source: { kind: "derived" } });
  });
});

describe("last twelve months' net income when the 10-K and the 10-Qs use different tags", () => {
  const facts = (): Facts => {
    const base = baseFacts();
    base.ProfitLoss = base.NetIncomeLoss!.filter((row) => row.start === "2025-01-01" && row.end === "2025-12-31");
    base.NetIncomeLossAvailableToCommonStockholdersBasic = base.NetIncomeLoss!.filter(
      (row) => row.start!.endsWith("-01-01") && row.end.endsWith("-09-30"),
    );
    delete base.NetIncomeLoss;
    return base;
  };

  it("deducts the minority share once for derived consolidated earnings and preserves consolidated cash flow", () => {
    const rows = baseFacts();
    rows.ProfitLoss = rows.NetIncomeLoss!;
    delete rows.NetIncomeLoss;
    rows.NetIncomeLossAttributableToNoncontrollingInterest = [
      ...yearOf(2025, [1, 2, 3, 4]), ...partialYear(2026, [5, 6, 7]),
    ];
    const result = build(rows);
    expect(quarterIncome(result, "Q4 2025").netIncome?.value).toBe(36 - 4);
    expect(result.ltm.incomeStatement!.netIncome?.value).toBe(147 - 22);
    expect(result.ltm.cashFlowStatement!.netIncome?.value).toBe(147);
    rows.NetIncomeLoss = [...yearOf(2025, [26, 28, 30, 32]), ...partialYear(2026, [29, 31, 33])];
    expect(build(rows).ltm.incomeStatement!.netIncome?.value).toBe(125);
  });

  it("keeps filed annual D&A when the new quarter drops the amortization tag", () => {
    const rows = baseFacts();
    rows.DepreciationDepletionAndAmortization = [period("2025-01-01", "2025-12-31", 60)];
    rows.Depreciation = yearToDateOnly([...yearOf(2025, [10, 10, 10, 10]), ...partialYear(2026, [12, 12, 12])]);
    rows.AmortizationOfIntangibleAssets = yearToDateOnly(yearOf(2025, [5, 5, 5, 5]));
    const result = build(rows);
    // 60 annual + 36 this year − 45 last year, including Q4 amortization of 5.
    expect(result.ltm.incomeStatement!.depreciationAndAmortization?.value).toBe(51);
    expect(result.ltm.cashFlowStatement!.depreciationAndAmortization?.value).toBe(51);
  });

  it("takes the year from one and the year-to-date figures from the other", () => {
    // 126 (ProfitLoss, 10-K) + 111 (nine months 2026) − 90 (nine months 2025) = 147
    const netIncome = build(facts()).ltm.incomeStatement!.netIncome!;
    expect(netIncome.value).toBe(147);
    expect(netIncome.source.kind === "derived" && netIncome.source.formula).toContain("(ProfitLoss) plus year-to-date");
  });

  it("does not when part of the profit goes to noncontrolling interests", () => {
    const base = facts();
    base.NetIncomeLossAttributableToNoncontrollingInterest = [period("2025-01-01", "2025-12-31", 6)];
    expect(build(base).ltm.incomeStatement!.netIncome).toBeNull();
  });
});

describe("debt", () => {
  const sheet = (company: ReturnType<typeof build>) => company.annual.balanceSheets[1]!;
  /** The test company with every debt tag and its interest expense removed. */
  const debtFree = (): Facts => {
    const facts = baseFacts();
    for (const tag of ["LongTermDebtCurrent", "CommercialPaper", "LongTermDebtNoncurrent", "InterestExpense"]) delete facts[tag];
    return facts;
  };
  const fyOnly = (val: number) => [period("2025-01-01", "2025-12-31", val)];

  it("adds bank loans tagged on their own to the other short-term debt, as Dow's notes payable", () => {
    const facts = baseFacts();
    facts.ShortTermBankLoansAndNotesPayable = [at("2025-12-31", 25)];
    expect(value(sheet(build(facts)).shortTermDebt)).toBe(65); // commercial paper 10 + current portion 30 + bank loans 25
    delete facts.CommercialPaper;
    delete facts.LongTermDebtCurrent;
    expect(sheet(build(facts)).shortTermDebt).toMatchObject({ value: 25, source: { kind: "derived" } });
  });

  it("does not take an undrawn credit line as proof of no debt", () => {
    // Interest of 16 on assets of 1,100 says there is debt somewhere, so a credit line at 0 settles nothing.
    const facts = debtFree();
    facts.InterestExpense = fyOnly(16);
    facts.LinesOfCreditCurrent = [at("2025-12-31", 0)];
    const balance = sheet(build(facts));
    expect(value(balance.shortTermDebt)).toBe(0);
    expect(balance.totalDebt).toBeNull();
  });

  it("reads notes payable as long-term debt including its current portion", () => {
    // A homebuilder's only debt line. 330 of notes less the 30 due within a year.
    const facts = baseFacts();
    delete facts.LongTermDebtNoncurrent;
    facts.NotesPayable = [at("2025-12-31", 330)];
    const balance = sheet(build(facts));
    expect(value(balance.longTermDebt)).toBe(300);
    expect(value(balance.totalDebt)).toBe(340);
  });

  it("reads a year on the latest balance sheet's debt tag when its own debt tag is far below it", () => {
    // PulteGroup: the 10-K tags only its "other debt" caption as LongTermDebt (44), beside notes payable of 1,631; the
    // 10-Qs tag notes payable alone. The year end is read on notes payable, as the latest quarter is.
    const facts = baseFacts();
    delete facts.LongTermDebtNoncurrent;
    delete facts.LongTermDebtCurrent;
    facts.LongTermDebt = [at("2024-12-31", 31), at("2025-12-31", 44)];
    facts.NotesPayable = [at("2024-12-31", 1619), at("2025-12-31", 1631), at("2026-09-30", 1809)];
    const company = build(facts);
    expect(value(sheet(company).totalDebt)).toBe(1641); // notes 1,631 + commercial paper 10
    expect(sheet(company).longTermDebt?.source).toMatchObject({ kind: "derived" });
    expect(value(company.ltm.balanceSheet!.totalDebt)).toBe(1809);
    // A year whose own tag is not far below the latest one keeps it: 1,000 of other debt against notes of 1,631.
    facts.LongTermDebt = [at("2024-12-31", 31), at("2025-12-31", 1000)];
    expect(value(sheet(build(facts)).totalDebt)).toBe(1010);
  });

  it("is 0 when no debt is tagged at or after the date and interest is negligible", () => {
    const company = build(debtFree());
    const balance = sheet(company);
    expect(balance.totalDebt).toMatchObject({ value: 0, source: { kind: "derived", formula: expect.stringMatching(/^No borrowings on the balance sheet/) } });
    expect(value(balance.longTermDebt)).toBe(0);
    expect(value(balance.netDebt)).toBe(-120);
    // The latest quarter follows the year end, which showed the same.
    expect(value(company.ltm.balanceSheet!.totalDebt)).toBe(0);
    expect(company.warnings).toContainEqual(expect.objectContaining({ code: "no-borrowings", severity: "info", period: "FY2025" }));
    expect(company.warnings.filter((w) => w.code === "line-missing").map((w) => w.line)).not.toContain("totalDebt");
  });

  it("stays missing when interest is above 0.1% of total assets", () => {
    const facts = debtFree();
    facts.InterestPaidNet = fyOnly(5); // 5 of 1,100 assets = 0.45%; of 600 liabilities = 0.83%
    expect(sheet(build(facts)).totalDebt).toBeNull();
  });

  it("stays missing when debt is tagged at a later date", () => {
    const facts = debtFree();
    facts.LongTermDebtNoncurrent = [at("2026-09-30", 50)];
    expect(sheet(build(facts)).totalDebt).toBeNull();
  });

  it("is the finance lease liabilities when they are the only obligations", () => {
    const facts = debtFree();
    facts.FinanceLeaseLiabilityCurrent = [at("2025-12-31", 3)];
    facts.FinanceLeaseLiabilityNoncurrent = [at("2025-12-31", 12)];
    const company = build(facts);
    const balance = sheet(company);
    expect([value(balance.shortTermDebt), value(balance.longTermDebt), value(balance.totalDebt)]).toEqual([3, 12, 15]);
    expect(company.warnings).toContainEqual(expect.objectContaining({ code: "debt-is-finance-leases", severity: "info" }));
  });

  it("is 0 when interest is small against liabilities and a revolver drawn in the year was repaid", () => {
    // EMCOR: interest 2 is 0.18% of assets (over 0.1%) but 0.33% of liabilities of 600 (under 0.5%);
    // it drew 50 on its revolver (8% of liabilities) and repaid all 50.
    const facts = debtFree();
    facts.InterestExpense = fyOnly(2);
    facts.ProceedsFromLinesOfCredit = fyOnly(50);
    facts.RepaymentsOfLinesOfCredit = fyOnly(50);
    const company = build(facts);
    expect(sheet(company).totalDebt).toMatchObject({ value: 0, source: { formula: expect.stringContaining("were repaid within it") } });
    expect(company.warnings).toContainEqual(expect.objectContaining({ code: "no-debt-reported", severity: "info" }));

    facts.RepaymentsOfLinesOfCredit = fyOnly(10);
    expect(sheet(build(facts)).totalDebt).toBeNull();
  });

  it("does not warn of missing long-term debt when interest is what the short-term debt alone would cost", () => {
    // Short-term debt 40, interest 1: under 12% of 40 and under 0.2% of liabilities of 600.
    const facts = baseFacts();
    delete facts.LongTermDebtNoncurrent;
    facts.InterestExpense = fyOnly(1);
    expect(build(facts).warnings.map((w) => w.code)).not.toContain("long-term-debt-missing");
  });

  it("warns of missing long-term debt when last year's was not repaid", () => {
    const facts = baseFacts();
    facts.LongTermDebtNoncurrent = [at("2024-12-31", 300)];
    facts.InterestExpense = fyOnly(1);
    expect(build(facts).warnings.map((w) => w.code)).toContain("long-term-debt-missing");
  });

  it("reads cash including cash held for sale when that is the only cash tag", () => {
    const facts = baseFacts();
    facts.CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations = facts.CashAndCashEquivalentsAtCarryingValue!;
    delete facts.CashAndCashEquivalentsAtCarryingValue;
    expect(sheet(build(facts)).cashAndCashEquivalents).toMatchObject({ value: 120, source: { note: expect.stringContaining("held for sale") } });
  });
});

describe("balance sheets", () => {
  const sheet = (company: ReturnType<typeof build>, i = 1) => company.annual.balanceSheets[i]!;
  const codes = (company: ReturnType<typeof build>) => company.warnings.map((w) => w.code);

  it("shows redeemable preferred stock as temporary equity, outside liabilities and equity", () => {
    // 1,100 = liabilities 550 + redeemable preferred 50 + equity 500.
    const facts = baseFacts();
    facts.Liabilities = [at("2025-12-31", 550)];
    facts.TemporaryEquityCarryingAmountAttributableToParent = [at("2025-12-31", 50)];
    const company = build(facts);
    expect(sheet(company).temporaryEquity).toMatchObject({ value: 50, source: { kind: "reported", tag: "TemporaryEquityCarryingAmountAttributableToParent" } });
    expect(codes(company)).not.toContain("balance-sheet-does-not-balance");
    delete facts.Liabilities;
    expect(value(sheet(build(facts)).totalLiabilities)).toBe(550);
  });

  it("splits a temporary equity total into redeemable noncontrolling interests and the rest", () => {
    // Temporary equity 80, of which 30 redeemable noncontrolling interests: liabilities 1,100 − 500 − 80 = 520.
    const facts = baseFacts();
    delete facts.Liabilities;
    facts.TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests = [at("2025-12-31", 80)];
    facts.RedeemableNoncontrollingInterestEquityFairValue = [at("2025-12-31", 30)];
    const balance = sheet(build(facts));
    expect(value(balance.totalLiabilities)).toBe(520);
    expect(value(balance.minorityInterest)).toBe(30);
    expect(balance.temporaryEquity).toMatchObject({ value: 50, source: { kind: "derived" } });
  });

  it("counts once redeemable noncontrolling interests also tagged as the parent's temporary equity (KKR)", () => {
    // 1,100 = liabilities 550 + redeemable noncontrolling interests 30 (tagged with both tags) + equity 520, of which
    // noncontrolling interests 20.
    const facts = baseFacts();
    facts.Liabilities = [at("2025-12-31", 550)];
    facts.RedeemableNoncontrollingInterestEquityCarryingAmount = [at("2025-12-31", 30)];
    facts.TemporaryEquityCarryingAmountAttributableToParent = [at("2025-12-31", 30)];
    facts.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest = [at("2025-12-31", 520)];
    const company = build(facts);
    const balance = sheet(company);
    expect(value(balance.minorityInterest)).toBe(50);
    expect(balance.temporaryEquity).toBeNull();
    const { totalLiabilities, totalStockholdersEquity, minorityInterest } = balance;
    expect(value(totalLiabilities)! + value(totalStockholdersEquity)! + value(minorityInterest)!).toBe(1100);
    expect(codes(company)).not.toContain("balance-sheet-does-not-balance");
    // Without a reported total liabilities, the one derived leaves the redeemable interests out once: 1,100 − 520 − 30.
    delete facts.Liabilities;
    expect(value(sheet(build(facts)).totalLiabilities)).toBe(550);
    // Two lines of the same amount, which the face balance sheet leaves room for, are both counted.
    facts.Liabilities = [at("2025-12-31", 520)];
    const both = sheet(build(facts));
    expect(value(both.minorityInterest)).toBe(50);
    expect(both.temporaryEquity).toMatchObject({ value: 30, source: { kind: "reported", tag: "TemporaryEquityCarryingAmountAttributableToParent" } });
  });

  it("reads temporary equity tagged only by dimension as what the face balance sheet leaves, with the noncontrolling interests (Ares)", () => {
    // In millions: 21,605 = liabilities 16,695 + redeemable interests 1,096 (tagged only with a dimension, so not in
    // the company facts) + total equity 3,814, of which noncontrolling interests 1,989.
    const M = 1_000_000;
    const facts = baseFacts();
    const withSheet = (liabilities: number, equity: number): Facts => {
      const out = { ...facts };
      out.Assets = [at("2024-12-31", 20000 * M), at("2025-12-31", 21605 * M)];
      out.LiabilitiesAndStockholdersEquity = [at("2024-12-31", 20000 * M), at("2025-12-31", 21605 * M)];
      out.Liabilities = [at("2025-12-31", liabilities * M)];
      out.StockholdersEquity = [at("2025-12-31", 1825 * M)];
      out.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest = [at("2025-12-31", equity * M)];
      return out;
    };
    // Shown with the noncontrolling interests (1,989m), as tagged redeemable noncontrolling interests are.
    const company = build(withSheet(16695, 3814));
    const balance = sheet(company);
    expect(balance.minorityInterest).toMatchObject({ value: 3085 * M, source: { kind: "derived", formula: expect.stringContaining("tagged only by dimension") } });
    expect(balance.temporaryEquity).toBeNull();
    const { totalLiabilities, totalStockholdersEquity, minorityInterest } = balance;
    expect(value(totalLiabilities)! + value(totalStockholdersEquity)! + value(minorityInterest)!).toBe(21605 * M);
    // A gap within the balance check's tolerance (25m of 21,605m) is left alone; so is a negative one, and one that
    // equity attributable to shareholders and noncontrolling interests fill (a total-equity tag on another column).
    const minority = (facts: Facts): number | null => value(sheet(build(facts)).minorityInterest);
    expect(minority(withSheet(18672, 2908))).toBe((2908 - 1825) * M);
    expect(minority(withSheet(17800, 3814))).toBe(1989 * M);
    const otherColumn = withSheet(16695, -226);
    otherColumn.StockholdersEquity = [at("2025-12-31", 4910 * M)];
    expect(minority(otherColumn)).toBeNull();
    // Nor is a gap only because a later filing restated total equity (CSX's 2021: 13,451m in a later 10-K's statement
    // of equity, 13,500m on the face): the face balance sheet's own total equity leaves nothing.
    const restated = withSheet(16695, 4910);
    restated.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest!.push({
      end: "2025-12-31",
      val: 4861 * M,
      accn: "0000000001-27-000001",
      form: "10-K",
      filed: "2027-02-15",
      fy: 2026,
      fp: "FY",
    });
    expect(minority(restated)).toBe(3036 * M);
  });

  it("sets aside a total-equity figure that contradicts the face balance sheet", () => {
    // Agilent tags its other comprehensive income column as total equity: −226 against equity of 500.
    // Liabilities and equity 1,100 − liabilities 600 = 500 agrees with equity attributable to shareholders.
    const facts = baseFacts();
    facts.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest = [at("2025-12-31", -226)];
    const balance = sheet(build(facts));
    expect(balance.minorityInterest).toBeNull();
    expect(value(balance.totalStockholdersEquity)).toBe(500);
  });

  it("takes total assets from the filing whose balance sheet it is", () => {
    // A later 10-K restates 2024 assets in a note as 1,050; the face balance sheet said 1,000 = liabilities and equity.
    const facts = baseFacts();
    facts.Assets!.push({ end: "2024-12-31", val: 1050, accn: "0000000001-26-000001", form: "10-K", filed: "2026-02-15", fy: 2025, fp: "FY" });
    const company = build(facts);
    expect(sheet(company, 0).totalAssets).toMatchObject({ value: 1000, source: { filing: expect.any(Number) } });
    expect(company.filings[(sheet(company, 0).totalAssets!.source as { filing: number }).filing]!.filed).toBe("2025-02-15");
  });

  it("leaves a year empty when the filings show no liabilities side for it", () => {
    // A spin-off's first 10-K: three years of equity, two balance sheets. 2024 has a shell's equity of 0 and
    // the predecessor's opening total equity of 480, which would otherwise read as 480 of noncontrolling interests.
    const facts = baseFacts();
    for (const tag of ["LiabilitiesAndStockholdersEquity", "LiabilitiesCurrent", "Assets", "AssetsCurrent"]) {
      facts[tag] = facts[tag]!.filter((row) => row.end !== "2024-12-31");
    }
    facts.StockholdersEquity!.push(at("2024-12-31", 0));
    facts.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest = [at("2024-12-31", 480)];
    const company = build(facts);
    expect(Object.entries(sheet(company, 0)).filter(([key, entry]) => !["date", "period", "fiscalYear"].includes(key) && entry !== null)).toEqual([]);
    expect(company.warnings).toContainEqual(expect.objectContaining({ code: "balance-check-not-possible", period: "FY2024" }));
  });
});

describe("the cash flow check", () => {
  // 2025: operating 170, investing −52, financing −80: 38, the reported change in cash.
  const fyOnly = (val: number) => [period("2025-01-01", "2025-12-31", val)];
  const withChange = (change: number): Facts => {
    const facts = baseFacts();
    facts.CashAndCashEquivalentsPeriodIncreaseDecrease = fyOnly(change);
    return facts;
  };
  const codes = (facts: Facts) => build(facts).warnings.filter((w) => w.period === "FY2025").map((w) => w.code);

  it("reads the currency effect from the disposal-group tag when that is the only one", () => {
    // CRH: 38 − 5 = 33
    const facts = withChange(33);
    facts.EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsDisposalGroupIncludingDiscontinuedOperations = fyOnly(-5);
    expect(codes(facts)).not.toContain("cash-flow-does-not-sum");
  });

  it("adds the discontinued operations' currency effect to the continuing one", () => {
    // FIS: −2 for continuing operations and −3 for discontinued ones.
    const facts = withChange(33);
    facts.EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents = fyOnly(-2);
    expect(codes(facts)).toContain("cash-flow-does-not-sum");
    facts.EffectOfExchangeRateOnCashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsDisposalGroupIncludingDiscontinuedOperations = fyOnly(-3);
    expect(codes(facts)).not.toContain("cash-flow-does-not-sum");
  });

  it("shows operating cash flow from continuing operations and adds discontinued operations back in the check", () => {
    // Continuing 160 + discontinued 10 = the total of 170.
    const facts = baseFacts();
    facts.NetCashProvidedByUsedInOperatingActivitiesContinuingOperations = fyOnly(160);
    const company = build(facts);
    expect(company.annual.cashFlowStatements[1]!.operatingCashFlow).toMatchObject({
      value: 160,
      source: { tag: "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations" },
    });
    // The plain totals (170 − 52 − 80) still tie, so the check passes on them.
    expect(codes(facts)).not.toContain("cash-flow-does-not-sum");
    delete facts.NetCashProvidedByUsedInOperatingActivities;
    expect(codes(facts)).toContain("cash-flow-does-not-sum");
    facts.NetCashProvidedByUsedInDiscontinuedOperations = fyOnly(10);
    expect(codes(facts)).not.toContain("cash-flow-does-not-sum");
  });

  it("accepts cash moved into a business held for sale, when the filing tags it", () => {
    // 8 of the 38 moved into the disposal group: the reported change in cash is 30.
    const facts = withChange(30);
    expect(codes(facts)).toContain("cash-flow-does-not-sum");
    facts.DisposalGroupIncludingDiscontinuedOperationCashAndCashEquivalents = [at("2025-12-31", 8)];
    expect(codes(facts)).not.toContain("cash-flow-does-not-sum");
    // Or the change in cash including the disposal group, from the balance sheets: 138 − 100 = 38.
    delete facts.DisposalGroupIncludingDiscontinuedOperationCashAndCashEquivalents;
    facts.CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalentsIncludingDisposalGroupAndDiscontinuedOperations = [at("2024-12-31", 100), at("2025-12-31", 138)];
    expect(codes(facts)).not.toContain("cash-flow-does-not-sum");
  });

  it("notes, rather than warns, when assets held for sale are large enough to explain the gap", () => {
    // The gap of 8 is cash moved into assets held for sale of 50 under a company-specific tag.
    const facts = withChange(30);
    facts.AssetsOfDisposalGroupIncludingDiscontinuedOperation = [at("2025-12-31", 50)];
    expect(codes(facts)).toEqual(expect.arrayContaining(["cash-flow-held-for-sale"]));
    expect(codes(facts)).not.toContain("cash-flow-does-not-sum");
    facts.AssetsOfDisposalGroupIncludingDiscontinuedOperation = [at("2025-12-31", 5)];
    expect(codes(facts)).toContain("cash-flow-does-not-sum");
  });
});

describe("a restatement that only flips the sign", () => {
  const filed = (year: number) => ({ accn: `0000000001-${String(year).slice(2)}-000001`, form: "10-K", filed: `${year}-02-15`, fy: year - 1, fp: "FY" });
  const investing = (rows: { val: number; year: number }[]) => {
    const facts = baseFacts();
    facts.NetCashProvidedByUsedInInvestingActivities!.push(
      ...rows.map(({ val, year }) => ({ start: "2025-01-01", end: "2025-12-31", val, ...filed(year) })),
    );
    return value(build(facts).annual.cashFlowStatements[1]!.investingCashFlow);
  };

  it("is outvoted by the filings that state the other sign", () => {
    // −52 in the 2026 and 2027 10-Ks; +52 in the 2028 10-K.
    expect(investing([{ val: -52, year: 2027 }, { val: 52, year: 2028 }])).toBe(-52);
  });

  it("wins when it is not outnumbered, and a real restatement always does", () => {
    expect(investing([{ val: 52, year: 2028 }])).toBe(52);
    expect(investing([{ val: -52, year: 2027 }, { val: -60, year: 2028 }])).toBe(-60);
  });
});

describe("a restatement a thousand times larger", () => {
  const filed = (year: number) => ({ accn: `0000000001-${String(year).slice(2)}-000001`, form: "10-K", filed: `${year}-02-15`, fy: year - 1, fp: "FY" });
  const depreciation = (rows: { val: number; year: number }[]) => {
    const facts = baseFacts();
    facts.DepreciationDepletionAndAmortization!.push(...rows.map(({ val, year }) => ({ start: "2025-01-01", end: "2025-12-31", val, ...filed(year) })));
    return build(facts).annual.cashFlowStatements[1]!.depreciationAndAmortization!;
  };

  it("is a scale slip when the other filings outnumber it (Coherent's fiscal 2023 D&A, 681.7m re-tagged as 681,687m)", () => {
    // 40 in the 2026 and 2027 10-Ks; 40,000 in the 2028 10-K.
    const da = depreciation([{ val: 40, year: 2027 }, { val: 40_000, year: 2028 }]);
    expect(da.value).toBe(40);
    expect(da.source.kind === "reported" && da.source.note).toMatch(/1,000 times larger, a scale slip/);
  });

  it("stands when it is not outnumbered, and a restatement by any other factor always does", () => {
    expect(depreciation([{ val: 40_000, year: 2028 }]).value).toBe(40_000);
    expect(depreciation([{ val: 40, year: 2027 }, { val: 400, year: 2028 }]).value).toBe(400);
  });
});

describe("the minority holders' share of profit", () => {
  const reported = (value: number, tag: string): SourcedValue => ({ value, source: { kind: "reported", taxonomy: "us-gaap", tag, filing: 0, start: "2023-01-01", end: "2023-12-31" } });
  const lines = (share: number, profit: number | null, netIncome = 2_181e6) => ({
    revenue: reported(14_814e6, "Revenues"),
    netIncome: reported(netIncome, "NetIncomeLoss"),
    minorityShareOfProfit: reported(share, "NetIncomeLossAttributableToNoncontrollingInterest"),
    ...(profit === null ? {} : { _profitLoss: reported(profit, "ProfitLoss") }),
  });
  const warnings: string[] = [];
  const warn = (code: string) => void warnings.push(code);

  it("is none when the tag holds the whole of net income and profit including the minorities is net income (Keurig Dr Pepper's 2023)", () => {
    const kdp = lines(2_181e6, 2_181e6);
    expect(tieMinorityShare(kdp, warn)).toBe(true);
    expect(kdp.minorityShareOfProfit).toMatchObject({ value: 0, source: { kind: "derived", formula: expect.stringContaining("(2,181m) does not tie") } });
    expect(warnings).toContain("minority-share-corrected");
  });

  it("is none when it equals net income and there is no profit figure to tie to", () => {
    const alone = lines(2_181e6, null);
    expect(tieMinorityShare(alone, warn)).toBe(true);
    expect(alone.minorityShareOfProfit.value).toBe(0);
  });

  it("is kept when it ties, or misses by a few millions (redeemable minorities, rounding)", () => {
    expect(tieMinorityShare(lines(60e6, 2_241e6), warn)).toBe(false);
    expect(tieMinorityShare(lines(60e6, 2_260e6), warn)).toBe(false);
    expect(tieMinorityShare({ ...lines(60e6, 2_241e6), minorityShareOfProfit: derived(60e6, "worked out") }, warn)).toBe(false);
  });
});

describe("a first quarter of sixteen weeks", () => {
  // Kroger-style: quarter ends moved to 22 April (112 days), 15 July and 7 October; the dates only.
  const moved: Record<string, string> = { "03-31": "04-22", "04-01": "04-23", "06-30": "07-15", "07-01": "07-16", "09-30": "10-07" };
  const move = (date: string) => `${date.slice(0, 5)}${moved[date.slice(5)] ?? date.slice(5)}`;

  it("is placed, so the quarters after it can be found", () => {
    const facts = baseFacts();
    for (const tag of Object.keys(facts)) {
      facts[tag] = facts[tag]!.map((row) => ({ ...row, end: move(row.end), ...(row.start ? { start: move(row.start) } : {}) }));
    }
    const company = build(facts);
    expect(quarterIncome(company, "Q1 2025").revenue).toMatchObject({ value: 250, source: { start: "2025-01-01", end: "2025-04-22" } });
    expect(value(quarterIncome(company, "Q2 2025").revenue)).toBe(270);
  });
});

describe("last twelve months after a change of quarter ends", () => {
  it("takes last year's figure for the same months, not last year's quarter", () => {
    // FedEx-style: 2026's first period runs four months to 30 April (430). The 10-Q also gives
    // January to April 2025 (360); last year's first quarter ended 31 March (250).
    const facts = baseFacts();
    for (const tag of Object.keys(facts)) facts[tag] = facts[tag]!.filter((row) => !row.end.startsWith("2026"));
    const tenQ = { accn: "0000000001-26-000011", form: "10-Q", filed: "2026-06-01", fy: 2026, fp: "Q1" };
    facts.Revenues!.push(
      { start: "2026-02-01", end: "2026-04-30", val: 330, ...tenQ },
      { start: "2026-01-01", end: "2026-04-30", val: 430, ...tenQ },
      { start: "2025-01-01", end: "2025-04-30", val: 360, ...tenQ },
    );
    // 1,120 + 430 − 360 = 1,190, not 1,120 + 430 − 250 = 1,300 (thirteen months).
    expect(value(build(facts).ltm.incomeStatement!.revenue)).toBe(1190);
  });
});

describe("the minorities' share of profit and preferred dividends", () => {
  it("finds no minority share where profit equals net income to the parent, preferred dividends or not (CME)", () => {
    const facts = baseFacts();
    facts.ProfitLoss = yearOf(2025, [27, 30, 33, 36]);
    facts.PreferredStockDividendsIncomeStatementImpact = yearOf(2025, [1, 1, 1, 1]);
    const year = build(facts).annual.incomeStatements.at(-1)!;
    expect(value(year.netIncome)).toBe(126);
    expect(year.minorityShareOfProfit).toBeNull();
  });

  it("keeps the tagged share and the printed common figure where other charges go to common holders (Invesco)", () => {
    const facts = baseFacts();
    delete facts.NetIncomeLoss;
    // Profit 200m; minorities 10m, preferred dividends 20m and a 70m premium on preferred shares bought back: 100m to common.
    facts.ProfitLoss = yearOf(2025, [50e6, 50e6, 50e6, 50e6]);
    facts.NetIncomeLossAttributableToNoncontrollingInterest = yearOf(2025, [2.5e6, 2.5e6, 2.5e6, 2.5e6]);
    facts.PreferredStockDividendsAndOtherAdjustments = yearOf(2025, [5e6, 5e6, 5e6, 5e6]);
    facts.NetIncomeLossAvailableToCommonStockholdersBasic = yearOf(2025, [25e6, 25e6, 25e6, 25e6]);
    const year = build(facts).annual.incomeStatements.at(-1)!;
    expect(value(year.minorityShareOfProfit)).toBe(10e6);
    expect(value(year.netIncome)).toBe(100e6);
  });
});

describe("depreciation and amortization only the annual report states", () => {
  it("lets the year's figure stand for the twelve months, as Erie Indemnity's 10-Qs carry none", () => {
    const facts = baseFacts();
    facts.DepreciationDepletionAndAmortization = facts.DepreciationDepletionAndAmortization!.filter((row) => row.start?.endsWith("-01-01") && row.end.endsWith("-12-31"));
    const company = build(facts);
    const da = company.ltm.incomeStatement!.depreciationAndAmortization;
    expect(value(da)).toBe(40);
    expect(da!.source.kind).toBe("derived");
    expect(company.ltm.incomeStatement!.ebitda).not.toBeNull();
  });
});

describe("depreciation and amortization: the cash flow add-back", () => {
  // The base company tags DepreciationDepletionAndAmortization of 40 for 2025 (10 a quarter).
  const fy = (val: number) => yearToDateOnly(yearOf(2025, [val / 4, val / 4, val / 4, val / 4]));
  const da = (facts: Facts) => {
    const company = build(facts);
    return { income: company.annual.incomeStatements[1]!, cashFlow: company.annual.cashFlowStatements[1]! };
  };

  it("takes the largest D&A tag, as McDonald's tags its income statement line 457 and its add-back 2,199", () => {
    const facts = baseFacts();
    facts.DepreciationAndAmortization = fy(200);
    const { income, cashFlow } = da(facts);
    expect(value(cashFlow.depreciationAndAmortization)).toBe(200);
    // Both statements read the add-back, so EBITDA is operating income 184 + 200.
    expect(value(income.depreciationAndAmortization)).toBe(200);
    expect(value(income.ebitda)).toBe(184 + 200);
  });

  it("adds depreciation and amortization of intangibles when together they exceed the tagged total", () => {
    const facts = baseFacts();
    facts.Depreciation = fy(36);
    facts.AmortizationOfIntangibleAssets = fy(80);
    expect(da(facts).cashFlow.depreciationAndAmortization).toMatchObject({ value: 116, source: { kind: "derived" } });
    // Rounded parts a little above the total (Apple's 8.7 + 4.9 billion against 13.4) do not replace it.
    facts.Depreciation = fy(32);
    facts.AmortizationOfIntangibleAssets = fy(9.6);
    expect(da(facts).cashFlow.depreciationAndAmortization).toMatchObject({ value: 40, source: { kind: "reported" } });
  });

  it("adds intangible amortization to a total smaller than it, which cannot include it (Jacobs)", () => {
    const facts = baseFacts();
    facts.AmortizationOfIntangibleAssets = fy(60);
    expect(value(da(facts).cashFlow.depreciationAndAmortization)).toBe(40 + 60);
    facts.AmortizationOfIntangibleAssets = fy(12); // smaller than the total: inside it
    expect(value(da(facts).cashFlow.depreciationAndAmortization)).toBe(40);
  });

  it("adds depreciation in cost of sales larger than the total (United Rentals' rental fleet)", () => {
    const facts = baseFacts();
    facts.CostOfGoodsAndServicesSoldDepreciationAndAmortization = fy(240);
    expect(value(da(facts).cashFlow.depreciationAndAmortization)).toBe(280);
    // A little larger than the total (Home Depot's 4,059 against 3,514) is not taken as outside it.
    facts.CostOfGoodsAndServicesSoldDepreciationAndAmortization = fy(48);
    expect(value(da(facts).cashFlow.depreciationAndAmortization)).toBe(40);
  });

  it("takes the larger of the note's intangible amortization and the cash flow add-back (Garmin, Tyson, Intuit)", () => {
    const facts = baseFacts();
    facts.Depreciation = fy(36);
    facts.AmortizationOfIntangibleAssets = fy(20);
    facts.AdjustmentForAmortization = fy(24);
    // 36 + 24 = 60, more than 5% above the tagged total of 40.
    expect(value(da(facts).cashFlow.depreciationAndAmortization)).toBe(60);
    facts.AmortizationOfIntangibleAssets = fy(28);
    expect(value(da(facts).cashFlow.depreciationAndAmortization)).toBe(64);
  });

  it("reads D&A tagged only as charged to cost of sales as the total (PSEG)", () => {
    const facts = baseFacts();
    delete facts.DepreciationDepletionAndAmortization;
    facts.CostOfGoodsAndServicesSoldDepreciationAndAmortization = fy(48);
    expect(da(facts).cashFlow.depreciationAndAmortization).toMatchObject({ value: 48, source: { kind: "derived" } });
    expect(value(da(facts).income.depreciationAndAmortization)).toBe(48);
  });

  it("reads D&A tagged only as not separately disclosed (Veeva)", () => {
    const facts = baseFacts();
    delete facts.DepreciationDepletionAndAmortization;
    facts.OtherDepreciationAndAmortization = fy(36);
    expect(value(da(facts).cashFlow.depreciationAndAmortization)).toBe(36);
  });
});

describe("short-term debt without counting anything twice", () => {
  const sheet = (facts: Facts) => build(facts).annual.balanceSheets[1]!;
  const debtFacts = (tags: Record<string, number>): Facts => {
    const facts = baseFacts();
    delete facts.CommercialPaper;
    delete facts.LongTermDebtCurrent;
    for (const [tag, val] of Object.entries(tags)) facts[tag] = [at("2025-12-31", val)];
    return facts;
  };

  it("counts once a current portion also tagged as short-term borrowings (AMD, IBM, Marvell, Devon)", () => {
    const balance = sheet(debtFacts({ ShortTermBorrowings: 30, LongTermDebtCurrent: 30 }));
    expect(value(balance.shortTermDebt)).toBe(30);
    expect(value(balance.totalDebt)).toBe(330);
  });

  it("takes short-term borrowings alone when they are commercial paper plus the current portion (Analog Devices)", () => {
    // 40 against 10 + 30; within 3% counts as the total.
    expect(value(sheet(debtFacts({ ShortTermBorrowings: 40, CommercialPaper: 10, LongTermDebtCurrent: 30 })).shortTermDebt)).toBe(40);
    // One figure up to 1.5% above another is the same debt (GE HealthCare's 508 against 502).
    expect(value(sheet(debtFacts({ ShortTermBorrowings: 40.5, LongTermDebtCurrent: 40 })).shortTermDebt)).toBe(40.5);
  });

  it("keeps borrowings and a current portion that are different debts, and the borrowings' parts once", () => {
    expect(value(sheet(debtFacts({ ShortTermBorrowings: 50, CommercialPaper: 20, LongTermDebtCurrent: 45 })).shortTermDebt)).toBe(95);
  });

  it("takes the line that totals the others when the current-debt tag holds only a part (Parker-Hannifin)", () => {
    // Current debt 70 is the current portion only; 175 = 70 + commercial paper 100 (within 3%).
    const balance = sheet(debtFacts({ DebtCurrent: 70, CommercialPaper: 100, LongTermDebtAndCapitalLeaseObligationsCurrent: 175 }));
    expect(value(balance.shortTermDebt)).toBe(175);
  });

  it("keeps a reported current-debt total, even 0, against a single figure near it (Illinois Tool Works, McDonald's)", () => {
    expect(value(sheet(debtFacts({ DebtCurrent: 1267, CommercialPaper: 1300 })).shortTermDebt)).toBe(1267);
    expect(value(sheet(debtFacts({ DebtCurrent: 0, CommercialPaper: 79 })).shortTermDebt)).toBe(0);
  });

  it("adds notes payable and bank loans to the current portion (Consolidated Edison, Waters)", () => {
    expect(value(sheet(debtFacts({ NotesPayableCurrent: 150, LoansPayableToBankCurrent: 50, LongTermDebtCurrent: 25 })).shortTermDebt)).toBe(225);
  });

  it("takes the current portion from the long-term total when no current debt is tagged (Targa)", () => {
    const facts = debtFacts({});
    facts.LongTermDebt = [at("2025-12-31", 320)];
    const balance = sheet(facts);
    expect(value(balance.shortTermDebt)).toBe(20);
    expect(value(balance.totalDebt)).toBe(320);
  });

  it("adds notes payable larger than the short-term borrowings beside them, not inside them (Omnicom)", () => {
    // 50 cannot be part of 10 of borrowings: Omnicom's current portion, tagged notes payable, beside its borrowings.
    expect(value(sheet(debtFacts({ ShortTermBorrowings: 10, NotesPayableCurrent: 50 })).shortTermDebt)).toBe(60);
    // Commercial paper larger than the borrowings may be classed as long-term debt (Anthem): left out, as before.
    expect(value(sheet(debtFacts({ ShortTermBorrowings: 10, CommercialPaper: 50 })).shortTermDebt)).toBe(10);
  });

  it("adds the current portion a long-term total holds beyond the non-current debt and the borrowings (Snap-on)", () => {
    // Long-term debt of 350 including its current portion, 300 non-current and 10 of notes payable: 40 is due within a year.
    const balance = sheet(debtFacts({ NotesPayableCurrent: 10, LongTermDebt: 350 }));
    expect(value(balance.shortTermDebt)).toBe(50);
    expect(value(balance.totalDebt)).toBe(350);
    expect(balance.shortTermDebt!.source).toMatchObject({ kind: "derived", formula: expect.stringContaining("current portion of long-term debt") });
    // A total the current liabilities have no room for is another figure (Netflix's 21,857m against 15,809m non-current).
    expect(value(sheet(debtFacts({ NotesPayableCurrent: 10, LongTermDebt: 600 })).shortTermDebt)).toBe(10);
    // A current portion tagged on the balance sheet is never added to.
    expect(value(sheet(debtFacts({ NotesPayableCurrent: 10, LongTermDebtCurrent: 5, LongTermDebt: 350 })).shortTermDebt)).toBe(15);
  });

  it("adds next year's maturities from the 10-K's table when no current portion is tagged (Caterpillar)", () => {
    const ladder = (next: number, later: number[] = []): Record<string, number> => {
      const tags: Record<string, number> = { ShortTermBorrowings: 10, LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths: next };
      const rungs = ["InYearTwo", "InYearThree", "InYearFour", "InYearFive", "AfterYearFive"];
      later.forEach((amount, i) => (tags[`LongTermDebtMaturitiesRepaymentsOfPrincipal${rungs[i]}`] = amount));
      return tags;
    };
    const balance = sheet(debtFacts(ladder(40)));
    expect(value(balance.shortTermDebt)).toBe(50);
    expect(value(balance.totalDebt)).toBe(350);
    expect(balance.shortTermDebt!.source).toMatchObject({ formula: expect.stringContaining("LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths") });
    // The full table sums to the non-current debt plus next year's: next year's is outside the long-term debt.
    expect(value(sheet(debtFacts(ladder(40, [60, 60, 60, 60, 60]))).shortTermDebt)).toBe(50);
    // It sums to the non-current debt alone: next year's is inside it, classed as long-term (AutoZone, O'Reilly).
    expect(value(sheet(debtFacts(ladder(40, [50, 50, 50, 50, 60]))).shortTermDebt)).toBe(10);
    // Next year's maturities no larger than the short-term debt are already in it (Motorola Solutions).
    expect(value(sheet(debtFacts(ladder(10))).shortTermDebt)).toBe(10);
  });

  it("leaves a balance sheet with no short-term debt at all to its own tags, not the maturity table (Zoetis)", () => {
    const facts = debtFacts({ LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths: 40 });
    facts.LongTermDebt = [at("2025-12-31", 300)];
    expect(value(sheet(facts).totalDebt)).toBe(300);
  });

  it("takes debt including finance leases when the balance sheet shows them with it (Generac)", () => {
    const facts = debtFacts({ LongTermDebtCurrent: 12, LongTermDebtAndCapitalLeaseObligationsCurrent: 22, LongTermDebtAndCapitalLeaseObligations: 310 });
    const balance = sheet(facts);
    expect(value(balance.shortTermDebt)).toBe(22);
    expect(value(balance.longTermDebt)).toBe(310);
  });
});

describe("earnings per share when the filing does not tag it", () => {
  it("is net income to common ÷ the share count (Monster tags its EPS under its own name)", () => {
    const facts = baseFacts();
    // 2025 net income is 27 + 30 + 33 + 36 = 126; 63 shares diluted, 60 basic.
    const shares = (val: number) => [period("2025-01-01", "2025-12-31", val)];
    const income = build(facts, {
      WeightedAverageNumberOfDilutedSharesOutstanding: { shares: shares(63) },
      WeightedAverageNumberOfSharesOutstandingBasic: { shares: shares(60) },
    }).annual.incomeStatements[1]!;
    expect(income.epsDiluted).toMatchObject({ value: 2, source: { kind: "derived" } });
    expect(value(income.eps)).toBe(2.1);
  });

  it("is left as tagged when the filing tags it", () => {
    const shares = (val: number) => [period("2025-01-01", "2025-12-31", val)];
    const income = build(baseFacts(), {
      WeightedAverageNumberOfDilutedSharesOutstanding: { shares: shares(63) },
      EarningsPerShareDiluted: { "USD/shares": [period("2025-01-01", "2025-12-31", 1.99)] },
    }).annual.incomeStatements[1]!;
    expect(income.epsDiluted).toMatchObject({ value: 1.99, source: { kind: "reported" } });
  });
});

describe("net income when NetIncomeLoss is not tagged", () => {
  const income = (facts: Facts) => build(facts).annual.incomeStatements[1]!;
  const fy = (val: number) => [period("2025-01-01", "2025-12-31", val)];

  it("is profit less the minority holders' share (Bloom Energy)", () => {
    const facts = baseFacts();
    delete facts.NetIncomeLoss;
    facts.ProfitLoss = fy(130);
    facts.NetIncomeLossAttributableToNoncontrollingInterest = fy(4);
    expect(income(facts).netIncome).toMatchObject({ value: 126, source: { kind: "derived" } });
  });

  it("is profit less minority holders and preferred dividends, not the two-class EPS numerator (Occidental)", () => {
    const facts = baseFacts();
    delete facts.NetIncomeLoss;
    facts.ProfitLoss = fy(130);
    facts.NetIncomeLossAttributableToNoncontrollingInterest = fy(4);
    facts.PreferredStockDividendsAndOtherAdjustments = fy(20);
    facts.NetIncomeLossAvailableToCommonStockholdersBasic = fy(103);
    const statement = income(facts);
    expect(value(statement.netIncome)).toBe(106);
    expect(value(statement.minorityShareOfProfit)).toBe(4);
  });
});

describe("other tags", () => {
  it("reads capital expenditure tagged as capital improvements or construction (Corning, Consolidated Edison)", () => {
    for (const tag of ["PaymentsForCapitalImprovements", "PaymentsForConstructionInProcess", "PaymentsToAcquireOtherProductiveAssets"]) {
      const facts = baseFacts();
      delete facts.PaymentsToAcquirePropertyPlantAndEquipment;
      facts[tag] = yearToDateOnly(yearOf(2025, [10, 12, 14, 16]));
      expect(value(build(facts).annual.cashFlowStatements[1]!.capitalExpenditure), tag).toBe(-52);
    }
  });

  it("reads cash before restricted cash when that is the only cash tag on the balance sheet (Mondelez)", () => {
    const facts = baseFacts();
    delete facts.CashAndCashEquivalentsAtCarryingValue;
    facts.CashAndCashEquivalentsAtCarryingValueIncludingDiscontinuedOperations = [at("2025-12-31", 120)];
    facts.CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents = [at("2025-12-31", 125)];
    expect(value(build(facts).annual.balanceSheets[1]!.cashAndCashEquivalents)).toBe(120);
  });

  it("takes shareholders' equity net of minority interests tagged as other minority interests (WEC)", () => {
    const facts = baseFacts();
    delete facts.StockholdersEquity;
    facts.StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest = [at("2025-12-31", 520)];
    facts.OtherMinorityInterests = [at("2025-12-31", 20)];
    expect(value(build(facts).annual.balanceSheets[1]!.totalStockholdersEquity)).toBe(500);
  });
});

describe("a business held for sale and insurance reserves on the balance sheet", () => {
  it("reads the current assets and liabilities of a business held for sale, and the largest insurance reserve tag", () => {
    const company = build({
      ...baseFacts(),
      AssetsOfDisposalGroupIncludingDiscontinuedOperationCurrent: [at("2025-12-31", 60), at("2026-09-30", 0)],
      LiabilitiesOfDisposalGroupIncludingDiscontinuedOperationCurrent: [at("2025-12-31", 15)],
      LiabilityForFuturePolicyBenefits: [at("2025-12-31", 70), at("2026-09-30", 65)],
      LiabilityForFuturePolicyBenefitsAndUnpaidClaimsAndClaimsAdjustmentExpense: [at("2025-12-31", 75), at("2026-09-30", 68)],
    });
    const year = company.annual.balanceSheets.at(-1)!;
    expect(value(year.assetsHeldForSale)).toBe(60);
    expect(value(year.liabilitiesHeldForSale)).toBe(15);
    expect(value(year.insuranceReserves)).toBe(75);
    expect(value(company.ltm.balanceSheet!.assetsHeldForSale)).toBe(0);
    expect(value(company.ltm.balanceSheet!.insuranceReserves)).toBe(68);
  });
});

describe("interest paid, its 10-Qs under another tag (round twelve)", () => {
  const withPaid = (quarterlyTag: "InterestPaid" | "InterestPaidNet", comparative: boolean) => {
    const facts = baseFacts();
    delete facts.InterestExpense;
    facts.InterestPaidNet = [period("2025-01-01", "2025-12-31", 100), period("2025-01-01", "2025-09-30", 70)];
    const quarterly = [period("2026-01-01", "2026-09-30", 95), ...(comparative ? [period("2025-01-01", "2025-09-30", 70)] : [])];
    facts[quarterlyTag] = [...(facts[quarterlyTag] ?? []), ...quarterly];
    return build(facts);
  };

  it("rolls the twelve months forward across the tags where last year's nine months agree under both", () => {
    const company = withPaid("InterestPaid", true);
    expect(value(company.ltm.incomeStatement!.interestExpense)).toBe(125);
  });

  it("keeps the year's figure, labelled, where the quarters cannot be rolled forward on one basis", () => {
    const company = withPaid("InterestPaid", false);
    const interest = company.ltm.incomeStatement!.interestExpense;
    expect(value(interest)).toBe(100);
  });
});

describe("equity a later filing restated alone (Aflac's LDTI restatement of 2021)", () => {
  // The 2024 balance sheet as first filed: assets 1,000 = liabilities 600 + equity 400. A 2026 10-K's statement of
  // equity restates equity at 2024-12-31 for an accounting change (300, retained earnings 150) but no later filing
  // restates that date's assets or liabilities, so the restated equity leaves the sheet 100 short.
  const original = { accn: "0000000001-25-000001", form: "10-K", filed: "2025-02-15", fy: 2024, fp: "FY" };
  const restating = { accn: "0000000001-26-000001", form: "10-K", filed: "2026-02-15", fy: 2025, fp: "FY" };
  const restated = (equity: number, retained: number): Facts => {
    const facts = baseFacts();
    facts.Liabilities = [{ end: "2024-12-31", val: 600, ...original }, ...facts.Liabilities!];
    facts.StockholdersEquity = [{ end: "2024-12-31", val: equity, ...original }, { end: "2024-12-31", val: 300, ...restating }, ...facts.StockholdersEquity!];
    facts.RetainedEarningsAccumulatedDeficit = [{ end: "2024-12-31", val: retained, ...original }, { end: "2024-12-31", val: 150, ...restating }];
    return facts;
  };
  const accession = (company: ReturnType<typeof build>, sourced: SourcedValue | null): string | null =>
    sourced?.source.kind === "reported" ? company.filings[sourced.source.filing]!.accession : null;

  it("takes the date's equity section from the filing whose face balance sheet gives total liabilities and equity", () => {
    const company = build(restated(400, 250));
    const sheet = company.annual.balanceSheets[0]!;
    expect(value(sheet.totalStockholdersEquity)).toBe(400);
    expect(value(sheet.retainedEarnings)).toBe(250);
    expect(accession(company, sheet.totalStockholdersEquity)).toBe(original.accn);
    expect(company.warnings).not.toContainEqual(expect.objectContaining({ code: "balance-sheet-does-not-balance", period: "FY2024" }));
  });

  it("keeps the restated equity when the original filing's does not balance either", () => {
    const company = build(restated(450, 250));
    const sheet = company.annual.balanceSheets[0]!;
    expect(value(sheet.totalStockholdersEquity)).toBe(300);
    expect(accession(company, sheet.totalStockholdersEquity)).toBe(restating.accn);
  });

  it("leaves a date that balances on the latest figures as it is", () => {
    const company = build(baseFacts());
    expect(value(company.annual.balanceSheets[1]!.totalStockholdersEquity)).toBe(500);
  });
});
