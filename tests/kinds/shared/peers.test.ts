import { describe, expect, it } from "vitest";
import { addPeer, contextWithPeers, removePeer } from "@/workspace/kinds/peers";
import type { KindContext, KindPeerFigures } from "@/workspace/kinds/types";

const peer = (ticker: string): KindPeerFigures => ({ ticker, name: ticker, figures: {} }) as unknown as KindPeerFigures;
const context = {
  ticker: "X",
  group: null,
  deals: [],
  reference: { riskFreeRate: 0.04, riskFreeAsOf: "", equityRiskPremium: 0.05, peerBeta: null, peerBetaBasis: "", peers: ["A", "B"], peerFigures: { A: peer("A"), B: peer("B") } },
} as KindContext;

describe("a kind's peer set as the reader changes it", () => {
  it("keeps the starting set without edits", () => {
    expect(contextWithPeers(context, undefined)).toBe(context);
  });
  it("takes a peer out, adds one, and puts a removed starting peer back instead of adding it twice", () => {
    let settings: { peerEdits?: { added: KindPeerFigures[]; removed: string[] } } = {};
    settings = removePeer(settings, "a");
    settings = addPeer(settings, peer("C"));
    expect(contextWithPeers(context, settings.peerEdits).reference.peers).toEqual(["B", "C"]);
    settings = addPeer(settings, peer("A"));
    expect(contextWithPeers(context, settings.peerEdits).reference.peers.sort()).toEqual(["A", "B", "C"]);
    settings = removePeer(settings, "C");
    expect(settings.peerEdits).toEqual({ added: [], removed: [] });
  });
});
