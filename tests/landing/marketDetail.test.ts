import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { modelRows, screenRows } from "@/components/landing/screenData";
import { MarketDetail } from "@/components/landing/MarketDetail";
import { ValuationHero, ValuationAnalysis } from "@/components/tabs/ValuationAnalysis";
import { WorkspaceProvider } from "@/components/workspace/WorkspaceProvider";
import { resolveDataSources } from "@/data/sources";
import { carriedRow } from "@/data/universe/carried";
import { filingHold } from "@/data/universe/filingHolds";
import { loadWorkspace } from "@/workspace/load";
import { perShare, signedPercent } from "@/workspace/format";
import { expectHeldDetail } from "./heldDetail";

vi.mock("server-only", () => ({}));

const saved = resolveDataSources({ DATA_MODE: "demo" });

describe("market map to valuation", () => {
  it.each(["AMZN", "AAPL", "AEE", "MRNA"])(
    "keeps the base-case price, method and gap consistent for %s",
    async (ticker) => {
      const row = (await screenRows()).find((entry) => entry.ticker === ticker)!;
      const loaded = await loadWorkspace(ticker, saved);
      if (!loaded.ok) throw new Error(loaded.failure.message);
      const detail = renderToStaticMarkup(
        createElement(MarketDetail, {
          row,
          locked: false,
          picked: false,
          full: false,
          pinned: false,
          onCompare: vi.fn(),
          onPin: vi.fn(),
          onRelease: vi.fn(),
        }),
      );
      const render = (children: ReactNode) => {
        const props = { data: loaded.data, children };
        return renderToStaticMarkup(createElement(WorkspaceProvider, props));
      };
      const hero = render(createElement(ValuationHero, { selectCell: vi.fn() }));
      const math = render(createElement(ValuationAnalysis, { onOpen: vi.fn() }));
      expect(detail).toContain(`/company/${ticker}`);
      const hold = filingHold(ticker);
      const carried = await carriedRow<typeof row>(hold);
      if (carried) {
        expect(row).toEqual(carried);
        expect(detail).toContain("Not updated");
        expect(detail).toContain('data-carried="' + hold!.carry!.from!.asOf + '"');
        expect(detail).toContain(perShare(carried.price));
        return;
      }
      if (hold) {
        // Withheld pending SEC review this release (src/data/universe/pending-filings.json): the map shows no current
        // value. Its page shows the hold notice in place of the hero; tests/workspace/heldValuationScan.test.ts scans it.
        const model = (await modelRows()).find((entry) => entry.ticker === ticker)!;
        expectHeldDetail(detail, row, model, hold);
        return;
      }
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
