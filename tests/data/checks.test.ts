import { describe, expect, it } from "vitest";
import { balanceSheet, cashFlowStatement, incomeStatement } from "@/engines/shared/financials";
import type { CompanyFinancials, SourcedBalanceSheet, SourcedCashFlowStatement, SourcedIncomeStatement, SourcedValue } from "@/data/model";
import { differentLens, differentLensNote, inputChecks, outputChecks, reviewReason, type OutputCheckInput } from "@/data/universe/checks";

/**
 * The checks a covered company's figures are held to, each failure naming its driver. A made-up company with five
 * fiscal years and its twelve months, in dollars, and a made-up run of the DCF, in $ millions.
 */

const v = (value: number): SourcedValue => ({ value, source: { kind: "derived", formula: "made up for the test" } });
const sourced = <T,>(statement: object, values: Record<string, number | null>): T => {
  const out: Record<string, unknown> = { ...statement };
  for (const key of Object.keys(statement)) if (!["date", "period", "fiscalYear"].includes(key)) out[key] = null;
  for (const [key, value] of Object.entries(values)) out[key] = value === null ? null : v(value);
  return out as unknown as T;
};

const YEARS = [2021, 2022, 2023, 2024, 2025];
type Lines = Record<string, number | null>;

function company(options: { income?: Record<number, Lines>; cashFlow?: Record<number, Lines>; balance?: Record<number, Lines>; ltmIncome?: Lines; ltmCashFlow?: Lines } = {}): CompanyFinancials {
  const income = (year: number, extra: Lines = {}) => ({ revenue: 1000e6, operatingIncome: 150e6, incomeBeforeTax: 130e6, interestExpense: 25e6, interestIncome: 5e6, netIncome: 100e6, ...extra });
  const cash = (extra: Lines = {}) => ({ capitalExpenditure: -40e6, depreciationAndAmortization: 30e6, stockBasedCompensation: 10e6, ...extra });
  const header = (year: number) => ({ date: `${year}-12-31`, period: "FY" as const, fiscalYear: year });
  const ltm = { date: "2026-09-30", period: "LTM" as const, fiscalYear: 2026 };
  return {
    identity: { ticker: "TEST", cik: "0000000001", name: "Test", sic: "3571", sicDescription: null, exchange: null, fiscalYearEnd: "1231" },
    currency: "USD",
    filings: [],
    annual: {
      incomeStatements: YEARS.map((y) => sourced<SourcedIncomeStatement>(incomeStatement(header(y)), income(y, options.income?.[y]))),
      balanceSheets: YEARS.map((y) => sourced<SourcedBalanceSheet>(balanceSheet(header(y)), { totalAssets: 2000e6, ...options.balance?.[y] })),
      cashFlowStatements: YEARS.map((y) => sourced<SourcedCashFlowStatement>(cashFlowStatement(header(y)), cash(options.cashFlow?.[y]))),
    },
    quarterly: { incomeStatements: [], balanceSheets: [], cashFlowStatements: [] },
    ltm: {
      incomeStatement: sourced<SourcedIncomeStatement>(incomeStatement(ltm), income(2026, options.ltmIncome)),
      balanceSheet: null,
      cashFlowStatement: sourced<SourcedCashFlowStatement>(cashFlowStatement(ltm), cash(options.ltmCashFlow)),
    },
    warnings: [],
    source: { provider: "sec-edgar", retrievedAt: "2026-12-08T00:00:00Z" },
  };
}

const codes = (failures: { code: string }[]) => failures.map((f) => f.code);

