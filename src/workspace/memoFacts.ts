// =============================================================================
// FACTS FOR THE MEMO
// Everything the valuation memo may say, as a list of labelled figures written
// exactly as the app shows them. Claude is given this list and nothing else, so
// what it can state is limited to what the models computed. Pure.
// =============================================================================

import type { Fact } from "@/ai/memo";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { MULTIPLE_LABEL } from "@/engines/comps/engine";
import type { PrecedentsResult } from "@/engines/precedents/engine";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { millions, multiple, percent, perShare } from "./format";
import { SPONSOR_RETURN_BAND, type WorkspaceInputs, type WorkspaceResults } from "./model";
import type { PeerFigures } from "./peers";
import type { CompsView } from "./relative";

const MILLION = 1_000_000;
const CASE = { downside: "downside", base: "base", upside: "upside" } as const;
const METHOD_WORDS = {
  perpetuity: "perpetuity growth",
  exitMultiple: "exit multiple",
  blended: "a blend of perpetuity growth and exit multiple",
} as const;

export interface MemoFactsInput {
  company: CompanyFinancials;
  subject: PeerFigures;
  quote: MarketQuote | null;
  inputs: WorkspaceInputs;
  results: WorkspaceResults;
  comps: CompsView;
  precedents: PrecedentsResult;
  /** Notes on what the starting assumptions had to assume. */
  notes: string[];
}

