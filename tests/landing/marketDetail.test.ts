import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { landingRows } from "@/components/landing/screenData";
import { defaultCompany, missingReason, type ScreenRow } from "@/components/landing/screen";
import { MarketDetail } from "@/components/landing/MarketDetail";
import { ValuationHero, ValuationAnalysis } from "@/components/tabs/ValuationAnalysis";
import { WorkspaceProvider } from "@/components/workspace/WorkspaceProvider";
import { resolveDataSources } from "@/data/sources";
import { loadWorkspace } from "@/workspace/load";
import { perShare, signedPercent } from "@/workspace/format";

vi.mock("server-only", () => ({}));

const saved = resolveDataSources({ DATA_MODE: "demo" });

function renderDetail(row: ScreenRow, locked = false) {
  return renderToStaticMarkup(
    createElement(MarketDetail, {
      row, locked, picked: false, full: false, pinned: false,
      onCompare: vi.fn(), onPin: vi.fn(), onRelease: vi.fn(),
    }),
  );
}

describe("market map to valuation", () => {
  it("opens on a clean featured model with its saved quote, derived metrics and both destinations", async () => {
    const row = defaultCompany(await landingRows())!;
    const html = renderDetail(row);
    expect(html).toContain("Microsoft");
    expect(html).not.toContain("Under review");
    expect(html).toContain("Hovering · Click a tile to lock");
    expect(html).toContain("/company/MSFT");
    expect(html).toContain("/terminal?screen=");
    expect(html).toContain(perShare(row.price));
    expect(html).toContain("−0.3x");
    expect(html).toContain("−14.7%");
    expect(html.match(/<dt>/g)).toHaveLength(7);
    expect(renderDetail(row, true)).toContain("Resume hover");
  }, 30000);

  it("shows plain model limitations without review badges, QA rules or divergence warnings", async () => {
    const rows = await landingRows();
    const detail = (ticker: string) => renderDetail(rows.find((row) => row.ticker === ticker)!);
    for (const ticker of ["AAPL", "AVGO", "LLY", "WMT", "ABNB", "CRWD", "DDOG", "OKTA", "PANW", "BIIB", "PODD", "VLO"]) {
      expect(detail(ticker), ticker).not.toMatch(/Under review|Model note|text-warning|Knife-edge/i);
    }
    for (const [ticker, reason] of Object.entries({
      APTV: "Electrical Distribution Systems", FDX: "FedEx Freight", HON: "Aerospace Technologies",
      IFF: "held for sale", SPGI: "Mobility", TSLA: "105.2% of enterprise value", AMZN: "104.4% of enterprise value",
      MRNA: "EBITDA and unlevered free cash flow are negative", KKR: "subtotal cannot be compared",
      VMRK: "45 days", ORCL: "Capital spending exceeds EBITDA", P: "free cash flow is negative", EIX: "regulated utility",
    })) {
      const html = detail(ticker);
      expect(html, ticker).toContain("Model note");
      expect(html, ticker).toContain(reason);
      expect(html, ticker).not.toMatch(/Under review|text-warning|checks? failed|The headline/i);
    }
  }, 30000);

  it("caps an outlier at three times the price only in the drawing", async () => {
    const row = (await landingRows()).find((r) => r.ticker === "CHTR")!;
    const html = renderDetail(row);
    expect(row.price).toBe(178.39);
    expect(html).toContain("$902.06");
    expect(html).toContain('data-overflow="true" style="width:100%"');
    const markers = [...html.matchAll(/<i style="left:([\d.]+)%"/g)];
    expect(markers).toHaveLength(3);
    for (const marker of markers) expect(Number(marker[1])).toBeCloseTo(96 / 3, 10);
  }, 30000);

  it("renders the specialist's own measured methods and names missing inputs", async () => {
    const rows = await landingRows();
    const get = (ticker: string) => rows.find((row) => row.ticker === ticker)!;
    const bank = renderDetail(get("JPM"));
    expect(bank).toContain("Bank · Excess return per share");
    expect(bank).toContain("Peer P/E");
    expect(bank).toContain("$263.96");
    expect(bank).toContain("ROE");
    expect(bank).not.toContain("Net Debt / EBITDA");
    expect(bank.match(/<dt>/g)).toHaveLength(6);
    expect(renderDetail(get("AMT"))).toContain("P / FFO");
    expect(renderDetail(get("BRK-B")).match(/class="method-track"/g)).toHaveLength(1);
    const mrna = get("MRNA");
    expect(renderDetail(mrna)).toContain(missingReason(mrna, "netDebtToEbitda"));
    expect(missingReason(get("KKR"), "gap")).toContain("subtotal cannot be compared");
    const withheld = renderDetail(get("APTV"));
    expect(withheld).toContain("Valuation withheld");
    expect(withheld).not.toContain("$0.00");
  }, 30000);

  it.each(["AMZN", "AAPL", "AEE", "MRNA"])(
    "keeps the base-case price, method and gap consistent for %s",
    async (ticker) => {
      const row = (await landingRows()).find((entry) => entry.ticker === ticker)!;
      const loaded = await loadWorkspace(ticker, saved);
      if (!loaded.ok) throw new Error(loaded.failure.message);
      const detail = renderDetail(row);
      const render = (children: ReactNode) => {
        const props = { data: loaded.data, children };
        return renderToStaticMarkup(createElement(WorkspaceProvider, props));
      };
      const hero = render(createElement(ValuationHero, { selectCell: vi.fn() }));
      const math = render(createElement(ValuationAnalysis, { onOpen: vi.fn() }));
      expect(detail).toContain(`/company/${ticker}`);
      if (ticker === "MRNA") {
        expect(row.value).toBeNull();
        expect(row.gap).toBeNull();
        expect(hero).toContain("Unavailable");
        expect(math).not.toContain("Implied share price");
        expect(detail).not.toContain("$0.00");
        return;
      }
      expect(row.value).toBeGreaterThan(0);
      const method = row.method === "DCF" ? "dcf" : row.method === "Peer P/E" ? "priceEarnings" : "evEbitda";
      expect(row.valuation?.[method]).toEqual(row.value);
      for (const output of [hero, detail, math]) expect(output).toContain(perShare(row.value));
      for (const output of [hero, detail]) expect(output).toContain(signedPercent(row.gap));
      expect(hero).toContain(method === "dcf" ? "Discounted cash flow" : row.method!);
      expect(math).toContain(
        method === "dcf" ? "PV of free cash flows" : method === "priceEarnings" ? "LTM net income" : "LTM adjusted EBITDA",
      );
    },
    30000,
  );
});
