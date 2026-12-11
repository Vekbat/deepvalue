import { describe, expect, it } from "vitest";
import { onlyTickers } from "../../scripts/universe/betas";

/** Berkshire's reviewed peers; every one but SPGI already has a beta. */
const PEERS: Record<string, string[]> = { "BRK-B": ["HON", "MMM", "DD", "V", "BLK", "SPGI"], BX: ["KKR", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ"] };
const MEASURABLE = ["BX", "KKR", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ", "BRK-B", "HON", "MMM", "DD", "V", "SPGI", "AAPL"];
const HAS_BETA = new Set(["KKR", "APO", "BLK", "TROW", "BEN", "IVZ", "HON", "MMM", "DD", "V"]);
const peersOf = (ticker: string) => PEERS[ticker] ?? [];
const hasBeta = (ticker: string) => HAS_BETA.has(ticker);

describe("onlyTickers (betas.ts --only)", () => {
  it("measures the companies named and only those of their peers with no beta yet", () => {
    expect(onlyTickers(new Set(["BRK-B", "BX"]), MEASURABLE, peersOf, hasBeta)).toEqual(["BX", "ARES", "BRK-B", "SPGI"]);
  });

  it("measures a company named even when it already has a beta, and every peer with --refresh-peers", () => {
    expect(onlyTickers(new Set(["KKR"]), MEASURABLE, peersOf, hasBeta)).toEqual(["KKR"]);
    expect(onlyTickers(new Set(["BRK-B"]), MEASURABLE, peersOf, hasBeta, true)).toEqual(["BLK", "BRK-B", "HON", "MMM", "DD", "V", "SPGI"]);
  });

  it("leaves out a peer it cannot measure (no saved figures)", () => {
    expect(onlyTickers(new Set(["BX"]), ["BX", "KKR"], (t) => (t === "BX" ? ["KKR", "NOPE"] : []), () => false)).toEqual(["BX", "KKR"]);
  });
});
