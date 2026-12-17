import { describe, expect, it, vi } from "vitest";
import { toHistoricalFinancials } from "@/data/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { headlineLens, headlineWithComps, TERMINAL_SHARE_BAND, TERMINAL_SHARE_LIMIT, terminalRule, type CompanyLens } from "@/workspace/lens";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor } from "@/workspace/relative";

vi.mock("server-only", () => ({}));

/**
 * P5 (plan of Dec 16, 2026; decision D3): a band at the 90% terminal-value switch. The comparables take the lead above
 * 90% and give it back only below 88%; from 88% to 90% the lead the last release recorded stands. Alphabet's saved
 * DCF rests 89.83% on its terminal value, and 15bp off the risk-free rate takes it to 90.03%: under the single 90%
 * line it changed method on that move, and back again on the next.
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

describe("Alphabet across a week of rate moves", async () => {
  process.env.DATA_MODE = "demo";
  const { loadWorkspace } = await import("@/workspace/load");
  const loaded = await loadWorkspace("GOOGL");
  if (!loaded.ok) throw new Error(loaded.failure.message);
  const { data } = loaded;
  const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
  const price = data.quote!.price;
  const subject = peerFigures(financials, data.company.identity.name, "LTM", price);
  const comps = compsFor(subject, data.defaults, data.peerSeed ?? {});
  /** The base DCF and its lead with the risk-free rate moved by `bp` basis points, on the lens a release recorded. */
  const at = (bp: number, terminalComps: boolean) => {
    const inputs = { ...data.defaults, dcf: { ...data.defaults.dcf, riskFreeRate: data.defaults.dcf.riskFreeRate + bp / 10000 } };
    const dcf = evaluate(financials, data.quote, inputs).dcf.base;
    const share = dcf.terminalValue.tvAsPctOfEV;
    const lead = headlineWithComps({ ...data.lens!, terminalComps }, { ltmEbitda: subject.ebitda, terminalShare: share, dcfValue: dcf.impliedSharePrice }, comps.result.implied).lead;
    return { share, lead };
  };
  /** A run of weekly releases from a recorded lead: each records terminalRule on its own share, as the report does. */
  const weeks = (moves: number[], start: boolean) => {
    let recorded = start;
    return moves.map((bp) => {
      const { share } = at(bp, recorded);
      recorded = terminalRule(share, recorded);
      return { bp, share, recorded, lead: at(bp, recorded).lead };
    });
  };

  it("sits inside the band on the saved release, on the DCF, as the lens loads it", () => {
    expect(data.lens?.terminalComps).toBeUndefined();
    expect(data.defaults.dcf.riskFreeRate).toBe(0.0488);
    // Independently: the present value of the terminal value over enterprise value, from the DCF's own output.
    const dcf = evaluate(financials, data.quote, data.defaults).dcf.base;
    expect(dcf.terminalValue.pvTerminalValue / dcf.enterpriseValue).toBeCloseTo(0.89828, 5);
    expect(at(0, false)).toMatchObject({ lead: "dcf" });
    expect(at(0, true)).toMatchObject({ lead: "comps" });
  });

  it("reproduces the flip under a single 90% line: 15bp lower rates take the share over it", () => {
    expect(at(-15, false).share).toBeGreaterThan(0.9);
    expect(at(0, false).share).toBeLessThan(0.9);
    // Under a single line, the lead would follow the share across 90% each week.
    const single = [0, -15, 0, -15, 0].map((bp) => (at(bp, false).share > TERMINAL_SHARE_LIMIT ? "comps" : "dcf"));
    expect(single).toEqual(["dcf", "comps", "dcf", "comps", "dcf"]);
  });

  it("does not change method between 88% and 90%, from either recorded lead", () => {
    const inside = [0, 15, 30, 60, 0, 30];
    for (const week of weeks(inside, false)) {
      expect(week.share).toBeGreaterThanOrEqual(0.88);
      expect(week.share).toBeLessThanOrEqual(0.9);
      expect(week).toMatchObject({ recorded: false, lead: "dcf" });
    }
    for (const week of weeks(inside, true)) expect(week).toMatchObject({ recorded: true, lead: "comps" });
  });

  it("switches once on the way up and stays until the share falls below 88%", () => {
    const path = weeks([0, -15, 0, -15, 0, 60], false);
    expect(path.map((w) => w.lead)).toEqual(["dcf", "comps", "comps", "comps", "comps", "comps"]);
    // Below 88% the DCF leads again: find the move that takes Alphabet there (about 130bp higher).
    const low = at(140, true);
    expect(low.share).toBeLessThan(0.88);
    expect(low.lead).toBe("dcf");
  });
});
