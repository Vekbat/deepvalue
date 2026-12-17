// =============================================================================
// THE UNIVERSE WALK
// Loads every member of the manifest once per test file (through the real
// snapshot loader and the same assembly the pages use), computes each kind's
// headline on saved data, and keeps what the manifest tests read. Nothing is
// fetched: the walk fails loudly if anything tries. Import after vi.mock("server-only").
// =============================================================================

import { companyKind, isBuiltKind, type CompanyKind } from "@/data/kinds";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot, loadSavedPeers } from "@/data/providers/demo";
import { kindPeerFigures } from "@/data/reference/kindPeerFigures";
import { savedMultiples } from "@/data/reference/peerMultiples";
import { UNIVERSE, isSavedTicker, type UniverseEntry } from "@/data/universe";
import { adjustedFinancials } from "@/workspace/adjustments";
import { assembleWorkspace } from "@/workspace/load";
import { headlineLens, headlineWithComps, type HeadlineLens } from "@/workspace/lens";
import { evaluate } from "@/workspace/model";
import { assembleKindWorkspace } from "@/workspace/kinds/load";
import { KIND_SPECS } from "@/workspace/kinds";
import { peerFigures, startingPeers } from "@/workspace/peers";
import { compsFor } from "@/workspace/relative";

const SAVED_SOURCES = { financials: "saved", prices: "saved", demoFinancials: true, demoPrices: true } as const;

export interface Headline {
  /** The figure, per share, or null where the method states no value. */
  perShare: number | null;
  /** The method, in words. */
  method: string;
  /** Why there is no value (or why the comparables lead instead of the DCF), when the page says so. */
  reason: string | null;
}

export interface MemberWalk {
  entry: UniverseEntry;
  kind: CompanyKind;
  /** Set when a step threw; the message names the step. */
  error: string | null;
  /** The snapshot loaded through the real loader. */
  loaded: boolean;
  specBuilt: boolean;
  headline: Headline | null;
  /** Every figure of the headline's inputs that came out NaN, Infinity or undefined. */
  badFigures: string[];
  peers: string[];
  /** The starting peers that are neither a saved company nor a saved peer's figures. */
  unresolvedPeers: string[];
  /** An operating company's base DCF terminal value as a share of enterprise value; null where it is not finite. */
  terminalShare?: number | null;
  /**
   * The method an operating company's headline leads with as the page and the Terminal publish it: the comparables'
   * lead read with their value, so one that is not meaningful gives the DCF or nothing (headlineWithComps).
   */
  lead?: HeadlineLens["lead"];
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

async function walkMember(entry: UniverseEntry, savedPeerTickers: ReadonlySet<string>): Promise<MemberWalk> {
  const kind = companyKind(entry);
  const walk: MemberWalk = { entry, kind, error: null, loaded: false, specBuilt: false, headline: null, badFigures: [], peers: [], unresolvedPeers: [] };
  let step = "snapshot";
  try {
    const snapshot = await loadSnapshot(entry.ticker);
    walk.loaded = true;
    const sicSaved = snapshot.financials.identity.sic;
    walk.peers = startingPeers(entry.ticker, sicSaved).tickers;
    walk.unresolvedPeers = walk.peers.filter((peer) => !isSavedTicker(peer) && !savedPeerTickers.has(peer.toUpperCase()) && !kindPeerFigures([peer])[peer.toUpperCase()] && !savedMultiples(peer));
    step = "kind";
    const sectorKind = snapshot.financials.kind && snapshot.financials.kind !== "operating" ? snapshot.financials.kind : null;
    if (sectorKind !== null) {
      const spec = KIND_SPECS[sectorKind];
      walk.specBuilt = Boolean(spec?.built);
      step = "assemble";
      const data = await assembleKindWorkspace(sectorKind, snapshot.financials, snapshot.quote, SAVED_SOURCES);
      step = "evaluate";
      const results = spec.evaluate(snapshot.financials, snapshot.quote, data.defaults.settings, data.context);
      step = "headline";
      const headline = spec.headline(results);
      const failed = spec.outputChecks(results, snapshot.quote).filter((check) => !check.ok);
      walk.headline = {
        perShare: headline.perShare === null || headline.perShare === undefined ? null : headline.perShare,
        method: headline.method,
        reason: headline.perShare === null || headline.perShare === undefined ? (failed.map((check) => check.message).join(" ") || entry.review || entry.note || null) : null,
      };
      for (const [name, value] of [["perShare", headline.perShare], ["low", headline.low], ["high", headline.high]] as const) {
        if (value !== null && value !== undefined && !finite(value)) walk.badFigures.push(`${name}=${String(value)}`);
      }
      if (headline.perShare === undefined) walk.badFigures.push("perShare=undefined");
    } else {
      walk.specBuilt = isBuiltKind(kind);
      step = "assemble";
      const data = await assembleWorkspace(snapshot.financials, snapshot.quote, SAVED_SOURCES);
      step = "evaluate";
      const adjusted = adjustedFinancials(toHistoricalFinancials(snapshot.financials), data.defaults.ebitdaAdjustments);
      const results = evaluate(adjusted, snapshot.quote, data.defaults);
      const dcf = results.dcf.base;
      const base = dcf.impliedSharePrice;
      walk.terminalShare = Number.isFinite(dcf.terminalValue.tvAsPctOfEV) ? dcf.terminalValue.tvAsPctOfEV : null;
      step = "headline";
      const ltmEbitda = adjusted.ltm.incomeStatement?.ebitda ?? adjusted.annual.incomeStatements.at(-1)?.ebitda ?? null;
      const lens = headlineLens(data.lens, { ltmEbitda, terminalShare: Number.isFinite(dcf.terminalValue.tvAsPctOfEV) ? dcf.terminalValue.tvAsPctOfEV : null });
      if (!finite(base)) walk.badFigures.push(`dcf.impliedSharePrice=${String(base)}`);
      // Only a comparables lead needs their value read in.
      if (lens.lead === "comps") {
        const subject = peerFigures(adjusted, snapshot.financials.identity.name, "LTM", snapshot.quote?.price ?? null);
        const implied = compsFor(subject, data.defaults, data.peerSeed ?? {}).result.implied;
        walk.lead = headlineWithComps(data.lens, { ltmEbitda, terminalShare: walk.terminalShare, dcfValue: finite(base) ? base : null }, implied).lead;
      } else walk.lead = lens.lead;
      // The workspace suppresses the entire headline for a scope or reporting
      // discrepancy, even if a numerical DCF can still be computed.
      walk.headline = data.lens?.withheld && lens.lead === "none" ? {method:"Withheld",perShare:null,reason:data.lens.withheld} : {
        perShare: finite(base) && base > 0 ? base : null,
        method: lens.lead === "comps" ? "Comparables" : "DCF",
        reason: finite(base) && base > 0 ? lens.reason : (lens.reason ?? entry.review ?? entry.lens ?? entry.note ?? null),
      };
    }
  } catch (error) {
    walk.error = `${step}: ${error instanceof Error ? error.message : String(error)}`;
  }
  return walk;
}

let walked: Promise<MemberWalk[]> | null = null;

/** Every member of the manifest, walked once per test file. */
export function walkUniverse(): Promise<MemberWalk[]> {
  walked ??= (async () => {
    const savedPeers = new Set(Object.keys((await loadSavedPeers()).peers).map((ticker) => ticker.toUpperCase()));
    const out: MemberWalk[] = [];
    for (const entry of UNIVERSE.entries) out.push(await walkMember(entry, savedPeers));
    return out;
  })();
  return walked;
}
