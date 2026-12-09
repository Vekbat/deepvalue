// =============================================================================
// THE REVIEW REASON, RECOMPUTED ON EDIT
// A company whose default figures failed a check opens under review, with the
// reason the universe report saved (src/data/universe/companies.json). Once the
// analyst changes an assumption the saved sentence describes figures no longer
// on screen, so the reason is recomputed from the results in use.
//
// ADAPTER. The checks belong to src/data/universe/checks.ts (`inputChecks`,
// `outputChecks`), written on the gates branch. Until that branch is merged this
// file carries a stand-in with the same shape: `{ code, reason }[]`, each reason
// a sentence naming its driver. After the merge, replace the two stand-ins with
//   import { inputChecks, outputChecks } from "@/data/universe/checks";
// and keep `liveReview` as it is. Pure.
// =============================================================================

import type { MarketQuote } from "@/data/providers/types";
import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import type { CompanyLens } from "./lens";
import type { WorkspaceResults } from "./model";

export interface CheckResult {
  code: string;
  reason: string;
}

/** The DCF ÷ share price band the universe report accepts (the gate, unchanged). */
const PRICE_BAND = { low: 0.33, high: 3 } as const;

const m = (x: number): string => Math.round(x).toLocaleString("en-US");

/** Stand-in for checks.ts `inputChecks`: a cost line above revenue in the latest period. */
export function inputChecks(financials: HistoricalFinancials): CheckResult[] {
  const income = financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements);
  const cashFlow = financials.ltm.cashFlowStatement ?? latest(financials.annual.cashFlowStatements);
  const revenue = income?.revenue ?? null;
  if (!(typeof revenue === "number" && revenue > 0)) return [];
  const out: CheckResult[] = [];
  const lines: [string, number | null | undefined][] = [
    ["D&A", cashFlow?.depreciationAndAmortization ?? income?.depreciationAndAmortization],
    ["Capital expenditure", cashFlow?.capitalExpenditure !== null && cashFlow?.capitalExpenditure !== undefined ? Math.abs(cashFlow.capitalExpenditure) : null],
    ["Stock-based compensation", cashFlow?.stockBasedCompensation],
  ];
  for (const [label, value] of lines) {
    if (typeof value === "number" && value > revenue) {
      out.push({ code: "line-above-revenue", reason: `${label} of ${m(value / 1e6)}m is ${(value / revenue).toFixed(1)}x revenue in the latest period` });
    }
  }
  return out;
}

/** Stand-in for checks.ts `outputChecks`: what the base case DCF says, against the price and its own parts. */
export function outputChecks({ results, quote }: { results: WorkspaceResults; quote: MarketQuote | null }): CheckResult[] {
  const dcf = results.dcf.base;
  const out: CheckResult[] = [];
  const years = dcf.projectedFinancials;
  if (years.length > 0 && years.every((year) => year.capex > year.ebitda)) {
    out.push({ code: "capex-above-ebitda", reason: "Capex is above EBITDA in every projected year" });
  }
  const first = years[0];
  if (first && first.ebitda > 0 && first.ufcf > first.ebitda) {
    out.push({ code: "ufcf-above-ebitda", reason: `Year-one unlevered free cash flow of ${m(first.ufcf)}m is above EBITDA of ${m(first.ebitda)}m` });
  }
  const share = dcf.terminalValue.tvAsPctOfEV;
  if (Number.isFinite(share) && (share < 0 || share > 1)) {
    out.push({ code: "terminal-share", reason: `The terminal value is ${Math.round(share * 100)}% of enterprise value` });
  }
  const price = quote?.price ?? null;
  if (price !== null && price > 0 && Number.isFinite(dcf.impliedSharePrice)) {
    const ratio = dcf.impliedSharePrice / price;
    if (ratio < PRICE_BAND.low || ratio > PRICE_BAND.high) {
      out.push({ code: "dcf-outside-range", reason: `The DCF gives ${ratio < 0 ? "a negative value" : `${ratio.toFixed(2)}x the share price`} on the assumptions in use` });
    }
  }
  return out;
}

/**
 * The lens with its review reason as the figures in use give it. At the starting assumptions the saved reason stands
 * (the report's own words). Once an assumption is changed, the reason is the checks on the statements and the results
 * in use; when none fails, the company is no longer under review for this session. A company not opened under review
 * is left as it is: a check is a gate on the defaults, not on the analyst's judgement.
 */
export function liveReview(
  lens: CompanyLens,
  edited: boolean,
  financials: HistoricalFinancials,
  results: WorkspaceResults,
  quote: MarketQuote | null,
): CompanyLens {
  if (!lens.review || !edited) return lens;
  const reasons = [...inputChecks(financials), ...outputChecks({ results, quote })].map((check) => check.reason);
  const review = reasons.length > 0 ? `${reasons.join("; ")}.` : null;
  return review === lens.review ? lens : { ...lens, review, reviewEdited: true };
}
