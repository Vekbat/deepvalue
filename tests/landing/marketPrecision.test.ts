import { describe, expect, it, vi } from "vitest";
import { screenModelPrice } from "@/terminal/modelPrice";
import { screenRows } from "@/components/landing/screenData";
import { attribution } from "@/terminal/attributionEngine";
import { digest } from "@/data/contentDigest";

vi.mock("server-only", () => ({}));

describe("Published model price per share", () => {
  // The Dec 18 rehearsal produced the same Git tree on Node 24 but the
  // host's pow implementation moved the last bits of these two valuations.
  it.each([
    ["LDOS", 214.06659628627543, 214.06659628627534, 142.33, 251.6203342618344],
    ["TYL", 243.48761224032492, 243.48761224032498, 423.29, 219.329086294244],
  ] as const)("stabilizes %s and its dependent gaps, without hiding cents", (ticker, mac, linux, price, multiple) => {
    const wire = (raw: number) => {
      const dcf = screenModelPrice(raw)!;
      return { ticker, price, dcf, gap: dcf / price - 1, dispersion: Math.abs(dcf - multiple) / price };
    };
    expect(mac).not.toEqual(linux);
    expect(wire(mac)).toEqual(wire(linux));
    expect(digest(wire(mac))).toBe(digest(wire(linux)));
    expect(Math.abs(wire(mac).dcf - mac)).toBeLessThan(5e-10);
    expect(digest(wire(mac))).not.toBe(digest(wire(mac + .01)));
  });
  it("also stabilizes the JPM excess return model under alternate power implementations", () => {
    expect(screenModelPrice(241.48639772193476)).toBe(screenModelPrice(241.4863977219347));
  });
  it("starts each HCA attribution at the actual screen value, including a stressed bridge", async () => {
    const row = (await screenRows()).find(r => r.ticker === "HCA")!;
    expect(row.valuation?.dcf).toBeGreaterThan(0);
    for (const stress of [undefined, { wacc:10, shares:3, capex:0, workingCapital:0, growth:0, exit:0, debt:0 }]) {
      const bridge = await attribution("HCA",stress);
      for (const side of [bridge!.downside!, bridge!.upside!]) {
        expect(side.start).toBe(row.valuation!.dcf);
        expect(side.delta).toBe(side.end-side.start);
        expect(side.effects.reduce((n,e) => n+e.delta,0)).toBeCloseTo(side.delta,10);
      }
    }
  }, 45_000);
  it("retains missing, zero, negative and sub-cent results", () => {
    expect(screenModelPrice(null)).toBeNull();
    expect(screenModelPrice(0)).toBe(0);
    expect(screenModelPrice(-.125)).toBe(-.125);
    expect(screenModelPrice(1e-13)).toBe(1e-13);
    expect(() => screenModelPrice(Infinity)).toThrow();
    expect(screenModelPrice(100000.0000004)).toBe(100000.0000004);
  });
});
