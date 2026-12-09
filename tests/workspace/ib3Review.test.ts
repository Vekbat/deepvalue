import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { blume, MIN_PEER_BETAS, peerBeta, UNLEVERED_BETA_FLOOR, type RegressionBeta } from "@/data/reference/betas";
import { financeReceivablesFor } from "@/data/reference/receivables";
import {
  generateSharedOperatingDefaults,
  growthCapForRevenue,
  LARGE_COMPANY_GROWTH,
} from "@/engines/shared/defaults";
import {
  balanceSheet,
  cashFlowStatement,
  emptyStatementSet,
  incomeStatement,
  type HistoricalFinancials,
} from "@/engines/shared/financials";
import { ebitdaMarginForYear } from "@/engines/shared/projections";
import { adjustedFinancials, adjustmentTotal, NO_ADJUSTMENTS } from "@/workspace/adjustments";
import { averageMinorityProfit, industrialDebt, MINORITY_BOOK_CAP, minorityClaim } from "@/workspace/capital";
import { headlineLens, MANAGED_CARE_NOTE } from "@/workspace/lens";
import { entryFigures, evaluate, exitMultipleFor, startingBeta, type CostOfCapitalReference } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { ACQUISITION_WARNING, ebitdaAdjustmentRows } from "@/workspace/tables/adjustments";

// The loader is server-only; here it runs on saved data with no network.
vi.mock("server-only", () => ({}));
const { assembleWorkspace, loadWorkspace } = await import("@/workspace/load");

/** The fixes from the IB VP's third review on the model side: betas, managed care and captives, minorities, cycles, the lens, pro forma. */

const M = 1_000_000;
const B = 1_000 * M;
const fy = (fiscalYear: number) => ({ date: `${fiscalYear}-12-31`, period: "FY", fiscalYear }) as const;

type Income = Parameters<typeof incomeStatement>[0];
type Sheet = Parameters<typeof balanceSheet>[0];
type CashFlow = Parameters<typeof cashFlowStatement>[0];

function company(years: { income: Partial<Income>; sheet?: Partial<Sheet>; cashFlow?: Partial<CashFlow> }[], symbol = "TEST"): HistoricalFinancials {
  const first = 2026 - years.length;
  return {
    symbol,
    currency: "USD",
    annual: {
      incomeStatements: years.map((y, i) => incomeStatement({ ...fy(first + i), ...y.income })),
      balanceSheets: years.map((y, i) => balanceSheet({ ...fy(first + i), ...y.sheet })),
      cashFlowStatements: years.map((y, i) => cashFlowStatement({ ...fy(first + i), ...y.cashFlow })),
    },
    quarterly: emptyStatementSet(),
    ltm: { incomeStatement: null, balanceSheet: null, cashFlowStatement: null },
  };
}

const reference: CostOfCapitalReference = { riskFreeRate: 0.05, equityRiskPremium: 0.0423, industryBeta: 1.1, industryDebtToEquity: 0.25, industryUnleveredBeta: 0.9, industryTaxRate: 0.2 };

