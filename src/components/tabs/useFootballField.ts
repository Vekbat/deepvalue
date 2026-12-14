"use client";

import { valuationNotice } from "@/workspace/valuationNotice";
import { useMemo } from "react";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { buildFootballField, METHOD_LABEL, type FootballField, type MissingRange, type ValuationRange } from "@/engines/football/engine";
import { percent, perShare } from "@/workspace/format";
import { MULTIPLE_LABEL } from "@/engines/comps/engine";
import { latest } from "@/engines/shared/financials";
import type { ValuationCase } from "@/engines/shared/defaults";
import { headlineWithComps, type HeadlineLens } from "@/workspace/lens";
import { dcfRange, dcfRangeBasis, SPONSOR_RETURN_BAND } from "@/workspace/model";
import { relativeRanges } from "@/workspace/relative";

const COUNT_WORD: Record<number, string> = { 3: "Three", 4: "Four", 5: "Five" };

/**
 * The football field for the open company: a bar for every method that has a
 * result, a reason for every one that has none, and the takeaway title that
 * says what the bars show. Shared by the Overview and the landing page's tear
 * sheet. Each caller supplies the case its reader picked.
 */
export function useFootballField(valuationCase: ValuationCase = "base"): { field: FootballField; titleFor: (shown: FootballField) => string; lens: HeadlineLens & { withheld?: string } } {
  const { company, quote, results, comps, precedents } = useWorkspace();
  const deals = useWorkspaceState((state) => state.inputs.deals);
  const name = company.identity.name;

  const dcf = results.dcf[valuationCase];
  const base = dcf.impliedSharePrice;
  const range = useMemo(() => dcfRange(dcf), [dcf]);
  const rangeBasis = useMemo(() => dcfRangeBasis(dcf, `${valuationCase.charAt(0).toUpperCase()}${valuationCase.slice(1)} case`), [dcf, valuationCase]);
  const dcfWorks = dcf.projectedFinancials.length > 0 && Number.isFinite(base) && range !== null;
  const sponsor = results.sponsorPrice[valuationCase];

  const lens = useValuationLead(valuationCase);
  const field = useMemo(() => {
    const ranges: ValuationRange[] = [];
    const missing: MissingRange[] = [];
    if (quote && quote.yearLow !== null && quote.yearHigh !== null) {
      ranges.push({ id: "market", method: "market", label: "52-week trading range", basis: "Low to high", low: quote.yearLow, mid: null, high: quote.yearHigh });
    }
    if (lens.withheld) return buildFootballField({ ranges, missing, sharePrice: quote?.price ?? null });
    if (dcfWorks) {
      ranges.push({
        id: "dcf",
        method: "dcf",
        label: METHOD_LABEL.dcf,
        basis: rangeBasis,
        low: range!.low,
        mid: base,
        high: range!.high,
      });
    } else {
      missing.push({ id: "dcf", method: "dcf", label: METHOD_LABEL.dcf, reason: "It cannot be computed on the current assumptions." });
    }
    if (sponsor.reason === null && sponsor.atDemandingReturn !== null && sponsor.atMinimumReturn !== null) {
      ranges.push({
        id: "lbo",
        method: "lbo",
        label: METHOD_LABEL.lbo,
        // Too large for any sponsor: drawn hatched, for reference, and left out of the overlap and the title.
        basis: sponsor.tooLarge
          ? "For reference only: larger than any buyout done so far"
          : `What a sponsor can pay: for ${percent(SPONSOR_RETURN_BAND.demanding, 0)} a year at the low end, ${percent(SPONSOR_RETURN_BAND.minimum, 0)} at the high`,
        low: sponsor.atDemandingReturn,
        mid: null,
        high: sponsor.atMinimumReturn,
        ...(sponsor.tooLarge ? { illustrative: true } : {}),
      });
    } else {
      missing.push({ id: "lbo", method: "lbo", label: METHOD_LABEL.lbo, reason: sponsor.reason ?? sponsor.demandingReason ?? "No price reaches the target return." });
    }
    const relative = relativeRanges(comps, precedents, deals);
    return buildFootballField({ ranges: [...ranges, ...relative.ranges], missing: [...missing, ...relative.missing], sharePrice: quote?.price ?? null });
  }, [quote, dcfWorks, base, range, rangeBasis, sponsor, comps, precedents, deals, lens.withheld]);

  /** The takeaway for the bars on show: with more than two methods it speaks for all of them. Sample bars are not methods. */
  const titleFor = (shown: FootballField): string => {
    if (lens.withheld) return "Valuation withheld. " + lens.withheld;
    const dcfRange = field.ranges.find((range) => range.id === "dcf");
    const lboRange = field.ranges.find((range) => range.id === "lbo" && !range.illustrative);
    const against = quote ? `, against ${perShare(quote.price)} ${quote.manual ? "entered as the share price" : "in the market"}` : "";
    // The comparables lead: their multiple's range first, the DCF's beside it.
    if (lens.lead === "comps") {
      const comps =
        field.ranges.find((range) => range.id === `comps-${lens.multiple}`) ?? field.ranges.find((range) => range.method === "comps");
      if (comps) {
        const kind = comps.id.replace(/^comps-/, "") as keyof typeof MULTIPLE_LABEL;
        const dcf = dcfRange ? `; the DCF says ${perShare(dcfRange.low)} to ${perShare(dcfRange.high)}` : "";
        return `On peers' ${MULTIPLE_LABEL[kind] ?? "multiples"}, ${name} is worth ${perShare(comps.low)} to ${perShare(comps.high)} a share${against}${dcf}`;
      }
    }
    // Neither the comparables nor the DCF gives the shares a positive value: the title says so.
    if (lens.lead === "none" && lens.notMeaningful) return lens.notMeaningful;
    if (lens.lead === "none") return `Neither the comparables nor the DCF gives ${name}'s shares a positive value${against}`;
    const weighed = shown.ranges.filter((range) => range.method !== "market" && !range.illustrative);
    const methodCount = new Set(weighed.map((range) => range.method)).size;
    if (!dcfRange) return `The DCF for ${name} cannot be computed on the current assumptions`;
    if (methodCount >= 3) {
      const low = Math.min(...weighed.map((range) => range.low));
      const high = Math.max(...weighed.map((range) => range.high));
      const count = COUNT_WORD[methodCount] ?? String(methodCount);
      // The analyst's question is where the price sits against value, so that leads when the methods agree on it.
      if (quote && weighed.every((range) => range.high < quote.price)) {
        return `Every method values ${name} below its ${perShare(quote.price)} ${quote.manual ? "entered price" : "share price"}, at ${perShare(low)} to ${perShare(high)} a share`;
      }
      if (quote && weighed.every((range) => range.low > quote.price)) {
        return `Every method values ${name} above its ${perShare(quote.price)} ${quote.manual ? "entered price" : "share price"}, at ${perShare(low)} to ${perShare(high)} a share`;
      }
      const shared = shown.overlaps.map((band) => band.low === band.high
        ? perShare(band.low)
        : `${perShare(band.low)} to ${perShare(band.high)}`);
      return `${count} methods put ${name} at ${perShare(low)} to ${perShare(high)} a share${against}. ${shared.length ? `All cover ${shared.join(" and ")}` : "No price is common to every method"}`;
    }
    if (lboRange) {
      return `The DCF puts ${name} at ${perShare(dcfRange.low)} to ${perShare(dcfRange.high)} a share; a buyout supports ${perShare(lboRange.low)} to ${perShare(lboRange.high)}${against}`;
    }
    return `The DCF puts ${name} at ${perShare(dcfRange.low)} to ${perShare(dcfRange.high)} a share${against || `, with ${perShare(base)} in the ${valuationCase} case`}`;
  };

  return { field, titleFor, lens };
}

