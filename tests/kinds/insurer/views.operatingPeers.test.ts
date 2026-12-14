// Ameriprise's asset managers (TROW, BEN, IVZ) reach an insurer's comparables from the operating companies' saved
// multiples, and its brokers (RJF, SCHW, round 3b) from the banks' saved figures: their P/E counts in the P/E range;
// their book and yield are not set beside the insurers'.

import { historicalContext, historicalQuote, median, rowe } from "../../helpers/specialist";
import trowSaved from "@/data/demo/TROW.json";
import franklin from "@/data/demo/BEN.json";
import { describe, expect, it, vi } from "vitest";
import { peerTableRows, peRestsOn } from "@/components/tabs/insurer/tables";
import { insurerSpec } from "@/workspace/kinds/insurer";
import type { KindContext } from "@/workspace/kinds/types";
import { insurerCase } from "./viewsFixture";

// The loader is server-only; here it runs on saved data with no network.
vi.mock("server-only", () => ({}));
const { operatingPeerFigures } = await import("@/workspace/kinds/load");

/** Ameriprise as its page opens: its insurer peers' saved figures and its asset managers' saved operating multiples. */
function amp(historical = false) {
  const base = insurerCase("AMP");
  const current: KindContext = { ...base.context, reference: { ...base.context.reference, peerFigures: { ...operatingPeerFigures(base.context.reference.peers), ...base.context.reference.peerFigures } } };
  const context = historical ? historicalContext(current) : current;
  const snapshot = historical ? { ...base.snapshot, quote: historicalQuote(base.snapshot.quote!) } : base.snapshot;
  const defaults = insurerSpec.defaults(snapshot.financials, snapshot.quote, context);
  const results = insurerSpec.evaluate(snapshot.financials, snapshot.quote, defaults.settings, context);
  return { ...base, snapshot, context, defaults, results };
}

describe("Ameriprise's asset managers among its peers", () => {
  it("reconciles the current P/E range and the operating peer row from the saved closes", () => {
    const live = amp();
    const prices = live.context.reference.peerFigures;
    const pe = rowe(trowSaved.quote.price).priceEarnings;
    const values = [pe, Number((franklin.quote.price * 526.482481 / 1075.3).toFixed(2)),
      ...["RJF", "SCHW", "PFG", "PRU", "MET"].map(t => prices[t].figures.priceEarnings!)];
    expect(live.results.comps.priceEarnings!.statistics).toMatchObject({
      count: 7, min: Math.min(...values), max: Math.max(...values), median: median(values),
    });
    expect(live.results.comps.priceToBook!.statistics.count).toBe(3);
    expect(live.results.comps.priceToBookExAoci!.statistics.count).toBe(3);
    expect(live.results.comps.dividendYield.count).toBe(3);
    const cells = peerTableRows(live.results, prices, "Ameriprise Financial", live.snapshot.quote).find(r => r.key === "TROW")!.cells!;
    expect(cells[0]!.value).toBe(trowSaved.quote.price);
    expect(cells[3]!.value).toBe(pe);
    for (const i of [1, 4, 5]) expect(cells[i]).toMatchObject({ value: null, source: { kind: "missing", reason: expect.stringContaining("TROW is not an insurer") } });
  });

  const c = amp(true);
  const comps = c.results.comps;

  it("count in the P/E range, IVZ (no P/E) left out; the book multiples and the yield are the three insurers'", () => {
    expect(comps.peers.map((peer) => `${peer.ticker} ${peer.kind}`)).toEqual([
      "TROW operating",
      "BEN operating",
      "IVZ operating",
      "RJF bank",
      "SCHW bank",
      "PFG insurer",
      "PRU insurer",
      "MET insurer",
    ]);
    expect(comps.priceEarnings!.statistics.count).toBe(7);
    // Both brokers' P/E sit above the five's median (PFG's 11.9x), so the median is MET's 12.8x now.
    expect(comps.priceEarnings!.statistics.median).toBe(c.context.reference.peerFigures.MET!.figures.priceEarnings);
    expect(comps.priceEarnings!.statistics.min).toBe(9.88);
    expect(comps.priceEarnings!.statistics.max).toBe(16.42);
    expect(comps.priceToBook!.statistics.count).toBe(3);
    expect(comps.priceToBookExAoci!.statistics.count).toBe(3);
    expect(comps.dividendYield.count).toBe(3);
    expect(comps.pbOnRoe?.fit.points.map((point) => point.ticker).sort() ?? []).not.toContain("TROW");
  });

  it("say what the P/E range rests on under the overview's figures, and why in the starting notes", () => {
    expect(peRestsOn(c.results)).toBe(
      "The P/E range rests on 7 peers: 3 insurers (PFG, PRU, MET) and 4 companies of another kind (TROW and BEN from the operating companies' saved multiples, RJF and SCHW from the banks' saved figures); IVZ has no P/E and is left out.",
    );
    expect(c.defaults.notes.join(" ")).toContain(
      "TROW, BEN, IVZ, RJF and SCHW are companies of another kind: their P/E is read from the operating companies' saved multiples (TROW, BEN and IVZ) and the banks' saved figures (RJF and SCHW) and counts in the P/E range (IVZ has none in them).",
    );
    expect(c.defaults.notes.join(" ")).not.toContain("counted in the beta only");
  });

  it("show an asset manager's P/E in the peer table, and its book, return and yield as not read, with the reason", () => {
    const rows = peerTableRows(c.results, c.context.reference.peerFigures, "Ameriprise Financial", c.snapshot.quote);
    const trow = rows.find((row) => row.key === "TROW")!;
    const [price, pb, , pe, yieldCell, roe] = trow.cells!;
    expect(price!.value).toBe(101.33);
    expect(pe!.value).toBe(9.88);
    for (const cell of [pb!, yieldCell!, roe!]) {
      expect(cell.value).toBeNull();
      expect(cell.source).toMatchObject({ kind: "missing", reason: expect.stringContaining("TROW is not an insurer") });
    }
    const rjf = rows.find((row) => row.key === "RJF")!;
    expect(rjf.cells![3]!.value).toBe(c.context.reference.peerFigures.RJF!.figures.priceEarnings);
    expect(rjf.cells![3]!.source).toMatchObject({ formula: expect.stringContaining("from RJF's filings at the share price in this row, as the banks' saved figures read it") });
    expect(rjf.cells![1]!.source).toMatchObject({ kind: "missing", reason: expect.stringContaining("RJF is not an insurer") });
    const median = rows.find((row) => row.key === "median")!;
    expect(median.cells![1]!.source).toMatchObject({ formula: expect.stringContaining("3 insurer peers'") });
  });
});