describe("regression betas from the peers (item 4)", () => {
  const beta = (unlevered: number): RegressionBeta => ({ raw: unlevered, unlevered, observations: 104, end: "2026-12-07", debtToEquity: 0, taxRate: 0.21 });
  const table: Record<string, RegressionBeta> = { A: beta(0.8), B: beta(1.0), C: beta(1.4), D: beta(0.1), E: beta(-0.2), F: beta(0.2) };
  const lookup = (ticker: string) => table[ticker] ?? null;

  it("take the median unlevered beta, adjusted toward 1 the Blume way", () => {
    const result = peerBeta(["A", "B", "C"], lookup)!;
    expect(result.median).toBe(1);
    expect(result.adjusted).toBeCloseTo(blume(1), 9);
    expect(result.value).toBeCloseTo(1, 9);
    expect(result.floored).toBe(false);
  });

  it("hold a quiet set of peers (utilities, integrated oil) at the floor", () => {
    const result = peerBeta(["D", "E", "F"], lookup)!;
    expect(result.median).toBeCloseTo(0.1, 9);
    expect(result.adjusted).toBeCloseTo(0.397, 3);
    expect(result.value).toBe(UNLEVERED_BETA_FLOOR);
    expect(result.floored).toBe(true);
  });

  it("need three peers with a beta, else the industry table stands", () => {
    expect(MIN_PEER_BETAS).toBe(3);
    expect(peerBeta(["A", "B", "ZZZ"], lookup)).toBeNull();
  });

  it("relever at the company's own debt and tax rate, and say the industry beta is the fallback", () => {
    const financials = company([{ income: { revenue: 100 * M, incomeBeforeTax: 10 * M, incomeTaxExpense: 2.5 * M } }]);
    const peers = peerBeta(["A", "B", "C"], lookup)!;
    const { beta: relevered, basis } = startingBeta(financials, { ...reference, peerBeta: peers, industryName: "Machinery" }, 0.5, "market");
    expect(relevered).toBeCloseTo(1 * (1 + 0.75 * 0.5), 9);
    expect(basis).toContain("Blume");
    expect(basis).toContain("Damodaran's Machinery industry's beta, 1.10");
    const fallback = startingBeta(financials, reference, 0.5, "market");
    expect(fallback.beta).toBeCloseTo(0.9 * (1 + 0.8 * 0.5), 9);
    expect(fallback.basis).toContain("Fewer than three of the peers");
  });

  it("are saved for the covered companies, each from two years of weekly returns", async () => {
    const { REGRESSION_BETAS } = await import("@/data/reference/betas");
    const saved = Object.values(REGRESSION_BETAS.betas);
    expect(saved.length).toBeGreaterThan(400);
    expect(saved.every((entry) => entry.observations >= 52)).toBe(true);
  });
});

describe("the exit multiple (item 8)", () => {
  it("is held at what the whole market trades at: Ford's Auto & Truck 47.8x becomes 17.0x", () => {
    const capped = exitMultipleFor({ industryEvToEbitda: 47.76, marketEvToEbitda: 16.95, industryName: "Auto & Truck" });
    expect(capped.value).toBeCloseTo(16.95, 9);
    expect(capped.basis).toContain("47.8x");
    expect(exitMultipleFor({ industryEvToEbitda: 9.2, marketEvToEbitda: 16.95 }).value).toBeCloseTo(9.2, 9);
  });
});

describe("captive finance arms (item 6)", () => {
  it("take Caterpillar's finance receivables off its consolidated debt", async () => {
    const snapshot = await loadSnapshot("CAT");
    const financials = toHistoricalFinancials(snapshot.financials);
    const receivables = financeReceivablesFor("CAT")!;
    const sheet = financials.ltm.balanceSheet!;
    expect(receivables.date).toBe(sheet.date);
    const { debt } = industrialDebt(financials, sheet.totalDebt!);
    expect(debt).toBeCloseTo(sheet.totalDebt! - receivables.total, 0);
    expect(entryFigures(financials).totalDebt).toBeCloseTo(debt, 0);
  });

  it("leave any other company's debt as it is", () => {
    const financials = company([{ income: { revenue: 100 * M }, sheet: { totalDebt: 50 * M } }]);
    expect(industrialDebt(financials, 50 * M)).toEqual({ debt: 50 * M, receivables: null });
  });
});

describe("managed care (item 6)", () => {
  it("opens with long-term investments left out of cash, a note, and the comparables' P/E leading", async () => {
    process.env.DATA_MODE = "demo";
    const loaded = await loadWorkspace("UNH");
    if (!loaded.ok) throw new Error(loaded.failure.message);
    expect(loaded.data.defaults.investmentsAsCash).toBe(false);
    expect(loaded.data.notes).toContain(MANAGED_CARE_NOTE);
    expect(loaded.data.lens?.managedCare).toBe(true);
    expect(headlineLens(loaded.data.lens, { ltmEbitda: 1, terminalShare: 0.8 })).toMatchObject({ lead: "comps", multiple: "priceEarnings" });
  });
});

