"use client";

import { useMemo } from "react";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { buildFootballField, METHOD_LABEL, type FootballField, type MissingRange, type ValuationRange } from "@/engines/football/engine";
import { percent, perShare } from "@/workspace/format";
import { SPONSOR_RETURN_BAND } from "@/workspace/model";
import { relativeRanges } from "@/workspace/relative";

const COUNT_WORD: Record<number, string> = { 3: "Three", 4: "Four", 5: "Five" };

/**
 * The football field for the open company: a bar for every method that has a
 * result, a reason for every one that has none, and the takeaway title that
 * says what the bars show. Shared by the Overview and the landing page's tear
 * sheet, so both say the same thing about the same numbers.
 */
export function useFootballField(): { field: FootballField; titleFor: (shown: FootballField) => string } {
  const { company, quote, results, comps, precedents } = useWorkspace();
  const deals = useWorkspaceState((state) => state.inputs.deals);
  const name = company.identity.name;

  const base = results.dcf.base.impliedSharePrice;
  const dcfWorks = results.dcf.base.projectedFinancials.length > 0 && Number.isFinite(base);
  const sponsor = results.sponsorPrice.base;

  const field = useMemo(() => {
    const ranges: ValuationRange[] = [];
    const missing: MissingRange[] = [];
    if (quote && quote.yearLow !== null && quote.yearHigh !== null) {
      ranges.push({ id: "market", method: "market", label: "52-week trading range", basis: "Low to high", low: quote.yearLow, mid: null, high: quote.yearHigh });
    }
    if (dcfWorks) {
      ranges.push({
        id: "dcf",
        method: "dcf",
        label: METHOD_LABEL.dcf,
        basis: "Downside to upside case",
        low: results.dcf.downside.impliedSharePrice,
        mid: base,
        high: results.dcf.upside.impliedSharePrice,
      });
    } else {
      missing.push({ id: "dcf", method: "dcf", label: METHOD_LABEL.dcf, reason: "It cannot be computed on the current assumptions." });
    }
    if (sponsor.reason === null && sponsor.atDemandingReturn !== null && sponsor.atMinimumReturn !== null) {
      ranges.push({
        id: "lbo",
        method: "lbo",
        label: METHOD_LABEL.lbo,
        basis: `What a sponsor can pay for a ${percent(SPONSOR_RETURN_BAND.demanding, 0)} to ${percent(SPONSOR_RETURN_BAND.minimum, 0)} return`,
        low: sponsor.atDemandingReturn,
        mid: null,
        high: sponsor.atMinimumReturn,
      });
    } else {
      missing.push({ id: "lbo", method: "lbo", label: METHOD_LABEL.lbo, reason: sponsor.reason ?? "No price reaches the target return." });
    }
    const relative = relativeRanges(comps, precedents, deals);
    return buildFootballField({ ranges: [...ranges, ...relative.ranges], missing: [...missing, ...relative.missing], sharePrice: quote?.price ?? null });
  }, [quote, dcfWorks, base, results.dcf.downside.impliedSharePrice, results.dcf.upside.impliedSharePrice, sponsor, comps, precedents, deals]);

  /** The takeaway for the bars on show: with more than two methods it speaks for all of them. Sample bars are not methods. */
  const titleFor = (shown: FootballField): string => {
    const dcfRange = field.ranges.find((range) => range.id === "dcf");
    const lboRange = field.ranges.find((range) => range.id === "lbo");
    const against = quote ? `, against ${perShare(quote.price)} ${quote.manual ? "entered as the share price" : "in the market"}` : "";
    const weighed = shown.ranges.filter((range) => range.method !== "market" && !range.illustrative);
    const methodCount = new Set(weighed.map((range) => range.method)).size;
    if (!dcfRange) return `The DCF for ${name} cannot be computed on the current assumptions`;
    if (methodCount >= 3) {
      return `${COUNT_WORD[methodCount] ?? methodCount} methods put ${name} between ${perShare(Math.min(...weighed.map((range) => range.low)))} and ${perShare(Math.max(...weighed.map((range) => range.high)))} a share${
        shown.overlap ? `; every one of them covers ${perShare(shown.overlap.low)} to ${perShare(shown.overlap.high)}` : "; no single price sits inside every method's range"
      }${against}`;
    }
    if (lboRange) {
      return `The DCF puts ${name} at ${perShare(dcfRange.low)} to ${perShare(dcfRange.high)} a share; a buyout supports ${perShare(lboRange.low)} to ${perShare(lboRange.high)}${against}`;
    }
    return `The DCF puts ${name} at ${perShare(dcfRange.low)} to ${perShare(dcfRange.high)} a share${against || `, with ${perShare(base)} in the base case`}`;
  };

  return { field, titleFor };
}
