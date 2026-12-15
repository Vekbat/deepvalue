import { z } from "zod";
import file from "./riskReviews.json";

/** Risk inputs a reviewer may acknowledge, plus "valuation" for a headline
 * value that moved because of betas. No other hold can be acknowledged. */
export const RISK_FIELDS = ["peerRiskPool", "peerBetaMedian", "startingBeta"] as const;
const value = z.union([z.number().refine(Number.isFinite), z.string().min(1), z.null()]);

// A valuation acknowledgement also names the exact beta contribution, so the
// same headline values reached by a different beta move hold again.
export const RiskReview = z.strictObject({
  session: z.iso.date(),
  ticker: z.string().regex(/^[A-Z][A-Z0-9.-]{0,9}$/),
  field: z.enum([...RISK_FIELDS, "valuation"]),
  before: value,
  after: value,
  contribution: z.number().refine(Number.isFinite).optional(),
  reviewer: z.string().min(2),
  evidence: z.string().min(20),
}).refine((r) => (r.field === "valuation") === (r.contribution !== undefined), "Only a valuation review names its beta contribution");
export type RiskReview = z.infer<typeof RiskReview>;

export const riskReviews: readonly RiskReview[] = z.strictObject({
  description: z.string(),
  reviews: z.array(RiskReview),
}).parse(file).reviews;

/** Acknowledgements apply only to the Friday session they were written for. */
export function reviewsFor(session: string, list: readonly RiskReview[] = riskReviews) {
  return list.filter((r) => r.session === session);
}

/** Exact match. The hold message prints each value at full precision. */
export function reviewed(list: readonly RiskReview[], ticker: string, field: RiskReview["field"],
  before: string | number | null, after: string | number | null, contribution?: number) {
  return list.some((r) => r.ticker === ticker && r.field === field && r.before === before && r.after === after &&
    r.contribution === contribution);
}

export const shown = (v: string | number | null) => (v === null ? "none" : String(v));