describe("noncontrolling interests (item 7)", () => {
  // One quarter's outsized minority profit (McKesson's): 50, 60, then 400 in the latest year.
  const years = [50, 60, 400].map((share) => ({ income: { revenue: 1000 * M, netIncome: 100 * M, minorityShareOfProfit: share * M }, sheet: { minorityInterest: 100 * M } }));

  it("take their share of profit as the three-year average", () => {
    expect(averageMinorityProfit(company(years))).toEqual({ value: 170 * M, years: 3 });
  });

  it("are held at three times book value, with book stated beside it", () => {
    // 170 a year at the company's own P/E of 20 is 3,400, against a book value of 100.
    const claim = minorityClaim(company(years), 2000 * M);
    expect(claim.value).toBeCloseTo(100 * M * MINORITY_BOOK_CAP, 3);
    expect(claim.cappedAtBook).toBe(true);
    expect(claim.basis).toContain("book value of 100 million");
  });
});

describe("growth and cycles (item 10)", () => {
  it("hold first-year growth to 10% above $50 billion of revenue, sliding from 30% at $10 billion", () => {
    expect(growthCapForRevenue(5 * B)).toBe(0.3);
    expect(growthCapForRevenue(10 * B)).toBe(0.3);
    expect(growthCapForRevenue(22.36 * B)).toBeCloseTo(0.2, 2);
    expect(growthCapForRevenue(50 * B)).toBe(LARGE_COMPANY_GROWTH);
    expect(growthCapForRevenue(400 * B)).toBe(LARGE_COMPANY_GROWTH);
  });

  it("keep NVIDIA's first projected year near 10% growth, not 216bn to 394bn", async () => {
    const financials = toHistoricalFinancials((await loadSnapshot("NVDA")).financials);
    const { assumptions, notes } = generateSharedOperatingDefaults(financials);
    expect(assumptions.revenueGrowth[0]).toBeCloseTo(0.1, 9);
    expect(notes.join(" ")).toContain("held to 10%");
  });

  const margins = (operating: number[]) =>
    company(operating.map((margin) => ({ income: { revenue: 1000 * M, operatingIncome: margin * 1000 * M, costOfRevenue: (1 - margin) * 1000 * M } })));

  it("project a cyclical peak on the five-year average margin", () => {
    // A memory maker: 37%, a loss of 37%, then 5%, 26% and 45%.
    const { assumptions, notes } = generateSharedOperatingDefaults(margins([0.37, -0.37, 0.05, 0.26, 0.45]));
    expect(ebitdaMarginForYear(assumptions, 0)).toBeCloseTo((0.37 - 0.37 + 0.05 + 0.26 + 0.45) / 5, 9);
    expect(notes.join(" ")).toContain("cyclical peak");
  });

  it("leave a margin that has only climbed on the three-year average", () => {
    const { assumptions, notes } = generateSharedOperatingDefaults(margins([0.02, 0.03, 0.14, 0.19, 0.2]));
    expect(ebitdaMarginForYear(assumptions, 0)).toBeCloseTo((0.14 + 0.19 + 0.2) / 3, 9);
    expect(notes.join(" ")).not.toContain("cyclical peak");
  });
});

describe("the lens (item 8)", () => {
  const none = { utility: false, managedCare: false, review: null };
  it("leads with the DCF unless a reason says otherwise", () => {
    expect(headlineLens(none, { ltmEbitda: 10, terminalShare: 0.75 }).lead).toBe("dcf");
  });
  it("leads with the comparables for a utility (on P/E), negative EBITDA, a terminal value over 90%, or a company under review", () => {
    expect(headlineLens({ ...none, utility: true }, { ltmEbitda: 10, terminalShare: 0.75 })).toMatchObject({ lead: "comps", multiple: "priceEarnings" });
    expect(headlineLens(none, { ltmEbitda: -1, terminalShare: 0.75 })).toMatchObject({ lead: "comps", multiple: "evEbitda" });
    expect(headlineLens(none, { ltmEbitda: 10, terminalShare: 0.99 }).reason).toContain("99% on its terminal value");
    expect(headlineLens({ ...none, review: "The default DCF comes out at 4.10x the share price." }, { ltmEbitda: 10, terminalShare: 0.7 }).reason).toContain("under review");
  });

  it("opens a utility with the library's real utility deals loaded", async () => {
    process.env.DATA_MODE = "demo";
    const loaded = await loadWorkspace("DUK");
    if (!loaded.ok) throw new Error(loaded.failure.message);
    expect(loaded.data.lens?.utility).toBe(true);
    expect(loaded.data.defaults.deals.length).toBeGreaterThanOrEqual(3);
    expect(loaded.data.defaults.deals.every((deal) => deal.id.startsWith("lib-") && !deal.sample)).toBe(true);
  });
});

