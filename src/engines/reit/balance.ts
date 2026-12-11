// =============================================================================
// LEVERAGE AND THE DEBT MATURITY LADDER (the Cap rate tab's balance sheet)
// Net debt to EBITDA, debt to gross assets (assets before accumulated
// depreciation, as REITs and their lenders measure it), interest cover, and
// the debt falling due in each of the next five years and after. Pure.
// =============================================================================

import { finite, type DebtMaturities, type ReitFigures } from "./types";

export interface Leverage {
  debt: number | null;
  netDebt: number | null;
  ebitda: number | null;
  /** Net debt ÷ EBITDA; null when EBITDA is not positive. */
  netDebtToEbitda: number | null;
  /** Total assets + accumulated depreciation. */
  grossAssets: number | null;
  debtToGrossAssets: number | null;
  /** EBITDA ÷ interest expense. */
  interestCover: number | null;
}

export function leverage(figures: Pick<ReitFigures, "totalDebt" | "cash" | "ebitda" | "totalAssets" | "accumulatedDepreciation" | "interestExpense">): Leverage {
  const debt = finite(figures.totalDebt) ? figures.totalDebt : null;
  const netDebt = debt !== null ? debt - (figures.cash ?? 0) : null;
  const ebitda = finite(figures.ebitda) ? figures.ebitda : null;
  const grossAssets = finite(figures.totalAssets) ? figures.totalAssets + (figures.accumulatedDepreciation ?? 0) : null;
  const interest = finite(figures.interestExpense) ? Math.abs(figures.interestExpense) : null;
  return {
    debt,
    netDebt,
    ebitda,
    netDebtToEbitda: netDebt !== null && ebitda !== null && ebitda > 0 ? netDebt / ebitda : null,
    grossAssets,
    debtToGrossAssets: debt !== null && grossAssets !== null && grossAssets > 0 ? debt / grossAssets : null,
    interestCover: ebitda !== null && interest !== null && interest > 0 ? ebitda / interest : null,
  };
}

export interface MaturityRung {
  id: keyof DebtMaturities;
  label: string;
  amount: number | null;
  /** Share of the principal in the table. */
  share: number | null;
}

export interface MaturityLadder {
  ok: boolean;
  rungs: MaturityRung[];
  /** Principal in the table. */
  total: number | null;
  /** Debt at book on the balance sheet, beside it (the two differ by discounts, premiums and issue costs). */
  debtAtBook: number | null;
  /** Share of the principal due within two years. */
  dueWithinTwoYears: number | null;
}

const RUNGS: { id: keyof DebtMaturities; label: string }[] = [
  { id: "year1", label: "Year 1" },
  { id: "year2", label: "Year 2" },
  { id: "year3", label: "Year 3" },
  { id: "year4", label: "Year 4" },
  { id: "year5", label: "Year 5" },
  { id: "after", label: "After year 5" },
];

export function maturityLadder(maturities: DebtMaturities, debtAtBook: number | null): MaturityLadder {
  const filed = RUNGS.filter((rung) => finite(maturities[rung.id]));
  const total = filed.length ? filed.reduce((sum, rung) => sum + maturities[rung.id]!, 0) : null;
  const share = (amount: number | null) => (amount !== null && total !== null && total > 0 ? amount / total : null);
  const rungs = RUNGS.map((rung) => ({ ...rung, amount: maturities[rung.id], share: share(maturities[rung.id]) }));
  const early = finite(maturities.year1) || finite(maturities.year2) ? (maturities.year1 ?? 0) + (maturities.year2 ?? 0) : null;
  return { ok: filed.length > 0, rungs, total, debtAtBook: finite(debtAtBook) ? debtAtBook : null, dueWithinTwoYears: share(early) };
}
