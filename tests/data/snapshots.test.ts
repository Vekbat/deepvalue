import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials, type SourcedValue } from "@/data/model";
import { companyKind } from "@/data/kinds";
import { universeEntry } from "@/data/universe";
import { loadSnapshot, type CompanySnapshot } from "@/data/providers/demo";
import { resolveDataSources } from "@/data/sources";
import { calculateDCF, generateDefaultAssumptions } from "@/engines/dcf";
import { toDcfHistoricals } from "@/engines/dcf/fromFinancials";
import {
  calculateLBO,
  generateDefaultExit,
  generateDefaultOperating,
  generateDefaultTransaction,
} from "@/engines/lbo";

// The data sources are server-only; here they run on saved data in the test process.
vi.mock("server-only", () => ({}));

/**
 * Checks on the saved company data in src/data/demo/. These run with the
 * network switched off: if anything here needed a request, it would fail.
 */

const snapshots = new Map<string, CompanySnapshot>();
const value = (sourced: SourcedValue | null | undefined): number | null => sourced?.value ?? null;
const close = (a: number, b: number, relative: number): boolean =>
  Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b), 1) * relative;

beforeAll(async () => {
  vi.stubGlobal("fetch", () => {
    throw new Error("Network access attempted while reading saved data.");
  });
  for (const ticker of DEMO_TICKERS) snapshots.set(ticker, await loadSnapshot(ticker));
});

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("demo set", () => {
  it("has 25 companies, HCA among them", () => {
    expect(DEMO_TICKERS).toHaveLength(25);
    expect(DEMO_TICKERS).toContain("HCA");
  });

  it("contains no bank, insurer, REIT or holding company", () => {
    for (const ticker of DEMO_TICKERS) {
      const entry = universeEntry(ticker);
      expect(companyKind({ ticker, group: entry?.group, sic: snapshots.get(ticker)!.financials.identity.sic }), ticker).toBe("operating");
    }
  });
});

