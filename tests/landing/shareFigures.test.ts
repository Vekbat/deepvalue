import { beforeAll, describe, expect, it, vi } from "vitest";
import { SHARE_DATE, SHARE_BARS, SHARE_COMPUTED } from "@/components/landing/shareFigures";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { toHistoricalFinancials } from "@/data/model";
import { loadSavedPeers, loadSnapshot } from "@/data/providers/demo";
import { loadWorkspace } from "@/workspace/load";
import { dcfRange, evaluate } from "@/workspace/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { filedPeerFigures, peerFigures } from "@/workspace/peers";
import { compsFor, type PeerData } from "@/workspace/relative";

// The loader is server-only; here it runs on saved data with no network.
vi.mock("server-only", () => ({}));

/** The share image is drawn from typed figures; these are the models' own, so the two cannot drift apart. */
describe("the share image's figures", () => {
  let data: WorkspaceData;
  beforeAll(async () => {
    process.env.DATA_MODE = "demo";
    const loaded = await loadWorkspace("HCA");
    if (!loaded.ok) throw new Error(loaded.failure.message);
    data = loaded.data;
  });

  const bar = (label: string) => SHARE_BARS.find((entry) => entry.label === label)!;

  it("match the DCF and the LBO on HCA's saved data", () => {
    const results = evaluate(adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments), data.quote, data.defaults);
    expect(SHARE_DATE).toBe(data.quote?.asOf);
    expect(SHARE_COMPUTED).toBe(Math.round(results.dcf.base.impliedSharePrice * 100) / 100);
    // The bar is the base case at WACC and terminal growth half a point either side, as the app draws it.
    const range = dcfRange(results.dcf.base)!;
    expect(bar("Discounted cash flow").low).toBe(Math.round(range.low));
    expect(bar("Discounted cash flow").high).toBe(Math.round(range.high));
    expect(bar("Leveraged buyout").low).toBe(Math.round(results.sponsorPrice.base.atDemandingReturn!));
    expect(bar("Leveraged buyout").high).toBe(Math.round(results.sponsorPrice.base.atMinimumReturn!));
  });

  it("match the 52-week range and the EV / EBITDA comparables", async () => {
    expect(bar("52-week range").low).toBe(Math.round(data.quote!.yearLow!));
    expect(bar("52-week range").high).toBe(Math.round(data.quote!.yearHigh!));
    const saved = await loadSavedPeers();
    const peerData: Record<string, PeerData> = {};
    for (const ticker of data.defaults.peers) {
      const outside = saved.peers[ticker];
      const snapshot = outside ? null : await loadSnapshot(ticker);
      const price = outside ? (outside.quote?.price ?? null) : (snapshot!.quote?.price ?? null);
      // As the app reads a peer: EBITDA adjusted for the one-offs it filed, shares at its price.
      const figures = outside ? outside.figures : filedPeerFigures(toHistoricalFinancials(snapshot!.financials), ticker, "LTM", price);
      peerData[ticker] = { ...figures, price, priceSource: price === null ? null : "saved", priceAsOf: null };
    }
    const subject = peerFigures(adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments), "HCA", "LTM", data.quote?.price ?? null);
    const range = compsFor(subject, data.defaults, peerData).result.implied.find((entry) => entry.kind === "evEbitda")!;
    expect(bar("Comparables, EV / EBITDA").low).toBe(Math.round(range.low.perShare!));
    expect(bar("Comparables, EV / EBITDA").high).toBe(Math.round(range.high.perShare!));
  });
});
