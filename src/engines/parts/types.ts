// =============================================================================
// SUM OF THE PARTS: INPUTS AND OUTPUTS
// A company valued as the sum of its businesses and holdings: each part has a
// metric (fee-related earnings, EBITDA, a book value, a market value, cash), a
// method (a multiple of earnings, a multiple of book, market value, face value,
// or the insurer method) and the debt or other claims it carries; the parts add
// to an enterprise sum that a bridge (corporate debt, preferred, noncontrolling
// interests, corporate cash) turns into equity per share. Every figure that
// enters is sourced; every figure that comes out is a step with its formula and
// the figures it was worked from. The source type is the caller's (`S`): the
// engine passes it through and never reads it. Pure.
// =============================================================================

/** A figure that enters the sum, with the caller's own record of where it came from. */
export interface PartsFigure<S> {
  value: number;
  source: S;
}

/**
 * How a part is valued.
 * - multiple: metric (earnings: fee-related earnings, EBITDA) × a multiple.
 * - bookMultiple: metric (a book value) × a multiple of book (1.0 is book).
 * - insurer: an owned insurer's book (excluding AOCI for a life insurer) × the life insurers' price to book.
 * - marketValue: a holding at market, less tax at a rate on its unrealized gain where its cost is given.
 * - faceValue: an amount at face, less a haircut where one is set (net accrued performance fees at 70% of face).
 */
export type PartMethod = "multiple" | "bookMultiple" | "insurer" | "marketValue" | "faceValue";

/** An assumption the caller chose, and why (shown with it). */
export interface PartsAssumption {
  value: number;
  /** Where it came from, e.g. "1.5 × the traditional managers' median EV/EBITDA, 11.46x (BLK, TROW, BEN, IVZ)". */
  basis: string;
}

/** A claim a part carries: the debt of a business valued on EV/EBITDA, or the float that funds an insurer's investments. */
export interface PartClaim<S> {
  label: string;
  figure: PartsFigure<S>;
}

export interface PartInput<S> {
  /** Stable id, e.g. "realEstate" or "bnsf". */
  id: string;
  label: string;
  method: PartMethod;
  /** The figure the method applies to, and what it is, e.g. "Fee-related earnings, FY2025". Null when not filed. */
  metric: { label: string; figure: PartsFigure<S> | null };
  /** For multiple, bookMultiple and insurer: the multiple, e.g. 17.18 (x). Null when no peer figure can set it. */
  multiple?: PartsAssumption | null;
  /** What the multiple is, e.g. "EV/EBITDA" or "P/B ex-AOCI". */
  multipleLabel?: string;
  /** For faceValue (and marketValue): the share of the metric taken off, e.g. 0.3 to count 70%. */
  haircut?: PartsAssumption | null;
  /** For marketValue: tax at this rate on the unrealized gain (market − cost), where the cost is given. */
  tax?: { rate: PartsAssumption; cost: PartsFigure<S> | null } | null;
  /** Debt or other claims the part carries, taken off its gross value. */
  claims?: PartClaim<S>[];
  /** Left out of the sum (shown, not added) when false. */
  included?: boolean;
}

export interface BridgeInput<S> {
  /** Debt the parts do not carry themselves (the parent's and the corporate notes). */
  corporateDebt: PartsFigure<S> | null;
  preferred: PartsFigure<S> | null;
  /** Owners' claims inside the parts that are not the company's. */
  noncontrollingInterests: PartsFigure<S> | null;
  /** Cash the parts do not count themselves. */
  corporateCash: PartsFigure<S> | null;
  /** The shares the value is spread over: common shares and any units exchangeable for them one for one. */
  shares: { label: string; figure: PartsFigure<S> }[];
}

export interface PartsInput<S> {
  parts: PartInput<S>[];
  bridge: BridgeInput<S>;
}

/** A figure the engine worked, with its formula and the figures it was worked from (by label). */
export interface PartsStep<S> {
  label: string;
  value: number;
  formula: string;
  /** The entering figures this step used, each with its source. */
  inputs: { label: string; value: number; source: S }[];
}

export interface PartResult<S> {
  id: string;
  label: string;
  method: PartMethod;
  included: boolean;
  metricLabel: string;
  metric: PartsFigure<S> | null;
  multiple: PartsAssumption | null;
  multipleLabel: string | null;
  haircut: PartsAssumption | null;
  taxRate: PartsAssumption | null;
  /** Tax on the unrealized gain, for a holding at market with its cost given. */
  tax: number | null;
  /** Before the claims the part carries. */
  gross: number | null;
  claims: { label: string; value: number; source: S }[];
  claimsTotal: number;
  /** Gross − claims; null when the metric or the multiple is missing. */
  value: number | null;
  /** Value ÷ the sum of the included parts' values; null when the sum is not positive or the part has no value. */
  shareOfTotal: number | null;
  perShare: number | null;
  /** How the value was worked, one step at a time. */
  steps: PartsStep<S>[];
  /** Why the part has no value, where it has none. */
  missing: string | null;
}

export interface BridgeResult<S> {
  sumOfParts: number;
  corporateDebt: number;
  preferred: number;
  noncontrollingInterests: number;
  corporateCash: number;
  equityValue: number;
  shares: number | null;
  perShare: number | null;
  /** Sum of the parts → less debt → less preferred → less NCI → plus cash → equity → per share, each sourced. */
  steps: PartsStep<S>[];
}

export interface PartsResult<S> {
  parts: PartResult<S>[];
  bridge: BridgeResult<S>;
  /** Every included part has a value. */
  complete: boolean;
  /** Included parts with no value, by label. */
  unvalued: string[];
}
