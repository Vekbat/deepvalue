/**
 * The headline an operating company's page leads with, and two checks on it the universe report runs (report.ts):
 *
 * - THE STABILITY CHECK. The rules that classify a history (a one-off year, a company turned profitable, a cyclical
 *   peak or a commodity spike, an upside one-off, a recurring charge) each turn on a threshold. The headline is
 *   recomputed with every threshold at 0.9 and 1.1 times (engines/shared/thresholds.ts) and with the charges added back
 *   at 95% and 105%, on the same lead method. A move of more than 15% puts the company under review as a knife-edge,
 *   naming the rule and the swing. The lead method does not change.
 * - THE EXTREMES CHECK. A headline outside a third to three times the share price is named with the figure that drives
 *   it, so no company shows such a value without its driver.
 *
 * Reads saved data only.
 */

import { toHistoricalFinancials } from "../../src/data/model";
import { loadSavedPeers, loadSnapshot, type CompanySnapshot } from "../../src/data/providers/demo";
import { CLASSIFICATION_THRESHOLDS, withThresholdScales, type ClassificationThreshold, type ThresholdScales } from "../../src/engines/shared/thresholds";
import { adjustedFinancials } from "../../src/workspace/adjustments";
import { headlineLens, type CompanyLens, type HeadlineLens } from "../../src/workspace/lens";
import { assembleWorkspace } from "../../src/workspace/load";
import { evaluate } from "../../src/workspace/model";
import { claimsAhead, filedPeerFigures, peerFigures } from "../../src/workspace/peers";
import { compsFor } from "../../src/workspace/relative";
import { ratioText } from "../../src/workspace/kinds/shared";

/** A headline that moves more than this share under one perturbation is a knife-edge. */
export const STABILITY_SWING = 0.15;
/** The scales each classification threshold is moved to. */
export const THRESHOLD_STEPS = [0.9, 1.1] as const;
/** The scales the charges added back to EBITDA are moved to. */
export const ADD_BACK_STEPS = [0.95, 1.05] as const;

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

type PeerFigure = Parameters<typeof compsFor>[2][string];
const peerCache = new Map<string, PeerFigure | undefined>();
let savedPeers: Awaited<ReturnType<typeof loadSavedPeers>> | null = null;

async function peerFigure(ticker: string): Promise<PeerFigure | undefined> {
  if (!peerCache.has(ticker)) {
    savedPeers ??= await loadSavedPeers();
    const outside = savedPeers.peers[ticker];
    const snapshot = outside ? null : await loadSnapshot(ticker).catch(() => null);
    const price = outside ? (outside.quote?.price ?? null) : (snapshot?.quote?.price ?? null);
    const figures = outside ? outside.figures : snapshot ? filedPeerFigures(toHistoricalFinancials(snapshot.financials), ticker, "LTM", price) : null;
    peerCache.set(ticker, figures ? ({ ...figures, price, priceSource: price === null ? null : "saved", priceAsOf: null } as PeerFigure) : undefined);
  }
  return peerCache.get(ticker);
}

/**
 * The headline as the page computes it. `lens` is the company's lens as the report has just set it (the app reads the
 * last report's); `lead` fixes the method, for the stability check.
 */
