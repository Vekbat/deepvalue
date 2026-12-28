// =============================================================================
// THE HEADLINE'S DISTANCE FROM THE PRICE
// A headline outside half to twice the share price is reviewed with the figure that drives it named, and a headline that
// moves more than 15% when a classification threshold moves is reviewed as a knife-edge. The universe report runs both
// on the default figures (scripts/universe/stability.ts); the page runs the band again on the figures in use once an
// assumption is edited (review.ts), with the same functions, so a reason on screen and in the report come from the same
// rule. Neither changes the lead method. Pure.
// =============================================================================

import { latest, type HistoricalFinancials } from "@/engines/shared/financials";
import { headlineWithComps, type CompanyLens, type HeadlineLens } from "./lens";
import { ratioText } from "./kinds/shared";
import type { PeerFigures } from "./peers";
import type { CompsView } from "./relative";
import type { WorkspaceResults } from "./model";

export interface Headline {
  lead: HeadlineLens["lead"];
  multiple: HeadlineLens["multiple"];
  /** Per share: the base DCF, or the comparables' median-multiple value on the lens's multiple. Null when none. */
  value: number | null;
  dcf: number | null;
  /** The comparables' figures for the multiple the headline would use. */
  comps: { multiple: number | null; own: number | null; measure: number | null } | null;
  /** Where the comparables would lead but give no positive value: why, and what leads instead (headlineLens). */
  notMeaningful?: string;
}

/**
 * A headline this far from the share price is reviewed with its driver named: half to twice the price, the band the
 * bank, insurer, REIT and parts kinds use. The lead is not changed by it.
 */
export const HEADLINE_TO_PRICE_RANGE = { low: 0.5, high: 2 } as const;

const money = (x: number): string => `$${x.toFixed(2)}`;

/** What the market pays for the company's own measure: EV / EBITDA from the claims ahead of the equity, P/E from the market value. */
export function ownMultiple(
  multiple: HeadlineLens["multiple"],
  price: number | null,
  subject: { dilutedShares: number | null; ebitda: number | null; netIncome: number | null },
  claims: number | null,
): { own: number | null; measure: number | null } {
  const measure = multiple === "evEbitda" ? subject.ebitda : subject.netIncome;
  const marketCap = price !== null && subject.dilutedShares ? price * subject.dilutedShares : null;
  const own =
    marketCap === null || measure === null || !(measure > 0)
      ? null
      : multiple === "evEbitda"
        ? claims === null
          ? null
          : (marketCap + claims) / measure
        : marketCap / measure;
  return { own, measure };
}

/**
 * For a headline outside half to twice the price: the figure that drives it, in one line. Null inside. `dcfReason` is
 * the DCF check's own line where it failed (outside a third to three times); `dcfGap` the DCF's largest driver otherwise
 * (dcfGapDriver). The ratio is compared as it is shown, to two decimals.
 */
export function extremeReason(headline: Headline, price: number | null, dcfReason: string | null, dcfGap: string | null = null): string | null {
  if (price === null || !(price > 0) || headline.value === null) return null;
  const ratio = headline.value / price;
  if (ratio >= HEADLINE_TO_PRICE_RANGE.low && ratio <= HEADLINE_TO_PRICE_RANGE.high) return null;
  const head = ratio <= 0 ? `The headline (${money(headline.value)} a share) gives no positive value for the shares` : `The headline (${money(headline.value)} a share) is ${ratioText(ratio, HEADLINE_TO_PRICE_RANGE)}x the share price`;
  if (headline.lead === "dcf") {
    return dcfReason ?? `${head}, outside ${HEADLINE_TO_PRICE_RANGE.low}x to ${HEADLINE_TO_PRICE_RANGE.high}x${dcfGap ? `: ${dcfGap}` : ""}.`;
  }
  const comps = headline.comps;
  const name = headline.multiple === "evEbitda" ? "EV / EBITDA" : "P/E";
  const peer = comps?.multiple ?? null;
  const own = comps?.own ?? null;
  const measure = comps?.measure ?? null;
  const basis = headline.multiple === "evEbitda" ? "EBITDA over the last twelve months" : "earnings over the last twelve months";
  const why =
    peer === null
      ? "the comparables give no multiple to apply"
      : own === null
        ? `the peers' median ${name} of ${peer.toFixed(1)}x on ${basis} of ${measure === null ? "none" : `${Math.round(measure / 1e6).toLocaleString("en-US")}m`}`
        : `the peers' median ${name} of ${peer.toFixed(1)}x against the ${own.toFixed(1)}x the market pays for the company's own ${basis}`;
  return `${head} on the comparables: ${why}.`;
}

/** The knife-edge sentence the stability check writes (scripts/universe/stability.ts, knifeEdgeReason): found in a saved review line. */
const KNIFE_EDGE_SENTENCE = /Knife-edge: .*?, so the classification it rests on is a close call\./;

