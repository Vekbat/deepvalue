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
import { extremeReason, HEADLINE_TO_PRICE_RANGE, ownMultiple, type Headline } from "../../src/workspace/headlineBand";

/** A headline that moves more than this share under one perturbation is a knife-edge. */
export const STABILITY_SWING = 0.15;
/** The scales each classification threshold is moved to. */
export const THRESHOLD_STEPS = [0.9, 1.1] as const;
/** The scales the charges added back to EBITDA are moved to. */
export const ADD_BACK_STEPS = [0.95, 1.05] as const;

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
  const claims = claimsAhead(subject, data.defaults.investmentsAsCash);
  const { own, measure } = ownMultiple(chosen.multiple, price, subject, claims);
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

// The band test is shared with the page, which runs it again on an edited model (src/workspace/headlineBand.ts).
export { extremeReason, HEADLINE_TO_PRICE_RANGE, type Headline };