describe.each(DEMO_TICKERS)("%s snapshot", (ticker) => {
  const company = () => snapshots.get(ticker)!.financials;

  it("identifies the company", () => {
    const { identity, currency, source } = company();
    expect(identity.ticker).toBe(ticker);
    expect(identity.cik).toMatch(/^\d{10}$/);
    expect(identity.name.length).toBeGreaterThan(2);
    expect(identity.sic).toMatch(/^\d{4}$/);
    expect(currency).toBe("USD");
    expect(source.provider).toBe("sec-edgar");
  });

  it("has five consecutive fiscal years and eight consecutive quarters", () => {
    const years = company().annual.incomeStatements.map((s) => s.fiscalYear);
    expect(years).toHaveLength(5);
    years.forEach((year, i) => i > 0 && expect(year).toBe(years[i - 1]! + 1));

    const quarterDates = company().quarterly.incomeStatements.map((s) => s.date);
    expect(quarterDates).toHaveLength(8);
    quarterDates.forEach((date, i) => {
      if (i === 0) return;
      const days = (Date.parse(date) - Date.parse(quarterDates[i - 1]!)) / 86_400_000;
      // Thirteen weeks for most; Costco and PepsiCo run 12-12-12-16 week years. Never a four-month period.
      expect(days).toBeGreaterThanOrEqual(77);
      expect(days).toBeLessThanOrEqual(120);
    });
    for (const set of [company().annual, company().quarterly]) {
      expect(set.balanceSheets).toHaveLength(set.incomeStatements.length);
      expect(set.cashFlowStatements).toHaveLength(set.incomeStatements.length);
    }
  });

  it("traces every reported number to a filing", () => {
    const { filings, annual, quarterly, ltm } = company();
    const statements: object[] = [
      ...annual.incomeStatements, ...annual.balanceSheets, ...annual.cashFlowStatements,
      ...quarterly.incomeStatements, ...quarterly.balanceSheets, ...quarterly.cashFlowStatements,
      ltm.incomeStatement!, ltm.balanceSheet!, ltm.cashFlowStatement!,
    ];
    let reported = 0;
    for (const statement of statements) {
      for (const entry of Object.values(statement)) {
        if (entry === null || typeof entry !== "object") continue;
        const sourced = entry as SourcedValue;
        expect(Number.isFinite(sourced.value)).toBe(true);
        if (sourced.source.kind === "reported") {
          reported += 1;
          const filing = filings[sourced.source.filing];
          expect(filing).toBeDefined();
          expect(filing!.accession).toMatch(/^\d{10}-\d{2}-\d{6}$/);
          expect(sourced.source.tag.length).toBeGreaterThan(2);
        } else {
          expect(sourced.source.kind).toBe("derived");
          expect(sourced.source.kind === "derived" && sourced.source.formula.length).toBeGreaterThan(5);
        }
      }
    }
    expect(reported).toBeGreaterThan(200);
  });

  it("balances: assets equal liabilities plus equity in every fiscal year", () => {
    for (const sheet of company().annual.balanceSheets) {
      const assets = value(sheet.totalAssets)!;
      const liabilities = value(sheet.totalLiabilities)!;
      const equity = value(sheet.totalStockholdersEquity)! + (value(sheet.minorityInterest) ?? 0);
      expect(assets).toBeGreaterThan(0);
      expect(close(assets, liabilities + equity, 0.005), `${ticker} FY${sheet.fiscalYear}`).toBe(true);
    }
  });

  it("passes the balance sheet and cash flow checks made when the data was mapped", () => {
    const failed = company().warnings.filter(
      (w) => w.code === "balance-sheet-does-not-balance" || w.code === "cash-flow-does-not-sum",
    );
    expect(failed).toEqual([]);
  });

  it("has current assets that add up, where the balance sheet is classified", () => {
    for (const sheet of company().annual.balanceSheets) {
      const total = value(sheet.totalCurrentAssets);
      if (total === null) continue;
      const parts =
        (value(sheet.cashAndCashEquivalents) ?? 0) + (value(sheet.shortTermInvestments) ?? 0) +
        (value(sheet.accountsReceivable) ?? 0) + (value(sheet.inventory) ?? 0) + (value(sheet.otherCurrentAssets) ?? 0);
      expect(close(parts, total, 1e-9)).toBe(true);
    }
  });

  it("has quarters that add up to the latest fiscal year, or says why they do not", () => {
    const latest = company().annual.incomeStatements.at(-1)!;
    const quarters = company().quarterly.incomeStatements.filter((s) => s.fiscalYear === latest.fiscalYear);
    if (quarters.length < 4) return;
    expect(quarters.every((q) => q.revenue !== null)).toBe(true);
    const sum = quarters.reduce((acc, q) => acc + q.revenue!.value, 0);
    const warned = company().warnings.some((w) => w.code === "quarters-do-not-sum");
    expect(close(sum, latest.revenue!.value, 0.005)).toBe(!warned);
  });

  it("has last-twelve-months revenue equal to the last four quarters, or says why it does not", () => {
    const lastFour = company().quarterly.incomeStatements.slice(-4);
    const ltm = company().ltm.incomeStatement!;
    expect(ltm.period).toBe("LTM");
    expect(ltm.date).toBe(lastFour.at(-1)!.date);
    expect(lastFour.every((q) => q.revenue !== null)).toBe(true);
    const sum = lastFour.reduce((acc, q) => acc + q.revenue!.value, 0);
    const warned = company().warnings.some((w) => w.code === "ltm-mixes-bases");
    expect(close(sum, ltm.revenue!.value, 0.005)).toBe(!warned);
  });

  it("explains anything it could not map", () => {
    const { warnings, annual } = company();
    const latestIncome = annual.incomeStatements.at(-1)!;
    const latestBalance = annual.balanceSheets.at(-1)!;
    const missing = warnings.filter((w) => w.code === "line-missing").map((w) => w.line);
    if (latestIncome.costOfRevenue === null) expect(missing).toContain("costOfRevenue");
    if (latestBalance.totalCurrentAssets === null) expect(missing).toContain("totalCurrentAssets");
    if (latestIncome.operatingIncome?.source.kind === "derived") {
      const formula = latestIncome.operatingIncome.source.formula;
      if (!formula.includes("operating expenses")) {
        expect(warnings.map((w) => w.code)).toContain("operating-income-derived");
      }
    }
    for (const warning of warnings) expect(warning.message.length).toBeGreaterThan(20);
  });

  it("runs through both engines", () => {
    const financials = toHistoricalFinancials(company());
    const price = snapshots.get(ticker)!.quote?.price ?? 100;

    const { historicals } = toDcfHistoricals(financials, { price });
    expect(historicals.years).toHaveLength(5);
    expect(historicals.revenue.every((revenue) => revenue > 0)).toBe(true);
    expect(historicals.dilutedShares).toBeGreaterThan(0);
    const dcf = calculateDCF(historicals, generateDefaultAssumptions(historicals).base);
    expect(dcf.projectedFinancials).toHaveLength(5);
    expect(Number.isFinite(dcf.enterpriseValue)).toBe(true);

    const transaction = generateDefaultTransaction(financials, "public");
    const lbo = calculateLBO(
      financials,
      transaction,
      generateDefaultOperating(financials),
      generateDefaultExit(transaction.entry.entryEbitdaMultiple ?? 10),
    );
    expect(lbo.projectedFinancials.years).toHaveLength(5);
    expect(lbo.entryValuation.entryEbitda).toBeGreaterThan(0);
  });
});

