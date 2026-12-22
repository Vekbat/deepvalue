// =============================================================================
// FACTS FOR THE MEMO
// Everything the valuation memo may say, as a list of labelled figures written
// exactly as the app shows them. Claude is given this list and nothing else, so
// what it can state is limited to what the models computed. Pure.
// =============================================================================

import type { Fact } from "@/ai/memo";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import { discountStress } from "@/engines/dcf/engine";
import { MULTIPLE_LABEL } from "@/engines/comps/engine";
import { includedInPrecedents, type PrecedentsResult } from "@/engines/precedents/engine";
import { VALUATION_CASES } from "@/engines/shared/defaults";
import { industryName, longDate, millions, multiple, percent, perShare, withSign } from "./format";
import { SPONSOR_RETURN_BAND, type WorkspaceInputs, type WorkspaceResults } from "./model";
import type { PeerFigures } from "./peers";
import { UNITS_INCOME_LABEL, unitsIncomeSource } from "./peerSources";
import type { CompsView } from "./relative";
import type { FigureSource } from "./store";
import { caseValuationNotice } from "./valuationNotice";
import { carriedFrom, heldFor, holdNote, holdParts, holdReason, holdTitle } from "@/data/universe/filingHolds";

/** Where a fact belongs in the list shown beside the memo. */
export type FactGroup = "company" | "dcf" | "lbo" | "comps" | "precedents" | "notes";

export const FACT_GROUP_LABEL: Record<FactGroup, string> = {
  company: "The company",
  dcf: "Discounted cash flow",
  lbo: "Leveraged buyout",
  comps: "Trading comparables",
  precedents: "Precedent transactions",
  notes: "What to know about the data",
};

/**
 * A fact as the app keeps it: what Claude is given (label and value), plus
 * where it sits in the list and, for a figure, where it comes from, so a
 * figure in the memo can be traced as far as the same figure in a tab. A fact
 * with no source is words: a note, a name, a caveat.
 */
export interface ModelFact extends Fact {
  group: FactGroup;
  source?: FigureSource;
}

/** Only what is sent to Claude. */
export const asSent = (facts: ModelFact[]): Fact[] => facts.map(({ label, value }) => ({ label, value }));

const model = (formula: string): FigureSource => ({ kind: "model", formula });
const input = (basis: string): FigureSource => ({ kind: "input", basis });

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
  lens?: import("./lens").CompanyLens;
}

