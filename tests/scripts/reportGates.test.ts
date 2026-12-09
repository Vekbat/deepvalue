import { describe, expect, it, vi } from "vitest";
import { balanceSheet, cashFlowStatement, incomeStatement } from "@/engines/shared/financials";
import type { CompanyFinancials, DataWarning, SourcedBalanceSheet, SourcedIncomeStatement, SourcedValue } from "@/data/model";
import { dataGates } from "../../scripts/universe/gates";

/**
 * The universe report's data gates on a made-up company: five fiscal years and eight quarters,
 * every line a round figure, balance sheets that balance.
 */

const v = (value: number): SourcedValue => ({ value, source: { kind: "derived", formula: "made up for the test" } });
const sourced = <T,>(statement: object, values: Record<string, number | null>): T => {
  const out: Record<string, unknown> = { ...statement };
  for (const key of Object.keys(statement)) if (!["date", "period", "fiscalYear"].includes(key)) out[key] = null;
  for (const [key, value] of Object.entries(values)) out[key] = value === null ? null : v(value);
  return out as unknown as T;
};
const income = (date: string, period: "FY" | "Q1" | "Q2" | "Q3" | "Q4" | "LTM", fiscalYear: number) =>
  sourced<SourcedIncomeStatement>(incomeStatement({ date, period, fiscalYear }), { revenue: 1000, operatingIncome: 100, netIncome: 80, weightedAverageSharesOutDiluted: 10, epsDiluted: 8 });
const sheet = (date: string, fiscalYear: number, values: Record<string, number | null> = {}) =>
  sourced<SourcedBalanceSheet>(balanceSheet({ date, period: "FY", fiscalYear }), {
    totalAssets: 1000, totalLiabilities: 600, totalStockholdersEquity: 400, cashAndCashEquivalents: 50, totalDebt: 200, ...values,
  });

function company(
  options: { quarterEnds?: string[]; sheets?: Record<number, Record<string, number | null>>; warnings?: DataWarning[]; latestFiledPeriod?: string } = {},
): CompanyFinancials {
  const years = [2021, 2022, 2023, 2024, 2025];
  const quarterEnds = options.quarterEnds ?? ["2024-03-31", "2024-06-30", "2024-09-30", "2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31"];
  return {
    identity: { ticker: "TEST", cik: "0000000001", name: "Test", sic: "3571", sicDescription: null, exchange: null, fiscalYearEnd: "1231" },
    currency: "USD",
    filings: [],
    annual: {
      incomeStatements: years.map((y) => income(`${y}-12-31`, "FY", y)),
      balanceSheets: years.map((y) => sheet(`${y}-12-31`, y, options.sheets?.[y])),
      cashFlowStatements: years.map((y) => cashFlowStatement({ date: `${y}-12-31`, period: "FY", fiscalYear: y })) as never,
    },
    quarterly: {
      incomeStatements: quarterEnds.map((d, i) => income(d, (["Q1", "Q2", "Q3", "Q4"] as const)[i % 4]!, Number(d.slice(0, 4)))),
      balanceSheets: [],
      cashFlowStatements: [],
    },
    ltm: { incomeStatement: income("2025-12-31", "LTM", 2025), balanceSheet: null, cashFlowStatement: null },
    warnings: options.warnings ?? [],
    source: { provider: "sec-edgar", retrievedAt: "2026-12-08T00:00:00Z", ...(options.latestFiledPeriod ? { latestFiledPeriod: options.latestFiledPeriod } : {}) },
  };
}

describe("history gate", () => {
  it("passes five years and eight quarters that are up to date", () => {
    expect(dataGates(company({ latestFiledPeriod: "2025-12-31" })).history).toEqual({ pass: true });
  });

  it("allows a 16-week quarter but not a four-month period", () => {
    // 112 days from 2025-03-31 to 2025-07-21; 122 days from 2025-09-30 to 2026-01-30.
    const sixteenWeeks = ["2024-03-31", "2024-06-30", "2024-09-30", "2024-12-31", "2025-03-31", "2025-07-21", "2025-10-13", "2025-12-31"];
    const fourMonths = ["2024-06-30", "2024-09-30", "2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2026-01-30", "2026-04-30"];
    expect(dataGates(company({ quarterEnds: sixteenWeeks })).history.pass).toBe(true);
    expect(dataGates(company({ quarterEnds: fourMonths })).history).toMatchObject({ pass: false, detail: expect.stringContaining("(gaps)") });
  });

  it("fails a company whose data stops short of its latest 10-Q", () => {
    expect(dataGates(company({ latestFiledPeriod: "2026-03-31" })).history).toEqual({
      pass: false,
      detail: "5 fiscal years, 8 quarters; latest filed period 2026-03-31 not in data (data ends 2025-12-31)",
    });
  });
});