describe("input checks", () => {
  it("pass a company whose statements are in scale and tie", () => {
    expect(inputChecks(company())).toEqual([]);
  });

  it("name a D&A tagged a thousand times too large, its year and its multiple of revenue (Coherent's fiscal 2023)", () => {
    const failures = inputChecks(company({ income: { 2023: { revenue: 5_160e6 } }, cashFlow: { 2023: { depreciationAndAmortization: 681_687e6 } } }));
    expect(codes(failures)).toEqual(["lineAboveRevenue", "lineJump"]);
    expect(failures[0]!.reason).toBe("D&A of 681.7bn in FY2023 is 132x revenue (5.2bn): a scale error in the filing.");
    expect(failures[1]!.reason).toMatch(/^D&A moves 22,723x from 30m in FY2022 to 681.7bn in FY2023, then back to 30m in FY2024/);
  });

  it("hold capex to twice revenue, and pass a year whose revenue collapsed (a cruise line's 2021)", () => {
    expect(codes(inputChecks(company({ ltmCashFlow: { capitalExpenditure: -1_500e6 } })))).toEqual([]);
    expect(inputChecks(company({ ltmCashFlow: { capitalExpenditure: -2_500e6 } }))[0]!.reason).toBe("Capex of 2.5bn in the last twelve months is 2.5x revenue (1.0bn).");
    expect(inputChecks(company({ income: { 2021: { revenue: 300e6 } }, cashFlow: { 2021: { depreciationAndAmortization: 400e6 } } }))).toEqual([]);
  });

  it("pass a step that stays (an acquisition's amortisation) and catch one by a factor of a thousand", () => {
    const stays = { 2023: { depreciationAndAmortization: 400e6 }, 2024: { depreciationAndAmortization: 420e6 }, 2025: { depreciationAndAmortization: 430e6 } };
    expect(inputChecks(company({ cashFlow: stays, ltmCashFlow: { depreciationAndAmortization: 440e6 } }))).toEqual([]);
    const scaled = inputChecks(company({ ltmCashFlow: { stockBasedCompensation: 10e3 } }));
    expect(scaled.map((f) => f.reason)).toEqual(["Stock-based compensation moves 1,000x from 10m in FY2025 to 0m in the last twelve months: a figure in the wrong scale."]);
  });

  it("catch a minority share that is the whole of net income, or one with no minority on the balance sheet (Keurig Dr Pepper's 2023)", () => {
    const kdp = inputChecks(company({ income: { 2023: { minorityShareOfProfit: 100e6 } } }));
    expect(kdp.map((f) => f.reason)).toEqual([
      "The minority holders' share of profit in FY2023 (100m) equals the whole of net income: the filing's tag holds the parent's profit, not the minority's.",
    ]);
    const none = inputChecks(company({ income: { 2024: { minorityShareOfProfit: 40e6 } }, balance: { 2023: { minorityInterest: 0 }, 2024: { minorityInterest: 0 } } }));
    expect(none[0]!.reason).toBe("The minority holders' share of profit in FY2024 (40m) is 40% of net income, with no minority interest on the balance sheet to earn it.");
  });

  it("pass a large minority the balance sheet carries (HCA's partners, MPLX at Marathon)", () => {
    expect(inputChecks(company({ income: { 2024: { minorityShareOfProfit: 40e6 } }, balance: { 2023: { minorityInterest: 300e6 }, 2024: { minorityInterest: 320e6 } } }))).toEqual([]);
  });

  it("read plain numbers too, as the workspace holds them", () => {
    const plain = company({ cashFlow: { 2023: { depreciationAndAmortization: 681_687e6 } } });
    const unwrap = (s: object) => Object.fromEntries(Object.entries(s).map(([k, x]) => [k, x && typeof x === "object" && "value" in x ? (x as SourcedValue).value : x]));
    const numbers = {
      annual: { incomeStatements: plain.annual.incomeStatements.map(unwrap), cashFlowStatements: plain.annual.cashFlowStatements.map(unwrap) },
      ltm: { incomeStatement: unwrap(plain.ltm.incomeStatement!), cashFlowStatement: unwrap(plain.ltm.cashFlowStatement!) },
    };
    expect(codes(inputChecks(numbers))).toEqual(["lineAboveRevenue", "lineJump"]);
  });

  it("flag a derived operating income more than 8% of revenue from pre-tax income plus net interest, and a missing capex line", () => {
    expect(codes(inputChecks(company({ ltmIncome: { operatingIncome: 300e6 } })))).toEqual(["operatingIncome"]);
    const missing = inputChecks(company({ ltmCashFlow: { capitalExpenditure: null } }));
    expect(missing.map((f) => f.reason)).toEqual(["The filings as read give no capital spending for the last twelve months, so the models take it as zero."]);
  });
});

// ── Output checks ───────────────────────────────────────────────────────────

interface Year { ebitda: number; capex: number; ufcf: number; revenue?: number; deltaWC?: number }

function run(options: { years?: Year[]; ltmEbitda?: number; marketEv?: number; ev?: number; price?: number; perShare?: number; wacc?: number; debtWeight?: number; netDebt?: number; tvShare?: number } = {}): OutputCheckInput {
  const years: Year[] = options.years ?? Array.from({ length: 5 }, () => ({ ebitda: 200, capex: 50, ufcf: 100 }));
  const ev = options.ev ?? 2000;
  const projected = years.map((y, i) => ({
    year: 2026 + i, revenue: y.revenue ?? 1000, ebitda: y.ebitda, capex: y.capex, ufcf: y.ufcf, deltaWC: y.deltaWC ?? 0,
    ebit: y.ebitda - 30, nopat: (y.ebitda - 30) * 0.75, da: 30,
  }));
  return {
    results: {
      dcf: {
        base: {
          projectedFinancials: projected as never,
          terminalValue: { tvAsPctOfEV: options.tvShare ?? 0.7, pvTerminalValue: ev * (options.tvShare ?? 0.7) } as never,
          enterpriseValue: ev,
          equityValue: ev - (options.netDebt ?? 200),
          impliedSharePrice: options.perShare ?? 18,
          wacc: { wacc: options.wacc ?? 0.09, debtWeightUsed: options.debtWeight ?? 0.2 } as never,
        },
      },
      dcfHistoricals: { ltmEbitda: options.ltmEbitda ?? 200, ltmRevenue: 1000, revenue: [1000], ebitda: [200], dilutedShares: 100, currentEV: options.marketEv ?? 2200 },
      dcfAssumptions: { base: { terminalGrowthRate: 0.025, netDebt: options.netDebt ?? 200, minorityInterest: 0, preferredEquity: 0, otherAdjustments: 0 } },
    },
    quote: { price: options.price ?? 20 },
  };
}

