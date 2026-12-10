/**
 * The figures the share image draws: HCA Healthcare on the saved data (prices of Dec 8, 2026).
 * The image renderer does not run the models, so they are written here, by
 * scripts/universe/share-figures.ts, and tests/landing/shareFigures.test.ts fails when the models no longer give them.
 */

/** Rounded to the dollar: the same bars the app draws. */
export const SHARE_BARS: { label: string; low: number; high: number; context?: boolean }[] = [
  { label: "52-week range", low: 354, high: 557, context: true },
  { label: "Comparables, EV / EBITDA", low: 190, high: 1102 },
  { label: "Discounted cash flow", low: 576, high: 960 },
  { label: "Leveraged buyout", low: 290, high: 324 },
];

/** The base-case DCF value per share, shown as the sample of a computed figure. */
export const SHARE_COMPUTED = 727.6;