describe("figures checked against the filings by hand", () => {
  const annual = (ticker: string, fiscalYear: number) => {
    const { annual: set } = snapshots.get(ticker)!.financials;
    const i = set.incomeStatements.findIndex((s) => s.fiscalYear === fiscalYear);
    return { income: set.incomeStatements[i], balance: set.balanceSheets[i], cashFlow: set.cashFlowStatements[i] };
  };

  it("HCA fiscal 2025 revenue, from its 10-K", () => {
    const { income } = annual("HCA", 2025);
    expect(income?.revenue).toMatchObject({ value: 75_600_000_000, source: { kind: "reported", tag: "Revenues", end: "2025-12-31" } });
  });

  it("Amazon fiscal 2025 cash flows, which sum to the change in cash once currency effects are included", () => {
    const { cashFlow } = annual("AMZN", 2025);
    expect(value(cashFlow?.operatingCashFlow)).toBe(139_514_000_000);
    expect(value(cashFlow?.investingCashFlow)).toBe(-142_545_000_000);
    expect(value(cashFlow?.financingCashFlow)).toBe(9_661_000_000);
    expect(value(cashFlow?.netChangeInCash)).toBe(7_794_000_000);
  });

  it("Johnson & Johnson fiscal 2025 R&D is the full amount, not the small in-process item", () => {
    expect(value(annual("JNJ", 2025).income?.researchAndDevelopmentExpenses)).toBe(14_665_000_000);
  });

  it("includes NVIDIA's July 2026 marketable debt and reconciles the separate equity line on recapture", () => {
    const saved = snapshots.get("NVDA")!;
    const sheet = saved.financials.quarterly.balanceSheets.find(s => s.date === "2026-07-26")!;
    if (!saved.financials.filings.some(ref => ref.accession === "0001045810-26-000101")) {
      // Original Dec 8 save at 0ae97d32 includes only the debt line for July.
      expect(sheet.shortTermInvestments).toMatchObject({ value: 34_143_000_000, source: { kind: "reported", tag: "DebtSecuritiesCurrent", end: "2026-07-26" } });
    } else {
      expect(sheet.shortTermInvestments).toMatchObject({ value: (34143 + 42783) * 1e6,
        source: { kind: "derived", formula: expect.stringMatching(/DebtSecuritiesCurrent .*34143.*EquitySecuritiesFvNi .*42783.*2026-07-26.*0001045810-26-000075/) } });
      expect(sheet.otherCurrentAssets?.value).toBe(3409e6);
    }
  });

  it("Coca-Cola fiscal 2025 debt is commercial paper plus both parts of long-term debt", () => {
    const { balance } = annual("KO", 2025);
    expect(value(balance?.shortTermDebt)! / 1e9).toBeCloseTo(1.5 + 1.82, 1);
    expect(value(balance?.longTermDebt)! / 1e9).toBeCloseTo(42.12, 1);
  });

  it("no saved company rests its total debt on short-term debt alone", () => {
    // Deere did (its long-term borrowings use a tag the SEC API does not serve) and was taken out of the set.
    for (const ticker of DEMO_TICKERS) {
      const codes = snapshots.get(ticker)!.financials.warnings.map((w) => w.code);
      expect(codes, ticker).not.toContain("long-term-debt-missing");
    }
  });

  it("every share count is in whole shares: it agrees with net income ÷ earnings per share", () => {
    // McDonald's files its share counts in millions; left alone, its value per share came out a million times too high.
    for (const ticker of DEMO_TICKERS) {
      const { annual: years, quarterly, ltm } = snapshots.get(ticker)!.financials;
      const statements = [...years.incomeStatements, ...quarterly.incomeStatements, ...(ltm.incomeStatement ? [ltm.incomeStatement] : [])];
      for (const statement of statements) {
        const shares = value(statement.weightedAverageSharesOutDiluted);
        const eps = value(statement.epsDiluted);
        const netIncome = value(statement.netIncome);
        if (shares === null || eps === null || netIncome === null || Math.abs(eps) < 0.05) continue;
        const implied = netIncome / eps;
        expect(shares / implied, `${ticker} ${statement.period} ${statement.fiscalYear}`).toBeGreaterThan(0.8);
        expect(shares / implied, `${ticker} ${statement.period} ${statement.fiscalYear}`).toBeLessThan(1.25);
      }
    }
  });

  it("no saved company has a share count the mapping found inconsistent", () => {
    for (const ticker of DEMO_TICKERS) {
      const codes = snapshots.get(ticker)!.financials.warnings.map((w) => w.code);
      expect(codes, ticker).not.toContain("share-count-inconsistent");
    }
  });

  it("McDonald's share count is restated from millions, and says so", () => {
    const { financials } = snapshots.get("MCD")!;
    const shares = financials.annual.incomeStatements.at(-1)!.weightedAverageSharesOutDiluted!;
    expect(shares.value).toBeGreaterThan(600_000_000);
    expect(shares.value).toBeLessThan(900_000_000);
    expect(shares.source.kind === "reported" && shares.source.note).toContain("stated in millions");
    expect(financials.warnings.map((w) => w.code)).toContain("share-count-rescaled");
  });

  it("every latest balance sheet has a debt figure, so no company is valued as if it had none", () => {
    for (const ticker of DEMO_TICKERS) {
      const sheet = snapshots.get(ticker)!.financials.ltm.balanceSheet;
      expect(value(sheet?.totalDebt), ticker).not.toBeNull();
      expect(value(sheet?.netDebt), ticker).not.toBeNull();
    }
  });

  it("Caterpillar's debt is read by segment from its own filings, its current portion included, at every date", () => {
    // Its 10-K tags the current portion of long-term debt, and its 10-Qs all its debt, only by segment. Carried forward
    // from the FY2025 company facts, the latest debt was 36,210m: short of the 10-Q's 45,201m by the current portion.
    const { financials } = snapshots.get("CAT")!;
    expect(financials.annual.balanceSheets.at(-1)!.totalDebt!.value).toBe(43_330_000_000);
    expect(financials.ltm.balanceSheet!.totalDebt!.value).toBe(45_201_000_000);
    expect(financials.ltm.balanceSheet!.shortTermDebt!.value).toBe(13_035_000_000);
    expect(financials.warnings.map((w) => w.code)).not.toContain("debt-carried-forward");
  });

  it("reads acquired in-process R&D as its own line, and its cash with acquisitions where the filing states it", async () => {
    const saved = async (ticker: string) => (await loadSnapshot(ticker)).financials;
    // Gilead's 10-K filed 2026 (0000882095-26-000006): acquired in-process research and development expenses, 1,024m.
    expect((await saved("GILD")).annual.incomeStatements.at(-1)!.acquiredResearchAndDevelopment!.value).toBe(1_024_000_000);
    // Bristol-Myers Squibb tags its Acquired IPRD line under its own name: 13,373m in 2024, read from the 10-K instance.
    const bmy = (await saved("BMY")).annual.incomeStatements.find((s) => s.fiscalYear === 2024)!;
    expect(bmy.acquiredResearchAndDevelopment!.value).toBe(13_373_000_000);
    expect(bmy.acquiredResearchAndDevelopment!.source.kind === "reported" && bmy.acquiredResearchAndDevelopment!.source.tag).toBe("bmy:AcquiredIPRD");
    // Eli Lilly pays for its acquired IPR&D on an investing line of its own (3,008m in 2025): counted with acquisitions.
    const lilly = (await saved("LLY")).annual.cashFlowStatements.at(-1)!.acquisitionsNet!;
    expect(lilly.value).toBe(-3_008_000_000);
    expect(lilly.source.kind === "derived" && lilly.source.formula).toContain("PaymentsToAcquireInProcessResearchAndDevelopment");
    // Mid-America Apartment tags that payments line for its development spending and states no acquired R&D: not read.
    expect((await saved("MAA")).annual.cashFlowStatements.at(-1)!.acquisitionsNet).toBeNull();
  });

  it("Disney's interest expense is positive although it is tagged negative", () => {
    const interest = annual("DIS", 2026).income?.interestExpense;
    expect(interest!.value).toBeGreaterThan(0);
  });
});

