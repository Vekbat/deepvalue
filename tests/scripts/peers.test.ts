import { describe, expect, it } from "vitest";
import { applyReviewed, REVIEWED_MAX, type PeerSet } from "../../scripts/universe/peers";

/** Companies with saved figures, by GICS sub-industry. */
const SAVED = new Map(
  ["BX", "KKR", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ", "STT", "NTRS", "AMP"].map((t) => [t, ["BX", "KKR", "APO", "ARES"].includes(t) ? "Asset Management & Custody Banks" : "Asset Managers"]),
);

describe("applyReviewed", () => {
  it("keeps a reviewed set as reviewed, up to eight peers, where a proposal stops at six", () => {
    const sets: Record<string, PeerSet> = { BX: { group: "Asset Management & Custody Banks", tickers: ["KKR", "APO", "ARES", "BLK", "TROW", "BEN"], basis: "rule" } };
    // The alternative managers' reviewed set: the other three, and four traditional managers (IVZ seventh).
    const leftOut = applyReviewed(sets, [{ ticker: "BX", peers: ["kkr", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ"], note: "Alternative managers and the traditional managers of the FRE benchmark." }], SAVED);
    expect(leftOut).toEqual([]);
    expect(sets.BX).toEqual({
      group: "Asset Management & Custody Banks",
      tickers: ["KKR", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ"],
      basis: "reviewed",
      note: "Alternative managers and the traditional managers of the FRE benchmark.",
    });
  });

  it("stops at eight, drops peers with no saved figures and the company itself, and leaves out a set with fewer than four", () => {
    const sets: Record<string, PeerSet> = {};
    applyReviewed(sets, [{ ticker: "KKR", peers: ["KKR", "BX", "APO", "ARES", "NOPE", "BLK", "TROW", "BEN", "IVZ", "STT", "NTRS"] }], SAVED);
    expect(sets.KKR!.tickers).toEqual(["BX", "APO", "ARES", "BLK", "TROW", "BEN", "IVZ", "STT"]);
    expect(sets.KKR!.tickers).toHaveLength(REVIEWED_MAX);
    expect(sets.KKR!.group).toBe("Asset Management & Custody Banks");
    expect(applyReviewed(sets, [{ ticker: "APO", peers: ["BX", "KKR", "NOPE"] }], SAVED)).toEqual(["APO (2 usable peers)"]);
    expect(sets.APO).toBeUndefined();
  });
  it("keeps a saved outside peer, one with figures in src/data/demo/peers.json but outside the index, and drops one with none", () => {
    const sets: Record<string, PeerSet> = {};
    const outside = new Set(["RIVN", "FTI"]);
    applyReviewed(sets, [{ ticker: "KKR", peers: ["BX", "RIVN", "APO", "FTI", "NOPE"], note: "Reviewed." }], SAVED, outside);
    expect(sets.KKR!.tickers).toEqual(["BX", "RIVN", "APO", "FTI"]);
    // Without the outside peers saved, only the two index members are usable and the set is left out.
    expect(applyReviewed({}, [{ ticker: "KKR", peers: ["BX", "RIVN", "APO", "FTI"] }], SAVED)).toEqual(["KKR (2 usable peers)"]);
  });

  it("counts each peer once, so repeats cannot make up the minimum of four", () => {
    const sets: Record<string, PeerSet> = {};
    // Two distinct peers written four times: not a set.
    expect(applyReviewed(sets, [{ ticker: "KKR", peers: ["BX", "BX", "bx", "APO"] }], SAVED)).toEqual(["KKR (2 usable peers)"]);
    expect(sets.KKR).toBeUndefined();
    // Repeats among enough distinct peers are kept once, in the reviewer's order.
    applyReviewed(sets, [{ ticker: "KKR", peers: ["BX", "APO", "bx", "ARES", "APO", "BLK"] }], SAVED);
    expect(sets.KKR!.tickers).toEqual(["BX", "APO", "ARES", "BLK"]);
  });

  it("reads the company's own ticker in upper case, so it is saved and never its own peer", () => {
    const sets: Record<string, PeerSet> = {};
    expect(applyReviewed(sets, [{ ticker: "kkr", peers: ["kkr", "BX", "APO", "ARES", "BLK"] }], SAVED)).toEqual([]);
    expect(sets.KKR!.tickers).toEqual(["BX", "APO", "ARES", "BLK"]);
    expect(sets.kkr).toBeUndefined();
  });
});