export function memoFacts({ company, subject, quote, inputs, results, comps, precedents, notes }: MemoFactsInput): Fact[] {
  const facts: Fact[] = [];
  const add = (label: string, value: string | null): void => {
    if (value !== null && value !== "—") facts.push({ label, value });
  };
  const dollars = (value: number | null): string | null => (value === null ? null : "$" + millions(value / MILLION) + " million");

  // ── The company ───────────────────────────────────────────────────────────
  add("Industry", company.identity.sicDescription ?? null);
  add("Revenue, " + subject.period, dollars(subject.revenue));
  add("EBITDA, " + subject.period, dollars(subject.ebitda));
  if (subject.revenue && subject.ebitda !== null) add("EBITDA margin, " + subject.period, percent(subject.ebitda / subject.revenue));
  add("Net income, " + subject.period, dollars(subject.netIncome));
  add("Net debt plus noncontrolling interests and preferred stock, latest balance sheet", dollars(subject.netDebtAndOtherClaims));
  if (quote) add(quote.manual ? "Share price, entered by the analyst" : "Share price, " + quote.asOf, perShare(quote.price));
  else facts.push({ label: "Share price", value: "None available, so no method is compared with the market." });

  // ── Discounted cash flow ──────────────────────────────────────────────────
  const base = results.dcf.base;
  if (base.projectedFinancials.length > 0) {
    for (const c of VALUATION_CASES) add("DCF value per share, " + CASE[c] + " case", perShare(results.dcf[c].impliedSharePrice));
    add("DCF enterprise value, base case", "$" + millions(base.enterpriseValue) + " million");
    add("DCF discount rate (WACC)", percent(base.wacc.wacc, 2));
    add("DCF terminal growth rate", percent(inputs.dcf.terminalGrowthRate, 2));
    add("DCF exit multiple of EBITDA", multiple(inputs.dcf.exitMultiple));
    add("DCF terminal value method", METHOD_WORDS[inputs.dcf.terminalValueMethod]);
    add("Share of DCF enterprise value that is terminal value, base case", percent(base.terminalValue.tvAsPctOfEV, 0));
    add("DCF projection horizon", inputs.shared.projectionYears + " years");
    add("Projected revenue growth, first year, base case", percent(base.projectedFinancials[0]!.revenueGrowthRate));
    add("Projected revenue growth, final year, base case", percent(base.projectedFinancials.at(-1)!.revenueGrowthRate));
    add("Projected EBITDA margin, first year, base case", percent(base.projectedFinancials[0]!.ebitdaMargin));
    if (base.reverseDCF.impliedRevenueCAGR !== null && quote) {
      add("Yearly revenue growth the share price implies, on the DCF's other assumptions", percent(base.reverseDCF.impliedRevenueCAGR));
    }
  } else {
    facts.push({ label: "DCF", value: "No result: the model could not be computed on the current assumptions." });
  }

  // ── Leveraged buyout ──────────────────────────────────────────────────────
  const lbo = results.lbo.base;
  if (lbo.ok) {
    for (const c of VALUATION_CASES) {
      const result = results.lbo[c];
      if (result.ok) add("Buyout return to the sponsor (IRR), " + CASE[c] + " case", percent(result.output.returns.grossIrr));
    }
    add("Buyout multiple of money, base case", multiple(lbo.output.returns.grossMoic, 2));
    add("Buyout entry multiple of EBITDA", multiple(lbo.output.entryValuation.entryMultiple));
    add("Buyout exit multiple of EBITDA, base case", multiple(lbo.output.exitAnalysis.exitMultiple));
    add("Buyout holding period", inputs.deal.exitYear + " years");
    const price = results.sponsorPrice.base;
    if (price.reason === null) {
      add("Price per share a sponsor could pay for a " + percent(SPONSOR_RETURN_BAND.minimum, 0) + " yearly return, base case", perShare(price.atMinimumReturn));
      add("Price per share a sponsor could pay for a " + percent(SPONSOR_RETURN_BAND.demanding, 0) + " yearly return, base case", perShare(price.atDemandingReturn));
    }
  } else {
    facts.push({ label: "Leveraged buyout", value: "No result: " + lbo.error });
  }

  // ── Trading comparables ───────────────────────────────────────────────────
  if (comps.result.implied.length > 0) {
    add("Trading comparables: peers", comps.peers.map((peer) => peer.name).join(", "));
    if (comps.peers.some((peer) => peer.price === null)) {
      facts.push({ label: "Caveat on the comparables", value: "Peer share prices were entered by hand, not read from a market data source." });
    }
    for (const range of comps.result.implied) {
      const label = MULTIPLE_LABEL[range.kind];
      add("Peers' median " + label, multiple(range.mid.multiple));
      if (range.low.perShare !== null && range.high.perShare !== null) {
        add("Value per share on peers' " + label + ", lower to upper quartile", perShare(range.low.perShare) + " to " + perShare(range.high.perShare));
        add("Value per share on peers' median " + label, perShare(range.mid.perShare));
      }
    }
  } else {
    facts.push({ label: "Trading comparables", value: "No result: fewer than three peers have a share price." });
  }

  // ── Precedent transactions ────────────────────────────────────────────────
  const sample = inputs.deals.length > 0 && inputs.deals.every((deal) => deal.sample);
  if (sample || inputs.deals.length === 0 || precedents.implied.length === 0) {
    facts.push({
      label: "Precedent transactions",
      value: sample ? "No result: only sample deals are loaded, which are invented and must not be used." : "No result: too few real deals were entered.",
    });
  } else {
    add("Precedent transactions: number of deals", String(inputs.deals.length));
    for (const range of precedents.implied) {
      const applied = range.method === "premium" ? percent(range.applied.mid, 0) : multiple(range.applied.mid);
      add("Deals' median " + range.label, applied);
      add("Value per share on deals' " + range.label + ", lower to upper quartile", perShare(range.low) + " to " + perShare(range.high));
    }
  }

  // ── What to know about the data ───────────────────────────────────────────
  for (const warning of company.warnings.filter((entry) => !entry.code.endsWith("-not-possible"))) {
    facts.push({ label: "Data note", value: warning.message });
  }
  for (const note of notes) facts.push({ label: "Note on the starting assumptions", value: note });
  if (base.terminalValue.tvAsPctOfEV > 0.75) {
    facts.push({ label: "Caveat", value: "Most of the DCF value is terminal value, so it depends mostly on the terminal growth rate and the exit multiple." });
  }
  return facts;
}