describe("output checks", () => {
  it("pass a default that lands near the price on sane cash flows", () => {
    expect(outputChecks(run())).toEqual([]);
  });

  it("say capex is above EBITDA in every projected year", () => {
    const failures = outputChecks(run({ years: Array.from({ length: 5 }, () => ({ ebitda: 200, capex: 300, ufcf: -120 })), tvShare: 1.2 }));
    expect(codes(failures)).toEqual(["cashFlowNegative", "terminalShare"]);
    expect(failures[0]!.reason).toBe("Capex is above EBITDA in every projected year (300m against 200m in the first), so unlevered free cash flow is negative throughout.");
    expect(failures[1]!.reason).toMatch(/^The terminal value is 120% of enterprise value/);
  });

  it("say what lifts unlevered free cash flow above EBITDA", () => {
    const years = [{ ebitda: 100, capex: 10, ufcf: 160, deltaWC: -100 }, ...Array.from({ length: 4 }, () => ({ ebitda: 200, capex: 50, ufcf: 100 }))];
    const failures = outputChecks(run({ years }));
    expect(failures.map((f) => f.reason)).toEqual(["Unlevered free cash flow (160m) is above EBITDA (100m) in 2026: working capital releases 100m."]);
  });

  it("say the market's multiple outside 2x to 100x", () => {
    expect(outputChecks(run({ marketEv: 30_000, perShare: 18, price: 20 })).map((f) => f.reason)).toEqual([
      "Market value is 150x EBITDA over the last twelve months, outside the 2x to 100x a correct EBITDA, debt and share count give.",
    ]);
  });

  it("name what drives a DCF far below the price: the first year's EBITDA, or a market multiple that prices growth", () => {
    const cut = outputChecks(run({ ltmEbitda: 500, perShare: 5 }));
    expect(cut).toEqual([{ code: "dcfToPrice", driver: "firstYearEbitda", reason: "The default DCF is 0.25x the share price: the forecast's first-year EBITDA of 200m is 40% of the last twelve months' 500m." }]);
    const growth = outputChecks(run({ marketEv: 9000, perShare: 4 }));
    expect(growth[0]).toMatchObject({ driver: "marketMultiple", reason: expect.stringMatching(/^The default DCF is 0\.20x the share price: market value is 45x EBITDA against the DCF's 10x/) });
  });

  it("name what drives a DCF far above the price: a discount rate held down by a heavy debt weight (Charter)", () => {
    const levered = outputChecks(run({ wacc: 0.06, debtWeight: 0.84, perShare: 80 }));
    expect(levered[0]).toMatchObject({ driver: "debtWeight", reason: "The default DCF is 4.00x the share price: the discount rate of 6.0% rests on a 84% debt weight." });
  });

  it("say no positive value comes from claims above enterprise value", () => {
    const failures = outputChecks(run({ netDebt: 2500, perShare: -5 }));
    expect(failures[0]).toMatchObject({ driver: "claims", reason: "The default DCF gives no positive value for the shares: net debt and other claims of 2.5bn exceed the DCF's enterprise value of 2.0bn." });
  });

  it("fall back to the ratio when nothing stands out", () => {
    expect(outputChecks(run({ perShare: 70, marketEv: 2400 }))[0]).toEqual({
      code: "dcfToPrice",
      reason: "The default DCF is 3.50x the share price, outside the 0.33x to 3x a default should land in.",
    });
  });

  it("give one plain line, the first reason and a count of the rest", () => {
    expect(reviewReason([{ reason: "A." }, { reason: "B." }, { reason: "C." }])).toBe("A. 2 more checks failed too.");
    expect(reviewReason([])).toBeNull();
  });
});

describe("a different lens", () => {
  it("is a regulated utility by GICS sector, managed care by sub-industry (and Cigna), and the captives GM, Deere and Caterpillar", () => {
    expect(differentLens({ ticker: "DUK", gicsSector: "Utilities" })).toMatch(/^A regulated utility/);
    expect(differentLens({ ticker: "UNH", group: "Managed Health Care" })).toMatch(/^A managed care insurer/);
    expect(differentLens({ ticker: "CI", group: "Health Care Services" })).toMatch(/^A managed care insurer/);
    expect(differentLens({ ticker: "DE" })).toMatch(/^An industrial with a captive finance arm/);
    expect(differentLens({ ticker: "F", gicsSector: "Consumer Discretionary" })).toBeNull();
    expect(differentLensNote({ ticker: "GM" })).toBe("Opens; a different lens: industrial with a captive finance arm");
  });
});
