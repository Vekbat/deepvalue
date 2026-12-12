import type { HistoricalFinancials } from "./financials";
import type { SharedOperatingAssumptions } from "./projections";
import type { FieldNote } from "./defaults";

// APD FY26 Form 10-K, interest incurred reconciliation (USD millions), accession
// 0000002969-26-000050. Do not give construction interest a second income-statement charge.
const capitalized: Record<string, [expense: number, capitalized: number]> = {
  "2024-09-30": [218.8, 289.1],
  "2025-09-30": [214, 401.8],
  "2026-09-30": [220.4, 454.4],
};

export function creditInterest(f: HistoricalFinancials, end: string, expense: number): number {
  const amounts = capitalized[end];
  if (f.symbol !== "APD" || f.currency !== "USD" || !amounts ||
      f.annual.incomeStatements.at(-1)?.date !== "2026-09-30" ||
      Math.abs(expense - amounts[0] * 1e6) > 1) return expense;
  return expense + amounts[1] * 1e6;
}

export const apdSources = {
  filing: "https://www.sec.gov/Archives/edgar/data/2969/000000296926000050/apd-20260930.htm",
  reconciliation: "https://investors.airproducts.com/static-files/14cdd6c8-7500-4b30-aa2c-20b1fb547f47#page=13",
};

/** Management includes affiliate contributions and excludes NGHC spend funded by
 * other sources. Both adjustments must be reversed for consolidated purchases.
 * The two bridge lines are explicitly held at FY26 levels as a scenario. */
export function projectSpend(
  sales: number, rates: readonly number[], replacement: readonly number[],
  fixedAssetsToSales: number, guidance = 3250, affiliateFunding = 126.8, outsideFunding = 1024.9,
) {
  let projected = sales;
  return rates.map((growth, i) => {
    projected *= 1 + growth;
    const build = (guidance - affiliateFunding + outsideFunding) / projected;
    const mature = replacement[i]! + fixedAssetsToSales * Math.max(0, growth);
    const phase = rates.length > 1 ? i / (rates.length - 1) : 0;
    return build * (1 - phase) + mature * phase;
  });
}

/** Start from the observable capital cycle. Preserve the existing steady-state
 * estimate where there is no project guidance. Ratios remain analyst editable. */
export function investmentDefaults(
  f: HistoricalFinancials, a: SharedOperatingAssumptions, notes: string[], fieldNotes: FieldNote[],
): void {
  const income = f.ltm.incomeStatement;
  const cash = f.ltm.cashFlowStatement;
  const sales = income?.revenue;
  if (!income || !sales || sales <= 0 || !cash || cash.date !== income.date) return;
  const note = (field: FieldNote["field"], message: string) => {
    fieldNotes.push({ field, message });
    notes.push(message);
  };
  const sheet = f.ltm.balanceSheet;
  if (f.symbol === "APD" && f.currency === "USD" && income.date === "2026-09-30" &&
      sheet?.date === income.date && sheet.propertyPlantEquipmentNet != null &&
      cash.capitalExpenditure === -4203900000 && sales === 12990900000) {
    const depreciation = a.daPercent.map(rate => rate * (1 - 31.7 / 1521.9));
    a.capexPercent = projectSpend(sales / 1e6, a.revenueGrowth, depreciation, sheet.propertyPlantEquipmentNet / sales);
    a.taxRate = 0.18;
    note("capexPercent", "FY27 consolidated purchases start at $4,148.1m. The $3,250m midpoint of Air Products’ $3,000–3,500m guidance excludes non-equity NGHC funding and includes affiliate contributions. Reverse both at FY26 levels (+$1,024.9m and −$126.8m). This scenario fades construction spending toward replacement depreciation plus growth × net PP&E by the last year. No uncontracted sales uplift is assumed.");
    note("taxRate", "Use Air Products’ FY26 adjusted effective rate of 18% alongside adjusted operating earnings. Interest coverage uses interest incurred, including capitalized construction interest, from the FY26 10-K.");
    return;
  }
  if (cash.capitalExpenditure == null || cash.capitalExpenditure >= 0) {
    note("capexPercent", "No positive trailing gross purchases are available. Check the cash flow notes and enter a supported investment schedule before relying on this projection.");
    return;
  }
  const current = -cash.capitalExpenditure / sales;
  if (Math.abs(current - a.capexPercent[0]!) <= 0.05) return;
  const mature = a.capexPercent.at(-1)!;
  a.capexPercent = a.capexPercent.map((_, i, values) => current + (mature - current) * i / Math.max(values.length - 1, 1));
  note("capexPercent", `Trailing purchases differ from the historical forecast by over five percentage points of sales. Start at ${(100 * current).toFixed(1)}% and fade to the historical estimate of ${(100 * mature).toFixed(1)}% by year ${a.projectionYears}. This is a spending scenario. Review capacity, replacement needs and timing against the sales forecast.`);
}
