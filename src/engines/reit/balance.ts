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

/** One rung of the ladder as the spec hands it over: its words, its principal, and whether it falls due within two years of the ladder's date. */
export interface DebtRung {
  id: string;
  /** "Rest of 2026", "2027", "Twelve months to 2027-09-30", "After 2030", or "Year 1" where only the years' order is known. */
  label: string;
  amount: number | null;
  /** True for a rung that ends no later than two years after the date the ladder is at. */
  withinTwoYears: boolean;
}

/** The ladder the valuation reads: one filing's rungs, oldest first, and whether they add up to the debt that filing states. */
export interface DebtLadder {
  rungs: DebtRung[];
  /** False when the rungs fall short of (or exceed) the filing's debt: the amounts stand, but no share of the total and no "due within two years". */
  complete: boolean;
}

/** The six lines of a 10-K's table (year 1 to 5 and after), where no filing's ladder is read whole: years 1 and 2 fall due within two years. */
export function ladderOfYears(maturities: DebtMaturities): DebtLadder {
  const years: { id: keyof DebtMaturities; label: string }[] = [
    { id: "year1", label: "Year 1" },
    { id: "year2", label: "Year 2" },
    { id: "year3", label: "Year 3" },
    { id: "year4", label: "Year 4" },
    { id: "year5", label: "Year 5" },
    { id: "after", label: "After year 5" },
  ];
  return { rungs: years.map(({ id, label }) => ({ id, label, amount: maturities[id], withinTwoYears: id === "year1" || id === "year2" })), complete: true };
}

export interface MaturityRung {
  id: string;
  label: string;
  amount: number | null;
  /** Share of the principal in the table; null where the ladder is incomplete. */
  share: number | null;
}

export interface MaturityLadder {
  ok: boolean;
  /** Whether the rungs add up to the filing's debt: where not, shares and the two-year figure are not given. */
  complete: boolean;
  rungs: MaturityRung[];
  /** Principal in the table. */
  total: number | null;
  /** Debt at book on the balance sheet, beside it (the two differ by discounts, premiums and issue costs). */
  debtAtBook: number | null;
  /** Share of the principal due within two years; null where the ladder is incomplete. */
  dueWithinTwoYears: number | null;
}

export function maturityLadder(ladder: DebtLadder, debtAtBook: number | null): MaturityLadder {
  const filed = ladder.rungs.filter((rung) => finite(rung.amount));
  const total = filed.length ? filed.reduce((sum, rung) => sum + rung.amount!, 0) : null;
  const complete = ladder.complete && filed.length > 0;
  const share = (amount: number | null) => (complete && amount !== null && total !== null && total > 0 ? amount / total : null);
  const rungs = ladder.rungs.map((rung) => ({ id: rung.id, label: rung.label, amount: rung.amount, share: share(rung.amount) }));
  const early = filed.filter((rung) => rung.withinTwoYears);
  const dueWithinTwoYears = early.length ? share(early.reduce((sum, rung) => sum + rung.amount!, 0)) : null;
  return { ok: filed.length > 0, complete, rungs, total, debtAtBook: finite(debtAtBook) ? debtAtBook : null, dueWithinTwoYears };
}