describe("companies whose filings mix two bases", () => {
  it("are not in the saved set", () => {
    const mixed = ["mixed-reporting-basis", "quarters-do-not-sum", "ltm-mixes-bases"];
    const flagged = DEMO_TICKERS.filter((ticker) =>
      snapshots.get(ticker)!.financials.warnings.some((w) => mixed.includes(w.code)),
    );
    // None of the saved companies should be in this state. Honeywell was, after
    // separating its aerospace business in 2026, and was taken out of the set.
    expect(flagged).toEqual([]);
  });
});

describe("demo mode", () => {
  it("is what the app uses when nothing is configured", async () => {
    const sources = resolveDataSources({});
    expect(sources.demoFinancials).toBe(true);
    expect(sources.demoPrices).toBe(true);
    for (const ticker of DEMO_TICKERS) {
      const financials = await sources.financials.getFinancials(ticker);
      expect(financials.identity.ticker).toBe(ticker);
    }
  });

  it("finds saved companies by ticker or name", async () => {
    const { financials } = resolveDataSources({});
    expect((await financials.search("hca"))[0]).toMatchObject({ ticker: "HCA" });
    expect((await financials.search("coca")).map((r) => r.ticker)).toContain("KO");
    expect(await financials.search("")).toEqual([]);
  });

  it("says plainly when a company is outside the saved set", async () => {
    const { financials } = resolveDataSources({});
    // ZZZZ is not an S&P 500 member; the count in the message is read from the universe list.
    await expect(financials.getFinancials("ZZZZ")).rejects.toThrow(/not one of the \d+ companies with saved data/);
  });
});