export function useValuationLead(valuationCase: ValuationCase) {
  const { company, results, comps, lens: companyLens, financials } = useWorkspace();
  const dcf = results.dcf[valuationCase];
  const base = dcf.impliedSharePrice;
  // Where the headline leads: the comparables for a utility, managed care, a company under review, negative EBITDA
  // or a DCF resting more than 90% on its terminal value; the DCF otherwise, or where the comparables give no positive
  // value; nothing where neither does.
  const ltmEbitda = (financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements))?.ebitda ?? null;
  const terminalShare = dcf.terminalValue.tvAsPctOfEV;
  const lens = useMemo(
    () =>
      headlineWithComps(
        companyLens,
        { ltmEbitda, terminalShare: Number.isFinite(terminalShare) ? terminalShare : null, dcfValue: Number.isFinite(base) ? base : null },
        comps.result.implied,
      ),
    [companyLens, ltmEbitda, terminalShare, base, comps],
  );

  const peer = comps.result.implied.find(r => r.kind === lens.multiple);
  const withheld = valuationNotice(company, companyLens, lens.lead, peer?.mid.perShare);
  return { ...lens, withheld };
}

export function valuationCell(lens: HeadlineLens & { withheld?: string }, valuationCase: ValuationCase) {
  if (lens.withheld || lens.lead === "none") return null;
  return lens.lead === "comps" ? `overview-relative/comps-${lens.multiple}/mid` : `overview-methods/dcfPerShare/${valuationCase}`;
}