describe("pro forma for an acquisition since the year end (item 9)", () => {
  it("adds the acquired EBITDA, and revenue at the company's own margin, whether or not one-offs are taken out", () => {
    const financials = company([{ income: { revenue: 1000 * M, ebitda: 200 * M, operatingIncome: 150 * M } }]);
    financials.ltm.incomeStatement = incomeStatement({ date: "2026-09-30", period: "LTM", fiscalYear: 2026, revenue: 1000 * M, ebitda: 200 * M, operatingIncome: 150 * M });
    for (const apply of [true, false]) {
      const adjusted = adjustedFinancials(financials, { ...NO_ADJUSTMENTS, apply, acquired: 50 });
      expect(adjusted.ltm.incomeStatement!.ebitda).toBeCloseTo(250 * M, 3);
      expect(adjusted.ltm.incomeStatement!.revenue).toBeCloseTo(1250 * M, 3);
      expect(adjustmentTotal({ ...NO_ADJUSTMENTS, apply, acquired: 50 })).toBe(50);
    }
    expect(adjustedFinancials(financials, { ...NO_ADJUSTMENTS, acquired: 0 })).toBe(financials);
  });

  it("on a made-up snapshot with the data step's warning: the row to enter it, and every model on the enlarged EBITDA", async () => {
    const snapshot = await loadSnapshot("MLM");
    const company = {
      ...snapshot.financials,
      warnings: [
        ...snapshot.financials.warnings,
        { code: ACQUISITION_WARNING, severity: "warning" as const, message: "Made up for the test: an acquisition closed after the year end (8-K 0000000000-26-000001).", period: "LTM" },
      ],
    };
    const data = await assembleWorkspace(company, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true });
    const filed = toHistoricalFinancials(company);
    const rows = ebitdaAdjustmentRows(filed, data.defaults, data.defaults, () => {}, true);
    expect(rows.rows.some((row) => row.key === "acquired")).toBe(true);
    expect(data.defaults.ebitdaAdjustments.acquired ?? 0).toBe(0);

    const before = adjustedFinancials(filed, data.defaults.ebitdaAdjustments);
    const proForma = { ...data.defaults, ebitdaAdjustments: { ...data.defaults.ebitdaAdjustments, acquired: 500 } };
    const after = adjustedFinancials(filed, proForma.ebitdaAdjustments);
    const ebitda = (f: HistoricalFinancials) => f.ltm.incomeStatement!.ebitda!;
    expect(ebitda(after) - ebitda(before)).toBeCloseTo(500 * M, 0);
    // The comparables read the enlarged EBITDA, the buyout is sized on it, and the DCF grows from a larger base.
    expect(peerFigures(after, "MLM", "LTM").ebitda! - peerFigures(before, "MLM", "LTM").ebitda!).toBeCloseTo(500 * M, 0);
    const base = evaluate(before, snapshot.quote, data.defaults);
    const enlarged = evaluate(after, snapshot.quote, proForma);
    expect(enlarged.transaction.debtTranches[1]!.initialBalance).toBeGreaterThan(base.transaction.debtTranches[1]!.initialBalance);
    expect(enlarged.dcf.base.enterpriseValue).toBeGreaterThan(base.dcf.base.enterpriseValue);
  });
});
