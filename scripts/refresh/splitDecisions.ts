import { z } from "zod";
import type { StockSplit } from "../../src/data/mapping/splits";
import file from "./reviewedSplits.json";

const day = z.iso.date();
/** A reviewer's decision on one held split: `apply` restates the statements for it, `ignore` never does. */
export const ReviewedSplit = z.strictObject({
  ticker: z.string().regex(/^[A-Z][A-Z0-9-]{0,9}$/),
  date: day,
  numerator: z.int().positive().max(Number.MAX_SAFE_INTEGER),
  denominator: z.int().positive().max(Number.MAX_SAFE_INTEGER),
  decision: z.enum(["apply", "ignore"]),
  reviewed: day,
  basis: z.string().min(20).max(500),
}).refine(r => r.numerator !== r.denominator && r.reviewed >= r.date, "A reviewed split changes the share count and is reviewed after it");
export type ReviewedSplit = z.infer<typeof ReviewedSplit>;
export const REVIEWED_SPLITS: readonly ReviewedSplit[] = z.strictObject({ description: z.string(), reviews: z.array(ReviewedSplit) })
  .parse(file).reviews;

export const sameSplit = (a: StockSplit, b: StockSplit) => a.date === b.date &&
  BigInt(a.numerator) * BigInt(b.denominator) === BigInt(b.numerator) * BigInt(a.denominator);

export function reviewedSplit(ticker: string, split: StockSplit, decisions = REVIEWED_SPLITS) {
  return decisions.find(d => d.ticker === ticker && sameSplit(d, split))?.decision;
}
