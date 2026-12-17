import { describe, expect, it, vi } from "vitest";
import { headlineLens, headlineWithComps, TERMINAL_SHARE_BAND, TERMINAL_SHARE_LIMIT, terminalRule, type CompanyLens } from "@/workspace/lens";
import { evaluate } from "@/workspace/model";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { BAND_CANDIDATES, bandEligible, bandFigures, movesTo } from "../helpers/bandSubject";

vi.mock("server-only", () => ({}));

/**
 * P5 (plan of Dec 16, 2026; decision D3): a band at the 90% terminal-value switch. The comparables take the lead above
 * 90% and give it back only below 88%; from 88% to 90% the lead the last release recorded stands. On the Dec 11, 2026
 * release Alphabet's DCF rested 89.83% on its terminal value, and 15bp off the risk-free rate took it to 90.03%: under
 * the single 90% line it changed method on that move, and back again on the next. Those figures are pinned below as
 * the regression's inputs. CI runs these tests on every proposed data tree, so the engine tests take their company and
 * rate moves from the release checked out, and assert nothing about one week's shares.
 */

const none: CompanyLens = { utility: false, managedCare: false, review: null };

describe("the terminal-value rule", () => {
  it("leads above 90%, never below 88%, and keeps the recorded lead in between", () => {
    expect(TERMINAL_SHARE_LIMIT).toBe(0.9);
    expect(TERMINAL_SHARE_BAND).toEqual({ low: 0.88, high: 0.9 });
    const cases: [number | null, boolean, boolean][] = [
      [0.95, false, true], [0.9000001, false, true], [0.9, false, false], [0.9, true, true], [0.8983, false, false],
      [0.8983, true, true], [0.88, true, true], [0.88, false, false], [0.8799999, true, false], [0.5, true, false],
      [null, true, false], [Number.NaN, true, false], [Number.POSITIVE_INFINITY, true, false], [-0.2, true, false],
    ];
    for (const [share, published, lead] of cases) expect(terminalRule(share, published), `${share} ${published}`).toBe(lead);
  });

  it("reads back the lead it records: applying it twice to the same share changes nothing", () => {
    for (let share = 0.85; share <= 0.93; share += 0.0005)
      for (const published of [false, true]) {
        const recorded = terminalRule(share, published);
        expect(terminalRule(share, recorded), share.toFixed(4)).toBe(recorded);
      }
  });

  it("states the band in the reason when it keeps the comparables in the lead", () => {
    expect(headlineLens(none, { ltmEbitda: 1, terminalShare: 0.8983 })).toMatchObject({ lead: "dcf", reason: null });
    expect(headlineLens({ ...none, terminalComps: true }, { ltmEbitda: 1, terminalShare: 0.89996 }).reason).toBe(
      "The comparables lead because the DCF rests 89.9% on its terminal value, and the comparables, which took the lead above 90%, keep it until that falls below 88%.",
    );
    // Above the band the reason is the one it always was.
    expect(headlineLens({ ...none, terminalComps: true }, { ltmEbitda: 1, terminalShare: 0.915 }).reason).toBe("The comparables lead because the DCF rests 92% on its terminal value.");
    expect(headlineLens({ ...none, terminalComps: true }, { ltmEbitda: 1, terminalShare: 0.875 }).lead).toBe("dcf");
    // A withheld valuation leads on nothing, whatever the band.
    expect(headlineLens({ ...none, terminalComps: true, withheld: "Pending SEC review." }, { ltmEbitda: 1, terminalShare: 0.95 }).lead).toBe("none");
  });
});

describe("the Dec 11, 2026 release, pinned", () => {
  // Terminal shares recomputed independently from the saved DCFs of that release (PV of the terminal value over EV).
  const dec11 = { GOOGL: 0.89828, DLTR: 0.8838, OKE: 0.87767, TRGP: 0.91519 };
  const googlLowerRates = 0.90025; // Alphabet with the risk-free rate 15bp below that release's 4.88%

  it("keeps the method each company published, and the comparables where the share is above 90%", () => {
    const recorded = { GOOGL: false, DLTR: false, OKE: false, TRGP: true };
    for (const [ticker, share] of Object.entries(dec11)) {
      const published = recorded[ticker as keyof typeof recorded];
      // From either prior lead the result is the same outside the band; inside it the prior stands.
      expect(terminalRule(share, published), ticker).toBe(published);
      expect(headlineLens({ ...none, terminalComps: published }, { ltmEbitda: 1, terminalShare: share }).lead, ticker).toBe(published ? "comps" : "dcf");
    }
    expect(terminalRule(dec11.OKE, true)).toBe(false);
    expect(terminalRule(dec11.TRGP, false)).toBe(true);
  });

  it("stops Alphabet's weekly flip: a single 90% line switched on every 15bp, the band switches once", () => {
    const shares = [dec11.GOOGL, googlLowerRates, dec11.GOOGL, googlLowerRates, dec11.GOOGL];
    expect(shares.map((share) => (share > TERMINAL_SHARE_LIMIT ? "comps" : "dcf"))).toEqual(["dcf", "comps", "dcf", "comps", "dcf"]);
    let recorded = false;
    const band = shares.map((share) => (recorded = terminalRule(share, recorded)) ? "comps" : "dcf");
    expect(band).toEqual(["dcf", "comps", "comps", "comps", "comps"]);
  });
});

