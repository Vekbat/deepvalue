import { beforeAll, describe, expect, it, vi } from "vitest";
import { checkStatementExtraction, type CheckedStatements } from "@/ai/statementExtraction";
import { companyFromReport, NOTIONAL_SHARES, tickerFor } from "@/data/documents/build";
import { readReport } from "@/data/documents/read";
import { toHistoricalFinancials, type CompanyFinancials, type SourcedValue, type UploadedReport } from "@/data/model";
import { defaultInputs, evaluate } from "@/workspace/model";
import { estimateNote, figureSource } from "@/workspace/tables/statements";
import { correctAnswer, reportPdf } from "../fixtures/report";

vi.mock("server-only", () => ({}));

const REPORT: UploadedReport = { fileName: "harrow-finch-2025.pdf", format: "PDF", parts: 4, partsRead: 4, sha256: "0".repeat(64), model: "claude-sonnet-5-5" };
const M = 1_000_000;

let checked: CheckedStatements;
let company: CompanyFinancials;
beforeAll(async () => {
  const text = await readReport(reportPdf(), REPORT.fileName);
  checked = checkStatementExtraction(correctAnswer(), text);
  company = companyFromReport({ checked, report: REPORT, ticker: tickerFor(checked), readAt: "2026-12-08T10:00:00.000Z" });
});

const latest = <T,>(list: T[]): T => list[list.length - 1]!;
const value = (entry: SourcedValue | null | undefined): number | null => entry?.value ?? null;