export function memoFacts({ company, subject, quote, inputs, results, comps, precedents, notes, lens }: MemoFactsInput): ModelFact[] {
  const facts: ModelFact[] = [];
  let group: FactGroup = "company";
  /** A figure, with where it comes from. */
  const add = (label: string, value: string | null, source: FigureSource): void => {
    if (value !== null && value !== "—") facts.push({ label, value, group, source });
  };
  /** Words: a note, a name, a caveat. */
  const say = (label: string, value: string): void => {
    facts.push({ label, value, group });
  };
  const filed = subject.sources;
  const dollars = (value: number | null): string | null => (value === null ? null : withSign(millions(value / MILLION)) + " million");

  // ── The company ───────────────────────────────────────────────────────────
  if (company.identity.sicDescription) say("Industry", industryName(company.identity.sicDescription));
  const derivedFrom = (formula: string): FigureSource => ({ kind: "derived", formula });
  add("Revenue, " + subject.period, dollars(subject.revenue), filed?.revenue ?? derivedFrom("From the company's filings."));
  add("EBITDA, " + subject.period, dollars(subject.ebitda), filed?.ebitda ?? derivedFrom("Operating income + depreciation and amortisation."));
  if (subject.revenue && subject.ebitda !== null) add("EBITDA margin, " + subject.period, percent(subject.ebitda / subject.revenue), derivedFrom("EBITDA ÷ revenue."));
  // An Up-C's net income includes the exchangeable units' share, as its P / E reads it: labelled so, its source the sum.
  if (subject.unitsIncome) add(UNITS_INCOME_LABEL + ", " + subject.period, dollars(subject.netIncome), filed?.netIncome ?? unitsIncomeSource(subject.unitsIncome));
  else add("Net income, " + subject.period, dollars(subject.netIncome), filed?.netIncome ?? derivedFrom("From the company's filings."));
  add(
    "Net debt plus noncontrolling interests and preferred stock, latest balance sheet",
    dollars(subject.netDebtAndOtherClaims),
    filed?.netDebtAndOtherClaims ?? derivedFrom("Total debt − cash − short-term investments + noncontrolling interests + preferred stock."),
  );
  if (quote) {
    add(
      quote.manual ? "Share price, entered by the analyst" : "Share price, " + longDate(quote.asOf),
      perShare(quote.price),
      quote.manual ? input("Typed in the company bar.") : { kind: "market", source: quote.source, asOf: quote.asOf },
    );
  } else say("Share price", "None available, so no method is compared with the market.");

  // ── Discounted cash flow ──────────────────────────────────────────────────
  group = "dcf";
  const base = results.dcf.base;
  // The memo reads the base case, withheld exactly as the Overview, the Terminal and the workbook's Cover withhold it.
  // A withheld company states no value per share by any method; the model behind it is unchanged.
  const withheld = caseValuationNotice(company, lens, subject.ebitda, base, comps.result.implied);
  const hold = lens?.filingHold;
  if (hold) {
    // The hold's reason as separate facts, each within the memo request's limit, however many filings and checks hold
    // it (holdParts): one long caveat could exceed it and stop the memo step. Anything the lens adds follows.
    const parts = holdParts(hold);
    const checks = parts.filter((part) => part.label === "Model review").length;
    let check = 0;
    for (const part of parts) {
      const label = part.label === "Valuation withheld" || part === parts[0] ? "Caveat" : part.label === "Model review" && checks > 1
        ? "Caveat: model review, " + ++check + " of " + checks : "Caveat: " + part.label.toLowerCase();
      say(label, part.text);
    }
    const reason = holdReason(hold);
    const rest = withheld?.startsWith(reason) ? withheld.slice(reason.length).trim() : withheld;
    if (rest) say("Caveat on the statements", rest);
  } else if (withheld) say("Caveat", withheld);
  if (lens?.review && !withheld?.includes(lens.review)) say("Caveat on valuation reliability", lens.review);
  if (lens?.differentLens) say("Caveat on valuation method", lens.differentLens);
  // Held for an unresolved SEC filing or a failed weekly check (plan P4): no view values the company, so the memo states
  // no model output at all.
  const held = Boolean(lens?.filingHold);
  const pending = lens?.filingHold ? (carriedFrom(lens.filingHold) ? holdTitle(lens.filingHold) + "." : `Withheld pending ${heldFor(lens.filingHold)}.`) : "";
  if (held) {
    say("DCF", pending);
  } else if (withheld) {
    say("DCF", "Withheld with the valuation. The DCF tab shows its cash flows as diagnostics only.");
  } else if (base.projectedFinancials.length > 0 && !base.errors.length) {
    for (const c of VALUATION_CASES) {
      if (results.dcf[c].errors.length) continue;
      add("DCF value per share, " + CASE[c] + " case", perShare(results.dcf[c].impliedSharePrice), model(`Equity value ÷ diluted shares, in the ${CASE[c]} case. See the DCF tab.`));
    }
    add("DCF enterprise value, base case", withSign(millions(base.enterpriseValue)) + " million", model("Present value of the projected free cash flows + present value of the terminal value."));
    add("DCF discount rate (WACC)", percent(base.wacc.wacc, 2), model("Cost of equity and after-tax cost of debt, weighted by their shares of capital. See the DCF tab."));
    add("DCF terminal growth rate", percent(inputs.dcf.terminalGrowthRate, 2), input("An assumption on the DCF tab."));
    add("DCF exit multiple of EBITDA", multiple(inputs.dcf.exitMultiple), input("An assumption on the DCF tab."));
    say("DCF terminal value method", METHOD_WORDS[inputs.dcf.terminalValueMethod]);
    add("Share of DCF enterprise value that is terminal value, base case", percent(base.terminalValue.tvAsPctOfEV, 0), model("Present value of the terminal value ÷ enterprise value."));
    add("DCF projection horizon", inputs.shared.projectionYears + " years", input("An assumption shared by the DCF and the buyout."));
    add("Projected revenue growth, first year, base case", percent(base.projectedFinancials[0]!.revenueGrowthRate), input("An operating assumption, shared by the DCF and the buyout."));
    add("Projected revenue growth, final year, base case", percent(base.projectedFinancials.at(-1)!.revenueGrowthRate), input("An operating assumption, shared by the DCF and the buyout."));
    add("Projected EBITDA margin, first year, base case", percent(base.projectedFinancials[0]!.ebitdaMargin), model("Projected EBITDA ÷ projected revenue, from the cost assumptions."));
    const first = base.projectedFinancials[0]!;
    const last = base.projectedFinancials.at(-1)!;
    const cumulative = base.projectedFinancials.reduce((product, year) => product * (1 + year.revenueGrowthRate), 1);
    if (cumulative > 0) add("Compound annual revenue growth over the forecast, base case", percent(cumulative ** (1 / base.projectedFinancials.length) - 1), model("Geometric mean of the projected yearly revenue growth factors, less one."));
    if (first.revenue > 0) add("Capital spending as a share of revenue, first year, base case", percent(first.capex / first.revenue), model("Projected capital expenditures ÷ projected revenue."));
    add("Projected EBITDA margin, final year, base case", percent(last.ebitdaMargin), model("Projected EBITDA ÷ projected revenue in the final forecast year."));
    for (const [year, label] of [[first, "first"], [last, "final"]] as const) {
      add("Unlevered free cash flow, " + label + " year, base case", withSign(millions(year.ufcf)) + " million", model("After-tax operating profit plus non-cash addbacks less capex and the increase in operating working capital."));
    }
    for (const shift of [-0.01, 0.01]) {
      const price = discountStress(base, results.dcfAssumptions.base, shift);
      if (price !== null) add("DCF value per share with WACC one percentage point " + (shift > 0 ? "higher" : "lower"), perShare(price), model("Reprice the base cash flows and terminal value at " + percent(base.wacc.wacc + shift, 2) + " WACC. Hold operations, terminal assumptions and net claims fixed."));
    }
    if (base.reverseDCF.impliedRevenueCAGR !== null && quote) {
      add(
        "Yearly revenue growth the share price implies, on the DCF's other assumptions",
        percent(base.reverseDCF.impliedRevenueCAGR),
        model("The growth rate at which the DCF returns the share price, solved by search. See the DCF tab."),
      );
    }
  } else {
    say("DCF", "No result: the model could not be computed on the current assumptions.");
  }

  // ── Leveraged buyout ──────────────────────────────────────────────────────
  group = "lbo";
  const lbo = results.lbo.base;
  if (held) say("Leveraged buyout", pending);
  else if (lbo.ok) {
    for (const c of VALUATION_CASES) {
      const result = results.lbo[c];
      if (result.ok) {
        add("Buyout return to the sponsor (IRR), " + CASE[c] + " case", percent(result.output.returns.grossIrr), model(`The rate that sets the sponsor's cash flows to zero, in the ${CASE[c]} case. See the LBO tab.`));
      }
    }
    add("Buyout multiple of money, base case", multiple(lbo.output.returns.grossMoic, 2), model("Sponsor proceeds at exit ÷ sponsor equity invested."));
    add("Buyout entry multiple of EBITDA", multiple(lbo.output.entryValuation.entryMultiple), input("An assumption on the LBO tab."));
    add("Buyout exit multiple of EBITDA, base case", multiple(lbo.output.exitAnalysis.exitMultiple), input("An assumption on the LBO tab."));
    add("Buyout holding period", inputs.deal.exitYear + " years", input("An assumption on the LBO tab."));
    const price = results.sponsorPrice.base;
    if (withheld) say("What a sponsor could pay per share", "Withheld with the valuation.");
    else if (price.reason === null) {
      const paying = (rate: number): FigureSource => model(`The entry price at which the buyout returns ${percent(rate, 0)} a year, solved by search. See the LBO tab.`);
      add("Price per share a sponsor could pay for a " + percent(SPONSOR_RETURN_BAND.minimum, 0) + " yearly return, base case", perShare(price.atMinimumReturn), paying(SPONSOR_RETURN_BAND.minimum));
      if (price.atDemandingReturn !== null) {
        add("Price per share a sponsor could pay for a " + percent(SPONSOR_RETURN_BAND.demanding, 0) + " yearly return, base case", perShare(price.atDemandingReturn), paying(SPONSOR_RETURN_BAND.demanding));
      } else if (price.demandingReason) say("Buyout return constraint", price.demandingReason);
      if (price.tooLarge) say("Caveat on the buyout", price.tooLarge);
    }
  } else {
    say("Leveraged buyout", "No result: " + lbo.error);
  }

  // ── Trading comparables ───────────────────────────────────────────────────
  group = "comps";
  if (held || withheld) say("Trading comparables", held ? pending : "Withheld with the valuation.");
  else if (comps.result.implied.length > 0) {
    say("Trading comparables: peers", comps.peers.map((peer) => peer.name).join(", "));
    if (comps.peers.some((peer) => peer.price === null)) {
      say("Caveat on the comparables", "Peer share prices were entered by hand, not read from a market data source.");
    }
    for (const range of comps.result.implied) {
      const label = MULTIPLE_LABEL[range.kind];
      add("Peers' median " + label, multiple(range.mid.multiple), model(`The median of the peers' ${label} multiples. See the Comps tab.`));
      if (range.low.perShare !== null && range.high.perShare !== null) {
        add(
          "Value per share on peers' " + label + ", lower to upper quartile",
          perShare(range.low.perShare) + " to " + perShare(range.high.perShare),
          model(`The peers' lower and upper quartile ${label}, applied to this company's figures. See the Comps tab.`),
        );
        add("Value per share on peers' median " + label, perShare(range.mid.perShare), model(`The peers' median ${label}, applied to this company's figures.`));
      }
    }
  } else {
    say("Trading comparables", "No result: fewer than three peers have a share price.");
  }

  // ── Precedent transactions ────────────────────────────────────────────────
  group = "precedents";
  const sample = inputs.deals.some((deal) => deal.sample);
  if (held || withheld) say("Precedent transactions", held ? pending : "Withheld with the valuation.");
  else if (sample || inputs.deals.length === 0 || precedents.implied.length === 0) {
    say("Precedent transactions", sample ? "No result: only sample deals are loaded, which are invented and must not be used." : "No result: too few real deals were entered.");
  } else {
    add("Precedent transactions: eligible deals", String(precedents.deals.filter(includedInPrecedents).length), { kind: "entry", note: "Completed library acquisitions and separately entered analyst terms on the Precedents tab." });
    for (const note of precedents.notes) say("Precedent methodology", note);
    for (const range of precedents.implied) {
      const applied = range.method === "premium" ? percent(range.applied.mid, 0) : multiple(range.applied.mid);
      add("Deals' median " + range.label, applied, model(`The median ${range.label} across ${precedents.statistics[range.method]?.count} eligible observations. See the Precedents tab.`));
      add(
        "Value per share on deals' " + range.label + ", lower to upper quartile",
        perShare(range.low) + " to " + perShare(range.high),
        model(`The deals' lower and upper quartile ${range.label}, applied to this company's figures. See the Precedents tab.`),
      );
    }
  }

  // ── What to know about the data ───────────────────────────────────────────
  group = "notes";
  for (const warning of company.warnings.filter((entry) => !entry.code.endsWith("-not-possible"))) say("Data note", warning.message);
  // A held company's first note is its whole withholding reason (load.ts), stated above as bounded caveats: repeated
  // whole, it can exceed the memo request's limit for one fact.
  const heldNote = lens?.filingHold && lens.withheld
    ? (carriedFrom(lens.filingHold) ? holdNote(lens.filingHold) + lens.withheld.slice(holdReason(lens.filingHold).length)
      : "Valuation withheld. " + lens.withheld) : null;
  for (const note of notes) if (note !== heldNote) say("Note on the starting assumptions", note);
  if (!withheld && !base.errors.length && base.enterpriseValue > 0 && base.terminalValue.tvAsPctOfEV > 0.75) {
    say("Caveat", "The present value of cash flows beyond the explicit forecast accounts for most of enterprise value. Test the discount rate and the selected terminal assumptions.");
  }
  return facts;
}