describe("balance gate", () => {
  it("counts temporary equity with liabilities and equity", () => {
    // 1,000 = 550 + 50 of redeemable preferred + 400
    expect(dataGates(company({ sheets: { 2025: { totalLiabilities: 550, temporaryEquity: 50 } } })).balance.pass).toBe(true);
    expect(dataGates(company({ sheets: { 2025: { totalLiabilities: 550 } } })).balance).toMatchObject({ pass: false, detail: "FY2025 does not balance" });
  });

  it("skips a year the company printed no balance sheet for, as long as two years remain", () => {
    const empty = { totalAssets: null, totalLiabilities: null, totalStockholdersEquity: 0 };
    expect(dataGates(company({ sheets: { 2021: empty } })).balance.pass).toBe(true);
    expect(dataGates(company({ sheets: { 2021: empty, 2022: empty, 2023: empty, 2024: empty } })).balance).toMatchObject({ pass: false, detail: "1 balance sheets" });
  });
});

describe("shares gate", () => {
  const warning = (code: string): DataWarning => ({ code, severity: "warning", message: "made up for the test", period: "FY2025" });

  it("fails only on a share count the mapping found inconsistent", () => {
    expect(dataGates(company({ warnings: [warning("eps-numerator-differs")] })).shares.pass).toBe(true);
    expect(dataGates(company({ warnings: [warning("share-count-inconsistent")] })).shares).toMatchObject({ pass: false, detail: expect.stringContaining("FY2025") });
  });
});

// The report loads the workspace, which is server-only; the bridge check is pure.
vi.mock("server-only", () => ({}));

describe("the equity bridge check", async () => {
  const { bridgeFlag } = await import("../../scripts/universe/report");
  const settings = { netDebt: 1500, otherAdjustments: 0, preferredEquity: 0, pensionDeficit: 0, leaseLiabilities: 2200, minorityInterest: 0 } as Parameters<typeof bridgeFlag>[2];

  it("flags a bridge that takes off far more than net debt and the claims on the balance sheet (Live Nation's minorities at 300x)", () => {
    // Enterprise value 37,960 and equity value −54,274: 92,234 taken off against 1,500 + 1,878 + 2,200.
    expect(bridgeFlag(37960, -54274, settings, true, 1878)).toBe("equity bridge deducts 92,234m against 5,578m of net debt, minority book, preferred, pension and leases");
  });

  it("passes a bridge within a quarter of them, and one that takes off less", () => {
    expect(bridgeFlag(37960, 37960 - 6500, settings, true, 1878)).toBeNull();
    expect(bridgeFlag(37960, 37960 - 1500, settings, true, 1878)).toBeNull();
  });

  it("measures a company holding net cash against the cash it holds (CrowdStrike)", () => {
    const netCash = { ...settings, netDebt: -4620, leaseLiabilities: 77 };
    expect(bridgeFlag(-2323, -52268, netCash, true, 41)).toMatch(/^equity bridge deducts 49,945m against -4,502m/);
    expect(bridgeFlag(-2323, -2323 + 4500, netCash, true, 41)).toBeNull();
  });
});

describe("a spin-off whose years before the spin are its parent's segment", () => {
  const spinOff = (): CompanyFinancials => {
    const base = company({ warnings: [{ code: "segment-predecessor", severity: "info", message: "Years before the spin are the parent's segment." }] });
    // The segment's years have no net income, share count or balance sheet; the latest year end and the twelve months are the company's own.
    base.annual.incomeStatements = base.annual.incomeStatements.map((s) => ({ ...s, netIncome: null, weightedAverageSharesOutDiluted: null }));
    base.annual.balanceSheets = base.annual.balanceSheets.map((s, i) => (i < 4 ? sheet(s.date, s.fiscalYear, { totalAssets: null, totalLiabilities: null }) : s));
    base.ltm = { ...base.ltm, incomeStatement: { ...base.ltm.incomeStatement!, netIncome: null }, balanceSheet: sheet("2025-12-31", 2025) };
    return base;
  };

  it("fails only the history gate, saying why, so a note can explain it", () => {
    const gates = dataGates(spinOff());
    expect(gates.history).toMatchObject({ pass: false, detail: expect.stringContaining("parent's segment") });
    expect(Object.entries(gates).filter(([, g]) => !g.pass).map(([k]) => k)).toEqual(["history"]);
  });

  it("still needs the company's own share count and balance sheet", () => {
    const missing = spinOff();
    missing.ltm.incomeStatement = { ...missing.ltm.incomeStatement!, weightedAverageSharesOutDiluted: null };
    missing.ltm.balanceSheet = null;
    expect(dataGates(missing).keyLines).toMatchObject({ pass: false, detail: expect.stringContaining("LTM diluted shares") });
    expect(dataGates(missing).keyLines).toMatchObject({ pass: false, detail: expect.stringContaining("cash") });
  });
});
