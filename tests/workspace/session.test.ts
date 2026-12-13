import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadSnapshot } from "@/data/providers/demo";
import { resolveDataSources } from "@/data/sources";
import { loadCompany } from "@/workspace/load";
import { attachKindSession } from "@/workspace/kinds/session";
import { createKindStore } from "@/workspace/kinds/store";
import { readSession, sessionBasis, writeSession } from "@/workspace/session";

vi.mock("server-only", () => ({}));

const data = new Map<string, string>();
const storage = {
  getItem: (key: string) => data.get(key) ?? null,
  setItem: (key: string, value: string) => data.set(key, value),
  removeItem: (key: string) => data.delete(key),
};
beforeEach(() => {
  data.clear();
  vi.stubGlobal("window", { localStorage: storage });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("saved work", () => {
  it("survives re-fetching identical live filings but expires on a new filing or changed saved data", async () => {
    const c = (await loadSnapshot("AAPL"))!.financials;
    const next = { ...c, source: { ...c.source, retrievedAt: "2030-01-01" } };
    expect(sessionBasis(c, false)).toBe(sessionBasis(next, false));
    expect(sessionBasis(c, true)).not.toBe(sessionBasis(next, true));
    const amended = { ...next, filings: [{ ...c.filings[0]!, accession: "amended" }, ...c.filings.slice(1)] };
    expect(sessionBasis(c, false)).not.toBe(sessionBasis(amended, false));
  });

  it("saves a committed edit immediately, scopes it by company, and reports blocked writes", async () => {
    const result = await loadCompany("AAPL", resolveDataSources({ DATA_MODE: "demo" }));
    if (!result.ok || result.kind !== "operating") throw Error("Missing AAPL");
    const defaults = result.data.defaults;
    const inputs = { ...defaults, activeCase: "upside" as const };
    expect(writeSession("AAPL", "date", inputs, defaults, { "reader/text": "deal" })).toBe(true);
    expect(JSON.stringify(readSession("AAPL", "date", defaults)?.inputs)).toBe(JSON.stringify(inputs));
    expect(readSession("AAPL", "date", defaults)?.kept).toEqual({ "reader/text": "deal" });
    const refreshed = {
      ...defaults, deal: { ...defaults.deal, sharePrice: 110 },
      dcf: { ...defaults.dcf, valuationDate: "2027-01-20", stubFraction: 0.31 },
    };
    const restored = readSession("AAPL", "date", refreshed)!.inputs;
    expect(restored.deal.sharePrice).toBe(110);
    expect(restored.dcf.valuationDate).toBe("2027-01-20");
    expect(restored.dcf.stubFraction).toBe(0.31);
    expect(restored.activeCase).toBe("upside");
    expect(readSession("AAPL", "changed", defaults)).toBeNull();
    expect(readSession("MSFT", "date", defaults)).toBeNull();
    expect(writeSession("AAPL", "date", defaults, defaults, {})).toBe(true);
    expect(data.size).toBe(0);
    vi.spyOn(storage, "setItem").mockImplementation(() => { throw Error("quota"); });
    expect(writeSession("AAPL", "date", inputs, defaults, {})).toBe(false);
  });

  it.each(["JPM", "MET", "O", "BX", "BRK-B"])("restores %s settings, peers and reset", async (ticker) => {
    const result = await loadCompany(ticker, resolveDataSources({ DATA_MODE: "demo" }));
    if (!result.ok || result.kind === "operating") throw Error("Missing specialist");
    const initial = result.data.defaults.settings;
    const peers = result.data.context.reference.peerFigures;
    const candidates = result.data.peerCandidates;
    const start = (basis = "date", available = candidates, starting = peers) => {
      const store = createKindStore(initial);
      attachKindSession(store, result.kind, ticker, basis, available, starting);
      return store;
    };
    const original = start();
    const added = candidates.filter((p) => !peers[p.ticker]).slice(0, 1);
    const changed = { ...initial as object, peerEdits: { removed: Object.keys(peers).slice(0, 1), added } };
    original.getState().edit(() => changed);
    expect(start("changed").getState().settings).toEqual(initial);
    if (added.length) {
      const peer = { ...added[0]!, price: 432.1 };
      expect(start("date", [peer]).getState().settings).toMatchObject({ peerEdits: { added: [peer] } });
      expect(start("date", [peer], { ...peers, [peer.ticker]: peer }).getState().settings).toMatchObject({ peerEdits: { added: [] } });
    }
    const reopened = start();
    expect(reopened.getState()).toMatchObject({ settings: changed, session: "restored" });
    reopened.getState().reset();
    expect(data.size).toBe(0);
    reopened.getState().undo();
    expect(start().getState().settings).toEqual(changed);
    const [key, text] = [...data][0]!;
    const saved = JSON.parse(text);
    data.set(key, JSON.stringify({ ...saved, version: -1 }));
    expect(start().getState().settings).toEqual(initial);
    data.set(key, JSON.stringify({ ...saved, settings: { ...changed, peerEdits: { added: [null], removed: [] } } }));
    expect(start().getState().settings).toEqual(initial);
    vi.spyOn(storage, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    const blocked = start();
    blocked.getState().edit(() => changed);
    expect(blocked.getState().session).toBe("failed");
    blocked.getState().reset();
    expect(blocked.getState().session).toBeNull();
  });
});