describe("one company across a week of rate moves, on the release checked out", async () => {
  process.env.DATA_MODE = "demo";
  const { loadWorkspace } = await import("@/workspace/load");
  let found: { ticker: string; data: WorkspaceData } | null = null;
  for (const candidate of BAND_CANDIDATES) {
    const loaded = await loadWorkspace(candidate);
    if (loaded.ok && bandEligible(loaded.data)) {
      found = { ticker: candidate, data: loaded.data };
      break;
    }
  }
  if (!found) throw new Error("No candidate company is valued on its DCF alone in this release: " + BAND_CANDIDATES.join(", "));
  const { ticker, data } = found;
  const { financials, subject, comps } = bandFigures(data);
  /** The base DCF with the risk-free rate moved by `bp` basis points, every other assumption as saved. */
  const dcfAt = (bp: number) => {
    const inputs = { ...data.defaults, dcf: { ...data.defaults.dcf, riskFreeRate: data.defaults.dcf.riskFreeRate + bp / 10000 } };
    return evaluate(financials, data.quote, inputs).dcf.base;
  };
  const shareAt = (bp: number) => dcfAt(bp).terminalValue.tvAsPctOfEV;
  /** The headline's lead at that move, on the lens with the lead a release recorded. */
  const leadAt = (bp: number, terminalComps: boolean) => {
    const dcf = dcfAt(bp);
    return headlineWithComps({ ...data.lens!, terminalComps }, { ltmEbitda: subject.ebitda, terminalShare: dcf.terminalValue.tvAsPctOfEV, dcfValue: dcf.impliedSharePrice }, comps.result.implied).lead;
  };
  /** The rate move that puts the terminal share at `share`. */
  const to = (share: number) => movesTo(shareAt, share);
  /** A run of weekly releases from a recorded lead: each records terminalRule on its own share, as the report does. */
  const weeks = (moves: number[], start: boolean) => {
    let recorded = start;
    return moves.map((bp) => {
      const share = shareAt(bp);
      recorded = terminalRule(share, recorded);
      return { bp, share, recorded, lead: leadAt(bp, recorded) };
    });
  };

  it("reads the terminal share as the terminal value's present value over enterprise value", () => {
    const dcf = dcfAt(0);
    expect(dcf.terminalValue.pvTerminalValue / dcf.enterpriseValue, ticker).toBeCloseTo(dcf.terminalValue.tvAsPctOfEV, 10);
  });

  it("flips under a single 90% line on a small move, and holds within the band", () => {
    const [below, above] = [to(0.8995), to(0.9005)];
    expect(shareAt(below)).toBeLessThan(TERMINAL_SHARE_LIMIT);
    expect(shareAt(above)).toBeGreaterThan(TERMINAL_SHARE_LIMIT);
    expect(Math.abs(above - below), "a small rate move").toBeLessThan(25);
    const path = [below, above, below, above, below];
    expect(path.map((bp) => (shareAt(bp) > TERMINAL_SHARE_LIMIT ? "comps" : "dcf"))).toEqual(["dcf", "comps", "dcf", "comps", "dcf"]);
    expect(weeks(path, false).map((w) => w.lead)).toEqual(["dcf", "comps", "comps", "comps", "comps"]);
  });

  it("does not change method between 88% and 90%, from either recorded lead", () => {
    const inside = [0.8995, 0.885, 0.89, 0.8805, 0.8999].map(to);
    for (const week of weeks(inside, false)) {
      expect(week.share).toBeGreaterThanOrEqual(TERMINAL_SHARE_BAND.low);
      expect(week.share).toBeLessThanOrEqual(TERMINAL_SHARE_BAND.high);
      expect(week).toMatchObject({ recorded: false, lead: "dcf" });
    }
    for (const week of weeks(inside, true)) expect(week).toMatchObject({ recorded: true, lead: "comps" });
  });

  it("switches once on the way up and stays until the share falls below 88%", () => {
    const path = weeks([0.89, 0.905, 0.895, 0.9005, 0.881, 0.8795].map(to), false);
    expect(path.map((w) => w.lead)).toEqual(["dcf", "comps", "comps", "comps", "comps", "dcf"]);
    expect(path.at(-1)!.share).toBeLessThan(TERMINAL_SHARE_BAND.low);
  });
});