export async function headlineOf(snapshot: CompanySnapshot, lens: (base: CompanyLens | undefined) => CompanyLens | undefined, lead?: Pick<HeadlineLens, "lead" | "multiple">): Promise<Headline> {
  const data = await assembleWorkspace(snapshot.financials, snapshot.quote, { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true });
  const adjusted = adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments);
  const dcf = evaluate(adjusted, snapshot.quote, data.defaults).dcf.base;
  const ltmEbitda = (adjusted.ltm.incomeStatement ?? adjusted.annual.incomeStatements.at(-1))?.ebitda ?? null;
  const terminalShare = Number.isFinite(dcf.terminalValue.tvAsPctOfEV) ? dcf.terminalValue.tvAsPctOfEV : null;
  const chosen = lead ?? headlineLens(lens(data.lens), { ltmEbitda, terminalShare });
  const dcfValue = Number.isFinite(dcf.impliedSharePrice) ? dcf.impliedSharePrice : null;
  if (chosen.lead === "dcf") return { lead: "dcf", multiple: chosen.multiple, value: dcfValue, dcf: dcfValue, comps: null };
  if (chosen.lead === "none") return { lead: "none", multiple: chosen.multiple, value: null, dcf: dcfValue, comps: null };
  const peers: Record<string, PeerFigure> = {};
  for (const ticker of data.defaults.peers) {
    const figure = await peerFigure(ticker);
    if (figure) peers[ticker] = figure;
  }
  const price = snapshot.quote?.price ?? null;
  const subject = peerFigures(adjusted, snapshot.financials.identity.name, "LTM", price);
  const range = compsFor(subject, data.defaults, peers).result.implied.find((r) => r.kind === chosen.multiple);
  const measure = chosen.multiple === "evEbitda" ? subject.ebitda : subject.netIncome;
  const claims = claimsAhead(subject, data.defaults.investmentsAsCash);
  const marketCap = price !== null && subject.dilutedShares ? price * subject.dilutedShares : null;
  const own =
    marketCap === null || measure === null || !(measure > 0)
      ? null
      : chosen.multiple === "evEbitda"
        ? claims === null
          ? null
          : (marketCap + claims) / measure
        : marketCap / measure;
  const figures = { multiple: range?.mid.multiple ?? null, own, measure };
  // The comparables give the shares no positive value: the DCF leads where it is positive, else there is none. Not on
  // a fixed lead (the knife-edge measures the comparables' own swing).
  const compsValue = range?.mid.perShare ?? null;
  if (!lead && compsValue !== null && compsValue <= 0) {
    const fallback = headlineLens(lens(data.lens), { ltmEbitda, terminalShare, compsValue, dcfValue });
    return {
      lead: fallback.lead,
      multiple: chosen.multiple,
      value: fallback.lead === "dcf" ? dcfValue : null,
      dcf: dcfValue,
      comps: figures,
      notMeaningful: fallback.notMeaningful!,
    };
  }
  return { lead: "comps", multiple: chosen.multiple, value: compsValue, dcf: dcfValue, comps: figures };
}

export interface KnifeEdge {
  /** The threshold moved, or the charges added back. */
  rule: ClassificationThreshold | "addBacks";
  scale: number;
  from: number;
  to: number;
  /** to ÷ from − 1. */
  swing: number;
}

const ruleText = (rule: KnifeEdge["rule"]): string => (rule === "addBacks" ? "the charges added back to EBITDA" : CLASSIFICATION_THRESHOLDS[rule]);
const money = (x: number): string => `$${x.toFixed(2)}`;

/**
 * The largest move of the headline under one perturbation, when it is more than STABILITY_SWING. On the base headline's
 * lead method. A comparables headline moves only with the figures the comparables read (the charges added back and the
 * recurrence floor), so the other thresholds are not run for one.
 */
export async function knifeEdge(snapshot: CompanySnapshot, base: Headline, lens: (base: CompanyLens | undefined) => CompanyLens | undefined): Promise<KnifeEdge | null> {
  if (base.value === null || !(Math.abs(base.value) > 0)) return null;
  const thresholds = (Object.keys(CLASSIFICATION_THRESHOLDS) as ClassificationThreshold[]).filter((rule) => base.lead === "dcf" || rule === "recurrenceMateriality");
  const runs: { rule: KnifeEdge["rule"]; scale: number }[] = [
    ...thresholds.flatMap((rule) => THRESHOLD_STEPS.map((scale) => ({ rule, scale }))),
    ...ADD_BACK_STEPS.map((scale) => ({ rule: "addBacks" as const, scale })),
  ];
  let worst: KnifeEdge | null = null;
  for (const { rule, scale } of runs) {
    const scales: ThresholdScales = { [rule]: scale };
    const moved = await withThresholdScales(scales, () => headlineOf(snapshot, lens, base));
    if (moved.value === null) continue;
    const swing = moved.value / base.value! - 1;
    if (!worst || Math.abs(swing) > Math.abs(worst.swing)) worst = { rule, scale, from: base.value!, to: moved.value, swing };
  }
  return worst && Math.abs(worst.swing) > STABILITY_SWING ? worst : null;
}

/** The review line for a knife-edge: the rule, the step, and the swing it causes. */
export function knifeEdgeReason(edge: KnifeEdge): string {
  const step = edge.rule === "addBacks" ? `at ${Math.round(edge.scale * 100)}%` : `at ${edge.scale.toFixed(1)} times`;
  return `Knife-edge: ${ruleText(edge.rule)} ${step} moves the headline from ${money(edge.from)} to ${money(edge.to)} a share (${edge.swing > 0 ? "+" : ""}${(edge.swing * 100).toFixed(0)}%), so the classification it rests on is a close call.`;
}

/**
 * A headline this far from the share price is reviewed with its driver named: half to twice the price, the band the
 * bank, insurer, REIT and parts kinds use. The lead is not changed by it.
 */
export const HEADLINE_TO_PRICE_RANGE = { low: 0.5, high: 2 } as const;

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
