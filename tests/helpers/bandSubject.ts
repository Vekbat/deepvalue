// The terminal-value band (lens.ts, terminalRule) tested on whatever release is checked out: a proposed data tree
// moves every share, so the band tests choose their company and their rate moves from the release itself rather
// than pinning one week's figures.
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { headlineLens } from "@/workspace/lens";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor } from "@/workspace/relative";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";

/** Large operating companies the DCF values on its own: the first that qualifies in the release is the subject. */
export const BAND_CANDIDATES = ["GOOGL", "MSFT", "AAPL", "META", "AMZN", "V", "MA", "COST", "PG", "KO"];

/** What the band tests read from one company's saved workspace. */
export function bandFigures(data: WorkspaceData) {
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  const price = data.quote?.price ?? null;
  const subject = peerFigures(financials, data.company.identity.name, "LTM", price);
  const comps = compsFor(subject, data.defaults, data.peerSeed ?? {});
  const evEbitda = comps.result.implied.find((range) => range.kind === "evEbitda")?.mid.perShare ?? null;
  return { financials, price, subject, comps, evEbitda };
}

/**
 * Whether the terminal-value rule alone decides this company's lead: a USD operating company, not withheld, whose lens
 * gives no other reason for the comparables, with a positive DCF and a positive EV / EBITDA value.
 */
export function bandEligible(data: WorkspaceData): boolean {
  if (data.company.currency !== "USD" || data.lens?.withheld) return false;
  const { financials, subject, evEbitda } = bandFigures(data);
  const dcf = evaluate(financials, data.quote, data.defaults).dcf.base;
  const others = headlineLens({ ...data.lens!, terminalComps: false }, { ltmEbitda: subject.ebitda, terminalShare: null });
  return others.lead === "dcf" && Number.isFinite(dcf.impliedSharePrice) && dcf.impliedSharePrice > 0 &&
    evEbitda !== null && evEbitda > 0 && Number.isFinite(dcf.terminalValue.tvAsPctOfEV);
}

/**
 * The move in basis points that takes `share(bp)` to `target`, for a share that falls as rates rise: steps out from
 * zero in 25bp until the target is bracketed (at most 600bp either way), then bisects to a ten-thousandth of a point.
 */
export function movesTo(share: (bp: number) => number, target: number): number {
  let lo = 0, hi = 0;
  const at0 = share(0);
  if (at0 === target) return 0;
  // A higher rate lowers the terminal share: move up when the share is above the target.
  const up = at0 > target;
  for (let step = 25; ; step += 25) {
    if (step > 600) throw new Error(`no rate move within 600bp takes the terminal share from ${at0} to ${target}`);
    const bp = up ? step : -step;
    if (up ? share(bp) <= target : share(bp) >= target) {
      [lo, hi] = up ? [bp - 25, bp] : [bp, bp + 25];
      break;
    }
  }
  // share(lo) >= target >= share(hi)
  for (let n = 0; n < 60 && hi - lo > 1e-6; n++) {
    const mid = (lo + hi) / 2;
    if (share(mid) >= target) lo = mid;
    else hi = mid;
  }
  return share(lo) - target <= target - share(hi) ? lo : hi;
}
