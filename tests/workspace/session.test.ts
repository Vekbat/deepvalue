import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CaseComparison } from "@/components/workspace/CaseComparison";
import { parseUpload } from "@/components/upload/uploads";
import { loadSnapshot } from "@/data/providers/demo";
import { resolveDataSources } from "@/data/sources";
import { SAMPLE_DEALS } from "@/workspace/deals";
import { loadCompany } from "@/workspace/load";
import { attachKindSession } from "@/workspace/kinds/session";
import { createKindStore } from "@/workspace/kinds/store";
import { openSession, readSession, sessionBasis, sessionIdentity, workspaceSessionKey, writeSession } from "@/workspace/session";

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

  it("restores older readings and memos without exposing AI names or rewriting the analyst’s own text", async () => {
    const result = await loadCompany("AAPL", resolveDataSources({ DATA_MODE: "demo" }));
    if (!result.ok || result.kind !== "operating") throw Error("Missing AAPL");
    const defaults = result.data.defaults;
    const oldWarning = "2 of the 36 figures Claude read could not be confirmed in the report's text and were left out.";
    const warning = { code: "figures-left-out", message: oldWarning };
    const upload = parseUpload(JSON.stringify({ workspace: { company: { warnings: [warning] } } }))!;
    const text = "Company filed a contract for GPT-6 services.";
    const deals = [
      { ...SAMPLE_DEALS[0]!, source: "Read by an-unknown-model from pasted announcement text; each figure found in the text" },
      { ...SAMPLE_DEALS[1]!, source: text },
    ];
    expect(writeSession("AAPL", "date", { ...defaults, deals }, defaults, {
      "reader/text": text,
      "reader/answer": { checked: { quote: text }, model: "claude-sonnet-5-5" },
      "memo/written": {
        memo: { title: text }, model: "GPT-6.3 Astra High",
        facts: [{ label: "Data note", value: oldWarning }, { label: "Data note", value: text }],
      },
    })).toBe(true);
    const restored = readSession("AAPL", "date", defaults)!;
    expect(restored.inputs.deals.map(deal => deal.source)).toEqual([
      "Read by AI from pasted announcement text; each figure found in the text", text,
    ]);
    expect(restored.kept).toEqual({
      "reader/text": text,
      "reader/answer": { checked: { quote: text } },
      "memo/written": {
        memo: { title: text },
        facts: [{ label: "Data note", value: upload.workspace.company.warnings[0]!.message }, { label: "Data note", value: text }],
      },
    });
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

  it("keeps the previous period's complete case through an edit, reload and reset", async () => {
    const result = await loadCompany("AAPL", resolveDataSources({ DATA_MODE: "demo" }));
    if (!result.ok || result.kind !== "operating") throw Error("Missing AAPL");
    const defaults = result.data.defaults;
    const old = { ...defaults, dcf: { ...defaults.dcf, waccOverride: 0.123 },
      overrides: { dcf: { revenueGrowth: [.168] }, lbo: { taxRate: .244 } } };
    const kept = { "reader/text": "private announcement", "memo/written": { title: "private memo" } };
    expect(writeSession("AAPL", "old", old, defaults, kept)).toBe(true);
    const fresh = { ...defaults, activeCase: "downside" as const };
    expect(writeSession("AAPL", "new", fresh, defaults, {})).toBe(true);
    expect(readSession("AAPL", "new", defaults)?.inputs.activeCase).toBe("downside");
    expect(readSession("AAPL", "old", defaults)?.kept).toEqual(kept);
    const current = openSession("AAPL", "new", defaults);
    expect(current.previous).toHaveLength(1);
    const comparison = renderToStaticMarkup(createElement(CaseComparison, { previous: current.previous, current: fresh }));
    expect(comparison).toContain("Compare saved inputs");
    expect(comparison).toContain("12.3%");
    expect(comparison).toContain("downside");
    expect(comparison).toContain("Shared · Revenue growth · year 1");
    expect(comparison).toContain("DCF override · Revenue growth · year 1");
    expect(comparison).toContain("16.8%");
    expect(comparison).toContain("LBO override · Tax rate");
    expect(comparison).toContain("24.4%");
    expect(comparison).not.toMatch(/private|per the announcement/i);
    expect(writeSession("AAPL", "new", defaults, defaults, {})).toBe(true);
    expect(readSession("AAPL", "new", defaults)).toBeNull();
    expect(readSession("AAPL", "old", defaults)?.inputs.dcf.waccOverride).toBe(0.123);
  });

  it("isolates issuer and period changes, blocks stale tabs, and keeps multiple cases on a quota failure", async () => {
    const result = await loadCompany("HCA", resolveDataSources({ DATA_MODE: "demo" }));
    if (!result.ok || result.kind !== "operating") throw Error("Missing HCA");
    const { company, defaults } = result.data;
    const freshMarket = { ...result.data, sources: { ...result.data.sources, marketID: "new" } };
    expect(workspaceSessionKey(result.data)).not.toBe(workspaceSessionKey(freshMarket));
    const first = sessionIdentity(company);
    const second = sessionIdentity({ ...company, identity: { ...company.identity, cik: "9999999999" } });
    const edited = { ...defaults, activeCase: "upside" as const };
    const stale = openSession("HCA", "basis", defaults, first);
    expect(stale.save(edited, {})).toBe(true);
    const newPeriod = { ...defaults, dcf: { ...defaults.dcf, periodEnd: "2030-01-01" } };
    expect(openSession("HCA", "basis", newPeriod, first).current).toBeNull();
    const next = openSession("HCA", "basis", defaults, second);
    expect(next.current).toBeNull();
    expect(next.save({ ...defaults, activeCase: "downside" }, {})).toBe(true);
    expect(stale.save(defaults, {})).toBe(false);
    expect(openSession("HCA", "basis", defaults, second).current?.inputs.activeCase).toBe("downside");
    const third = openSession("HCA", "newer", defaults, second);
    expect(third.previous).toHaveLength(2);
    vi.spyOn(storage, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    expect(third.save(edited, {})).toBe(false);
    expect(openSession("HCA", "newer", defaults, second).previous).toEqual(third.previous);
    expect(openSession("HCA", "basis", defaults, first).current?.inputs.activeCase).toBe("upside");
  });

  it("rebases unedited parts and rejects a stale specialist reset", () => {
    const a = { id: "fees", multiple: 10 };
    const b = { id: "book", multiple: 1 };
    function open(multiple: number) {
      const store = createKindStore<unknown>({ parts: [a, { ...b, multiple }] });
      attachKindSession(store, "parts", "APO", "date", [], {});
      return store;
    }
    const stale = open(1);
    stale.getState().edit(() => ({ parts: [{ ...a, multiple: 12 }, b] }));
    const fresh = open(2);
    expect(fresh.getState().settings).toEqual({ parts: [{ ...a, multiple: 12 }, { ...b, multiple: 2 }] });
    fresh.getState().edit(() => ({ parts: [a, { ...b, multiple: 3 }] }));
    stale.getState().reset();
    expect(stale.getState().session).toBe("failed");
    expect(open(2).getState().settings).toEqual(fresh.getState().settings);
  });

  it("keeps incompatible part IDs separate even on a matching date and an equally sized grid", () => {
    const old = { parts: [{ id: "insurance", multiple: 1 }] };
    const fresh = { parts: [{ id: "earnings", multiple: 13 }] };
    function open(initial: typeof old) {
      const store = createKindStore<unknown>(initial);
      attachKindSession(store, "parts", "APO", "date", [], {});
      return store;
    }
    const edited = { parts: [{ id: "insurance", multiple: 2 }] };
    open(old).getState().edit(() => edited);
    const next = open(fresh);
    expect(next.getState().settings).toEqual(fresh);
    next.getState().edit(() => ({ parts: [{ id: "earnings", multiple: 15 }] }));
    expect(open(old).getState().settings).toEqual(edited);
    next.getState().reset();
    expect(open(old).getState().settings).toEqual(edited);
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
      expect(start("date", []).getState().settings).toEqual(initial);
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