/** The knife-edge warning in a saved review line, as the default figures gave it; null when there is none. */
export const knifeEdgeIn = (review: string | null | undefined): string | null => KNIFE_EDGE_SENTENCE.exec(review ?? "")?.[0] ?? null;

/**
 * The default's knife-edge warning, labelled as the default's: the thresholds are not rerun on the figures in use (the
 * stability check runs on the saved data), so its dollar figures are the default's until the report is rerun.
 */
export const defaultKnifeEdgeNote = (sentence: string): string => `At the default assumptions, not rerun on the ones in use: ${sentence}`;

/**
 * The headline a lens gives on the figures in use, as the page computes it (the comparables' median where they lead, the
 * base DCF otherwise), with the market's EV ÷ EBITDA as the Overview states it.
 */
export function headlineOn(
  lens: CompanyLens | undefined,
  figures: { financials: HistoricalFinancials; results: Pick<WorkspaceResults, "dcf">; comps: CompsView; subject: PeerFigures; price: number | null; investmentsAsCash: boolean },
): { headline: Headline; evToEbitda: number | null } {
  const { financials, results, comps, price } = figures;
  const subject = comps.subject;
  const ltmEbitda = (financials.ltm.incomeStatement ?? latest(financials.annual.incomeStatements))?.ebitda ?? null;
  const terminalShare = results.dcf.base.terminalValue.tvAsPctOfEV;
  const dcfValue = Number.isFinite(results.dcf.base.impliedSharePrice) ? results.dcf.base.impliedSharePrice : null;
  const chosen = headlineWithComps(lens, { ltmEbitda, terminalShare: Number.isFinite(terminalShare) ? terminalShare : null, dcfValue }, comps.result.implied);
  const claims = subject.netDebtAndOtherClaims;
  const evToEbitda = price && subject.dilutedShares && claims !== null && subject.ebitda !== null && subject.ebitda > 0 ? (price * subject.dilutedShares + claims) / subject.ebitda : null;
  if (chosen.lead === "dcf") return { headline: { lead: "dcf", multiple: chosen.multiple, value: dcfValue, dcf: dcfValue, comps: null }, evToEbitda };
  if (chosen.lead === "none") return { headline: { lead: "none", multiple: chosen.multiple, value: null, dcf: dcfValue, comps: null }, evToEbitda };
  const range = comps.result.implied.find((r) => r.kind === chosen.multiple);
  const own = ownMultiple(chosen.multiple, price, subject, claims);
  return { headline: { lead: "comps", multiple: chosen.multiple, value: range?.mid.perShare ?? null, dcf: dcfValue, comps: { multiple: range?.mid.multiple ?? null, ...own } }, evToEbitda };
}

/**
 * What a review line doubts, read from its own sentences, each written by one of the rules above, by the report's checks
 * (src/data/universe/checks.ts) or by the stability check. `dcf`: a DCF far from the price. `peers`: the value on the
 * peers' leading multiple, far from it. `ebitda`: a market value outside the multiples of EBITDA a correct figure gives.
 * `closeCall`: a knife-edge. `assumptions`: anything else, a failed check left unnamed and a sentence not known here
 * included, so a new kind of warning is never read as a milder one.
 */
export interface Doubts { dcf: boolean; peers: "EV / EBITDA" | "P / E" | null; ebitda: boolean; closeCall: boolean; assumptions: boolean }

export function doubtsIn(review: string, keepsLead: boolean): Doubts {
  const doubts: Doubts = { dcf: false, peers: null, ebitda: false, closeCall: false, assumptions: false };
  // An edited model's line joins its checks with "; " (review.ts); a reason's own semicolon is followed by a small letter. "2 more checks failed too." opens with a figure.
  for (const sentence of review.split(/(?<=\.)\s+(?=[A-Z\d])|;\s+(?=[A-Z\d])/)) {
    const peers = /^The headline \(.*\) (?:is .* the share price|gives no positive value for the shares) on the comparables: the peers' median (EV \/ EBITDA|P\/E) of /.exec(sentence);
    if (peers) doubts.peers = peers[1] === "P/E" ? "P / E" : "EV / EBITDA";
    else if (/^The (?:default DCF|DCF on the assumptions in use) (?:is .*x the share price|gives no positive value for the shares)\b/.test(sentence)) doubts.dcf = true;
    else if (/^The headline \(.*\) (?:is .*x the share price, outside |gives no positive value for the shares, outside )/.test(sentence)) doubts.dcf = true;
    else if (/^Market value is .* EBITDA over the last twelve months, outside /.test(sentence)) doubts.ebitda = true;
    else if (/^(?:At the default assumptions, not rerun on the ones in use: )?Knife-edge: /.test(sentence)) doubts.closeCall = true;
    // The report keeps the lead method only where every failed check is one of the price's distance (`advisoryOnly`).
    else if (!(keepsLead && /^(?:One more check|\d+ more checks) failed too\.$/.test(sentence))) doubts.assumptions = true;
  }
  return doubts;
}
