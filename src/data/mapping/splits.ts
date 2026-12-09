// =============================================================================
// STOCK SPLITS AFTER THE LATEST FILING
// A split between a company's latest balance sheet and the price date leaves
// the filed share counts on the old basis while the price is on the new one
// (SanDisk's 8-for-1 split on November 20, 2026, after its October 2 balance
// sheet: $89.60 a share against 142m pre-split shares). This restates every
// share count and per-share figure dated before the split, as the company's
// next filing will, with a note on each and a warning on the company.
//
// Pure: the price step (scripts/universe/prices.ts) reads the splits from the
// price source and saves the result. Applying the same split twice does
// nothing: the warning records it.
// =============================================================================

import type { CompanyFinancials, DataWarning, SourcedValue } from "../model";

export interface StockSplit {
  /** Effective date, YYYY-MM-DD: the first day the shares trade on the new basis. */
  date: string;
  /** New shares for `denominator` old ones: 8 and 1 for an 8-for-1 split. */
  numerator: number;
  denominator: number;
}

/** Share counts, multiplied by the ratio; per-share figures, divided by it. */
const COUNTS = { income: ["weightedAverageSharesOut", "weightedAverageSharesOutDiluted"], balance: ["sharesOutstanding", "optionsOutstanding", "unvestedShareAwards"] } as const;
const PER_SHARE = { income: ["eps", "epsDiluted"], balance: ["optionsExercisePrice"] } as const;

export const SPLIT_WARNING = "share-split-applied";

const ratioText = (split: StockSplit): string =>
  split.denominator === 1 ? `${split.numerator}-for-1` : `${split.numerator}-for-${split.denominator}`;

/** The splits a company's saved data must still be restated for: after its latest balance sheet, on or before the price date. */
export function splitsToApply(financials: CompanyFinancials, splits: StockSplit[], priceDate: string): StockSplit[] {
  const balanceDate = financials.ltm.balanceSheet?.date ?? financials.annual.balanceSheets.at(-1)?.date ?? "";
  const done = new Set(financials.warnings.filter((w) => w.code === SPLIT_WARNING).map((w) => w.message));
  return splits
    .filter((split) => split.numerator > 0 && split.denominator > 0 && split.numerator !== split.denominator)
    .filter((split) => split.date > balanceDate && split.date <= priceDate)
    .filter((split) => ![...done].some((message) => message.includes(`split effective ${split.date}`)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Restates the share counts and per-share figures of every statement dated before the split. A figure already on
 * the new basis is left alone: a reported figure from a filing made on or after the split date (which restates
 * for it), or the cover page's count dated on or after it. Returns the number of figures restated.
 */
export function applySplit(financials: CompanyFinancials, split: StockSplit): number {
  const ratio = split.numerator / split.denominator;
  const note = `restated for the ${ratioText(split)} share split effective ${split.date}`;
  const filedOnOrAfter = (value: SourcedValue): boolean => {
    if (value.source.kind !== "reported") return false;
    const filing = financials.filings[value.source.filing];
    return (!!filing && filing.filed >= split.date) || value.source.end >= split.date;
  };
  let restated = 0;
  const restate = (statement: Record<string, unknown> & { date: string }, keys: readonly string[], scale: (x: number) => number): void => {
    for (const key of keys) {
      const value = statement[key] as SourcedValue | null | undefined;
      if (!value || filedOnOrAfter(value)) continue;
      // A derived figure follows the reported ones beside it: on the new basis when they are.
      if (value.source.kind === "derived" && statement.date >= split.date) continue;
      statement[key] = {
        value: scale(value.value),
        source:
          value.source.kind === "derived"
            ? { ...value.source, formula: `${value.source.formula}; ${note}` }
            : { ...value.source, note: value.source.note ? `${value.source.note}; ${note}` : note },
      } satisfies SourcedValue;
      restated += 1;
    }
  };
  const incomes = [...financials.annual.incomeStatements, ...financials.quarterly.incomeStatements, ...(financials.ltm.incomeStatement ? [financials.ltm.incomeStatement] : [])];
  const balances = [...financials.annual.balanceSheets, ...financials.quarterly.balanceSheets, ...(financials.ltm.balanceSheet ? [financials.ltm.balanceSheet] : [])];
  // The LTM statements may be the same objects as the latest year's: each is restated once.
  for (const statement of new Set(incomes)) {
    const s = statement as unknown as Record<string, unknown> & { date: string };
    restate(s, COUNTS.income, (x) => x * ratio);
    restate(s, PER_SHARE.income, (x) => x / ratio);
  }
  for (const statement of new Set(balances)) {
    const s = statement as unknown as Record<string, unknown> & { date: string };
    restate(s, COUNTS.balance, (x) => x * ratio);
    restate(s, PER_SHARE.balance, (x) => x / ratio);
  }
  const warning: DataWarning = {
    code: SPLIT_WARNING,
    severity: "info",
    message: `The shares split ${ratioText(split)} (split effective ${split.date}), after the latest balance sheet: share counts and per-share figures filed before it are restated on the new basis (counts × ${ratio}, per-share figures ÷ ${ratio}), as the price is.`,
    period: "LTM",
  };
  financials.warnings.push(warning);
  return restated;
}