describe("a company built from a report", () => {
  it("files the company under its initials when the report gives no ticker", () => {
    expect(company.identity.ticker).toBe("HF");
    expect(company.identity.name).toBe("Harrow & Finch plc");
    expect(company.identity.fiscalYearEnd).toBe("0331");
    expect(company.currency).toBe("GBP");
    expect(company.report?.fileName).toBe(REPORT.fileName);
  });

  it("holds the years oldest first, in whole currency units, with the app's signs", () => {
    const income = company.annual.incomeStatements;
    expect(income.map((statement) => statement.fiscalYear)).toEqual([2024, 2025]);
    const now = latest(income);
    expect(value(now.revenue)).toBe(1_250 * M);
    expect(value(now.costOfRevenue)).toBe(750 * M);
    expect(value(now.interestExpense)).toBe(25 * M);
    expect(value(now.epsDiluted)).toBeCloseTo(0.268, 10);
    expect(value(now.weightedAverageSharesOutDiluted)).toBeCloseTo(503.7 * M, 0);
    const cash = latest(company.annual.cashFlowStatements);
    expect(value(cash.capitalExpenditure)).toBe(-80 * M);
    expect(value(cash.dividendsPaid)).toBe(-45 * M);
  });

  it("carries each figure's page and passage to the sources panel", () => {
    const revenue = latest(company.annual.incomeStatements).revenue!;
    expect(revenue.source).toMatchObject({ kind: "document", location: "Page 2", label: "Revenue", quote: "Revenue 1,250.0 1,100.0" });
    expect(figureSource(company, revenue, "missing")).toMatchObject({ kind: "document", fileName: REPORT.fileName, location: "Page 2" });
    expect(latest(company.annual.incomeStatements).epsDiluted!.source).toMatchObject({ note: expect.stringContaining("pence") });
  });

  it("derives what the report does not print, by the same rules as for an SEC filer", () => {
    const income = latest(company.annual.incomeStatements);
    // Depreciation is printed on the cash flow statement only.
    expect(income.depreciationAndAmortization?.source.kind).toBe("document");
    expect(value(income.ebitda)).toBe(260 * M);
    expect(income.ebitda?.source.kind).toBe("derived");
    const balance = latest(company.annual.balanceSheets);
    expect(value(balance.totalDebt)).toBe(350 * M);
    expect(value(balance.netDebt)).toBe(255 * M);
    expect(value(latest(company.annual.cashFlowStatements).freeCashFlow)).toBe(90 * M);
  });

  it("runs the same checks, and says what is in another currency", () => {
    const codes = company.warnings.map((warning) => warning.code);
    expect(codes).not.toContain("cash-flow-does-not-sum");
    expect(codes).not.toContain("balance-sheet-does-not-balance");
    expect(codes).toContain("currency-not-usd");
    expect(codes).not.toContain("figures-left-out");
  });

  it("uses the latest year as the last twelve months, and has no quarters", () => {
    expect(company.ltm.incomeStatement?.period).toBe("LTM");
    expect(value(company.ltm.incomeStatement?.revenue)).toBe(1_250 * M);
    expect(company.quarterly.incomeStatements).toHaveLength(0);
  });

  it("opens in the models: defaults and every valuation compute", () => {
    const financials = toHistoricalFinancials(company);
    const reference = { riskFreeRate: 0.042, equityRiskPremium: 0.05, industryBeta: 1, industryDebtToEquity: 0.3 };
    const { inputs } = defaultInputs(financials, null, reference);
    const quote = { ticker: "HF", price: 4.1, marketCap: null, yearHigh: null, yearLow: null, asOf: "2026-12-08", source: "entered", manual: true };
    const results = evaluate(financials, quote, inputs);
    expect(Number.isFinite(results.dcf.base.impliedSharePrice)).toBe(true);
    expect(results.dcf.base.impliedSharePrice).toBeGreaterThan(0);
  });

  it("leaves out a figure that failed its check, and says how many", () => {
    const answer = correctAnswer();
    answer.rows[0]!.quote = "Turnover 1,250.0 1,100.0";
    return readReport(reportPdf(), REPORT.fileName).then((text) => {
      const partial = checkStatementExtraction(answer, text);
      const built = companyFromReport({ checked: partial, report: REPORT, ticker: "HF", readAt: "2026-12-08T10:00:00.000Z" });
      expect(latest(built.annual.incomeStatements).revenue).toBeNull();
      expect(built.warnings.find((warning) => warning.code === "figures-left-out")?.message).toMatch(/^2 of the/);
    });
  });

  describe("a private company, with no share count", () => {
    const withoutShares = (drop: string[]): Promise<CheckedStatements> => {
      const answer = correctAnswer();
      answer.rows = answer.rows.filter((row) => !drop.includes(row.line));
      return readReport(reportPdf(), REPORT.fileName).then((text) => checkStatementExtraction(answer, text));
    };
    const ALL_SHARES = ["income.weightedAverageSharesOut", "income.weightedAverageSharesOutDiluted", "income.eps", "income.epsDiluted"];

    it("is valued on 1 million notional shares, marked as an estimate, with a warning", async () => {
      const built = companyFromReport({ checked: await withoutShares(ALL_SHARES), report: REPORT, ticker: "HF", readAt: "2026-12-08T10:00:00.000Z" });
      for (const statement of built.annual.incomeStatements) expect(value(statement.weightedAverageSharesOutDiluted)).toBe(NOTIONAL_SHARES);
      expect(built.warnings.some((warning) => warning.code === "notional-shares")).toBe(true);
      expect(built.warnings.some((warning) => warning.code === "line-missing" && warning.line === "weightedAverageSharesOutDiluted")).toBe(false);
      const shares = latest(built.annual.incomeStatements).weightedAverageSharesOutDiluted!;
      expect(figureSource(built, shares, "", estimateNote([], "weightedAverageSharesOutDiluted", shares, null)).kind).toBe("estimated");

      // A value per share is then the equity value in millions.
      const financials = toHistoricalFinancials(built);
      const reference = { riskFreeRate: 0.042, equityRiskPremium: 0.05, industryBeta: 1, industryDebtToEquity: 0.3 };
      const results = evaluate(financials, null, defaultInputs(financials, null, reference).inputs);
      expect(results.dcf.base.impliedSharePrice).toBeCloseTo(results.dcf.base.equityValue, 6);
    });

    it("uses the basic count when only that is stated", async () => {
      const built = companyFromReport({
        checked: await withoutShares(["income.weightedAverageSharesOutDiluted", "income.epsDiluted"]),
        report: REPORT,
        ticker: "HF",
        readAt: "2026-12-08T10:00:00.000Z",
      });
      const shares = latest(built.annual.incomeStatements).weightedAverageSharesOutDiluted!;
      expect(shares.value).toBe(500 * M);
      expect(shares.source.kind).toBe("derived");
      expect(built.warnings.some((warning) => warning.code === "notional-shares")).toBe(false);
    });

    it("takes a count the analyst entered, for the latest year only", () => {
      const built = companyFromReport({ checked, report: REPORT, ticker: "HF", readAt: "2026-12-08T10:00:00.000Z", shares: 42 * M });
      const income = built.annual.incomeStatements;
      expect(value(latest(income).weightedAverageSharesOutDiluted)).toBe(42 * M);
      expect(latest(income).weightedAverageSharesOutDiluted!.source).toMatchObject({ kind: "derived", formula: expect.stringMatching(/^Entered on the upload page in place of the 503,700,000 shares/) });
      expect(value(income[0]!.weightedAverageSharesOutDiluted)).toBeCloseTo(504.5 * M, 0);
    });
  });
});

describe("debt printed only as a total", () => {
  it("takes total debt from the one figure a borrowings note prints", () => {
    // As in Unilever's note 15C: borrowings excluding leases, printed as a total only.
    const rows = checked.rows
      .filter((row) => !(row.statement === "balance" && (row.line === "shortTermDebt" || row.line === "longTermDebt")))
      .concat(
        checked.rows
          .filter((row) => row.statement === "balance" && row.line === "longTermDebt")
          .map((row) => ({ ...row, line: "_debtCombined", key: "balance._debtCombined" })),
      );
    const built = companyFromReport({ checked: { ...checked, rows }, report: REPORT, ticker: "HF", readAt: "2026-12-08T10:00:00.000Z" });
    const balance = latest(built.annual.balanceSheets);
    const printed = value(latest(company.annual.balanceSheets).longTermDebt);
    expect(printed).toBeGreaterThan(0);
    expect(value(balance.totalDebt)).toBe(printed);
    expect(balance.totalDebt?.source).toMatchObject({ kind: "derived", formula: "Reported total debt" });
    expect(value(balance.netDebt)).toBe(value(balance.totalDebt)! - value(balance.cashAndCashEquivalents)!);
    expect(built.warnings.map((w) => w.code)).not.toContain("long-term-debt-missing");
    expect(built.warnings.filter((w) => w.code === "line-missing").map((w) => w.line)).not.toContain("totalDebt");
  });
});
