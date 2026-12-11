// =============================================================================
// FFO DIVIDEND DISCOUNT (the cross-check beside the NAV)
// Dividends are a held share of FFO per share; FFO grows at the explicit rate
// for the forecast years, then at the terminal rate for ever (Gordon), all at
// the cost of equity. At one growth rate throughout it is the Gordon formula
// D1 ÷ (cost of equity − growth) exactly. Pure.
// =============================================================================

import { finite } from "./types";

export interface DividendDiscountInputs {
  /** FFO per share and unit over the latest twelve months. */
  ffoPerShare: number | null;
  /** Dividends ÷ FFO, held through the forecast. */
  payoutRatio: number | null;
  /** FFO growth in each forecast year. */
  growth: number;
  years: number;
  terminalGrowth: number;
  costOfEquity: number;
}

export interface DividendDiscountYear {
  year: number;
  ffoPerShare: number;
  dividend: number;
  discountFactor: number;
  presentValue: number;
}

export interface DividendDiscountResult {
  ok: boolean;
  reason: string | null;
  years: DividendDiscountYear[];
  /** The dividend a year after the last forecast year, and its value then. */
  terminalDividend: number | null;
  terminalValue: number | null;
  presentValueOfTerminal: number | null;
  perShare: number | null;
}

export function dividendDiscount(inputs: DividendDiscountInputs): DividendDiscountResult {
  const fail = (reason: string): DividendDiscountResult => ({ ok: false, reason, years: [], terminalDividend: null, terminalValue: null, presentValueOfTerminal: null, perShare: null });
  const { ffoPerShare, payoutRatio, growth, years, terminalGrowth, costOfEquity } = inputs;
  if (!finite(ffoPerShare) || ffoPerShare <= 0) return fail("FFO per share is not positive.");
  if (!finite(payoutRatio) || payoutRatio <= 0) return fail("No dividend is declared, so there is no payout to discount.");
  if (!(costOfEquity > terminalGrowth)) return fail("The cost of equity must be above the terminal growth.");
  const rows: DividendDiscountYear[] = [];
  let ffo = ffoPerShare;
  let presentValue = 0;
  for (let year = 1; year <= years; year += 1) {
    ffo *= 1 + growth;
    const dividend = ffo * payoutRatio;
    const discountFactor = 1 / (1 + costOfEquity) ** year;
    rows.push({ year, ffoPerShare: ffo, dividend, discountFactor, presentValue: dividend * discountFactor });
    presentValue += dividend * discountFactor;
  }
  const terminalDividend = ffo * (1 + terminalGrowth) * payoutRatio;
  const terminalValue = terminalDividend / (costOfEquity - terminalGrowth);
  const presentValueOfTerminal = terminalValue / (1 + costOfEquity) ** years;
  return { ok: true, reason: null, years: rows, terminalDividend, terminalValue, presentValueOfTerminal, perShare: presentValue + presentValueOfTerminal };
}
