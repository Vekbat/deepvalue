// =============================================================================
// THE SHARE COUNT
// Shares outstanding at the latest date the filings give, plus the shares that
// awards and options would add: the treasury stock method. Falls back to the
// weighted average diluted count from the income statement when the filings do
// not give a count that can be trusted. Pure.
// =============================================================================

import { latest, type HistoricalFinancials } from "@/engines/shared/financials";

export interface ShareCount {
  /** Whole shares. */
  shares: number;
  method: "treasury" | "weighted";
  /** Shares outstanding the count starts from; null on the weighted-average basis. */
  outstanding: number | null;
  /** Unvested restricted stock units and other share awards, counted in full. */
  awards: number;
  /** Options outstanding and their average exercise price, when stated. */
  options: number | null;
  exercisePrice: number | null;
  /** Net new shares from the options: those issued, less those bought back with the exercise proceeds. */
  optionShares: number;
  /** The price the options were valued at, or null when there was none. */
  price: number | null;
  /** How the count was built, in words. */
  basis: string;
}

const finite = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const millions = (shares: number): string =>
  `${(shares / 1e6).toLocaleString("en-US", { maximumFractionDigits: shares < 1e8 ? 2 : 1 })} million`;

/**
 * The diluted share count at a share price. Without a price, options are left
 * out (they cannot be valued) and the basis says so.
 */
export function shareCount(financials: HistoricalFinancials, price: number | null): ShareCount {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const sheet = financials.ltm.balanceSheet ?? latest(financials.annual.balanceSheets);
  const weighted = finite(income?.weightedAverageSharesOutDiluted) ?? 0;
  const outstanding = finite(sheet?.sharesOutstanding);

  const fallback = (why: string): ShareCount => ({
    shares: weighted,
    method: "weighted",
    outstanding: null,
    awards: 0,
    options: null,
    exercisePrice: null,
    optionShares: 0,
    price,
    basis: `Weighted average diluted shares from the latest income statement${why}.`,
  });

  if (outstanding === null || outstanding <= 0) return fallback(": the filings state no current share count");
  // A count far from the weighted average is in other units or covers one class of several: not used.
  if (weighted > 0 && (outstanding / weighted < 0.6 || outstanding / weighted > 1.6)) {
    return fallback(", as the shares outstanding stated in the filings do not match it (other units, or one class of several)");
  }

  const statedAwards = finite(sheet?.unvestedShareAwards) ?? 0;
  const awards = statedAwards > 0 && statedAwards < outstanding * 0.2 ? statedAwards : 0;
  const statedOptions = finite(sheet?.optionsOutstanding);
  const options = statedOptions !== null && statedOptions > 0 && statedOptions < outstanding * 0.3 ? statedOptions : null;
  const exercisePrice = finite(sheet?.optionsExercisePrice);
  const optionShares =
    options !== null && exercisePrice !== null && price !== null && price > exercisePrice
      ? options * (1 - exercisePrice / price)
      : 0;

  const parts = [`${millions(outstanding)} shares outstanding at the latest filing`];
  if (awards > 0) parts.push(`${millions(awards)} unvested share awards`);
  if (optionShares > 0) {
    parts.push(
      `${millions(optionShares)} net new shares from ${millions(options!)} options at an average exercise price of $${exercisePrice!.toFixed(2)}, the proceeds buying shares back at $${price!.toFixed(2)}`,
    );
  }
  let note = "";
  if (options !== null && optionShares === 0) {
    note =
      exercisePrice === null
        ? ` The ${millions(options)} options add nothing: their exercise price is not stated.`
        : price === null
          ? ` The ${millions(options)} options add nothing until there is a share price to value them at.`
          : ` The ${millions(options)} options add nothing: at an average exercise price of $${exercisePrice.toFixed(2)} they are out of the money.`;
  }

  return {
    shares: outstanding + awards + optionShares,
    method: "treasury",
    outstanding,
    awards,
    options,
    exercisePrice,
    optionShares,
    price,
    basis: `${parts.join(", plus ")} (the treasury stock method).${note}`,
  };
}
